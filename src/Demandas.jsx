// =====================================================================
// LicitaPro · aba "Compras" (id interno: demandas) · v40, 02/12/2026 (pedido do dono)
// Substitui a planilha "Planilha de OFs para pedido":
//  • 📤 Relatório: o PDF "Relatório de Itens Pendentes de Saldo" do PDV (um por categoria) vira linhas
//    de compra (OF, pedido de venda, município, descritivo, UN, qtde, venda), ligadas ao produto pelo código.
//  • 📋 Pedidos: a tabela de pedidos da planilha antiga (custo digitado → markup colorido → reequilíbrio), mais itens
//    adicionados de um contrato (órgão → contrato → item).
//  • 💬 Cotação: planilha para os fornecedores, leitura das planilhas devolvidas e comparativo de preços.
//  • 🧾 Pedido de compra: fornecedor vencedor → itens → rascunho/aprovado → PDF/Excel (compras_pedidos).
//  • 📊 Resumo: os quadros da aba "Resumo Dinâmico".  • 💰 Compras feitas: gastos por mês e fornecedor.
// Tabelas: compras_relatorios, compras_linhas, compras_cotacoes, compras_precos (área de permissão "demandas").
// =====================================================================
import React, { useState, useEffect, useMemo, useRef } from "react";
import { sb, brl, num, parseNum, fmtIn, errMsg, conectorTem } from "./util.js";
import { carregarExcel, baixar } from "./cotacao.js";
import { leitorIncremental, porCampos } from "./dados.js";
import { paginasPdf, abasExcel, linhasCsv, textoArquivo } from "./estoque.js";
import { lerPedidosPlanilha, COLUNAS_PEDIDOS } from "./comprasPlanilha.js";
import { lerRelatorioPendentes, unidadesDoItem } from "./comprasRelatorio.js";
import {
  categoriasDaConta, condicoesDaConta, markup, faixa, COR, TINTA, ARGB, reequilibrio, observacaoReeq, municipioCurto,
  semAcento, pendente, totalVenda, totalCusto, agruparParaCotar, resumo, gastos, chaveItem, historicoCompras, comprasDoItem, ultimaCompraDe, fatorDaUnidade,
} from "./compras.js";

