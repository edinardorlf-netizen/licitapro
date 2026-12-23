// =====================================================================
// LicitaPro · Financeiro → 🏦 Conciliação bancária (09/12/2026, pedido do dono).
// Lê o extrato do banco (OFX ou CSV) no navegador e sugere o par de cada lançamento em
// A pagar (saídas) / A receber (entradas). Leitura adaptada do LojaPro (src/dados/conciliacao.js).
// Funções puras, sem banco, para poder testar.
// =====================================================================

const c2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const sem = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const limpar = (t) => String(t || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

/** Decodifica o arquivo: OFX de banco brasileiro costuma vir em Windows-1252. */
export function decodificar(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const inicio = new TextDecoder("latin1").decode(u8.slice(0, 600));
  if (/CHARSET:\s*(1252|ISO-?8859)/i.test(inicio) || /encoding="(windows-1252|iso-8859-1)"/i.test(inicio)) return new TextDecoder("windows-1252").decode(u8);
  const utf = new TextDecoder("utf-8").decode(u8);
  return utf.includes("�") ? new TextDecoder("windows-1252").decode(u8) : utf;
}

/** Número em qualquer formato: "1.234,56", "-1234.56", "R$ 12,00", "(12,00)", "12,00 D" */
export function lerValor(txt) {
  let s = String(txt ?? "").trim();
  if (!s) return NaN;
  const negativo = /^\(.*\)$/.test(s) || /^-/.test(s.replace(/R\$\s*/i, "")) || /-$/.test(s) || /\bD$/i.test(s);
  s = s.replace(/[^\d.,]/g, "");
  const uv = s.lastIndexOf(","), up = s.lastIndexOf(".");
  if (uv > up) s = s.replace(/\./g, "").replace(",", ".");
  else if (up > uv && uv >= 0) s = s.replace(/,/g, "");
  else if (up >= 0 && s.split(".").length > 2) s = s.replace(/\./g, "");
  const v = parseFloat(s);
  return Number.isNaN(v) ? NaN : negativo ? -v : v;
}

/** "dd/mm/aaaa", "dd/mm/aa", "aaaa-mm-dd" ou "aaaammdd…" → "aaaa-mm-dd" */
export function lerData(txt) {
  const s = String(txt ?? "").trim();
  let m = s.match(/^(\d{4})(\d{2})(\d{2})/) || s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return "";
}

export function lerOFX(texto) {
  const campo = (b, nome) => { const m = b.match(new RegExp(`<${nome}>([^<\\r\\n]*)`, "i")); return m ? m[1].trim() : ""; };
  const linhas = [];
  for (const b0 of texto.split(/<STMTTRN>/i).slice(1)) {
    const b = b0.split(/<\/STMTTRN>/i)[0];
    const valor = lerValor(campo(b, "TRNAMT"));
    const data = lerData(campo(b, "DTPOSTED"));
    if (!data || Number.isNaN(valor) || valor === 0) continue;
    const memo = limpar(campo(b, "MEMO")), nome = limpar(campo(b, "NAME"));
    const descricao = [nome, memo].filter(Boolean).filter((x, i, l) => l.indexOf(x) === i).join(" · ") || limpar(campo(b, "TRNTYPE"));
    linhas.push({ data, valor: c2(valor), descricao: descricao.slice(0, 200), fitid: campo(b, "FITID").slice(0, 80) });
  }
  // dados da conta (para avisar se o extrato é de outro banco)
  const conta = { banco: campo(texto, "BANKID"), agencia: campo(texto, "BRANCHID"), numero: campo(texto, "ACCTID"), saldo: lerValor(campo(texto.split(/<LEDGERBAL>/i)[1] || "", "BALAMT")) };
  return { linhas, conta };
}

function separarCSV(linha, sep) {
  const out = []; let atual = "", aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (ch === '"') { if (aspas && linha[i + 1] === '"') { atual += '"'; i++; } else aspas = !aspas; }
    else if (ch === sep && !aspas) { out.push(atual); atual = ""; } else atual += ch;
  }
  out.push(atual);
  return out.map((x) => x.trim());
}

