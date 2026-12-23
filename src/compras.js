// =====================================================================
// LicitaPro · regras da aba Compras (as mesmas da planilha "OFs para pedido")
// Markup = (venda − custo) ÷ custo. Faixas pedidas pelo dono (02/12/2026):
//   🟢 ≥ 30%   🟡 25% a 29,99%   🔴 < 25% → "Solicitar reequilíbrio de preço"
// Reequilíbrio (coluna da planilha): markup < 30% = "REVER"; ≥ 30% = "NÃO".
// =====================================================================
export const CATEGORIAS_COMPRA = ["Produtos para Saúde", "Medicamentos", "Saneantes", "Cosméticos", "Fórmulas Adulto", "Fórmulas Infantil", "Padrão", "Outros"];
/** Categorias da empresa: quem já usa as da saúde continua com a lista inteira; as outras começam em "Geral" e criam as suas. */
export function categoriasDaConta(usadas) {
  const u = [...new Set((usadas || []).filter(Boolean))];
  const saude = u.some((c) => c !== "Outros" && CATEGORIAS_COMPRA.includes(c));
  return [...new Set([...(saude ? CATEGORIAS_COMPRA : ["Geral", "Outros"]), ...u])];
}
// Condições de pagamento sugeridas no pedido de compra: as da empresa (Ajustes → Modelos da empresa) ou estas
export const CONDICOES_PADRAO = ["A VISTA", "A PRAZO"];
export const condicoesDaConta = (modelos) => { const l = modelos && modelos.compras && modelos.compras.condicoes; return Array.isArray(l) && l.length ? l : CONDICOES_PADRAO; };

const n = (v) => (v == null || v === "" ? null : Number(v));

export function markup(venda, custo) {
  const v = n(venda), c = n(custo);
  if (v == null || c == null || !(c > 0)) return null;
  return (v - c) / c;
}

/** "verde" | "amarelo" | "vermelho" | null */
export function faixa(mk) {
  if (mk == null) return null;
  const p = Math.round(mk * 10000) / 10000; // 0,30 digitado não vira 0,2999999
  return p >= 0.3 ? "verde" : p >= 0.25 ? "amarelo" : "vermelho";
}
export const COR = { verde: "#DCFCE7", amarelo: "#FEF3C7", vermelho: "#FEE2E2" };
export const TINTA = { verde: "#166534", amarelo: "#92400E", vermelho: "#991B1B" };
export const ARGB = { verde: "FFC6EFCE", amarelo: "FFFFEB9C", vermelho: "FFFFC7CE" };

export function reequilibrio(mk) {
  if (mk == null) return "";
  return Math.round(mk * 10000) / 10000 < 0.3 ? "REVER" : "NÃO";
}
export function observacaoReeq(mk) {
  const f = faixa(mk);
  if (f === "vermelho") return "Solicitar reequilíbrio de preço";
  if (f === "amarelo") return "Rever preço (markup abaixo de 30%)";
  return "";
}

/** "PREFEITURA MUNICIPAL DE PORTEIRINHA" → "PORTEIRINHA" (como na planilha). Hospitais ficam com o nome. */
export function municipioCurto(s) {
  const t = String(s || "").toUpperCase().replace(/\s+/g, " ").trim();
  return t
    .replace(/^(PREFEITURA|PREF\.?)\s+(MUNICIPAL\s+)?(DE|DO|DA|DOS|DAS)\s+/, "")
    .replace(/^MUNIC[IÍ]PIO\s+(DE|DO|DA|DOS|DAS)\s+/, "")
    .replace(/^(FUNDO|SECRETARIA)\s+MUNICIPAL\s+DE\s+SA[UÚ]DE\s+(DE|DO|DA)\s+/, "")
    .replace(/^C[ÂA]MARA\s+MUNICIPAL\s+(DE|DO|DA)\s+/, "CÂMARA ")
    .trim() || t;
}

export const semAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

/** Chave para juntar o mesmo produto de cidades diferentes numa cotação */
export const chaveItem = (l) => `${l.codigo ? `c:${l.codigo}` : l.produto_id ? `p:${l.produto_id}` : `d:${semAcento(l.descritivo)}`}|${semAcento(l.und)}`;

