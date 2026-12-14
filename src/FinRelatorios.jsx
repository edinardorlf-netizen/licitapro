// =====================================================================
// LicitaPro · Financeiro completo (04/12/2026, pedido do dono): 📊 Métricas · 💵 Fluxo de caixa · 📈 DRE ·
// ⚙ Plano de contas e bancos. Regras em financeiro.js (montarDRE, fluxoCaixa, metricas, saldosBancos).
// DRE pensado a partir do LojaPro (analises.js), com o plano de contas do sistema de gestão da Mirafarma.
// =====================================================================
import React, { useState, useMemo, useRef } from "react";
import { sb, brl, errMsg } from "./util.js";
import { carregarExcel, baixar } from "./cotacao.js";
import { abasExcel, linhasCsv, textoArquivo } from "./estoque.js";
import { lerPlanoContas } from "./planoContas.js";
import {
  hojeISO, mesDe, somaMes, nomeMes, difDias, DRE_LINHAS, NOME_DRE, montarDRE, fluxoCaixa, saldosBancos, realizadoPorMes, metricas, jurosDescontos,
} from "./financeiro.js";

const pct = (v) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);
const parseNum = (s) => { if (typeof s === "number") return s; const t = String(s || "").trim(); if (!t) return null; const v = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? v : null; };
const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
const cor = (v) => (v < 0 ? "var(--red)" : undefined);

export function Quadro({ titulo, children, acao }) {
  return <div className="card stack" style={{ gap: 8 }}><div className="card-h" style={{ marginBottom: 0, flexWrap: "wrap", gap: 8 }}><h2>{titulo}</h2>{acao || null}</div>{children}</div>;
}
export function Cartao({ t, v, sub, cor: c, onClick }) {
  return (
    <button type="button" className="card" onClick={onClick} disabled={!onClick} style={{ padding: 12, textAlign: "left", cursor: onClick ? "pointer" : "default", border: c ? `1px solid ${c}` : undefined }}>
      <div className="hint">{t}</div><div style={{ fontSize: 20, fontWeight: 800, color: c }}>{v}</div>{sub && <div className="hint">{sub}</div>}
    </button>
  );
}