export function lerCSV(texto) {
  const brutas = texto.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (brutas.length < 2) return [];
  let iCab = brutas.findIndex((l) => /data/.test(sem(l)) && /(valor|credito|debito|entrada|saida)/.test(sem(l)));
  if (iCab < 0) iCab = 0;
  const cabBruto = brutas[iCab];
  const sep = [";", ",", "\t"].sort((a, b) => cabBruto.split(b).length - cabBruto.split(a).length)[0];
  const cab = separarCSV(cabBruto, sep).map(sem);
  const acha = (...nomes) => cab.findIndex((c) => nomes.some((n) => c.includes(n)));
  const iData = acha("data");
  const iDesc = acha("descri", "historico", "lancamento", "titulo", "detalhe", "estabelecimento", "memo");
  const iValor = cab.findIndex((c) => c === "valor" || (c.startsWith("valor") && !c.includes("saldo")));
  const iCred = acha("credito", "entrada"), iDeb = acha("debito", "saida");
  const iId = acha("identificador", "id transacao", "documento", "fitid");
  if (iData < 0 || (iValor < 0 && iCred < 0 && iDeb < 0)) throw new Error("Não achei as colunas de data e valor neste arquivo CSV.");
  const linhas = [];
  for (const l of brutas.slice(iCab + 1)) {
    const c = separarCSV(l, sep);
    const data = lerData(c[iData]);
    if (!data) continue;
    let valor;
    if (iValor >= 0 && c[iValor] !== undefined && c[iValor] !== "") valor = lerValor(c[iValor]);
    else {
      const cr = iCred >= 0 ? lerValor(c[iCred]) : NaN, db = iDeb >= 0 ? lerValor(c[iDeb]) : NaN;
      valor = (Number.isNaN(cr) ? 0 : Math.abs(cr)) - (Number.isNaN(db) ? 0 : Math.abs(db));
    }
    if (Number.isNaN(valor) || valor === 0) continue;
    if (/saldo/.test(sem(c[iDesc] || ""))) continue; // linhas "SALDO DO DIA" de alguns bancos
    const descricao = limpar(iDesc >= 0 ? c[iDesc] : c.filter((_, k) => k !== iData && k !== iValor).join(" ")).slice(0, 200);
    linhas.push({ data, valor: c2(valor), descricao: descricao || "(sem descrição)", fitid: iId >= 0 ? String(c[iId] || "").slice(0, 80) : "" });
  }
  return linhas;
}

/** Lê o extrato pelo conteúdo: { formato, linhas, conta? } */
export function lerExtrato(nomeArquivo, texto) {
  if (/<OFX>|OFXHEADER|<STMTTRN>/i.test(texto)) { const r = lerOFX(texto); return { formato: "OFX", ...r }; }
  if (/\.ofx$/i.test(nomeArquivo)) throw new Error("Arquivo OFX sem lançamentos.");
  return { formato: "CSV", linhas: lerCSV(texto) };
}

/** Chave estável de cada linha (FITID; sem ele, data|valor|descrição#n). Reenviar o extrato não duplica. */
export function chavesDasLinhas(linhas) {
  const vistos = {};
  return linhas.map((l) => {
    const base = l.fitid ? `F:${l.fitid}` : `${l.data}|${c2(l.valor).toFixed(2)}|${sem(l.descricao).replace(/\s+/g, " ")}`;
    vistos[base] = (vistos[base] || 0) + 1; // dois lançamentos iguais no mesmo dia
    return vistos[base] > 1 ? `${base}#${vistos[base]}` : base;
  });
}

// ---------------------------------------------------------------------
// Sugestões de par
// ---------------------------------------------------------------------
const dias = (a, b) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000);
const PALAVRAS_VAZIAS = new Set("ltda me epp eireli sa s/a s.a cia comercio de da do das dos e com pix ted doc pagto pagamento pag transf transferencia boleto titulo recebido enviado receb env credito debito compra cobranca liquidacao prefeitura municipal municipio fundo saude fundacao secretaria hospital estado minas gerais distribuidora industria produtos hospitalares hospitalar medicos medica brasil importadora".split(" "));
const palavras = (t) => sem(t).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !PALAVRAS_VAZIAS.has(w) && !/^\d+$/.test(w));
const digitos = (t) => String(t || "").replace(/\D/g, "");

/** 0..1: quanto do nome do título aparece no texto do banco (ou o CNPJ/CPF). */
export function nomeBate(descricaoBanco, nome, doc) {
  const d = digitos(doc);
  if (d.length >= 11 && digitos(descricaoBanco).includes(d.slice(0, 8))) return 1;
  const ps = palavras(nome);
  if (!ps.length) return 0;
  const banco = new Set(palavras(descricaoBanco));
  return ps.filter((p) => banco.has(p) || [...banco].some((b) => b.length >= 4 && (b.startsWith(p) || p.startsWith(b)))).length / ps.length;
}

