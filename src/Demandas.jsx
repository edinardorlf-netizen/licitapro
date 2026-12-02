// =====================================================================
// LicitaPro · aba "Compras" (id interno: demandas) · v40, 02/12/2026 (pedido do dono)
// Substitui a planilha "Planilha de OFs para pedido":
//  • 📤 Relatório: o PDF "Relatório de Itens Pendentes de Saldo" do PDV (um por categoria) vira linhas
//    de compra (OF, pedido de venda, município, descritivo, UN, qtde, venda), ligadas ao produto pelo código.
//  • 📋 Pedidos: a tabela da aba "Mirafarma" (custo digitado → markup colorido → reequilíbrio), mais itens
//    adicionados de um contrato (órgão → contrato → item).
//  • 💬 Cotação: planilha para os fornecedores, leitura das planilhas devolvidas e comparativo de preços.
//  • 📊 Resumo: os quadros da aba "Resumo Dinâmico".  • 💰 Compras feitas: gastos por mês e fornecedor.
// Tabelas: compras_relatorios, compras_linhas, compras_cotacoes, compras_precos (área de permissão "demandas").
// =====================================================================
import React, { useState, useEffect, useMemo, useRef } from "react";
import { sb, brl, num, parseNum, fmtIn, errMsg } from "./util.js";
import { carregarExcel, baixar } from "./cotacao.js";
import { paginasPdf } from "./estoque.js";
import { lerRelatorioPendentes, unidadesDoItem } from "./comprasRelatorio.js";
import {
  CATEGORIAS_COMPRA, CONDICOES, markup, faixa, COR, TINTA, ARGB, reequilibrio, observacaoReeq, municipioCurto,
  semAcento, pendente, totalVenda, totalCusto, agruparParaCotar, resumo, gastos, chaveItem,
} from "./compras.js";

