// =====================================================================
// LicitaPro · Financeiro → 📅 Por ano (14/12/2026, pedido do dono: "dividir por anos para uma análise completa").
// Junta as notas fiscais (fin_notas: venda com CMV/margem e compra, importadas do sistema de gestão) com as contas
// a receber/pagar já lançadas. Comparação entre anos, mês a mês do ano escolhido e os maiores clientes/cidades/
// fornecedores/despesas. Cálculos puros em financeiro.js (resumoAnual).
// =====================================================================
import React, { useState, useEffect, useMemo } from "react";
import { sb, brl, errMsg } from "./util.js";
import { todas } from "./dados.js";
import { resumoAnual } from "./financeiro.js";
import { Quadro, Cartao } from "./FinRelatorios.jsx";

const pct = (v) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);
const varia = (a, b) => (b ? (a - b) / Math.abs(b) : null);
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function Lista({ titulo, itens, total }) {
  return (
    <Quadro titulo={titulo}>
      {!itens.length ? <div className="empty">Nada neste ano.</div> : (
        <table className="itab"><tbody>{itens.map((g) => (
          <tr key={g.nome}><td>{g.nome}{g.n ? <span className="hint"> · {g.n}</span> : null}</td><td className="n">{brl(g.valor)}</td><td className="n hint">{total ? pct(g.valor / total) : ""}</td></tr>
        ))}</tbody></table>
      )}
    </Quadro>
  );
}