const n = (v) => (v == null || v === "" ? null : Number(v));
// Totais sempre com 2 casas (preço unitário pode ter até 4)
const brlT = (v) => (v == null || v === "" || isNaN(Number(v)) ? brl(v) : brl(Math.round(Number(v) * 100) / 100));
const pct = (v) => (v == null ? "—" : `${(v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
const dataBR = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "—");
const hojeISO = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const mesBR = (m) => { const [a, b] = String(m).split("-"); const N = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]; return b ? `${N[Number(b) - 1]}/${a}` : m; };
const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const fatorUnd = (l) => { const f = unidadesDoItem(l.unidades_item)[String(l.und || "").toUpperCase()]; return f && f !== 1 ? f : null; };

/** "Impressão digital" do relatório: SHA-256 dos pedidos (chave|qtde|venda) em ordem — o mesmo PDF dá sempre a mesma */
async function assinaturaRelatorio(linhas) {
  const txt = linhas.map((l) => `${l.chave}|${l.qtde}|${l.venda ?? ""}`).sort().join("\n");
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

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
  const LC = 6, L1 = LC + 1, itens = cot.itens || [], ult = L1 + itens.length - 1;
  const ws = wb.addWorksheet("Cotação", { views: [{ state: "frozen", ySplit: LC }] });
  ws.columns = [{ width: 7 }, { width: 70 }, { width: 10 }, { width: 10 }, { width: 20 }, { width: 17 }, { width: 18 }, { width: 30 }];
  // cabeçalho simples: título, data e instrução (os dados do fornecedor vêm no papel timbrado dele; o nome é perguntado ao enviar a planilha)
  ws.mergeCells("A1:H1");
  ws.getCell("A1").value = `COTAÇÃO DE PREÇOS${cot.nome ? ` · ${cot.nome}` : ""}`;
  ws.getCell("A1").font = { bold: true, size: 14, color: { argb: AZUL } };
  ws.getCell("A1").alignment = { vertical: "middle", horizontal: "left" };
  ws.getRow(1).height = 26;
  ws.mergeCells("A2:H2");
  ws.getCell("A2").value = `Data: ${dataBR(String(cot.criado_em || hojeISO()).slice(0, 10))}   ·   Ref.: ${String(cot.id || "").slice(0, 8)}`;
  ws.getCell("A2").font = { color: { argb: "FF595959" } };
  ws.mergeCells("A4:H4");
  ws.getCell("A4").value = "Preencha as células em amarelo (marca, valor unitário e observações). Não altere o item, a descrição nem a quantidade.";
  ws.getCell("A4").font = { italic: true, color: { argb: "FF595959" } };
  ws.getCell("A4").alignment = { vertical: "middle", wrapText: true };
  ws.getRow(4).height = 20;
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

/** Planilha igual à de pedidos da planilha antiga, com as cores do markup */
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

/** Última compra do item (referência): base do relatório de custos (sem data/fornecedor) ou a última aprovada no sistema.
 *  Compara com o preço atual: 🔴 mais de 10% acima · 🟡 até 10% acima · 🟢 abaixo. */
function UltimaCompra({ u, atual, anteriores }) {
  if (!u) return <span className="hint">—</span>;
  const lista = (anteriores || []).slice(0, 8).map((c) => `${dataBR(c.data)} · ${brl(c.preco)} · ${c.fornecedor || "—"}${c.pc ? ` · PC ${String(c.pc).padStart(4, "0")}` : ""}`).join("\n");
  const titulo = [u.conta && `Última compra: ${u.conta}`, u.base && "Base do relatório de custos do sistema (sem data e fornecedor)", lista && `Compras no sistema:\n${lista}`].filter(Boolean).join("\n");
  if (u.valor == null) return <span className="hint" style={{ color: TINTA.amarelo }} title={`${titulo}\nConfira: o valor convertido não bate com a unidade pedida.`}>conferir</span>;
  const dif = n(atual) > 0 ? n(atual) / u.valor - 1 : null;
  const cor = dif == null ? null : dif > 0.1 ? TINTA.vermelho : dif > 0.005 ? TINTA.amarelo : dif < -0.005 ? TINTA.verde : null;
  return (
    <div style={{ whiteSpace: "nowrap" }} title={titulo}>
      <span>{brl(u.valor)}</span>
      {cor && <b style={{ color: cor, fontSize: 11.5 }}> {dif > 0 ? "↑" : "↓"}{pct(Math.abs(dif))}</b>}
      <div className="hint" style={{ fontSize: 11, whiteSpace: "normal", maxWidth: 120, marginLeft: "auto" }}>{u.base ? "base (relatório)" : [u.fornecedor, u.data && dataBR(String(u.data).slice(0, 10))].filter(Boolean).join(" · ")}</div>
    </div>
  );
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
  const [sub, setSub] = useState("resumo");
  const [linhas, setLinhas] = useState(null);
  const [cotacoes, setCotacoes] = useState([]);
  const [relatorios, setRelatorios] = useState([]);
  const [prods, setProds] = useState(null);
  const [erro, setErro] = useState("");
  const [cotAberta, setCotAberta] = useState(null);
  const [pedidosC, setPedidosC] = useState([]);
  const [pcAberto, setPcAberto] = useState(null);

  const lerLinhas = useRef(null); // 1ª vez tudo; depois só as linhas que mudaram
  if (!lerLinhas.current) lerLinhas.current = leitorIncremental("compras_linhas", { ordenar: porCampos("-data", "descritivo", "id") });
  const carregar = async () => {
    try {
      const [ls, cs, rs, ps] = await Promise.all([
        lerLinhas.current(),
        sb.from("compras_cotacoes").select("*").order("criado_em", { ascending: false }).limit(60),
        sb.from("compras_relatorios").select("*").order("em", { ascending: false }).limit(30),
        todas(() => sb.from("compras_pedidos").select("*").order("criado_em", { ascending: false }).order("id")).then((data) => ({ data })),
      ]);
      if (cs.error) throw cs.error;
      setLinhas(ls); setCotacoes(cs.data || []); setRelatorios(rs.data || []); setPedidosC(ps.data || []);
    } catch (e) { setErro(errMsg(e)); setLinhas((x) => x || []); }
  };
  useEffect(() => { carregar(); }, []);
  // produtos de venda (planilha/PDV): liga pelo código e mostra o custo do cadastro como referência
  const carregarProds = () =>
    todas(() => sb.from("produtos").select("id,codigo,chaves,custo_atual,custo_ultima,custo_ultima_em,custo_ultima_fornecedor,unidade").in("origem", ["pdv", "planilha"]).order("id"))
      .then(setProds).catch(() => setProds([]));
  useEffect(() => { carregarProds(); }, []);
  const porCodigo = useMemo(() => {
    const m = new Map();
    (prods || []).forEach((p) => {
      if (p.codigo) { const k = String(p.codigo).trim(); const j = m.get(k); const tem = (x) => n(x.custo_ultima) > 0 || n(x.custo_atual) > 0; if (!j || (!tem(j) && tem(p))) m.set(k, p); }
      (p.chaves || []).forEach((k) => { const a = String(k).match(/^PDV:(.+)$/); if (a && !m.has(a[1])) m.set(a[1], p); });
    });
    return m;
  }, [prods]);
  const porId = useMemo(() => new Map((prods || []).map((p) => [p.id, p])), [prods]);
  const hist = useMemo(() => historicoCompras(pedidosC, linhas || []), [pedidosC, linhas]);
  const prodDe = (l) => (l.produto_id && porId.get(l.produto_id)) || porCodigo.get(String(l.codigo || "").trim()) || null;
  // última compra (referência) do item na UN pedida: cadastro do produto; sem produto, o histórico de pedidos aprovados
  const ultDe = (l) => {
    const u = ultimaCompraDe(prodDe(l), l, unidadesDoItem);
    if (u) return u;
    const h = comprasDoItem(hist, l)[0];
    return h ? { valor: h.preco, fornecedor: h.fornecedor, data: h.data, base: false, conta: "pedido de compra aprovado" } : null;
  };
  // pedido aprovado: grava a última compra (valor por unidade, data e fornecedor) no cadastro de cada produto
  const registrarUltimas = async (pc) => {
    const itens = [];
    for (const x of pc.itens || []) {
      if (!(n(x.preco) > 0)) continue;
      const l0 = (linhas || []).find((l) => (x.linhas || []).includes(l.id)) || {};
      const fator = fatorDaUnidade({ und: x.und, unidades_item: l0.unidades_item }, unidadesDoItem);
      if (fator == null) continue;
      const p = prodDe({ ...l0, codigo: l0.codigo || x.codigo });
      if (!p && !x.codigo) continue;
      itens.push({ produto_id: p ? p.id : null, codigo: x.codigo || l0.codigo || null, valor: Math.round((n(x.preco) / fator) * 1e6) / 1e6, fornecedor: pc.fornecedor });
    }
    if (!itens.length) return;
    const { error } = await sb.rpc("registrar_ultima_compra", { itens });
    if (error) notify(`Pedido aprovado, mas a última compra não foi gravada no cadastro: ${errMsg(error)}`);
    else carregarProds();
  };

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
  const SUBS = [["resumo", "📊 Resumo"], ["pedidos", "📋 Pedidos", nPend], ["cotacao", "💬 Cotação", cotacoes.filter((c) => !c.fechada).length], ["pc", "🧾 Pedido de compra", pedidosC.filter((p) => p.status === "rascunho").length], ["gastos", "💰 Compras feitas"], ["relatorio", "📤 Enviar relatório"]];
  return (
    <div className="stack">
      {cab}
      {erro && <div className="alerta-lance ruim">{erro}</div>}
      <div className="seg cats" role="tablist">
        {SUBS.map(([id, nome, c]) => <button key={id} type="button" role="tab" aria-selected={sub === id} className={sub === id ? "on" : ""} onClick={() => setSub(id)}>{nome}{c ? <span className="cnt">{c}</span> : null}</button>)}
      </div>
      {sub === "pedidos" && <Pedidos ctx={ctx} linhas={linhas} salvar={salvar} salvarVarias={salvarVarias} porId={porId} porCodigo={porCodigo} novaCotacao={novaCotacao} recarregar={carregar} setLinhas={setLinhas} pedidosC={pedidosC} hist={hist} ultDe={ultDe} abrirPc={(id) => { setPcAberto(id); setSub("pc"); }} />}
      {sub === "relatorio" && <EnviarRelatorio ctx={ctx} linhas={linhas} ultDe={ultDe} porCodigo={porCodigo} prodsOk={prods !== null} relatorios={relatorios} depois={carregar} />}
      {sub === "cotacao" && <Cotacoes ctx={ctx} hist={hist} ultDe={ultDe} cotacoes={cotacoes} setCotacoes={setCotacoes} aberta={cotAberta} setAberta={setCotAberta} linhas={linhas} salvarVarias={salvarVarias} />}
      {sub === "pc" && <PedidosCompra ctx={ctx} hist={hist} ultDe={ultDe} registrarUltimas={registrarUltimas} linhas={linhas} pedidos={pedidosC} setPedidos={setPedidosC} salvarVarias={salvarVarias} aberto={pcAberto} setAberto={setPcAberto} />}
      {sub === "resumo" && <Resumo linhas={linhas} />}
      {sub === "gastos" && <Gastos linhas={linhas} />}
      {!pode && <p className="hint">Seu perfil (ou este aparelho) só consulta as compras. As alterações são feitas no computador, por quem tem “Altera” em Compras.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------
// 📋 Pedidos
// ---------------------------------------------------------------------
function Pedidos({ ctx, linhas, salvar, salvarVarias, porId, porCodigo, novaCotacao, recarregar, setLinhas, pedidosC = [], hist = new Map(), ultDe = () => null, abrirPc }) {
  const pcPorId = useMemo(() => new Map(pedidosC.map((p) => [p.id, p])), [pedidosC]);
  const { notify, pode } = ctx;
  const [q, setQ] = useState("");
  const [fStatus, setFStatus] = useState("pend");
  const [fCat, setFCat] = useState("");
  const [fCid, setFCid] = useState("");
  const [fFaixa, setFFaixa] = useState("");
  const [sel, setSel] = useState(new Set());
  const [addContrato, setAddContrato] = useState(false);
  const [addManual, setAddManual] = useState(false);
  const pdv = conectorTem(ctx.conta, "pdv");
  const [lim, setLim] = useState(300);

  const cidades = useMemo(() => [...new Set(linhas.map((l) => municipioCurto(l.municipio)).filter(Boolean))].sort(), [linhas]);
  const categorias = useMemo(() => categoriasDaConta(linhas.map((l) => l.categoria)), [linhas]);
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
  const baixarLista = async () => { try { baixar(await planilhaCompras(vis), nomeArq("Compras", hojeISO())); } catch (e) { notify(errMsg(e)); } };

  return (
    <div className="stack">
      <div className="card stack" style={{ gap: 10 }}>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          <input className="input" style={{ flex: "1 1 240px", minWidth: 0 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar item, código, município, OF, pedido, fornecedor…" aria-label="Buscar" />
          <select className="input" style={{ width: "auto" }} value={fStatus} onChange={(e) => setFStatus(e.target.value)} aria-label="Status">
            <option value="pend">Pendentes</option><option value="pedido">Já pedidos</option><option value="saiu">Saíram do relatório</option><option value="cancelado">Cancelados</option><option value="">Todos</option>
          </select>
          <select className="input" style={{ width: "auto" }} value={fCat} onChange={(e) => setFCat(e.target.value)} aria-label="Categoria"><option value="">Todas as categorias</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select>
          <select className="input" style={{ width: "auto" }} value={fCid} onChange={(e) => setFCid(e.target.value)} aria-label="Município"><option value="">Todos os municípios</option>{cidades.map((c) => <option key={c}>{c}</option>)}</select>
          <select className="input" style={{ width: "auto" }} value={fFaixa} onChange={(e) => setFFaixa(e.target.value)} aria-label="Markup">
            <option value="">Todo markup</option><option value="verde">🟢 30% ou mais</option><option value="amarelo">🟡 25% a 29,99%</option><option value="vermelho">🔴 abaixo de 25%</option><option value="sem">Sem custo</option>
          </select>
        </div>
        <div className="row-inline" style={{ gap: 14, flexWrap: "wrap" }}>
          <span className="hint"><b>{vis.length}</b> linha(s) · venda <b>{brlT(totV)}</b>{totC > 0 && <> · custo <b>{brlT(totC)}</b></>}{nVerm > 0 && <> · <span style={{ color: TINTA.vermelho }}>🔴 {nVerm} para pedir reequilíbrio</span></>}</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn ghost sm" disabled={!vis.length} onClick={baixarLista}>📥 Excel desta lista</button>
          {pode && <button type="button" className="btn ghost sm" onClick={() => setAddContrato((v) => !v)}>{addContrato ? "Fechar" : "➕ Adicionar de contrato"}</button>}
          {pode && <button type="button" className="btn ghost sm" onClick={() => setAddManual((v) => !v)}>{addManual ? "Fechar" : "✏ Adicionar item"}</button>}
        </div>
        {addContrato && pode && <AdicionarContrato ctx={ctx} categorias={categorias} depois={recarregar} />}
        {addManual && pode && <AdicionarManual ctx={ctx} categorias={categorias} porCodigo={porCodigo} depois={recarregar} />}
        {pode && selL.length > 0 && (
          <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", background: "var(--line-2)", borderRadius: 10, padding: 8 }}>
            <b>{selL.length} marcada(s):</b>
            <button type="button" className="btn sm" onClick={() => acao("cotar")}>💬 Criar cotação com fornecedores</button>
            <button type="button" className="btn ghost sm" onClick={() => acao("pedidoxlsx")}>📥 Pedido por fornecedor</button>
            <button type="button" className="btn ghost sm" onClick={() => acao("pedido")}>✅ Marcar como PEDIDO</button>
            <button type="button" className="btn ghost sm" onClick={() => acao("pendente")}>Voltar a pendente</button>
            <button type="button" className="btn ghost sm" onClick={() => acao("cancelar")}>Cancelar</button>
            <button type="button" className="btn ghost sm" onClick={() => acao("apagar")}>Apagar</button>
          </div>
        )}
      </div>

      {!linhas.length ? (
        <div className="card empty">{pdv ? "Nenhuma linha ainda. Envie o “Relatório de Itens Pendentes de Saldo” do sistema em 📤 Enviar relatório (um PDF por categoria) ou adicione itens de um contrato." : "Nenhuma linha ainda. Use ✏ Adicionar item, ➕ Adicionar de contrato ou envie a planilha do seu sistema em 📤 Enviar relatório."}</div>
      ) : (
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          <datalist id="lp-fornecedores">{fornecedores.map((f) => <option key={f} value={f} />)}</datalist>
          <table className="itab compacta" style={{ fontSize: 12 }}>
            <thead><tr>
              {pode && <th><input type="checkbox" checked={todosMarcados} onChange={(e) => marcarTodos(e.target.checked)} aria-label="Marcar todas" /></th>}
              <th>OF</th><th>PED venda</th><th>Município</th><th>Descritivo</th><th>Und</th><th className="n">Qtde</th><th className="n">Venda</th><th className="n">Custo</th><th className="n" title="Referência: última compra do item na UN pedida, pelo último pedido de compra aprovado no sistema.">Últ. compra</th><th>Markup</th><th>Categoria</th><th>Reequilíbrio / obs.</th><th>Fornecedor</th><th>Status</th><th className="n">Total venda</th>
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
                    <td style={{ whiteSpace: "nowrap" }}>{pode ? <Campo valor={l.numero_of} largura={76} placeholder="OF" onSalvar={(v) => salvar(l.id, { numero_of: v })} /> : l.numero_of || "—"}</td>
                    <td>{l.pedido || "—"}</td>
                    <td style={{ minWidth: 95 }} title={l.municipio || ""}>{municipioCurto(l.municipio) || "—"}{l.processo && <div className="hint">{l.processo}</div>}</td>
                    <td style={{ minWidth: 200 }}>
                      <div className="clamp2">{l.codigo && <span className="hint">{l.codigo} · </span>}{l.descritivo}</div>
                      <div className="hint">{[l.marca, l.origem === "contrato" && "de contrato", l.origem === "manual" && "lançamento manual", !p && l.codigo && "código não achado no estoque", l.saiu_do_relatorio && !l.status && "saiu do último relatório"].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }} title={l.unidades_item ? `Unidades do item: ${l.unidades_item}` : ""}>{l.und || "—"}{l.und_aviso && <span title={l.und_aviso} style={{ color: TINTA.amarelo }}> ⚠</span>}{fator && <div className="hint">c/ {num(fator)}</div>}</td>
                    <td className="n">{num(l.qtde)}</td>
                    <td className="n">{brl(l.venda)}</td>
                    <td className="n">{pode ? <Campo valor={l.custo} numero largura={72} placeholder="custo" onSalvar={(v) => salvar(l.id, { custo: v })} /> : brl(l.custo)}</td>
                    <td className="n"><UltimaCompra u={ultDe(l)} atual={l.custo} anteriores={comprasDoItem(hist, l)} /></td>
                    <td><Markup mk={mk} /></td>
                    <td>{pode ? <select className="input mini" style={{ width: 112 }} value={l.categoria || ""} onChange={(e) => salvar(l.id, { categoria: e.target.value || null })} aria-label="Categoria"><option value="">—</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select> : l.categoria || "—"}</td>
                    <td style={{ minWidth: 105, color: f ? TINTA[f] : undefined, fontWeight: f === "vermelho" ? 700 : 400 }}>{reequilibrio(mk) || "—"}{obs && <div style={{ fontSize: 11.5 }}>{obs}</div>}</td>
                    <td>{pode ? <Campo valor={l.fornecedor} largura={110} lista="lp-fornecedores" placeholder="fornecedor" onSalvar={(v) => salvar(l.id, { fornecedor: v ? v.toUpperCase() : null })} /> : l.fornecedor || "—"}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{l.status === "PEDIDO" ? <span className="tag ok" title={l.pedido_em ? `em ${dataBR(l.pedido_em)}` : ""}>PEDIDO</span> : l.status === "CANCELADO" ? <span className="tag">cancelado</span> : <span className="tag warn">pendente</span>}
                      {l.compra_pedido_id && pcPorId.get(l.compra_pedido_id) && <div><button type="button" className="linklike hint" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textDecoration: "underline" }} onClick={() => abrirPc(l.compra_pedido_id)}>{numPC(pcPorId.get(l.compra_pedido_id))}{pcPorId.get(l.compra_pedido_id).status === "rascunho" ? " (rascunho)" : ""}</button></div>}</td>
                    <td className="n">{brlT(totalVenda(l))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {vis.length > lim && <div style={{ padding: 10 }}><button type="button" className="btn ghost sm" onClick={() => setLim((x) => x + 300)}>Mostrar mais ({vis.length - lim} restantes)</button></div>}
          {!vis.length && <div className="empty">Nada com esses filtros.</div>}
        </div>
      )}
      <p className="hint" style={{ margin: 0 }}>Markup = (venda − custo) ÷ custo. 🟢 30% ou mais · 🟡 25% a 29,99% · 🔴 abaixo de 25% = solicitar reequilíbrio de preço. Custo, fornecedor, OF, categoria e condição gravam ao sair do campo. “Últ. compra” é só referência (não preenche o custo): é a do último pedido de compra aprovado no sistema, com data e fornecedor. A seta compara o custo digitado: 🔴 mais de 10% acima · 🟡 até 10% acima · 🟢 abaixo.</p>
    </div>
  );
}

// ---------------------------------------------------------------------
// ➕ Item de contrato: órgão → contrato → item
// ---------------------------------------------------------------------
function AdicionarManual({ ctx, categorias, porCodigo, depois }) {
  const { notify } = ctx;
  const vazio = { numero_of: "", pedido: "", municipio: "", codigo: "", descritivo: "", und: "", qtde: "", venda: "", custo: "", marca: "", fornecedor: "" };
  const [f, setF] = useState(vazio);
  const [cat, setCat] = useState(() => categorias[0] || "");
  const [busy, setBusy] = useState(false);
  const prod = f.codigo.trim() ? porCodigo.get(f.codigo.trim()) : null;
  const t = (k) => f[k].trim() || null;
  const v = (k) => (f[k].trim() === "" ? null : parseNum(f[k]));
  const adicionar = async () => {
    if (f.descritivo.trim().length < 3) return notify("Informe a descrição do item.");
    if (!(n(v("qtde")) > 0)) return notify("Informe a quantidade.");
    for (const k of ["venda", "custo"]) if (v(k) != null && !(n(v(k)) >= 0)) return notify(k === "venda" ? "Valor de venda inválido." : "Custo inválido.");
    setBusy(true);
    const { error } = await sb.from("compras_linhas").insert({
      origem: "manual", data: hojeISO(), numero_of: t("numero_of"), pedido: t("pedido"), municipio: t("municipio"), codigo: t("codigo"), produto_id: prod ? prod.id : null,
      descritivo: f.descritivo.trim().toUpperCase(), und: f.und.trim().toUpperCase() || null, qtde: v("qtde"), venda: v("venda"), custo: v("custo"),
      marca: f.marca.trim().toUpperCase() || null, fornecedor: f.fornecedor.trim().toUpperCase() || null, categoria: cat || null,
    });
    setBusy(false);
    if (error) return notify(errMsg(error));
    notify("Item adicionado aos pedidos.");
    setF({ ...vazio, numero_of: f.numero_of, pedido: f.pedido, municipio: f.municipio, fornecedor: f.fornecedor });
    depois();
  };
  const campo = (r, k, w, extra = {}) => <label className="stack" style={{ gap: 2, flex: `1 1 ${w}px`, minWidth: 0 }}><span className="hint">{r}</span><input className="input mini" style={{ width: "100%" }} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} /></label>;
  return (
    <div className="card stack" style={{ gap: 8, background: "var(--line-2)" }}>
      <b>✏ Adicionar item</b>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        {campo("Nº da OF", "numero_of", 100)}
        {campo("PED venda", "pedido", 90)}
        {campo("Cliente / município", "municipio", 220)}
        <label className="stack" style={{ gap: 2 }}><span className="hint">Categoria</span><select className="input mini" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categoria"><option value="">—</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select></label>
      </div>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        {campo("Código (se tiver)", "codigo", 100)}
        {campo("Descrição do item *", "descritivo", 320)}
        {campo("Unidade", "und", 70)}
        {campo("Quantidade *", "qtde", 90, { inputMode: "decimal" })}
      </div>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        {campo("Venda unit. (R$)", "venda", 110, { inputMode: "decimal" })}
        {campo("Custo unit. (R$)", "custo", 110, { inputMode: "decimal" })}
        {campo("Marca", "marca", 140)}
        {campo("Fornecedor", "fornecedor", 180, { list: "lp-fornecedores" })}
      </div>
      {f.codigo.trim() && <span className="hint">{prod ? "✓ código achado no estoque" : "Código não achado no estoque (o item entra assim mesmo)."}</span>}
      <div><button type="button" className="btn sm" disabled={busy} onClick={adicionar}>{busy ? <span className="spin" /> : null}Adicionar aos pedidos</button> <span className="hint">OF, pedido, cliente e fornecedor ficam para o próximo item.</span></div>
    </div>
  );
}

function AdicionarContrato({ ctx, categorias, depois }) {
  const { notify } = ctx;
  const [gan, setGan] = useState(null);
  const [orgao, setOrgao] = useState("");
  const [procId, setProcId] = useState("");
  const [of, setOf] = useState("");
  const [ped, setPed] = useState("");
  const [cat, setCat] = useState(() => categorias[0] || "Geral");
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
function EnviarRelatorio({ ctx, linhas = [], ultDe = () => null, porCodigo, prodsOk, relatorios, depois }) {
  const { notify, pode } = ctx;
  const [cat, setCat] = useState("");
  const [lido, setLido] = useState(null);
  const [arq, setArq] = useState("");
  const [busy, setBusy] = useState("");
  const inp = useRef(null);
  const pdv = conectorTem(ctx.conta, "pdv");

  const ler = async (f) => {
    if (!f) return;
    setBusy("ler"); setLido(null); setArq(f.name);
    try {
      const buf = await f.arrayBuffer();
      let r;
      if (/\.pdf$/i.test(f.name) && !pdv) throw new Error("Envie uma planilha Excel (.xlsx) ou CSV. Se preferir, digite os itens em Pedidos → ✏ Adicionar item.");
      else if (/\.pdf$/i.test(f.name)) r = lerRelatorioPendentes(await paginasPdf(new Uint8Array(buf)));
      else if (/\.(xlsx|xlsm)$/i.test(f.name)) {
        let falha = null;
        for (const a of await abasExcel(buf, carregarExcel)) { try { const x = lerPedidosPlanilha(a.rows, f.name); if (!r || x.linhas.length > r.linhas.length) r = x; } catch (e) { falha = falha || e; } }
        if (!r) throw falha || new Error("Planilha vazia.");
      } else if (/\.(csv|txt)$/i.test(f.name)) r = lerPedidosPlanilha(linhasCsv(textoArquivo(buf)), f.name);
      else throw new Error(pdv ? "Envie PDF, Excel (.xlsx) ou CSV." : "Envie Excel (.xlsx) ou CSV.");
      r.linhas = r.linhas.map((l) => { const p = porCodigo.get(String(l.codigo).trim()); return { ...l, produto_id: p ? p.id : null }; });
      // relatório já enviado? (mesmo conteúdo, em qualquer dia) → avisa e não deixa gravar
      r.assinatura = await assinaturaRelatorio(r.linhas);
      const { data: rep } = await sb.rpc("relatorio_compras_repetido", { p_assinatura: r.assinatura, p_periodo: r.periodo || "", linhas: r.linhas.map((l) => ({ chave: l.chave, qtde: l.qtde, venda: l.venda })) });
      r.repetido = rep || null;
      setLido(r);
    } catch (e) { notify(errMsg(e)); }
    setBusy("");
    if (inp.current) inp.current.value = "";
  };
  const cats = useMemo(() => [...new Set([...categoriasDaConta([...linhas.map((l) => l.categoria), ...relatorios.map((r) => r.categoria)]), ...(cat ? [cat] : [])])], [linhas, relatorios, cat]);
  const escolherCat = (v) => {
    if (v !== "+nova") return setCat(v);
    const x = String(prompt("Nome da nova categoria:") || "").trim().slice(0, 60);
    if (x) setCat(x);
  };
  const modelo = async () => {
    try {
      const ExcelJS = await carregarExcel();
      const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Pedidos");
      ws.addRow(COLUNAS_PEDIDOS).font = { bold: true };
      ws.columns.forEach((c, i) => { c.width = i === 5 ? 50 : i === 3 ? 34 : 14; });
      baixar(new Blob([await wb.xlsx.writeBuffer()]), "Modelo de pedidos para Compras.xlsx");
    } catch (e) { notify(errMsg(e)); }
  };
  const gravar = async () => {
    if (!cat) return notify("Escolha a categoria do relatório.");
    if (lido.repetido) return notify("Este relatório já foi enviado. Nada foi gravado.");
    setBusy("gravar");
    const linhas = lido.linhas.map((l) => ({
      chave: l.chave, chave_sem_of: l.chave_sem_of, data: l.data, of: l.of, pedido: l.pedido || l.orcamento, municipio: l.cliente, processo: l.processo, empenho: l.empenho,
      codigo: l.codigo, produto_id: l.produto_id, descritivo: l.descritivo, und: l.un, unidades_item: l.unidades_item,
      und_aviso: l.und_aviso, qtde: l.qtde, venda: l.venda, marca: l.marca, categoria: cat,
    }));
    const { data, error } = await sb.rpc("importar_compras", { rel: { por: quem(ctx.email), arquivo: arq, categoria: cat, periodo: lido.periodo, assinatura: lido.assinatura }, linhas });
    setBusy("");
    if (error) { if (/já foi enviado/.test(errMsg(error))) setLido((x) => (x ? { ...x, repetido: x.repetido || { motivo: "igual" } } : x)); return notify(errMsg(error)); }
    notify(`Relatório gravado: ${data.novas} nova(s), ${data.atualizadas} já existiam${data.sairam ? `, ${data.sairam} saíram do relatório` : ""}.`);
    setLido(null); setCat("");
    depois();
  };

  const semCod = lido ? lido.linhas.filter((l) => !l.produto_id).length : 0;
  const semOf = lido ? lido.linhas.filter((l) => !l.of).length : 0;
  const avisoUn = lido ? lido.linhas.filter((l) => l.und_aviso).length : 0;
  return (
    <div className="stack">
      <Quadro titulo="📤 Enviar os pedidos a comprar">
        <p className="hint" style={{ margin: 0 }}><b>Planilha de qualquer sistema (Excel ou CSV):</b> uma linha por pedido, com as colunas Descrição e Quantidade e, se tiver, nº da OF, pedido, cliente, código, unidade, valor de venda, marca, processo e empenho. Baixe o modelo para ver. {pdv ? <><b>PDF “Itens Pendentes de Saldo” do PDV:</b> como explicado abaixo.</> : "Enviar a mesma planilha de novo não duplica: só atualiza quantidade e valores; o que você digitou (custo, fornecedor, status) fica. Se preferir não enviar nada, digite os itens em Pedidos → ✏ Adicionar item."}</p>
        {pdv && <p className="hint" style={{ margin: 0 }}>No sistema, gere o relatório “Itens Pendentes de Saldo” de <b>uma categoria por vez</b> (Produtos para Saúde, Medicamentos, Saneantes…), salve em PDF e envie aqui. O app lê cada pedido (OF/NAF/OC/AF, pedido de venda, cliente, UN, qtde do pedido de compra e valor de venda) e liga ao produto pelo código. O relatório traz o preço de venda; o custo você digita ou traz da cotação. A coluna “Últ. compra” é a referência do sistema, convertida para a UN pedida pelas “Unidades do Item” (ex.: CX1 - 100 → × 100). Enviar o mesmo relatório de novo não duplica: só atualiza qtde e valores; o que você digitou (custo, fornecedor, status) fica. Os pendentes da categoria que não vierem no relatório novo ficam marcados “saiu do relatório”. Os dados bancários da observação não são guardados.</p>}
        {pode ? <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          <select className="input" style={{ width: "auto" }} value={cat} onChange={(e) => escolherCat(e.target.value)} aria-label="Categoria do relatório">
            <option value="">1. Categoria do relatório…</option>{cats.map((c) => <option key={c}>{c}</option>)}<option value="+nova">➕ Nova categoria…</option>
          </select>
          <input ref={inp} type="file" accept={pdv ? ".pdf,.xlsx,.xlsm,.csv,.txt" : ".xlsx,.xlsm,.csv,.txt"} style={{ display: "none" }} onChange={(e) => ler(e.target.files[0])} />
          <button type="button" className="btn sm" disabled={!!busy || !prodsOk} onClick={() => inp.current && inp.current.click()}>{busy === "ler" ? <span className="spin" /> : null}2. Escolher o arquivo ({pdv ? "PDF, Excel ou CSV" : "Excel ou CSV"})</button>
          <button type="button" className="btn ghost sm" onClick={modelo}>⬇ Planilha modelo</button>
        </div> : <p className="hint">Seu perfil só consulta.</p>}
        {lido && lido.repetido && <div className="alerta-lance ruim" role="alert"><b>⛔ Este relatório já foi enviado</b>{lido.repetido.em ? ` em ${new Date(lido.repetido.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" })}` : ""}{lido.repetido.por ? ` por ${lido.repetido.por}` : ""}{lido.repetido.categoria ? ` (${lido.repetido.categoria}${lido.repetido.arquivo ? `, arquivo “${lido.repetido.arquivo}”` : ""})` : ""}. Os pedidos dele já estão no sistema e ele não será gravado de novo. Gere um relatório atualizado no sistema para enviar.</div>}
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
              <thead><tr><th>OF</th><th>Pedido</th><th>Município</th><th>Código · descritivo</th><th>UN</th><th className="n">Qtde</th><th className="n">Venda</th><th className="n">Últ. compra (ref.)</th><th>Processo</th></tr></thead>
              <tbody>{lido.linhas.map((l, i) => (
                <tr key={i}>
                  <td>{l.of || <span style={{ color: TINTA.amarelo }}>—</span>}</td><td>{l.pedido}</td><td>{municipioCurto(l.cliente)}</td>
                  <td style={{ minWidth: 240 }}>{l.codigo} · {l.descritivo}{!l.produto_id && <span style={{ color: TINTA.amarelo }}> (sem código no estoque)</span>}{l.obs_produto && <div className="hint">{l.obs_produto}</div>}</td>
                  <td>{l.un}{l.und_aviso && <span title={l.und_aviso} style={{ color: TINTA.amarelo }}> ⚠</span>}</td><td className="n">{num(l.qtde)}</td><td className="n">{brl(l.venda)}</td><td className="n"><UltimaCompra u={ultDe({ ...l, und: l.un })} /></td><td>{l.processo || "—"}</td>
                </tr>))}</tbody>
            </table>
          </div>
          {lido.naoEntendidas.length > 0 && <details><summary className="hint">Linhas não entendidas</summary>{lido.naoEntendidas.map((x, i) => <div key={i} className="hint">pág. {x.pagina}: {x.texto} ({x.motivo})</div>)}</details>}
          <div className="row-inline" style={{ gap: 8 }}>
            <button type="button" className="btn sm" disabled={!!busy || !cat || !!lido.repetido} onClick={gravar}>{busy === "gravar" ? <span className="spin" /> : null}Gravar nos pedidos{cat ? ` como “${cat}”` : ""}</button>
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
function Cotacoes({ ctx, hist, ultDe, cotacoes, setCotacoes, aberta, setAberta, linhas, salvarVarias }) {
  const cot = cotacoes.find((c) => c.id === aberta);
  if (cot) return <Comparativo ctx={ctx} hist={hist} ultDe={ultDe} cot={cot} voltar={() => setAberta(null)} linhas={linhas} salvarVarias={salvarVarias} setCotacoes={setCotacoes} />;
  return (
    <Quadro titulo="💬 Cotações com fornecedores">
      <p className="hint" style={{ margin: 0 }}>Para criar: em 📋 Pedidos, marque os itens pendentes e clique em “Criar cotação com fornecedores”. Itens iguais de cidades diferentes viram uma linha só, com a quantidade somada.</p>
      <Tabela cab={[{ t: "Cotação" }, { t: "Criada" }, { t: "Itens", n: 1 }, { t: "Situação" }, { t: "" }]}
        linhas={cotacoes.map((c) => ({ c: [<b>{c.nome || "Sem nome"}</b>, `${dataBR(String(c.criado_em).slice(0, 10))}${c.por ? ` · ${c.por}` : ""}`, (c.itens || []).length,
          c.fechada ? <span className="tag ok">fechada</span> : <span className="tag warn">aberta</span>, <button type="button" className="btn ghost sm" onClick={() => setAberta(c.id)}>Abrir</button>] }))} vazio="Nenhuma cotação ainda." />
    </Quadro>
  );
}

function Comparativo({ ctx, hist = new Map(), ultDe = () => null, cot, voltar, linhas, salvarVarias, setCotacoes }) {
  const { notify, pode } = ctx;
  const [precos, setPrecos] = useState(null);
  const [novoF, setNovoF] = useState("");
  const [extras, setExtras] = useState(cot.fornecedores_extras || []);
  useEffect(() => { setExtras(cot.fornecedores_extras || []); }, [cot.id]);
  // apaga a coluna do fornecedor nesta cotação (com os preços dele, se houver)
  const apagarColuna = async (f) => {
    const nPrecos = (precos || []).filter((p) => p.fornecedor === f && (n(p.preco) > 0 || p.marca)).length;
    if (!window.confirm(nPrecos ? `Apagar a coluna ${f}? Os ${nPrecos} preço(s) dele nesta cotação também serão apagados.` : `Apagar a coluna ${f}?`)) return;
    const del = await sb.from("compras_precos").delete().eq("cotacao_id", cot.id).eq("fornecedor", f);
    if (del.error) return notify(errMsg(del.error));
    const novos = extras.filter((x) => x !== f);
    if (novos.length !== extras.length) {
      const { error } = await sb.from("compras_cotacoes").update({ fornecedores_extras: novos }).eq("id", cot.id);
      if (error) return notify(errMsg(error));
      setExtras(novos);
      if (setCotacoes) setCotacoes((cs) => cs.map((c) => (c.id === cot.id ? { ...c, fornecedores_extras: novos } : c)));
    }
    setPrecos((ps) => (ps || []).filter((p) => p.fornecedor !== f));
    notify(`Coluna ${f} apagada.`);
  };
  // coluna de fornecedor (preço por telefone) fica gravada na cotação, mesmo sem preço
  const addColuna = async () => {
    const f = novoF.trim().toUpperCase();
    setNovoF("");
    if (!f || forn.includes(f)) return;
    const novos = [...extras, f];
    const { error } = await sb.from("compras_cotacoes").update({ fornecedores_extras: novos }).eq("id", cot.id);
    if (error) return notify(errMsg(error));
    setExtras(novos);
    if (setCotacoes) setCotacoes((cs) => cs.map((c) => (c.id === cot.id ? { ...c, fornecedores_extras: novos } : c)));
  };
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
            <button type="button" className="btn ghost sm" onClick={addColuna}>➕ Coluna</button>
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
            <thead><tr><th className="n">#</th><th>Descritivo</th><th>Und</th><th className="n">Qtd</th><th className="n">Venda</th><th>Última compra</th>
              {forn.map((f) => <th key={f} className="n" style={{ minWidth: 110 }}>{f}{pode && <button type="button" className="iconbtn" style={{ marginLeft: 4, width: 22, height: 22, fontSize: 12, display: "inline-flex", verticalAlign: "middle" }} title={`Apagar a coluna ${f}`} aria-label={`Apagar a coluna ${f}`} onClick={() => apagarColuna(f)}>✕</button>}</th>)}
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
                  <td>{it.und || "—"}</td><td className="n">{num(it.qtd)}</td><td className="n">{brl(venda)}</td><td><UltimaCompra u={ultDe({ ...(linhasDoItem(it)[0] || {}), codigo: it.codigo || linhasDoItem(it)[0]?.codigo, descritivo: it.descritivo, und: it.und })} atual={b?.preco} anteriores={comprasDoItem(hist, it)} /></td>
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
        <select className="input" style={{ width: "auto" }} value={fCat} onChange={(e) => setFCat(e.target.value)} aria-label="Categoria"><option value="">Todas as categorias</option>{categoriasDaConta(linhas.map((l) => l.categoria)).map((c) => <option key={c}>{c}</option>)}</select>
        <select className="input" style={{ width: "auto" }} value={fMes} onChange={(e) => setFMes(e.target.value)} aria-label="Mês"><option value="">Todos os meses</option>{meses.map((m) => <option key={m} value={m}>{mesBR(m)}</option>)}</select>
        <span className="hint">Atualiza sozinho: quando uma linha vira PEDIDO, sai dos pendentes.</span>
      </div>
      <Cartoes itens={[["Itens pendentes", num(r.pendentes.length)], ["Qtde a pedir", num(r.qtdePendente)], ["Linhas pedidas", `${num(r.status.pedidos)} (${p(r.status.pedidos, r.status.total)})`], ["Total venda", brlT(r.tot.venda)], ["Total custo", brlT(r.tot.custo)], ["Lucro (linhas com custo)", `${brlT(r.tot.lucro)} · ${p(r.tot.lucro, r.tot.vendaComCusto)}`]]} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 12 }}>
        <Quadro titulo="Status dos pedidos">
          <Tabela cab={[{ t: "Critério" }, { t: "Quantidade", n: 1 }, { t: "%", n: 1 }]} linhas={[
            { c: ["Linhas pedidas (status preenchido)", num(r.status.pedidos), p(r.status.pedidos, r.status.total)] },
            { c: ["Linhas pendentes", num(r.status.pendentes), p(r.status.pendentes, r.status.total)] },
            { c: [<b>Total</b>, <b>{num(r.status.total)}</b>, "100%"] }]} />
        </Quadro>
        <Quadro titulo="Análise de reequilíbrio" acao={reeqItens.length > 0 && <button type="button" className="btn ghost sm" onClick={baixarReeq}>📥 Itens REVER</button>}>
          <Tabela cab={[{ t: "Critério" }, { t: "Qtde", n: 1 }, { t: "%", n: 1 }, { t: "Venda total", n: 1 }]} linhas={[
            { c: ["NÃO (markup 30% ou mais)", num(r.reeq.NÃO.q), p(r.reeq.NÃO.q, tr), brlT(r.reeq.NÃO.v)] },
            { c: ["REVER (markup abaixo de 30%)", num(r.reeq.REVER.q), p(r.reeq.REVER.q, tr), brlT(r.reeq.REVER.v)] },
            { c: ["🟢 30% ou mais", num(r.faixas.verde.q), "", brlT(r.faixas.verde.v)], estilo: { background: COR.verde } },
            { c: ["🟡 25% a 29,99%", num(r.faixas.amarelo.q), "", brlT(r.faixas.amarelo.v)], estilo: { background: COR.amarelo } },
            { c: ["🔴 abaixo de 25% (pedir reequilíbrio)", num(r.faixas.vermelho.q), "", brlT(r.faixas.vermelho.v)], estilo: { background: COR.vermelho } },
            { c: ["Sem custo", num(r.faixas.sem.q), "", brlT(r.faixas.sem.v)] }]} />
        </Quadro>
        <Quadro titulo="Totais de valores">
          <Tabela cab={[{ t: "Tipo" }, { t: "Valor", n: 1 }, { t: "% da venda", n: 1 }]} linhas={[
            { c: ["Total custo", brlT(r.tot.custo), p(r.tot.custo, r.tot.vendaComCusto)] },
            { c: ["Total venda (linhas com custo)", brlT(r.tot.vendaComCusto), "100%"] },
            { c: ["Lucro total", brlT(r.tot.lucro), p(r.tot.lucro, r.tot.vendaComCusto)] },
            { c: ["Total venda (todas as linhas)", brlT(r.tot.venda), ""] }]} />
        </Quadro>
        <Quadro titulo="Top 10 cidades por venda">
          <Tabela cab={[{ t: "Cidade" }, { t: "Venda", n: 1 }, { t: "%", n: 1 }]} linhas={r.cidades.slice(0, 10).map((x) => ({ c: [x.cidade, brlT(x.venda), p(x.venda, r.tot.venda)] }))} />
        </Quadro>
      </div>
      <Quadro titulo="Todas as cidades · valores e andamento dos pedidos">
        <Tabela cab={[{ t: "Cidade" }, { t: "Venda", n: 1 }, { t: "Custo", n: 1 }, { t: "Lucro", n: 1 }, { t: "Linhas", n: 1 }, { t: "Pedidas", n: 1 }, { t: "Faltam", n: 1 }, { t: "% já pedido", n: 1 }, { t: "% falta pedir", n: 1 }]}
          linhas={[...r.cidades].sort((a, b) => a.pctPedido - b.pctPedido || b.venda - a.venda).map((x) => ({ c: [x.cidade, brlT(x.venda), x.custo ? brlT(x.custo) : "—", x.custo ? brlT(x.lucro) : "—", num(x.itens), num(x.pedidos), num(x.faltam), pct(x.pctPedido), pct(1 - x.pctPedido)] }))} />
      </Quadro>
      <Quadro titulo="Resumo por condição de pagamento">
        <Tabela cab={[{ t: "Condição" }, { t: "Soma qtde", n: 1 }, { t: "Total venda", n: 1 }, { t: "Total custo", n: 1 }]} linhas={r.condicoes.map((x) => ({ c: [x.cond, num(x.qtde), brlT(x.venda), x.custo ? brlT(x.custo) : "—"] }))} />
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
      <Cartoes itens={[["Total gasto (linhas PEDIDO)", brlT(g.total)], ["Fornecedores usados", num(g.fornecedores.length)], ["Produtos com custo diferente entre compras", num(g.variacao.length)]]} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(340px,1fr))", gap: 12 }}>
        <Quadro titulo="Por mês (data em que virou PEDIDO)">
          <Tabela cab={[{ t: "Mês" }, { t: "Gasto (custo)", n: 1 }, { t: "Venda", n: 1 }, { t: "Lucro", n: 1 }, { t: "Linhas", n: 1 }]}
            linhas={g.meses.map((x) => ({ c: [mesBR(x.mes), brlT(x.custo), brlT(x.venda), brlT(x.venda - x.custo), `${num(x.itens)}${x.semCusto ? ` (${x.semCusto} sem custo)` : ""}`] }))} vazio="Nenhuma linha marcada como PEDIDO ainda." />
        </Quadro>
        <Quadro titulo="Por fornecedor">
          <Tabela cab={[{ t: "Fornecedor" }, { t: "Gasto", n: 1 }, { t: "% do total", n: 1 }, { t: "Linhas", n: 1 }]}
            linhas={g.fornecedores.map((x) => ({ c: [x.fornecedor, brlT(x.custo), pct(g.total ? x.custo / g.total : null), num(x.itens)] }))} vazio="Nenhuma compra ainda." />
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

// ---------------------------------------------------------------------
// 🧾 Pedido de compra (pedido do dono, 02/12/2026): escolhe o fornecedor vencedor, marca os itens,
// salva (rascunho) ou salva e aprova; o aprovado sai para imprimir/PDF ou Excel e enviar ao fornecedor.
// Tabela compras_pedidos (número PC 0001 por conta); as linhas guardam compra_pedido_id.
// ---------------------------------------------------------------------
const numPC = (p) => `PC ${String(p?.numero || 0).padStart(4, "0")}`;
const STATUS_PC = { rascunho: ["warn", "rascunho"], aprovado: ["ok", "aprovado"], cancelado: ["", "cancelado"] };

/** Dados da empresa para o cabeçalho: só razão, CNPJ, endereço, cidade e e-mail (nada de CPF, RG ou banco) */
async function dadosEmpresa() {
  try {
    const { data } = await sb.from("empresa_proposta").select("dados").limit(1);
    const d = data?.[0]?.dados || {};
    if (d.razao || d.cnpj) return { razao: d.razao || "", cnpj: d.cnpj || "", endereco: d.endereco || "", cidade: d.cidade || "", email: d.email || "" };
  } catch { /* sem permissão: tenta a tabela de empresas */ }
  try {
    const { data } = await sb.from("empresas").select("nome,cnpj").eq("ativa", true).limit(1);
    if (data?.[0]) return { razao: data[0].nome || "", cnpj: data[0].cnpj || "", endereco: "", cidade: "", email: "" };
  } catch { /* nada */ }
  return { razao: "", cnpj: "", endereco: "", cidade: "", email: "" };
}

async function planilhaPedidoCompra(p, emp) {
  const ExcelJS = await carregarExcel();
  const wb = new ExcelJS.Workbook();
  wb.creator = "LicitaPro"; wb.created = new Date(); wb.calcProperties = { fullCalcOnLoad: true };
  const ws = wb.addWorksheet(numPC(p));
  ws.columns = [{ width: 6 }, { width: 62 }, { width: 8 }, { width: 10 }, { width: 18 }, { width: 15 }, { width: 16 }];
  const linhasTopo = [
    [emp.razao, { bold: true, size: 13 }],
    [[emp.cnpj && `CNPJ ${emp.cnpj}`, emp.endereco, emp.cidade, emp.email].filter(Boolean).join(" · "), {}],
    [`PEDIDO DE COMPRA ${numPC(p)} · ${dataBR(String(p.criado_em).slice(0, 10))}${p.status === "aprovado" ? "" : ` · ${p.status.toUpperCase()}`}`, { bold: true, size: 14 }],
    [`Fornecedor: ${p.fornecedor}${p.contato ? ` · Contato: ${p.contato}` : ""}`, { bold: true }],
  ];
  linhasTopo.forEach(([t, font], i) => { ws.getCell(`A${i + 1}`).value = t; ws.getCell(`A${i + 1}`).font = font; });
  const L = 6;
  cabecalho(ws, L, ["Item", "Descrição", "Unid.", "Qtd", "Marca", "Valor unit.", "Total"]);
  const its = p.itens || [];
  its.forEach((x, i) => {
    const r = ws.getRow(L + 1 + i);
    r.values = [i + 1, x.descritivo, x.und || "", n(x.qtd), x.marca || "", n(x.preco), { formula: `IF(F${L + 1 + i}="","",D${L + 1 + i}*F${L + 1 + i})` }];
    r.getCell(2).alignment = { wrapText: true, vertical: "top" };
    [6, 7].forEach((k) => (r.getCell(k).numFmt = MOEDA));
    for (let k = 1; k <= 7; k++) r.getCell(k).border = borda;
  });
  const ut = L + its.length;
  const rt = ws.getRow(ut + 1);
  rt.getCell(6).value = "TOTAL"; rt.getCell(6).font = { bold: true };
  rt.getCell(7).value = { formula: `SUM(G${L + 1}:G${ut})` }; rt.getCell(7).numFmt = MOEDA; rt.getCell(7).font = { bold: true };
  [["Condição de pagamento", p.condicao], ["Prazo de entrega", p.prazo_entrega], ["Local de entrega", p.local_entrega], ["Observações", p.obs],
    ["Aprovado por", p.aprovado_em ? `${p.aprovado_por || ""} em ${dataBR(String(p.aprovado_em).slice(0, 10))}` : "—"]]
    .filter(([, v]) => v).forEach(([t, v], i) => { const c = ws.getCell(`A${ut + 3 + i}`); c.value = `${t}: ${v}`; });
  return blobDe(wb);
}

function PedidosCompra({ ctx, hist, ultDe, registrarUltimas, linhas, pedidos, setPedidos, salvarVarias, aberto, setAberto }) {
  const { notify, pode } = ctx;
  const [novo, setNovo] = useState(false);
  const [fStatus, setFStatus] = useState("");
  const ver = pedidos.find((p) => p.id === aberto);
  if (ver) return <VerPedidoCompra ctx={ctx} registrarUltimas={registrarUltimas} p={ver} linhas={linhas} setPedidos={setPedidos} salvarVarias={salvarVarias} voltar={() => setAberto(null)} />;
  if (novo && pode) return <NovoPedidoCompra ctx={ctx} hist={hist} ultDe={ultDe} registrarUltimas={registrarUltimas} linhas={linhas} setPedidos={setPedidos} salvarVarias={salvarVarias} voltar={() => setNovo(false)} abrir={(id) => { setNovo(false); setAberto(id); }} />;
  const vis = pedidos.filter((p) => !fStatus || p.status === fStatus);
  return (
    <div className="stack">
      <div className="card row-inline" style={{ gap: 10, flexWrap: "wrap" }}>
        {pode && <button type="button" className="btn" onClick={() => setNovo(true)}>➕ Novo pedido de compra</button>}
        <select className="input" style={{ width: "auto" }} value={fStatus} onChange={(e) => setFStatus(e.target.value)} aria-label="Status do pedido">
          <option value="">Todos</option><option value="rascunho">Rascunhos</option><option value="aprovado">Aprovados</option><option value="cancelado">Cancelados</option>
        </select>
        <span className="hint">Escolha o fornecedor vencedor da cotação, marque os itens dele e salve. O pedido aprovado sai em PDF ou Excel para enviar.</span>
      </div>
      <div className="card" style={{ padding: 0 }}>
        <Tabela cab={[{ t: "Nº" }, { t: "Data" }, { t: "Fornecedor" }, { t: "Itens", n: 1 }, { t: "Total", n: 1 }, { t: "Status" }, { t: "" }]}
          vazio="Nenhum pedido de compra ainda."
          linhas={vis.map((p) => ({ c: [<b>{numPC(p)}</b>, dataBR(String(p.criado_em).slice(0, 10)), p.fornecedor, num((p.itens || []).length), brlT(p.total),
            <span className={`tag ${STATUS_PC[p.status]?.[0] || ""}`}>{STATUS_PC[p.status]?.[1] || p.status}</span>,
            <button type="button" className="btn ghost sm" onClick={() => setAberto(p.id)}>Abrir</button>] }))} />
      </div>
    </div>
  );
}

function NovoPedidoCompra({ ctx, hist = new Map(), ultDe = () => null, registrarUltimas = async () => {}, linhas, setPedidos, salvarVarias, voltar, abrir }) {
  const { notify } = ctx;
  // candidatas: pendentes, ainda fora de pedido de compra, com fornecedor escolhido (o vencedor da cotação)
  const cand = useMemo(() => linhas.filter((l) => pendente(l) && !l.compra_pedido_id && (l.fornecedor || "").trim()), [linhas]);
  const forns = useMemo(() => {
    const m = new Map();
    cand.forEach((l) => { const k = l.fornecedor.trim().toUpperCase(); const x = m.get(k) || { nome: k, n: 0, total: 0 }; x.n++; x.total += totalCusto(l) || 0; m.set(k, x); });
    return [...m.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [cand]);
  const [forn, setForn] = useState("");
  const [itens, setItens] = useState([]);
  const [dados, setDados] = useState({ contato: "", condicao: "", prazo_entrega: "", local_entrega: "", obs: "" });
  const [salvando, setSalvando] = useState(false);

  // sem preço na linha: usa o da última compra deste mesmo fornecedor
  const ultimoDoForn = (x, f) => {
    const ant = comprasDoItem(hist, x);
    const l0 = linhas.find((l) => x.linhas.includes(l.id)) || {};
    const ult = ultDe({ ...l0, und: x.und, codigo: x.codigo || l0.codigo });
    const h = ant.find((c) => c.fornecedor === f);
    // sem preço: usa o da última compra no sistema com ESTE fornecedor (a base do relatório não entra)
    const doForn = ult && !ult.base && ult.fornecedor === f && ult.valor != null ? ult.valor : h ? h.preco : null;
    return { anteriores: ant, ult, ...(x.preco == null && doForn != null ? { preco: doForn, doHist: true } : {}), ...(!x.marca && h?.marca ? { marca: h.marca } : {}) };
  };
  const escolher = (f) => {
    setForn(f);
    const m = new Map();
    cand.filter((l) => l.fornecedor.trim().toUpperCase() === f).forEach((l) => {
      const k = `${chaveItem(l)}|${n(l.custo)}`;
      const x = m.get(k) || { k, codigo: l.codigo || "", descritivo: l.descritivo, und: l.und || "", qtd: 0, marca: l.marca || "", preco: n(l.custo), linhas: [], cidades: new Set(), ofs: new Set(), conds: new Set() };
      x.qtd += n(l.qtde) || 0; x.linhas.push(l.id);
      if (l.municipio) x.cidades.add(municipioCurto(l.municipio));
      if (l.numero_of) x.ofs.add(l.numero_of);
      if (l.observacao) x.conds.add(l.observacao);
      m.set(k, x);
    });
    const its = [...m.values()].sort((a, b) => a.descritivo.localeCompare(b.descritivo, "pt-BR"))
      .map((x) => ({ ...x, ...ultimoDoForn(x, f) }))
      .map((x) => ({ ...x, on: true, qtdT: fmtIn(x.qtd), precoT: x.preco != null ? fmtIn(x.preco) : "", cidades: [...x.cidades].join(", "), ofs: [...x.ofs].join(", "), conds: [...x.conds] }));
    setItens(its);
    const conds = [...new Set(its.flatMap((x) => x.conds))];
    setDados((d) => ({ ...d, condicao: conds.length === 1 ? conds[0] : d.condicao }));
  };
  const mudar = (k, patch) => setItens((its) => its.map((x) => (x.k === k ? { ...x, ...patch } : x)));
  const marcados = itens.filter((x) => x.on);
  const total = marcados.reduce((a, x) => a + (parseNum(x.qtdT) || 0) * (parseNum(x.precoT) || 0), 0);
  const semPreco = marcados.filter((x) => !(parseNum(x.precoT) > 0)).length;

  const salvar = async (aprovar) => {
    if (!marcados.length) return notify("Marque pelo menos um item.");
    if (marcados.some((x) => !(parseNum(x.qtdT) > 0))) return notify("Há item marcado sem quantidade.");
    if (semPreco && !window.confirm(`${semPreco} item(ns) sem valor unitário. Salvar mesmo assim?`)) return;
    if (aprovar && !window.confirm(`Aprovar o pedido de ${marcados.length} item(ns) para ${forn}, total ${brlT(total)}? As linhas ficam marcadas como PEDIDO.`)) return;
    setSalvando(true);
    const agora = new Date().toISOString();
    const snap = marcados.map((x) => ({ codigo: x.codigo, descritivo: x.descritivo, und: x.und, qtd: parseNum(x.qtdT), marca: x.marca || null, preco: parseNum(x.precoT), total: Math.round((parseNum(x.qtdT) || 0) * (parseNum(x.precoT) || 0) * 100) / 100, cidades: x.cidades, ofs: x.ofs, linhas: x.linhas }));
    const reg = { fornecedor: forn, contato: dados.contato.trim() || null, condicao: dados.condicao.trim() || null, prazo_entrega: dados.prazo_entrega.trim() || null, local_entrega: dados.local_entrega.trim() || null, obs: dados.obs.trim() || null,
      itens: snap, total: Math.round(total * 100) / 100, por: quem(ctx.email), status: aprovar ? "aprovado" : "rascunho", aprovado_em: aprovar ? agora : null, aprovado_por: aprovar ? quem(ctx.email) : null };
    const { data, error } = await sb.from("compras_pedidos").insert(reg).select().single();
    if (error) { setSalvando(false); return notify(errMsg(error)); }
    for (const x of snap) {
      const patch = { compra_pedido_id: data.id };
      if (aprovar) Object.assign(patch, { status: "PEDIDO", pedido_em: hojeISO(), ...(x.preco > 0 ? { custo: x.preco } : {}), ...(x.marca ? { marca: x.marca } : {}) });
      if (!(await salvarVarias(x.linhas, patch))) { setSalvando(false); return; }
    }
    setPedidos((ps) => [data, ...ps]);
    if (aprovar) await registrarUltimas(data);
    notify(`${numPC(data)} ${aprovar ? "aprovado" : "salvo como rascunho"}.`);
    abrir(data.id);
  };

  return (
    <div className="stack">
      <div className="card stack" style={{ gap: 10 }}>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn ghost sm" onClick={voltar}>← Voltar</button>
          <h2 style={{ margin: 0 }}>Novo pedido de compra</h2>
        </div>
        {!forns.length ? (
          <div className="empty">Nenhum item pendente com fornecedor escolhido. Em 💬 Cotação, use “usar” (ou “Usar o mais barato em todos”) para definir o fornecedor vencedor, ou digite o fornecedor em 📋 Pedidos.</div>
        ) : (
          <label className="stack" style={{ gap: 4 }}><span className="hint">Fornecedor (vencedor da cotação)</span>
            <select className="input" value={forn} onChange={(e) => escolher(e.target.value)} aria-label="Fornecedor">
              <option value="">Escolha…</option>
              {forns.map((f) => <option key={f.nome} value={f.nome}>{f.nome} · {f.n} linha(s){f.total > 0 ? ` · ${brlT(f.total)}` : ""}</option>)}
            </select>
          </label>
        )}
      </div>
      {forn && (
        <>
          <div className="card" style={{ padding: 0, overflowX: "auto" }}>
            <table className="itab" style={{ fontSize: 12.5 }}>
              <thead><tr>
                <th><input type="checkbox" checked={itens.length > 0 && itens.every((x) => x.on)} onChange={(e) => setItens((its) => its.map((x) => ({ ...x, on: e.target.checked })))} aria-label="Marcar todos" /></th>
                <th>Descrição</th><th>Und</th><th className="n">Qtd</th><th>Marca</th><th className="n">Valor unit.</th><th className="n">Total</th><th>Última compra</th><th>Para (município · OF)</th>
              </tr></thead>
              <tbody>
                {itens.map((x) => (
                  <tr key={x.k} style={x.on ? undefined : { opacity: 0.5 }}>
                    <td><input type="checkbox" checked={x.on} onChange={(e) => mudar(x.k, { on: e.target.checked })} aria-label={`Incluir ${x.descritivo}`} /></td>
                    <td style={{ minWidth: 240 }}><div className="clamp2">{x.codigo && <span className="hint">{x.codigo} · </span>}{x.descritivo}</div></td>
                    <td>{x.und || "—"}</td>
                    <td className="n"><input className="input mini" style={{ width: 70 }} inputMode="decimal" value={x.qtdT} onChange={(e) => mudar(x.k, { qtdT: e.target.value })} aria-label="Quantidade" /></td>
                    <td><input className="input mini" style={{ width: 110 }} value={x.marca} onChange={(e) => mudar(x.k, { marca: e.target.value })} aria-label="Marca" /></td>
                    <td className="n"><input className="input mini" style={{ width: 85 }} inputMode="decimal" value={x.precoT} placeholder="valor" onChange={(e) => mudar(x.k, { precoT: e.target.value })} aria-label="Valor unitário" />{x.doHist && <div className="hint">da última compra</div>}</td>
                    <td className="n">{brl((parseNum(x.qtdT) || 0) * (parseNum(x.precoT) || 0))}</td>
                    <td><UltimaCompra u={x.ult} atual={parseNum(x.precoT)} anteriores={x.anteriores} /></td>
                    <td className="hint" style={{ minWidth: 140 }}>{[x.cidades, x.ofs].filter(Boolean).join(" · ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card stack" style={{ gap: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 10 }}>
              {[["contato", "Contato no fornecedor"], ["condicao", "Condição de pagamento"], ["prazo_entrega", "Prazo de entrega"], ["local_entrega", "Local de entrega"]].map(([k, t]) => (
                <label key={k} className="stack" style={{ gap: 4 }}><span className="hint">{t}</span>
                  <input className="input" value={dados[k]} list={k === "condicao" ? "lp-condicoes" : undefined} onChange={(e) => setDados((d) => ({ ...d, [k]: e.target.value }))} /></label>
              ))}
            </div>
            <datalist id="lp-condicoes">{condicoesDaConta(ctx.modelos).map((c) => <option key={c} value={c} />)}</datalist>
            <label className="stack" style={{ gap: 4 }}><span className="hint">Observações</span>
              <textarea className="input" rows={2} value={dados.obs} onChange={(e) => setDados((d) => ({ ...d, obs: e.target.value }))} /></label>
            <div className="row-inline" style={{ gap: 10, flexWrap: "wrap" }}>
              <span><b>{marcados.length}</b> item(ns) · total <b>{brlT(total)}</b>{semPreco > 0 && <span style={{ color: TINTA.amarelo }}> · {semPreco} sem valor</span>}</span>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn ghost" disabled={salvando} onClick={() => salvar(false)}>💾 Salvar rascunho</button>
              <button type="button" className="btn" disabled={salvando} onClick={() => salvar(true)}>✅ Salvar e aprovar</button>
            </div>
            <p className="hint" style={{ margin: 0 }}>Ao aprovar, as linhas do pedido ficam como PEDIDO (com a data de hoje), o custo delas passa a ser o valor unitário do pedido e a “última compra” de cada produto passa a ser este preço, com a data e o fornecedor.</p>
          </div>
        </>
      )}
    </div>
  );
}

function VerPedidoCompra({ ctx, registrarUltimas = async () => {}, p, linhas, setPedidos, salvarVarias, voltar }) {
  const { notify, pode } = ctx;
  const [emp, setEmp] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { dadosEmpresa().then(setEmp); }, []);
  const doPedido = linhas.filter((l) => l.compra_pedido_id === p.id).map((l) => l.id);

  const gravar = async (patch) => {
    const { data, error } = await sb.from("compras_pedidos").update(patch).eq("id", p.id).select().single();
    if (error) { notify(errMsg(error)); return null; }
    setPedidos((ps) => ps.map((x) => (x.id === p.id ? data : x)));
    return data;
  };
  const aprovar = async () => {
    if (!window.confirm(`Aprovar ${numPC(p)} (${p.fornecedor}, ${brlT(p.total)})? As linhas ficam marcadas como PEDIDO.`)) return;
    setOcupado(true);
    const ok = await gravar({ status: "aprovado", aprovado_em: new Date().toISOString(), aprovado_por: quem(ctx.email) });
    if (ok) {
      await registrarUltimas(ok);
      for (const x of p.itens || []) {
        const ids = (x.linhas || []).filter((id) => doPedido.includes(id));
        await salvarVarias(ids, { status: "PEDIDO", pedido_em: hojeISO(), ...(n(x.preco) > 0 ? { custo: n(x.preco) } : {}), ...(x.marca ? { marca: x.marca } : {}) });
      }
      notify(`${numPC(p)} aprovado.`);
    }
    setOcupado(false);
  };
  const cancelar = async () => {
    if (!window.confirm(`Cancelar ${numPC(p)}? As linhas voltam a pendente para entrar em outro pedido.`)) return;
    setOcupado(true);
    if (await gravar({ status: "cancelado" })) {
      const pedidas = linhas.filter((l) => l.compra_pedido_id === p.id && l.status === "PEDIDO").map((l) => l.id);
      await salvarVarias(doPedido, { compra_pedido_id: null });
      if (pedidas.length) await salvarVarias(pedidas, { status: "", pedido_em: null });
      notify(`${numPC(p)} cancelado.`);
    }
    setOcupado(false);
  };
  const excel = async () => { try { baixar(await planilhaPedidoCompra(p, emp || (await dadosEmpresa())), nomeArq("Pedido_de_compra", `${numPC(p)}_${p.fornecedor}`)); } catch (e) { notify(errMsg(e)); } };

  const AZUL_D = "#1F4E78";
  const e = emp || {};
  const td = { border: "1px solid #bbb", padding: "4px 6px", verticalAlign: "top" };
  return (
    <div className="stack">
      <style>{`@media print { body * { visibility: hidden !important; } .via-pedido, .via-pedido * { visibility: visible !important; } .via-pedido { position: absolute; left: 0; top: 0; width: 100%; max-width: none !important; box-shadow: none !important; border: 0 !important; } .nao-imprimir { display: none !important; } @page { size: A4; margin: 12mm; } }`}</style>
      <div className="row-inline nao-imprimir" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn ghost" onClick={voltar}>← Voltar</button>
        <button type="button" className="btn" onClick={() => window.print()}>🖨 Imprimir / salvar em PDF</button>
        <button type="button" className="btn ghost" onClick={excel}>📥 Excel</button>
        {pode && p.status === "rascunho" && <button type="button" className="btn" disabled={ocupado} onClick={aprovar}>✅ Aprovar</button>}
        {pode && p.status !== "cancelado" && <button type="button" className="btn ghost" disabled={ocupado} onClick={cancelar}>Cancelar pedido</button>}
        <span className="hint">No celular: Compartilhar → Imprimir → Salvar como PDF.</span>
      </div>
      {p.status === "rascunho" && <div className="alerta-lance nao-imprimir">Rascunho: aprove antes de enviar ao fornecedor.</div>}
      <div className="via-pedido" style={{ background: "#fff", color: "#111", padding: 20, borderRadius: 12, border: "1px solid var(--line)", fontFamily: "Calibri, Arial, sans-serif", fontSize: 13, maxWidth: 860 }}>
        <div style={{ borderBottom: `3px solid ${AZUL_D}`, paddingBottom: 8, marginBottom: 12 }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: AZUL_D }}>{e.razao || " "}</div>
          <div style={{ fontSize: 12 }}>{[e.cnpj && `CNPJ ${e.cnpj}`, e.endereco, e.cidade, e.email].filter(Boolean).join(" · ")}</div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>PEDIDO DE COMPRA {numPC(p)}</div>
          <div>Data: <b>{dataBR(String(p.criado_em).slice(0, 10))}</b>{p.status !== "aprovado" && <b style={{ color: "#B91C1C" }}> · {p.status.toUpperCase()}</b>}</div>
        </div>
        <div style={{ marginBottom: 10 }}>Fornecedor: <b>{p.fornecedor}</b>{p.contato && <> · Contato: {p.contato}</>}</div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
          <thead><tr style={{ background: AZUL_D, color: "#fff" }}>{["Item", "Descrição", "Unid.", "Qtd", "Marca", "Valor unit.", "Total"].map((t) => <th key={t} style={{ ...td, textAlign: "left" }}>{t}</th>)}</tr></thead>
          <tbody>
            {(p.itens || []).map((x, i) => (
              <tr key={i}><td style={td}>{i + 1}</td><td style={td}>{x.descritivo}</td><td style={td}>{x.und || ""}</td><td style={{ ...td, textAlign: "right" }}>{num(x.qtd)}</td><td style={td}>{x.marca || ""}</td>
                <td style={{ ...td, textAlign: "right" }}>{n(x.preco) != null ? brl(x.preco) : "—"}</td><td style={{ ...td, textAlign: "right" }}>{brlT(x.total)}</td></tr>
            ))}
            <tr><td style={{ ...td, textAlign: "right", fontWeight: 700 }} colSpan={6}>TOTAL</td><td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{brlT(p.total)}</td></tr>
          </tbody>
        </table>
        <div style={{ marginTop: 12, lineHeight: 1.6 }}>
          {p.condicao && <div>Condição de pagamento: <b>{p.condicao}</b></div>}
          {p.prazo_entrega && <div>Prazo de entrega: <b>{p.prazo_entrega}</b></div>}
          {p.local_entrega && <div>Local de entrega: <b>{p.local_entrega}</b></div>}
          {p.obs && <div>Observações: {p.obs}</div>}
        </div>
        <div style={{ marginTop: 36, display: "flex", justifyContent: "flex-end" }}>
          <div style={{ textAlign: "center", minWidth: 260 }}>
            <div style={{ borderTop: "1px solid #333", paddingTop: 4 }}>{p.aprovado_por ? `Aprovado por ${p.aprovado_por}` : "Aprovação"}</div>
            {p.aprovado_em && <div style={{ fontSize: 12 }}>em {dataBR(String(p.aprovado_em).slice(0, 10))}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