export const pendente = (l) => !l.status && !l.saiu_do_relatorio;
export const totalVenda = (l) => (n(l.qtde) || 0) * (n(l.venda) || 0);
export const totalCusto = (l) => (n(l.custo) != null ? (n(l.qtde) || 0) * n(l.custo) : null);

/** Agrupa linhas iguais (mesmo produto + unidade) para cotar: { n, chave, descritivo, und, qtd, venda_min, linhas } */
export function agruparParaCotar(linhas) {
  const m = new Map();
  for (const l of linhas) {
    const k = chaveItem(l);
    const x = m.get(k) || { chave: k, codigo: l.codigo || "", descritivo: l.descritivo, und: l.und || "", qtd: 0, venda_min: null, linhas: [] };
    x.qtd += n(l.qtde) || 0;
    if (n(l.venda) != null) x.venda_min = x.venda_min == null ? n(l.venda) : Math.min(x.venda_min, n(l.venda));
    x.linhas.push(l.id);
    m.set(k, x);
  }
  return [...m.values()].sort((a, b) => a.descritivo.localeCompare(b.descritivo, "pt-BR")).map((x, i) => ({ ...x, n: i + 1 }));
}

/** Os quadros da aba "Resumo Dinâmico" da planilha, calculados das linhas */
export function resumo(linhas) {
  const L = linhas.filter((l) => l.status !== "CANCELADO");
  const pend = L.filter(pendente);
  const pedidos = L.filter((l) => l.status === "PEDIDO");
  // 1) itens pendentes para pedir (juntando cidades)
  const m = new Map();
  for (const l of pend) {
    const k = chaveItem(l);
    const x = m.get(k) || { descritivo: l.descritivo, und: l.und, qtde: 0, categorias: new Set(), cidades: new Set(), venda: 0 };
    x.qtde += n(l.qtde) || 0; x.venda += totalVenda(l);
    if (l.categoria) x.categorias.add(l.categoria);
    x.cidades.add(municipioCurto(l.municipio));
    m.set(k, x);
  }
  const pendentes = [...m.values()].map((x) => ({ ...x, categorias: [...x.categorias].join(", "), cidades: [...x.cidades].join(", ") })).sort((a, b) => a.descritivo.localeCompare(b.descritivo, "pt-BR"));
  // 3) status
  const status = { pedidos: pedidos.length, pendentes: pend.length, total: pedidos.length + pend.length };
  // 4) reequilíbrio + faixas
  const reeq = { NÃO: { q: 0, v: 0 }, REVER: { q: 0, v: 0 } };
  const faixas = { verde: { q: 0, v: 0 }, amarelo: { q: 0, v: 0 }, vermelho: { q: 0, v: 0 }, sem: { q: 0, v: 0 } };
  for (const l of L) {
    const mk = markup(l.venda, l.custo);
    const r = reequilibrio(mk);
    if (r) { reeq[r].q++; reeq[r].v += totalVenda(l); }
    const f = faixa(mk) || "sem";
    faixas[f].q++; faixas[f].v += totalVenda(l);
  }
  // 5) totais (só linhas com custo entram no custo/lucro)
  const comCusto = L.filter((l) => n(l.custo) != null);
  const tot = { venda: L.reduce((a, l) => a + totalVenda(l), 0), vendaComCusto: comCusto.reduce((a, l) => a + totalVenda(l), 0), custo: comCusto.reduce((a, l) => a + totalCusto(l), 0) };
  tot.lucro = tot.vendaComCusto - tot.custo;
  // 6, 7, 8) por cidade
  const cid = new Map();
  for (const l of L) {
    const k = municipioCurto(l.municipio) || "—";
    const x = cid.get(k) || { cidade: k, venda: 0, custo: 0, vendaComCusto: 0, itens: 0, pedidos: 0 };
    x.venda += totalVenda(l); x.itens++;
    if (n(l.custo) != null) { x.custo += totalCusto(l); x.vendaComCusto += totalVenda(l); }
    if (l.status === "PEDIDO") x.pedidos++;
    cid.set(k, x);
  }
  const cidades = [...cid.values()].map((x) => ({ ...x, lucro: x.vendaComCusto - x.custo, faltam: x.itens - x.pedidos, pctPedido: x.itens ? x.pedidos / x.itens : 0 })).sort((a, b) => b.venda - a.venda);
  // 9) por condição de pagamento
  const cond = new Map();
  for (const l of L) {
    const k = (l.observacao || "").trim().toUpperCase() || "EM BRANCO";
    const x = cond.get(k) || { cond: k, qtde: 0, venda: 0, custo: 0 };
    x.qtde += n(l.qtde) || 0; x.venda += totalVenda(l); x.custo += totalCusto(l) || 0;
    cond.set(k, x);
  }
  return { pendentes, status, reeq, faixas, tot, cidades, condicoes: [...cond.values()].sort((a, b) => b.venda - a.venda), qtdePendente: pendentes.reduce((a, x) => a + x.qtde, 0) };
}

