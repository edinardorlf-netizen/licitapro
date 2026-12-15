// Financeiro → 🏦 Conciliação → 🏛 Pagamentos dos órgãos (TCE-MG) — 14/12/2026, pedido do dono.
// A pessoa baixa no Portal de Dados Abertos do TCE-MG o arquivo "Despesas" (pacote de todos os municípios ou um
// município) e envia aqui; o leitor (src/tce.js) acha os pagamentos feitos à empresa e as notas de cada um, grava em
// fin_orgaos_pagamentos (reenviar só atualiza) e casa cada pagamento com o crédito do extrato e com os títulos a receber.
// Mostra o que já está certo, o que dá para ligar (fin_conciliar / fin_conciliar_varios) e as baixas a conferir.
import React, { useState, useEffect, useMemo } from "react";
import { sb, brl, errMsg } from "./util.js";
import { todas } from "./dados.js";
import { dataBR } from "./orcamento.js";
import { Quadro, Cartao } from "./FinRelatorios.jsx";
import { lerArquivoTCE, gruposDePagamento, casarComExtrato } from "./tce.js";
import { clientesPorCidade } from "./orgaosOrigens.js";
import { ehPublico } from "./erpOuro.js";

const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const SIT = {
  ligar: ["🔗 Dá para ligar", "var(--blue, #2563EB)"],
  conferir: ["⚠ Conferir", "var(--amber)"],
  sem_linha: ["🏦 Sem crédito no extrato", "var(--muted, #6B7280)"],
  sem_nf: ["🧾 Nota fora do Financeiro", "var(--muted, #6B7280)"],
  ok: ["✅ Certo", "var(--green)"],
};
const CAMPOS = ["chave", "ibge", "municipio", "orgao", "cod_orgao", "cnpj", "data", "valor", "retido", "anulado", "liquido", "ordem", "empenho", "liquidacao", "banco", "agencia", "conta_bancaria", "data_ob", "nfs", "arquivo", "lido_por", "lido_em"];

async function cidadesMG() {
  try { const c = JSON.parse(localStorage.getItem("licitapro.fin.mg7") || "null"); if (c?.length) return c; } catch { /* nada */ }
  const r = await fetch("https://servicodados.ibge.gov.br/api/v1/localidades/estados/MG/municipios");
  if (!r.ok) throw new Error("O IBGE não respondeu agora. Tente de novo.");
  const c = (await r.json()).map((m) => ({ cod7: String(m.id), nome: m.nome }));
  try { localStorage.setItem("licitapro.fin.mg7", JSON.stringify(c)); } catch { /* cheio */ }
  return c;
}

