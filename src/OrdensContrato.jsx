// =====================================================================
// LicitaPro · Contratos → "🚚 OFs por contrato"
// Quantas ordens de fornecimento cada contrato gerou, quanto foi pedido e
// o saldo de cada item. As OFs vêm da tabela ordens_fornecimento (lidas do
// e-mail); ordem cancelada aparece riscada e não entra em nenhuma soma.
// =====================================================================
import React, { useState, useEffect, useMemo } from "react";
import { sb, brl, fmtData, errMsg } from "./util.js";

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

export default function OrdensContrato({ ctx, grupos, abrir }) {
  const [ofs, setOfs] = useState(null);
  const [soltos, setSoltos] = useState([]); // itens de OF sem item do contrato ligado
  const [filtro, setFiltro] = useState("vigor");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const [o, s] = await Promise.all([
          todas(() => sb.from("ordens_fornecimento").select("id,processo_id,numero,data,valor_total,cancelada,arquivo,obs").order("data", { ascending: false }).order("id")),
          todas(() => sb.from("ordem_itens").select("id,ordem_id").is("ganho_id", null).order("id")),
        ]);
        if (vivo) { setOfs(o); setSoltos(s); }
      } catch (e) { if (vivo) { setOfs([]); ctx.notify(errMsg(e)); } }
    })();
    return () => { vivo = false; };
  }, []);

  const linhas = useMemo(() => {
    const porProc = {}; const soltoDe = {};
    (ofs || []).forEach((o) => { (porProc[o.processo_id] = porProc[o.processo_id] || []).push(o); });
    soltos.forEach((s) => { soltoDe[s.ordem_id] = (soltoDe[s.ordem_id] || 0) + 1; });
    const hoje = new Date().toLocaleDateString("sv-SE");
    return grupos.map((c) => {
      const l = porProc[c.id] || [];
      const valem = l.filter((o) => !o.cancelada);
      const pedido = valem.reduce((a, o) => a + n(o.valor_total), 0);
      return {
        c, ofs: l, qtd: valem.length, canceladas: l.length - valem.length, pedido, saldo: c.total - pedido,
        ultima: valem.length ? valem[0].data : null,
        conferir: valem.reduce((a, o) => a + (soltoDe[o.id] || 0), 0),
        acima: c.itens.filter((i) => n(i.quantidade) > 0 && n(i.quantidade_entregue) > n(i.quantidade)).length,
        vencido: !!(c.vigFim && c.vigFim < hoje),
      };
    });
  }, [ofs, soltos, grupos]);

  const FILTROS = [
    ["vigor", "Em vigor", (l) => !l.vencido],
    ["sem", "Em vigor sem nenhuma OF", (l) => !l.vencido && !l.qtd],
    ["acima", "⚠ Pedido acima do contrato", (l) => l.acima > 0],
    ["conferir", "🔎 Itens a conferir", (l) => l.conferir > 0],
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

  if (ofs === null) return <div className="card empty">Carregando…</div>;
  const aberto = sel && linhas.find((l) => l.c.id === sel);
  if (aberto) return <Detalhe l={aberto} voltar={() => setSel(null)} abrir={abrir} ctx={ctx} />;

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
      <div className="row-inline" style={{ justifyContent: "space-between" }}>
        <span className="hint">OFs recebidas por e-mail. Clique num contrato para ver as ordens e o saldo de cada item.</span>
        <input className="input" style={{ maxWidth: 280 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar órgão, ata ou nº da OF" aria-label="Buscar contratos e OFs" />
      </div>
      {!lista.length ? <div className="card empty"><b>Nenhum contrato aqui</b>Troque o filtro ou a busca.</div> : (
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

function Detalhe({ l, voltar, abrir, ctx }) {
  const { c } = l;
  const [itens, setItens] = useState(null);
  const [of, setOf] = useState(null);
  const ids = l.ofs.map((o) => o.id);
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        let r = [];
        for (let k = 0; k < ids.length; k += 100) {
          const lote = ids.slice(k, k + 100);
          r = r.concat(await todas(() => sb.from("ordem_itens").select("id,ordem_id,ganho_id,descricao,unidade,quantidade,valor_unitario,valor_total").in("ordem_id", lote).order("id")));
        }
        if (vivo) setItens(r);
      } catch (e) { if (vivo) { setItens([]); ctx.notify(errMsg(e)); } }
    })();
    return () => { vivo = false; };
  }, [c.id, ids.join()]);

  const conta = {};
  (itens || []).forEach((i) => { conta[i.ordem_id] = (conta[i.ordem_id] || 0) + 1; });
  const ganho = Object.fromEntries(c.itens.map((g) => [g.id, g]));
  const pedidos = c.itens.slice().sort((a, b) => (n(b.quantidade_entregue) > n(b.quantidade)) - (n(a.quantidade_entregue) > n(a.quantidade)) || n(a.numero) - n(b.numero));
  const canceladas = new Set(l.ofs.filter((o) => o.cancelada).map((o) => o.id));
  const soltos = (itens || []).filter((i) => !i.ganho_id && !canceladas.has(i.ordem_id));
  const numOf = Object.fromEntries(l.ofs.map((o) => [o.id, o.numero]));

  return (
    <>
      <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={voltar}>← OFs por contrato</button>
      <div className="row-inline" style={{ justifyContent: "space-between" }}>
        <div><h2 style={{ margin: 0 }}>{c.p.orgao}</h2><span className="hint">{[c.p.municipio, c.p.numero && `Nº ${c.p.numero}`, c.vigFim && `vigência até ${dataBR(c.vigFim)}`].filter(Boolean).join(" · ")}</span></div>
        <button className="btn ghost" onClick={() => abrir(c.id)}>Abrir processo</button>
      </div>
      <div className="grid3">
        <div className="card kpi"><small>Ordens de fornecimento</small><b className="num">{l.qtd}</b><small>{l.canceladas ? `${l.canceladas} cancelada(s) fora da conta` : `Última em ${dataBR(l.ultima)}`}</small></div>
        <div className="card kpi"><small>Valor pedido</small><b className="num">{brl(l.pedido)}</b><small>Soma das OFs</small></div>
        <div className="card kpi"><small>Saldo a pedir</small><b className="num" style={l.saldo < 0 ? { color: "var(--red)" } : null}>{brl(l.saldo)}</b><small>{l.saldo < 0 ? "Pedido acima do lançado: faltam itens ganhos, houve reajuste ou aditivo" : `De ${brl(c.total)} do contrato`}</small></div>
      </div>

      <div className="card stack">
        <b>Ordens de fornecimento</b>
        {!l.ofs.length ? <span className="hint">Nenhuma OF deste contrato foi encontrada no e-mail.</span> : (
          <div style={{ overflowX: "auto" }}><table className="itab">
            <thead><tr><th>Nº da OF</th><th>Data</th><th className="n">Itens</th><th className="n">Valor</th><th>Observação</th></tr></thead>
            <tbody>{l.ofs.map((o) => (
              <React.Fragment key={o.id}>
                <tr style={{ cursor: "pointer", ...(o.cancelada ? { opacity: .6 } : null) }} onClick={() => setOf(of === o.id ? null : o.id)}>
                  <td><button type="button" className="linkbtn" aria-expanded={of === o.id} onClick={(e) => { e.stopPropagation(); setOf(of === o.id ? null : o.id); }}>{of === o.id ? "▾" : "▸"} <b style={o.cancelada ? { textDecoration: "line-through" } : null}>{o.numero}</b></button></td>
                  <td>{dataBR(o.data)}</td><td className="n">{itens ? conta[o.id] || 0 : "…"}</td><td className="n">{brl(o.valor_total)}</td>
                  <td className="hint">{o.cancelada ? `❌ ${o.cancelada}` : o.obs || ""}</td>
                </tr>
                {of === o.id && <tr><td colSpan={5}>{(itens || []).filter((i) => i.ordem_id === o.id).map((i) => (
                  <div key={i.id} className="hint" style={{ padding: "3px 0" }}>
                    {i.ganho_id ? "✓" : "🔎"} <b>{qtd(i.quantidade)}</b> × {brl(i.valor_unitario)} = <b>{brl(i.valor_total)}</b> · {i.ganho_id && ganho[i.ganho_id] ? ganho[i.ganho_id].descricao : i.descricao}
                  </div>
                ))}{o.arquivo && <div className="hint">Arquivo do e-mail: {o.arquivo}</div>}</td></tr>}
              </React.Fragment>
            ))}</tbody>
          </table></div>
        )}
      </div>

      {soltos.length > 0 && (
        <div className="card stack">
          <b>🔎 Itens das OFs a conferir ({soltos.length})</b>
          <span className="hint">Não achei o item igual no contrato. O valor já conta no pedido, mas a quantidade não foi descontada de nenhum item.</span>
          <div style={{ overflowX: "auto" }}><table className="itab">
            <thead><tr><th>OF</th><th>Descrição na OF</th><th className="n">Qtd</th><th className="n">Unitário</th><th className="n">Total</th></tr></thead>
            <tbody>{soltos.map((i) => <tr key={i.id}><td>{numOf[i.ordem_id]}</td><td><div className="clamp2" title={i.descricao}>{i.descricao}</div></td><td className="n">{qtd(i.quantidade)}</td><td className="n">{brl(i.valor_unitario)}</td><td className="n">{brl(i.valor_total)}</td></tr>)}</tbody>
          </table></div>
        </div>
      )}

      <div className="card stack">
        <b>Saldo por item</b>
        <div style={{ overflowX: "auto" }}><table className="itab">
          <thead><tr><th>Item</th><th>Descrição</th><th className="n">Contratado</th><th className="n">Pedido</th><th className="n">Saldo</th></tr></thead>
          <tbody>{pedidos.map((g) => { const s = n(g.quantidade) - n(g.quantidade_entregue); return (
            <tr key={g.id}><td>{g.numero}</td><td><div className="clamp2" title={g.descricao}>{g.descricao}</div></td><td className="n">{qtd(g.quantidade)} {g.unidade}</td><td className="n">{qtd(g.quantidade_entregue)}</td><td className="n" style={s < 0 ? { color: "var(--red)", fontWeight: 700 } : null}>{qtd(s)}</td></tr>
          ); })}</tbody>
        </table></div>
      </div>
    </>
  );
}