const n = (v) => (v == null || v === "" ? null : Number(v));
const pct = (v) => (v == null ? "—" : `${(v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
const dataBR = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "—");
const hojeISO = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const mesBR = (m) => { const [a, b] = String(m).split("-"); const N = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]; return b ? `${N[Number(b) - 1]}/${a}` : m; };
const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const fatorUnd = (l) => { const f = unidadesDoItem(l.unidades_item)[String(l.und || "").toUpperCase()]; return f && f !== 1 ? f : null; };

async function todas(montar) {
  let tudo = [];
  for (let de = 0; de < 50000; de += 1000) {
    const { data, error } = await montar().range(de, de + 999);
    if (error) throw error;
    tudo = tudo.concat(data || []);
    if (!data || data.length < 1000) break;
  }
  return tudo;
}

// ---------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------
const AMARELO = "FFFFF2CC", AZUL = "FF1F4E78", MOEDA = '"R$" #,##0.00', PCT = "0.0%";
const fill = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const borda = { top: { style: "thin", color: { argb: "FFBFBFBF" } }, left: { style: "thin", color: { argb: "FFBFBFBF" } }, bottom: { style: "thin", color: { argb: "FFBFBFBF" } }, right: { style: "thin", color: { argb: "FFBFBFBF" } } };
function cabecalho(ws, linha, titulos) {
  const r = ws.getRow(linha);
  titulos.forEach((t, i) => { const c = r.getCell(i + 1); c.value = t; c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = fill(AZUL); c.alignment = { vertical: "middle", horizontal: "center", wrapText: true }; c.border = borda; });
  r.height = 30;
}
const nomeArq = (pre, nome) => `${pre}_${String(nome || hojeISO()).replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "_").slice(0, 60)}.xlsx`;
const blobDe = async (wb) => new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
const nomeAba = (s, usados) => { const b = String(s || "Fornecedor").replace(/[\\/*?:[\]]/g, " ").trim().slice(0, 28) || "Fornecedor"; let x = b, i = 2; while (usados.has(x)) x = `${b.slice(0, 25)} ${i++}`; usados.add(x); return x; };

/** Planilha para o fornecedor: só item, descrição, unidade e quantidade (sem órgão nem preço vendido) */
async function planilhaFornecedor(cot) {
  const ExcelJS = await carregarExcel();
  const wb = new ExcelJS.Workbook();
  wb.creator = "LicitaPro"; wb.created = new Date(); wb.calcProperties = { fullCalcOnLoad: true };
  const LC = 11, L1 = LC + 1, itens = cot.itens || [], ult = L1 + itens.length - 1;
  const ws = wb.addWorksheet("Cotação", { views: [{ state: "frozen", ySplit: LC }] });
  ws.columns = [{ width: 7 }, { width: 70 }, { width: 10 }, { width: 10 }, { width: 20 }, { width: 17 }, { width: 18 }, { width: 30 }];
  ws.getCell("A1").value = `COTAÇÃO DE PREÇOS${cot.nome ? ` · ${cot.nome}` : ""}`;
  ws.getCell("A1").font = { bold: true, size: 14 };
  ws.getCell("A2").value = `Data: ${dataBR(String(cot.criado_em || hojeISO()).slice(0, 10))} · Ref.: ${String(cot.id || "").slice(0, 8)}`;
  ["Fornecedor:", "CNPJ:", "Contato / telefone:", "Prazo de entrega:", "Validade da proposta:", "Condição de pagamento:"].forEach((t, i) => {
    const r = 3 + i;
    ws.getCell(`A${r}`).value = t; ws.getCell(`A${r}`).font = { bold: true };
    ws.mergeCells(`A${r}:B${r}`); ws.getCell(`A${r}`).alignment = { horizontal: "right" };
    ws.mergeCells(`C${r}:H${r}`); ws.getCell(`C${r}`).fill = fill(AMARELO); ws.getCell(`C${r}`).border = borda;
  });
  ws.getCell("A10").value = "Preencha as células em amarelo (marca, valor unitário e observações). Não altere o item, a descrição nem a quantidade.";
  ws.getCell("A10").font = { italic: true, color: { argb: "FF595959" } };
  cabecalho(ws, LC, ["Item", "Descrição", "Qtd", "Unid.", "Marca", "Valor unit. (R$)", "Valor total (R$)", "Observações"]);
  itens.forEach((x, i) => {
    const r = ws.getRow(L1 + i);
    r.values = [x.n, x.descritivo, x.qtd, x.und || "", null, null, { formula: `IF(F${L1 + i}="","",C${L1 + i}*F${L1 + i})` }, null];
    r.getCell(2).alignment = { wrapText: true, vertical: "top" };
    [5, 6, 8].forEach((k) => (r.getCell(k).fill = fill(AMARELO)));
    [6, 7].forEach((k) => (r.getCell(k).numFmt = MOEDA));
    for (let k = 1; k <= 8; k++) r.getCell(k).border = borda;
  });
  const rt = ws.getRow(ult + 1);
  rt.getCell(6).value = "TOTAL"; rt.getCell(6).font = { bold: true };
  rt.getCell(7).value = { formula: `SUM(G${L1}:G${ult})` }; rt.getCell(7).numFmt = MOEDA; rt.getCell(7).font = { bold: true };
  return blobDe(wb);
}

const valCel = (v) => (v && typeof v === "object" ? ("result" in v ? v.result : v.richText ? v.richText.map((t) => t.text).join("") : v.text ?? "") : v);

/** Lê a planilha devolvida pelo fornecedor: { fornecedor, precos: [{ item_n, marca, preco, obs }] } */
async function lerPlanilhaFornecedor(buf) {
  const ExcelJS = await carregarExcel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  for (const ws of wb.worksheets) {
    let lc = null, fornecedor = "";
    const col = {};
    ws.eachRow((row, r) => {
      if (lc) return;
      const vals = row.values.map(valCel);
      const tx = vals.map((v) => semAcento(v));
      const iF = tx.findIndex((t) => /^FORNECEDOR:?$/.test(t));
      // célula mesclada repete o rótulo nas colunas seguintes: pega o 1º valor que não seja "Fornecedor:"
      if (iF >= 0) { const k = tx.findIndex((t, j) => j > iF && t && !/^FORNECEDOR:?$/.test(t)); if (k > 0) fornecedor = String(vals[k]).trim(); }
      if (tx.some((t) => t === "ITEM") && tx.some((t) => /^(VALOR|PRECO) UNIT/.test(t))) {
        lc = r;
        tx.forEach((t, k) => {
          if (t === "ITEM") col.item = k;
          else if (/^MARCA/.test(t)) col.marca = k;
          else if (/^(VALOR|PRECO) UNIT/.test(t)) col.preco = k;
          else if (/^OBS/.test(t)) col.obs = k;
        });
      }
    });
    if (!lc || col.item == null || col.preco == null) continue;
    const precos = [];
    ws.eachRow((row, r) => {
      if (r <= lc) return;
      const it = parseNum(valCel(row.values[col.item]));
      if (!(it > 0) || !Number.isInteger(it)) return;
      const pr = valCel(row.values[col.preco]);
      const preco = typeof pr === "number" ? pr : parseNum(pr);
      const marca = col.marca != null ? String(valCel(row.values[col.marca]) ?? "").trim() : "";
      const obs = col.obs != null ? String(valCel(row.values[col.obs]) ?? "").trim() : "";
      if (preco == null && !marca && !obs) return;
      precos.push({ item_n: it, preco: preco != null && preco > 0 ? preco : null, marca: marca || null, obs: obs || null });
    });
    return { fornecedor, precos };
  }
  throw new Error("Não achei o cabeçalho da cotação (Item · Valor unit.) nesta planilha.");
}

/** Planilha igual à aba "Mirafarma" da planilha antiga, com as cores do markup */
async function planilhaCompras(linhas) {
  const ExcelJS = await carregarExcel();
  const wb = new ExcelJS.Workbook();
  wb.creator = "LicitaPro"; wb.created = new Date();
  const ws = wb.addWorksheet("Compras", { views: [{ state: "frozen", ySplit: 1 }] });
  const tit = ["DATA", "OF", "PED VENDA", "MUNICÍPIO", "CÓDIGO", "DESCRITIVO", "UND", "QTDE", "MARCA", "VENDA", "CUSTO", "LUCRO", "MARKUP", "CATEGORIA", "REEQUILÍBRIO", "FORNECEDOR", "OBSERVAÇÃO", "STATUS", "TOTAL CUSTO", "TOTAL"];
  ws.columns = [10, 12, 10, 22, 9, 55, 7, 9, 16, 12, 12, 11, 9, 18, 30, 18, 14, 11, 14, 14].map((width) => ({ width }));
  cabecalho(ws, 1, tit);
  linhas.forEach((l, i) => {
    const mk = markup(l.venda, l.custo);
    const r = ws.getRow(2 + i);
    r.values = [l.data ? new Date(`${l.data}T12:00:00`) : null, l.numero_of || "", l.pedido || "", municipioCurto(l.municipio), l.codigo || "", l.descritivo, l.und || "", n(l.qtde), l.marca || "", n(l.venda), n(l.custo),
      n(l.custo) != null && n(l.venda) != null ? n(l.venda) - n(l.custo) : null, mk, l.categoria || "", [reequilibrio(mk), observacaoReeq(mk)].filter(Boolean).join(" · "), l.fornecedor || "", l.observacao || "",
      l.status || (l.saiu_do_relatorio ? "SAIU DO RELATÓRIO" : ""), totalCusto(l), totalVenda(l)];
    r.getCell(1).numFmt = "dd/mm/yyyy";
    [10, 11, 12, 19, 20].forEach((k) => (r.getCell(k).numFmt = MOEDA));
    r.getCell(13).numFmt = PCT;
    const f = faixa(mk);
    if (f) { r.getCell(13).fill = fill(ARGB[f]); r.getCell(15).fill = fill(ARGB[f]); }
    for (let k = 1; k <= tit.length; k++) r.getCell(k).border = borda;
  });
  ws.autoFilter = { from: "A1", to: `T${linhas.length + 1}` };
  return blobDe(wb);
}

/** Pedido de compra: uma aba por fornecedor, juntando o mesmo produto de cidades diferentes */
async function planilhaPedidos(linhas) {
  const ExcelJS = await carregarExcel();
  const wb = new ExcelJS.Workbook();
  wb.creator = "LicitaPro"; wb.created = new Date(); wb.calcProperties = { fullCalcOnLoad: true };
  const porF = new Map();
  linhas.forEach((l) => { const k = (l.fornecedor || "").trim().toUpperCase() || "SEM FORNECEDOR"; porF.set(k, [...(porF.get(k) || []), l]); });
  const usados = new Set();
  for (const [f, ls] of [...porF.entries()].sort()) {
    const ws = wb.addWorksheet(nomeAba(f, usados));
    ws.columns = [{ width: 6 }, { width: 62 }, { width: 8 }, { width: 10 }, { width: 18 }, { width: 15 }, { width: 16 }];
    ws.getCell("A1").value = `PEDIDO DE COMPRA · ${f} · ${dataBR(hojeISO())}`; ws.getCell("A1").font = { bold: true, size: 13 };
    cabecalho(ws, 3, ["Item", "Descrição", "Unid.", "Qtd", "Marca", "Valor unit.", "Total"]);
    const m = new Map();
    ls.forEach((l) => { const k = `${chaveItem(l)}|${n(l.custo)}`; const x = m.get(k) || { d: l.descritivo, u: l.und, q: 0, marca: l.marca, c: n(l.custo) }; x.q += n(l.qtde) || 0; m.set(k, x); });
    const its = [...m.values()].sort((a, b) => a.d.localeCompare(b.d, "pt-BR"));
    its.forEach((x, i) => {
      const r = ws.getRow(4 + i);
      r.values = [i + 1, x.d, x.u || "", x.q, x.marca || "", x.c, { formula: `IF(F${4 + i}="","",D${4 + i}*F${4 + i})` }];
      [6, 7].forEach((k) => (r.getCell(k).numFmt = MOEDA));
      for (let k = 1; k <= 7; k++) r.getCell(k).border = borda;
    });
    const rt = ws.getRow(4 + its.length);
    rt.getCell(6).value = "TOTAL"; rt.getCell(6).font = { bold: true };
    rt.getCell(7).value = { formula: `SUM(G4:G${3 + its.length})` }; rt.getCell(7).numFmt = MOEDA; rt.getCell(7).font = { bold: true };
  }
  return blobDe(wb);
}

// ---------------------------------------------------------------------
// Pedacinhos
// ---------------------------------------------------------------------
function Markup({ mk }) {
  const f = faixa(mk);
  if (!f) return <span className="hint">—</span>;
  return <span style={{ background: COR[f], color: TINTA[f], borderRadius: 6, padding: "2px 7px", fontWeight: 700, whiteSpace: "nowrap" }} title={observacaoReeq(mk) || "Markup bom (30% ou mais)"}>{pct(mk)}{f === "vermelho" ? " ⚠" : ""}</span>;
}

/** Campo que grava ao sair (custo, fornecedor, OF, preço do fornecedor…) */
function Campo({ valor, numero, onSalvar, largura = 90, placeholder, lista }) {
  const fmt = (v) => (numero ? fmtIn(v) : v || "");
  const [t, setT] = useState(fmt(valor));
  const foco = useRef(false);
  useEffect(() => { if (!foco.current) setT(fmt(valor)); }, [valor]);
  const sair = () => {
    foco.current = false;
    const novo = numero ? parseNum(t) : t.trim() || null;
    const velho = numero ? n(valor) : valor || null;
    if (novo !== velho) onSalvar(novo);
  };
  return <input className="input mini" style={{ width: largura }} value={t} list={lista} inputMode={numero ? "decimal" : undefined} placeholder={placeholder} aria-label={placeholder}
    onFocus={() => (foco.current = true)} onChange={(e) => setT(e.target.value)} onBlur={sair} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}

function Quadro({ titulo, children, acao }) {
  return <div className="card stack" style={{ gap: 8 }}><div className="card-h" style={{ marginBottom: 0 }}><h2>{titulo}</h2>{acao || null}</div>{children}</div>;
}

function Cartoes({ itens }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 10 }}>
      {itens.map(([t, v]) => <div key={t} className="card" style={{ padding: 12 }}><div className="hint">{t}</div><div style={{ fontSize: 18, fontWeight: 700 }}>{v}</div></div>)}
    </div>
  );
}

function Tabela({ cab, linhas, vazio = "Nada ainda." }) {
  if (!linhas.length) return <div className="empty">{vazio}</div>;
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="itab"><thead><tr>{cab.map((c, i) => <th key={i} className={c.n ? "n" : undefined}>{c.t}</th>)}</tr></thead>
        <tbody>{linhas.map((l, i) => <tr key={i} style={l.estilo}>{l.c.map((v, k) => <td key={k} className={cab[k].n ? "n" : undefined}>{v}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------
// Tela
// ---------------------------------------------------------------------
export default function Demandas({ ctx }) {
  const { notify, pode } = ctx;
  const [sub, setSub] = useState("pedidos");
  const [linhas, setLinhas] = useState(null);
  const [cotacoes, setCotacoes] = useState([]);
  const [relatorios, setRelatorios] = useState([]);
  const [prods, setProds] = useState(null);
  const [erro, setErro] = useState("");
  const [cotAberta, setCotAberta] = useState(null);

  const carregar = async () => {
    try {
      const [ls, cs, rs] = await Promise.all([
        todas(() => sb.from("compras_linhas").select("*").order("data", { ascending: false, nullsFirst: false }).order("descritivo").order("id")),
        sb.from("compras_cotacoes").select("*").order("criado_em", { ascending: false }).limit(60),
        sb.from("compras_relatorios").select("*").order("em", { ascending: false }).limit(30),
      ]);
      if (cs.error) throw cs.error;
      setLinhas(ls); setCotacoes(cs.data || []); setRelatorios(rs.data || []);
    } catch (e) { setErro(errMsg(e)); setLinhas((x) => x || []); }
  };
  useEffect(() => { carregar(); }, []);
  // produtos de venda (planilha/PDV): liga pelo código e mostra o custo do cadastro como referência
  useEffect(() => {
    todas(() => sb.from("produtos").select("id,codigo,chaves,custo_atual").in("origem", ["pdv", "planilha"]).order("id"))
      .then(setProds).catch(() => setProds([]));
  }, []);
  const porCodigo = useMemo(() => {
    const m = new Map();
    (prods || []).forEach((p) => {
      if (p.codigo) m.set(String(p.codigo).trim(), p);
      (p.chaves || []).forEach((k) => { const a = String(k).match(/^PDV:(.+)$/); if (a && !m.has(a[1])) m.set(a[1], p); });
    });
    return m;
  }, [prods]);
  const porId = useMemo(() => new Map((prods || []).map((p) => [p.id, p])), [prods]);

  const salvar = async (id, patch) => {
    setLinhas((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    const { error } = await sb.from("compras_linhas").update({ ...patch, atualizado_em: new Date().toISOString() }).eq("id", id);
    if (error) { notify(errMsg(error)); carregar(); }
  };
  const salvarVarias = async (ids, patch) => {
    if (!ids.length) return true;
    setLinhas((ls) => ls.map((l) => (ids.includes(l.id) ? { ...l, ...patch } : l)));
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await sb.from("compras_linhas").update({ ...patch, atualizado_em: new Date().toISOString() }).in("id", ids.slice(i, i + 200));
      if (error) { notify(errMsg(error)); carregar(); return false; }
    }
    return true;
  };

  const novaCotacao = async (sel) => {
    const itens = agruparParaCotar(sel);
    const nome = window.prompt("Nome da cotação (ex.: Compras 02/12 · Produtos para Saúde):", `Cotação ${dataBR(hojeISO())}`);
    if (nome == null) return false;
    const { data, error } = await sb.from("compras_cotacoes").insert({ nome: nome.trim() || null, itens, por: quem(ctx.email) }).select().single();
    if (error) { notify(errMsg(error)); return false; }
    setCotacoes((c) => [data, ...c]);
    setCotAberta(data.id);
    setSub("cotacao");
    notify(`Cotação criada com ${itens.length} item(ns). Baixe a planilha para os fornecedores.`);
    return true;
  };

  const cab = <div className="top"><div><h1>Compras</h1><p>Relatório de pendentes do sistema → custo e markup → cotação com fornecedores → pedido</p></div></div>;
  if (linhas === null) return <div className="stack">{cab}<div className="card empty">Carregando…</div></div>;

  const nPend = linhas.filter(pendente).length;
  const SUBS = [["pedidos", "📋 Pedidos", nPend], ["relatorio", "📤 Enviar relatório"], ["cotacao", "💬 Cotação", cotacoes.filter((c) => !c.fechada).length], ["resumo", "📊 Resumo"], ["gastos", "💰 Compras feitas"]];
  return (
    <div className="stack">
      {cab}
      {erro && <div className="alerta-lance ruim">{erro}</div>}
      <div className="seg cats" role="tablist">
        {SUBS.map(([id, nome, c]) => <button key={id} type="button" role="tab" aria-selected={sub === id} className={sub === id ? "on" : ""} onClick={() => setSub(id)}>{nome}{c ? <span className="cnt">{c}</span> : null}</button>)}
      </div>
      {sub === "pedidos" && <Pedidos ctx={ctx} linhas={linhas} salvar={salvar} salvarVarias={salvarVarias} porId={porId} porCodigo={porCodigo} novaCotacao={novaCotacao} recarregar={carregar} setLinhas={setLinhas} />}
      {sub === "relatorio" && <EnviarRelatorio ctx={ctx} porCodigo={porCodigo} prodsOk={prods !== null} relatorios={relatorios} depois={async () => { await carregar(); setSub("pedidos"); }} />}
      {sub === "cotacao" && <Cotacoes ctx={ctx} cotacoes={cotacoes} setCotacoes={setCotacoes} aberta={cotAberta} setAberta={setCotAberta} linhas={linhas} salvarVarias={salvarVarias} />}
      {sub === "resumo" && <Resumo linhas={linhas} />}
      {sub === "gastos" && <Gastos linhas={linhas} />}
      {!pode && <p className="hint">Seu perfil (ou este aparelho) só consulta as compras. As alterações são feitas no computador, por quem tem “Altera” em Compras.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------
// 📋 Pedidos (aba "Mirafarma" da planilha)
// ---------------------------------------------------------------------
function Pedidos({ ctx, linhas, salvar, salvarVarias, porId, porCodigo, novaCotacao, recarregar, setLinhas }) {
  const { notify, pode } = ctx;
  const [q, setQ] = useState("");
  const [fStatus, setFStatus] = useState("pend");
  const [fCat, setFCat] = useState("");
  const [fCid, setFCid] = useState("");
  const [fFaixa, setFFaixa] = useState("");
  const [sel, setSel] = useState(new Set());
  const [addContrato, setAddContrato] = useState(false);
  const [lim, setLim] = useState(300);

  const cidades = useMemo(() => [...new Set(linhas.map((l) => municipioCurto(l.municipio)).filter(Boolean))].sort(), [linhas]);
  const categorias = useMemo(() => [...new Set([...CATEGORIAS_COMPRA, ...linhas.map((l) => l.categoria).filter(Boolean)])], [linhas]);
  const fornecedores = useMemo(() => [...new Set(linhas.map((l) => (l.fornecedor || "").trim().toUpperCase()).filter(Boolean))].sort(), [linhas]);
  const termos = semAcento(q).split(" ").filter(Boolean);

  const vis = linhas.filter((l) => {
    if (fStatus === "pend" && !pendente(l)) return false;
    if (fStatus === "pedido" && l.status !== "PEDIDO") return false;
    if (fStatus === "saiu" && !(l.saiu_do_relatorio && !l.status)) return false;
    if (fStatus === "cancelado" && l.status !== "CANCELADO") return false;
    if (fCat && l.categoria !== fCat) return false;
    if (fCid && municipioCurto(l.municipio) !== fCid) return false;
    if (fFaixa && (faixa(markup(l.venda, l.custo)) || "sem") !== fFaixa) return false;
    if (termos.length) { const t = semAcento(`${l.descritivo} ${l.codigo} ${l.municipio} ${l.numero_of} ${l.pedido} ${l.fornecedor} ${l.marca}`); if (!termos.every((x) => t.includes(x))) return false; }
    return true;
  });
  const selL = vis.filter((l) => sel.has(l.id));
  const mostradas = vis.slice(0, lim);
  const todosMarcados = mostradas.length > 0 && mostradas.every((l) => sel.has(l.id));
  const marcar = (id, on) => setSel((s) => { const t = new Set(s); if (on) t.add(id); else t.delete(id); return t; });
  const marcarTodos = (on) => setSel(on ? new Set(mostradas.map((l) => l.id)) : new Set());

  const totV = vis.reduce((a, l) => a + totalVenda(l), 0);
  const totC = vis.reduce((a, l) => a + (totalCusto(l) || 0), 0);
  const nVerm = vis.filter((l) => faixa(markup(l.venda, l.custo)) === "vermelho").length;

  const acao = async (tipo) => {
    const ids = selL.map((l) => l.id);
    if (!ids.length) return notify("Marque pelo menos uma linha.");
    if (tipo === "pedido") {
      const semC = selL.filter((l) => n(l.custo) == null).length;
      if (semC && !window.confirm(`${semC} linha(s) sem custo. Marcar como PEDIDO mesmo assim?`)) return;
      if (await salvarVarias(ids, { status: "PEDIDO", pedido_em: hojeISO() })) notify(`${ids.length} linha(s) marcadas como PEDIDO.`);
    } else if (tipo === "pendente") {
      if (await salvarVarias(ids, { status: "", pedido_em: null, saiu_do_relatorio: false })) notify("Voltaram para pendente.");
    } else if (tipo === "cancelar") {
      if (!window.confirm(`Cancelar ${ids.length} linha(s)? Elas saem dos pendentes e do resumo (dá para voltar a pendente depois).`)) return;
      await salvarVarias(ids, { status: "CANCELADO" });
    } else if (tipo === "apagar") {
      if (!window.confirm(`Apagar ${ids.length} linha(s) de vez? As que vieram do relatório voltam se você enviar o mesmo relatório de novo.`)) return;
      for (let i = 0; i < ids.length; i += 200) { const { error } = await sb.from("compras_linhas").delete().in("id", ids.slice(i, i + 200)); if (error) { notify(errMsg(error)); recarregar(); return; } }
      setLinhas((ls) => ls.filter((l) => !ids.includes(l.id)));
    } else if (tipo === "cotar") {
      const pedidas = selL.filter((l) => l.status === "PEDIDO").length;
      if (pedidas && !window.confirm(`${pedidas} linha(s) marcadas já foram pedidas. Cotar mesmo assim?`)) return;
      if (!(await novaCotacao(selL))) return;
    } else if (tipo === "pedidoxlsx") {
      const semF = selL.filter((l) => !(l.fornecedor || "").trim()).length;
      if (semF && !window.confirm(`${semF} linha(s) sem fornecedor (vão para a aba "SEM FORNECEDOR"). Continuar?`)) return;
      try { baixar(await planilhaPedidos(selL), nomeArq("Pedido_de_compra", hojeISO())); } catch (e) { notify(errMsg(e)); }
      return;
    }
    setSel(new Set());
  };
  const usarCustoCadastro = () => {
    const alvo = selL.filter((l) => n(l.custo) == null && l.produto_id && n(porId.get(l.produto_id)?.custo_atual) > 0);
    if (!alvo.length) return notify("Nenhuma linha marcada sem custo tem custo no cadastro do estoque.");
    if (!window.confirm(`Preencher o custo de ${alvo.length} linha(s) com o custo do cadastro (relatório de custos do sistema)? Confira se a unidade do custo é a mesma do pedido (ex.: CX1 = 100 UN).`)) return;
    alvo.forEach((l) => salvar(l.id, { custo: Number(porId.get(l.produto_id).custo_atual) }));
  };
  const baixarLista = async () => { try { baixar(await planilhaCompras(vis), nomeArq("Compras", hojeISO())); } catch (e) { notify(errMsg(e)); } };

  return (
    <div className="stack">
      <div className="card stack" style={{ gap: 10 }}>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          <input className="input" style={{ flex: "1 1 240px", minWidth: 0 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar item, código, município, OF, pedido, fornecedor…" aria-label="Buscar" />
          <select className="input" style={{ width: "auto" }} value={fStatus} onChange={(e) => setFStatus(e.target.value)} aria-label="Status">
            <option value="pend">Pendentes (falta pedir)</option><option value="pedido">Já pedidos</option><option value="saiu">Saíram do relatório</option><option value="cancelado">Cancelados</option><option value="">Todos</option>
          </select>
          <select className="input" style={{ width: "auto" }} value={fCat} onChange={(e) => setFCat(e.target.value)} aria-label="Categoria"><option value="">Todas as categorias</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select>
          <select className="input" style={{ width: "auto" }} value={fCid} onChange={(e) => setFCid(e.target.value)} aria-label="Município"><option value="">Todos os municípios</option>{cidades.map((c) => <option key={c}>{c}</option>)}</select>
          <select className="input" style={{ width: "auto" }} value={fFaixa} onChange={(e) => setFFaixa(e.target.value)} aria-label="Markup">
            <option value="">Todo markup</option><option value="verde">🟢 30% ou mais</option><option value="amarelo">🟡 25% a 29,99%</option><option value="vermelho">🔴 abaixo de 25%</option><option value="sem">Sem custo</option>
          </select>
        </div>
        <div className="row-inline" style={{ gap: 14, flexWrap: "wrap" }}>
          <span className="hint"><b>{vis.length}</b> linha(s) · venda <b>{brl(totV)}</b>{totC > 0 && <> · custo <b>{brl(totC)}</b></>}{nVerm > 0 && <> · <span style={{ color: TINTA.vermelho }}>🔴 {nVerm} para pedir reequilíbrio</span></>}</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn ghost sm" disabled={!vis.length} onClick={baixarLista}>📥 Excel desta lista</button>
          {pode && <button type="button" className="btn ghost sm" onClick={() => setAddContrato((v) => !v)}>{addContrato ? "Fechar" : "➕ Adicionar de contrato"}</button>}
        </div>
        {addContrato && pode && <AdicionarContrato ctx={ctx} categorias={categorias} depois={recarregar} />}
        {pode && selL.length > 0 && (
          <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", background: "var(--line-2)", borderRadius: 10, padding: 8 }}>
            <b>{selL.length} marcada(s):</b>
            <button type="button" className="btn sm" onClick={() => acao("cotar")}>💬 Criar cotação com fornecedores</button>
            <button type="button" className="btn ghost sm" onClick={() => acao("pedidoxlsx")}>📥 Pedido por fornecedor</button>
            <button type="button" className="btn ghost sm" onClick={() => acao("pedido")}>✅ Marcar como PEDIDO</button>
            <button type="button" className="btn ghost sm" onClick={usarCustoCadastro}>Usar custo do cadastro</button>
            <button type="button" className="btn ghost sm" onClick={() => acao("pendente")}>Voltar a pendente</button>
            <button type="button" className="btn ghost sm" onClick={() => acao("cancelar")}>Cancelar</button>
            <button type="button" className="btn ghost sm" onClick={() => acao("apagar")}>Apagar</button>
          </div>
        )}
      </div>

      {!linhas.length ? (
        <div className="card empty">Nenhuma linha ainda. Envie o “Relatório de Itens Pendentes de Saldo” do sistema em 📤 Enviar relatório (um PDF por categoria) ou adicione itens de um contrato.</div>
      ) : (
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          <datalist id="lp-fornecedores">{fornecedores.map((f) => <option key={f} value={f} />)}</datalist>
          <table className="itab" style={{ fontSize: 12.5 }}>
            <thead><tr>
              {pode && <th><input type="checkbox" checked={todosMarcados} onChange={(e) => marcarTodos(e.target.checked)} aria-label="Marcar todas" /></th>}
              <th>OF</th><th>PED venda</th><th>Município</th><th>Descritivo</th><th>Und</th><th className="n">Qtde</th><th className="n">Venda</th><th className="n">Custo</th><th>Markup</th><th>Categoria</th><th>Reequilíbrio / obs.</th><th>Fornecedor</th><th>Cond.</th><th>Status</th><th className="n">Total venda</th>
            </tr></thead>
            <tbody>
              {mostradas.map((l) => {
                const mk = markup(l.venda, l.custo);
                const f = faixa(mk);
                const p = l.produto_id ? porId.get(l.produto_id) : porCodigo.get(String(l.codigo || ""));
                const obs = observacaoReeq(mk);
                const fator = fatorUnd(l);
                return (
                  <tr key={l.id} style={f === "vermelho" ? { background: "#FEF2F2" } : undefined}>
                    {pode && <td><input type="checkbox" checked={sel.has(l.id)} onChange={(e) => marcar(l.id, e.target.checked)} aria-label={`Marcar ${l.descritivo}`} /></td>}
                    <td style={{ whiteSpace: "nowrap" }}>{pode ? <Campo valor={l.numero_of} largura={88} placeholder="OF" onSalvar={(v) => salvar(l.id, { numero_of: v })} /> : l.numero_of || "—"}</td>
                    <td>{l.pedido || "—"}</td>
                    <td style={{ minWidth: 110 }} title={l.municipio || ""}>{municipioCurto(l.municipio) || "—"}{l.processo && <div className="hint">{l.processo}</div>}</td>
                    <td style={{ minWidth: 230 }}>
                      <div className="clamp2">{l.codigo && <span className="hint">{l.codigo} · </span>}{l.descritivo}</div>
                      <div className="hint">{[l.marca, l.origem === "contrato" && "de contrato", !p && l.codigo && "código não achado no estoque", l.saiu_do_relatorio && !l.status && "saiu do último relatório"].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }} title={l.unidades_item ? `Unidades do item: ${l.unidades_item}` : ""}>{l.und || "—"}{l.und_aviso && <span title={l.und_aviso} style={{ color: TINTA.amarelo }}> ⚠</span>}{fator && <div className="hint">c/ {num(fator)}</div>}</td>
                    <td className="n">{num(l.qtde)}</td>
                    <td className="n">{brl(l.venda)}</td>
                    <td className="n">{pode ? <Campo valor={l.custo} numero largura={80} placeholder={p && n(p.custo_atual) > 0 ? `cad. ${fmtIn(Number(p.custo_atual).toFixed(2))}` : "custo"} onSalvar={(v) => salvar(l.id, { custo: v })} /> : brl(l.custo)}</td>
                    <td><Markup mk={mk} /></td>
                    <td>{pode ? <select className="input mini" style={{ width: 130 }} value={l.categoria || ""} onChange={(e) => salvar(l.id, { categoria: e.target.value || null })} aria-label="Categoria"><option value="">—</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select> : l.categoria || "—"}</td>
                    <td style={{ minWidth: 120, color: f ? TINTA[f] : undefined, fontWeight: f === "vermelho" ? 700 : 400 }}>{reequilibrio(mk) || "—"}{obs && <div style={{ fontSize: 11.5 }}>{obs}</div>}</td>
                    <td>{pode ? <Campo valor={l.fornecedor} largura={120} lista="lp-fornecedores" placeholder="fornecedor" onSalvar={(v) => salvar(l.id, { fornecedor: v ? v.toUpperCase() : null })} /> : l.fornecedor || "—"}</td>
                    <td>{pode ? <select className="input mini" style={{ width: 92 }} value={l.observacao || ""} onChange={(e) => salvar(l.id, { observacao: e.target.value || null })} aria-label="Condição de pagamento">{[...new Set([...CONDICOES, l.observacao || ""])].map((c) => <option key={c} value={c}>{c || "—"}</option>)}</select> : l.observacao || "—"}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{l.status === "PEDIDO" ? <span className="tag ok" title={l.pedido_em ? `em ${dataBR(l.pedido_em)}` : ""}>PEDIDO</span> : l.status === "CANCELADO" ? <span className="tag">cancelado</span> : <span className="tag warn">pendente</span>}</td>
                    <td className="n">{brl(totalVenda(l))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {vis.length > lim && <div style={{ padding: 10 }}><button type="button" className="btn ghost sm" onClick={() => setLim((x) => x + 300)}>Mostrar mais ({vis.length - lim} restantes)</button></div>}
          {!vis.length && <div className="empty">Nada com esses filtros.</div>}
        </div>
      )}
      <p className="hint" style={{ margin: 0 }}>Markup = (venda − custo) ÷ custo. 🟢 30% ou mais · 🟡 25% a 29,99% · 🔴 abaixo de 25% = solicitar reequilíbrio de preço. Custo, fornecedor, OF, categoria e condição gravam ao sair do campo. “cad.” é o custo do cadastro do estoque, só como referência (confira a unidade).</p>
    </div>
  );
}

// ---------------------------------------------------------------------
// ➕ Item de contrato: órgão → contrato → item
// ---------------------------------------------------------------------
function AdicionarContrato({ ctx, categorias, depois }) {
  const { notify } = ctx;
  const [gan, setGan] = useState(null);
  const [orgao, setOrgao] = useState("");
  const [procId, setProcId] = useState("");
  const [of, setOf] = useState("");
  const [ped, setPed] = useState("");
  const [cat, setCat] = useState("Produtos para Saúde");
  const [qtds, setQtds] = useState({});
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    todas(() => sb.from("itens_ganhos").select("id,processo_id,produto_id,numero,descricao,unidade,quantidade,quantidade_entregue,valor_unitario,marca,ata_numero,contrato_numero,vigencia_fim,processos(orgao,municipio,numero,data_sessao)").order("numero").order("id"))
      .then(setGan).catch((e) => { notify(errMsg(e)); setGan([]); });
  }, []);
  const orgaos = useMemo(() => [...new Set((gan || []).map((g) => g.processos?.orgao).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")), [gan]);
  const hoje = hojeISO();
  const contratos = useMemo(() => {
    const m = new Map();
    (gan || []).filter((g) => g.processos?.orgao === orgao).forEach((g) => {
      const c = m.get(g.processo_id) || { id: g.processo_id, p: g.processos, n: 0, vig: null, atas: new Set() };
      c.n++;
      if (g.vigencia_fim && (!c.vig || g.vigencia_fim > c.vig)) c.vig = g.vigencia_fim;
      if (g.ata_numero) c.atas.add(`Ata ${g.ata_numero}`);
      if (g.contrato_numero) c.atas.add(`Contrato ${g.contrato_numero}`);
      m.set(g.processo_id, c);
    });
    return [...m.values()].sort((a, b) => String(b.p.data_sessao || "").localeCompare(String(a.p.data_sessao || "")));
  }, [gan, orgao]);
  const termos = semAcento(q).split(" ").filter(Boolean);
  const itens = (gan || []).filter((g) => g.processo_id === procId && termos.every((t) => semAcento(`${g.numero} ${g.descricao} ${g.marca}`).includes(t)));

  const adicionar = async () => {
    const escolhidos = itens.filter((g) => n(parseNum(qtds[g.id])) > 0);
    if (!escolhidos.length) return notify("Digite a quantidade de pelo menos um item.");
    setBusy(true);
    const { error } = await sb.from("compras_linhas").insert(escolhidos.map((g) => ({
      origem: "contrato", item_ganho_id: g.id, data: hoje, numero_of: of.trim() || null, pedido: ped.trim() || null,
      municipio: g.processos?.orgao || g.processos?.municipio || null, processo: g.processos?.numero ? `PE ${g.processos.numero}` : null,
      descritivo: g.descricao, und: g.unidade || null, qtde: parseNum(qtds[g.id]), venda: g.valor_unitario, marca: g.marca || null, categoria: cat || null,
    })));
    setBusy(false);
    if (error) return notify(errMsg(error));
    notify(`${escolhidos.length} item(ns) adicionados aos pedidos.`);
    setQtds({});
    depois();
  };

  if (gan === null) return <div className="hint">Carregando contratos…</div>;
  return (
    <div className="card stack" style={{ gap: 8, background: "var(--line-2)" }}>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        <select className="input" style={{ flex: "1 1 260px" }} value={orgao} onChange={(e) => { setOrgao(e.target.value); setProcId(""); }} aria-label="Órgão">
          <option value="">1. Escolha o órgão…</option>{orgaos.map((o) => <option key={o}>{o}</option>)}
        </select>
        {orgao && <select className="input" style={{ flex: "1 1 260px" }} value={procId} onChange={(e) => setProcId(e.target.value)} aria-label="Contrato">
          <option value="">2. Escolha o contrato…</option>
          {contratos.map((c) => <option key={c.id} value={c.id}>{[c.p.numero && `Nº ${c.p.numero}`, [...c.atas].join(", "), `${c.n} itens`, c.vig && `vigência ${dataBR(c.vig)}${c.vig < hoje ? " (vencida)" : ""}`].filter(Boolean).join(" · ")}</option>)}
        </select>}
      </div>
      {procId && <>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Nº da OF</span><input className="input mini" style={{ width: 110 }} value={of} onChange={(e) => setOf(e.target.value)} /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">PED venda</span><input className="input mini" style={{ width: 90 }} value={ped} onChange={(e) => setPed(e.target.value)} /></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Categoria</span><select className="input mini" value={cat} onChange={(e) => setCat(e.target.value)}>{categorias.map((c) => <option key={c}>{c}</option>)}</select></label>
          <input className="input" style={{ flex: "1 1 200px" }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="3. Buscar item do contrato…" aria-label="Buscar item do contrato" />
        </div>
        <div style={{ overflowX: "auto", maxHeight: 380, overflowY: "auto" }}>
          <table className="itab">
            <thead><tr><th className="n">Item</th><th>Descrição</th><th>Unid.</th><th className="n">Qtd ata</th><th className="n">Saldo</th><th>Marca</th><th className="n">Vendido</th><th className="n">Qtd da OF</th></tr></thead>
            <tbody>{itens.map((g) => (
              <tr key={g.id}>
                <td className="n">{g.numero}</td><td style={{ minWidth: 240 }}><div className="clamp2">{g.descricao}</div></td><td>{g.unidade || "—"}</td>
                <td className="n">{num(g.quantidade)}</td><td className="n">{g.quantidade != null ? num(n(g.quantidade) - (n(g.quantidade_entregue) || 0)) : "—"}</td>
                <td>{g.marca || "—"}</td><td className="n">{brl(g.valor_unitario)}</td>
                <td className="n"><input className="input mini" style={{ width: 80 }} inputMode="decimal" value={qtds[g.id] || ""} onChange={(e) => setQtds((s) => ({ ...s, [g.id]: e.target.value }))} placeholder="0" aria-label={`Quantidade do item ${g.numero}`} /></td>
              </tr>))}</tbody>
          </table>
          {!itens.length && <div className="empty">Nenhum item.</div>}
        </div>
        <div><button type="button" className="btn sm" disabled={busy} onClick={adicionar}>{busy ? <span className="spin" /> : null}Adicionar aos pedidos</button></div>
      </>}
    </div>
  );
}

// ---------------------------------------------------------------------
// 📤 Enviar relatório
// ---------------------------------------------------------------------
function EnviarRelatorio({ ctx, porCodigo, prodsOk, relatorios, depois }) {
  const { notify, pode } = ctx;
  const [cat, setCat] = useState("");
  const [lido, setLido] = useState(null);
  const [arq, setArq] = useState("");
  const [busy, setBusy] = useState("");
  const inp = useRef(null);

  const ler = async (f) => {
    if (!f) return;
    setBusy("ler"); setLido(null); setArq(f.name);
    try {
      const r = lerRelatorioPendentes(await paginasPdf(new Uint8Array(await f.arrayBuffer())));
      r.linhas = r.linhas.map((l) => { const p = porCodigo.get(String(l.codigo)); return { ...l, produto_id: p ? p.id : null }; });
      setLido(r);
    } catch (e) { notify(errMsg(e)); }
    setBusy("");
    if (inp.current) inp.current.value = "";
  };
  const gravar = async () => {
    if (!cat) return notify("Escolha a categoria do relatório.");
    setBusy("gravar");
    const linhas = lido.linhas.map((l) => ({
      chave: l.chave, data: l.data, of: l.of, pedido: l.pedido || l.orcamento, municipio: l.cliente, processo: l.processo, empenho: l.empenho,
      codigo: l.codigo, produto_id: l.produto_id, descritivo: l.descritivo, und: l.un, unidades_item: l.unidades_item,
      und_aviso: l.und_aviso, qtde: l.qtde, venda: l.venda, marca: l.marca, categoria: cat,
    }));
    const { data, error } = await sb.rpc("importar_compras", { rel: { por: quem(ctx.email), arquivo: arq, categoria: cat, periodo: lido.periodo }, linhas });
    setBusy("");
    if (error) return notify(errMsg(error));
    notify(`Relatório gravado: ${data.novas} nova(s), ${data.atualizadas} já existiam${data.sairam ? `, ${data.sairam} saíram do relatório` : ""}.`);
    setLido(null); setCat("");
    depois();
  };

  const semCod = lido ? lido.linhas.filter((l) => !l.produto_id).length : 0;
  const semOf = lido ? lido.linhas.filter((l) => !l.of).length : 0;
  const avisoUn = lido ? lido.linhas.filter((l) => l.und_aviso).length : 0;
  return (
    <div className="stack">
      <Quadro titulo="📤 Relatório de Itens Pendentes de Saldo">
        <p className="hint" style={{ margin: 0 }}>No sistema, gere o relatório “Itens Pendentes de Saldo” de <b>uma categoria por vez</b> (Produtos para Saúde, Medicamentos, Saneantes…), salve em PDF e envie aqui. O app lê cada pedido (OF/NAF/OC/AF, pedido de venda, cliente, UN, qtde do pedido de compra e valor de venda) e liga ao produto pelo código. Enviar o mesmo relatório de novo não duplica: só atualiza qtde e valores; o que você digitou (custo, fornecedor, status) fica. Os pendentes da categoria que não vierem no relatório novo ficam marcados “saiu do relatório”. Os dados bancários da observação não são guardados.</p>
        {pode ? <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          <select className="input" style={{ width: "auto" }} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categoria do relatório">
            <option value="">1. Categoria do relatório…</option>{CATEGORIAS_COMPRA.map((c) => <option key={c}>{c}</option>)}
          </select>
          <input ref={inp} type="file" accept=".pdf,application/pdf" style={{ display: "none" }} onChange={(e) => ler(e.target.files[0])} />
          <button type="button" className="btn sm" disabled={!!busy || !prodsOk} onClick={() => inp.current && inp.current.click()}>{busy === "ler" ? <span className="spin" /> : null}2. Escolher o PDF</button>
        </div> : <p className="hint">Seu perfil só consulta.</p>}
        {lido && <div className="stack" style={{ gap: 6 }}>
          <div><b>{arq}</b> · período {lido.periodo || "—"} · <b>{lido.linhas.length}</b> pedido(s) lido(s) · {new Set(lido.linhas.map((l) => l.codigo)).size} produto(s)</div>
          <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
            <span className={`tag ${semCod ? "warn" : "ok"}`}>{lido.linhas.length - semCod} ligados ao estoque pelo código{semCod ? ` · ${semCod} sem código no estoque` : ""}</span>
            <span className={`tag ${semOf ? "warn" : "ok"}`}>{semOf ? `${semOf} sem nº de OF (digite depois)` : "todos com nº de OF"}</span>
            {avisoUn > 0 && <span className="tag warn">{avisoUn} com UN fora das unidades do item</span>}
            {lido.naoEntendidas.length > 0 && <span className="tag warn">{lido.naoEntendidas.length} linha(s) não entendidas</span>}
          </div>
          <div style={{ overflowX: "auto", maxHeight: 360, overflowY: "auto" }}>
            <table className="itab" style={{ fontSize: 12.5 }}>
              <thead><tr><th>OF</th><th>Pedido</th><th>Município</th><th>Código · descritivo</th><th>UN</th><th className="n">Qtde</th><th className="n">Venda</th><th>Processo</th></tr></thead>
              <tbody>{lido.linhas.map((l, i) => (
                <tr key={i}>
                  <td>{l.of || <span style={{ color: TINTA.amarelo }}>—</span>}</td><td>{l.pedido}</td><td>{municipioCurto(l.cliente)}</td>
                  <td style={{ minWidth: 240 }}>{l.codigo} · {l.descritivo}{!l.produto_id && <span style={{ color: TINTA.amarelo }}> (sem código no estoque)</span>}{l.obs_produto && <div className="hint">{l.obs_produto}</div>}</td>
                  <td>{l.un}{l.und_aviso && <span title={l.und_aviso} style={{ color: TINTA.amarelo }}> ⚠</span>}</td><td className="n">{num(l.qtde)}</td><td className="n">{brl(l.venda)}</td><td>{l.processo || "—"}</td>
                </tr>))}</tbody>
            </table>
          </div>
          {lido.naoEntendidas.length > 0 && <details><summary className="hint">Linhas não entendidas</summary>{lido.naoEntendidas.map((x, i) => <div key={i} className="hint">pág. {x.pagina}: {x.texto} ({x.motivo})</div>)}</details>}
          <div className="row-inline" style={{ gap: 8 }}>
            <button type="button" className="btn sm" disabled={!!busy || !cat} onClick={gravar}>{busy === "gravar" ? <span className="spin" /> : null}Gravar nos pedidos{cat ? ` como “${cat}”` : ""}</button>
            <button type="button" className="btn ghost sm" onClick={() => setLido(null)}>Descartar</button>
            {!cat && <span className="hint" style={{ color: TINTA.amarelo }}>Escolha a categoria antes de gravar.</span>}
          </div>
        </div>}
      </Quadro>
      <Quadro titulo="Últimos relatórios enviados">
        <Tabela cab={[{ t: "Quando" }, { t: "Categoria" }, { t: "Arquivo" }, { t: "Período" }, { t: "Lidas", n: 1 }, { t: "Novas", n: 1 }, { t: "Por" }]}
          linhas={relatorios.map((r) => ({ c: [new Date(r.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }), r.categoria || "—", r.arquivo || "—", r.periodo || "—", r.lidas, r.novas, r.por || "—"] }))} vazio="Nenhum ainda." />
      </Quadro>
    </div>
  );
}

// ---------------------------------------------------------------------
// 💬 Cotação com fornecedores + comparativo
// ---------------------------------------------------------------------
function Cotacoes({ ctx, cotacoes, setCotacoes, aberta, setAberta, linhas, salvarVarias }) {
  const cot = cotacoes.find((c) => c.id === aberta);
  if (cot) return <Comparativo ctx={ctx} cot={cot} voltar={() => setAberta(null)} linhas={linhas} salvarVarias={salvarVarias} setCotacoes={setCotacoes} />;
  return (
    <Quadro titulo="💬 Cotações com fornecedores">
      <p className="hint" style={{ margin: 0 }}>Para criar: em 📋 Pedidos, marque os itens pendentes e clique em “Criar cotação com fornecedores”. Itens iguais de cidades diferentes viram uma linha só, com a quantidade somada.</p>
      <Tabela cab={[{ t: "Cotação" }, { t: "Criada" }, { t: "Itens", n: 1 }, { t: "Situação" }, { t: "" }]}
        linhas={cotacoes.map((c) => ({ c: [<b>{c.nome || "Sem nome"}</b>, `${dataBR(String(c.criado_em).slice(0, 10))}${c.por ? ` · ${c.por}` : ""}`, (c.itens || []).length,
          c.fechada ? <span className="tag ok">fechada</span> : <span className="tag warn">aberta</span>, <button type="button" className="btn ghost sm" onClick={() => setAberta(c.id)}>Abrir</button>] }))} vazio="Nenhuma cotação ainda." />
    </Quadro>
  );
}

function Comparativo({ ctx, cot, voltar, linhas, salvarVarias, setCotacoes }) {
  const { notify, pode } = ctx;
  const [precos, setPrecos] = useState(null);
  const [novoF, setNovoF] = useState("");
  const [extras, setExtras] = useState([]);
  const [busy, setBusy] = useState("");
  const inp = useRef(null);
  const carregar = async () => {
    const { data, error } = await sb.from("compras_precos").select("*").eq("cotacao_id", cot.id);
    if (error) notify(errMsg(error));
    setPrecos(data || []);
  };
  useEffect(() => { carregar(); }, [cot.id]);
  const itens = cot.itens || [];
  const forn = useMemo(() => [...new Set([...(precos || []).map((p) => p.fornecedor).sort(), ...extras])], [precos, extras]);
  const preco = (f, i) => (precos || []).find((p) => p.fornecedor === f && p.item_n === i);
  const ordenados = (it) => (precos || []).filter((p) => p.item_n === it.n && n(p.preco) > 0).sort((a, b) => n(a.preco) - n(b.preco));
  const gravarPreco = async (f, i, patch) => {
    const atual = preco(f, i);
    const reg = { cotacao_id: cot.id, fornecedor: f, item_n: i, marca: atual?.marca ?? null, preco: atual?.preco ?? null, obs: atual?.obs ?? null, ...patch, em: new Date().toISOString() };
    const { data, error } = await sb.from("compras_precos").upsert(reg, { onConflict: "cotacao_id,fornecedor,item_n" }).select().single();
    if (error) return notify(errMsg(error));
    setPrecos((ps) => [...ps.filter((p) => !(p.fornecedor === f && p.item_n === i)), data]);
  };
  const lerPlanilha = async (file) => {
    if (!file) return;
    setBusy("ler");
    try {
      const r = await lerPlanilhaFornecedor(await file.arrayBuffer());
      const nome = (window.prompt("Nome do fornecedor desta planilha:", r.fornecedor || file.name.replace(/\.xlsx?$/i, "")) || "").trim().toUpperCase();
      if (nome) {
        const validos = r.precos.filter((p) => itens.some((it) => it.n === p.item_n));
        if (!validos.length) throw new Error("A planilha não tem preços nos itens desta cotação.");
        const { error } = await sb.from("compras_precos").upsert(validos.map((p) => ({ ...p, cotacao_id: cot.id, fornecedor: nome, em: new Date().toISOString() })), { onConflict: "cotacao_id,fornecedor,item_n" });
        if (error) throw error;
        notify(`${nome}: ${validos.filter((p) => p.preco).length} preço(s) lido(s).`);
        await carregar();
      }
    } catch (e) { notify(errMsg(e)); }
    setBusy("");
    if (inp.current) inp.current.value = "";
  };
  const linhasDoItem = (it) => linhas.filter((l) => (it.linhas || []).includes(l.id));
  const usar = (it, p) => salvarVarias(linhasDoItem(it).filter((l) => l.status !== "PEDIDO").map((l) => l.id), { custo: n(p.preco), fornecedor: p.fornecedor, ...(p.marca ? { marca: p.marca } : {}) });
  const usarMaisBaratos = async () => {
    let k = 0;
    for (const it of itens) { const b = ordenados(it)[0]; if (b) { await usar(it, b); k++; } }
    notify(`Custo e fornecedor preenchidos em ${k} item(ns) com o menor preço.`);
  };
  const fechar = async () => {
    const { error } = await sb.from("compras_cotacoes").update({ fechada: !cot.fechada }).eq("id", cot.id);
    if (error) return notify(errMsg(error));
    setCotacoes((cs) => cs.map((c) => (c.id === cot.id ? { ...c, fechada: !c.fechada } : c)));
  };
  const apagar = async () => {
    if (!window.confirm("Apagar esta cotação e os preços dos fornecedores? (as linhas dos pedidos ficam como estão)")) return;
    const { error } = await sb.from("compras_cotacoes").delete().eq("id", cot.id);
    if (error) return notify(errMsg(error));
    setCotacoes((cs) => cs.filter((c) => c.id !== cot.id));
    voltar();
  };
  const baixarFornecedor = async () => { try { baixar(await planilhaFornecedor(cot), nomeArq("Cotacao", cot.nome)); } catch (e) { notify(errMsg(e)); } };
  const vendaDo = (it) => { const vs = linhasDoItem(it).map((l) => n(l.venda)).filter((v) => v != null); return vs.length ? Math.min(...vs) : it.venda_min; };

  return (
    <div className="stack">
      <div className="card stack" style={{ gap: 8 }}>
        <div className="card-h" style={{ marginBottom: 0 }}>
          <h2>💬 {cot.nome || "Cotação"} <span className="hint">· {itens.length} itens · {dataBR(String(cot.criado_em).slice(0, 10))}</span></h2>
          <button type="button" className="btn ghost sm" onClick={voltar}>← Voltar</button>
        </div>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn sm" onClick={baixarFornecedor}>📥 Planilha para os fornecedores</button>
          {pode && <>
            <input ref={inp} type="file" accept=".xlsx" style={{ display: "none" }} onChange={(e) => lerPlanilha(e.target.files[0])} />
            <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => inp.current && inp.current.click()}>{busy === "ler" ? <span className="spin" /> : null}📤 Enviar planilha preenchida</button>
            <input className="input mini" style={{ width: 160 }} value={novoF} onChange={(e) => setNovoF(e.target.value)} placeholder="Fornecedor (preço por telefone)" aria-label="Novo fornecedor" />
            <button type="button" className="btn ghost sm" onClick={() => { const f = novoF.trim().toUpperCase(); if (f && !forn.includes(f)) setExtras((x) => [...x, f]); setNovoF(""); }}>➕ Coluna</button>
            <button type="button" className="btn ghost sm" disabled={!forn.length} onClick={usarMaisBaratos}>✅ Usar o mais barato em todos</button>
            <button type="button" className="btn ghost sm" onClick={fechar}>{cot.fechada ? "Reabrir" : "Fechar cotação"}</button>
            <button type="button" className="btn ghost sm" onClick={apagar}>Apagar</button>
          </>}
        </div>
        <p className="hint" style={{ margin: 0 }}>Cada fornecedor devolve a planilha com marca e preço; envie uma de cada vez. Também dá para digitar o preço direto na coluna do fornecedor. O menor preço fica verde; “usar” leva custo, fornecedor e marca para as linhas de 📋 Pedidos daquele item, e o markup aparece com a cor.</p>
      </div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        {precos === null ? <div className="empty">Carregando…</div> : (
          <table className="itab" style={{ fontSize: 12.5 }}>
            <thead><tr><th className="n">#</th><th>Descritivo</th><th>Und</th><th className="n">Qtd</th><th className="n">Venda</th>
              {forn.map((f) => <th key={f} className="n" style={{ minWidth: 110 }}>{f}</th>)}
              <th className="n">Melhor</th><th>Markup</th><th>Na tabela</th></tr></thead>
            <tbody>{itens.map((it) => {
              const ps = ordenados(it);
              const b = ps[0];
              const venda = vendaDo(it);
              const ls = linhasDoItem(it);
              const atual = ls.find((l) => l.fornecedor);
              return (
                <tr key={it.n}>
                  <td className="n">{it.n}</td>
                  <td style={{ minWidth: 220 }}><div className="clamp2">{it.codigo && <span className="hint">{it.codigo} · </span>}{it.descritivo}</div></td>
                  <td>{it.und || "—"}</td><td className="n">{num(it.qtd)}</td><td className="n">{brl(venda)}</td>
                  {forn.map((f) => {
                    const p = preco(f, it.n);
                    const eMelhor = b && p && p.id === b.id;
                    return (
                      <td key={f} className="n" style={{ background: eMelhor ? COR.verde : undefined }}>
                        {pode ? <Campo valor={p?.preco} numero largura={78} placeholder="preço" onSalvar={(v) => gravarPreco(f, it.n, { preco: v })} /> : brl(p?.preco)}
                        {p?.marca && <div className="hint" title={p.obs || ""}>{p.marca}</div>}
                        {pode && p && n(p.preco) > 0 && <button type="button" className="linkbtn" style={{ fontSize: 11 }} onClick={() => usar(it, p)}>usar</button>}
                      </td>);
                  })}
                  <td className="n">{b ? <><b>{brl(b.preco)}</b><div className="hint">{b.fornecedor}</div>{ps[1] && <div className="hint">2º {brl(ps[1].preco)} · {ps[1].fornecedor}</div>}</> : "—"}</td>
                  <td><Markup mk={b ? markup(venda, b.preco) : null} /></td>
                  <td className="hint">{atual ? `${atual.fornecedor} · ${brl(atual.custo)}` : "—"}{ls.some((l) => l.status === "PEDIDO") && <div>já pedido</div>}</td>
                </tr>);
            })}</tbody>
          </table>)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// 📊 Resumo (aba "Resumo Dinâmico" da planilha)
// ---------------------------------------------------------------------
function Resumo({ linhas }) {
  const [fCat, setFCat] = useState("");
  const [fMes, setFMes] = useState("");
  const [verTodosPend, setVerTodosPend] = useState(false);
  const meses = useMemo(() => [...new Set(linhas.map((l) => String(l.data || "").slice(0, 7)).filter(Boolean))].sort().reverse(), [linhas]);
  const base = useMemo(() => linhas.filter((l) => (!fCat || l.categoria === fCat) && (!fMes || String(l.data || "").startsWith(fMes))), [linhas, fCat, fMes]);
  const r = useMemo(() => resumo(base), [base]);
  const tr = r.reeq.NÃO.q + r.reeq.REVER.q;
  const reeqItens = base.filter((l) => l.status !== "CANCELADO" && reequilibrio(markup(l.venda, l.custo)) === "REVER");
  const baixarReeq = async () => baixar(await planilhaCompras(reeqItens), nomeArq("Itens_para_reequilibrio", hojeISO()));
  const p = (a, b) => pct(b ? a / b : null);
  return (
    <div className="stack">
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        <select className="input" style={{ width: "auto" }} value={fCat} onChange={(e) => setFCat(e.target.value)} aria-label="Categoria"><option value="">Todas as categorias</option>{CATEGORIAS_COMPRA.map((c) => <option key={c}>{c}</option>)}</select>
        <select className="input" style={{ width: "auto" }} value={fMes} onChange={(e) => setFMes(e.target.value)} aria-label="Mês"><option value="">Todos os meses</option>{meses.map((m) => <option key={m} value={m}>{mesBR(m)}</option>)}</select>
        <span className="hint">Atualiza sozinho: quando uma linha vira PEDIDO, sai dos pendentes.</span>
      </div>
      <Cartoes itens={[["Itens pendentes", num(r.pendentes.length)], ["Qtde a pedir", num(r.qtdePendente)], ["Linhas pedidas", `${num(r.status.pedidos)} (${p(r.status.pedidos, r.status.total)})`], ["Total venda", brl(r.tot.venda)], ["Total custo", brl(r.tot.custo)], ["Lucro (linhas com custo)", `${brl(r.tot.lucro)} · ${p(r.tot.lucro, r.tot.vendaComCusto)}`]]} />
      <Quadro titulo="📋 Itens pendentes para pedir" acao={r.pendentes.length > 30 && <button type="button" className="btn ghost sm" onClick={() => setVerTodosPend((v) => !v)}>{verTodosPend ? "Ver menos" : `Ver todos (${r.pendentes.length})`}</button>}>
        <Tabela cab={[{ t: "Descritivo" }, { t: "Und" }, { t: "Qtde", n: 1 }, { t: "Venda total", n: 1 }, { t: "Categoria" }, { t: "Cidades" }]}
          linhas={(verTodosPend ? r.pendentes : r.pendentes.slice(0, 30)).map((x) => ({ c: [x.descritivo, x.und || "—", num(x.qtde), brl(x.venda), x.categorias || "—", x.cidades] }))} vazio="Nada pendente. 🎉" />
      </Quadro>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 12 }}>
        <Quadro titulo="Status dos pedidos">
          <Tabela cab={[{ t: "Critério" }, { t: "Quantidade", n: 1 }, { t: "%", n: 1 }]} linhas={[
            { c: ["Linhas pedidas (status preenchido)", num(r.status.pedidos), p(r.status.pedidos, r.status.total)] },
            { c: ["Linhas pendentes", num(r.status.pendentes), p(r.status.pendentes, r.status.total)] },
            { c: [<b>Total</b>, <b>{num(r.status.total)}</b>, "100%"] }]} />
        </Quadro>
        <Quadro titulo="Análise de reequilíbrio" acao={reeqItens.length > 0 && <button type="button" className="btn ghost sm" onClick={baixarReeq}>📥 Itens REVER</button>}>
          <Tabela cab={[{ t: "Critério" }, { t: "Qtde", n: 1 }, { t: "%", n: 1 }, { t: "Venda total", n: 1 }]} linhas={[
            { c: ["NÃO (markup 30% ou mais)", num(r.reeq.NÃO.q), p(r.reeq.NÃO.q, tr), brl(r.reeq.NÃO.v)] },
            { c: ["REVER (markup abaixo de 30%)", num(r.reeq.REVER.q), p(r.reeq.REVER.q, tr), brl(r.reeq.REVER.v)] },
            { c: ["🟢 30% ou mais", num(r.faixas.verde.q), "", brl(r.faixas.verde.v)], estilo: { background: COR.verde } },
            { c: ["🟡 25% a 29,99%", num(r.faixas.amarelo.q), "", brl(r.faixas.amarelo.v)], estilo: { background: COR.amarelo } },
            { c: ["🔴 abaixo de 25% (pedir reequilíbrio)", num(r.faixas.vermelho.q), "", brl(r.faixas.vermelho.v)], estilo: { background: COR.vermelho } },
            { c: ["Sem custo", num(r.faixas.sem.q), "", brl(r.faixas.sem.v)] }]} />
        </Quadro>
        <Quadro titulo="Totais de valores">
          <Tabela cab={[{ t: "Tipo" }, { t: "Valor", n: 1 }, { t: "% da venda", n: 1 }]} linhas={[
            { c: ["Total custo", brl(r.tot.custo), p(r.tot.custo, r.tot.vendaComCusto)] },
            { c: ["Total venda (linhas com custo)", brl(r.tot.vendaComCusto), "100%"] },
            { c: ["Lucro total", brl(r.tot.lucro), p(r.tot.lucro, r.tot.vendaComCusto)] },
            { c: ["Total venda (todas as linhas)", brl(r.tot.venda), ""] }]} />
        </Quadro>
        <Quadro titulo="Top 10 cidades por venda">
          <Tabela cab={[{ t: "Cidade" }, { t: "Venda", n: 1 }, { t: "%", n: 1 }]} linhas={r.cidades.slice(0, 10).map((x) => ({ c: [x.cidade, brl(x.venda), p(x.venda, r.tot.venda)] }))} />
        </Quadro>
      </div>
      <Quadro titulo="Todas as cidades · valores e andamento dos pedidos">
        <Tabela cab={[{ t: "Cidade" }, { t: "Venda", n: 1 }, { t: "Custo", n: 1 }, { t: "Lucro", n: 1 }, { t: "Linhas", n: 1 }, { t: "Pedidas", n: 1 }, { t: "Faltam", n: 1 }, { t: "% já pedido", n: 1 }, { t: "% falta pedir", n: 1 }]}
          linhas={[...r.cidades].sort((a, b) => a.pctPedido - b.pctPedido || b.venda - a.venda).map((x) => ({ c: [x.cidade, brl(x.venda), x.custo ? brl(x.custo) : "—", x.custo ? brl(x.lucro) : "—", num(x.itens), num(x.pedidos), num(x.faltam), pct(x.pctPedido), pct(1 - x.pctPedido)] }))} />
      </Quadro>
      <Quadro titulo="Resumo por condição de pagamento">
        <Tabela cab={[{ t: "Condição" }, { t: "Soma qtde", n: 1 }, { t: "Total venda", n: 1 }, { t: "Total custo", n: 1 }]} linhas={r.condicoes.map((x) => ({ c: [x.cond, num(x.qtde), brl(x.venda), x.custo ? brl(x.custo) : "—"] }))} />
      </Quadro>
    </div>
  );
}

// ---------------------------------------------------------------------
// 💰 Compras feitas (gastos)
// ---------------------------------------------------------------------
function Gastos({ linhas }) {
  const g = useMemo(() => gastos(linhas), [linhas]);
  const [verVar, setVerVar] = useState(false);
  return (
    <div className="stack">
      <Cartoes itens={[["Total gasto (linhas PEDIDO)", brl(g.total)], ["Fornecedores usados", num(g.fornecedores.length)], ["Produtos com custo diferente entre compras", num(g.variacao.length)]]} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(340px,1fr))", gap: 12 }}>
        <Quadro titulo="Por mês (data em que virou PEDIDO)">
          <Tabela cab={[{ t: "Mês" }, { t: "Gasto (custo)", n: 1 }, { t: "Venda", n: 1 }, { t: "Lucro", n: 1 }, { t: "Linhas", n: 1 }]}
            linhas={g.meses.map((x) => ({ c: [mesBR(x.mes), brl(x.custo), brl(x.venda), brl(x.venda - x.custo), `${num(x.itens)}${x.semCusto ? ` (${x.semCusto} sem custo)` : ""}`] }))} vazio="Nenhuma linha marcada como PEDIDO ainda." />
        </Quadro>
        <Quadro titulo="Por fornecedor">
          <Tabela cab={[{ t: "Fornecedor" }, { t: "Gasto", n: 1 }, { t: "% do total", n: 1 }, { t: "Linhas", n: 1 }]}
            linhas={g.fornecedores.map((x) => ({ c: [x.fornecedor, brl(x.custo), pct(g.total ? x.custo / g.total : null), num(x.itens)] }))} vazio="Nenhuma compra ainda." />
        </Quadro>
      </div>
      <Quadro titulo="Custo do mesmo produto entre compras" acao={g.variacao.length > 15 && <button type="button" className="btn ghost sm" onClick={() => setVerVar((v) => !v)}>{verVar ? "Ver menos" : `Ver todos (${g.variacao.length})`}</button>}>
        <p className="hint" style={{ margin: 0 }}>Produtos que já tiveram custos diferentes: mostra se o fornecedor subiu o preço (e se vale pedir reequilíbrio).</p>
        <Tabela cab={[{ t: "Descritivo" }, { t: "Und" }, { t: "Primeiro", n: 1 }, { t: "Último", n: 1 }, { t: "Menor", n: 1 }, { t: "Maior", n: 1 }, { t: "Variação", n: 1 }]}
          linhas={(verVar ? g.variacao : g.variacao.slice(0, 15)).map((x) => ({ c: [x.descritivo, x.und || "—", `${brl(x.primeiro.custo)}${x.primeiro.fornecedor ? ` (${x.primeiro.fornecedor})` : ""}`, `${brl(x.ultimo.custo)}${x.ultimo.fornecedor ? ` (${x.ultimo.fornecedor})` : ""}`, brl(x.min), brl(x.max),
            <span style={{ color: x.var > 0 ? TINTA.vermelho : TINTA.verde, fontWeight: 700 }}>{x.var > 0 ? "▲" : "▼"} {pct(Math.abs(x.var))}</span>] }))}
          vazio="Ainda não há o mesmo produto com custos diferentes." />
      </Quadro>
    </div>
  );
}
