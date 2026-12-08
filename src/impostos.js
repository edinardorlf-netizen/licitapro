// =====================================================================
// LicitaPro · Financeiro → 🧮 Impostos (07/12/2026, pedido do dono: "projeção de impostos… se o Simples é o melhor").
// Funções puras: Simples Nacional (Anexo I, comércio), Lucro Presumido e Lucro Real, mês a mês.
// É ESTIMATIVA para decidir com o contador: regras simplificadas, sem benefícios específicos, sem FGTS (igual nos 3).
// =====================================================================
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

// Anexo I (LC 123/2006, redação da LC 155/2016): faixa até RBT12, alíquota nominal, parcela a deduzir
// e repartição (IRPJ, CSLL, COFINS, PIS, CPP, ICMS) em fração do imposto.
export const ANEXO_I = [
  { ate: 180000, aliq: 0.04, ded: 0, rep: { irpj: 0.055, csll: 0.035, cofins: 0.1274, pis: 0.0276, cpp: 0.415, icms: 0.34 } },
  { ate: 360000, aliq: 0.073, ded: 5940, rep: { irpj: 0.055, csll: 0.035, cofins: 0.1274, pis: 0.0276, cpp: 0.415, icms: 0.34 } },
  { ate: 720000, aliq: 0.095, ded: 13860, rep: { irpj: 0.055, csll: 0.035, cofins: 0.1274, pis: 0.0276, cpp: 0.42, icms: 0.335 } },
  { ate: 1800000, aliq: 0.107, ded: 22500, rep: { irpj: 0.055, csll: 0.035, cofins: 0.1274, pis: 0.0276, cpp: 0.42, icms: 0.335 } },
  { ate: 3600000, aliq: 0.143, ded: 87300, rep: { irpj: 0.055, csll: 0.035, cofins: 0.1274, pis: 0.0276, cpp: 0.42, icms: 0.335 } },
  { ate: 4800000, aliq: 0.19, ded: 378000, rep: { irpj: 0.135, csll: 0.10, cofins: 0.2827, pis: 0.0613, cpp: 0.421, icms: 0 } },
];
export const SUBLIMITE = 3600000;
export const TETO = 4800000;

// Premissas padrão (a equipe ajusta na tela)
export const PREMISSAS = {
  crescimento: 0,        // % ao mês sobre a média dos 3 últimos meses digitados
  pctMono: 40,           // % da receita com PIS/COFINS monofásico (medicamentos e outros: revenda com alíquota zero)
  pctST: 10,             // % da receita com ICMS já recolhido por substituição tributária
  pctIsentoIcms: 0,      // % da receita com isenção de ICMS (ex.: medicamentos para órgãos públicos, Conv. ICMS 87/02)
  pctCmv: 70,            // custo das mercadorias vendidas, % da receita
  folha: 0,              // salários por mês (R$)
  prolabore: 0,          // pró-labore por mês (R$)
  despesas: 0,           // outras despesas por mês (aluguel, frete, sistemas…) (R$)
  icmsVenda: 18,         // alíquota média do ICMS nas vendas tributadas (%)
  icmsCompra: 12,        // crédito médio do ICMS nas compras tributadas (%)
  ratTerceiros: 7.8,     // RAT + terceiros sobre a folha (%) — fora do Simples
};

/** Simples Nacional, Anexo I, para a receita do mês com o RBT12 dado */
export function simplesMes(receita, rbt12, p) {
  if (rbt12 > TETO) return { fora: true, total: null };
  const base = rbt12 > 0 ? rbt12 : receita * 12;
  const f = ANEXO_I.find((x) => base <= x.ate) || ANEXO_I[ANEXO_I.length - 1];
  const efetiva = base > 0 ? Math.max(0, (base * f.aliq - f.ded) / base) : ANEXO_I[0].aliq;
  const mono = (p.pctMono || 0) / 100, semIcms = Math.min(1, ((p.pctST || 0) + (p.pctIsentoIcms || 0)) / 100);
  const parte = (k) => receita * efetiva * f.rep[k];
  const pisCofins = (parte("pis") + parte("cofins")) * (1 - mono);
  let icmsDas = parte("icms") * (1 - semIcms);
  let icmsFora = 0;
  if (rbt12 > SUBLIMITE) { icmsDas = 0; icmsFora = icmsNormal(receita, p).icms; } // acima do sublimite o ICMS sai do DAS
  const das = parte("irpj") + parte("csll") + parte("cpp") + pisCofins + icmsDas;
  return { fora: false, faixa: ANEXO_I.indexOf(f) + 1, efetiva, das: r2(das), icmsFora: r2(icmsFora), total: r2(das + icmsFora),
    partes: { irpj: r2(parte("irpj")), csll: r2(parte("csll")), cpp: r2(parte("cpp")), pisCofins: r2(pisCofins), icms: r2(icmsDas + icmsFora) } };
}

/** ICMS pelo regime normal: débito nas vendas tributadas − crédito nas compras tributadas */
export function icmsNormal(receita, p) {
  const trib = Math.max(0, 1 - ((p.pctST || 0) + (p.pctIsentoIcms || 0)) / 100);
  const debito = receita * trib * (p.icmsVenda || 0) / 100;
  const credito = receita * (p.pctCmv || 0) / 100 * trib * (p.icmsCompra || 0) / 100;
  return { icms: Math.max(0, debito - credito), debito, credito };
}

