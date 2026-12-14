// =====================================================================
// LicitaPro · Financeiro (vendas privadas): regras puras
//  - leitura do PDF do boleto (linha digitável → banco, valor e vencimento; pagador, nosso número)
//  - situação de cada conta (aberta, vence hoje, vencida, paga…) e números das análises
// Nada aqui grava; a tela confere com a pessoa antes.
// =====================================================================

const TZ = "America/Sao_Paulo";
export const hojeISO = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
export const somaDiasISO = (iso, dias) => {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + Number(dias || 0), 12)).toISOString().slice(0, 10);
};
export const difDias = (a, b) => Math.round((Date.parse(`${String(a).slice(0, 10)}T12:00:00Z`) - Date.parse(`${String(b).slice(0, 10)}T12:00:00Z`)) / 86400000);
export const mesDe = (iso) => String(iso || "").slice(0, 7);
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const nomeMes = (ym) => { const [y, m] = String(ym).split("-"); return `${MESES[Number(m) - 1] || "?"}/${String(y).slice(2)}`; };
export const somaMes = (ym, n) => { const [y, m] = ym.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const n = (v) => (v == null || v === "" ? 0 : Number(v) || 0);
const r2 = (v) => Math.round(v * 100) / 100;

export const FORMAS = ["Boleto", "Pix", "Cartão", "Dinheiro", "Transferência", "Cheque", "Outro"];

// ---------------------------------------------------------------------
// Boleto
// ---------------------------------------------------------------------
const BANCOS = { "001": "Banco do Brasil", "033": "Santander", "104": "Caixa", "237": "Bradesco", "341": "Itaú", "748": "Sicredi", "756": "Sicoob", "077": "Inter", "260": "Nubank", "336": "C6", "212": "Original", "422": "Safra", "623": "Pan", "655": "Votorantim", "041": "Banrisul", "070": "BRB", "136": "Unicred", "403": "Cora", "290": "PagSeguro", "323": "Mercado Pago", "380": "PicPay" };

function mod10(campo) {
  let soma = 0, peso = 2;
  for (let i = campo.length - 1; i >= 0; i--) {
    let x = Number(campo[i]) * peso;
    if (x > 9) x = Math.floor(x / 10) + (x % 10);
    soma += x; peso = peso === 2 ? 1 : 2;
  }
  const dv = (10 - (soma % 10)) % 10;
  return dv;
}

/** Vencimento pelo fator (4 dígitos). Desde 22/02/2025 o fator recomeça em 1000; fica a data mais perto de hoje. */
export function vencimentoDoFator(fator, hoje = hojeISO()) {
  const f = Number(fator);
  if (!f) return null;
  const antiga = somaDiasISO("1997-10-07", f);
  const nova = somaDiasISO("2025-02-22", f - 1000);
  return Math.abs(difDias(antiga, hoje)) <= Math.abs(difDias(nova, hoje)) ? antiga : nova;
}

/** Linha digitável (47 dígitos) → { linha, banco, valor, vencimento, ok } */
export function lerLinhaDigitavel(txt, hoje) {
  const d = String(txt || "").replace(/\D/g, "");
  if (d.length !== 47) return null;
  const c1 = d.slice(0, 9), c2 = d.slice(10, 20), c3 = d.slice(21, 31);
  const ok = mod10(c1) === Number(d[9]) && mod10(c2) === Number(d[20]) && mod10(c3) === Number(d[31]);
  const fator = d.slice(33, 37), valor = Number(d.slice(37, 47)) / 100;
  const cod = d.slice(0, 3);
  const linha = `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ${d.slice(21, 26)}.${d.slice(26, 32)} ${d[32]} ${d.slice(33)}`;
  return { linha, digitos: d, banco: BANCOS[cod] ? `${cod} - ${BANCOS[cod]}` : cod, valor: valor > 0 ? valor : null, vencimento: fator === "0000" ? null : vencimentoDoFator(fator, hoje), ok };
}

const dataBRtoISO = (s) => { const m = String(s || "").match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const numBR = (s) => { const t = String(s || "").replace(/[^\d,.-]/g, ""); if (!t) return null; const v = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? v : null; };

/** Texto de uma página (itens do pdf.js com x/y) na ordem de leitura */
export function textoDaPagina(itens) {
  const linhas = [];
  for (const it of [...itens].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const l = linhas.find((x) => Math.abs(x.y - it.y) < 3);
    if (l) l.p.push(it); else linhas.push({ y: it.y, p: [it] });
  }
  return linhas.map((l) => l.p.sort((a, b) => a.x - b.x).map((p) => p.s).join(" ")).join("\n");
}

/** Lê um boleto a partir das páginas do PDF (paginasPdf de estoque.js). Nunca inventa: o que não achar fica vazio. */
export function lerBoleto(paginas, hoje) {
  const texto = paginas.map((p) => textoDaPagina(p.itens)).join("\n");
  const plano = texto.replace(/\s+/g, " ");
  const avisos = [];
  // linha digitável: 5.5 5.6 5.6 1 14 (com ou sem pontos/espaços)
  const re = /(\d{5})[.\s]?(\d{5})\s*(\d{5})[.\s]?(\d{6})\s*(\d{5})[.\s]?(\d{6})\s*(\d)\s*(\d{14})/g;
  let ld = null, m;
  while ((m = re.exec(plano))) { const x = lerLinhaDigitavel(m.slice(1).join(""), hoje); if (x && x.ok) { ld = x; break; } if (x && !ld) ld = x; }
  if (!ld) avisos.push("Não achei a linha digitável: confira valor e vencimento à mão.");
  else if (!ld.ok) avisos.push("A linha digitável não fechou na conferência dos dígitos: confira.");
  // vencimento e valor impressos (conferência)
  const vImp = dataBRtoISO((plano.match(/VENCIMENTO\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i) || [])[1]);
  const valImp = numBR((plano.match(/VALOR\s+(?:DO\s+)?DOCUMENTO\s*:?\s*(?:R\$\s*)?([\d.]+,\d{2})/i) || [])[1]);
  const vencimento = (ld && ld.vencimento) || vImp;
  const valor = (ld && ld.valor) || valImp;
  if (ld && vImp && ld.vencimento && vImp !== ld.vencimento) avisos.push(`Vencimento impresso (${vImp.split("-").reverse().join("/")}) diferente do da linha digitável: confira.`);
  if (ld && valImp && ld.valor && Math.abs(valImp - ld.valor) > 0.009) avisos.push("Valor impresso diferente do da linha digitável: confira.");
  // pagador (cliente) e documento
  let pagador = "", doc = "";
  const pm = plano.match(/PAGADOR\s*:?\s*(.{3,160}?)(?:\s*-\s*|\s+)?(?:CNPJ|CPF)?\s*:?\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}|\d{3}\.?\d{3}\.?\d{3}-?\d{2})/i);
  if (pm) { pagador = pm[1].replace(/\b(CNPJ|CPF)\s*:?\s*$/i, "").replace(/[\s\-–:]+$/, "").trim(); doc = pm[2]; }
  else { const p2 = plano.match(/PAGADOR\s*:?\s*([A-ZÀ-Ú0-9 .&\-/]{3,80})/i); if (p2) pagador = p2[1].trim(); }
  const nosso = (plano.match(/NOSSO\s+N[ÚU]MERO\s*:?\s*([\d./\- ]{4,30}\d)/i) || [])[1];
  // beneficiário (quem recebe: o fornecedor, nas contas a pagar)
  let beneficiario = "", beneficiario_doc = "";
  const bm = plano.match(/BENEFICI[ÁA]RIO\s*(?:FINAL)?\s*:?\s*(.{3,160}?)(?:\s*-\s*|\s+)?(?:CNPJ|CPF)?\s*:?\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
  if (bm) { beneficiario = bm[1].replace(/\b(CNPJ|CPF)\s*:?\s*$/i, "").replace(/[\s\-–:]+$/, "").trim(); beneficiario_doc = bm[2]; }
  else { const b2 = plano.match(/BENEFICI[ÁA]RIO\s*:?\s*([A-ZÀ-Ú0-9 .&\-/]{3,80})/i); if (b2) beneficiario = b2[1].trim(); }
  return {
    linha_digitavel: ld ? ld.linha : null, banco: ld ? ld.banco : null, valor, vencimento,
    pagador: pagador.slice(0, 200), doc: doc || "", nosso_numero: nosso ? nosso.replace(/\s+/g, "") : null, avisos,
    beneficiario: beneficiario.slice(0, 200), beneficiario_doc,
  };
}

export const soDigitos = (s) => String(s || "").replace(/\D/g, "");

// ---------------------------------------------------------------------
// Situação e análises
// ---------------------------------------------------------------------
/** situação: pago · cancelado · vencido · hoje · semana (vence em até 7 dias) · aberto */
export function situacao(c, hoje = hojeISO()) {
  if (c.status === "pago") return "pago";
  if (c.status === "cancelado") return "cancelado";
  const d = difDias(c.vencimento, hoje);
  if (d < 0) return "vencido";
  if (d === 0) return "hoje";
  if (d <= 7) return "semana";
  return "aberto";
}
export const SITUACAO = {
  pago: { nome: "Recebido", cor: "var(--green)" },
  cancelado: { nome: "Cancelado", cor: "var(--ink-3, #888)" },
  vencido: { nome: "Vencido", cor: "var(--red)" },
  hoje: { nome: "Vence hoje", cor: "var(--amber)" },
  semana: { nome: "Vence em 7 dias", cor: "var(--amber)" },
  aberto: { nome: "A receber", cor: "var(--blue, #1F4E78)" },
};

export function analisar(contas, orcamentos = [], hoje = hojeISO()) {
  const ativas = contas.filter((c) => c.status !== "cancelado");
  const abertas = ativas.filter((c) => c.status === "aberto");
  const pagas = ativas.filter((c) => c.status === "pago");
  const mesAtual = mesDe(hoje);
  const soma = (arr, f = (c) => n(c.valor)) => r2(arr.reduce((s, c) => s + f(c), 0));
  const vencidas = abertas.filter((c) => c.vencimento < hoje);
  const em7 = abertas.filter((c) => c.vencimento >= hoje && difDias(c.vencimento, hoje) <= 7);
  const recebido = (c) => n(c.valor_pago ?? c.valor);

  // por mês: recebido (pela data do recebimento) nos últimos 12 meses e previsto (vencimento das abertas) nos próximos 6
  const meses = [];
  for (let i = -11; i <= 6; i++) meses.push(somaMes(mesAtual, i));
  const porMes = meses.map((ym) => ({
    ym, nome: nomeMes(ym),
    recebido: soma(pagas.filter((c) => mesDe(c.pago_em) === ym), recebido),
    previsto: soma(abertas.filter((c) => mesDe(c.vencimento) === ym && c.vencimento >= hoje)),
    vencido: soma(vencidas.filter((c) => mesDe(c.vencimento) === ym)),
    vendas: soma(orcamentos.filter((o) => o.status === "Aprovado" && mesDe(o.data_resposta || o.data) === ym), (o) => n(o.total)),
  }));

  // por cliente
  const mapa = new Map();
  for (const c of ativas) {
    const k = c.cliente_id || c.cliente_nome.trim().toUpperCase();
    const x = mapa.get(k) || { cliente: c.cliente_nome, aberto: 0, vencido: 0, recebido: 0, n: 0, atrasos: [], maisAntigo: null };
    x.n++;
    if (c.status === "pago") { x.recebido += recebido(c); if (c.pago_em) x.atrasos.push(difDias(c.pago_em, c.vencimento)); }
    else { x.aberto += n(c.valor); if (c.vencimento < hoje) { x.vencido += n(c.valor); if (!x.maisAntigo || c.vencimento < x.maisAntigo) x.maisAntigo = c.vencimento; } }
    mapa.set(k, x);
  }
  const porCliente = [...mapa.values()].map((x) => ({
    ...x, aberto: r2(x.aberto), vencido: r2(x.vencido), recebido: r2(x.recebido),
    atrasoMedio: x.atrasos.length ? Math.round(x.atrasos.reduce((s, v) => s + v, 0) / x.atrasos.length) : null,
    diasVencido: x.maisAntigo ? difDias(hoje, x.maisAntigo) : 0,
  })).sort((a, b) => b.vencido - a.vencido || b.aberto - a.aberto || b.recebido - a.recebido);

  // faixas de atraso das vencidas
  const faixas = [["até 15 dias", 0, 15], ["16 a 30 dias", 16, 30], ["31 a 60 dias", 31, 60], ["mais de 60 dias", 61, 1e9]].map(([nome, de, ate]) => {
    const l = vencidas.filter((c) => { const d = difDias(hoje, c.vencimento); return d >= de && d <= ate; });
    return { nome, qtd: l.length, valor: soma(l) };
  });

  const comPrazo = pagas.filter((c) => c.pago_em);
  const prazoMedio = comPrazo.length ? Math.round(comPrazo.reduce((s, c) => s + difDias(c.pago_em, c.emissao), 0) / comPrazo.length) : null;
  const pontuais = comPrazo.filter((c) => c.pago_em <= c.vencimento).length;

  // orçamentos aprovados ainda sem conta lançada
  const lancados = new Set(contas.filter((c) => c.orcamento_id && c.status !== "cancelado").map((c) => c.orcamento_id));
  const semConta = orcamentos.filter((o) => o.status === "Aprovado" && !lancados.has(o.id));

  return {
    aReceber: soma(abertas), qtdAbertas: abertas.length,
    vencido: soma(vencidas), qtdVencidas: vencidas.length,
    em7: soma(em7), qtdEm7: em7.length,
    recebidoMes: soma(pagas.filter((c) => mesDe(c.pago_em) === mesAtual), recebido),
    inadimplencia: soma(abertas) > 0 ? soma(vencidas) / soma(abertas) : 0,
    prazoMedio, pontualidade: comPrazo.length ? pontuais / comPrazo.length : null,
    porMes, porCliente, faixas, semConta,
  };
}

// =====================================================================
// Financeiro completo (04/12/2026): plano de contas, DRE, fluxo de caixa e métricas
// Decisões: despesa entra no DRE pelo mês de competência (se vazio, o do vencimento);
// receita pelo mês de competência (se vazio, o da emissão da NF). Juros/multa pagos a mais
// (valor pago > valor) entram como despesa financeira no mês do pagamento; desconto obtido reduz.
// =====================================================================
export const DRE_LINHAS = [
  { id: "receita", nome: "Receita bruta (faturamento)" },
  { id: "deducoes", nome: "(−) Impostos sobre vendas e deduções" },
  { id: "cmv", nome: "(−) Custo das mercadorias (compras e frete de compra)" },
  { id: "variaveis", nome: "(−) Despesas variáveis de vendas" },
  { id: "fixas", nome: "(−) Despesas fixas" },
  { id: "financeiras", nome: "(−) Despesas financeiras" },
  { id: "receitas_financeiras", nome: "(+) Outras receitas e receitas financeiras" },
  { id: "nao_resultado", nome: "Fora do resultado (empréstimos, investimentos, retiradas, transferências)" },
];
export const NOME_DRE = Object.fromEntries(DRE_LINHAS.map((l) => [l.id, l.nome]));

const ativa = (c) => c.status !== "cancelado";
export const mesCompetencia = (c, tipo) => mesDe(c.competencia || (tipo === "receber" ? c.emissao : c.vencimento));
export const nomeCategoria = (cat) => (cat ? `${cat.codigo} · ${cat.nome}` : "Sem categoria");

/** Linha do DRE de uma conta (receber sem categoria = receita; pagar sem categoria = fixas) */
export function linhaDRE(c, tipo, cats) {
  const cat = c.categoria_id && cats.get(c.categoria_id);
  if (cat) return cat.dre;
  return tipo === "receber" ? "receita" : "fixas";
}

/**
 * DRE por mês. meses = ["2026-01", …]. Devolve { meses, linhas: {id: [v por mês]}, total por linha,
 * detalhe: {linha: [{nome, valores, total}]}, resultado: {receita_liquida, lucro_bruto, mc, operacional, lucro} por mês }
 */
export function montarDRE(receber, pagar, cats, meses) {
  const idx = new Map(meses.map((m, i) => [m, i]));
  const zero = () => meses.map(() => 0);
  const linhas = Object.fromEntries(DRE_LINHAS.map((l) => [l.id, zero()]));
  const det = Object.fromEntries(DRE_LINHAS.map((l) => [l.id, new Map()]));
  const somar = (linha, chave, nome, i, v) => {
    if (i == null || !v) return;
    linhas[linha][i] += v;
    const d = det[linha].get(chave) || { nome, valores: zero() };
    d.valores[i] += v; det[linha].set(chave, d);
  };
  for (const c of receber.filter(ativa)) {
    const l = linhaDRE(c, "receber", cats), cat = c.categoria_id && cats.get(c.categoria_id);
    const chave = l === "receita" ? (c.origem === "licitacao" ? "lic" : "priv") : c.categoria_id || "sem";
    const nome = l === "receita" ? (c.origem === "licitacao" ? "Vendas em licitações" : "Vendas privadas") : nomeCategoria(cat);
    somar(l, chave, nome, idx.get(mesCompetencia(c, "receber")), n(c.valor));
    if (c.status === "pago" && c.valor_pago != null) {
      const dif = r2(n(c.valor_pago) - n(c.valor));
      if (dif > 0) somar("receitas_financeiras", "juros_rec", "Juros e multas recebidos", idx.get(mesDe(c.pago_em)), dif);
      if (dif < 0) somar("deducoes", "desc_conc", "Descontos concedidos no recebimento", idx.get(mesDe(c.pago_em)), -dif);
    }
  }
  for (const c of pagar.filter(ativa)) {
    const l = linhaDRE(c, "pagar", cats), cat = c.categoria_id && cats.get(c.categoria_id);
    somar(l, c.categoria_id || "sem", nomeCategoria(cat), idx.get(mesCompetencia(c, "pagar")), n(c.valor));
    if (c.status === "pago" && c.valor_pago != null) {
      const dif = r2(n(c.valor_pago) - n(c.valor));
      if (dif > 0) somar("financeiras", "juros_pag", "Juros e multas pagos (pagou a mais que o valor)", idx.get(mesDe(c.pago_em)), dif);
      if (dif < 0) somar("receitas_financeiras", "desc_obt", "Descontos obtidos (pagou a menos)", idx.get(mesDe(c.pago_em)), -dif);
    }
  }
  const L = (id) => linhas[id].map(r2);
  const res = meses.map((_, i) => {
    const rl = linhas.receita[i] - linhas.deducoes[i];
    const lb = rl - linhas.cmv[i];
    const mc = lb - linhas.variaveis[i];
    const op = mc - linhas.fixas[i];
    const lucro = op - linhas.financeiras[i] + linhas.receitas_financeiras[i];
    return { receita_liquida: r2(rl), lucro_bruto: r2(lb), mc: r2(mc), operacional: r2(op), lucro: r2(lucro) };
  });
  const detalhe = Object.fromEntries(Object.entries(det).map(([k, m]) => [k, [...m.values()].map((d) => ({ ...d, valores: d.valores.map(r2), total: r2(d.valores.reduce((s, v) => s + v, 0)) })).sort((a, b) => b.total - a.total)]));
  const linhasR = Object.fromEntries(DRE_LINHAS.map((l) => [l.id, L(l.id)]));
  const total = Object.fromEntries(DRE_LINHAS.map((l) => [l.id, r2(linhas[l.id].reduce((s, v) => s + v, 0))]));
  const resTotal = Object.fromEntries(Object.keys(res[0] || {}).map((k) => [k, r2(res.reduce((s, x) => s + x[k], 0))]));
  return { meses, linhas: linhasR, total, detalhe, resultado: res, resultadoTotal: resTotal };
}

/** Saldo de cada banco hoje: saldo inicial + recebido − pago desde a data do saldo inicial */
export function saldosBancos(bancos, receber, pagar) {
  const out = bancos.filter((b) => b.ativo !== false).map((b) => {
    const ent = receber.filter((c) => c.status === "pago" && c.banco_id === b.id && c.pago_em >= b.saldo_em).reduce((s, c) => s + n(c.valor_pago ?? c.valor), 0);
    const sai = pagar.filter((c) => c.status === "pago" && c.banco_id === b.id && c.pago_em >= b.saldo_em).reduce((s, c) => s + n(c.valor_pago ?? c.valor), 0);
    return { ...b, entradas: r2(ent), saidas: r2(sai), saldo: r2(n(b.saldo_inicial) + ent - sai) };
  });
  return { bancos: out, total: r2(out.reduce((s, b) => s + b.saldo, 0)) };
}

const inicioSemana = (iso) => { const d = new Date(`${iso}T12:00:00Z`); const dow = (d.getUTCDay() + 6) % 7; return somaDiasISO(iso, -dow); };

/**
 * Fluxo de caixa projetado a partir de hoje: períodos (dia/semana/mês) com entradas (a receber) e saídas (a pagar)
 * em aberto pelo vencimento e o saldo acumulado. Os atrasados ficam num bloco à parte (contarAtrasados = entram hoje).
 */
export function fluxoCaixa({ receber, pagar, saldoAtual, hoje = hojeISO(), dias = 90, por = "semana", contarAtrasados = false }) {
  const fim = somaDiasISO(hoje, dias);
  const abertosR = receber.filter((c) => c.status === "aberto"), abertosP = pagar.filter((c) => c.status === "aberto");
  const atrasR = abertosR.filter((c) => c.vencimento < hoje), atrasP = abertosP.filter((c) => c.vencimento < hoje);
  const atrasados = { receber: r2(atrasR.reduce((s, c) => s + n(c.valor), 0)), pagar: r2(atrasP.reduce((s, c) => s + n(c.valor), 0)), qtdR: atrasR.length, qtdP: atrasP.length };
  const chave = (iso) => (por === "dia" ? iso : por === "semana" ? inicioSemana(iso) : mesDe(iso));
  const periodos = new Map();
  for (let d = hoje; d <= fim; d = somaDiasISO(d, 1)) { const k = chave(d); if (!periodos.has(k)) periodos.set(k, { k, de: d, ate: d, entradas: 0, saidas: 0, itensE: [], itensS: [] }); periodos.get(k).ate = d; }
  const pegar = (c, tipo) => {
    const venc = c.vencimento < hoje ? (contarAtrasados ? hoje : null) : c.vencimento;
    if (!venc || venc > fim) return;
    const p = periodos.get(chave(venc)); if (!p) return;
    if (tipo === "r") { p.entradas += n(c.valor); p.itensE.push(c); } else { p.saidas += n(c.valor); p.itensS.push(c); }
  };
  abertosR.forEach((c) => pegar(c, "r")); abertosP.forEach((c) => pegar(c, "p"));
  let saldo = n(saldoAtual), menor = null;
  const lista = [...periodos.values()].map((p) => {
    saldo += p.entradas - p.saidas;
    const x = { ...p, entradas: r2(p.entradas), saidas: r2(p.saidas), liquido: r2(p.entradas - p.saidas), saldo: r2(saldo) };
    if (!menor || x.saldo < menor.saldo) menor = x;
    return x;
  });
  return { periodos: lista, atrasados, menor, saldoFinal: r2(saldo) };
}

/** Entradas e saídas realizadas (pelo dia do pagamento) por mês */
export function realizadoPorMes(receber, pagar, meses) {
  return meses.map((ym) => {
    const e = receber.filter((c) => c.status === "pago" && mesDe(c.pago_em) === ym).reduce((s, c) => s + n(c.valor_pago ?? c.valor), 0);
    const sd = pagar.filter((c) => c.status === "pago" && mesDe(c.pago_em) === ym).reduce((s, c) => s + n(c.valor_pago ?? c.valor), 0);
    return { ym, nome: nomeMes(ym), entradas: r2(e), saidas: r2(sd), liquido: r2(e - sd) };
  });
}

// Simples Nacional: receita bruta dos últimos 12 meses (RBT12). Sublimite do ICMS/ISS e teto do Simples.
export const SIMPLES_SUBLIMITE = 3600000;
export const SIMPLES_TETO = 4800000;

/** Métricas mês a mês (12 meses até o atual) e termômetro do Simples */
/** Juros/multa lançados à parte (documento 'JUROS:<id do título>', conta 4361) por título. */
export function jurosPorTitulo(pagar) {
  const m = new Map();
  for (const c of pagar) {
    const d = String(c.documento || "");
    if (d.startsWith("JUROS:") && c.status !== "cancelado") m.set(d.slice(6), c);
  }
  return m;
}

/** Contas a pagar: quanto se pagou de juros (lançamentos ligados) e de desconto (pago abaixo do valor), com médias. */
export function jurosDescontos(pagar, desde = null) {
  const porId = new Map(pagar.map((c) => [c.id, c]));
  const j = { total: 0, n: 0, base: 0, dias: 0, nDias: 0 }, d = { total: 0, n: 0, base: 0 };
  let pagos = 0;
  for (const c of pagar) {
    if (c.status !== "pago" || (desde && String(c.pago_em || "") < desde)) continue;
    const doc = String(c.documento || "");
    if (doc.startsWith("JUROS:")) {
      const t = porId.get(doc.slice(6));
      j.total += n(c.valor); j.n++; j.base += t ? n(t.valor) : 0;
      if (t && t.vencimento && c.pago_em) { j.dias += Math.max(0, (new Date(c.pago_em) - new Date(t.vencimento)) / 864e5); j.nDias++; }
      continue;
    }
    pagos++;
    if (c.valor_pago != null && n(c.valor_pago) < n(c.valor) - 0.004) { d.total += n(c.valor) - n(c.valor_pago); d.n++; d.base += n(c.valor); }
  }
  return {
    pagos,
    juros: { total: r2(j.total), n: j.n, media: j.n ? r2(j.total / j.n) : 0, pct: j.base ? j.total / j.base : 0, diasAtraso: j.nDias ? Math.round(j.dias / j.nDias) : 0 },
    descontos: { total: r2(d.total), n: d.n, media: d.n ? r2(d.total / d.n) : 0, pct: d.base ? d.total / d.base : 0 },
  };
}

export function metricas(receber, pagar, cats, hoje = hojeISO()) {
  const mesAtual = mesDe(hoje);
  const meses = []; for (let i = -11; i <= 0; i++) meses.push(somaMes(mesAtual, i));
  const dre = montarDRE(receber, pagar, cats, meses);
  const real = realizadoPorMes(receber, pagar, meses);
  const porMes = meses.map((ym, i) => ({
    ym, nome: nomeMes(ym),
    faturamento: dre.linhas.receita[i],
    licitacao: (dre.detalhe.receita.find((d) => d.nome === "Vendas em licitações") || { valores: [] }).valores[i] || 0,
    compras: dre.linhas.cmv[i],
    despesas: r2(dre.linhas.deducoes[i] + dre.linhas.variaveis[i] + dre.linhas.fixas[i] + dre.linhas.financeiras[i]),
    recebimentos: real[i].entradas, pagamentos: real[i].saidas, lucro: dre.resultado[i].lucro,
  }));
  const rbt12 = r2(porMes.reduce((s, m) => s + m.faturamento, 0));
  const atual = porMes[porMes.length - 1], ant = porMes[porMes.length - 2];
  const varia = (a, b) => (b ? (a - b) / b : null);
  // compras por categoria e despesas por grupo nos 12 meses
  const porGrupo = new Map();
  for (const c of pagar.filter(ativa)) {
    const ym = mesCompetencia(c, "pagar"); if (!meses.includes(ym)) continue;
    const cat = c.categoria_id && cats.get(c.categoria_id);
    const g = cat ? cat.grupo_nome : "SEM CATEGORIA";
    porGrupo.set(g, r2((porGrupo.get(g) || 0) + n(c.valor)));
  }
  const fornecedores = new Map();
  for (const c of pagar.filter(ativa)) {
    const ym = mesCompetencia(c, "pagar"); if (!meses.includes(ym)) continue;
    const k = String(c.fornecedor_nome || "").trim().toUpperCase();
    fornecedores.set(k, r2((fornecedores.get(k) || 0) + n(c.valor)));
  }
  return {
    meses, porMes, rbt12, atual, ant,
    varFat: varia(atual.faturamento, ant.faturamento), varCompras: varia(atual.compras, ant.compras),
    simples: { rbt12, sublimite: SIMPLES_SUBLIMITE, teto: SIMPLES_TETO, pctSub: rbt12 / SIMPLES_SUBLIMITE, pctTeto: rbt12 / SIMPLES_TETO },
    porGrupo: [...porGrupo.entries()].map(([nome, valor]) => ({ nome, valor })).sort((a, b) => b.valor - a.valor),
    fornecedores: [...fornecedores.entries()].map(([nome, valor]) => ({ nome, valor })).sort((a, b) => b.valor - a.valor).slice(0, 10),
  };
}

// ---------------------------------------------------------------------
// 📅 Por ano (14/12/2026): notas fiscais (fin_notas) + contas recebidas/pagas, ano a ano.
// ---------------------------------------------------------------------
const CONTAS_MERCADORIA = new Set(["4628", "4629", "4754", "4755"]);
const topo = (m, n = 12) => [...m.entries()].map(([nome, x]) => ({ nome, valor: Math.round(x.v * 100) / 100, n: x.n })).sort((a, b) => b.valor - a.valor).slice(0, n);
const somaEm = (m, k, v) => { const x = m.get(k) || { v: 0, n: 0 }; x.v += v; x.n += 1; m.set(k, x); };
export function resumoAnual(notas = [], rec = [], pag = [], cats = new Map()) {
  const porAno = {};
  const novo = () => ({ vendas: 0, cmv: 0, margem: 0, compras: 0, recebido: 0, pago: 0, despesas: 0, juros: 0, nVendas: 0,
    meses: Array.from({ length: 12 }, () => ({ vendas: 0, cmv: 0, margem: 0, compras: 0, recebido: 0, pago: 0 })),
    _cli: new Map(), _cid: new Map(), _for: new Map(), _cta: new Map(), _ven: new Map() });
  const de = (iso) => { const y = String(iso || "").slice(0, 4); if (!/^\d{4}$/.test(y)) return null; return (porAno[y] = porAno[y] || novo()); };
  let inicio = null;
  for (const n of notas) {
    const A = de(n.data); if (!A) continue; const m = A.meses[Number(n.data.slice(5, 7)) - 1];
    const tot = Number(n.total || 0);
    if (n.tipo === "venda") {
      const cmv = Number(n.cmv || 0), mg = n.margem == null ? tot - cmv : Number(n.margem);
      A.vendas += tot; A.cmv += cmv; A.margem += mg; m.vendas += tot; m.cmv += cmv; m.margem += mg;
      if (tot > 0) { A.nVendas += 1; if (!inicio || n.data < inicio) inicio = n.data; somaEm(A._cli, n.nome, tot); somaEm(A._cid, n.cidade || "—", tot); somaEm(A._ven, n.vendedor || "—", tot); }
    } else { A.compras += tot; m.compras += tot; somaEm(A._for, n.nome, tot); }
  }
  for (const c of rec) {
    if (c.status !== "pago" || !c.pago_em) continue; const A = de(c.pago_em); if (!A) continue;
    const v = Number(c.valor_pago ?? c.valor ?? 0); A.recebido += v; A.meses[Number(c.pago_em.slice(5, 7)) - 1].recebido += v;
  }
  for (const c of pag) {
    if (c.status !== "pago" || !c.pago_em) continue; const A = de(c.pago_em); if (!A) continue;
    const v = Number(c.valor_pago ?? c.valor ?? 0), cat = cats.get(c.categoria_id), cod = cat ? String(cat.codigo) : "";
    A.pago += v; A.meses[Number(c.pago_em.slice(5, 7)) - 1].pago += v;
    if (cod === "4361") A.juros += v;
    if (!CONTAS_MERCADORIA.has(cod)) A.despesas += v;
    somaEm(A._cta, cat ? `${cat.codigo} · ${cat.nome}` : "sem conta do plano", v);
  }
  const anos = Object.keys(porAno).filter((y) => { const A = porAno[y]; return A.vendas || A.recebido || A.pago; }).sort();
  const hojeY = new Date().getFullYear();
  for (const y of anos) {
    const A = porAno[y];
    A.margemPct = A.vendas ? A.margem / A.vendas : null;
    A.ticket = A.nVendas ? Math.round((A.vendas / A.nVendas) * 100) / 100 : 0;
    A.nClientes = A._cli.size;
    A.mesesNegativos = A.meses.filter((m) => m.vendas > 0 && m.margem < 0).length;
    A.parcial = Number(y) >= hojeY || (inicio && inicio.slice(0, 4) === y && inicio.slice(5, 7) !== "01");
    A.clientes = topo(A._cli); A.cidades = topo(A._cid); A.fornecedores = topo(A._for); A.contas = topo(A._cta, 15); A.vendedores = topo(A._ven);
    for (const k of ["_cli", "_cid", "_for", "_cta", "_ven"]) delete A[k];
  }
  return { anos, porAno, inicio };
}
