// =====================================================================
// LicitaPro · Contratos → "🚚 Ordens e notas"
// Quantas ordens de fornecimento cada contrato gerou, quanto foi pedido e
// o saldo de cada item. A ordem baixa o saldo do contrato; ordem cancelada
// aparece riscada e não entra em nenhuma soma. Quem altera Contratos lança,
// altera, cancela, anexa o PDF e liga os itens "a conferir" (RPCs salvar_ordem
// e ligar_item_ordem). A nota fiscal confirma a entrega da ordem (RPC salvar_nota),
// pode gerar a conta a receber no Financeiro (nota_conta_a_receber) e, sem
// ordem, baixa o saldo direto.
// =====================================================================
import React, { useState, useEffect, useMemo, useRef } from "react";
import { sb, brl, fmtData, errMsg, parseNum, hojeChave, contaTem, conectorTem } from "./util.js";

const BUCKET = "contratos-docs";

const dataBR = (d) => (d ? fmtData(d + "T12:00:00") : "—");
const n = (v) => Number(v) || 0;
const qtd = (v) => n(v).toLocaleString("pt-BR", { maximumFractionDigits: 2 });

async function todas(consulta) {
  let l = [];
  for (let de = 0; de < 50000; de += 1000) {
    const { data, error } = await consulta().range(de, de + 999);
    if (error) throw error;
    l = l.concat(data || []);
    if (!data || data.length < 1000) break;
  }
  return l;
}

const maisDias = (iso, d) => { const x = new Date(`${iso || hojeChave()}T12:00:00`); x.setDate(x.getDate() + d); return x.toLocaleDateString("sv-SE"); };
const numTxt = (v) => String(Math.round(n(v) * 10000) / 10000).replace(".", ",");
// Situação da entrega de cada ordem (ordens_fornecimento.entrega, mantida pelo banco)
const ENTREGA = { nao: ["aguardando entrega", "warn"], parte: ["entregue em parte", "warn"], total: ["entregue", "ok"], dada: ["entregue, sem nota", ""] };
function TagEntrega({ o }) {
  if (o.cancelada) return <span className="hint">—</span>;
  const e = ENTREGA[o.entrega] || ENTREGA.nao;
  return <span className={`tag ${e[1]}`}>{e[0]}</span>;
}

const semAcento = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Campo de procurar digitando: mostra as opções que têm todas as palavras; setas, Enter e clique escolhem. */
function Procura({ opcoes, texto, linha, onEscolher, placeholder, rotulo, foco, vazio }) {
  const [t, setT] = useState("");
  const [aberto, setAberto] = useState(false);
  const [i, setI] = useState(0);
  const palavras = semAcento(t).split(/\s+/).filter(Boolean);
  const lista = opcoes.filter((o) => { const alvo = semAcento(texto(o)); return palavras.every((p) => alvo.includes(p)); }).slice(0, 40);
  const escolher = (o) => { if (!o) return; setT(""); setAberto(false); setI(0); onEscolher(o); };
  const tecla = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAberto(true); setI((x) => Math.min(x + 1, lista.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (aberto) escolher(lista[i]); }
    else if (e.key === "Escape") setAberto(false);
  };
  return (
    <div style={{ position: "relative", flex: 1, minWidth: 240 }}>
      <input className="input" role="combobox" aria-expanded={aberto} aria-label={rotulo} autoFocus={foco} value={t} placeholder={placeholder}
        onChange={(e) => { setT(e.target.value); setAberto(true); setI(0); }} onFocus={() => setAberto(true)} onBlur={() => setTimeout(() => setAberto(false), 150)} onKeyDown={tecla} />
      {aberto && (
        <div role="listbox" style={{ position: "absolute", left: 0, right: 0, top: "100%", zIndex: 60, maxHeight: 320, overflowY: "auto", background: "var(--surface)", border: "1px solid var(--line, #d7dde3)", borderRadius: 10, boxShadow: "0 8px 24px rgba(0,0,0,.18)", padding: 4 }}>
          {lista.map((o, k) => (
            <div key={k} role="option" aria-selected={k === i} onMouseDown={(e) => { e.preventDefault(); escolher(o); }} onMouseEnter={() => setI(k)}
              style={{ padding: "6px 8px", cursor: "pointer", borderRadius: 6, background: k === i ? "var(--line, #e6eaee)" : "transparent" }}>{linha(o)}</div>
          ))}
          {!lista.length && <div className="hint" style={{ padding: "6px 8px" }}>{vazio || "Nada encontrado."}</div>}
        </div>
      )}
    </div>
  );
}

