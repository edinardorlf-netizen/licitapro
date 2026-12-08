// =====================================================================
// LicitaPro · Financeiro → 🧮 Impostos (07/12/2026, pedido do dono): projeção de impostos e comparação
// Simples Nacional × Lucro Presumido × Lucro Real. Cálculos em impostos.js; dados em fin_impostos (um por conta).
// Faturamento dos 12 meses anteriores digitado (ou puxado do Financeiro / extrato do PGDAS); o futuro é projetado.
// =====================================================================
import React, { useState, useEffect, useMemo } from "react";
import { sb, brl, errMsg } from "./util.js";
import { hojeISO, mesDe, nomeMes, metricas } from "./financeiro.js";
import { projetar, PREMISSAS, SUBLIMITE, TETO } from "./impostos.js";
import { Quadro, Cartao } from "./FinRelatorios.jsx";

const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(d).replace(".", ",")}%`);
const parseNum = (s) => { if (typeof s === "number") return s; const t = String(s ?? "").trim(); if (!t) return null; const v = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? v : null; };
const fmtIn = (v) => (v == null || v === "" ? "" : String(Math.round(Number(v) * 100) / 100).replace(".", ","));
const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const NOMES = { simples: "Simples Nacional", presumido: "Lucro Presumido", real: "Lucro Real" };
const CORES = { simples: "var(--green)", presumido: "var(--blue, #2563eb)", real: "var(--amber)" };

const CAMPOS = [
  ["pctMono", "% da receita com PIS/COFINS monofásico", "%", "Medicamentos, higiene etc. vendidos na revenda com alíquota zero (veja no PGDAS ou com o contador)."],
  ["pctST", "% da receita com ICMS por substituição (ST)", "%", "ICMS já recolhido antes pelo fornecedor."],
  ["pctIsentoIcms", "% da receita isenta de ICMS", "%", "Ex.: medicamentos para órgãos públicos (Conv. ICMS 87/02)."],
  ["pctCmv", "Custo das mercadorias (% da receita)", "%", "Quanto custam as mercadorias vendidas."],
  ["folha", "Salários por mês", "R$", "Folha dos funcionários (sem pró-labore)."],
  ["prolabore", "Pró-labore por mês", "R$", ""],
  ["despesas", "Outras despesas por mês", "R$", "Aluguel, frete, sistemas, contador… (entram no Lucro Real)."],
  ["icmsVenda", "ICMS médio nas vendas tributadas", "%", "MG interna 18%; interestadual 12% ou 7%."],
  ["icmsCompra", "Crédito médio de ICMS nas compras", "%", ""],
  ["ratTerceiros", "RAT + terceiros sobre a folha", "%", "Fora do Simples a empresa paga 20% de INSS + isto."],
  ["crescimento", "Crescimento da receita por mês", "%", "Sobre a média dos últimos 3 meses."],
];

export default function Impostos({ ctx, pode, rec, pag, cats }) {
  const mesAtual = mesDe(hojeISO());
  const [dados, setDados] = useState(null);
  const [mexeu, setMexeu] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");

  useEffect(() => {
    sb.from("fin_impostos").select("dados").maybeSingle().then(({ data, error }) => {
      if (error) setErro(errMsg(error));
      setDados({ receitas: {}, premissas: {}, horizonte: 12, ...((data && data.dados) || {}) });
    });
  }, []);

  const r = useMemo(() => (dados ? projetar({ receitas: dados.receitas, premissas: dados.premissas, horizonte: dados.horizonte || 12, mesAtual }) : null), [dados, mesAtual]);
  if (!dados || !r) return <div className="card empty">{erro || "Carregando…"}</div>;

  const muda = (f) => { setDados((d) => f(d)); setMexeu(true); };
  const setRec = (ym, txt) => muda((d) => { const receitas = { ...d.receitas }; const v = parseNum(txt); if (v == null) delete receitas[ym]; else receitas[ym] = v; return { ...d, receitas }; });
  const setPrem = (k, txt) => muda((d) => { const premissas = { ...d.premissas }; const v = parseNum(txt); if (v == null) delete premissas[k]; else premissas[k] = v; return { ...d, premissas }; });
  const salvar = async () => {
    setSalvando(true);
    const { error } = await sb.from("fin_impostos").upsert({ dados, alterado_por: quem(ctx.email), alterado_em: new Date().toISOString() }, { onConflict: "conta_id" });
    setSalvando(false);
    if (error) return ctx.notify(errMsg(error));
    setMexeu(false); ctx.notify("Projeção de impostos salva");
  };
  const met = (rec && rec.length) ? metricas(rec, pag || [], cats || []) : null;
  const puxar = () => {
    if (!met) return;
    muda((d) => { const receitas = { ...d.receitas }; met.porMes.forEach((m) => { if (m.ym < mesAtual && m.faturamento > 0) receitas[m.ym] = m.faturamento; }); return { ...d, receitas }; });
  };

  const semDados = !r.passados.some((m) => m.receita > 0);
  const l0 = r.linhas[0];
  const ord = Object.entries(r.totais).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1]);
  const diff = ord.length > 1 ? ord[1][1] - ord[0][1] : null;
  const somaPartes = (k) => { const o = {}; r.linhas.forEach((l) => Object.entries(l[k].partes || {}).forEach(([c, v]) => { o[c] = (o[c] || 0) + v; })); return o; };
  const PARTES = [["irpj", "IRPJ"], ["csll", "CSLL"], ["pisCofins", "PIS + COFINS"], ["icms", "ICMS"], ["cpp", "INSS patronal (CPP)"]];
  const partes = { simples: somaPartes("simples"), presumido: somaPartes("presumido"), real: somaPartes("real") };

  return (
    <div className="stack">
      <div className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>
        Estimativa para decidir com o contador: regras simplificadas (Simples Anexo I – comércio; Presumido e Real sem benefícios específicos; FGTS fica de fora porque é igual nos três). A troca de regime só vale a partir de janeiro, com a opção feita no começo do ano.
      </div>

      {semDados && (
        <div className="alerta-lance ruim">
          Falta o faturamento dos últimos 12 meses. Digite mês a mês em "Faturamento" (o extrato do PGDAS-D / DAS traz a receita de cada mês){met ? ", ou puxe do Financeiro" : ""}.
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 10 }}>
        <Cartao t="Faturamento dos últimos 12 meses (RBT12)" v={brl(r.rbt12Atual)} sub={`${pct(r.rbt12Atual / SUBLIMITE)} do sublimite de R$ 3,6 mi`} cor={r.rbt12Atual > SUBLIMITE ? "var(--red)" : r.rbt12Atual > SUBLIMITE * 0.85 ? "var(--amber)" : undefined} />
        <Cartao t={`Simples agora: faixa ${l0.simples.faixa || "—"}`} v={pct(l0.simples.efetiva, 2)} sub="alíquota efetiva (antes de descontar monofásico/ST)" />
        {["simples", "presumido", "real"].map((k) => (
          <Cartao key={k} t={`${NOMES[k]} · próximos ${r.linhas.length} meses`} v={r.totais[k] == null ? "fora do Simples" : brl(r.totais[k])}
            sub={r.totais[k] == null ? "faturamento passa de R$ 4,8 mi" : `${pct(r.totais[k] / (r.receitaTotal || 1))} do faturamento${r.melhor === k && !semDados ? " · ✅ menor" : ""}`} cor={r.melhor === k && !semDados ? CORES[k] : undefined} />
        ))}
      </div>

      {r.melhor && !semDados && (
        <Quadro titulo="Resultado">
          <div style={{ fontSize: 16 }}>
            Com as premissas abaixo, o regime mais barato nos próximos {r.linhas.length} meses é o <b style={{ color: CORES[r.melhor] }}>{NOMES[r.melhor]}</b>
            {diff != null && <> — {brl(diff)} a menos que o {NOMES[ord[1][0]]} ({pct(diff / (r.receitaTotal || 1), 2)} do faturamento).</>}
          </div>
          {r.passaSub && <div className="hint" style={{ color: "var(--amber)" }}>⚠ Em {nomeMes(r.passaSub)} o faturamento de 12 meses passa de R$ 3,6 mi (sublimite): o ICMS sai do DAS e passa a ser pago à parte, como no regime normal.</div>}
          {r.passaTeto && <div className="hint" style={{ color: "var(--red)" }}>⛔ Em {nomeMes(r.passaTeto)} passa de R$ 4,8 mi: a empresa sai do Simples (a partir do mês seguinte ou do ano seguinte, conforme o excesso).</div>}
          <div className="hint">Média mensal usada na projeção: {brl(r.media)} (últimos 3 meses){r.p.crescimento ? `, crescendo ${fmtIn(r.p.crescimento)}% ao mês` : ""}.</div>
        </Quadro>
      )}

      <Quadro titulo="Premissas" acao={pode && <button className="btn sm" disabled={!mexeu || salvando} onClick={salvar}>{salvando ? "Salvando…" : mexeu ? "💾 Salvar" : "Salvo"}</button>}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 10 }}>
          {CAMPOS.map(([k, nome, un, dica]) => (
            <label key={k} className="stack" style={{ gap: 2 }}>
              <span className="hint">{nome} ({un})</span>
              <input className="input" inputMode="decimal" disabled={!pode} placeholder={fmtIn(PREMISSAS[k])}
                value={dados.premissas[k] != null ? fmtIn(dados.premissas[k]) : ""} onChange={(e) => setPrem(k, e.target.value)} />
              {dica && <span className="hint" style={{ fontSize: 11 }}>{dica}</span>}
            </label>
          ))}
          <label className="stack" style={{ gap: 2 }}>
            <span className="hint">Meses de projeção</span>
            <select className="input" disabled={!pode} value={dados.horizonte || 12} onChange={(e) => muda((d) => ({ ...d, horizonte: Number(e.target.value) }))}>
              {[6, 12, 18, 24].map((n) => <option key={n} value={n}>{n} meses</option>)}
            </select>
          </label>
        </div>
        <div className="hint">Campo vazio usa o valor cinza (padrão). Os % de monofásico e ST mudam muito o resultado: confira no PGDAS ou com o contador.</div>
      </Quadro>

      <Quadro titulo="Faturamento dos últimos 12 meses" acao={pode && met && <button className="btn ghost sm" onClick={puxar}>Puxar do Financeiro</button>}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 8 }}>
          {r.passados.map((m) => (
            <label key={m.ym} className="stack" style={{ gap: 2 }}>
              <span className="hint">{nomeMes(m.ym)}</span>
              <input className="input" inputMode="decimal" disabled={!pode} value={dados.receitas[m.ym] != null ? fmtIn(dados.receitas[m.ym]) : ""} placeholder="0,00" onChange={(e) => setRec(m.ym, e.target.value)} />
            </label>
          ))}
        </div>
      </Quadro>

      <Quadro titulo="Projeção mês a mês">
        <div style={{ overflowX: "auto" }}>
          <table className="itab">
            <thead><tr><th>Mês</th><th className="n">Faturamento</th><th className="n">RBT12</th><th className="n">Faixa · alíq.</th><th className="n">Simples</th><th className="n">Presumido</th><th className="n">Real</th></tr></thead>
            <tbody>
              {r.linhas.map((l) => {
                const vals = ["simples", "presumido", "real"].map((k) => l[k].total).filter((v) => v != null);
                const min = Math.min(...vals);
                const cel = (k) => <td className="n" style={{ fontWeight: l[k].total === min ? 700 : 400, color: l[k].total === min ? CORES[k] : undefined }}>{l[k].total == null ? "fora" : brl(l[k].total)}</td>;
                return (
                  <tr key={l.ym}>
                    <td>{nomeMes(l.ym)}</td>
                    <td className="n">
                      {pode ? <input className="input" inputMode="decimal" style={{ width: 120, textAlign: "right", fontStyle: l.digitado ? "normal" : "italic" }} value={dados.receitas[l.ym] != null ? fmtIn(dados.receitas[l.ym]) : ""} placeholder={fmtIn(l.receita)} onChange={(e) => setRec(l.ym, e.target.value)} /> : brl(l.receita)}
                    </td>
                    <td className="n" style={{ color: l.rbt12 > SUBLIMITE ? "var(--red)" : undefined }}>{brl(l.rbt12)}</td>
                    <td className="n">{l.simples.fora ? "—" : `${l.simples.faixa}ª · ${pct(l.simples.efetiva, 2)}`}</td>
                    {cel("simples")}{cel("presumido")}{cel("real")}
                  </tr>
                );
              })}
              <tr style={{ fontWeight: 700 }}>
                <td>Total</td><td className="n">{brl(r.receitaTotal)}</td><td /><td />
                {["simples", "presumido", "real"].map((k) => <td key={k} className="n">{r.totais[k] == null ? "fora" : brl(r.totais[k])}</td>)}
              </tr>
            </tbody>
          </table>
        </div>
        <div className="hint">Faturamento em itálico = projetado (digite por cima para trocar). Em negrito, o menor imposto do mês.</div>
      </Quadro>

      <Quadro titulo="De onde vem cada imposto (soma da projeção)">
        <div style={{ overflowX: "auto" }}>
          <table className="itab">
            <thead><tr><th>Imposto</th>{["simples", "presumido", "real"].map((k) => <th key={k} className="n">{NOMES[k]}</th>)}</tr></thead>
            <tbody>
              {PARTES.map(([c, nome]) => <tr key={c}><td>{nome}</td>{["simples", "presumido", "real"].map((k) => <td key={k} className="n">{brl(partes[k][c] || 0)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
        <div className="hint">No Simples tudo é pago no DAS (o INSS patronal já está dentro). No Lucro Real o IRPJ/CSLL dependem do lucro: com as despesas e a folha digitadas, lucro estimado de {brl(r.linhas.reduce((s, l) => s + (l.real.lucroAntes || 0), 0))} no período.</div>
      </Quadro>
    </div>
  );
}
