// =====================================================================
// LicitaPro · Financeiro → 💳 Dívidas (09/12/2026, pedido do dono: plano de pagamento dos empréstimos).
// Tabelas fin_dividas (uma linha por dívida) e fin_dividas_plano (orçamento/estratégia, um por conta). Cálculos em dividas.js.
// Quanto sobra por mês vem da 🧮 Impostos (fin_impostos: faturamento, custo, folha, despesas) — é só referência.
// =====================================================================
import React, { useState, useEffect, useMemo } from "react";
import { sb, brl, errMsg } from "./util.js";
import { hojeISO, mesDe, nomeMes } from "./financeiro.js";
import { projetar } from "./impostos.js";
import { TIPOS, ESTRATEGIAS, simular, comparar, resumo, mesesParaQuitar, parcelaPrice, somaMes } from "./dividas.js";
import { Quadro, Cartao } from "./FinRelatorios.jsx";

const parseNum = (s) => { if (typeof s === "number") return s; const t = String(s ?? "").trim(); if (!t) return null; const v = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? v : null; };
const fmtIn = (v) => (v == null || v === "" ? "" : String(Math.round(Number(v) * 100) / 100).replace(".", ","));
const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const pctTxt = (v) => `${String(Math.round((Number(v) || 0) * 100) / 100).replace(".", ",")}%`;
const VAZIA = { credor: "", tipo: "banco", saldo: "", juros_mes: "", parcela: "", parcelas_restantes: "", so_juros: false, dia_vencimento: "", garantia: "", negociavel: true, prioridade: "", obs: "" };

