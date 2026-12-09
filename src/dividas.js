// =====================================================================
// LicitaPro · Financeiro → 💳 Dívidas (09/12/2026, pedido do dono: "plano de pagamento de empréstimos que estão sufocando a empresa").
// Funções puras: simula o pagamento mês a mês com um valor fixo por mês para todas as dívidas.
// Cada mês: juros sobre o saldo → paga o mínimo de cada uma (parcela, ou só os juros) → o que sobra vai para a dívida da vez
// (estratégia). Dívida quitada libera a parcela dela para a próxima ("efeito bola de neve").
// =====================================================================
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

export const TIPOS = { banco: "Banco", pessoa: "Pessoa", imposto: "Parcelamento de imposto", financiamento: "Financiamento", fornecedor: "Fornecedor", outro: "Outro" };

export const ESTRATEGIAS = {
  avalanche: { nome: "Juros mais caros primeiro", dica: "Paga menos juros no total." },
  bola: { nome: "Menor saldo primeiro", dica: "Quita dívidas mais rápido e libera parcelas antes." },
  manual: { nome: "Do meu jeito", dica: "Segue a ordem de prioridade digitada." },
  minimo: { nome: "Só o mínimo", dica: "Paga só a parcela de cada uma (sem extra)." },
};

export const somaMes = (ym, n) => { const [y, m] = String(ym).split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };

/** Pagamento mínimo do mês de uma dívida já com os juros do mês somados ao saldo */
function minimo(d, saldoComJuros, jurosMes) {
  if (saldoComJuros <= 0.005) return 0;
  if (d.so_juros) return Math.min(saldoComJuros, jurosMes);
  const p = Number(d.parcela) || 0;
  if (p > 0) return Math.min(saldoComJuros, p);
  return Math.min(saldoComJuros, jurosMes); // sem parcela informada: pelo menos os juros
}

/** Parcela "cheia" (Price) para quitar saldo em n meses com juros i ao mês */
export function parcelaPrice(saldo, jurosPct, n) {
  const i = (Number(jurosPct) || 0) / 100, s = Number(saldo) || 0;
  if (!n || n <= 0) return null;
  if (i <= 0) return r2(s / n);
  return r2((s * i) / (1 - Math.pow(1 + i, -n)));
}

/** Meses para quitar com parcela fixa (null = nunca: parcela não cobre os juros) */
export function mesesParaQuitar(saldo, jurosPct, parcela) {
  const i = (Number(jurosPct) || 0) / 100, s = Number(saldo) || 0, p = Number(parcela) || 0;
  if (s <= 0) return 0;
  if (p <= 0) return null;
  if (i <= 0) return Math.ceil(s / p);
  if (p <= s * i) return null;
  return Math.ceil(-Math.log(1 - (s * i) / p) / Math.log(1 + i));
}

function ordem(lista, estrategia, saldos) {
  const ativas = lista.filter((d) => saldos.get(d.id) > 0.005);
  const cmp = {
    avalanche: (a, b) => (Number(b.juros_mes) || 0) - (Number(a.juros_mes) || 0) || saldos.get(a.id) - saldos.get(b.id),
    bola: (a, b) => saldos.get(a.id) - saldos.get(b.id) || (Number(b.juros_mes) || 0) - (Number(a.juros_mes) || 0),
    manual: (a, b) => (a.prioridade ?? 999) - (b.prioridade ?? 999) || (Number(b.juros_mes) || 0) - (Number(a.juros_mes) || 0),
  }[estrategia];
  return cmp ? ativas.sort(cmp) : [];
}

/**
 * simular({ dividas, orcamento, estrategia, mesInicial, maxMeses })
 * orcamento = quanto a empresa consegue pôr por mês no total das dívidas (mínimos + extra).
 * Se for menor que a soma dos mínimos, paga os mínimos mesmo assim e marca `falta` no mês.
 */
