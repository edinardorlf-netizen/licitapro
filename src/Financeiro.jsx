// =====================================================================
// LicitaPro · Financeiro (vendas privadas, fora das licitações) — 02/12/2026, pedido do dono
// Sub-abas: 📊 Análises · 📋 Contas a receber · ➕ Lançar (à mão, de orçamento aprovado, PDF do boleto)
// Tabela fin_receber (área de permissão "financeiro"). Regras em financeiro.js.
// =====================================================================
import React, { useState, useEffect, useMemo, useRef } from "react";
import { sb, brl, errMsg } from "./util.js";
import { todas } from "./dados.js";
import { paginasPdf } from "./estoque.js";
import { parcelas as parcelasDaCondicao, dataBR, nOrc } from "./orcamento.js";
import { FORMAS, hojeISO, somaDiasISO, difDias, situacao, SITUACAO, analisar, lerBoleto, soDigitos } from "./financeiro.js";

const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const pct = (v) => (v == null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);
const parseNum = (s) => { if (typeof s === "number") return s; const t = String(s || "").trim(); if (!t) return null; const v = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? v : null; };
const fmtIn = (v) => (v == null || v === "" ? "" : Number(v).toFixed(2).replace(".", ","));
const normal = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

function Quadro({ titulo, children, acao }) {
  return <div className="card stack" style={{ gap: 8 }}><div className="card-h" style={{ marginBottom: 0 }}><h2>{titulo}</h2>{acao || null}</div>{children}</div>;
}
function Cartao({ t, v, sub, cor, onClick }) {
  return (
    <button type="button" className="card" onClick={onClick} disabled={!onClick} style={{ padding: 12, textAlign: "left", cursor: onClick ? "pointer" : "default", border: cor ? `1px solid ${cor}` : undefined }}>
      <div className="hint">{t}</div><div style={{ fontSize: 20, fontWeight: 800, color: cor }}>{v}</div>{sub && <div className="hint">{sub}</div>}
    </button>
  );
}
const Situacao = ({ c }) => { const s = SITUACAO[situacao(c)]; return <span className="tag" style={{ background: "transparent", border: `1px solid ${s.cor}`, color: s.cor }}>{s.nome}</span>; };