export default function Dividas({ ctx, pode }) {
  const mesAtual = mesDe(hojeISO());
  const mesInicial = somaMes(mesAtual, 0);
  const [lista, setLista] = useState(null);
  const [plano, setPlano] = useState({ orcamento: null, estrategia: "avalanche" });
  const [imp, setImp] = useState(null);
  const [form, setForm] = useState(null); // {…dívida} em edição
  const [erro, setErro] = useState("");
  const [mexeuPlano, setMexeuPlano] = useState(false);
  const [ese, setEse] = useState({ id: "", juros: "", parcela: "", prazo: "" });
  const [nLancar, setNLancar] = useState(3);
  const [ocupado, setOcupado] = useState(false);

  const carregar = async () => {
    const [d, p, i] = await Promise.all([
      sb.from("fin_dividas").select("*").order("criado_em"),
      sb.from("fin_dividas_plano").select("dados").maybeSingle(),
      sb.from("fin_impostos").select("dados").maybeSingle(),
    ]);
    if (d.error) setErro(errMsg(d.error));
    setLista(d.data || []);
    if (p.data && p.data.dados) setPlano((x) => ({ ...x, ...p.data.dados }));
    setImp((i.data && i.data.dados) || null);
  };
  useEffect(() => { carregar(); }, []);

  // Quanto sobra por mês (referência) a partir da aba Impostos
  const sobra = useMemo(() => {
    if (!imp || !imp.receitas) return null;
    const r = projetar({ receitas: imp.receitas, premissas: imp.premissas || {}, horizonte: 1, mesAtual });
    if (!r.media) return null;
    const p = r.p, l0 = r.linhas[0];
    const regime = imp.regime || "simples";
    const imposto = l0[regime] && l0[regime].total != null ? l0[regime].total : l0.simples.total ?? l0.presumido.total;
    const venda = r.media, custo = venda * (p.pctCmv || 0) / 100;
    const folha = (Number(p.folha) || 0) + (Number(p.prolabore) || 0), desp = Number(p.despesas) || 0;
    return { venda, custo, folha, desp, imposto, regime, sobra: venda - custo - folha - desp - imposto, cmv: p.pctCmv };
  }, [imp, mesAtual]);

  const ativas = useMemo(() => (lista || []).filter((d) => d.ativo !== false), [lista]);
  const res = useMemo(() => resumo(ativas), [ativas]);
  const orcamento = plano.orcamento != null ? Number(plano.orcamento) : res.minimos;
  const temManual = ativas.some((d) => d.prioridade != null);
  const comp = useMemo(() => comparar({ dividas: ativas, orcamento, mesInicial, ordemManual: temManual }), [ativas, orcamento, mesInicial, temManual]);
  const est = comp[plano.estrategia] ? plano.estrategia : "avalanche";
  const sim = comp[est];

  const eseSim = useMemo(() => {
    const d = ativas.find((x) => x.id === ese.id);
    if (!d) return null;
    const juros = parseNum(ese.juros) ?? Number(d.juros_mes);
    const prazo = parseNum(ese.prazo);
    let parcela = parseNum(ese.parcela);
    if (parcela == null && prazo) parcela = parcelaPrice(d.saldo, juros, prazo);
    const nova = { ...d, juros_mes: juros, parcela: parcela ?? d.parcela, so_juros: parcela != null ? false : d.so_juros };
    const depois = simular({ dividas: ativas.map((x) => (x.id === d.id ? nova : x)), orcamento, estrategia: est, mesInicial });
    return { d, nova, depois };
  }, [ese, ativas, orcamento, est, mesInicial]);

  if (!lista) return <div className="card empty">{erro || "Carregando…"}</div>;

  const salvarPlano = async () => {
    const { error } = await sb.from("fin_dividas_plano").upsert({ dados: plano, alterado_por: quem(ctx.email), alterado_em: new Date().toISOString() }, { onConflict: "conta_id" });
    if (error) return ctx.notify(errMsg(error));
    setMexeuPlano(false); ctx.notify("Plano salvo");
  };
  const mudaPlano = (o) => { setPlano((p) => ({ ...p, ...o })); setMexeuPlano(true); };

  const salvarDivida = async () => {
    const f = form;
    const row = {
      credor: String(f.credor || "").trim(), tipo: f.tipo, saldo: parseNum(f.saldo) ?? 0, juros_mes: parseNum(f.juros_mes) ?? 0,
      parcela: parseNum(f.parcela), parcelas_restantes: parseNum(f.parcelas_restantes), so_juros: !!f.so_juros,
      dia_vencimento: parseNum(f.dia_vencimento), garantia: f.garantia || null, negociavel: !!f.negociavel,
      prioridade: parseNum(f.prioridade), obs: f.obs || null, alterado_por: quem(ctx.email), alterado_em: new Date().toISOString(),
    };
    if (!row.credor) return ctx.notify("Digite o credor");
    if (!(row.saldo > 0)) return ctx.notify("Digite o saldo que falta pagar");
    if (row.dia_vencimento != null && (row.dia_vencimento < 1 || row.dia_vencimento > 31)) return ctx.notify("Dia do vencimento entre 1 e 31");
    const q = f.id ? sb.from("fin_dividas").update(row).eq("id", f.id) : sb.from("fin_dividas").insert({ ...row, criado_por: quem(ctx.email) });
    const { error } = await q;
    if (error) return ctx.notify(errMsg(error));
    setForm(null); ctx.notify(f.id ? "Dívida atualizada" : "Dívida cadastrada"); carregar();
  };
  const quitar = async (d) => {
    if (!window.confirm(`Marcar "${d.credor}" como quitada? Ela sai do plano (dá para reabrir).`)) return;
    const { error } = await sb.from("fin_dividas").update({ ativo: false, alterado_por: quem(ctx.email), alterado_em: new Date().toISOString() }).eq("id", d.id);
    if (error) return ctx.notify(errMsg(error)); carregar();
  };
  const reabrir = async (d) => { const { error } = await sb.from("fin_dividas").update({ ativo: true }).eq("id", d.id); if (error) return ctx.notify(errMsg(error)); carregar(); };
  const apagar = async (d) => {
    if (!window.confirm(`Apagar a dívida "${d.credor}" do cadastro? (Parcelas já lançadas em A pagar continuam lá.)`)) return;
    const { error } = await sb.from("fin_dividas").delete().eq("id", d.id);
    if (error) return ctx.notify(errMsg(error)); carregar();
  };

  // Lança os pagamentos do plano dos próximos N meses em Contas a pagar (não duplica: documento DIV:<id>:<mês>)
  const lancar = async () => {
    const meses = sim.meses.slice(0, nLancar);
    const docs = [];
    for (const m of meses) for (const d of ativas) { const v = m.pagamentos[d.id]; if (v > 0) docs.push({ d, m, v }); }
    if (!docs.length) return ctx.notify("Nada para lançar");
    if (!window.confirm(`Lançar ${docs.length} pagamento(s) dos próximos ${meses.length} mês(es) em Contas a pagar (total ${brl(docs.reduce((s, x) => s + x.v, 0))})?`)) return;
    setOcupado(true);
    try {
      const chaves = docs.map((x) => `DIV:${x.d.id}:${x.m.ym}`);
      const { data: ja, error: e1 } = await sb.from("fin_pagar").select("documento").in("documento", chaves);
      if (e1) throw e1;
      const tem = new Set((ja || []).map((r) => r.documento));
      const ult = (ym, dia) => { const [y, mm] = ym.split("-").map(Number); const fim = new Date(Date.UTC(y, mm, 0)).getUTCDate(); return `${ym}-${String(Math.min(dia || 10, fim)).padStart(2, "0")}`; };
      const linhas = docs.filter((x) => !tem.has(`DIV:${x.d.id}:${x.m.ym}`)).map((x) => ({
        fornecedor_nome: x.d.credor, descricao: `Dívida — plano de pagamento (${ESTRATEGIAS[est].nome})`, documento: `DIV:${x.d.id}:${x.m.ym}`,
        valor: x.v, vencimento: ult(x.m.ym, x.d.dia_vencimento), competencia: `${x.m.ym}-01`, forma: "Boleto",
        obs: `Juros ${pctTxt(x.d.juros_mes)} a.m. · lançado pelo 💳 Dívidas`, criado_por: quem(ctx.email),
      }));
      if (!linhas.length) { ctx.notify("Esses meses já estavam lançados"); return; }
      const { error } = await sb.from("fin_pagar").insert(linhas);
      if (error) throw error;
      ctx.notify(`${linhas.length} pagamento(s) lançado(s) em A pagar${tem.size ? ` (${tem.size} já existiam)` : ""}. Escolha a conta do plano em cada um.`);
    } catch (e) { ctx.notify(errMsg(e)); } finally { setOcupado(false); }
  };

  const base = comp.minimo;
  const tabelaMeses = sim.meses.slice(0, 36);

  return (
    <div className="stack">
      <div className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>
        Simulação para organizar o pagamento: juros compostos ao mês sobre o saldo, parcela fixa. Confira saldos e taxas nos contratos/extratos; renegociação e troca de dívida decida com o contador/advogado.
      </div>

      <div className="grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 8 }}>
        <Cartao t="Total devido" v={brl(res.total)} sub={`${res.qtd} dívida(s)`} />
        <Cartao t="Juros por mês (hoje)" v={brl(res.jurosMes)} sub={`média ${pctTxt(res.jurosMedio)} a.m.`} cor={res.jurosMes > 0 ? "var(--red)" : undefined} />
        <Cartao t="Parcelas mínimas por mês" v={brl(res.minimos)} sub="parcela, ou só os juros" />
        <Cartao t="Quita tudo em" v={sim.quitaTudo ? nomeMes(sim.quitaTudo) : "não quita"} sub={sim.quitaTudo ? `${sim.nMeses} meses · juros ${brl(sim.totalJuros)}` : "com este valor por mês"} cor={sim.quitaTudo ? "var(--green)" : "var(--red)"} />
      </div>

      {res.travadas.length > 0 && (
        <div className="alerta-lance ruim" role="alert">
          ⚠ {res.travadas.length} dívida(s) <b>não diminuem</b> (só se pagam os juros, ou a parcela não cobre os juros): {res.travadas.map((d) => `${d.credor} (${brl((Number(d.saldo) || 0) * (Number(d.juros_mes) || 0) / 100)}/mês de juros)`).join("; ")}. Elas só acabam com dinheiro extra ou renegociação.
        </div>
      )}

      <Quadro titulo="Quanto dá para pagar por mês">
        {sobra ? (
          <div className="hint" style={{ lineHeight: 1.6 }}>
            Pela aba 🧮 Impostos (média dos 3 últimos meses): venda {brl(sobra.venda)} − custo das mercadorias ({pctTxt(sobra.cmv)}) {brl(sobra.custo)} − folha {brl(sobra.folha)} − despesas fixas {brl(sobra.desp)} − impostos ({sobra.regime === "simples" ? "Simples" : sobra.regime}) {brl(sobra.imposto)} = <b style={{ color: sobra.sobra > 0 ? "var(--green)" : "var(--red)" }}>{brl(sobra.sobra)}</b> por mês antes das dívidas.
            {sobra.sobra <= 0 && <> A conta não fecha com estas premissas: confira o custo das mercadorias e as despesas, ou a empresa está pagando as dívidas com o caixa/estoque.</>}
            {pode && sobra.sobra > 0 && <> <button className="btn ghost sm" onClick={() => mudaPlano({ orcamento: Math.round(sobra.sobra) })}>Usar este valor</button></>}
          </div>
        ) : <div className="hint">Preencha a aba 🧮 Impostos (faturamento, custo, folha e despesas) para o sistema estimar quanto sobra por mês.</div>}
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Valor por mês para as dívidas (R$)</span>
            <input className="input" inputMode="decimal" disabled={!pode} style={{ width: 160 }} value={plano.orcamento != null ? fmtIn(plano.orcamento) : ""} placeholder={fmtIn(res.minimos)} onChange={(e) => mudaPlano({ orcamento: parseNum(e.target.value) })} /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Estratégia</span>
            <select className="input" disabled={!pode} value={est} onChange={(e) => mudaPlano({ estrategia: e.target.value })}>
              {Object.entries(ESTRATEGIAS).filter(([k]) => comp[k]).map(([k, e]) => <option key={k} value={k}>{e.nome}</option>)}
            </select></label>
          {pode && mexeuPlano && <button className="btn" onClick={salvarPlano}>Salvar plano</button>}
        </div>
        {orcamento < res.minimos - 0.01 && <div className="alerta-lance ruim">O valor por mês ({brl(orcamento)}) é menor que as parcelas mínimas ({brl(res.minimos)}): faltam {brl(res.minimos - orcamento)} por mês. Precisa renegociar alguma dívida ou aumentar o valor.</div>}
        {!temManual && <div className="hint">“Do meu jeito” aparece quando alguma dívida tiver o campo Prioridade preenchido (1 = paga primeiro).</div>}
      </Quadro>

      {ativas.length > 0 && (
        <Quadro titulo="Comparar estratégias (mesmo valor por mês)">
          <div style={{ overflowX: "auto" }}>
            <table className="itab">
              <thead><tr><th>Estratégia</th><th>Quita tudo em</th><th className="n">Meses</th><th className="n">Juros no total</th><th className="n">Economia × só o mínimo</th></tr></thead>
              <tbody>
                {Object.entries(comp).map(([k, r]) => (
                  <tr key={k} style={k === est ? { fontWeight: 700 } : undefined}>
                    <td>{ESTRATEGIAS[k].nome}<div className="hint">{ESTRATEGIAS[k].dica}</div></td>
                    <td>{r.quitaTudo ? nomeMes(r.quitaTudo) : `não quita (sobra ${brl(r.restante)} em 20 anos)`}</td>
                    <td className="n">{r.quitaTudo ? r.nMeses : "—"}</td>
                    <td className="n">{brl(r.totalJuros)}</td>
                    <td className="n">{k === "minimo" || !base ? "—" : base.quitaTudo ? brl(base.totalJuros - r.totalJuros) : "só o mínimo nunca quita"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Quadro>
      )}

      <Quadro titulo="Dívidas" acao={pode && !form && <button className="btn sm" onClick={() => setForm({ ...VAZIA })}>➕ Nova dívida</button>}>
        {form && (
          <div className="card stack" style={{ gap: 8, background: "var(--bg2, transparent)" }}>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <Campo t="Credor" w={220}><input className="input" value={form.credor} onChange={(e) => setForm({ ...form, credor: e.target.value })} placeholder="Ex.: Bradesco" /></Campo>
              <Campo t="Tipo"><select className="input" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>{Object.entries(TIPOS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Campo>
              <Campo t="Saldo que falta pagar (R$)"><input className="input" inputMode="decimal" value={fmtIn(form.saldo)} onChange={(e) => setForm({ ...form, saldo: e.target.value })} /></Campo>
              <Campo t="Juros ao mês (%)" w={110}><input className="input" inputMode="decimal" value={fmtIn(form.juros_mes)} onChange={(e) => setForm({ ...form, juros_mes: e.target.value })} /></Campo>
              <Campo t="Parcela (R$)"><input className="input" inputMode="decimal" disabled={form.so_juros} value={fmtIn(form.parcela)} onChange={(e) => setForm({ ...form, parcela: e.target.value })} /></Campo>
              <Campo t="Parcelas que faltam" w={110}><input className="input" inputMode="numeric" value={form.parcelas_restantes ?? ""} onChange={(e) => setForm({ ...form, parcelas_restantes: e.target.value })} /></Campo>
              <Campo t="Dia do vencimento" w={100}><input className="input" inputMode="numeric" value={form.dia_vencimento ?? ""} onChange={(e) => setForm({ ...form, dia_vencimento: e.target.value })} /></Campo>
              <Campo t="Prioridade (1 = primeiro)" w={130}><input className="input" inputMode="numeric" value={form.prioridade ?? ""} onChange={(e) => setForm({ ...form, prioridade: e.target.value })} /></Campo>
              <Campo t="Garantia" w={160}><input className="input" value={form.garantia || ""} onChange={(e) => setForm({ ...form, garantia: e.target.value })} placeholder="Ex.: caminhão" /></Campo>
            </div>
            <div className="row" style={{ gap: 16, flexWrap: "wrap" }}>
              <label className="row" style={{ gap: 4 }}><input type="checkbox" checked={!!form.so_juros} onChange={(e) => setForm({ ...form, so_juros: e.target.checked })} /> Paga só os juros (o saldo não diminui)</label>
              <label className="row" style={{ gap: 4 }}><input type="checkbox" checked={!!form.negociavel} onChange={(e) => setForm({ ...form, negociavel: e.target.checked })} /> Dá para negociar</label>
            </div>
            <Campo t="Observação" w={500}><input className="input" value={form.obs || ""} onChange={(e) => setForm({ ...form, obs: e.target.value })} /></Campo>
            {(() => {
              const s = parseNum(form.saldo), j = parseNum(form.juros_mes), p = parseNum(form.parcela), n = parseNum(form.parcelas_restantes);
              if (!s) return null;
              const msgs = [];
              if (j != null && form.so_juros) msgs.push(`Juros do mês: ${brl(s * j / 100)}`);
              if (j != null && p && !form.so_juros) { const m = mesesParaQuitar(s, j, p); msgs.push(m == null ? "⚠ A parcela não cobre os juros: a dívida não diminui." : `Com essa parcela, quita em ${m} meses.`); }
              if (j != null && n && !p) msgs.push(`Parcela para quitar em ${n} meses: ${brl(parcelaPrice(s, j, n))}`);
              return msgs.length ? <div className="hint">{msgs.join(" · ")}</div> : null;
            })()}
            <div className="row" style={{ gap: 8 }}><button className="btn" onClick={salvarDivida}>Salvar</button><button className="btn ghost" onClick={() => setForm(null)}>Cancelar</button></div>
          </div>
        )}
        {lista.length === 0 ? <div className="empty">Nenhuma dívida cadastrada. Clique em “➕ Nova dívida”.</div> : (
          <div style={{ overflowX: "auto" }}>
            <table className="itab">
              <thead><tr><th>Credor</th><th>Tipo</th><th className="n">Saldo</th><th className="n">Juros a.m.</th><th className="n">Juros/mês</th><th className="n">Parcela</th><th>No plano quita em</th><th className="n">Juros no plano</th>{pode && <th />}</tr></thead>
              <tbody>
                {lista.map((d) => {
                  const fim = sim.quitacao[d.id];
                  const trav = res.travadas.some((t) => t.id === d.id);
                  return (
                    <tr key={d.id} style={d.ativo === false ? { opacity: 0.5 } : undefined}>
                      <td><b>{d.credor}</b>{d.prioridade != null && <span className="tag" style={{ marginLeft: 4 }}>#{d.prioridade}</span>}{d.garantia && <div className="hint">garantia: {d.garantia}</div>}{d.obs && <div className="hint">{d.obs}</div>}</td>
                      <td>{TIPOS[d.tipo] || d.tipo}{!d.negociavel && <div className="hint">não negocia</div>}</td>
                      <td className="n">{brl(d.saldo)}</td>
                      <td className="n">{pctTxt(d.juros_mes)}</td>
                      <td className="n">{brl((Number(d.saldo) || 0) * (Number(d.juros_mes) || 0) / 100)}</td>
                      <td className="n">{d.so_juros ? "só juros" : d.parcela ? brl(d.parcela) : "—"}{d.parcelas_restantes ? <div className="hint">faltam {d.parcelas_restantes}</div> : null}</td>
                      <td>{d.ativo === false ? "quitada" : fim ? nomeMes(fim) : <span style={{ color: "var(--red)" }}>não quita</span>}{trav && d.ativo !== false && <div className="hint" style={{ color: "var(--red)" }}>hoje não diminui</div>}</td>
                      <td className="n">{d.ativo === false ? "—" : brl(sim.juros[d.id] || 0)}</td>
                      {pode && <td style={{ whiteSpace: "nowrap" }}>
                        <button className="btn ghost sm" onClick={() => setForm({ ...VAZIA, ...d })}>Editar</button>
                        {d.ativo === false ? <button className="btn ghost sm" onClick={() => reabrir(d)}>Reabrir</button> : <button className="btn ghost sm" onClick={() => quitar(d)}>Quitada</button>}
                        <button className="btn ghost sm" onClick={() => apagar(d)} aria-label="Apagar">🗑</button>
                      </td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="hint">Atualize o saldo de cada dívida de tempos em tempos (pelo extrato/contrato) para o plano continuar certo.</div>
      </Quadro>

      {ativas.length > 0 && (
        <Quadro titulo="E se renegociar?">
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <Campo t="Dívida" w={220}><select className="input" value={ese.id} onChange={(e) => setEse({ id: e.target.value, juros: "", parcela: "", prazo: "" })}><option value="">— escolha —</option>{ativas.map((d) => <option key={d.id} value={d.id}>{d.credor} ({pctTxt(d.juros_mes)} a.m.)</option>)}</select></Campo>
            <Campo t="Novos juros ao mês (%)" w={130}><input className="input" inputMode="decimal" value={ese.juros} onChange={(e) => setEse({ ...ese, juros: e.target.value })} /></Campo>
            <Campo t="Nova parcela (R$)" w={130}><input className="input" inputMode="decimal" value={ese.parcela} onChange={(e) => setEse({ ...ese, parcela: e.target.value })} /></Campo>
            <Campo t="ou prazo (meses)" w={110}><input className="input" inputMode="numeric" value={ese.prazo} onChange={(e) => setEse({ ...ese, prazo: e.target.value })} /></Campo>
          </div>
          {eseSim && (
            <div className="hint" style={{ lineHeight: 1.6 }}>
              {eseSim.nova.parcela && !eseSim.nova.so_juros ? <>Parcela nova: <b>{brl(eseSim.nova.parcela)}</b>. </> : null}
              Hoje: quita tudo em {sim.quitaTudo ? nomeMes(sim.quitaTudo) : "nunca"}, juros {brl(sim.totalJuros)}. Renegociando: quita tudo em <b>{eseSim.depois.quitaTudo ? nomeMes(eseSim.depois.quitaTudo) : "nunca"}</b>, juros <b>{brl(eseSim.depois.totalJuros)}</b>
              {" "}→ <b style={{ color: sim.totalJuros - eseSim.depois.totalJuros >= 0 ? "var(--green)" : "var(--red)" }}>{sim.totalJuros - eseSim.depois.totalJuros >= 0 ? "economiza" : "gasta a mais"} {brl(Math.abs(sim.totalJuros - eseSim.depois.totalJuros))}</b>.
            </div>
          )}
        </Quadro>
      )}

      {tabelaMeses.length > 0 && (
        <Quadro titulo={`Cronograma — ${ESTRATEGIAS[est].nome}`} acao={pode && <span className="row" style={{ gap: 6 }}>
          <select className="input mini" value={nLancar} onChange={(e) => setNLancar(Number(e.target.value))}>{[1, 2, 3, 6, 12].map((n) => <option key={n} value={n}>{n} mês(es)</option>)}</select>
          <button className="btn ghost sm" disabled={ocupado} onClick={lancar}>📤 Lançar em A pagar</button></span>}>
          <div style={{ overflowX: "auto" }}>
            <table className="itab compacta">
              <thead><tr><th>Mês</th>{ativas.map((d) => <th key={d.id} className="n">{d.credor}</th>)}<th className="n">Total pago</th><th className="n">Juros</th><th className="n">Saldo no fim</th></tr></thead>
              <tbody>
                {tabelaMeses.map((m) => (
                  <tr key={m.ym}>
                    <td>{nomeMes(m.ym)}</td>
                    {ativas.map((d) => <td key={d.id} className="n" style={sim.quitacao[d.id] === m.ym ? { color: "var(--green)", fontWeight: 700 } : undefined}>{m.pagamentos[d.id] ? brl(m.pagamentos[d.id]) : ""}{sim.quitacao[d.id] === m.ym ? " ✓" : ""}</td>)}
                    <td className="n" style={m.falta > 0.01 ? { color: "var(--red)" } : undefined}>{brl(m.pago)}</td>
                    <td className="n">{brl(m.juros)}</td>
                    <td className="n">{brl(m.saldo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="hint">✓ = mês em que a dívida acaba. {sim.meses.length > 36 ? `Mostrando 36 de ${sim.meses.length} meses. ` : ""}“Lançar em A pagar” cria as parcelas dos próximos meses (não repete o que já foi lançado; escolha a conta do plano depois).</div>
        </Quadro>
      )}
      {!pode && <p className="hint">Seu perfil só consulta. Cadastrar e mudar o plano é com quem tem “Altera” em Financeiro.</p>}
    </div>
  );
}

function Campo({ t, w = 150, children }) {
  return <label className="stack" style={{ gap: 2, width: w, maxWidth: "100%" }}><span className="hint">{t}</span>{children}</label>;
}