/**
 * Possíveis pares de uma linha do extrato, do mais provável para o menos.
 * Saída (valor < 0) → fin_pagar; entrada → fin_receber.
 *   - em aberto: mesmo valor (ou até 5% de diferença = juros/desconto), vencimento até 15 dias de distância;
 *     com o nome batendo e o mesmo valor, aceita pagamento atrasado (a receber: órgão público paga até 150 dias
 *     depois; a pagar: até 60) ou adiantado (40 / 20 dias) — certeza pela soma: valor + nome;
 *   - "a confirmar" já pago (Ouro Web): como em aberto, usando a data de pagamento do ERP;
 *   - já pago sem extrato: mesmo valor pago, pago até 5 dias de distância, mesmo banco ou sem banco.
 * `usados`: ids de títulos já ligados a outra linha (não sugere de novo).
 */
export function sugerir(linha, { pagar = [], receber = [] }, bancoId, usados = new Set()) {
  const saida = linha.valor < 0;
  const lista = saida ? pagar : receber;
  const v = Math.abs(linha.valor);
  const out = [];
  for (const t of lista) {
    if (usados.has(t.id) || t.status === "cancelado") continue;
    if (String(t.documento || "").startsWith("JUROS:")) continue; // juros ligados a um título: saem junto com ele
    const nome = saida ? t.fornecedor_nome : t.cliente_nome;
    const doc = saida ? t.fornecedor_doc : t.cliente_doc;
    const nb = nomeBate(linha.descricao, nome, doc);
    let pontos, motivo = [];
    // "a confirmar" (Ouro Web) já pago: a data do ERP não é comprovante — trata como em aberto, pela data que o ERP deu
    const erpPago = t.status === "pago" && t.conferir;
    if (t.status === "aberto" || erpPago) {
      const ref = erpPago ? t.pago_em || t.vencimento : t.vencimento;
      const dif = Math.abs(Number(t.valor) - v);
      const igual = dif < 0.005, perto = dif <= Math.max(0.05, Number(t.valor) * 0.05);
      const atraso = dias(linha.data, ref), dd = Math.abs(atraso);
      const longe = igual && nb >= 0.5 && (saida ? atraso >= -20 && atraso <= 60 : atraso >= -40 && atraso <= 150);
      if (!(igual || (perto && nb >= 0.5)) || (dd > 15 && !longe)) continue;
      pontos = (igual ? 60 : 30) + Math.max(0, 25 - dd * 2) + nb * 30;
      motivo.push(igual ? "mesmo valor" : `valor ${Number(t.valor) > v ? "menor" : "maior"} (${(v - Number(t.valor)).toFixed(2).replace(".", ",")})`);
      motivo.push(erpPago ? `Sistema de gestão diz ${saida ? "pago" : "recebido"} ${dd === 0 ? "no dia" : `${dd} dia(s) ${ref > linha.data ? "depois" : "antes"}`}`
        : dd === 0 ? "vence no dia" : `vence ${dd} dia(s) ${t.vencimento > linha.data ? "depois" : "antes"}`);
    } else if (t.status === "pago") {
      if (t.banco_id && bancoId && t.banco_id !== bancoId) continue;
      const pago = Number(t.valor_pago ?? t.valor);
      const dd = t.pago_em ? Math.abs(dias(linha.data, t.pago_em)) : 99;
      if (Math.abs(pago - v) >= 0.005 || dd > 5) continue;
      pontos = 55 + Math.max(0, 25 - dd * 4) + nb * 30;
      motivo.push("já marcado como pago", dd === 0 ? "no mesmo dia" : `${dd} dia(s) de diferença`);
    } else continue;
    if (nb >= 0.5) motivo.push("nome bate");
    out.push({ tipo: saida ? "pagar" : "receber", titulo: t, nome, pontos: Math.round(pontos), motivo: motivo.join(" · "), certeza: pontos >= 90 ? "alta" : pontos >= 70 ? "media" : "baixa" });
  }
  return out.sort((a, b) => b.pontos - a.pontos).slice(0, 4);
}