export default function OrdensContrato({ ctx, grupos, abrir, pode, onMudou }) {
  const [ofs, setOfs] = useState(null);
  const [soltos, setSoltos] = useState([]); // itens de OF sem item do contrato ligado
  // o lembrete do Início abre já no filtro pedido (lp-ofs-filtro), uma vez só
  const [filtro, setFiltro] = useState(() => { try { const v = sessionStorage.getItem("lp-ofs-filtro"); if (v) { sessionStorage.removeItem("lp-ofs-filtro"); return v; } } catch (e) { /* ignora */ } return "vigor"; });
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(null);
  const [nova, setNova] = useState(false);      // tela "Lançar ordem: escolha o contrato"
  const [qNova, setQNova] = useState("");
  const [lancarEm, setLancarEm] = useState(null); // contrato que abre já no formulário da ordem
  const [dias, setDias] = useState(30);          // "sem nota há mais de N dias"
  const [ate, setAte] = useState("");            // "marcar como entregues as ordens até"
  const [busy, setBusy] = useState(false);

  const vivo = useRef(true);
  const carregar = async () => {
    try {
      const [o, s] = await Promise.all([
        todas(() => sb.from("ordens_fornecimento").select("id,processo_id,numero,data,valor_total,cancelada,cancel_parcial,arquivo,obs,empenho,origem,pdf_caminho,pdf_nome,entrega").order("data", { ascending: false }).order("id")),
        todas(() => sb.from("ordem_itens").select("id,ordem_id").is("ganho_id", null).order("id")),
      ]);
      if (vivo.current) { setOfs(o); setSoltos(s); }
    } catch (e) { if (vivo.current) { setOfs((a) => a || []); ctx.notify(errMsg(e)); } }
  };
  useEffect(() => { vivo.current = true; carregar(); return () => { vivo.current = false; }; }, []);
  // Depois de gravar: relê as ordens e pede ao Contratos os saldos novos dos itens
  const mudou = async () => { await carregar(); if (onMudou) onMudou(); };

  const linhas = useMemo(() => {
    const porProc = {}; const soltoDe = {};
    (ofs || []).forEach((o) => { (porProc[o.processo_id] = porProc[o.processo_id] || []).push(o); });
    soltos.forEach((s) => { soltoDe[s.ordem_id] = (soltoDe[s.ordem_id] || 0) + 1; });
    const hoje = new Date().toLocaleDateString("sv-SE");
    const limite = maisDias(hoje, -Math.max(0, Number(dias) || 0));
    return grupos.map((c) => {
      const l = porProc[c.id] || [];
      const valem = l.filter((o) => !o.cancelada);
      const pedido = valem.reduce((a, o) => a + n(o.valor_total), 0);
      return {
        c, ofs: l, qtd: valem.length, canceladas: l.length - valem.length, pedido, saldo: c.total - pedido,
        ultima: valem.length ? valem[0].data : null,
        dadas: valem.filter((o) => o.entrega === "dada").length,
        aguardando: valem.filter((o) => o.entrega === "nao" || o.entrega === "parte").length,
        semNota: valem.filter((o) => (o.entrega || "nao") === "nao" && o.data && o.data < limite).length,
        conferir: valem.reduce((a, o) => a + (soltoDe[o.id] || 0), 0),
        acima: c.itens.filter((i) => n(i.quantidade) > 0 && n(i.quantidade_entregue) > n(i.quantidade)).length,
        vencido: !!(c.vigFim && c.vigFim < hoje),
      };
    });
  }, [ofs, soltos, grupos, dias]);

  const FILTROS = [
    ["vigor", "Em vigor", (l) => !l.vencido],
    ["sem", "Em vigor sem nenhuma OF", (l) => !l.vencido && !l.qtd],
    ["acima", "⚠ Pedido acima do contrato", (l) => l.acima > 0],
    ["conferir", "🔎 Itens a conferir", (l) => l.conferir > 0],
    ["aguardando", "🚚 Aguardando entrega", (l) => l.aguardando > 0],
    ["semnota", `🧾 Sem nota há mais de ${Number(dias) || 0} dias`, (l) => l.semNota > 0],
    ["dada", "✓ Entregues sem nota", (l) => l.dadas > 0],
    ["vencidos", "⌛ Vencidos", (l) => l.vencido],
    ["todos", "Todos", () => true],
  ];
  const doFiltro = linhas.filter((FILTROS.find((f) => f[0] === filtro) || FILTROS[0])[2]);
  const lista = doFiltro
    .filter((l) => !q || `${l.c.p.orgao} ${l.c.p.municipio} ${l.c.p.numero} ${l.c.ata.join(" ")} ${l.c.contrato.join(" ")} ${l.ofs.map((o) => o.numero).join(" ")}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.pedido - a.pedido || b.c.total - a.c.total);
  const soma = (k) => lista.reduce((a, l) => a + l[k], 0);
  const valorContratos = lista.reduce((a, l) => a + l.c.total, 0);
  const pedido = soma("pedido");

  const marcarAte = async () => {
    if (!ate) return ctx.notify("Informe a data.");
    const k = (ofs || []).filter((o) => !o.cancelada && (o.entrega || "nao") === "nao" && o.data && o.data <= ate).length;
    if (!k) return ctx.notify("Nenhuma ordem aguardando entrega até essa data.");
    if (!window.confirm(`Marcar como entregues, sem nota, as ${k} ordem(ns) com data até ${dataBR(ate)}?\n\nElas saem dos avisos de entrega. Dá para desfazer em cada ordem.`)) return;
    setBusy(true);
    const { data, error } = await sb.rpc("marcar_ordens_entregues", { p_ordem: null, p_ate: ate, p_sim: true });
    setBusy(false);
    if (error) return ctx.notify(errMsg(error));
    ctx.notify(`${data} ordem(ns) marcada(s) como entregue(s).`); setAte(""); await carregar();
  };

  const voltarPendente = async (o) => {
    setBusy(true);
    const { error } = await sb.rpc("marcar_ordens_entregues", { p_ordem: o.id, p_ate: null, p_sim: false });
    setBusy(false);
    if (error) return ctx.notify(errMsg(error));
    ctx.notify(`A ordem ${o.numero} voltou a aguardar a entrega.`); await carregar();
  };

  if (ofs === null) return <div className="card empty">Carregando…</div>;
  const aberto = sel && linhas.find((l) => l.c.id === sel);
  if (nova) {
    // Conforme a pessoa escreve, a lista de contratos vai sendo filtrada; escolher abre a ordem já com os itens vencidos
    const palavras = semAcento(qNova).split(/\s+/).filter(Boolean);
    const achados = linhas.filter((l) => { const alvo = semAcento(`${l.c.p.orgao} ${l.c.p.municipio} ${l.c.p.numero} ${l.c.ata.join(" ")} ${l.c.contrato.join(" ")} ${l.c.p.objeto || ""}`); return palavras.every((p) => alvo.includes(p)); })
      .sort((a, b) => a.vencido - b.vencido || String(a.c.p.orgao || "").localeCompare(String(b.c.p.orgao || "")));
    const escolher = (l) => { setNova(false); setLancarEm(l.c.id); setSel(l.c.id); };
    return (
      <>
        <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => setNova(false)}>← Ordens e notas</button>
        <div><h2 style={{ margin: 0 }}>Lançar ordem de fornecimento</h2><span className="hint">Escreva o órgão para achar o contrato. Ao escolher, a ordem abre com os dados do contrato e todos os itens vencidos dele.</span></div>
        <input className="input" autoFocus value={qNova} onChange={(e) => setQNova(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && achados.length === 1) escolher(achados[0]); }}
          placeholder="Digite o órgão, a cidade, o nº do pregão, da ata ou do contrato" aria-label="Procurar o contrato" />
        {!achados.length ? <div className="card empty"><b>Nenhum contrato com esse texto</b>Confira o que foi digitado.</div> : (
          <div className="card" style={{ overflowX: "auto", padding: 0 }}>
            <table className="itab">
              <thead><tr><th>Órgão</th><th>Cidade</th><th>Pregão</th><th>Ata / contrato</th><th>Vigência até</th><th className="n">Itens</th><th className="n">Saldo a pedir</th></tr></thead>
              <tbody>{achados.slice(0, 60).map((l) => (
                <tr key={l.c.id} style={{ cursor: "pointer" }} onClick={() => escolher(l)}>
                  <td style={{ minWidth: 220 }}><button type="button" className="linkbtn" style={{ textAlign: "left" }} onClick={(e) => { e.stopPropagation(); escolher(l); }}><b>{l.c.p.orgao || "Órgão"}</b></button></td>
                  <td>{l.c.p.municipio || "—"}</td><td>{l.c.p.numero || "—"}</td>
                  <td>{[l.c.ata.length && `Ata ${l.c.ata.join(", ")}`, l.c.contrato.length && `Contrato ${l.c.contrato.join(", ")}`].filter(Boolean).join(" · ") || "—"}</td>
                  <td style={l.vencido ? { color: "var(--red)" } : null}>{dataBR(l.c.vigFim)}{l.vencido ? " (vencido)" : ""}</td>
                  <td className="n">{l.c.itens.length}</td><td className="n">{brl(l.saldo)}</td>
                </tr>
              ))}</tbody>
            </table>
            {achados.length > 60 && <div className="hint" style={{ padding: 8 }}>Mostrando 60 de {achados.length}. Escreva mais para afinar.</div>}
          </div>
        )}
      </>
    );
  }
  if (aberto) return <Detalhe key={aberto.c.id} l={aberto} voltar={() => { setSel(null); setLancarEm(null); }} abrir={abrir} ctx={ctx} pode={pode} mudou={mudou} lancar={lancarEm === aberto.c.id} />;

  return (
    <>
      <div className="grid3">
        <div className="card kpi"><small>Ordens de fornecimento</small><b className="num">{soma("qtd")}</b><small>{lista.filter((l) => l.qtd).length} de {lista.length} contrato(s) já tiveram OF</small></div>
        <div className="card kpi"><small>Valor pedido</small><b className="num">{brl(pedido)}</b><small>{valorContratos > 0 ? `${Math.round((pedido / valorContratos) * 100)}% do valor dos contratos` : "Soma das OFs"}</small></div>
        <div className="card kpi"><small>Valor dos contratos</small><b className="num">{brl(valorContratos)}</b><small>Itens ganhos dos contratos da lista</small></div>
      </div>
      <div className="seg cats" role="tablist">
        {FILTROS.map(([id, nome, teste]) => { const k = linhas.filter(teste).length; return (
          <button key={id} role="tab" aria-selected={filtro === id} className={filtro === id ? "on" : ""} onClick={() => setFiltro(id)}>{nome}{k ? <span className="cnt">{k}</span> : null}</button>
        ); })}
      </div>
      {pode && <button className="btn" style={{ alignSelf: "flex-start" }} onClick={() => { setQNova(""); setNova(true); }}>➕ Lançar ordem</button>}
      {(filtro === "semnota" || filtro === "aguardando") && (
        <div className="card row-inline" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Avisar ordem sem nota depois de (dias)</span><input className="input" type="number" min="0" style={{ maxWidth: 110 }} value={dias} onChange={(e) => setDias(e.target.value)} aria-label="Dias sem nota" /></label>
          {pode && <>
            <label className="stack" style={{ gap: 2 }}><span className="hint">Ordens antigas, já entregues: marcar como entregues as de até</span><input className="input" type="date" style={{ maxWidth: 170 }} value={ate} onChange={(e) => setAte(e.target.value)} aria-label="Marcar como entregues as ordens até" /></label>
            <button className="btn ghost" disabled={busy || !ate} onClick={marcarAte}>Marcar como entregues</button>
          </>}
        </div>
      )}
      <div className="row-inline" style={{ justifyContent: "space-between" }}>
        <span className="hint">Clique num contrato para ver as ordens e o saldo de cada item{pode ? ", e para lançar uma ordem nova" : ""}.</span>
        <input className="input" style={{ maxWidth: 280 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar órgão, ata ou nº da OF" aria-label="Buscar contratos e OFs" />
      </div>
      {filtro === "dada" ? (() => {
        const de = Object.fromEntries(linhas.map((l) => [l.c.id, l.c]));
        const pal = semAcento(q).split(/\s+/).filter(Boolean);
        const ords = (ofs || []).filter((o) => o.entrega === "dada" && !o.cancelada && de[o.processo_id])
          .filter((o) => { const c = de[o.processo_id]; const alvo = semAcento(`${o.numero} ${o.empenho || ""} ${c.p.orgao} ${c.p.municipio} ${c.p.numero}`); return pal.every((p) => alvo.includes(p)); });
        return !ords.length ? <div className="card empty"><b>Nenhuma ordem entregue sem nota</b>Troque a busca.</div> : (
          <div className="card stack">
            <span className="hint">Ordens consideradas entregues sem nota fiscal lançada. O saldo do contrato continua baixado por elas. Achou uma que ainda não foi entregue? “↺ Voltar a pendente” devolve a ordem para “Aguardando entrega”.</span>
            <div style={{ overflowX: "auto" }}><table className="itab">
              <thead><tr><th>Nº da OF</th><th>Data</th><th>Contrato</th><th className="n">Valor</th><th></th></tr></thead>
              <tbody>{ords.slice(0, 300).map((o) => { const c = de[o.processo_id]; return (
                <tr key={o.id}><td style={{ whiteSpace: "nowrap" }}><button type="button" className="linkbtn" onClick={() => setSel(c.id)}><b>{o.numero}</b></button></td><td>{dataBR(o.data)}</td>
                  <td><b>{c.p.orgao}</b><div className="hint">{[c.p.municipio, c.p.numero && `Nº ${c.p.numero}`].filter(Boolean).join(" · ")}</div></td>
                  <td className="n">{brl(o.valor_total)}</td>
                  <td>{pode && <button className="btn ghost sm" disabled={busy} onClick={() => voltarPendente(o)}>↺ Voltar a pendente</button>}</td></tr>
              ); })}</tbody>
            </table></div>
            {ords.length > 300 && <span className="hint">Mostrando 300 de {ords.length}. Use a busca (nº da OF, órgão ou cidade) para achar as outras.</span>}
          </div>
        );
      })() : !lista.length ? <div className="card empty"><b>Nenhum contrato aqui</b>Troque o filtro ou a busca.</div> : (
        <div className="card" style={{ overflowX: "auto", padding: 0 }}>
          <table className="itab">
            <thead><tr><th>Contrato</th><th className="n">OFs</th><th className="n">Valor pedido</th><th className="n">Valor do contrato</th><th className="n">Pedido</th><th className="n">Saldo a pedir</th><th>Última OF</th><th>Avisos</th></tr></thead>
            <tbody>
              {lista.map((l) => {
                const pc = l.c.total > 0 ? (l.pedido / l.c.total) * 100 : null;
                return (
                  <tr key={l.c.id} style={{ cursor: "pointer" }} onClick={() => setSel(l.c.id)}>
                    <td style={{ minWidth: 220 }}>
                      <button type="button" className="linkbtn" style={{ textAlign: "left" }} onClick={(e) => { e.stopPropagation(); setSel(l.c.id); }}><b>{l.c.p.orgao || "Órgão"}</b></button>
                      <div className="hint">{[l.c.p.municipio, l.c.p.numero && `Nº ${l.c.p.numero}`, l.c.ata.length && `Ata ${l.c.ata.join(", ")}`, l.c.contrato.length && `Contrato ${l.c.contrato.join(", ")}`].filter(Boolean).join(" · ")}{l.vencido ? " · vencido" : ""}</div>
                    </td>
                    <td className="n"><b>{l.qtd}</b></td>
                    <td className="n"><b>{brl(l.pedido)}</b></td>
                    <td className="n">{brl(l.c.total)}</td>
                    <td className="n">{pc == null ? "—" : `${Math.round(pc)}%`}</td>
                    <td className="n" style={l.saldo < 0 ? { color: "var(--red)" } : null}>{brl(l.saldo)}</td>
                    <td>{dataBR(l.ultima)}</td>
                    <td><div className="row-inline" style={{ gap: 4 }}>
                      {l.acima > 0 && <span className="tag" style={{ color: "var(--red)" }}>{l.acima} acima do contrato</span>}
                      {l.conferir > 0 && <span className="tag" style={{ color: "var(--amber)" }}>{l.conferir} a conferir</span>}
                      {l.semNota > 0 ? <span className="tag warn">{l.semNota} sem nota há +{Number(dias) || 0} dias</span> : l.aguardando > 0 && <span className="tag">{l.aguardando} aguardando entrega</span>}
                      {l.canceladas > 0 && <span className="tag">{l.canceladas} cancelada(s)</span>}
                    </div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Detalhe({ l, voltar, abrir, ctx, pode, mudou, lancar }) {
  const { c } = l;
  const [itens, setItens] = useState(null);
  const [of, setOf] = useState(null);
  const [form, setForm] = useState(lancar ? "nova" : null); // null | "nova" | a ordem que está sendo alterada
  const [parte, setParte] = useState(null); // ordem com o quadro "cancelar em parte" aberto: { id, q: {item: texto}, motivo }
  const [repasse, setRepasse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ligarEm, setLigarEm] = useState({}); // item a conferir → item do contrato escolhido
  const [notas, setNotas] = useState([]);       // notas fiscais do contrato
  const [nItens, setNItens] = useState([]);     // itens das notas
  const [nota, setNota] = useState(null);       // null | { ordem } (ordem nula = nota sem ordem)
  const [inicial, setInicial] = useState(null); // ordem vista em Compras, para abrir o formulário já preenchido
  const [compras, setCompras] = useState([]);
  const temFin = contaTem(ctx.conta && ctx.conta.modulos, "financeiro");
  const temCompras = contaTem(ctx.conta && ctx.conta.modulos, "demandas");
  const ids = l.ofs.map((o) => o.id);
  const vivo = useRef(true);
  const lerItens = async () => {
    try {
      let r = [];
      for (let k = 0; k < ids.length; k += 100) {
        const lote = ids.slice(k, k + 100);
        r = r.concat(await todas(() => sb.from("ordem_itens").select("id,ordem_id,ganho_id,descricao,unidade,quantidade,quantidade_cancelada,valor_unitario,valor_total,valor_cancelado").in("ordem_id", lote).order("id")));
      }
      const ns = await todas(() => sb.from("ordem_notas").select("id,ordem_id,numero,data,valor,obs,pdf_caminho,pdf_nome,receber_id,receber_criado").eq("processo_id", c.id).order("data").order("id"));
      let ni = [];
      for (let k = 0; k < ns.length; k += 100) {
        const lote = ns.slice(k, k + 100).map((x) => x.id);
        ni = ni.concat(await todas(() => sb.from("ordem_nota_itens").select("id,nota_id,ordem_item_id,ganho_id,quantidade,valor_total").in("nota_id", lote).order("id")));
      }
      if (vivo.current) { setItens(r); setNotas(ns); setNItens(ni); }
    } catch (e) { if (vivo.current) { setItens((a) => a || []); ctx.notify(errMsg(e)); } }
    // Ordens que a aba Compras já viu para os itens deste contrato (só para sugerir o lançamento)
    if (!temCompras || !pode) return;
    try {
      const gids = c.itens.map((g) => g.id); let cl = [];
      for (let k = 0; k < gids.length; k += 100) {
        const lote = gids.slice(k, k + 100);
        cl = cl.concat(await todas(() => sb.from("compras_linhas").select("id,numero_of,data,empenho,item_ganho_id,qtde,venda,status").in("item_ganho_id", lote).not("numero_of", "is", null).order("id")));
      }
      if (vivo.current) setCompras(cl);
    } catch (e) { /* sem acesso a Compras: só não sugere */ }
  };
  useEffect(() => { vivo.current = true; lerItens(); return () => { vivo.current = false; }; }, [c.id, ids.join()]);
  const depois = async () => { await mudou(); await lerItens(); };
  const fazer = async (acao) => { setBusy(true); try { await acao(); } catch (e) { ctx.notify(errMsg(e)); } finally { setBusy(false); } };

  const cancelar = (o) => {
    const motivo = window.prompt(`Cancelar a ordem ${o.numero}? As quantidades voltam para o saldo do contrato.\n\nMotivo do cancelamento:`, "");
    if (motivo === null) return;
    fazer(async () => {
      const { error } = await sb.from("ordens_fornecimento").update({ cancelada: motivo.trim() || "Cancelada" }).eq("id", o.id);
      if (error) throw error;
      ctx.notify("Ordem cancelada. O saldo voltou para o contrato."); await depois();
    });
  };
  const reativar = (o) => fazer(async () => {
    const { error } = await sb.from("ordens_fornecimento").update({ cancelada: null }).eq("id", o.id);
    if (error) throw error;
    ctx.notify("Ordem reativada. As quantidades voltaram a baixar o saldo."); await depois();
  });
  const apagar = (o) => {
    if (!window.confirm(`Apagar a ordem ${o.numero}? Não dá para desfazer. As quantidades voltam para o saldo do contrato.`)) return;
    fazer(async () => {
      if (o.pdf_caminho) await sb.storage.from(BUCKET).remove([o.pdf_caminho]);
      const { error } = await sb.from("ordens_fornecimento").delete().eq("id", o.id);
      if (error) throw error;
      setOf(null); ctx.notify("Ordem apagada"); await depois();
    });
  };
  const anexar = (o, f) => {
    if (!f) return;
    if (!/\.(pdf|jpe?g|png|docx?)$/i.test(f.name)) return ctx.notify("Envie PDF, foto ou Word.");
    if (f.size > 50 * 1024 * 1024) return ctx.notify("Arquivo maior que 50 MB.");
    fazer(async () => {
      const { data: contaId, error: e0 } = ctx.conta && ctx.conta.id ? { data: ctx.conta.id } : await sb.rpc("minha_conta");
      if (e0 || !contaId) throw e0 || new Error("Não consegui identificar a empresa.");
      const limpo = f.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]/g, "_").slice(-90);
      const caminho = `${contaId}/of_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${limpo}`;
      const up = await sb.storage.from(BUCKET).upload(caminho, f, { contentType: f.type || undefined, upsert: false });
      if (up.error) throw up.error;
      const { error } = await sb.from("ordens_fornecimento").update({ pdf_caminho: caminho, pdf_nome: f.name }).eq("id", o.id);
      if (error) { await sb.storage.from(BUCKET).remove([caminho]); throw error; }
      if (o.pdf_caminho) await sb.storage.from(BUCKET).remove([o.pdf_caminho]);
      ctx.notify("Arquivo guardado na ordem"); await depois();
    });
  };
  const tirarPdf = (o) => {
    if (!window.confirm(`Tirar o arquivo "${o.pdf_nome}" desta ordem?`)) return;
    fazer(async () => {
      const { error } = await sb.from("ordens_fornecimento").update({ pdf_caminho: null, pdf_nome: null }).eq("id", o.id);
      if (error) throw error;
      await sb.storage.from(BUCKET).remove([o.pdf_caminho]);
      ctx.notify("Arquivo retirado"); await depois();
    });
  };
  const verPdf = async (o) => {
    const j = window.open("", "_blank");
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(o.pdf_caminho, 600);
    if (error || !data) { if (j) j.close(); return ctx.notify(`Não consegui abrir o arquivo: ${errMsg(error)}`); }
    if (j) { j.opener = null; j.location = data.signedUrl; } else window.location.href = data.signedUrl;
  };
  const abrirParte = (o) => {
    const doItem = (itens || []).filter((i) => i.ordem_id === o.id);
    const ja = doItem.filter((i) => n(i.quantidade_cancelada) > 0);
    // ordem com nota e ainda sem cancelamento: já sugere cancelar o que ficou sem entregar
    const sugere = !ja.length && doItem.some((i) => entDe[i.id] > 0);
    setParte({ id: o.id, sugerido: sugere, motivo: o.cancel_parcial || "", q: Object.fromEntries(sugere
      ? doItem.filter((i) => n(i.quantidade) - n(entDe[i.id]) > 0.00005).map((i) => [i.id, numTxt(n(i.quantidade) - n(entDe[i.id]))])
      : ja.map((i) => [i.id, numTxt(i.quantidade_cancelada)])) });
  };
  const marcarEntregue = (o, sim) => fazer(async () => {
    const { error } = await sb.rpc("marcar_ordens_entregues", { p_ordem: o.id, p_ate: null, p_sim: sim });
    if (error) throw error;
    ctx.notify(sim ? "Ordem marcada como entregue, sem nota." : "A ordem voltou a aguardar a entrega."); await depois();
  });
  const apagarNota = (nt) => {
    if (!window.confirm(`Apagar a nota fiscal ${nt.numero}?${nt.ordem_id ? " A ordem volta a aguardar essa entrega." : " As quantidades voltam para o saldo do contrato."}${nt.receber_id && nt.receber_criado ? "\n\nA conta a receber criada por ela no Financeiro será cancelada, se ainda estiver em aberto." : ""}`)) return;
    fazer(async () => {
      const { data, error } = await sb.rpc("apagar_nota", { p_nota: nt.id });
      if (error) throw error;
      if (nt.pdf_caminho) await sb.storage.from(BUCKET).remove([nt.pdf_caminho]);
      const r = data && data.receber;
      ctx.notify(`Nota apagada.${r === "cancelada" ? " A conta a receber foi cancelada no Financeiro." : r === "mantida" ? " A conta a receber do Financeiro ficou como estava: confira lá." : ""}`); await depois();
    });
  };
  const gravarParte = (o) => {
    const doItem = (itens || []).filter((i) => i.ordem_id === o.id);
    const lista = doItem.map((i) => ({ item_id: i.id, quantidade: Math.max(0, parseNum(parte.q[i.id]) || 0), i }));
    const passou = lista.find((x) => x.quantidade > n(x.i.quantidade) - n(entDe[x.i.id]) + 0.00005);
    if (passou) return ctx.notify(entDe[passou.i.id] ? "Não dá para cancelar o que já foi entregue pela nota fiscal." : "A quantidade cancelada não pode passar da quantidade da ordem.");
    if (lista.every((x) => x.quantidade >= n(x.i.quantidade))) return ctx.notify("Todas as quantidades foram canceladas: use “Cancelar a ordem”.");
    if (lista.some((x) => x.quantidade > 0) && !parte.motivo.trim()) return ctx.notify("Informe o motivo do cancelamento em parte.");
    fazer(async () => {
      const { error } = await sb.rpc("cancelar_parte_ordem", { p_ordem: o.id, p_itens: lista.map(({ item_id, quantidade }) => ({ item_id, quantidade })), p_motivo: parte.motivo });
      if (error) throw error;
      setParte(null); ctx.notify(lista.some((x) => x.quantidade > 0) ? "Cancelamento em parte gravado. O que foi cancelado voltou para o saldo." : "Cancelamento em parte desfeito."); await depois();
    });
  };
  const ligar = (i) => {
    const g = ligarEm[i.id];
    if (!g) return ctx.notify("Escolha o item do contrato.");
    fazer(async () => {
      const { error } = await sb.rpc("ligar_item_ordem", { p_item: i.id, p_ganho: g });
      if (error) throw error;
      ctx.notify("Item ligado. A quantidade passou a baixar o saldo."); await depois();
    });
  };

  const conta = {};
  (itens || []).forEach((i) => { conta[i.ordem_id] = (conta[i.ordem_id] || 0) + 1; });
  const ganho = Object.fromEntries(c.itens.map((g) => [g.id, g]));
  const pedidos = c.itens.slice().sort((a, b) => (n(b.quantidade_entregue) > n(b.quantidade)) - (n(a.quantidade_entregue) > n(a.quantidade)) || n(a.numero) - n(b.numero));
  const porNumero = c.itens.slice().sort((a, b) => n(a.numero) - n(b.numero));
  const canceladas = new Set(l.ofs.filter((o) => o.cancelada).map((o) => o.id));
  const soltos = (itens || []).filter((i) => !i.ganho_id && !canceladas.has(i.ordem_id));
  const numOf = Object.fromEntries(l.ofs.map((o) => [o.id, o.numero]));
  // entregue (pelas notas) em cada item de ordem e em cada item do contrato
  const entDe = {}; const itemDe = Object.fromEntries((itens || []).map((i) => [i.id, i]));
  const entGanho = {};
  nItens.forEach((x) => {
    if (x.ordem_item_id) {
      entDe[x.ordem_item_id] = (entDe[x.ordem_item_id] || 0) + n(x.quantidade);
      const i = itemDe[x.ordem_item_id];
      if (i && i.ganho_id && !canceladas.has(i.ordem_id)) entGanho[i.ganho_id] = (entGanho[i.ganho_id] || 0) + n(x.quantidade);
    } else if (x.ganho_id) entGanho[x.ganho_id] = (entGanho[x.ganho_id] || 0) + n(x.quantidade);
  });
  const dadas = new Set(l.ofs.filter((o) => o.entrega === "dada" && !o.cancelada).map((o) => o.id));
  (itens || []).forEach((i) => { if (i.ganho_id && dadas.has(i.ordem_id)) entGanho[i.ganho_id] = (entGanho[i.ganho_id] || 0) + n(i.quantidade) - n(i.quantidade_cancelada); });
  const notasDe = {}; notas.forEach((x) => { (notasDe[x.ordem_id || ""] = notasDe[x.ordem_id || ""] || []).push(x); });
  const semOrdem = notasDe[""] || [];
  const itensNota = (nt) => nItens.filter((x) => x.nota_id === nt.id);
  // ordens que Compras já viu e que ainda não estão aqui
  const jaLancadas = new Set(l.ofs.map((o) => String(o.numero).trim().toLowerCase()));
  const deCompras = Object.values(compras.filter((x) => String(x.numero_of || "").trim() && String(x.status || "").toUpperCase() !== "CANCELADO" && !jaLancadas.has(String(x.numero_of).trim().toLowerCase()))
    .reduce((a, x) => { const k = String(x.numero_of).trim(); const g = (a[k.toLowerCase()] = a[k.toLowerCase()] || { numero: k, data: x.data, empenho: x.empenho, itens: {}, valor: 0 });
      const it = (g.itens[x.item_ganho_id] = g.itens[x.item_ganho_id] || { q: 0, vu: x.venda }); it.q += n(x.qtde); g.valor += n(x.qtde) * n(x.venda); if (x.data && (!g.data || x.data < g.data)) g.data = x.data; if (!g.empenho) g.empenho = x.empenho; return a; }, {}));
  const linhaNota = (nt) => (
    <div key={nt.id} className="row-inline" style={{ padding: "3px 0", flexWrap: "wrap", gap: 8 }}>
      <span>🧾 <b>NF {nt.numero}</b> · {dataBR(nt.data)} · <b>{brl(nt.valor)}</b></span>
      <span className="hint">{itensNota(nt).map((x) => { const i = x.ordem_item_id ? itemDe[x.ordem_item_id] : null; const g = i ? ganho[i.ganho_id] : ganho[x.ganho_id]; return `${qtd(x.quantidade)} × ${g ? `item ${g.numero}` : (i && i.descricao ? String(i.descricao).slice(0, 30) : "item")}`; }).join(" · ")}{nt.obs ? ` · ${nt.obs}` : ""}</span>
      {nt.pdf_caminho && <button type="button" className="linkbtn" onClick={() => verPdf(nt)}>📄 {nt.pdf_nome || "Abrir a nota"}</button>}
      {nt.receber_id && <span className="tag ok" title={nt.receber_criado ? "Conta a receber criada por esta nota no Financeiro (a confirmar)" : "Esta nota já estava no Financeiro: ficou ligada ao título de lá"}>💰 {nt.receber_criado ? "conta a receber criada" : "já estava no Financeiro"}</span>}
      {pode && <button className="btn ghost sm" style={{ color: "var(--red)" }} disabled={busy} onClick={() => apagarNota(nt)}>Apagar a nota</button>}
    </div>
  );

  if (repasse) return <ItemRepassado ctx={ctx} processoId={c.id} titulo={[c.p.orgao, c.p.municipio, c.p.numero && `Nº ${c.p.numero}`].filter(Boolean).join(" · ")} jaTem={c.itens.map((g) => Number(g.numero))} fechar={() => setRepasse(false)} gravou={async () => { setRepasse(false); await depois(); }} />;
  if (nota) {
    const o = nota.ordem;
    return <FormNota c={c} ordem={o} temFin={temFin} ctx={ctx} fechar={() => setNota(null)} gravou={async () => { setNota(null); if (o) setOf(o.id); await depois(); }}
      linhasOrdem={o ? (itens || []).filter((i) => i.ordem_id === o.id).map((i) => ({ i, g: ganho[i.ganho_id], vale: n(i.quantidade) - n(i.quantidade_cancelada), entregue: n(entDe[i.id]) })) : null} />;
  }
  if (form) {
    const ordem = form === "nova" ? null : form;
    return <FormOrdem c={c} ordem={ordem} itensDaOrdem={ordem ? (itens || []).filter((i) => i.ordem_id === ordem.id) : []} numeros={l.ofs.filter((o) => !o.cancelada && (!ordem || o.id !== ordem.id)).map((o) => String(o.numero).trim().toLowerCase())}
      inicial={ordem ? null : inicial} ctx={ctx} fechar={() => { setForm(null); setInicial(null); }} repassar={() => { setForm(null); setInicial(null); setRepasse(true); }} gravou={async (id) => { setForm(null); setInicial(null); setOf(id); await depois(); }} />;
  }

  return (
    <>
      <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={voltar}>← Ordens e notas</button>
      <div className="row-inline" style={{ justifyContent: "space-between" }}>
        <div><h2 style={{ margin: 0 }}>{c.p.orgao}</h2><span className="hint">{[c.p.municipio, c.p.numero && `Nº ${c.p.numero}`, c.vigFim && `vigência até ${dataBR(c.vigFim)}`].filter(Boolean).join(" · ")}</span></div>
        <div className="row-inline">
          {pode && <button className="btn" disabled={itens === null} onClick={() => { setInicial(null); setForm("nova"); }}>➕ Lançar ordem</button>}
          {pode && <button className="btn ghost" disabled={itens === null} onClick={() => setNota({ ordem: null })} title="Entrega feita sem ordem de fornecimento: a nota baixa o saldo do contrato direto">🧾 Nota sem ordem</button>}
          {pode && <button className="btn ghost" onClick={() => setRepasse(true)} title="Item que passou para a empresa pela desistência de outra, sem aditivo">➕ Item repassado</button>}
          <button className="btn ghost" onClick={() => abrir(c.id)}>Abrir processo</button>
        </div>
      </div>
      <div className="grid3">
        <div className="card kpi"><small>Ordens de fornecimento</small><b className="num">{l.qtd}</b><small>{l.canceladas ? `${l.canceladas} cancelada(s) fora da conta` : `Última em ${dataBR(l.ultima)}`}</small></div>
        <div className="card kpi"><small>Valor pedido</small><b className="num">{brl(l.pedido)}</b><small>Soma das OFs</small></div>
        <div className="card kpi"><small>Saldo a pedir</small><b className="num" style={l.saldo < 0 ? { color: "var(--red)" } : null}>{brl(l.saldo)}</b><small>{l.saldo < 0 ? "Pedido acima do lançado: faltam itens ganhos, houve reajuste ou aditivo" : `De ${brl(c.total)} do contrato`}</small></div>
      </div>

      {pode && deCompras.length > 0 && (
        <div className="card stack">
          <b>📋 Ordens vistas em Compras e ainda não lançadas aqui ({deCompras.length})</b>
          <span className="hint">A aba Compras já tem pedidos destes itens com o número da ordem. “Lançar” abre a ordem com o número, a data e as quantidades preenchidos, para conferir e gravar.</span>
          <div style={{ overflowX: "auto" }}><table className="itab">
            <thead><tr><th>Nº da ordem</th><th>Data</th><th>Empenho</th><th className="n">Itens</th><th className="n">Valor</th><th></th></tr></thead>
            <tbody>{deCompras.map((x) => <tr key={x.numero}><td><b>{x.numero}</b></td><td>{dataBR(x.data)}</td><td>{x.empenho || "—"}</td><td className="n">{Object.keys(x.itens).length}</td><td className="n">{brl(x.valor)}</td>
              <td><button className="btn sm" disabled={itens === null} onClick={() => { setInicial(x); setForm("nova"); }}>Lançar</button></td></tr>)}</tbody>
          </table></div>
        </div>
      )}

      <div className="card stack">
        <b>Ordens de fornecimento</b>
        {!l.ofs.length ? <span className="hint">Nenhuma ordem lançada neste contrato.{pode ? " Use “➕ Lançar ordem”." : ""}</span> : (
          <div style={{ overflowX: "auto" }}><table className="itab">
            <thead><tr><th>Nº da OF</th><th>Data</th><th>Empenho</th><th className="n">Itens</th><th className="n">Valor</th><th>Entrega</th><th>Observação</th></tr></thead>
            <tbody>{l.ofs.map((o) => (
              <React.Fragment key={o.id}>
                <tr style={{ cursor: "pointer", ...(o.cancelada ? { opacity: .6 } : null) }} onClick={() => setOf(of === o.id ? null : o.id)}>
                  <td style={{ whiteSpace: "nowrap" }}><button type="button" className="linkbtn" aria-expanded={of === o.id} onClick={(e) => { e.stopPropagation(); setOf(of === o.id ? null : o.id); }}>{of === o.id ? "▾" : "▸"} <b style={o.cancelada ? { textDecoration: "line-through" } : null}>{o.numero}</b></button>{o.pdf_caminho ? " 📄" : ""}</td>
                  <td>{dataBR(o.data)}</td><td>{o.empenho || "—"}</td><td className="n">{itens ? conta[o.id] || 0 : "…"}</td><td className="n">{brl(o.valor_total)}</td>
                  <td><TagEntrega o={o} />{(notasDe[o.id] || []).length > 0 && <span className="hint"> · {(notasDe[o.id] || []).length} nota(s)</span>}</td>
                  <td className="hint">{o.cancelada ? `❌ ${o.cancelada}` : <>{o.cancel_parcial && <span style={{ color: "var(--amber)" }}>✂ Cancelada em parte: {o.cancel_parcial}{o.obs ? " · " : ""}</span>}{o.obs || ""}</>}</td>
                </tr>
                {of === o.id && <tr><td colSpan={7}>
                  {(itens || []).filter((i) => i.ordem_id === o.id).map((i) => (
                    <div key={i.id} className="hint" style={{ padding: "3px 0" }}>
                      {i.ganho_id ? "✓" : "🔎"} <b>{qtd(i.quantidade)}</b> × {brl(i.valor_unitario)} = <b>{brl(i.valor_total)}</b> · {i.ganho_id && ganho[i.ganho_id] ? ganho[i.ganho_id].descricao : i.descricao}
                      {n(i.quantidade_cancelada) > 0 && <span style={{ color: "var(--red)" }}> · cancelado {qtd(i.quantidade_cancelada)} ({brl(i.valor_cancelado)}), vale {qtd(n(i.quantidade) - n(i.quantidade_cancelada))}</span>}
                      {entDe[i.id] > 0 && <span style={{ color: "var(--green)" }}> · entregue {qtd(entDe[i.id])}{n(i.quantidade) - n(i.quantidade_cancelada) - entDe[i.id] > 0.00005 ? `, falta ${qtd(n(i.quantidade) - n(i.quantidade_cancelada) - entDe[i.id])}` : ""}</span>}
                    </div>
                  ))}
                  {(notasDe[o.id] || []).length > 0 && <div style={{ marginTop: 6 }}>{(notasDe[o.id] || []).map(linhaNota)}</div>}
                  {o.arquivo && <div className="hint">Arquivo do e-mail: {o.arquivo}</div>}
                  <div className="row-inline" style={{ marginTop: 8, flexWrap: "wrap" }}>
                    {o.pdf_caminho && <button type="button" className="linkbtn" onClick={() => verPdf(o)}>📄 {o.pdf_nome || "Abrir o arquivo"}</button>}
                    {pode && <>
                      {!o.cancelada && o.entrega !== "total" && <button className="btn sm" disabled={busy || itens === null} onClick={() => setNota({ ordem: o })}>🧾 Lançar nota fiscal</button>}
                      {!o.cancelada && !o.cancel_parcial && !(notasDe[o.id] || []).length && <button className="btn ghost sm" disabled={busy || itens === null} onClick={() => setForm(o)}>✏ Alterar</button>}
                      <label className="btn ghost sm" style={busy ? { opacity: .5, pointerEvents: "none" } : null}>📎 {o.pdf_caminho ? "Trocar o arquivo" : "Anexar a ordem"}
                        <input type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" style={{ display: "none" }} onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; anexar(o, f); }} />
                      </label>
                      {o.pdf_caminho && <button className="btn ghost sm" disabled={busy} onClick={() => tirarPdf(o)}>Tirar o arquivo</button>}
                      {o.cancelada ? <button className="btn ghost sm" disabled={busy} onClick={() => reativar(o)}>↺ Reativar</button>
                        : <>
                          <button className="btn ghost sm" disabled={busy || itens === null} onClick={() => (parte && parte.id === o.id ? setParte(null) : abrirParte(o))}>✂ Cancelar em parte</button>
                          {!(notasDe[o.id] || []).length && <button className="btn ghost sm" disabled={busy} onClick={() => cancelar(o)}>Cancelar a ordem toda</button>}
                          {(o.entrega || "nao") === "nao" && <button className="btn ghost sm" disabled={busy} onClick={() => marcarEntregue(o, true)} title="Para ordem antiga, entregue antes de as notas serem lançadas aqui">✓ Entregue, sem nota</button>}
                          {o.entrega === "dada" && <button className="btn ghost sm" disabled={busy} onClick={() => marcarEntregue(o, false)}>↺ Voltar a aguardar entrega</button>}
                        </>}
                      {o.origem === "manual" && !(notasDe[o.id] || []).length && <button className="btn ghost sm" style={{ color: "var(--red)" }} disabled={busy} onClick={() => apagar(o)}>Apagar</button>}
                    </>}
                  </div>
                  {pode && parte && parte.id === o.id && (
                    <div className="stack" style={{ marginTop: 10, padding: 10, border: "1px solid var(--line, #d7dde3)", borderRadius: 10 }}>
                      <b>✂ Cancelar em parte a ordem {o.numero}</b>
                      <span className="hint">Para ordem entregue parcial: informe quanto de cada item <b>não será mais entregue</b>. Essa quantidade volta para o saldo do contrato e sai do valor da ordem. Deixe vazio o item que não muda; apague tudo para desfazer.{parte.sugerido ? " Já preenchi com o que ficou sem nota fiscal: confira antes de gravar." : ""}</span>
                      <div style={{ overflowX: "auto" }}><table className="itab">
                        <thead><tr><th>Item</th><th className="n">Qtd da ordem</th><th className="n">Entregue</th><th className="n">Cancelar</th><th className="n">Fica valendo</th></tr></thead>
                        <tbody>{(itens || []).filter((i) => i.ordem_id === o.id).map((i) => { const qc = Math.max(0, parseNum(parte.q[i.id]) || 0), passa = qc > n(i.quantidade) - n(entDe[i.id]) + 0.00005; return (
                          <tr key={i.id}><td><div className="clamp2">{i.ganho_id && ganho[i.ganho_id] ? `${ganho[i.ganho_id].numero} · ${ganho[i.ganho_id].descricao}` : i.descricao}</div></td>
                            <td className="n">{qtd(i.quantidade)}</td><td className="n">{entDe[i.id] ? qtd(entDe[i.id]) : "—"}</td>
                            <td className="n"><input className="input mini" inputMode="decimal" style={{ width: 90, textAlign: "right", ...(passa ? { borderColor: "var(--red)" } : null) }} value={parte.q[i.id] || ""} onChange={(e) => setParte({ ...parte, q: { ...parte.q, [i.id]: e.target.value } })} aria-label={`Quantidade a cancelar de ${i.descricao || "item"}`} /></td>
                            <td className="n" style={passa ? { color: "var(--red)" } : null}>{passa ? (entDe[i.id] ? "acima do que falta entregar" : "acima da ordem") : qtd(n(i.quantidade) - qc)}</td></tr>
                        ); })}</tbody>
                      </table></div>
                      <div className="row-inline" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
                        <label className="stack" style={{ gap: 2, flex: 1, minWidth: 220 }}><span className="hint">Motivo</span><input className="input" value={parte.motivo} onChange={(e) => setParte({ ...parte, motivo: e.target.value })} placeholder="Ex.: órgão cancelou o restante" /></label>
                        <button className="btn ghost" disabled={busy} onClick={() => setParte(null)}>Fechar</button>
                        <button className="btn" disabled={busy} onClick={() => gravarParte(o)}>Gravar</button>
                      </div>
                    </div>
                  )}
                </td></tr>}
              </React.Fragment>
            ))}</tbody>
          </table></div>
        )}
      </div>

      {soltos.length > 0 && (
        <div className="card stack">
          <b>🔎 Itens das OFs a conferir ({soltos.length})</b>
          <span className="hint">Não achei o item igual no contrato. O valor já conta no pedido, mas a quantidade não foi descontada de nenhum item.{pode ? " Escolha o item certo do contrato e clique em Ligar." : ""}</span>
          <div style={{ overflowX: "auto" }}><table className="itab">
            <thead><tr><th>OF</th><th>Descrição na OF</th><th className="n">Qtd</th><th className="n">Unitário</th><th className="n">Total</th>{pode && <th>Item do contrato</th>}</tr></thead>
            <tbody>{soltos.map((i) => <tr key={i.id}><td>{numOf[i.ordem_id]}</td><td><div className="clamp2" title={i.descricao}>{i.descricao}</div></td><td className="n">{qtd(i.quantidade)}</td><td className="n">{brl(i.valor_unitario)}</td><td className="n">{brl(i.valor_total)}</td>
              {pode && <td><div className="row-inline" style={{ flexWrap: "nowrap" }}>
                <select className="input mini" style={{ maxWidth: 300 }} value={ligarEm[i.id] || ""} onChange={(e) => setLigarEm({ ...ligarEm, [i.id]: e.target.value })} aria-label={`Item do contrato para ${i.descricao || "este item"}`}>
                  <option value="">— escolher —</option>
                  {porNumero.map((g) => <option key={g.id} value={g.id}>{g.numero} · {String(g.descricao || "").slice(0, 70)} · {brl(g.valor_unitario)}</option>)}
                </select>
                <button className="btn sm" disabled={busy || !ligarEm[i.id]} onClick={() => ligar(i)}>Ligar</button>
              </div></td>}
            </tr>)}</tbody>
          </table></div>
        </div>
      )}

      {semOrdem.length > 0 && (
        <div className="card stack">
          <b>🧾 Notas fiscais sem ordem ({semOrdem.length})</b>
          <span className="hint">Entregas feitas sem ordem de fornecimento. A quantidade da nota baixou o saldo do contrato direto.</span>
          {semOrdem.map(linhaNota)}
        </div>
      )}

      <div className="card stack">
        <b>Saldo por item</b>
        <span className="hint">Pedido = ordens que valem, mais as notas sem ordem. Entregue = o que já tem nota fiscal ou foi dado como entregue sem nota.</span>
        <div style={{ overflowX: "auto" }}><table className="itab">
          <thead><tr><th>Item</th><th>Descrição</th><th className="n">Contratado</th><th className="n">Pedido</th><th className="n">Entregue</th><th className="n">Saldo</th></tr></thead>
          <tbody>{pedidos.map((g) => { const s = n(g.quantidade) - n(g.quantidade_entregue); return (
            <tr key={g.id}><td>{g.numero}{g.origem === "repassado" && <div className="hint">repassado</div>}</td><td><div className="clamp2" title={g.descricao}>{g.descricao}</div></td><td className="n">{qtd(g.quantidade)} {g.unidade}</td><td className="n">{qtd(g.quantidade_entregue)}</td><td className="n">{entGanho[g.id] ? qtd(entGanho[g.id]) : "—"}</td><td className="n" style={s < 0 ? { color: "var(--red)", fontWeight: 700 } : null}>{qtd(s)}</td></tr>
          ); })}</tbody>
        </table></div>
      </div>
    </>
  );
}

/** Lançar uma ordem nova ou alterar uma que já existe: cabeçalho + quantidade de cada item do contrato. */
function FormOrdem({ c, ordem, itensDaOrdem, numeros, inicial, ctx, fechar, gravou, repassar }) {
  const ligados = itensDaOrdem.filter((i) => i.ganho_id);
  const semLigacao = itensDaOrdem.filter((i) => !i.ganho_id);
  const ganho = Object.fromEntries(c.itens.map((g) => [g.id, g]));
  const [numero, setNumero] = useState(ordem ? ordem.numero : (inicial && inicial.numero) || "");
  const [data, setData] = useState(ordem ? ordem.data : (inicial && inicial.data) || hojeChave());
  const [empenho, setEmpenho] = useState(ordem ? ordem.empenho || "" : (inicial && inicial.empenho) || "");
  const [obs, setObs] = useState(ordem ? ordem.obs || "" : "");
  const [filtro, setFiltro] = useState("");
  const [soMarcados, setSoMarcados] = useState(false);
  const [busy, setBusy] = useState(false);
  // o mesmo item pode vir duas vezes na ordem lida do e-mail: aqui as quantidades somam
  const daOrdem = {};
  ligados.forEach((i) => { const a = (daOrdem[i.ganho_id] = daOrdem[i.ganho_id] || { q: 0, vu: i.valor_unitario }); a.q += n(i.quantidade); });
  // ordem vista em Compras: os itens já vêm marcados com a quantidade (não conta como "já nesta ordem" no saldo)
  const vindos = !ordem && inicial && inicial.itens ? Object.fromEntries(Object.entries(inicial.itens).filter(([id, a]) => ganho[id] && n(a.q) > 0)) : {};
  const [linhas, setLinhas] = useState(() => Object.fromEntries(Object.entries(ordem ? daOrdem : vindos).map(([id, a]) => [id, {
    q: numTxt(a.q), vu: ganho[id] && n(a.vu) > 0 && Math.abs(n(a.vu) - n(ganho[id].valor_unitario)) > 0.00005 ? String(a.vu).replace(".", ",") : "",
  }])));
  const [marcados, setMarcados] = useState(() => Object.keys(ordem ? daOrdem : vindos)); // itens desta ordem
  const marcar = (g, sim) => {
    setMarcados((l) => (sim ? (l.includes(g.id) ? l : [...l, g.id]) : l.filter((x) => x !== g.id)));
    if (sim) setTimeout(() => { const el = document.getElementById(`of-q-${g.id}`); if (el) el.focus(); }, 0);
    else setLinhas((ls) => { const r = { ...ls }; delete r[g.id]; return r; });
  };
  const digitarQtd = (g, v) => { mudar(g.id, "q", v); if (String(v).trim() && !marcados.includes(g.id)) setMarcados((l) => [...l, g.id]); };
  const mudar = (id, campo, v) => setLinhas((ls) => ({ ...ls, [id]: { q: "", vu: "", ...ls[id], [campo]: v } }));
  const qDe = (id) => { const v = parseNum((linhas[id] || {}).q); return v > 0 ? v : 0; };
  const vuDe = (g) => { const t = String((linhas[g.id] || {}).vu || "").trim(); const v = t ? parseNum(t) : null; return v != null && v >= 0 ? v : n(g.valor_unitario); };
  const disponivel = (g) => n(g.quantidade) - n(g.quantidade_entregue) + (daOrdem[g.id] ? daOrdem[g.id].q : 0);

  const itens = c.itens.slice().sort((a, b) => n(a.numero) - n(b.numero));
  const palavras = semAcento(filtro).split(/\s+/).filter(Boolean);
  const visiveis = itens.filter((g) => (!soMarcados || marcados.includes(g.id)) && palavras.every((p) => semAcento(`${g.numero} ${g.descricao} ${g.marca || ""}`).includes(p)));
  const semQtd = itens.filter((g) => marcados.includes(g.id) && !(qDe(g.id) > 0));
  const comQtd = itens.filter((g) => marcados.includes(g.id) && qDe(g.id) > 0);
  const total = comQtd.reduce((a, g) => a + Math.round(qDe(g.id) * vuDe(g) * 100) / 100, 0) + semLigacao.reduce((a, i) => a + n(i.valor_total), 0);
  const acima = comQtd.filter((g) => n(g.quantidade) > 0 && qDe(g.id) > disponivel(g) + 0.00005);

  const salvar = async () => {
    const num = numero.trim();
    if (!num) return ctx.notify("Informe o número da ordem.");
    if (numeros.includes(num.toLowerCase())) return ctx.notify(`Este contrato já tem a ordem nº ${num}.`);
    if (!data) return ctx.notify("Informe a data da ordem.");
    if (semQtd.length) return ctx.notify(`Falta a quantidade do item ${semQtd.map((g) => g.numero).slice(0, 6).join(", ")}. Digite a quantidade ou desmarque.`);
    if (!comQtd.length && !semLigacao.length) return ctx.notify("Marque pelo menos um item e informe a quantidade.");
    if (acima.length && !window.confirm(`${acima.length} item(ns) com quantidade acima do saldo do contrato:\n\n${acima.slice(0, 8).map((g) => `• Item ${g.numero}: pedido ${qtd(qDe(g.id))}, saldo ${qtd(disponivel(g))}`).join("\n")}${acima.length > 8 ? "\n…" : ""}\n\nIsso só é certo se houve aditivo. Gravar mesmo assim?`)) return;
    setBusy(true);
    const { data: id, error } = await sb.rpc("salvar_ordem", { p: {
      id: ordem ? ordem.id : null, processo_id: c.id, numero: num, data, empenho, obs,
      itens: comQtd.map((g) => ({ ganho_id: g.id, quantidade: qDe(g.id), valor_unitario: vuDe(g) })),
    } });
    setBusy(false);
    if (error) return ctx.notify(errMsg(error));
    ctx.notify(ordem ? "Ordem alterada. O saldo do contrato foi atualizado." : "Ordem lançada. O saldo do contrato foi baixado.");
    gravou(id);
  };

  return (
    <>
      <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={fechar}>← Voltar sem gravar</button>
      <div><h2 style={{ margin: 0 }}>{ordem ? `Alterar a ordem ${ordem.numero}` : "Lançar ordem de fornecimento"}</h2><span className="hint">{[c.p.orgao, c.p.municipio, c.p.numero && `Nº ${c.p.numero}`].filter(Boolean).join(" · ")}</span></div>
      <div className="card stack">
        <b>Contrato</b>
        <div className="row-inline" style={{ flexWrap: "wrap", gap: 18 }}>
          {[["Órgão", c.p.orgao], ["Cidade", c.p.municipio], ["Pregão", c.p.numero], ["Ata", c.ata.join(", ")], ["Contrato", c.contrato.join(", ")], ["Vigência até", c.vigFim && dataBR(c.vigFim)], ["Itens vencidos", String(itens.length)]].filter((x) => x[1]).map(([k, v]) => (
            <div key={k} className="stack" style={{ gap: 0 }}><span className="hint">{k}</span><b>{v}</b></div>
          ))}
        </div>
      </div>
      <div className="card stack">
        <div className="row-inline" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Nº da ordem</span><input className="input" style={{ maxWidth: 180 }} value={numero} maxLength={60} onChange={(e) => setNumero(e.target.value)} autoFocus={!ordem} /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Data</span><input className="input" type="date" style={{ maxWidth: 170 }} value={data || ""} onChange={(e) => setData(e.target.value)} /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Empenho (se tiver)</span><input className="input" style={{ maxWidth: 180 }} value={empenho} onChange={(e) => setEmpenho(e.target.value)} /></label>
          <label className="stack" style={{ gap: 2, flex: 1, minWidth: 220 }}><span className="hint">Observação</span><input className="input" value={obs} onChange={(e) => setObs(e.target.value)} /></label>
        </div>
      </div>
      <div className="card stack">
        <div className="row-inline" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <b>Itens do contrato</b>
          <div className="row-inline">
            <label className="row-inline hint" style={{ gap: 4 }}><input type="checkbox" checked={soMarcados} onChange={(e) => setSoMarcados(e.target.checked)} />Só os marcados ({marcados.length})</label>
            <input className="input" style={{ maxWidth: 280 }} value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Filtrar: nº ou descrição do item" aria-label="Filtrar os itens do contrato" />
            {repassar && !ordem && <button className="btn ghost sm" onClick={repassar} title="Item que passou para a empresa pela desistência de outra, sem aditivo">O item não está no contrato?</button>}
          </div>
        </div>
        {!ordem && inicial && <span className="hint" style={{ color: "var(--amber)" }}>Preenchido com o que a aba Compras tem da ordem {inicial.numero}. Confira com a ordem do órgão antes de gravar.</span>}
        <span className="hint">Estes são todos os itens vencidos do contrato. Marque os desta ordem e digite a quantidade (digitar a quantidade já marca). O preço vem do contrato; mude apenas se a ordem veio com outro valor.</span>
        <div style={{ overflowX: "auto" }}><table className="itab">
          <thead><tr><th></th><th>Item</th><th>Descrição</th><th className="n">Saldo</th><th className="n">Quantidade</th><th className="n">Unitário</th><th className="n">Total</th></tr></thead>
          <tbody>{visiveis.map((g) => { const q = qDe(g.id), d = disponivel(g), passa = n(g.quantidade) > 0 && q > d + 0.00005, on = marcados.includes(g.id); return (
            <tr key={g.id} style={on ? { background: "var(--line, #eef2f5)" } : null}>
              <td><input type="checkbox" checked={on} onChange={(e) => marcar(g, e.target.checked)} aria-label={`Item ${g.numero} nesta ordem`} /></td>
              <td>{g.numero}{g.origem === "repassado" && <div className="hint">repassado</div>}</td><td><div className="clamp2" title={g.descricao}>{g.descricao}</div></td>
              <td className="n" style={d <= 0 ? { color: "var(--red)" } : null}>{qtd(d)} {g.unidade}</td>
              <td className="n"><input className="input mini" inputMode="decimal" id={`of-q-${g.id}`} style={{ width: 90, textAlign: "right", ...(passa ? { borderColor: "var(--red)" } : null) }} value={(linhas[g.id] || {}).q || ""} onChange={(e) => digitarQtd(g, e.target.value)} aria-label={`Quantidade do item ${g.numero}`} />{passa && <div className="hint" style={{ color: "var(--red)" }}>acima do saldo</div>}</td>
              <td className="n"><input className="input mini" inputMode="decimal" style={{ width: 100, textAlign: "right" }} value={(linhas[g.id] || {}).vu || ""} placeholder={brl(g.valor_unitario, 4)} onChange={(e) => mudar(g.id, "vu", e.target.value)} aria-label={`Valor unitário do item ${g.numero}`} /></td>
              <td className="n">{q ? brl(Math.round(q * vuDe(g) * 100) / 100) : "—"}</td>
            </tr>
          ); })}{!visiveis.length && <tr><td colSpan={7} className="hint">{soMarcados && !marcados.length ? "Nenhum item marcado ainda." : "Nenhum item com esse texto."}</td></tr>}</tbody>
        </table></div>
        {semLigacao.length > 0 && <span className="hint">🔎 Esta ordem tem {semLigacao.length} item(ns) a conferir ({brl(semLigacao.reduce((a, i) => a + n(i.valor_total), 0))}), que ficam como estão.</span>}
        <div className="row-inline" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <span><b>{comQtd.length}</b> item(ns) · Total da ordem <b>{brl(total)}</b>{acima.length > 0 && <span style={{ color: "var(--red)" }}> · {acima.length} acima do saldo</span>}</span>
          <div className="row-inline"><button className="btn ghost" disabled={busy} onClick={fechar}>Voltar sem gravar</button><button className="btn" disabled={busy} onClick={salvar}>{busy ? "Gravando…" : ordem ? "Gravar alterações" : "Gravar a ordem"}</button></div>
        </div>
      </div>
    </>
  );
}

/** Lançar a nota fiscal: de uma ordem (confirma a entrega) ou sem ordem (baixa o saldo do contrato direto). */
function FormNota({ c, ordem, linhasOrdem, temFin, ctx, fechar, gravou }) {
  const [numero, setNumero] = useState("");
  const [data, setData] = useState(hojeChave());
  const [valor, setValor] = useState("");
  const [obs, setObs] = useState("");
  const [arq, setArq] = useState(null);
  // Empresa que traz os títulos de outro sistema (conector): a caixa vem desmarcada, para não lançar o mesmo título duas vezes
  const importaTitulos = conectorTem(ctx.conta, "ouroweb");
  const [gerar, setGerar] = useState(!importaTitulos);
  const [venc, setVenc] = useState("");
  const [filtro, setFiltro] = useState("");
  const [busy, setBusy] = useState(false);
  // de uma ordem: cada item já vem com o que falta entregar; sem ordem: os itens do contrato, vazios
  const linhas = ordem
    ? linhasOrdem.map((x) => ({ id: x.i.id, numero: x.g ? x.g.numero : "—", descricao: x.g ? x.g.descricao : x.i.descricao, unidade: x.g ? x.g.unidade : x.i.unidade, vu: n(x.i.valor_unitario), limite: x.vale - x.entregue, vale: x.vale, entregue: x.entregue }))
    : c.itens.slice().sort((a, b) => n(a.numero) - n(b.numero)).map((g) => ({ id: g.id, numero: g.numero, descricao: g.descricao, unidade: g.unidade, vu: n(g.valor_unitario), limite: n(g.quantidade) - n(g.quantidade_entregue), semLimite: !(n(g.quantidade) > 0) }));
  const [q, setQ] = useState(() => (ordem ? Object.fromEntries(linhas.filter((x) => x.limite > 0.00005).map((x) => [x.id, numTxt(x.limite)])) : {}));
  const qDe = (id) => { const v = parseNum(q[id]); return v > 0 ? v : 0; };
  const comQtd = linhas.filter((x) => qDe(x.id) > 0);
  const soma = comQtd.reduce((a, x) => a + Math.round(qDe(x.id) * x.vu * 100) / 100, 0);
  const acima = comQtd.filter((x) => !x.semLimite && qDe(x.id) > x.limite + 0.00005);
  const vNota = String(valor).trim() ? parseNum(valor) : null;
  const palavras = semAcento(filtro).split(/\s+/).filter(Boolean);
  const visiveis = ordem ? linhas : linhas.filter((x) => palavras.every((p) => semAcento(`${x.numero} ${x.descricao}`).includes(p)));
  const vencimento = venc || maisDias(data, 30);

  const salvar = async () => {
    const num = numero.trim();
    if (!num) return ctx.notify("Informe o número da nota.");
    if (!data) return ctx.notify("Informe a data da nota.");
    if (!comQtd.length) return ctx.notify("Informe a quantidade entregue de pelo menos um item.");
    if (vNota != null && !(vNota >= 0)) return ctx.notify("Confira o valor da nota.");
    if (ordem && acima.length) return ctx.notify(`Quantidade acima do que falta entregar no item ${acima.map((x) => x.numero).slice(0, 6).join(", ")}.`);
    if (!ordem && acima.length && !window.confirm(`${acima.length} item(ns) com quantidade acima do saldo do contrato (item ${acima.map((x) => x.numero).slice(0, 8).join(", ")}).\n\nIsso só é certo se houve aditivo. Gravar mesmo assim?`)) return;
    if (arq && !/\.(pdf|jpe?g|png|xml)$/i.test(arq.name)) return ctx.notify("Envie a nota em PDF, foto ou XML.");
    if (arq && arq.size > 50 * 1024 * 1024) return ctx.notify("Arquivo maior que 50 MB.");
    setBusy(true);
    try {
      const { data: id, error } = await sb.rpc("salvar_nota", { p: {
        ordem_id: ordem ? ordem.id : null, processo_id: c.id, numero: num, data, valor: vNota, obs,
        itens: comQtd.map((x) => (ordem ? { ordem_item_id: x.id, quantidade: qDe(x.id) } : { ganho_id: x.id, quantidade: qDe(x.id) })),
      } });
      if (error) throw error;
      const avisos = [ordem ? "Nota lançada: a entrega da ordem foi confirmada." : "Nota lançada: o saldo do contrato foi baixado."];
      if (arq) {
        try {
          const { data: contaId, error: e0 } = ctx.conta && ctx.conta.id ? { data: ctx.conta.id } : await sb.rpc("minha_conta");
          if (e0 || !contaId) throw e0 || new Error("sem empresa");
          const limpo = arq.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]/g, "_").slice(-90);
          const caminho = `${contaId}/nf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${limpo}`;
          const up = await sb.storage.from(BUCKET).upload(caminho, arq, { contentType: arq.type || undefined, upsert: false });
          if (up.error) throw up.error;
          const { error: e1 } = await sb.from("ordem_notas").update({ pdf_caminho: caminho, pdf_nome: arq.name }).eq("id", id);
          if (e1) { await sb.storage.from(BUCKET).remove([caminho]); throw e1; }
        } catch (e) { avisos.push("O arquivo não foi guardado: tente anexar de novo."); }
      }
      if (temFin && gerar) {
        const { data: r, error: e2 } = await sb.rpc("nota_conta_a_receber", { p_nota: id, p_vencimento: vencimento });
        if (e2) avisos.push(`A conta a receber não foi criada: ${errMsg(e2)}`);
        else if (r && r.acao === "criada") avisos.push(`Conta a receber criada no Financeiro, com vencimento em ${dataBR(vencimento)} (a confirmar).`);
        else if (r && r.acao === "ligada") avisos.push("Esta nota já estava no Financeiro: ficou ligada ao título de lá, sem criar outro.");
        else if (r && r.acao === "sem_valor") avisos.push("Nota sem valor: a conta a receber não foi criada.");
      }
      ctx.notify(avisos.join(" "));
      gravou(id);
    } catch (e) { ctx.notify(errMsg(e)); setBusy(false); }
  };

  return (
    <>
      <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={fechar}>← Voltar sem gravar</button>
      <div><h2 style={{ margin: 0 }}>{ordem ? `Lançar nota fiscal da ordem ${ordem.numero}` : "Lançar nota fiscal sem ordem"}</h2><span className="hint">{[c.p.orgao, c.p.municipio, c.p.numero && `Nº ${c.p.numero}`].filter(Boolean).join(" · ")}</span></div>
      <div className="card stack">
        <div className="row-inline" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Nº da nota</span><input className="input" style={{ maxWidth: 160 }} value={numero} maxLength={60} onChange={(e) => setNumero(e.target.value)} autoFocus aria-label="Número da nota" /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Data da nota</span><input className="input" type="date" style={{ maxWidth: 170 }} value={data || ""} onChange={(e) => setData(e.target.value)} aria-label="Data da nota" /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Valor da nota (R$)</span><input className="input" inputMode="decimal" style={{ maxWidth: 160, textAlign: "right" }} value={valor} placeholder={brl(soma)} onChange={(e) => setValor(e.target.value)} aria-label="Valor da nota" /></label>
          <label className="stack" style={{ gap: 2, flex: 1, minWidth: 200 }}><span className="hint">Observação</span><input className="input" value={obs} onChange={(e) => setObs(e.target.value)} /></label>
        </div>
        <span className="hint">Valor vazio = soma dos itens ({brl(soma)}).{vNota != null && Math.abs(vNota - soma) > 0.05 ? <b style={{ color: "var(--amber)" }}> O valor digitado é diferente da soma dos itens ({brl(vNota - soma)} de diferença): confira.</b> : ""}</span>
        <div className="row-inline" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Arquivo da nota (PDF, foto ou XML)</span><input className="input" type="file" accept=".pdf,.jpg,.jpeg,.png,.xml" onChange={(e) => setArq(e.target.files[0] || null)} aria-label="Arquivo da nota" /></label>
          {temFin && <>
            <label className="row-inline" style={{ gap: 6 }}><input type="checkbox" checked={gerar} onChange={(e) => setGerar(e.target.checked)} aria-label="Gerar a conta a receber" />Gerar a conta a receber no Financeiro</label>
            {gerar && <label className="stack" style={{ gap: 2 }}><span className="hint">Vencimento</span><input className="input" type="date" style={{ maxWidth: 170 }} value={vencimento} onChange={(e) => setVenc(e.target.value)} aria-label="Vencimento da conta a receber" /></label>}
          </>}
        </div>
        {temFin && gerar && <span className="hint">Se a nota já estiver no Financeiro (mesmo número), o sistema só liga as duas e não cria outro título. O título novo entra como “a confirmar”.</span>}
        {temFin && importaTitulos && <span className="hint" style={{ color: "var(--amber)" }}>Sua empresa traz os títulos do sistema de gestão. Marque a caixa só se esta nota não for chegar por lá, para não ficar com dois títulos da mesma nota.</span>}
      </div>
      <div className="card stack">
        <div className="row-inline" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <b>{ordem ? "Itens da ordem" : "Itens do contrato"}</b>
          {!ordem && <input className="input" style={{ maxWidth: 280 }} value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Filtrar: nº ou descrição do item" aria-label="Filtrar os itens do contrato" />}
        </div>
        <span className="hint">{ordem ? "A quantidade já vem com o que falta entregar. Se a nota trouxe menos, mude: a ordem fica “entregue em parte” e aceita outra nota depois." : "Sem ordem de fornecimento, a quantidade da nota baixa o saldo do contrato direto. Digite só nos itens da nota."}</span>
        <div style={{ overflowX: "auto" }}><table className="itab">
          <thead><tr><th>Item</th><th>Descrição</th>{ordem ? <><th className="n">Da ordem</th><th className="n">Já entregue</th><th className="n">Falta</th></> : <th className="n">Saldo</th>}<th className="n">Nesta nota</th><th className="n">Unitário</th><th className="n">Total</th></tr></thead>
          <tbody>{visiveis.map((x) => { const v = qDe(x.id), passa = !x.semLimite && v > x.limite + 0.00005; return (
            <tr key={x.id} style={v ? { background: "var(--line-2)" } : null}>
              <td>{x.numero}</td><td><div className="clamp2" title={x.descricao}>{x.descricao}</div></td>
              {ordem ? <><td className="n">{qtd(x.vale)} {x.unidade}</td><td className="n">{x.entregue ? qtd(x.entregue) : "—"}</td><td className="n">{qtd(Math.max(0, x.limite))}</td></> : <td className="n" style={x.limite <= 0 ? { color: "var(--red)" } : null}>{qtd(x.limite)} {x.unidade}</td>}
              <td className="n"><input className="input mini" inputMode="decimal" disabled={ordem && x.limite <= 0.00005} style={{ width: 90, textAlign: "right", ...(passa ? { borderColor: "var(--red)" } : null) }} value={q[x.id] || ""} onChange={(e) => setQ({ ...q, [x.id]: e.target.value })} aria-label={`Quantidade na nota do item ${x.numero}`} />{passa && <div className="hint" style={{ color: "var(--red)" }}>{ordem ? "acima do que falta" : "acima do saldo"}</div>}</td>
              <td className="n">{brl(x.vu, 4)}</td><td className="n">{v ? brl(Math.round(v * x.vu * 100) / 100) : "—"}</td>
            </tr>
          ); })}{!visiveis.length && <tr><td colSpan={ordem ? 8 : 6} className="hint">Nenhum item com esse texto.</td></tr>}</tbody>
        </table></div>
        <div className="row-inline" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <span><b>{comQtd.length}</b> item(ns) · Soma dos itens <b>{brl(soma)}</b>{vNota != null && <> · Valor da nota <b>{brl(vNota)}</b></>}</span>
          <div className="row-inline"><button className="btn ghost" disabled={busy} onClick={fechar}>Voltar sem gravar</button><button className="btn" disabled={busy} onClick={salvar}>{busy ? "Gravando…" : "Gravar a nota"}</button></div>
        </div>
      </div>
    </>
  );
}

/** Item que passou para a empresa pela desistência de outra, sem aditivo: entra nos itens do contrato. */
export function ItemRepassado({ ctx, processoId, titulo, jaTem, fechar, gravou }) {
  const [edital, setEdital] = useState(null);
  const [f, setF] = useState({ item_id: null, numero: "", descricao: "", unidade: "", quantidade: "", valor_unitario: "", marca: "", data: hojeChave(), de: "", obs: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const l = await todas(() => sb.from("itens").select("id,numero,descricao,unidade,quantidade,marca,valor_ref,resultado_fornecedor,resultado_valor").eq("processo_id", processoId).order("numero"));
        if (vivo) setEdital(l.filter((i) => !jaTem.includes(Number(i.numero))));
      } catch (e) { if (vivo) setEdital([]); }
    })();
    return () => { vivo = false; };
  }, [processoId]);
  const m = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const pegar = (i) => setF({ ...f, item_id: i.id, numero: String(i.numero), descricao: i.descricao || "", unidade: i.unidade || "", quantidade: i.quantidade != null ? String(i.quantidade).replace(".", ",") : "", marca: i.marca || "", de: f.de || i.resultado_fornecedor || "" });
  const salvar = async () => {
    const numero = parseInt(f.numero, 10), q = parseNum(f.quantidade), vu = parseNum(f.valor_unitario);
    if (!(numero > 0)) return ctx.notify("Informe o número do item.");
    if (jaTem.includes(numero)) return ctx.notify(`O item nº ${numero} já está neste contrato.`);
    if (!f.descricao.trim()) return ctx.notify("Informe a descrição do item.");
    if (!(q > 0)) return ctx.notify("Informe a quantidade.");
    if (!(vu > 0)) return ctx.notify("Informe o valor unitário.");
    const obs = [`Item repassado${f.data ? ` em ${dataBR(f.data)}` : ""}${f.de.trim() ? ` pela desistência de ${f.de.trim()}` : " pela desistência de outra empresa"}, sem aditivo.`, f.obs.trim()].filter(Boolean).join(" ");
    setBusy(true);
    const { error } = await sb.rpc("incluir_item_repassado", { p: { processo_id: processoId, item_id: f.item_id, numero, descricao: f.descricao, unidade: f.unidade, quantidade: q, valor_unitario: vu, marca: f.marca, obs } });
    setBusy(false);
    if (error) return ctx.notify(errMsg(error));
    ctx.notify(`Item ${numero} incluído no contrato como repassado.`);
    gravou();
  };
  return (
    <>
      <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={fechar}>← Voltar sem gravar</button>
      <div><h2 style={{ margin: 0 }}>Item repassado à empresa</h2><span className="hint">{titulo}</span></div>
      <div className="card stack">
        <span className="hint">Para o item que passou para a empresa porque outra desistiu ou foi desclassificada, sem aditivo. Ele entra nos itens do contrato com a mesma ata e vigência dos outros, marcado como “repassado”, e passa a ter saldo para as ordens.</span>
        <b>1. Qual item do edital?</b>
        {edital === null ? <span className="hint">Carregando os itens do edital…</span> : edital.length ? (
          <Procura foco opcoes={edital} texto={(i) => `${i.numero} ${i.descricao} ${i.resultado_fornecedor || ""}`}
            linha={(i) => <><b>{i.numero}</b> · {String(i.descricao || "").slice(0, 110)}<div className="hint">{[i.quantidade != null && `${qtd(i.quantidade)} ${i.unidade || ""}`, i.resultado_fornecedor && `vencedor: ${i.resultado_fornecedor}`, i.resultado_valor != null && brl(i.resultado_valor, 4)].filter(Boolean).join(" · ")}</div></>}
            onEscolher={pegar} rotulo="Procurar o item do edital" placeholder="Digite o número ou parte da descrição do item" vazio="Nenhum item do edital com esse texto. Preencha os campos abaixo." />
        ) : <span className="hint">Não há outros itens do edital guardados neste processo. Preencha os campos abaixo.</span>}
        <b>2. Como ficou para a empresa</b>
        <div className="row-inline" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Nº do item</span><input className="input" inputMode="numeric" style={{ maxWidth: 100 }} value={f.numero} onChange={(e) => setF({ ...f, numero: e.target.value, item_id: null })} /></label>
          <label className="stack" style={{ gap: 2, flex: 1, minWidth: 260 }}><span className="hint">Descrição</span><input className="input" value={f.descricao} onChange={m("descricao")} /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Unidade</span><input className="input" style={{ maxWidth: 100 }} value={f.unidade} onChange={m("unidade")} /></label>
        </div>
        <div className="row-inline" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Quantidade</span><input className="input" inputMode="decimal" style={{ maxWidth: 140 }} value={f.quantidade} onChange={m("quantidade")} /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Valor unitário (R$)</span><input className="input" inputMode="decimal" style={{ maxWidth: 160 }} value={f.valor_unitario} onChange={m("valor_unitario")} /></label>
          <label className="stack" style={{ gap: 2, flex: 1, minWidth: 180 }}><span className="hint">Marca</span><input className="input" value={f.marca} onChange={m("marca")} /></label>
        </div>
        <div className="row-inline" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Data do repasse</span><input className="input" type="date" style={{ maxWidth: 170 }} value={f.data || ""} onChange={m("data")} /></label>
          <label className="stack" style={{ gap: 2, flex: 1, minWidth: 220 }}><span className="hint">Empresa que desistiu (se souber)</span><input className="input" value={f.de} onChange={m("de")} /></label>
          <label className="stack" style={{ gap: 2, flex: 1, minWidth: 220 }}><span className="hint">Observação</span><input className="input" value={f.obs} onChange={m("obs")} placeholder="Ex.: nº do ofício ou do e-mail do órgão" /></label>
        </div>
        <div className="row-inline" style={{ justifyContent: "flex-end" }}>
          <button className="btn ghost" disabled={busy} onClick={fechar}>Voltar sem gravar</button>
          <button className="btn" disabled={busy} onClick={salvar}>{busy ? "Gravando…" : "Incluir no contrato"}</button>
        </div>
      </div>
    </>
  );
}