const encargosFolha = (p) => (Number(p.folha) || 0) * (0.20 + (p.ratTerceiros || 0) / 100) + (Number(p.prolabore) || 0) * 0.20;

/** Lucro Presumido (comércio): IRPJ 15% sobre 8% da receita (+10% do que passar de R$ 20 mil/mês), CSLL 9% sobre 12%,
 *  PIS 0,65% e COFINS 3% cumulativos (zero no monofásico), ICMS normal e INSS patronal sobre a folha. */
export function presumidoMes(receita, p) {
  const baseIr = receita * 0.08;
  const irpj = baseIr * 0.15 + Math.max(0, baseIr - 20000) * 0.10;
  const csll = receita * 0.12 * 0.09;
  const naoMono = receita * (1 - (p.pctMono || 0) / 100);
  const pisCofins = naoMono * (0.0065 + 0.03);
  const icms = icmsNormal(receita, p).icms;
  const cpp = encargosFolha(p);
  return { total: r2(irpj + csll + pisCofins + icms + cpp), partes: { irpj: r2(irpj), csll: r2(csll), pisCofins: r2(pisCofins), icms: r2(icms), cpp: r2(cpp) } };
}

/** Lucro Real (mensal, simplificado): PIS 1,65% e COFINS 7,6% não cumulativos com crédito nas compras (zero no monofásico),
 *  ICMS normal, INSS patronal, IRPJ 15% (+10% acima de R$ 20 mil/mês) e CSLL 9% sobre o lucro (sem prejuízos acumulados). */
export function realMes(receita, p) {
  const fNaoMono = 1 - (p.pctMono || 0) / 100;
  const cmv = receita * (p.pctCmv || 0) / 100;
  const pisCofins = Math.max(0, receita * fNaoMono * 0.0925 - cmv * fNaoMono * 0.0925);
  const ic = icmsNormal(receita, p);
  const cpp = encargosFolha(p);
  const lucro = receita - pisCofins - ic.icms - (cmv - ic.credito) - (Number(p.folha) || 0) - (Number(p.prolabore) || 0) - cpp - (Number(p.despesas) || 0);
  const irpj = lucro > 0 ? lucro * 0.15 + Math.max(0, lucro - 20000) * 0.10 : 0;
  const csll = lucro > 0 ? lucro * 0.09 : 0;
  return { total: r2(irpj + csll + pisCofins + ic.icms + cpp), lucroAntes: r2(lucro), partes: { irpj: r2(irpj), csll: r2(csll), pisCofins: r2(pisCofins), icms: r2(ic.icms), cpp: r2(cpp) } };
}

/** Meses: 12 anteriores (realizado/digitado) + horizonte de projeção a partir do mês atual.
 *  receitas = { "2026-01": 123 } digitadas; o que falta no passado fica 0; no futuro vem da projeção (salvo digitado). */
export function projetar({ receitas = {}, mesAtual, horizonte = 12, premissas = {} }) {
  const p = { ...PREMISSAS, ...premissas };
  const soma = (ym, n) => { const [y, m] = ym.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const passados = Array.from({ length: 12 }, (_, i) => soma(mesAtual, i - 12));
  const futuros = Array.from({ length: horizonte }, (_, i) => soma(mesAtual, i));
  const val = (ym) => (receitas[ym] != null && receitas[ym] !== "" ? Number(receitas[ym]) || 0 : null);
  const ult3 = passados.slice(-3).map(val).filter((v) => v != null && v > 0);
  const media = ult3.length ? ult3.reduce((s, v) => s + v, 0) / ult3.length : 0;
  const serie = new Map();
  passados.forEach((ym) => serie.set(ym, { ym, receita: val(ym) ?? 0, projetado: false, digitado: val(ym) != null }));
  futuros.forEach((ym, i) => {
    const d = val(ym);
    serie.set(ym, { ym, receita: d != null ? d : r2(media * Math.pow(1 + (p.crescimento || 0) / 100, i + 1)), projetado: true, digitado: d != null });
  });
  const todos = [...passados, ...futuros];
  const linhas = futuros.map((ym) => {
    const idx = todos.indexOf(ym);
    const rbt12 = todos.slice(Math.max(0, idx - 12), idx).reduce((s, k) => s + serie.get(k).receita, 0);
    const receita = serie.get(ym).receita;
    return { ...serie.get(ym), rbt12: r2(rbt12), simples: simplesMes(receita, rbt12, p), presumido: presumidoMes(receita, p), real: realMes(receita, p) };
  });
  const tot = (k) => (linhas.some((l) => l[k].total == null) ? null : r2(linhas.reduce((s, l) => s + l[k].total, 0)));
  const receitaTotal = r2(linhas.reduce((s, l) => s + l.receita, 0));
  const totais = { simples: tot("simples"), presumido: tot("presumido"), real: tot("real") };
  const opcoes = Object.entries(totais).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1]);
  const passaSub = linhas.find((l) => l.rbt12 > SUBLIMITE);
  const passaTeto = linhas.find((l) => l.rbt12 > TETO);
  return { p, passados: passados.map((k) => serie.get(k)), linhas, receitaTotal, totais, melhor: opcoes[0] ? opcoes[0][0] : null, media: r2(media),
    rbt12Atual: linhas[0] ? linhas[0].rbt12 : 0, passaSub: passaSub ? passaSub.ym : null, passaTeto: passaTeto ? passaTeto.ym : null };
}