export default function Financeiro({ ctx }) {
  const { notify } = ctx;
  const pode = ctx.pode;
  const [sub, setSub] = useState("analises");
  const [contas, setContas] = useState(null);
  const [orcs, setOrcs] = useState([]);
  const [clientes, setClientes] = useState([]);
  const [filtro, setFiltro] = useState("abertas");
  const [erro, setErro] = useState("");

  const carregar = async () => {
    try {
      const [c, o, cl] = await Promise.all([
        todas(() => sb.from("fin_receber").select("*").order("vencimento")),
        todas(() => sb.from("orcamentos").select("id,numero,data,data_resposta,cliente_id,cliente_nome,cliente_doc,condicao,status,total").order("numero", { ascending: false })),
        todas(() => sb.from("clientes").select("id,codigo,nome,cnpj_cpf").order("nome")),
      ]);
      setContas(c); setOrcs(o); setClientes(cl); setErro("");
    } catch (e) { setErro(errMsg(e)); setContas((x) => x || []); }
  };
  useEffect(() => { carregar(); }, []);

  const a = useMemo(() => (contas ? analisar(contas, orcs) : null), [contas, orcs]);
  const cab = <div className="top"><div><h1>Financeiro</h1><p>Vendas privadas: contas a receber, boletos e análises</p></div></div>;
  if (!contas) return <div className="stack">{cab}<div className="card empty">Carregando…</div></div>;

  const abrirLista = (f) => { setFiltro(f); setSub("contas"); };
  const SUBS = [["analises", "📊 Análises"], ["contas", "📋 Contas a receber", a.qtdVencidas], ...(pode ? [["lancar", "➕ Lançar"]] : [])];
  return (
    <div className="stack">
      {cab}
      {erro && <div className="alerta-lance ruim">{erro}</div>}
      {(a.qtdVencidas > 0 || a.qtdEm7 > 0) && (
        <div className="alerta-lance ruim" role="alert" style={{ cursor: "pointer" }} onClick={() => abrirLista(a.qtdVencidas ? "vencidas" : "semana")}>
          {a.qtdVencidas > 0 && <>⚠ {a.qtdVencidas} conta(s) vencida(s): {brl(a.vencido)}. </>}
          {a.qtdEm7 > 0 && <>{a.qtdEm7} vencem nos próximos 7 dias: {brl(a.em7)}. </>}Clique para ver.
        </div>
      )}
      <div className="seg cats" role="tablist">
        {SUBS.map(([id, nome, c]) => <button key={id} type="button" role="tab" aria-selected={sub === id} className={sub === id ? "on" : ""} onClick={() => setSub(id)}>{nome}{c ? <span className="cnt">{c}</span> : null}</button>)}
      </div>
      {sub === "analises" && <Analises a={a} abrirLista={abrirLista} irLancar={pode ? () => setSub("lancar") : null} />}
      {sub === "contas" && <Contas ctx={ctx} pode={pode} contas={contas} setContas={setContas} filtro={filtro} setFiltro={setFiltro} orcs={orcs} />}
      {sub === "lancar" && pode && <Lancar ctx={ctx} clientes={clientes} orcs={orcs} semConta={a.semConta} depois={async () => { await carregar(); }} />}
      {!pode && <p className="hint">Seu perfil (ou este aparelho) só consulta o financeiro. Lançar e dar baixa é no computador, por quem tem “Altera” em Financeiro.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------
// 📊 Análises
// ---------------------------------------------------------------------
function Barras({ dados }) {
  const max = Math.max(1, ...dados.map((d) => Math.max(d.recebido + d.previsto + d.vencido, d.vendas)));
  const h = 150;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: h + 22, overflowX: "auto", paddingBottom: 2 }}>
        {dados.map((d) => (
          <div key={d.ym} style={{ flex: "1 0 34px", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }} title={`${d.nome}\nRecebido: ${brl(d.recebido)}\nA receber: ${brl(d.previsto)}\nVencido: ${brl(d.vencido)}\nVendas aprovadas: ${brl(d.vendas)}`}>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: h }}>
              <div style={{ width: 12, display: "flex", flexDirection: "column-reverse", height: h }}>
                <div style={{ height: (d.recebido / max) * h, background: "var(--green)", borderRadius: "3px 3px 0 0" }} />
                <div style={{ height: (d.vencido / max) * h, background: "var(--red)" }} />
                <div style={{ height: (d.previsto / max) * h, background: "#93C5FD" }} />
              </div>
              <div style={{ width: 8, height: (d.vendas / max) * h, background: "#CBD5E1", borderRadius: "3px 3px 0 0" }} />
            </div>
            <span className="hint" style={{ fontSize: 10.5 }}>{d.nome}</span>
          </div>
        ))}
      </div>
      <div className="row-inline hint" style={{ gap: 12, flexWrap: "wrap", fontSize: 11.5 }}>
        <span><i style={{ display: "inline-block", width: 10, height: 10, background: "var(--green)", borderRadius: 2 }} /> Recebido</span>
        <span><i style={{ display: "inline-block", width: 10, height: 10, background: "var(--red)", borderRadius: 2 }} /> Vencido</span>
        <span><i style={{ display: "inline-block", width: 10, height: 10, background: "#93C5FD", borderRadius: 2 }} /> A receber</span>
        <span><i style={{ display: "inline-block", width: 10, height: 10, background: "#CBD5E1", borderRadius: 2 }} /> Vendas aprovadas (orçamentos)</span>
      </div>
    </div>
  );
}