/** Uma sugestão por linha, sem usar o mesmo título duas vezes (as mais certas primeiro). */
export function sugerirTodas(linhas, titulos, bancoId, usados = new Set()) {
  const pend = linhas.filter((l) => l.status === "pendente");
  const cand = pend.map((l) => ({ l, s: sugerir(l, titulos, bancoId, usados) }));
  const melhor = new Map();
  const tomados = new Set(usados);
  const pares = cand.flatMap(({ l, s }) => s.map((x) => ({ l, x }))).sort((a, b) => b.x.pontos - a.x.pontos);
  for (const { l, x } of pares) {
    if (melhor.has(l.id) || tomados.has(x.titulo.id)) continue;
    melhor.set(l.id, x); tomados.add(x.titulo.id);
  }
  const todas = new Map(cand.map(({ l, s }) => [l.id, s]));
  return { melhor, todas };
}

/** Conta do plano provável pelo texto do banco (a pessoa confere). Devolve o id da categoria ou null. */
const PISTAS = [
  [/tarifa|cesta de servi|manutencao de conta|anuidade|pacote de servi/, /TARIFAS BANCARIAS/],
  [/\biof\b/, /^IOF$/],
  [/juros|mora|encargo/, /JUROS DE MORA|JUROS E COMISS/],
  [/energia|cemig|\bluz\b/, /ENERGIA ELETRICA/],
  [/copasa|saneamento|agua/, /AGUA E ESGOTO/],
  [/internet|fibra/, /^INTERNET$/],
  [/\bvivo\b|\bclaro\b|\btim\b|telefon/, /TELEFONE MOVEL/],
  [/fgts/, /^FGTS$/],
  [/inss|\bgps\b/, /^INSS/],
  [/salario|folha/, /SALARIO E ORDENADOS/],
  [/contab/, /CONTABILIDADE TERCEIRIZADA/],
  [/posto|combust|gasolina|diesel/, /COMBUSTIVEIS/],
  [/aluguel/, /ALUGUEL DE IMOVEIS/],
];
export function adivinharCategoria(descricao, valor, cats) {
  const t = sem(descricao);
  const tipo = valor < 0 ? "pagar" : "receber";
  const ok = (c) => c.ativo !== false && (c.tipo === tipo || c.tipo === "ambos");
  for (const [re, nome] of PISTAS) {
    if (!re.test(t)) continue;
    const c = cats.find((x) => ok(x) && nome.test(sem(x.nome).toUpperCase()));
    if (c) return c.id;
  }
  return null;
}