export function simular({ dividas = [], orcamento = 0, estrategia = "avalanche", mesInicial, maxMeses = 240 }) {
  const lista = dividas.filter((d) => d.ativo !== false && Number(d.saldo) > 0);
  const saldos = new Map(lista.map((d) => [d.id, Number(d.saldo) || 0]));
  const quitacao = new Map();
  const jurosPorDivida = new Map(lista.map((d) => [d.id, 0]));
  const pagoPorDivida = new Map(lista.map((d) => [d.id, 0]));
  const meses = [];
  let totalJuros = 0, totalPago = 0, faltaMax = 0;
  for (let k = 0; k < maxMeses; k++) {
    const vivos = lista.filter((d) => saldos.get(d.id) > 0.005);
    if (!vivos.length) break;
    const ym = somaMes(mesInicial, k);
    const pag = {};
    let jurosMes = 0, gasto = 0;
    const jm = {};
    for (const d of vivos) {
      const j = saldos.get(d.id) * (Number(d.juros_mes) || 0) / 100;
      jm[d.id] = j; jurosMes += j; jurosPorDivida.set(d.id, jurosPorDivida.get(d.id) + j);
      saldos.set(d.id, saldos.get(d.id) + j);
    }
    for (const d of vivos) {
      const m = minimo(d, saldos.get(d.id), jm[d.id]);
      pag[d.id] = m; gasto += m; saldos.set(d.id, saldos.get(d.id) - m);
    }
    let extra = estrategia === "minimo" ? 0 : Math.max(0, (Number(orcamento) || 0) - gasto);
    for (const d of ordem(lista, estrategia, saldos)) {
      if (extra <= 0.005) break;
      const v = Math.min(extra, saldos.get(d.id));
      pag[d.id] = (pag[d.id] || 0) + v; saldos.set(d.id, saldos.get(d.id) - v); extra -= v; gasto += v;
    }
    for (const d of vivos) {
      pagoPorDivida.set(d.id, pagoPorDivida.get(d.id) + (pag[d.id] || 0));
      if (saldos.get(d.id) <= 0.005 && !quitacao.has(d.id)) { saldos.set(d.id, 0); quitacao.set(d.id, ym); }
    }
    const falta = Math.max(0, gasto - (Number(orcamento) || 0));
    faltaMax = Math.max(faltaMax, estrategia === "minimo" ? 0 : falta);
    totalJuros += jurosMes; totalPago += gasto;
    meses.push({ ym, pagamentos: Object.fromEntries(Object.entries(pag).map(([id, v]) => [id, r2(v)])), juros: r2(jurosMes), pago: r2(gasto), falta: r2(falta), saldo: r2([...saldos.values()].reduce((s, v) => s + v, 0)) });
  }
  const restante = r2([...saldos.values()].reduce((s, v) => s + v, 0));
  return {
    meses,
    quitacao: Object.fromEntries(quitacao),
    juros: Object.fromEntries([...jurosPorDivida].map(([k, v]) => [k, r2(v)])),
    pago: Object.fromEntries([...pagoPorDivida].map(([k, v]) => [k, r2(v)])),
    totalJuros: r2(totalJuros), totalPago: r2(totalPago), restante,
    quitaTudo: restante <= 0.01 ? (meses.length ? meses[meses.length - 1].ym : mesInicial) : null,
    nMeses: meses.length, faltaMax: r2(faltaMax),
  };
}

/** Resumo atual: total devido, juros do mês, mínimos e dívidas que só pagam juros (não diminuem) */
export function resumo(dividas = []) {
  const at = dividas.filter((d) => d.ativo !== false && Number(d.saldo) > 0);
  const jurosMes = at.reduce((s, d) => s + (Number(d.saldo) || 0) * (Number(d.juros_mes) || 0) / 100, 0);
  const minimos = at.reduce((s, d) => s + (d.so_juros ? (Number(d.saldo) || 0) * (Number(d.juros_mes) || 0) / 100 : (Number(d.parcela) || 0)), 0);
  const travadas = at.filter((d) => d.so_juros || (Number(d.parcela) > 0 && mesesParaQuitar(d.saldo, d.juros_mes, d.parcela) == null));
  const total = at.reduce((s, d) => s + (Number(d.saldo) || 0), 0);
  const jurosMedio = total ? at.reduce((s, d) => s + (Number(d.saldo) || 0) * (Number(d.juros_mes) || 0), 0) / total : 0;
  return { qtd: at.length, total: r2(total), jurosMes: r2(jurosMes), minimos: r2(minimos), travadas, jurosMedio };
}

/** Compara as estratégias com o mesmo orçamento */
export function comparar({ dividas, orcamento, mesInicial, ordemManual }) {
  const out = {};
  for (const k of Object.keys(ESTRATEGIAS)) {
    if (k === "manual" && !ordemManual) continue;
    out[k] = simular({ dividas, orcamento, estrategia: k, mesInicial });
  }
  return out;
}