/** Barras agrupadas: series = [{ k, nome, cor }], dados = [{ nome, [k]: valor }] */
function Barras({ dados, series, altura = 160 }) {
  const max = Math.max(1, ...dados.flatMap((d) => series.map((s) => Math.abs(d[s.k] || 0))));
  return (
    <div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: altura + 22, overflowX: "auto", paddingBottom: 2 }}>
        {dados.map((d) => (
          <div key={d.nome} style={{ flex: `1 0 ${series.length * 11 + 14}px`, display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}
            title={[d.nome, ...series.map((s) => `${s.nome}: ${brl(d[s.k] || 0)}`)].join("\n")}>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: altura }}>
              {series.map((s) => <div key={s.k} style={{ width: 9, height: (Math.abs(d[s.k] || 0) / max) * altura, background: (d[s.k] || 0) < 0 ? "var(--red)" : s.cor, borderRadius: "3px 3px 0 0" }} />)}
            </div>
            <span className="hint" style={{ fontSize: 10.5 }}>{d.nome}</span>
          </div>
        ))}
      </div>
      <div className="row-inline hint" style={{ gap: 12, flexWrap: "wrap", fontSize: 11.5 }}>
        {series.map((s) => <span key={s.k}><i style={{ display: "inline-block", width: 10, height: 10, background: s.cor, borderRadius: 2 }} /> {s.nome}</span>)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// 📊 Métricas
// ---------------------------------------------------------------------
export function Metricas({ rec, pag, cats }) {
  const m = useMemo(() => metricas(rec, pag, cats), [rec, pag, cats]);
  const jd = useMemo(() => jurosDescontos(pag), [pag]);
  const s = m.simples;
  const corSimples = s.pctSub >= 1 ? "var(--red)" : s.pctSub >= 0.85 ? "var(--amber)" : "var(--green)";
  const vazio = !rec.length && !pag.length;
  return (
    <div className="stack">
      {vazio && <div className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>Ainda não há contas lançadas: os números aparecem conforme as contas a receber e a pagar forem lançadas.</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
        <Cartao t={`Faturamento de ${m.atual.nome}`} v={brl(m.atual.faturamento)} sub={m.varFat == null ? `licitações ${brl(m.atual.licitacao)}` : `${m.varFat >= 0 ? "▲" : "▼"} ${pct(Math.abs(m.varFat))} vs. ${m.ant.nome}`} />
        <Cartao t={`Compras de ${m.atual.nome}`} v={brl(m.atual.compras)} sub={m.varCompras == null ? "mercadoria e frete de compra" : `${m.varCompras >= 0 ? "▲" : "▼"} ${pct(Math.abs(m.varCompras))} vs. ${m.ant.nome}`} />
        <Cartao t={`Pagamentos feitos em ${m.atual.nome}`} v={brl(m.atual.pagamentos)} sub={`recebimentos ${brl(m.atual.recebimentos)}`} />
        <Cartao t={`Lucro de ${m.atual.nome} (DRE)`} v={brl(m.atual.lucro)} cor={cor(m.atual.lucro)} sub={m.atual.faturamento ? `${pct(m.atual.lucro / m.atual.faturamento)} do faturamento` : ""} />
      </div>
      <Quadro titulo="💸 Juros e descontos nas contas a pagar">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
          <Cartao t="Juros/multa pagos" v={brl(jd.juros.total)} cor={jd.juros.total > 0 ? "var(--red)" : undefined} sub={`${jd.juros.n} título(s) de ${jd.pagos} pagos · conta 4361`} />
          <Cartao t="Média de juros por título atrasado" v={brl(jd.juros.media)} sub={jd.juros.n ? `${pct(jd.juros.pct)} do valor · ${jd.juros.diasAtraso} dia(s) de atraso em média` : "nenhum ainda"} />
          <Cartao t="Descontos obtidos" v={brl(jd.descontos.total)} cor={jd.descontos.total > 0 ? "var(--green)" : undefined} sub={`${jd.descontos.n} título(s) pagos abaixo do valor`} />
          <Cartao t="Média de desconto por título" v={brl(jd.descontos.media)} sub={jd.descontos.n ? `${pct(jd.descontos.pct)} do valor` : "nenhum ainda"} />
        </div>
        <div className="hint">Quando uma conta é paga acima do valor (atraso), a diferença vira um lançamento ligado ao título na conta 4361 Juros de mora; paga abaixo, a diferença fica no título como desconto. Conta tudo o que já foi pago.</div>
      </Quadro>
      <Quadro titulo="🌡 Termômetro do Simples Nacional (faturamento dos últimos 12 meses)">
        <div style={{ fontSize: 22, fontWeight: 800, color: corSimples }}>{brl(s.rbt12)}</div>
        <div style={{ position: "relative", height: 16, background: "var(--line, #E5E7EB)", borderRadius: 8, overflow: "hidden" }}>
          <div style={{ width: `${Math.min(100, s.pctTeto * 100)}%`, height: "100%", background: corSimples }} />
          <div style={{ position: "absolute", left: `${(s.sublimite / s.teto) * 100}%`, top: 0, bottom: 0, width: 2, background: "#111" }} title="Sublimite R$ 3,6 milhões" />
        </div>
        <div className="hint">
          {pct(s.pctSub)} do sublimite de {brl(s.sublimite, 0)} (acima dele o ICMS sai do DAS e é pago à parte) · {pct(s.pctTeto)} do teto de {brl(s.teto, 0)} (acima dele a empresa sai do Simples).
          {" "}Conta só o faturamento lançado aqui; confira com a contabilidade.
        </div>
      </Quadro>
      <Quadro titulo="Mês a mês: faturamento, compras e pagamentos">
        <Barras dados={m.porMes} series={[{ k: "faturamento", nome: "Faturamento", cor: "#1F4E78" }, { k: "compras", nome: "Compras", cor: "#F59E0B" }, { k: "pagamentos", nome: "Pagamentos feitos", cor: "#DC2626" }, { k: "recebimentos", nome: "Recebimentos", cor: "#16A34A" }]} />
      </Quadro>
      <Quadro titulo="Tabela mês a mês">
        <div style={{ overflowX: "auto" }}>
          <table className="itab">
            <thead><tr><th>Mês</th><th className="n">Faturamento</th><th className="n">· licitações</th><th className="n">Compras</th><th className="n">Despesas</th><th className="n">Lucro</th><th className="n">Recebido</th><th className="n">Pago</th></tr></thead>
            <tbody>{m.porMes.map((x) => (
              <tr key={x.ym}><td>{x.nome}</td><td className="n">{brl(x.faturamento)}</td><td className="n hint">{brl(x.licitacao)}</td><td className="n">{brl(x.compras)}</td><td className="n">{brl(x.despesas)}</td>
                <td className="n" style={{ color: cor(x.lucro), fontWeight: 700 }}>{brl(x.lucro)}</td><td className="n">{brl(x.recebimentos)}</td><td className="n">{brl(x.pagamentos)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </Quadro>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 12 }}>
        <Quadro titulo="Gastos por grupo (12 meses)">
          {!m.porGrupo.length ? <div className="empty">Nada lançado.</div> : <table className="itab"><tbody>{m.porGrupo.map((g) => <tr key={g.nome}><td>{g.nome}</td><td className="n">{brl(g.valor)}</td></tr>)}</tbody></table>}
        </Quadro>
        <Quadro titulo="Maiores fornecedores (12 meses)">
          {!m.fornecedores.length ? <div className="empty">Nada lançado.</div> : <table className="itab"><tbody>{m.fornecedores.map((g) => <tr key={g.nome}><td>{g.nome}</td><td className="n">{brl(g.valor)}</td></tr>)}</tbody></table>}
        </Quadro>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// 💵 Fluxo de caixa
// ---------------------------------------------------------------------
export function Fluxo({ rec, pag, bancos, irPlano }) {
  const [por, setPor] = useState("semana");
  const [dias, setDias] = useState(90);
  const [atras, setAtras] = useState(false);
  const [aberto, setAberto] = useState(null);
  const hoje = hojeISO();
  const sb_ = useMemo(() => saldosBancos(bancos, rec, pag), [bancos, rec, pag]);
  const f = useMemo(() => fluxoCaixa({ receber: rec, pagar: pag, saldoAtual: sb_.total, dias, por, contarAtrasados: atras }), [rec, pag, sb_.total, dias, por, atras]);
  const meses = useMemo(() => { const a = mesDe(hoje); const out = []; for (let i = -5; i <= 0; i++) out.push(somaMes(a, i)); return out; }, [hoje]);
  const real = useMemo(() => realizadoPorMes(rec, pag, meses), [rec, pag, meses]);
  const nomeP = (p) => (por === "dia" ? dataBR(p.de) : por === "semana" ? `${dataBR(p.de).slice(0, 5)} a ${dataBR(p.ate).slice(0, 5)}` : nomeMes(p.k));
  return (
    <div className="stack">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
        <Cartao t="Saldo em bancos hoje" v={brl(sb_.total)} cor={cor(sb_.total)} sub={sb_.bancos.length ? `${sb_.bancos.length} conta(s)` : "cadastre os bancos"} onClick={irPlano} />
        <Cartao t={`Saldo previsto em ${dias} dias`} v={brl(f.saldoFinal)} cor={cor(f.saldoFinal)} />
        <Cartao t="Menor saldo no período" v={f.menor ? brl(f.menor.saldo) : "—"} cor={f.menor && f.menor.saldo < 0 ? "var(--red)" : undefined} sub={f.menor ? nomeP(f.menor) : ""} />
        <Cartao t="Contas a pagar atrasadas" v={brl(f.atrasados.pagar)} sub={`a receber atrasado: ${brl(f.atrasados.receber)}`} cor={f.atrasados.pagar > 0 ? "var(--red)" : undefined} />
      </div>
      {!sb_.bancos.length && <div className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>Cadastre as contas bancárias com o saldo de hoje (aba ⚙ Plano de contas e bancos) para o fluxo partir do saldo certo.</div>}
      {f.menor && f.menor.saldo < 0 && <div className="alerta-lance ruim">⚠ O saldo fica negativo em {nomeP(f.menor)} ({brl(f.menor.saldo)}). Antecipe recebimentos ou renegocie pagamentos desse período.</div>}
      <Quadro titulo="Projeção (contas em aberto pelo vencimento)" acao={
        <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
          <div className="seg">{[["dia", "Dia"], ["semana", "Semana"], ["mes", "Mês"]].map(([k, t]) => <button key={k} type="button" className={por === k ? "on" : ""} onClick={() => setPor(k)}>{t}</button>)}</div>
          <select className="input mini" value={dias} onChange={(e) => setDias(Number(e.target.value))} aria-label="Período">{[30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>{d} dias</option>)}</select>
          <label className="hint" style={{ display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" checked={atras} onChange={(e) => setAtras(e.target.checked)} />contar atrasados como hoje</label>
        </div>}>
        <Barras dados={f.periodos.map((p) => ({ nome: nomeP(p), entradas: p.entradas, saidas: p.saidas, saldo: p.saldo }))} series={[{ k: "entradas", nome: "Entradas", cor: "#16A34A" }, { k: "saidas", nome: "Saídas", cor: "#F59E0B" }]} />
        <div style={{ overflowX: "auto" }}>
          <table className="itab">
            <thead><tr><th>Período</th><th className="n">Entradas</th><th className="n">Saídas</th><th className="n">Líquido</th><th className="n">Saldo</th></tr></thead>
            <tbody>{f.periodos.filter((p) => p.entradas || p.saidas || por !== "dia").map((p) => (
              <React.Fragment key={p.k}>
                <tr style={{ cursor: p.itensE.length + p.itensS.length ? "pointer" : "default", background: p.saldo < 0 ? "#FEF2F2" : undefined }} onClick={() => setAberto(aberto === p.k ? null : p.k)}>
                  <td>{nomeP(p)}{p.itensE.length + p.itensS.length ? <span className="hint"> · {p.itensE.length + p.itensS.length} conta(s) {aberto === p.k ? "▲" : "▼"}</span> : null}</td>
                  <td className="n" style={{ color: "var(--green)" }}>{brl(p.entradas)}</td><td className="n" style={{ color: "#B45309" }}>{brl(p.saidas)}</td>
                  <td className="n" style={{ color: cor(p.liquido) }}>{brl(p.liquido)}</td><td className="n" style={{ fontWeight: 700, color: cor(p.saldo) }}>{brl(p.saldo)}</td>
                </tr>
                {aberto === p.k && [...p.itensE.map((c) => ({ c, t: "e" })), ...p.itensS.map((c) => ({ c, t: "s" }))].sort((a, b) => a.c.vencimento.localeCompare(b.c.vencimento)).map(({ c, t }) => (
                  <tr key={c.id} className="hint"><td style={{ paddingLeft: 20 }}>{dataBR(c.vencimento)} · {t === "e" ? c.cliente_nome : c.fornecedor_nome}{c.vencimento < hoje ? ` (atrasada ${difDias(hoje, c.vencimento)} dias)` : ""}</td>
                    <td className="n">{t === "e" ? brl(c.valor) : ""}</td><td className="n">{t === "s" ? brl(c.valor) : ""}</td><td /><td /></tr>
                ))}
              </React.Fragment>
            ))}</tbody>
          </table>
        </div>
      </Quadro>
      <Quadro titulo="Realizado nos últimos 6 meses (pelo dia do pagamento)">
        <table className="itab"><thead><tr><th>Mês</th><th className="n">Entrou</th><th className="n">Saiu</th><th className="n">Líquido</th></tr></thead>
          <tbody>{real.map((r) => <tr key={r.ym}><td>{r.nome}</td><td className="n">{brl(r.entradas)}</td><td className="n">{brl(r.saidas)}</td><td className="n" style={{ color: cor(r.liquido), fontWeight: 700 }}>{brl(r.liquido)}</td></tr>)}</tbody>
        </table>
      </Quadro>
      {sb_.bancos.length > 0 && <Quadro titulo="Saldo por banco">
        <table className="itab"><thead><tr><th>Banco</th><th className="n">Saldo inicial</th><th>Desde</th><th className="n">Entradas</th><th className="n">Saídas</th><th className="n">Saldo hoje</th></tr></thead>
          <tbody>{sb_.bancos.map((b) => <tr key={b.id}><td>{b.nome}</td><td className="n">{brl(b.saldo_inicial)}</td><td>{dataBR(b.saldo_em)}</td><td className="n">{brl(b.entradas)}</td><td className="n">{brl(b.saidas)}</td><td className="n" style={{ fontWeight: 700, color: cor(b.saldo) }}>{brl(b.saldo)}</td></tr>)}</tbody>
        </table>
        <p className="hint" style={{ margin: 0 }}>Baixas sem banco escolhido não mexem no saldo: ao dar baixa, escolha o banco.</p>
      </Quadro>}
    </div>
  );
}

// ---------------------------------------------------------------------
// 📈 DRE
// ---------------------------------------------------------------------
const RESULTADOS = { receita_liquida: "= Receita líquida", lucro_bruto: "= Lucro bruto", mc: "= Margem de contribuição", operacional: "= Resultado operacional", lucro: "= LUCRO LÍQUIDO" };
const DEPOIS = { deducoes: "receita_liquida", cmv: "lucro_bruto", variaveis: "mc", fixas: "operacional", receitas_financeiras: "lucro" };

export function DRE({ rec, pag, cats }) {
  const hoje = hojeISO();
  const [visao, setVisao] = useState("mensal");
  const [mes, setMes] = useState(mesDe(hoje));
  const [ano, setAno] = useState(hoje.slice(0, 4));
  const [abertas, setAbertas] = useState({});
  const meses = visao === "mensal" ? [mes] : Array.from({ length: 12 }, (_, i) => `${ano}-${String(i + 1).padStart(2, "0")}`);
  const d = useMemo(() => montarDRE(rec, pag, cats, meses), [rec, pag, cats, meses.join()]);
  const col = (vals, tot) => (visao === "mensal" ? [vals[0]] : [...vals, tot]);
  const fat = visao === "mensal" ? d.linhas.receita[0] : d.total.receita;
  const pctFat = (v) => (fat ? pct(v / fat) : "—");
  const linha = (id) => {
    const vals = col(d.linhas[id], d.total[id]);
    const det = d.detalhe[id];
    return (
      <React.Fragment key={id}>
        <tr style={{ cursor: det.length ? "pointer" : "default", fontWeight: 600 }} onClick={() => setAbertas({ ...abertas, [id]: !abertas[id] })}>
          <td>{NOME_DRE[id]}{det.length ? <span className="hint"> {abertas[id] ? "▲" : "▼"}</span> : null}</td>
          {vals.map((v, i) => <td key={i} className="n">{brl(v)}</td>)}
          <td className="n hint">{pctFat(vals[vals.length - 1])}</td>
        </tr>
        {abertas[id] && det.map((x) => <tr key={x.nome} className="hint"><td style={{ paddingLeft: 20 }}>{x.nome}</td>{col(x.valores, x.total).map((v, i) => <td key={i} className="n">{brl(v)}</td>)}<td /></tr>)}
      </React.Fragment>
    );
  };
  const resultado = (k) => {
    const vals = visao === "mensal" ? [d.resultado[0][k]] : [...d.resultado.map((r) => r[k]), d.resultadoTotal[k]];
    return <tr key={k} style={{ background: k === "lucro" ? "var(--green-soft)" : "#F8FAFC", fontWeight: 800 }}><td>{RESULTADOS[k]}</td>{vals.map((v, i) => <td key={i} className="n" style={{ color: cor(v) }}>{brl(v)}</td>)}<td className="n hint">{pctFat(vals[vals.length - 1])}</td></tr>;
  };
  const exportar = async () => {
    const ExcelJS = await carregarExcel();
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("DRE");
    const cab = ["Linha", ...(visao === "mensal" ? [nomeMes(mes)] : [...meses.map(nomeMes), "Total"]), "% do faturamento"];
    ws.addRow([`DRE GERENCIAL · ${visao === "mensal" ? nomeMes(mes) : ano}`]).font = { bold: true, size: 14 };
    ws.addRow(cab).font = { bold: true };
    for (const l of DRE_LINHAS) {
      if (l.id === "nao_resultado") continue;
      const vals = col(d.linhas[l.id], d.total[l.id]);
      ws.addRow([l.nome, ...vals, fat ? vals[vals.length - 1] / fat : null]).font = { bold: true };
      for (const x of d.detalhe[l.id]) ws.addRow([`   ${x.nome}`, ...col(x.valores, x.total)]);
      if (DEPOIS[l.id]) { const k = DEPOIS[l.id]; const v = visao === "mensal" ? [d.resultado[0][k]] : [...d.resultado.map((r) => r[k]), d.resultadoTotal[k]]; ws.addRow([RESULTADOS[k], ...v, fat ? v[v.length - 1] / fat : null]).font = { bold: true }; }
    }
    ws.addRow([]);
    ws.addRow([NOME_DRE.nao_resultado, ...col(d.linhas.nao_resultado, d.total.nao_resultado)]);
    ws.columns.forEach((c, i) => { c.width = i === 0 ? 58 : 15; if (i > 0) c.numFmt = i === cab.length - 1 ? "0.0%" : '#,##0.00'; });
    baixar(new Blob([await wb.xlsx.writeBuffer()]), `DRE_${visao === "mensal" ? mes : ano}.xlsx`);
  };
  return (
    <div className="stack">
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <div className="seg">{[["mensal", "Mensal"], ["anual", "Anual (mês a mês)"]].map(([k, t]) => <button key={k} type="button" className={visao === k ? "on" : ""} onClick={() => setVisao(k)}>{t}</button>)}</div>
        {visao === "mensal" ? <input className="input mini" type="month" value={mes} onChange={(e) => e.target.value && setMes(e.target.value)} aria-label="Mês" />
          : <select className="input mini" value={ano} onChange={(e) => setAno(e.target.value)} aria-label="Ano">{[0, 1, 2, 3].map((i) => String(Number(hoje.slice(0, 4)) - i)).map((a) => <option key={a}>{a}</option>)}</select>}
        <button type="button" className="btn ghost sm" onClick={exportar}>⬇ Excel</button>
        <span className="hint">Despesa entra no mês da competência (sem ela, no do vencimento); venda, no da emissão. Clique numa linha para abrir as contas.</span>
      </div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="itab">
          <thead><tr><th>DRE gerencial</th>{visao === "mensal" ? <th className="n">{nomeMes(mes)}</th> : <>{meses.map((m) => <th key={m} className="n">{nomeMes(m)}</th>)}<th className="n">Total</th></>}<th className="n">% fat.</th></tr></thead>
          <tbody>
            {linha("receita")}{linha("deducoes")}{resultado("receita_liquida")}
            {linha("cmv")}{resultado("lucro_bruto")}
            {linha("variaveis")}{resultado("mc")}
            {linha("fixas")}{resultado("operacional")}
            {linha("financeiras")}{linha("receitas_financeiras")}{resultado("lucro")}
            <tr><td colSpan={visao === "mensal" ? 3 : 15} style={{ height: 8 }} /></tr>
            {linha("nao_resultado")}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ margin: 0 }}>O custo das mercadorias usa as compras lançadas no mês (sem controle de estoque, é uma aproximação: mês de muita compra puxa o lucro para baixo). A linha de cada categoria no DRE se ajusta em ⚙ Plano de contas.</p>
    </div>
  );
}

// ---------------------------------------------------------------------
// ⚙ Plano de contas e bancos
// ---------------------------------------------------------------------
export function PlanoBancos({ ctx, pode, cats, setCats, bancos, recarregar }) {
  const { notify } = ctx;
  const [q, setQ] = useState("");
  const [novo, setNovo] = useState(null);
  const [banco, setBanco] = useState({ nome: "", saldo: "", em: hojeISO() });
  const grupos = useMemo(() => {
    const m = new Map();
    for (const c of cats) { const g = m.get(c.grupo_codigo) || { codigo: c.grupo_codigo, nome: c.grupo_nome, contas: [] }; g.contas.push(c); m.set(c.grupo_codigo, g); }
    return [...m.values()];
  }, [cats]);
  const salvarCat = async (c, patch) => {
    const { data, error } = await sb.from("fin_categorias").update(patch).eq("id", c.id).select().single();
    if (error) return notify(errMsg(error));
    setCats((cs) => cs.map((x) => (x.id === c.id ? data : x)));
  };
  const criarCat = async () => {
    const g = grupos.find((x) => x.codigo === novo.grupo);
    if (!g || !novo.codigo.trim() || !novo.nome.trim()) return notify("Informe grupo, código e nome.");
    const { data, error } = await sb.from("fin_categorias").insert({ codigo: novo.codigo.trim(), nome: novo.nome.trim().toUpperCase(), grupo_codigo: g.codigo, grupo_nome: g.nome, dre: novo.dre, tipo: g.contas[0] ? g.contas[0].tipo : "pagar", ordem: 9999 }).select().single();
    if (error) return notify(/duplicate|unique/i.test(errMsg(error)) ? "Já existe uma conta com esse código." : errMsg(error));
    setCats((cs) => [...cs, data]); setNovo(null); notify("Conta criada.");
  };
  const criarPlano = async (fn) => { const { error } = await sb.rpc(fn, {}); if (error) return notify(errMsg(error)); recarregar(); };
  const inpPlano = useRef(null);
  const enviarPlano = async (f) => {
    if (!f) return;
    try {
      const buf = await f.arrayBuffer();
      const tabelas = /\.(xlsx|xlsm)$/i.test(f.name) ? (await abasExcel(buf, carregarExcel)).map((a) => a.rows) : /\.(csv|txt)$/i.test(f.name) ? [linhasCsv(textoArquivo(buf))] : null;
      if (!tabelas) throw new Error("Envie Excel (.xlsx) ou CSV.");
      let r = null, falha = null;
      for (const t of tabelas) { try { const x = lerPlanoContas(t); if (!r || x.contas.length > r.contas.length) r = x; } catch (e) { falha = falha || e; } }
      if (!r) throw falha || new Error("Planilha vazia.");
      const ja = new Set(cats.map((c) => c.codigo));
      const novas = r.contas.filter((c) => !ja.has(c.codigo));
      if (!novas.length) return notify("Todas as contas dessa planilha já estão no plano.");
      if (!confirm(`Incluir ${novas.length} conta(s) no plano?${r.contas.length > novas.length ? `\n${r.contas.length - novas.length} já existem e não mudam.` : ""}${r.semDre ? `\n${r.semDre} sem linha do DRE conhecida entram em despesas fixas: confira depois.` : ""}${r.erros.length ? `\n${r.erros.length} linha(s) fora: ${r.erros.slice(0, 3).join("; ")}.` : ""}`)) return;
      const { error } = await sb.from("fin_categorias").insert(novas);
      if (error) throw error;
      notify(`${novas.length} conta(s) incluída(s).`); recarregar();
    } catch (e) { notify(errMsg(e)); }
    if (inpPlano.current) inpPlano.current.value = "";
  };
  const modeloPlano = async () => {
    try {
      const ExcelJS = await carregarExcel();
      const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Plano de contas");
      ws.addRow(["Código", "Nome", "Grupo", "Linha do DRE"]).font = { bold: true };
      [["1.01", "Vendas", "Receitas", "receita"], ["3.01", "Compra de mercadorias", "Custos", "cmv"], ["6.01", "Aluguel", "Despesas fixas", "fixas"]].forEach((l) => ws.addRow(l));
      ws.columns.forEach((c, i) => { c.width = i ? 30 : 12; });
      const w2 = wb.addWorksheet("Linhas do DRE"); w2.addRow(["Escreva assim", "O que é"]).font = { bold: true };
      DRE_LINHAS.forEach((l) => w2.addRow([l.id, l.nome])); w2.columns.forEach((c) => { c.width = 34; });
      baixar(new Blob([await wb.xlsx.writeBuffer()]), "Modelo de plano de contas.xlsx");
    } catch (e) { notify(errMsg(e)); }
  };
  const salvarBanco = async (b, patch) => { const { error } = await sb.from("fin_bancos").update(patch).eq("id", b.id); if (error) return notify(errMsg(error)); recarregar(); };
  const criarBanco = async () => {
    const v = parseNum(banco.saldo);
    if (!banco.nome.trim() || v == null || !banco.em) return notify("Informe nome, saldo e data do saldo.");
    const { error } = await sb.from("fin_bancos").insert({ nome: banco.nome.trim(), saldo_inicial: v, saldo_em: banco.em });
    if (error) return notify(errMsg(error));
    setBanco({ nome: "", saldo: "", em: hojeISO() }); recarregar(); notify("Banco cadastrado.");
  };
  const t = q.trim().toUpperCase();
  return (
    <div className="stack">
      <Quadro titulo="🏦 Contas bancárias e caixa">
        <p className="hint" style={{ margin: 0 }}>O saldo de hoje de cada conta é o ponto de partida do fluxo de caixa. Depois, cada baixa (recebido/pago) com o banco escolhido mexe no saldo.</p>
        {bancos.length > 0 && <table className="itab"><thead><tr><th>Nome</th><th className="n">Saldo inicial</th><th>Na data</th><th>Ativo</th></tr></thead>
          <tbody>{bancos.map((b) => <tr key={b.id}>
            <td>{pode ? <input className="input mini" defaultValue={b.nome} onBlur={(e) => e.target.value.trim() && e.target.value !== b.nome && salvarBanco(b, { nome: e.target.value.trim() })} /> : b.nome}</td>
            <td className="n">{pode ? <input className="input mini" style={{ width: 120, textAlign: "right" }} defaultValue={String(b.saldo_inicial).replace(".", ",")} onBlur={(e) => { const v = parseNum(e.target.value); if (v != null && v !== Number(b.saldo_inicial)) salvarBanco(b, { saldo_inicial: v }); }} /> : brl(b.saldo_inicial)}</td>
            <td>{pode ? <input className="input mini" type="date" defaultValue={b.saldo_em} onBlur={(e) => e.target.value && e.target.value !== b.saldo_em && salvarBanco(b, { saldo_em: e.target.value })} /> : dataBR(b.saldo_em)}</td>
            <td><input type="checkbox" disabled={!pode} checked={b.ativo !== false} onChange={(e) => salvarBanco(b, { ativo: e.target.checked })} /></td>
          </tr>)}</tbody></table>}
        {pode && <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="stack" style={{ gap: 2, flex: "1 1 200px" }}><span className="hint">Nome (ex.: Sicoob, Caixa da loja)</span><input className="input" value={banco.nome} onChange={(e) => setBanco({ ...banco, nome: e.target.value })} /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Saldo (R$)</span><input className="input mini" style={{ width: 130 }} inputMode="decimal" value={banco.saldo} onChange={(e) => setBanco({ ...banco, saldo: e.target.value })} /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Saldo na data</span><input className="input mini" type="date" value={banco.em} onChange={(e) => setBanco({ ...banco, em: e.target.value })} /></label>
          <button type="button" className="btn sm" onClick={criarBanco}>➕ Cadastrar</button>
        </div>}
      </Quadro>
      <Quadro titulo={`📒 Plano de contas (${cats.length} contas)`} acao={<input className="input mini" style={{ width: 220 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar código ou nome" aria-label="Buscar conta" />}>
        <p className="hint" style={{ margin: 0 }}>Em “Linha do DRE” você escolhe onde cada conta entra no resultado; conta desligada some da lista de lançamento.</p>
        {pode && <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          {!cats.length && <button type="button" className="btn" onClick={() => criarPlano("fin_criar_plano_simples")}>Usar o plano simples</button>}
          <button type="button" className="btn ghost sm" onClick={() => inpPlano.current && inpPlano.current.click()}>📤 {cats.length ? "Incluir contas por planilha" : "Enviar o plano da empresa"} (Excel ou CSV)</button>
          <button type="button" className="btn ghost sm" onClick={modeloPlano}>⬇ Planilha modelo</button>
          {!cats.length && <button type="button" className="btn ghost sm" onClick={() => criarPlano("fin_criar_plano")}>Plano completo (175 contas)</button>}
          <input ref={inpPlano} type="file" accept=".xlsx,.xlsm,.csv,.txt" hidden onChange={(e) => enviarPlano(e.target.files[0])} />
        </div>}
        {grupos.map((g) => {
          const cs = g.contas.filter((c) => !t || c.codigo.includes(t) || c.nome.toUpperCase().includes(t) || g.nome.toUpperCase().includes(t));
          if (!cs.length) return null;
          return (
            <div key={g.codigo} className="stack" style={{ gap: 4 }}>
              <b>{g.codigo} · {g.nome}</b>
              <table className="itab compacta"><tbody>{cs.map((c) => (
                <tr key={c.id} style={{ opacity: c.ativo ? 1 : 0.5 }}>
                  <td style={{ width: 60 }}>{c.codigo}</td><td>{c.nome}</td>
                  <td style={{ width: 300 }}>{pode ? <select className="input mini" value={c.dre} onChange={(e) => salvarCat(c, { dre: e.target.value })}>{DRE_LINHAS.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}</select> : NOME_DRE[c.dre]}</td>
                  <td style={{ width: 70 }}><label className="hint" style={{ display: "flex", gap: 4 }}><input type="checkbox" disabled={!pode} checked={c.ativo} onChange={(e) => salvarCat(c, { ativo: e.target.checked })} />ativa</label></td>
                </tr>
              ))}</tbody></table>
            </div>
          );
        })}
        {pode && (novo ? (
          <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label className="stack" style={{ gap: 2 }}><span className="hint">Grupo</span><select className="input mini" value={novo.grupo} onChange={(e) => setNovo({ ...novo, grupo: e.target.value })}>{grupos.map((g) => <option key={g.codigo} value={g.codigo}>{g.codigo} · {g.nome}</option>)}</select></label>
            <label className="stack" style={{ gap: 2 }}><span className="hint">Código</span><input className="input mini" style={{ width: 80 }} value={novo.codigo} onChange={(e) => setNovo({ ...novo, codigo: e.target.value })} /></label>
            <label className="stack" style={{ gap: 2, flex: "1 1 200px" }}><span className="hint">Nome</span><input className="input mini" value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} /></label>
            <label className="stack" style={{ gap: 2 }}><span className="hint">Linha do DRE</span><select className="input mini" value={novo.dre} onChange={(e) => setNovo({ ...novo, dre: e.target.value })}>{DRE_LINHAS.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}</select></label>
            <button type="button" className="btn sm" onClick={criarCat}>Criar</button><button type="button" className="btn ghost sm" onClick={() => setNovo(null)}>Voltar</button>
          </div>
        ) : cats.length > 0 && <div><button type="button" className="btn ghost sm" onClick={() => setNovo({ grupo: grupos[0]?.codigo || "", codigo: "", nome: "", dre: "fixas" })}>➕ Nova conta no plano</button></div>)}
      </Quadro>
    </div>
  );
}
