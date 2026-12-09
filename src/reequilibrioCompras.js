// =====================================================================
// LicitaPro · Reequilíbrio × Compras (09/12/2026, "Falta" item 4 do CLAUDE.md)
// Para cada item ganho, acha nas Compras:
//  • o preço conseguido nas cotações (compras_cotacoes + compras_precos): o menor preço
//    da cotação mais recente que teve preço para o item;
//  • a última compra: pedido de compra aprovado / linha marcada PEDIDO com custo
//    (historicoCompras) e, sem isso, produtos.custo_ultima do produto do estoque.
// Ligação item ganho → Compras: compras_linhas.item_ganho_id, ou o produto do estoque
// ligado ao produto de licitação (produtos.estoque_id) pelo id ou pelo código do PDV.
// Funções puras (sem banco).
// =====================================================================
import { historicoCompras, comprasDoItem, ultimaCompraDe } from "./compras.js";
import { unidadesDoItem } from "./comprasRelatorio.js";

const n = (v) => (v == null || v === "" ? null : Number(v));
const semAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();

// Sinônimos de unidade (o edital escreve "UNIDADE", o PDV "UN")
const SIN = [
  ["UN", /^(UN|UND|UNID|UNIDADE|UNIDADES|UNI|U|PC|PCA|PECA|PECAS)$/],
  ["CX", /^(CX|CAIXA|CAIXAS|CXA)$/],
  ["FR", /^(FR|FRS|FRASCO|FRASCOS|FRC)$/],
  ["AMP", /^(AMP|AMPOLA|AMPOLAS|AP)$/],
  ["CP", /^(CP|COMP|CPR|COMPRIMIDO|COMPRIMIDOS)$/],
  ["CAP", /^(CAP|CAPS|CAPSULA|CAPSULAS)$/],
  ["PCT", /^(PCT|PC\.|PACOTE|PACOTES)$/],
  ["GL", /^(GL|GALAO|GALOES)$/],
  ["L", /^(L|LT|LITRO|LITROS)$/],
  ["KG", /^(KG|QUILO|QUILOS)$/],
  ["TB", /^(TB|BISNAGA|BG|BIS|TUBO|TUBOS)$/],
  ["PAR", /^(PAR|PARES|PR)$/],
  ["RL", /^(RL|ROLO|ROLOS)$/],
  ["ENV", /^(ENV|ENVELOPE|ENVELOPES|SACHE|SACHES|SACHET)$/],
];
export function normUnd(u) {
  const s = semAcento(u).replace(/[^A-Z]/g, "");
  if (!s) return "";
  for (const [k, re] of SIN) if (re.test(s)) return k;
  return s;
}
/** true = mesma unidade; null = uma das duas não informada */
export function mesmaUnidade(a, b) {
  const x = normUnd(a), y = normUnd(b);
  if (!x || !y) return null;
  return x === y;
}

/**
 * Monta o leitor de referências de Compras.
 * @param linhas compras_linhas · cotacoes compras_cotacoes · precos compras_precos · pedidos compras_pedidos
 * @param estoque Map id → produto do estoque (pdv/planilha) com codigo, custo_atual, custo_ultima…
 * @returns (g, prodLic) → { estoque, linhas, cotacao, ultima }
 */