function Analises({ a, abrirLista, irLancar }) {
  return (
    <div className="stack">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
        <Cartao t="A receber (em aberto)" v={brl(a.aReceber)} sub={`${a.qtdAbertas} conta(s)`} onClick={() => abrirLista("abertas")} />
        <Cartao t="Vencido" v={brl(a.vencido)} sub={`${a.qtdVencidas} conta(s) · ${pct(a.inadimplencia)} do em aberto`} cor={a.vencido > 0 ? "var(--red)" : undefined} onClick={() => abrirLista("vencidas")} />
        <Cartao t="Vence nos próximos 7 dias" v={brl(a.em7)} sub={`${a.qtdEm7} conta(s)`} cor={a.em7 > 0 ? "var(--amber)" : undefined} onClick={() => abrirLista("semana")} />
        <Cartao t="Recebido neste mês" v={brl(a.recebidoMes)} cor="var(--green)" onClick={() => abrirLista("pagas")} />
        <Cartao t="Prazo médio de recebimento" v={a.prazoMedio == null ? "—" : `${a.prazoMedio} dias`} sub={a.pontualidade == null ? "da emissão ao recebimento" : `${pct(a.pontualidade)} pagas em dia`} />
      </div>
      {a.semConta.length > 0 && (
        <div className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>
          {a.semConta.length} orçamento(s) aprovado(s) ainda sem conta a receber ({brl(a.semConta.reduce((s, o) => s + Number(o.total || 0), 0))}).
          {irLancar && <> <button type="button" className="btn ghost sm" style={{ marginLeft: 6 }} onClick={irLancar}>Lançar agora</button></>}
        </div>
      )}
      <Quadro titulo="Mês a mês (12 meses para trás e 6 à frente)"><Barras dados={a.porMes} /></Quadro>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 12 }}>
        <Quadro titulo="Vencidas por tempo de atraso">
          <table className="itab"><thead><tr><th>Atraso</th><th className="n">Contas</th><th className="n">Valor</th></tr></thead>
            <tbody>{a.faixas.map((f) => <tr key={f.nome}><td>{f.nome}</td><td className="n">{f.qtd}</td><td className="n" style={{ color: f.valor ? "var(--red)" : undefined }}>{brl(f.valor)}</td></tr>)}</tbody>
          </table>
        </Quadro>
        <Quadro titulo="Previsão de recebimento">
          <table className="itab"><thead><tr><th>Mês</th><th className="n">A receber</th></tr></thead>
            <tbody>{a.porMes.filter((m) => m.previsto > 0).map((m) => <tr key={m.ym}><td>{m.nome}</td><td className="n">{brl(m.previsto)}</td></tr>)}</tbody>
          </table>
          {!a.porMes.some((m) => m.previsto > 0) && <div className="empty">Nada a receber nos próximos meses.</div>}
        </Quadro>
      </div>
      <Quadro titulo="Por cliente">
        {!a.porCliente.length ? <div className="empty">Nenhuma conta lançada ainda.</div> : (
          <div style={{ overflowX: "auto" }}>
            <table className="itab"><thead><tr><th>Cliente</th><th className="n">Em aberto</th><th className="n">Vencido</th><th className="n">Mais antigo vencido</th><th className="n">Recebido</th><th className="n">Atraso médio ao pagar</th></tr></thead>
              <tbody>{a.porCliente.map((x) => (
                <tr key={x.cliente} style={x.vencido > 0 ? { background: "#FEF2F2" } : undefined}>
                  <td>{x.cliente}</td><td className="n">{brl(x.aberto)}</td><td className="n" style={{ color: x.vencido ? "var(--red)" : undefined, fontWeight: x.vencido ? 700 : 400 }}>{brl(x.vencido)}</td>
                  <td className="n">{x.diasVencido ? `${x.diasVencido} dias` : "—"}</td><td className="n">{brl(x.recebido)}</td>
                  <td className="n">{x.atrasoMedio == null ? "—" : x.atrasoMedio > 0 ? `${x.atrasoMedio} dias` : "em dia"}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Quadro>
    </div>
  );
}

// ---------------------------------------------------------------------
// 📋 Contas a receber
// ---------------------------------------------------------------------
const FILTROS = [["abertas", "Em aberto"], ["vencidas", "Vencidas"], ["semana", "Vencem em 7 dias"], ["pagas", "Recebidas"], ["canceladas", "Canceladas"], ["todas", "Todas"]];

function Contas({ ctx, pode, contas, setContas, filtro, setFiltro, orcs }) {
  const { notify } = ctx;
  const [q, setQ] = useState("");
  const [baixa, setBaixa] = useState(null); // { id, data, valor }
  const hoje = hojeISO();
  const orcPorId = useMemo(() => new Map(orcs.map((o) => [o.id, o])), [orcs]);
  const vis = contas.filter((c) => {
    const s = situacao(c, hoje);
    if (filtro === "abertas" && c.status !== "aberto") return false;
    if (filtro === "vencidas" && s !== "vencido") return false;
    if (filtro === "semana" && !(s === "hoje" || s === "semana")) return false;
    if (filtro === "pagas" && c.status !== "pago") return false;
    if (filtro === "canceladas" && c.status !== "cancelado") return false;
    if (q) { const t = normal(q); if (!normal([c.cliente_nome, c.descricao, c.nosso_numero, c.linha_digitavel, c.obs].join(" ")).includes(t)) return false; }
    return true;
  });
  if (filtro === "pagas") vis.sort((x, y) => String(y.pago_em || "").localeCompare(String(x.pago_em || "")));
  const total = vis.reduce((s, c) => s + Number(c.status === "pago" ? c.valor_pago ?? c.valor : c.valor), 0);

  const salvar = async (id, patch) => {
    const { data, error } = await sb.from("fin_receber").update({ ...patch, alterado_em: new Date().toISOString(), alterado_por: quem(ctx.email) }).eq("id", id).select().single();
    if (error) { notify(errMsg(error)); return false; }
    setContas((cs) => cs.map((c) => (c.id === id ? data : c)));
    return true;
  };
  const darBaixa = async () => {
    const v = parseNum(baixa.valor);
    if (!baixa.data) return notify("Informe a data do recebimento.");
    if (!(v > 0)) return notify("Informe o valor recebido.");
    if (await salvar(baixa.id, { status: "pago", pago_em: baixa.data, valor_pago: v })) { notify("Recebimento registrado."); setBaixa(null); }
  };
  const apagar = async (c) => {
    if (!window.confirm(`Apagar de vez a conta de ${c.cliente_nome} (${brl(c.valor)}, vencimento ${dataBR(c.vencimento)})? Prefira “Cancelar” se ela só não vale mais.`)) return;
    const { error } = await sb.from("fin_receber").delete().eq("id", c.id);
    if (error) return notify(errMsg(error));
    setContas((cs) => cs.filter((x) => x.id !== c.id));
  };
  const copiar = async (t) => { try { await navigator.clipboard.writeText(soDigitos(t)); notify("Linha digitável copiada."); } catch { window.prompt("Copie a linha digitável:", soDigitos(t)); } };

  return (
    <div className="stack">
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select className="input" style={{ width: "auto" }} value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtro">{FILTROS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
        <input className="input" style={{ flex: "1 1 240px", maxWidth: 360 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente, descrição, nosso número…" aria-label="Buscar" />
        <span className="hint">{vis.length} conta(s) · <b>{brl(total)}</b></span>
      </div>
      {!vis.length ? <div className="card empty">Nada com esse filtro.</div> : (
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          <table className="itab">
            <thead><tr><th>Vencimento</th><th>Cliente</th><th>Descrição</th><th className="n">Parcela</th><th className="n">Valor</th><th>Forma</th><th>Situação</th>{pode && <th>Ações</th>}</tr></thead>
            <tbody>{vis.map((c) => {
              const o = c.orcamento_id && orcPorId.get(c.orcamento_id);
              const s = situacao(c, hoje);
              return (
                <React.Fragment key={c.id}>
                  <tr style={s === "vencido" ? { background: "#FEF2F2" } : undefined}>
                    <td style={{ whiteSpace: "nowrap" }}>{dataBR(c.vencimento)}{s === "vencido" && <div className="hint" style={{ color: "var(--red)" }}>{difDias(hoje, c.vencimento)} dias</div>}</td>
                    <td style={{ minWidth: 160 }}>{c.cliente_nome}{c.cliente_doc && <div className="hint">{c.cliente_doc}</div>}</td>
                    <td style={{ minWidth: 160 }}>{c.descricao || "—"}{o && <div className="hint">Orçamento nº {nOrc(o.numero)}</div>}{c.nosso_numero && <div className="hint">Nosso nº {c.nosso_numero}</div>}</td>
                    <td className="n">{c.parcelas > 1 ? `${c.parcela}/${c.parcelas}` : "única"}</td>
                    <td className="n">{brl(c.valor)}{c.status === "pago" && c.valor_pago != null && Number(c.valor_pago) !== Number(c.valor) && <div className="hint">recebido {brl(c.valor_pago)}</div>}</td>
                    <td>{c.forma}{c.linha_digitavel && <div><button type="button" className="linklike hint" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textDecoration: "underline" }} onClick={() => copiar(c.linha_digitavel)} title={c.linha_digitavel}>copiar linha</button></div>}</td>
                    <td style={{ whiteSpace: "nowrap" }}><Situacao c={c} />{c.status === "pago" && c.pago_em && <div className="hint">em {dataBR(c.pago_em)}</div>}</td>
                    {pode && <td style={{ whiteSpace: "nowrap" }}>
                      {c.status === "aberto" && <button type="button" className="btn sm" onClick={() => setBaixa({ id: c.id, data: hoje, valor: fmtIn(c.valor) })}>✅ Recebido</button>}
                      {c.status !== "aberto" && <button type="button" className="btn ghost sm" onClick={() => salvar(c.id, { status: "aberto", pago_em: null, valor_pago: null })}>Reabrir</button>}
                      {c.status === "aberto" && <button type="button" className="btn ghost sm" onClick={() => window.confirm("Cancelar esta conta? Ela sai do em aberto e das análises (dá para reabrir).") && salvar(c.id, { status: "cancelado" })}>Cancelar</button>}
                      {ctx.admin && <button type="button" className="btn ghost sm" onClick={() => apagar(c)} title="Apagar de vez">🗑</button>}
                    </td>}
                  </tr>
                  {baixa && baixa.id === c.id && (
                    <tr><td colSpan={pode ? 8 : 7} style={{ background: "var(--green-soft)" }}>
                      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                        <label className="stack" style={{ gap: 2 }}><span className="hint">Recebido em</span><input className="input mini" type="date" value={baixa.data} onChange={(e) => setBaixa({ ...baixa, data: e.target.value })} /></label>
                        <label className="stack" style={{ gap: 2 }}><span className="hint">Valor recebido (R$)</span><input className="input mini" style={{ width: 110 }} inputMode="decimal" value={baixa.valor} onChange={(e) => setBaixa({ ...baixa, valor: e.target.value })} /></label>
                        <button type="button" className="btn sm" onClick={darBaixa}>Gravar recebimento</button>
                        <button type="button" className="btn ghost sm" onClick={() => setBaixa(null)}>Voltar</button>
                        <span className="hint">Valor diferente = juros, multa ou desconto.</span>
                      </div>
                    </td></tr>
                  )}
                </React.Fragment>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// ➕ Lançar: à mão · de orçamento aprovado · PDF do boleto
// ---------------------------------------------------------------------
function Lancar({ ctx, clientes, orcs, semConta, depois }) {
  const [modo, setModo] = useState(semConta.length ? "orcamento" : "mao");
  return (
    <div className="stack">
      <div className="seg" role="tablist">
        {[["orcamento", `🧾 De orçamento aprovado${semConta.length ? ` (${semConta.length})` : ""}`], ["boleto", "📄 PDF do boleto"], ["mao", "✍ À mão"]].map(([k, t]) => <button key={k} type="button" className={modo === k ? "on" : ""} onClick={() => setModo(k)}>{t}</button>)}
      </div>
      {modo === "orcamento" && <DeOrcamento ctx={ctx} semConta={semConta} depois={depois} />}
      {modo === "mao" && <AMao ctx={ctx} clientes={clientes} depois={depois} />}
      {modo === "boleto" && <DeBoleto ctx={ctx} clientes={clientes} orcs={orcs} depois={depois} />}
    </div>
  );
}

/** Grade de parcelas editável + gravação (usada por "à mão" e "de orçamento") */
function Parcelas({ ctx, base, linhas, setLinhas, depois, limpar }) {
  const [busy, setBusy] = useState(false);
  const total = linhas.reduce((s, l) => s + (parseNum(l.valor) || 0), 0);
  const gravar = async () => {
    if (!base.cliente_nome.trim()) return ctx.notify("Informe o cliente.");
    const ok = linhas.every((l) => l.vencimento && parseNum(l.valor) > 0);
    if (!linhas.length || !ok) return ctx.notify("Cada parcela precisa de vencimento e valor.");
    setBusy(true);
    const rows = linhas.map((l, i) => ({ ...base, cliente_nome: base.cliente_nome.trim(), parcela: i + 1, parcelas: linhas.length, vencimento: l.vencimento, valor: parseNum(l.valor), criado_por: quem(ctx.email) }));
    const { error } = await sb.from("fin_receber").insert(rows);
    setBusy(false);
    if (error) return ctx.notify(errMsg(error));
    ctx.notify(`${rows.length} conta(s) a receber lançada(s): ${brl(total)}.`);
    limpar(); await depois();
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <table className="itab" style={{ maxWidth: 520 }}>
        <thead><tr><th>Parcela</th><th>Vencimento</th><th className="n">Valor (R$)</th><th /></tr></thead>
        <tbody>{linhas.map((l, i) => (
          <tr key={i}>
            <td>{i + 1}/{linhas.length}</td>
            <td><input className="input mini" type="date" value={l.vencimento} onChange={(e) => setLinhas(linhas.map((x, k) => (k === i ? { ...x, vencimento: e.target.value } : x)))} /></td>
            <td className="n"><input className="input mini" style={{ width: 110, textAlign: "right" }} inputMode="decimal" value={l.valor} onChange={(e) => setLinhas(linhas.map((x, k) => (k === i ? { ...x, valor: e.target.value } : x)))} /></td>
            <td>{linhas.length > 1 && <button type="button" className="btn ghost sm" onClick={() => setLinhas(linhas.filter((_, k) => k !== i))} aria-label="Tirar parcela">✕</button>}</td>
          </tr>
        ))}</tbody>
      </table>
      <div className="row-inline" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn ghost sm" onClick={() => setLinhas([...linhas, { vencimento: somaDiasISO(linhas.length ? linhas[linhas.length - 1].vencimento : hojeISO(), 30), valor: "" }])}>➕ Parcela</button>
        <span>Total: <b>{brl(total)}</b></span>
        <button type="button" className="btn" disabled={busy} onClick={gravar}>{busy ? <span className="spin" /> : null}Lançar {linhas.length} conta(s)</button>
      </div>
    </div>
  );
}

const dividir = (total, n, primeiro, intervalo) => {
  const t = Number(total) || 0, q = Math.max(1, Number(n) || 1);
  const p = Math.round((t / q) * 100) / 100;
  return Array.from({ length: q }, (_, i) => ({ vencimento: somaDiasISO(primeiro, i * (Number(intervalo) || 30)), valor: fmtIn(i === q - 1 ? Math.round((t - p * (q - 1)) * 100) / 100 : p) }));
};

function SeletorForma({ forma, setForma }) {
  return <label className="stack" style={{ gap: 2 }}><span className="hint">Forma</span><select className="input mini" value={forma} onChange={(e) => setForma(e.target.value)}>{FORMAS.map((f) => <option key={f}>{f}</option>)}</select></label>;
}

function DeOrcamento({ ctx, semConta, depois }) {
  const [id, setId] = useState("");
  const [forma, setForma] = useState("Boleto");
  const [linhas, setLinhas] = useState([]);
  const o = semConta.find((x) => x.id === id);
  useEffect(() => {
    if (!o) return setLinhas([]);
    const base = o.data_resposta || o.data || hojeISO();
    const p = parcelasDaCondicao(o.condicao, o.total, base);
    setLinhas(p.length ? p.map((x) => ({ vencimento: x.data, valor: fmtIn(x.valor) })) : dividir(o.total, 1, somaDiasISO(base, 30), 30));
  }, [id]);
  if (!semConta.length) return <div className="card empty">Todos os orçamentos aprovados já têm conta a receber. Quando um orçamento for aprovado na aba Orçamentos, ele aparece aqui.</div>;
  return (
    <Quadro titulo="🧾 Lançar a partir de orçamento aprovado">
      <select className="input" value={id} onChange={(e) => setId(e.target.value)} aria-label="Orçamento">
        <option value="">Escolha o orçamento aprovado…</option>
        {semConta.map((x) => <option key={x.id} value={x.id}>{`Nº ${nOrc(x.numero)} · ${x.cliente_nome} · ${brl(x.total)} · ${dataBR(x.data_resposta || x.data)}${x.condicao ? ` · ${x.condicao}` : ""}`}</option>)}
      </select>
      {o && <>
        <p className="hint" style={{ margin: 0 }}>Parcelas sugeridas pela condição “{o.condicao || "—"}”, contando da aprovação. Ajuste se precisar.</p>
        <div className="row-inline" style={{ gap: 8 }}><SeletorForma forma={forma} setForma={setForma} /></div>
        <Parcelas ctx={ctx} linhas={linhas} setLinhas={setLinhas} depois={depois} limpar={() => setId("")}
          base={{ cliente_id: o.cliente_id, cliente_nome: o.cliente_nome, cliente_doc: o.cliente_doc || null, orcamento_id: o.id, descricao: `Orçamento nº ${nOrc(o.numero)}`, forma, emissao: o.data_resposta || o.data || hojeISO() }} />
      </>}
    </Quadro>
  );
}

function CampoCliente({ clientes, nome, setNome, setCli }) {
  return (
    <label className="stack" style={{ gap: 2, flex: "1 1 260px" }}><span className="hint">Cliente</span>
      <input className="input" list="fin-clientes" value={nome} onChange={(e) => { setNome(e.target.value); const c = clientes.find((x) => normal(x.nome) === normal(e.target.value)); setCli(c || null); }} placeholder="Nome do cliente" />
      <datalist id="fin-clientes">{clientes.map((c) => <option key={c.id} value={c.nome} />)}</datalist>
    </label>
  );
}

function AMao({ ctx, clientes, depois }) {
  const [nome, setNome] = useState("");
  const [cli, setCli] = useState(null);
  const [desc, setDesc] = useState("");
  const [total, setTotal] = useState("");
  const [qtd, setQtd] = useState("1");
  const [primeiro, setPrimeiro] = useState(somaDiasISO(hojeISO(), 30));
  const [intervalo, setIntervalo] = useState("30");
  const [forma, setForma] = useState("Boleto");
  const [linhas, setLinhas] = useState([]);
  const gerar = () => { const t = parseNum(total); if (!(t > 0)) return ctx.notify("Informe o valor total."); setLinhas(dividir(t, qtd, primeiro, intervalo)); };
  return (
    <Quadro titulo="✍ Lançar à mão">
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <CampoCliente clientes={clientes} nome={nome} setNome={setNome} setCli={setCli} />
        <label className="stack" style={{ gap: 2, flex: "1 1 220px" }}><span className="hint">Descrição</span><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Ex.: venda de material, NF 123" /></label>
      </div>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="stack" style={{ gap: 2 }}><span className="hint">Valor total (R$)</span><input className="input mini" style={{ width: 120 }} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} /></label>
        <label className="stack" style={{ gap: 2 }}><span className="hint">Nº de parcelas</span><input className="input mini" style={{ width: 70 }} inputMode="numeric" value={qtd} onChange={(e) => setQtd(e.target.value.replace(/\D/g, ""))} /></label>
        <label className="stack" style={{ gap: 2 }}><span className="hint">1º vencimento</span><input className="input mini" type="date" value={primeiro} onChange={(e) => setPrimeiro(e.target.value)} /></label>
        <label className="stack" style={{ gap: 2 }}><span className="hint">A cada (dias)</span><input className="input mini" style={{ width: 70 }} inputMode="numeric" value={intervalo} onChange={(e) => setIntervalo(e.target.value.replace(/\D/g, ""))} /></label>
        <SeletorForma forma={forma} setForma={setForma} />
        <button type="button" className="btn ghost sm" onClick={gerar}>Montar parcelas</button>
      </div>
      {linhas.length > 0 && <Parcelas ctx={ctx} linhas={linhas} setLinhas={setLinhas} depois={depois}
        limpar={() => { setNome(""); setCli(null); setDesc(""); setTotal(""); setQtd("1"); setLinhas([]); }}
        base={{ cliente_id: cli ? cli.id : null, cliente_nome: nome, cliente_doc: cli ? cli.cnpj_cpf || null : null, descricao: desc.trim() || null, forma }} />}
    </Quadro>
  );
}

function DeBoleto({ ctx, clientes, orcs, depois }) {
  const inp = useRef(null);
  const [lidos, setLidos] = useState([]); // [{ arquivo, ...boleto, nome, cli, orcamento_id, erro }]
  const [busy, setBusy] = useState("");
  const aprovados = orcs.filter((o) => o.status === "Aprovado");
  const acharCliente = (b) => {
    const d = soDigitos(b.doc);
    return (d && clientes.find((c) => soDigitos(c.cnpj_cpf) === d)) || clientes.find((c) => b.pagador && normal(c.nome) === normal(b.pagador)) || null;
  };
  const ler = async (files) => {
    if (!files || !files.length) return;
    setBusy("ler");
    const out = [];
    for (const f of files) {
      try {
        const b = lerBoleto(await paginasPdf(await f.arrayBuffer()));
        const cli = acharCliente(b);
        out.push({ arquivo: f.name, ...b, nome: cli ? cli.nome : b.pagador, cli, orcamento_id: "", valorTxt: fmtIn(b.valor), venc: b.vencimento || "", desc: "" });
      } catch (e) { out.push({ arquivo: f.name, erro: errMsg(e) }); }
    }
    setLidos((x) => [...x, ...out]);
    setBusy("");
    if (inp.current) inp.current.value = "";
  };
  const muda = (i, patch) => setLidos((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const gravar = async () => {
    const ok = lidos.filter((l) => !l.erro);
    for (const l of ok) {
      if (!String(l.nome || "").trim()) return ctx.notify(`${l.arquivo}: informe o cliente.`);
      if (!l.venc || !(parseNum(l.valorTxt) > 0)) return ctx.notify(`${l.arquivo}: confira vencimento e valor.`);
    }
    setBusy("gravar");
    const rows = ok.map((l) => ({
      cliente_id: l.cli ? l.cli.id : null, cliente_nome: l.nome.trim(), cliente_doc: l.doc || (l.cli && l.cli.cnpj_cpf) || null,
      orcamento_id: l.orcamento_id || null, descricao: l.desc.trim() || null, valor: parseNum(l.valorTxt), vencimento: l.venc, forma: "Boleto",
      linha_digitavel: l.linha_digitavel, nosso_numero: l.nosso_numero, banco: l.banco, criado_por: quem(ctx.email),
    }));
    const { error } = await sb.from("fin_receber").insert(rows);
    setBusy("");
    if (error) return ctx.notify(/fin_receber_linha_idx|duplicate/i.test(errMsg(error)) ? "Um desses boletos já está lançado (mesma linha digitável). Nada foi gravado." : errMsg(error));
    ctx.notify(`${rows.length} boleto(s) lançado(s).`);
    setLidos([]); await depois();
  };
  return (
    <Quadro titulo="📄 Ler PDF do boleto">
      <p className="hint" style={{ margin: 0 }}>Escolha um ou mais PDFs de boleto emitidos para os clientes. O sistema tira valor e vencimento da linha digitável, o banco, o nosso número e o pagador; confira antes de lançar. O mesmo boleto não entra duas vezes.</p>
      <div className="row-inline" style={{ gap: 8 }}>
        <input ref={inp} type="file" accept=".pdf,application/pdf" multiple style={{ display: "none" }} onChange={(e) => ler([...e.target.files])} />
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => inp.current && inp.current.click()}>{busy === "ler" ? <span className="spin" /> : null}Escolher PDF(s)</button>
        {lidos.length > 0 && <button type="button" className="btn ghost sm" onClick={() => setLidos([])}>Limpar</button>}
      </div>
      {lidos.map((l, i) => (
        <div key={i} className="card stack" style={{ gap: 6, padding: 12 }}>
          <div className="row-inline" style={{ justifyContent: "space-between", gap: 8 }}><b>{l.arquivo}</b><button type="button" className="btn ghost sm" onClick={() => setLidos(lidos.filter((_, k) => k !== i))}>✕</button></div>
          {l.erro ? <div className="alerta-lance ruim">{l.erro}</div> : <>
            {l.avisos.map((a) => <div key={a} className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>{a}</div>)}
            <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label className="stack" style={{ gap: 2, flex: "1 1 240px" }}><span className="hint">Cliente (pagador){l.cli ? " · cadastrado" : ""}</span>
                <input className="input" list="fin-clientes-b" value={l.nome} onChange={(e) => { const c = clientes.find((x) => normal(x.nome) === normal(e.target.value)); muda(i, { nome: e.target.value, cli: c || null }); }} />
              </label>
              <label className="stack" style={{ gap: 2 }}><span className="hint">CNPJ/CPF</span><input className="input mini" style={{ width: 160 }} value={l.doc} onChange={(e) => muda(i, { doc: e.target.value })} /></label>
              <label className="stack" style={{ gap: 2 }}><span className="hint">Vencimento</span><input className="input mini" type="date" value={l.venc} onChange={(e) => muda(i, { venc: e.target.value })} /></label>
              <label className="stack" style={{ gap: 2 }}><span className="hint">Valor (R$)</span><input className="input mini" style={{ width: 110 }} inputMode="decimal" value={l.valorTxt} onChange={(e) => muda(i, { valorTxt: e.target.value })} /></label>
            </div>
            <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label className="stack" style={{ gap: 2, flex: "1 1 240px" }}><span className="hint">Orçamento (opcional)</span>
                <select className="input mini" value={l.orcamento_id} onChange={(e) => muda(i, { orcamento_id: e.target.value })}>
                  <option value="">—</option>
                  {aprovados.map((o) => <option key={o.id} value={o.id}>{`Nº ${nOrc(o.numero)} · ${o.cliente_nome} · ${brl(o.total)}`}</option>)}
                </select>
              </label>
              <label className="stack" style={{ gap: 2, flex: "1 1 200px" }}><span className="hint">Descrição</span><input className="input mini" value={l.desc} onChange={(e) => muda(i, { desc: e.target.value })} placeholder="Ex.: NF 123" /></label>
            </div>
            <div className="hint">{l.banco || "banco ?"} · nosso nº {l.nosso_numero || "—"} · {l.linha_digitavel || "sem linha digitável"}</div>
          </>}
        </div>
      ))}
      <datalist id="fin-clientes-b">{clientes.map((c) => <option key={c.id} value={c.nome} />)}</datalist>
      {lidos.some((l) => !l.erro) && <div><button type="button" className="btn" disabled={!!busy} onClick={gravar}>{busy === "gravar" ? <span className="spin" /> : null}Lançar {lidos.filter((l) => !l.erro).length} boleto(s)</button></div>}
    </Quadro>
  );
}