export default function PagamentosOrgaos({ ctx, pode, rec, bancos, recarregar }) {
  const { notify } = ctx;
  const [aberto, setAberto] = useState(false);
  const [pags, setPags] = useState(null);
  const [linhas, setLinhas] = useState([]);
  const [prog, setProg] = useState(null); // { arquivo, fracao, texto }
  const [soClientes, setSoClientes] = useState(true);
  const [filtro, setFiltro] = useState("ligar");
  const [busy, setBusy] = useState("");
  const [q, setQ] = useState("");

  const carregar = async () => {
    try {
      const [p, l] = await Promise.all([
        todas(() => sb.from("fin_orgaos_pagamentos").select("*").order("data")),
        todas(() => sb.from("fin_extrato_linhas").select("id,banco_id,data,valor,descricao,status,vinculo_id,extras").gt("valor", 0)),
      ]);
      setPags(p); setLinhas(l);
    } catch (e) { notify(errMsg(e)); setPags([]); }
  };
  useEffect(() => { if (aberto && !pags) carregar(); }, [aberto]);

  const enviar = async (files) => {
    if (!files.length) return;
    setBusy("ler");
    try {
      const { data: emp } = await sb.from("empresas").select("cnpj").eq("ativa", true);
      const cnpjs = (emp || []).map((e) => e.cnpj);
      const cidades = await cidadesMG();
      const nomeDe = new Map(cidades.map((c) => [c.cod7, c.nome]));
      let municipios = null;
      if (soClientes) {
        const clientes = rec.filter((t) => t.status !== "cancelado" && (t.origem === "licitacao" || ehPublico(t.cliente_nome)))
          .map((t) => ({ nome: t.cliente_nome, erp: true, municipio: (String(t.obs || "").match(/· ([^·/]+)\/[A-Z]{2}\b/) || [])[1] }));
        municipios = new Set(clientesPorCidade(clientes, cidades).grupos.map((g) => g.cidade.cod7));
        if (!municipios.size) municipios = null;
      }
      let total = 0, cortados = [];
      for (const f of files) {
        setProg({ arquivo: f.name, fracao: 0, texto: "abrindo…" });
        const r = await lerArquivoTCE(f, { cnpjs, municipios, progresso: (fracao, texto) => setProg({ arquivo: f.name, fracao, texto }) });
        if (r.cortado) cortados.push(`${f.name} (${r.lidos} municípios)`);
        const agora = new Date().toISOString(), por = quem(ctx.email);
        const lote = r.municipios.flatMap((m) => m.pagamentos.map((p) => {
          const o = { ...p, chave: `${m.ibge}|${p.seq}`, ibge: m.ibge, municipio: nomeDe.get(m.ibge) || null, arquivo: f.name, lido_por: por, lido_em: agora,
            nfs: (p.nfs.length ? p.nfs : []).map((n) => ({ numero: n.numero, serie: n.serie || "", emissao: n.emissao, valor: n.valor, chave: n.chave })) };
          return Object.fromEntries(CAMPOS.map((c) => [c, o[c] ?? null]));
        }));
        for (let i = 0; i < lote.length; i += 300) {
          const { error } = await sb.from("fin_orgaos_pagamentos").upsert(lote.slice(i, i + 300), { onConflict: "conta_id,fonte,chave" });
          if (error) throw error;
        }
        total += lote.length;
      }
      notify(`${total} pagamentos de órgãos lidos.${cortados.length ? ` Download incompleto: ${cortados.join(", ")} — baixe de novo para ter todos os municípios.` : ""}`);
      await carregar();
    } catch (e) { notify(errMsg(e)); }
    setProg(null); setBusy("");
  };

  const casados = useMemo(() => {
    if (!pags?.length) return [];
    return casarComExtrato(gruposDePagamento(pags), rec, linhas);
  }, [pags, rec, linhas]);
  const cont = useMemo(() => { const c = {}; for (const g of casados) c[g.situacao] = (c[g.situacao] || 0) + 1; return c; }, [casados]);
  const somaTit = (g) => Math.round(g.titulos.reduce((s, t) => s + Number(t.valor), 0) * 100) / 100;
  // Fecha: a soma das notas bate com o crédito; com uma nota só, aceita até 2% de diferença (juros, desconto) — pagamento parcial não.
  const fecha = (g) => g.linha && (Math.abs(somaTit(g) - Number(g.linha.valor)) <= 0.01 || (g.titulos.length === 1 && Math.abs(somaTit(g) - Number(g.linha.valor)) <= somaTit(g) * 0.02));
  const vis = casados.filter((g) => (filtro === "todas" || g.situacao === filtro) && (!q || `${g.municipio} ${g.nfs.map((n) => n.numero).join(" ")} ${g.liquido}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (a.data < b.data ? 1 : -1));
  const nomeBanco = (id) => bancos.find((b) => b.id === id)?.nome || "";

  // Liga o crédito do extrato às notas. Título já baixado sem extrato: vira "a confirmar" antes, para ficar com a data/valor do banco.
  const ligar = async (g, silencioso) => {
    const ids = g.titulos.map((t) => t.id);
    const pagos = g.titulos.filter((t) => t.status === "pago" && !t.conferir).map((t) => t.id);
    if (pagos.length) { const { error } = await sb.from("fin_receber").update({ conferir: true }).in("id", pagos); if (error) { notify(errMsg(error)); return false; } }
    const { error } = ids.length === 1
      ? await sb.rpc("fin_conciliar", { p_linha: g.linha.id, p_tipo: "receber", p_titulo: ids[0], p_por: quem(ctx.email) })
      : await sb.rpc("fin_conciliar_varios", { p_linha: g.linha.id, p_tipo: "receber", p_titulos: ids, p_por: quem(ctx.email) });
    if (error) { notify(errMsg(error)); return false; }
    if (!silencioso) { notify(`Ligado: ${brl(g.linha.valor)} de ${dataBR(g.linha.data)} → NF ${g.titulos.map((t) => t.nota_fiscal).join(", ")}.`); await carregar(); recarregar?.(); }
    return true;
  };
  const ligarTodos = async () => {
    const lista = casados.filter((g) => g.situacao === "ligar" && fecha(g));
    if (!window.confirm(`Ligar ${lista.length} créditos do extrato às notas que o TCE mostra como pagas?`)) return;
    setBusy("todos"); let n = 0;
    for (const g of lista) if (await ligar(g, true)) n++;
    notify(`${n} de ${lista.length} ligados.`); setBusy(""); await carregar(); recarregar?.();
  };
  // Conferir: junta as ligações erradas que se cruzam (ex.: duas notas de mesmo valor trocadas entre dois créditos).
  // Só corrige sozinho quando todas as notas dessas ligações têm o seu pagamento no TCE com o crédito certo.
  const ligadosDe = (l) => [l.vinculo_id, ...(l.extras || []).map((e) => e.id)].filter(Boolean);
  const correcao = (g) => {
    const grupos = [g]; const ls = new Set();
    for (let i = 0; i < grupos.length && grupos.length <= 8; i++) {
      const x = grupos[i], ids = new Set(x.titulos.map((t) => t.id));
      for (const l of linhas) if (l.status === "conciliado" && ligadosDe(l).some((id) => ids.has(id))) ls.add(l);
      if (x.linha?.status === "conciliado") ls.add(x.linha);
      for (const l of ls) for (const id of ligadosDe(l)) {
        const outro = casados.find((y) => y.situacao !== "ok" && y.titulos.some((t) => t.id === id));
        if (outro && !grupos.includes(outro)) grupos.push(outro);
      }
    }
    const nossos = new Set(grupos.flatMap((x) => x.titulos.map((t) => t.id)));
    const seguro = grupos.length <= 8 && [...ls].every((l) => ligadosDe(l).every((id) => nossos.has(id))) && grupos.every((x) => fecha(x))
      && new Set(grupos.map((x) => x.linha.id)).size === grupos.length;
    return { grupos, ls: [...ls], seguro };
  };
  const refazer = async (g) => {
    const { grupos, ls } = correcao(g);
    const txt = grupos.map((x) => `• ${brl(x.linha.valor)} de ${dataBR(x.linha.data)} → NF ${x.titulos.map((t) => t.nota_fiscal).join(", ")}`).join("\n");
    if (!window.confirm(`Desfazer ${ls.length} ligação(ões) (${ls.map((l) => `${brl(l.valor)} de ${dataBR(l.data)}`).join("; ")}) e ligar assim, como o TCE mostra:\n${txt}`)) return;
    setBusy(g.chave);
    for (const l of ls) { const { error } = await sb.rpc("fin_desconciliar", { p_linha: l.id }); if (error) { notify(errMsg(error)); setBusy(""); await carregar(); return; } }
    const { data: atual } = await sb.from("fin_receber").select("*").in("id", grupos.flatMap((x) => x.titulos.map((t) => t.id)));
    const porId = new Map((atual || []).map((t) => [t.id, t]));
    let n = 0;
    for (const x of grupos) if (await ligar({ ...x, titulos: x.titulos.map((t) => porId.get(t.id) || t) }, true)) n++;
    notify(`${n} de ${grupos.length} créditos religados.`); setBusy(""); await carregar(); recarregar?.();
  };

  const periodo = pags?.length ? `${dataBR(pags[0].data)} a ${dataBR(pags[pags.length - 1].data)}` : "";
  return (
    <Quadro titulo="🏛 Pagamentos dos órgãos (TCE-MG)" acao={<button type="button" className="btn ghost sm" onClick={() => setAberto(!aberto)}>{aberto ? "Esconder" : "Abrir"}</button>}>
      <p className="hint" style={{ margin: 0 }}>
        Confere as baixas dos órgãos públicos de Minas pelo que eles mesmos informaram ao Tribunal de Contas: cada pagamento à empresa,
        com as notas fiscais pagas, a data e o valor. O sistema casa com o crédito do extrato e mostra o que está certo, o que falta ligar e o que conferir.
      </p>
      {aberto && <>
        <details className="hint">
          <summary style={{ cursor: "pointer" }}>Como baixar o arquivo do TCE (uma vez por mês)</summary>
          <ol style={{ margin: "6px 0 0 18px", padding: 0 }}>
            <li>Abra <a href="https://dadosabertos.tce.mg.gov.br" target="_blank" rel="noreferrer">dadosabertos.tce.mg.gov.br</a> e passe pela validação de segurança.</li>
            <li>SICOM → Jurisdicionado → escolha <b>Todos Municípios</b> (ou um município) e o exercício (ano).</li>
            <li>Na linha <b>Despesas</b>, clique em Baixar (o pacote de todos tem ~1,2 GB; espere o download terminar).</li>
            <li>Envie o .zip aqui. Pode mandar vários (um por ano ou por município). Enviar de novo só atualiza.</li>
          </ol>
          O TCE recebe os dados das prefeituras com 1 a 2 meses de atraso: os pagamentos mais recentes aparecem nos meses seguintes.
        </details>
        {pode && <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <a className="btn ghost sm" href="https://dadosabertos.tce.mg.gov.br/#/public/detalhar-categoria/jurisdicionado/download" target="_blank" rel="noreferrer"
            title="Página do TCE-MG com o pacote de todos os municípios: escolha o ano e clique em Baixar na linha Despesas">🌐 Abrir o site do TCE (baixar Despesas)</a>
          <label className="btn sm" style={{ cursor: busy ? "wait" : "pointer", opacity: busy ? 0.6 : 1 }}>📎 Enviar arquivo do TCE (.zip)
            <input type="file" accept=".zip,application/zip" multiple disabled={!!busy} style={{ display: "none" }} onChange={(e) => { enviar([...e.target.files]); e.target.value = ""; }} /></label>
          <label className="hint" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={soClientes} onChange={(e) => setSoClientes(e.target.checked)} /> só as cidades dos clientes do Financeiro (mais rápido)</label>
        </div>}
        {prog && <div className="hint">⏳ {prog.arquivo}: {prog.texto} <progress value={prog.fracao} max={1} style={{ width: 200, verticalAlign: "middle" }} /></div>}
        {pags === null ? <p className="hint">Carregando…</p> : !pags.length ? <p className="hint">Nenhum pagamento lido ainda. Envie o arquivo Despesas do TCE-MG.</p> : <>
          <p className="hint" style={{ margin: 0 }}>{pags.length} pagamentos de {new Set(pags.map((p) => p.ibge)).size} municípios, {periodo}, total {brl(pags.reduce((s, p) => s + Number(p.liquido), 0))}.</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {Object.entries(SIT).map(([k, [t, c]]) => <Cartao key={k} t={t} v={cont[k] || 0} cor={filtro === k ? c : undefined} onClick={() => setFiltro(k)} />)}
            <Cartao t="Todos" v={casados.length} cor={filtro === "todas" ? "var(--text)" : undefined} onClick={() => setFiltro("todas")} />
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <input className="input" style={{ maxWidth: 260 }} placeholder="Procurar cidade, NF ou valor" value={q} onChange={(e) => setQ(e.target.value)} />
            {pode && filtro === "ligar" && casados.some((g) => g.situacao === "ligar" && fecha(g)) &&
              <button type="button" className="btn sm" disabled={!!busy} onClick={ligarTodos}>🔗 Ligar os {casados.filter((g) => g.situacao === "ligar" && fecha(g)).length}</button>}
          </div>
          <div className="card" style={{ padding: 0, overflowX: "auto" }}>
            <table className="itab compacta">
              <thead><tr><th>Pago em</th><th>Órgão</th><th className="num">Crédito esperado</th><th>Notas (TCE → Financeiro)</th><th>Extrato</th><th>Situação</th></tr></thead>
              <tbody>
                {vis.slice(0, 300).map((g) => {
                  const [t, c] = SIT[g.situacao]; const err = g.situacao === "conferir" && g.linha ? correcao(g) : null;
                  return (
                    <tr key={g.chave}>
                      <td>{dataBR(g.data)}<div className="hint">OP {[...new Set(g.pagamentos.map((p) => p.ordem))].join(", ")}</div></td>
                      <td>{g.municipio || g.ibge}{g.pagamentos[0]?.agencia && <div className="hint">{g.pagamentos[0].banco} ag. {g.pagamentos[0].agencia}</div>}</td>
                      <td className="num">{brl(g.liquido)}{g.pagamentos.some((p) => Number(p.retido)) && <div className="hint">retido {brl(g.pagamentos.reduce((s, p) => s + Number(p.retido), 0))}</div>}</td>
                      <td>{g.nfs.length ? g.nfs.map((n) => {
                        const tt = g.titulos.find((x) => String(x.nota_fiscal || "").split(/[^\d]+/).map((d) => d.replace(/^0+(?=\d)/, "")).includes(n.numero));
                        return <div key={n.numero}>NF {n.numero} · {brl(n.valor)} {tt ? <span className="hint">→ {tt.cliente_nome?.slice(0, 28)} · {tt.status === "pago" ? `pago ${dataBR(tt.pago_em)}${tt.conferir ? " (a confirmar)" : ""}` : "em aberto"}</span> : <span className="hint" style={{ color: "var(--amber)" }}>→ não está no Financeiro</span>}</div>;
                      }) : <span className="hint">sem nota no TCE</span>}</td>
                      <td>{g.linha ? <>{dataBR(g.linha.data)} · {brl(g.linha.valor)}<div className="hint">{nomeBanco(g.linha.banco_id)}{g.linha.status === "conciliado" ? " · conciliado" : ""}</div></> : <span className="hint">—</span>}</td>
                      <td>
                        <span className="tag" style={{ background: "transparent", border: `1px solid ${c}`, color: c }}>{t}</span>
                        {g.motivo && <div className="hint" style={{ maxWidth: 260 }}>{g.motivo}</div>}
                        {pode && g.situacao === "ligar" && (fecha(g)
                          ? <div><button type="button" className="btn sm" disabled={!!busy} onClick={() => ligar(g)}>🔗 Ligar</button></div>
                          : <div className="hint" style={{ color: "var(--amber)" }}>Notas {brl(somaTit(g))} × crédito {brl(g.linha.valor)}: pagamento parcial, ligue na conciliação à mão.</div>)}
                        {pode && err && (err.seguro
                          ? <div><button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => refazer(g)}>{busy === g.chave ? "…" : "↺ Desfazer e ligar certo"}</button></div>
                          : <div className="hint">Envolve notas sem pagamento claro no TCE: corrija na conciliação à mão.</div>)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {vis.length > 300 && <p className="hint" style={{ padding: 8 }}>Mostrando 300 de {vis.length}. Use a busca.</p>}
          </div>
        </>}
      </>}
    </Quadro>
  );
}