export function montarRefsCompras({ linhas = [], cotacoes = [], precos = [], pedidos = [], estoque = new Map() }) {
  const porGanho = new Map(), porProd = new Map(), porCod = new Map();
  const add = (m, k, l) => { if (k) m.set(k, [...(m.get(k) || []), l]); };
  for (const l of linhas) {
    add(porGanho, l.item_ganho_id, l);
    add(porProd, l.produto_id, l);
    if (l.codigo) add(porCod, String(l.codigo).trim(), l);
  }
  // cotação: linha → [{ cot, it }]
  const cotDaLinha = new Map();
  for (const c of cotacoes) for (const it of c.itens || []) for (const id of it.linhas || []) add(cotDaLinha, id, { c, it });
  const precosDe = new Map();
  for (const p of precos) if (n(p.preco) > 0) add(precosDe, `${p.cotacao_id}|${p.item_n}`, p);
  const hist = historicoCompras(pedidos, linhas);

  return (g, prodLic) => {
    const est = prodLic && prodLic.estoque_id ? estoque.get(prodLic.estoque_id) || null : null;
    const ids = new Set(), rel = [];
    const junta = (arr) => (arr || []).forEach((l) => { if (!ids.has(l.id)) { ids.add(l.id); rel.push(l); } });
    junta(porGanho.get(g.id));
    if (est) { junta(porProd.get(est.id)); if (est.codigo) junta(porCod.get(String(est.codigo).trim())); }

    // 1) cotação mais recente com preço; dentro dela, o menor
    const vistos = new Set(), opcoes = [];
    for (const l of rel) for (const { c, it } of cotDaLinha.get(l.id) || []) {
      const k = `${c.id}|${it.n}`;
      if (vistos.has(k)) continue; vistos.add(k);
      const ps = precosDe.get(k) || [];
      if (!ps.length) continue;
      const menor = ps.reduce((a, b) => (n(b.preco) < n(a.preco) ? b : a));
      opcoes.push({ preco: n(menor.preco), fornecedor: menor.fornecedor, marca: menor.marca || "", und: it.und || l.und || "", data: String(menor.em || c.criado_em || "").slice(0, 10),
        cotacao: c.nome || `Cotação de ${String(c.criado_em || "").slice(0, 10).split("-").reverse().join("/")}`, fornecedores: ps.length, criado: String(c.criado_em || "") });
    }
    opcoes.sort((a, b) => b.criado.localeCompare(a.criado) || a.preco - b.preco);
    const cotacao = opcoes[0] || null;

    // 2) última compra: histórico (pedidos aprovados / linhas PEDIDO) → senão custo_ultima do produto do estoque
    let ultima = null;
    for (const l of rel) {
      const c = comprasDoItem(hist, l)[0];
      if (c && (!ultima || c.data > ultima.data)) ultima = { preco: c.preco, fornecedor: c.fornecedor, data: c.data, und: l.und || "", pc: c.pc, de: c.pc ? `pedido de compra nº ${c.pc}` : "linha marcada PEDIDO" };
    }
    if (!ultima && est && n(est.custo_ultima) > 0) {
      const ref = rel.find((l) => l.unidades_item) || rel[0] || null;
      const u = ref ? ultimaCompraDe(est, ref, unidadesDoItem) : null;
      ultima = u && u.valor != null
        ? { preco: u.valor, fornecedor: u.fornecedor, data: u.data ? String(u.data).slice(0, 10) : "", und: ref.und || "", de: "cadastro do produto", conta: u.conta }
        : { preco: n(est.custo_ultima), fornecedor: est.custo_ultima_fornecedor || "", data: est.custo_ultima_em ? String(est.custo_ultima_em).slice(0, 10) : "", und: est.unidade || "", de: "cadastro do produto" };
    }
    // 3) a unidade bate com a do item ganho? (só a que bate entra na conta do preço)
    const marca = (r) => (r ? { ...r, mesmaUnd: mesmaUnidade(r.und, g.unidade) !== false } : null);
    return { estoque: est, linhas: rel, cotacao: marca(cotacao), ultima: marca(ultima) };
  };
}

/** Custo usado no reequilíbrio: cotação > última compra > custo atual (produto / estoque). */
export function custoReferencia({ cotacao, ultima, custoProduto, custoEstoque }) {
  if (cotacao && cotacao.mesmaUnd) return { v: cotacao.preco, de: "cotação", data: cotacao.data };
  if (ultima && ultima.mesmaUnd) return { v: ultima.preco, de: "última compra", data: ultima.data };
  if (custoProduto != null) return { v: custoProduto, de: "custo do produto" };
  if (custoEstoque != null) return { v: custoEstoque, de: "custo do estoque" };
  return null;
}