/** Nome provável do fornecedor/cliente a partir do texto do banco (tira "PIX ENVIADO", datas, números). */
export function nomeDoBanco(descricao) {
  const partes = String(descricao || "").split(" · ");
  const base = partes.find((p) => palavras(p).length) || partes[0] || "";
  return base.replace(/\b(pix|ted|doc|pagto|pagamento|pag|transf(erencia)?|enviad[oa]|recebid[oa]|boleto|titulo|compra|cartao|debito|credito)\b/gi, " ")
    .replace(/\d{2}\/\d{2}(\/\d{2,4})?/g, " ").replace(/[*\-–:]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || String(descricao || "").slice(0, 120);
}

/** Resumo de um conjunto de linhas */
export function resumoExtrato(linhas) {
  const r = { entradas: 0, saidas: 0, pendentes: 0, valorPendente: 0, conciliadas: 0, ignoradas: 0 };
  for (const l of linhas) {
    const v = Number(l.valor);
    if (v > 0) r.entradas += v; else r.saidas -= v;
    if (l.status === "pendente") { r.pendentes++; r.valorPendente += Math.abs(v); }
    else if (l.status === "ignorado") r.ignoradas++; else r.conciliadas++;
  }
  for (const k of ["entradas", "saidas", "valorPendente"]) r[k] = c2(r[k]);
  return r;
}

// ---------------------------------------------------------------------
// CNPJ no texto do banco → quem pagou (Receita), 14/12/2026, pedido do dono.
// Órgão paga pelo Fundo Municipal de Saúde e o banco escreve "FUNDO MUNICIPAL DE" + CNPJ, sem a cidade.
// A Conciliação consulta o CNPJ na Receita (minhareceita.org, público) e junta razão social, fantasia e cidade ao texto
// usado na sugestão — assim o nome do cliente bate.
// ---------------------------------------------------------------------
/** CNPJs (14 números, com ou sem pontuação) que aparecem no texto. CPF com zeros na frente fica de fora. */
export function cnpjsNoTexto(t) {
  const out = [];
  for (const m of String(t || "").matchAll(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g)) {
    const d = m[0].replace(/\D/g, "");
    if (d.length === 14 && !d.startsWith("000") && !out.includes(d)) out.push(d);
  }
  return out;
}

/** Texto extra de uma linha a partir das consultas já feitas (Map cnpj → { nome, fantasia, cidade, uf, publico } | null). */
export function textoReceita(descricao, receita) {
  // a cidade só conta para órgão público (natureza 1xxx): empresa privada já se acha pelo nome, e a cidade dela confundiria
  return cnpjsNoTexto(descricao).map((c) => receita.get(c)).filter(Boolean).map((r) => [r.nome, r.fantasia, r.publico ? r.cidade : ""].filter(Boolean).join(" ")).join(" ");
}

/** Linhas com o texto da Receita somado à descrição (só para sugerir; a descrição gravada não muda). */
export const comReceita = (linhas, receita) => linhas.map((l) => { const x = textoReceita(l.descricao, receita); return x ? { ...l, descricao: `${l.descricao} ${x}` } : l; });

// ---------------------------------------------------------------------
// Origens conhecidas (tabela fin_origens), 14/12/2026, pedido do dono: cada linha confirmada ensina quem está
// por trás da origem do dinheiro; da próxima vez a sugestão já sabe o nome.
// ---------------------------------------------------------------------
/** Código IBGE de 6 números com a UF ao lado ("MG 316110", "316110MG"): o banco escreve assim nos repasses dos fundos. */
export function ibgeNoTexto(t) {
  const out = [];
  for (const m of String(t || "").matchAll(/\b([A-Z]{2})\s?(\d{6})\b|\b(\d{6})([A-Z]{2})\b/g)) {
    const uf = m[1] || m[4], cod = m[2] || m[3];
    if (/^[1-5]/.test(cod) && !out.some((x) => x.cod === cod)) out.push({ uf, cod });
  }
  return out;
}

/** Chaves de origem de uma linha do extrato, da mais forte para a mais fraca. */
export function origensDe(descricao) {
  const t = String(descricao || "");
  const ch = [];
  for (const c of cnpjsNoTexto(t)) ch.push(`cnpj:${c}`);
  for (const m of t.matchAll(/\*{3}\.?(\d{3})\.?(\d{3})-?\*{2}/g)) ch.push(`cpf:***${m[1]}${m[2]}**`);
  for (const m of t.matchAll(/\b(\d{3})\s(\d{4,5})\s\d{11,14}\b/g)) ch.push(`ag:${m[1]}-${m[2]}`);
  for (const x of ibgeNoTexto(t)) ch.push(`ibge:${x.cod}`);
  const resto = sem(t.replace(/^[^-]*?\s-\s/, "").replace(/DOC\.?:.*$/i, "").replace(/\d{2}\/\d{2}(\/\d{2,4})?/g, " ").replace(/\d{2}:\d{2}/g, " "))
    .replace(/[^a-z ]/g, " ").replace(/\b(pix|recebimento|recebido|pagamento|transferencia|rem|ted|credito|em|conta)\b/g, " ").replace(/\s+/g, " ").trim();
  // o texto só vale quando não há nada mais firme (CNPJ, CPF, agência, IBGE): "FMS EMENDA" sozinho serve a várias cidades
  if (!ch.length && resto.replace(/ /g, "").length >= 5) ch.push(`txt:${resto}`);
  return [...new Set(ch)];
}

/** Origem conhecida e não ambígua de uma linha (Map "tipo|chave" → linha de fin_origens), ou null. */
export function origemConhecida(linha, origens) {
  const tipo = linha.valor < 0 ? "pagar" : "receber";
  for (const c of origensDe(linha.descricao)) { const o = origens.get(`${tipo}|${c}`); if (o && !o.ambiguo) return { ...o, chave: c }; }
  return null;
}

/** Linhas com o nome já aprendido (e a cidade do código IBGE, se a lista da UF estiver carregada) somados ao texto da sugestão. */
export function comOrigens(linhas, origens, ibge = new Map()) {
  return linhas.map((l) => {
    const o = origemConhecida(l, origens);
    const cid = ibgeNoTexto(l.descricao).map((x) => ibge.get(x.cod)).filter(Boolean).join(" ");
    const extra = [o && o.nome, o && o.doc, cid].filter(Boolean).join(" ");
    return extra ? { ...l, descricao: `${l.descricao} ${extra}` } : l;
  });
}