/** Relatório de compras feitas: por mês do pedido e por fornecedor; e variação de custo por produto */
export function gastos(linhas) {
  const P = linhas.filter((l) => l.status === "PEDIDO");
  const mes = new Map(), forn = new Map();
  for (const l of P) {
    const mk = String(l.pedido_em || l.atualizado_em || "").slice(0, 7) || "sem data";
    const c = totalCusto(l) || 0, v = totalVenda(l);
    const a = mes.get(mk) || { mes: mk, custo: 0, venda: 0, itens: 0, semCusto: 0 };
    a.custo += c; a.venda += v; a.itens++; if (n(l.custo) == null) a.semCusto++;
    mes.set(mk, a);
    const fk = (l.fornecedor || "").trim().toUpperCase() || "SEM FORNECEDOR";
    const b = forn.get(fk) || { fornecedor: fk, custo: 0, venda: 0, itens: 0 };
    b.custo += c; b.venda += v; b.itens++;
    forn.set(fk, b);
  }
  // custo do mesmo produto em compras diferentes (subiu? caiu?)
  const prod = new Map();
  for (const l of linhas.filter((x) => n(x.custo) != null)) {
    const k = chaveItem(l);
    const x = prod.get(k) || { descritivo: l.descritivo, und: l.und, pontos: [] };
    x.pontos.push({ data: String(l.pedido_em || l.data || l.atualizado_em || "").slice(0, 10), custo: n(l.custo), fornecedor: l.fornecedor || "" });
    prod.set(k, x);
  }
  const variacao = [...prod.values()].map((x) => {
    const p = x.pontos.sort((a, b) => a.data.localeCompare(b.data));
    const min = Math.min(...p.map((z) => z.custo)), max = Math.max(...p.map((z) => z.custo));
    return { ...x, primeiro: p[0], ultimo: p[p.length - 1], min, max, var: p[0].custo > 0 ? p[p.length - 1].custo / p[0].custo - 1 : 0 };
  }).filter((x) => x.max > x.min).sort((a, b) => b.var - a.var);
  return { meses: [...mes.values()].sort((a, b) => b.mes.localeCompare(a.mes)), fornecedores: [...forn.values()].sort((a, b) => b.custo - a.custo), variacao, total: P.reduce((a, l) => a + (totalCusto(l) || 0), 0) };
}

// ---------------------------------------------------------------------
// Histórico de preços comprados (pedido do dono, 02/12/2026): o que já foi comprado aparece na próxima vez.
// Fontes: pedidos de compra aprovados (itens com preço) e linhas marcadas PEDIDO à mão com custo.
// Chave: código do PDV + unidade; sem código, o descritivo + unidade.
// ---------------------------------------------------------------------
const chavesHist = (x) => [x.codigo ? `c:${String(x.codigo).trim()}|${semAcento(x.und)}` : null, `d:${semAcento(x.descritivo)}|${semAcento(x.und)}`].filter(Boolean);