export default function PorAno({ rec, pag, cats }) {
  const [notas, setNotas] = useState(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    todas(() => sb.from("fin_notas").select("tipo,data,numero,nome,cidade,vendedor,cfop,total,cmv,margem").order("data"))
      .then(setNotas).catch((e) => { setErro(errMsg(e)); setNotas([]); });
  }, []);
  const r = useMemo(() => (notas ? resumoAnual(notas, rec, pag, cats) : null), [notas, rec, pag, cats]);
  const [ano, setAno] = useState(null);
  if (!r) return <div className="card empty">Carregando as notas…</div>;
  const anos = r.anos;
  const sel = ano && r.porAno[ano] ? ano : anos[anos.length - 1];
  const A = sel ? r.porAno[sel] : null;
  const ant = sel ? r.porAno[String(Number(sel) - 1)] : null;
  const linhas = [
    ["Vendas (notas fiscais)", "vendas"], ["Custo das mercadorias vendidas", "cmv"], ["Margem de contribuição", "margem", true], ["Margem %", "margemPct", false, true],
    ["Compras (notas de entrada)", "compras"], ["Recebido", "recebido"], ["Pago", "pago"], ["· despesas pagas (fora mercadoria)", "despesas"], ["· juros/multa pagos", "juros"],
    ["Notas de venda", "nVendas", false, false, true], ["Ticket médio por nota", "ticket"], ["Clientes atendidos", "nClientes", false, false, true],
  ];
  const fmt = (k, v, isPct, isN) => (isPct ? pct(v) : isN ? String(v || 0) : brl(v || 0));
  return (
    <div className="stack">
      {erro && <div className="alerta-lance ruim">{erro}</div>}
      {!notas.length && <div className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>Ainda não há notas fiscais importadas: as vendas, o custo e a margem por ano aparecem quando as notas forem carregadas.</div>}
      <Quadro titulo="📅 Comparação entre os anos">
        <div style={{ overflowX: "auto" }}>
          <table className="itab">
            <thead><tr><th></th>{anos.map((y) => <th key={y} className="n" style={{ cursor: "pointer", textDecoration: y === sel ? "underline" : undefined }} onClick={() => setAno(y)}>{y}{r.porAno[y].parcial ? " *" : ""}</th>)}{anos.length > 1 && <th className="n">Variação</th>}</tr></thead>
            <tbody>{linhas.map(([nome, k, forte, isPct, isN]) => {
              const u = r.porAno[anos[anos.length - 1]]?.[k], p = anos.length > 1 ? r.porAno[anos[anos.length - 2]]?.[k] : null;
              const v = isPct ? null : varia(u, p);
              return (
                <tr key={k}><td style={{ fontWeight: forte ? 700 : undefined }}>{nome}</td>
                  {anos.map((y) => <td key={y} className="n" style={{ fontWeight: forte ? 700 : undefined, color: (r.porAno[y][k] || 0) < 0 ? "var(--red)" : undefined }}>{fmt(k, r.porAno[y][k], isPct, isN)}</td>)}
                  {anos.length > 1 && <td className="n hint">{isPct ? (u != null && p != null ? `${((u - p) * 100).toFixed(1).replace(".", ",")} p.p.` : "—") : v == null ? "—" : `${v >= 0 ? "▲" : "▼"} ${pct(Math.abs(v))}`}</td>}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
        <div className="hint">* ano em andamento ou incompleto (a empresa começou a faturar em {r.inicio ? r.inicio.split("-").reverse().join("/") : "—"}). Vendas, custo e margem vêm das notas fiscais do sistema de gestão (notas sem valor, como bonificação e remessa, entram no custo). Recebido e pago vêm das contas lançadas aqui. Clique no ano para ver o detalhe.</div>
      </Quadro>
      {A && <>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
          <Cartao t={`Vendas de ${sel}`} v={brl(A.vendas)} sub={ant ? `${A.vendas >= ant.vendas ? "▲" : "▼"} ${pct(Math.abs(varia(A.vendas, ant.vendas)))} vs. ${Number(sel) - 1}` : `${A.nVendas} notas`} />
          <Cartao t="Margem de contribuição" v={brl(A.margem)} cor={A.margem < 0 ? "var(--red)" : "var(--green)"} sub={`${pct(A.margemPct)} das vendas`} />
          <Cartao t="Compras" v={brl(A.compras)} sub={A.vendas ? `${pct(A.compras / A.vendas)} das vendas` : ""} />
          <Cartao t="Recebido − pago" v={brl(A.recebido - A.pago)} cor={A.recebido - A.pago < 0 ? "var(--red)" : undefined} sub={`recebido ${brl(A.recebido)} · pago ${brl(A.pago)}`} />
        </div>
        <Quadro titulo={`Mês a mês de ${sel}`}>
          <div style={{ overflowX: "auto" }}>
            <table className="itab">
              <thead><tr><th>Mês</th><th className="n">Vendas</th><th className="n">Custo (CMV)</th><th className="n">Margem</th><th className="n">Margem %</th><th className="n">Compras</th><th className="n">Recebido</th><th className="n">Pago</th></tr></thead>
              <tbody>{A.meses.map((m, i) => (
                <tr key={i}><td>{MESES[i]}</td><td className="n">{brl(m.vendas)}</td><td className="n">{brl(m.cmv)}</td>
                  <td className="n" style={{ color: m.margem < 0 ? "var(--red)" : undefined, fontWeight: 700 }}>{brl(m.margem)}</td><td className="n hint">{m.vendas ? pct(m.margem / m.vendas) : "—"}</td>
                  <td className="n">{brl(m.compras)}</td><td className="n">{brl(m.recebido)}</td><td className="n">{brl(m.pago)}</td></tr>
              ))}</tbody>
            </table>
          </div>
          {A.mesesNegativos > 0 && <div className="hint">⚠ {A.mesesNegativos} mês(es) com margem negativa: custo das notas maior que a venda (bonificações, remessas sem valor ou custo desatualizado no sistema). Vale conferir.</div>}
        </Quadro>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 12 }}>
          <Lista titulo={`Maiores clientes de ${sel}`} itens={A.clientes} total={A.vendas} />
          <Lista titulo={`Vendas por cidade em ${sel}`} itens={A.cidades} total={A.vendas} />
          <Lista titulo={`Maiores fornecedores de ${sel} (notas de compra)`} itens={A.fornecedores} total={A.compras} />
          <Lista titulo={`Pagamentos por conta do plano em ${sel}`} itens={A.contas} total={A.pago} />
          <Lista titulo={`Vendas por vendedor em ${sel}`} itens={A.vendedores} total={A.vendas} />
        </div>
      </>}
    </div>
  );
}
