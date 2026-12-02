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
  return {
    linha_digitavel: ld ? ld.linha : null, banco: ld ? ld.banco : null, valor, vencimento,
    pagador: pagador.slice(0, 200), doc: doc || "", nosso_numero: nosso ? nosso.replace(/\s+/g, "") : null, avisos,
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