/** Map chave → compras [{ data, preco, fornecedor, marca, qtd, pc }] da mais nova para a mais velha */
export function historicoCompras(pedidos, linhas) {
  const m = new Map();
  const por = (x, reg) => chavesHist(x).forEach((k) => m.set(k, [...(m.get(k) || []), reg]));
  for (const p of pedidos || []) {
    if (p.status !== "aprovado") continue;
    const data = String(p.aprovado_em || p.criado_em || "").slice(0, 10);
    for (const x of p.itens || []) if (n(x.preco) > 0) por(x, { data, preco: n(x.preco), fornecedor: p.fornecedor, marca: x.marca || "", qtd: n(x.qtd), pc: p.numero });
  }
  for (const l of linhas || []) {
    if (l.status !== "PEDIDO" || l.compra_pedido_id || !(n(l.custo) > 0)) continue;
    por(l, { data: String(l.pedido_em || l.atualizado_em || "").slice(0, 10), preco: n(l.custo), fornecedor: (l.fornecedor || "").toUpperCase(), marca: l.marca || "", qtd: n(l.qtde), pc: null });
  }
  for (const [k, v] of m) m.set(k, v.sort((a, b) => b.data.localeCompare(a.data)));
  return m;
}
/** Compras anteriores do item (pelo código; sem código, pelo descritivo), mais nova primeiro */
export function comprasDoItem(hist, x) {
  for (const k of chavesHist(x)) { const v = hist.get(k); if (v?.length) return v; }
  return [];
}

// ---------------------------------------------------------------------
// Última compra (pedido do dono, 02/12/2026): REFERÊNCIA para ver se estamos comprando acima do de costume.
// Não preenche o custo da linha. Fica no cadastro do produto, por unidade (produtos.custo_ultima):
//  • base = "custo da última compra" do PDF "Relação de Custo dos Itens" (Orçamentos → Estoque), sem data nem fornecedor;
//  • pedido de compra aprovado no sistema grava valor, data e fornecedor (passa a mandar).
// Na tela o valor é convertido para a UN pedida pelas "Unidades do Item" (CX1 - 100 → × 100).
// ---------------------------------------------------------------------
const fmt4 = (v) => Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
/** fator da UN da linha nas "Unidades do Item" (1 sem lista); null = UN fora da lista (não dá para converter) */
export function fatorDaUnidade(linha, unidadesDoItem) {
  const uni = unidadesDoItem(linha?.unidades_item);
  if (!Object.keys(uni).length) return 1;
  const u = String(linha?.und || "").toUpperCase().trim();
  return u in uni ? (uni[u] > 0 ? uni[u] : 1) : null;
}
/** { valor (na UN pedida), unitario, fator, fornecedor, data, base (true = do relatório, sem data/fornecedor), conferir, conta } ou null */
export function ultimaCompraDe(prod, linha, unidadesDoItem) {
  const u = n(prod?.custo_ultima);
  if (!(u > 0)) return null;
  const fator = fatorDaUnidade(linha, unidadesDoItem);
  const base = !prod.custo_ultima_fornecedor;
  const und = String(linha?.und || "").toUpperCase().trim();
  if (fator == null) return { valor: null, unitario: u, fator: null, fornecedor: prod.custo_ultima_fornecedor || "", data: prod.custo_ultima_em || null, base, conferir: true, conta: `R$ ${fmt4(u)} por unidade (UN ${und} fora das "Unidades do Item")` };
  const valor = Math.round(u * fator * 10000) / 10000;
  // base do relatório convertida e acima de 2× a venda: o cadastro deve estar por embalagem → só avisa
  const conferir = base && fator !== 1 && n(linha?.venda) > 0 && valor > 2 * n(linha.venda);
  return { valor: conferir ? null : valor, unitario: u, fator, fornecedor: prod.custo_ultima_fornecedor || "", data: prod.custo_ultima_em || null, base, conferir,
    conta: fator !== 1 ? `R$ ${fmt4(u)} × ${fmt4(fator)} (${und})` : `R$ ${fmt4(u)}${und ? ` (${und})` : ""}` };
}
