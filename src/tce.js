// Financeiro → 🏦 Conciliação → 🏛 Pagamentos dos órgãos (TCE-MG) — 14/12/2026, pedido do dono ("um botão no sistema
// para lançar os arquivos que podemos baixar manualmente e lá dentro ele lê o que precisamos para fazer as baixas").
// Lê o arquivo "Despesas" do Portal de Dados Abertos do TCE-MG (dadosabertos.tce.mg.gov.br → SICOM), baixado à mão
// (a página tem validação de segurança: a pessoa passa por ela, o LicitaPro nunca tenta contornar):
//   - pacote de TODOS os municípios (SICOM → "Todos Municípios" → Despesas, ~1,2 GB: zip com um zip por município) ou
//   - o arquivo de UM município (SICOM.<ano>.<IBGE7>.despesa.zip, com os CSV dentro).
// O pacote é lido em pedaços direto do arquivo (nunca inteiro na memória) e só os municípios pedidos são abertos.
// Download cortado (sem o fim do zip) também serve: lê os municípios que vieram inteiros e avisa.
// Das tabelas do SICOM usa: notasfiscais (NF emitida pela empresa), liquidacaoNfs (NF → liquidação),
// pagamento (credor = empresa: data, valor, retenção, ordem de pagamento) e movPagamento (banco/agência de onde saiu).
// Tudo puro (sem banco): o arquivo vira [{ ibge, ano, pagamentos: [...] }].
import { inflateSync, unzipSync } from "fflate";

const so = (s) => String(s || "").replace(/\D/g, "");
const NOME_PACOTE = /^SICOM\.(\d{4})\.(\d{7})\.despesa\.zip$/i;
const TABELAS = ["notasfiscais", "liquidacaoNfs", "pagamento", "movPagamento"];
const dataISO = (s) => (/^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
const num = (s) => { const n = Number(String(s || "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(n * 100) / 100;

function texto(bytes) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

/** Linhas de um CSV do SICOM (";" sem aspas) como objetos. `filtro(linha)` descarta antes de separar (rápido). */
export function lerCsv(bytes, filtro) {
  const t = texto(bytes);
  const fim = t.indexOf("\n");
  const cab = t.slice(0, fim < 0 ? t.length : fim).replace(/\r$/, "").split(";");
  const out = [];
  let i = fim + 1;
  while (fim >= 0 && i < t.length) {
    let j = t.indexOf("\n", i); if (j < 0) j = t.length;
    const l = t.slice(i, j).replace(/\r$/, ""); i = j + 1;
    if (!l || (filtro && !filtro(l))) continue;
    let p = l.split(";");
    if (p.length > cab.length) { // ";" dentro da descrição: junta o excesso no campo de texto mais longo do cabeçalho (dsc_…)
      const k = cab.findIndex((c) => c === "dsc_pagamento") >= 0 ? cab.indexOf("dsc_pagamento") : cab.findIndex((c) => c.startsWith("dsc_"));
      const sobra = p.length - cab.length;
      if (k >= 0) p = [...p.slice(0, k), p.slice(k, k + sobra + 1).join(";"), ...p.slice(k + sobra + 1)];
    }
    const o = {}; cab.forEach((c, x) => { o[c] = p[x] ?? ""; }); out.push(o);
  }
  return out;
}

/**
 * Junta as 4 tabelas de um município nos pagamentos à empresa. `csv`: { notasfiscais, liquidacaoNfs, pagamento, movPagamento }
 * (bytes). `cnpjs`: lista de CNPJs (só dígitos) da conta. Devolve [{ seq, orgao, cod_orgao, data, valor, retido, anulado,
 * liquido, ordem, empenho, liquidacao, cnpj, nfs: [{ numero, serie, emissao, valor, chave }], banco, agencia, conta_bancaria, data_ob }].
 */
export function pagamentosDoMunicipio(csv, cnpjs) {
  const tem = (l) => cnpjs.some((c) => l.includes(c));
  const notas = new Map(); // seq_nota_fiscal → nota
  for (const n of csv.notasfiscais ? lerCsv(csv.notasfiscais, tem) : []) {
    if (!cnpjs.includes(so(n.num_doc_emitente))) continue;
    notas.set(n.seq_nota_fiscal, { numero: String(n.num_nota_fiscal || "").replace(/^0+(?=\d)/, ""), serie: n.num_serie_nota_fiscal === "-9" ? "" : n.num_serie_nota_fiscal, emissao: dataISO(n.dat_emissao), valor: num(n.vlr_liquido || n.vlr_bruto), chave: /^\d{44}$/.test(n.cod_chave_nota_fis) ? n.cod_chave_nota_fis : null });
  }
  // No SICOM a tabela liquidacaoNfs liga a NF ao EMPENHO (o seq_liquidacao dela não bate com o do pagamento).
  // Então: NFs do mesmo empenho → a liquidação paga fica com a NF (ou as NFs) de mesmo valor, emitidas até a liquidação.
  const nfsDoEmpenho = new Map(); // seq_empenho → [nota]
  for (const l of csv.liquidacaoNfs ? lerCsv(csv.liquidacaoNfs, tem) : []) {
    const n = notas.get(l.seq_nota_fiscal); if (!n) continue;
    const lista = nfsDoEmpenho.get(l.seq_empenho) || []; if (!lista.includes(n)) lista.push(n); nfsDoEmpenho.set(l.seq_empenho, lista);
  }
  const pags = [];
  for (const p of csv.pagamento ? lerCsv(csv.pagamento, tem) : []) {
    const cnpj = so(p.num_doc_credor);
    if (!cnpjs.includes(cnpj)) continue;
    const valor = num(p.vlr_pag_fonte), retido = num(p.vlr_ret_fonte), anulado = num(p.vlr_anu_fonte);
    pags.push({ seq: p.seq_pagamento, orgao: p.seq_orgao, cod_orgao: p.cod_orgao, data: dataISO(p.dat_pagamento), valor, retido, anulado, liquido: r2(valor - retido - anulado),
      ordem: p.num_ord_pagamento, empenho: p.num_empenho, liquidacao: p.num_liquidacao, cnpj, nfs: [], _emp: p.seq_empenho, _liq: p.seq_liquidacao, _dliq: dataISO(p.dat_liquidacao) });
  }
  ligarNotas(pags, nfsDoEmpenho);
  if (pags.length && csv.movPagamento) {
    const porSeq = new Map(pags.map((p) => [p.seq, p]));
    for (const m of lerCsv(csv.movPagamento, (l) => porSeq.has(l.slice(l.indexOf(";") + 1, l.indexOf(";", l.indexOf(";") + 1))))) {
      const p = porSeq.get(m.seq_pagamento); if (!p || p.banco) continue;
      p.banco = String(m.dsc_inst_financeira || "").replace(/^\d+\s*-\s*/, "").trim() || null;
      p.agencia = so(String(m.dsc_agencia || "").split("-")[0]) || null;
      p.conta_bancaria = m.dsc_conta_bancaria || null;
      p.data_ob = dataISO(m.dat_emissao);
    }
  }
  return pags;
}

/** Subconjunto (até 5 itens) de `lista` cuja soma de valor é `alvo` (±1 centavo); null se não houver. */
function somaExata(lista, alvo, max = 5) {
  const l = lista.slice(0, 18);
  const ir = (i, resto, esc) => {
    if (Math.abs(resto) <= 0.011) return esc;
    if (esc.length >= max || resto < -0.011) return null;
    for (let k = i; k < l.length; k++) { const r = ir(k + 1, r2(resto - l[k].valor), [...esc, l[k]]); if (r) return r; }
    return null;
  };
  return alvo > 0 ? ir(0, alvo, []) : null;
}

/**
 * Põe em cada pagamento as NFs que ele pagou. A liquidação (todos os pagamentos dela somados) fica com a NF do mesmo
 * empenho de mesmo valor (ou as NFs cuja soma dá o valor), emitidas até a data da liquidação; a mais antiga primeiro.
 * Sem valor que feche (pagamento parcial…), a liquidação fica com as NFs ainda livres do empenho em `nfs_possiveis`.
 */
function ligarNotas(pags, nfsDoEmpenho) {
  const porLiq = new Map();
  for (const p of pags) { const l = porLiq.get(p._liq) || []; l.push(p); porLiq.set(p._liq, l); }
  const usadas = new Set();
  const liqs = [...porLiq.values()].sort((a, b) => ((a[0]._dliq || "") < (b[0]._dliq || "") ? -1 : 1));
  const pend = [];
  for (const lp of liqs) {
    const total = r2(lp.reduce((s, p) => s + p.valor, 0));
    const lim = lp[0]._dliq || "9999";
    const livres = (nfsDoEmpenho.get(lp[0]._emp) || []).filter((n) => !usadas.has(n) && (!n.emissao || n.emissao <= lim))
      .sort((a, b) => ((a.emissao || "") < (b.emissao || "") ? -1 : 1));
    const um = livres.find((n) => Math.abs(n.valor - total) <= 0.011);
    const achou = um ? [um] : somaExata(livres, total);
    if (achou) { achou.forEach((n) => usadas.add(n)); lp.forEach((p) => { p.nfs = achou; }); } else pend.push(lp);
  }
  for (const lp of pend) { // parcial ou sem par: mostra as NFs livres do empenho como possíveis
    const livres = (nfsDoEmpenho.get(lp[0]._emp) || []).filter((n) => !usadas.has(n));
    lp.forEach((p) => { p.nfs_possiveis = livres; });
  }
  for (const p of pags) { delete p._emp; delete p._liq; delete p._dliq; }
}

function csvDoZip(bytes) {
  const arq = unzipSync(bytes, { filter: (f) => TABELAS.some((t) => f.name.endsWith(`.${t}.csv`)) });
  const csv = {};
  for (const [nome, b] of Object.entries(arq)) { const t = TABELAS.find((x) => nome.endsWith(`.${x}.csv`)); if (t) csv[t] = b; }
  return csv;
}

const b4 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const b2 = (b, i) => b[i] | (b[i + 1] << 8);
const ler = async (file, ini, fim) => new Uint8Array(await file.slice(ini, Math.min(fim, file.size)).arrayBuffer());
const CAB_SICOM = [0x53, 0x49, 0x43, 0x4f, 0x4d, 0x2e]; // "SICOM."

/** Posição do próximo cabeçalho de município (ou do índice do zip) a partir de `de`; -1 se o arquivo acabar antes. */
async function proximo(file, de) {
  const PED = 16 << 20;
  for (let ini = de; ini < file.size; ini += PED - 64) {
    const b = await ler(file, ini, ini + PED);
    for (let i = b.indexOf(0x50); i >= 0 && i + 40 <= b.length; i = b.indexOf(0x50, i + 1)) {
      if (b[i + 1] !== 0x4b) continue;
      if (b[i + 2] === 1 && b[i + 3] === 2) return ini + i; // índice central: fim dos municípios
      if (b[i + 2] === 3 && b[i + 3] === 4 && CAB_SICOM.every((c, k) => b[i + 30 + k] === c)) return ini + i;
    }
  }
  return -1;
}

/**
 * Lê o arquivo baixado do TCE-MG. `opcoes`: { cnpjs: [dígitos], municipios: Set(IBGE7) | null (todos),
 * progresso(fração, texto) }. Devolve { tipo: 'pacote'|'municipio', ano, cortado, lidos, municipios: [{ ibge, ano, pagamentos }] }.
 */
export async function lerArquivoTCE(file, { cnpjs, municipios = null, progresso = () => {} } = {}) {
  cnpjs = [...new Set((cnpjs || []).map(so).filter((c) => c.length === 14))];
  if (!cnpjs.length) throw new Error("Cadastre o CNPJ da empresa (Ajustes → Empresas) para achar os pagamentos.");
  const ini = await ler(file, 0, 512);
  if (b4(ini, 0) !== 0x04034b50) throw new Error("Não é um arquivo .zip do TCE-MG.");
  const primeiro = new TextDecoder().decode(ini.subarray(30, 30 + b2(ini, 26)));

  if (!NOME_PACOTE.test(primeiro)) { // arquivo de um município: CSVs direto
    const bytes = new Uint8Array(await file.arrayBuffer());
    const nomes = [primeiro]; unzipSync(bytes, { filter: (f) => { nomes.push(f.name); return false; } });
    const m = (nomes.find((n) => /\d{4}\.\d{7}\.despesa\./.test(n)) || file.name).match(/(\d{4})\.(\d{7})\./);
    if (!m) throw new Error("Não achei as tabelas de despesa do SICOM neste arquivo. Baixe a categoria Despesas.");
    const csv = csvDoZip(bytes);
    if (!csv.pagamento) throw new Error("Este arquivo não tem a tabela de pagamentos. Baixe a categoria Despesas.");
    progresso(1, "pronto");
    return { tipo: "municipio", ano: m[1], cortado: false, lidos: 1, municipios: [{ ibge: m[2], ano: m[1], pagamentos: pagamentosDoMunicipio(csv, cnpjs) }] };
  }

  // Pacote com todos os municípios: cabeçalho → dados → próximo cabeçalho (os tamanhos vêm só no fim de cada parte).
  const out = []; let pos = 0, lidos = 0, cortado = false, ano = null;
  while (pos >= 0 && pos < file.size) {
    const h = await ler(file, pos, pos + 30 + 512);
    if (b4(h, 0) !== 0x04034b50) break;
    const flag = b2(h, 6), metodo = b2(h, 8), cs = b4(h, 18), nl = b2(h, 26), el = b2(h, 28);
    const nome = new TextDecoder().decode(h.subarray(30, 30 + nl));
    const dados = pos + 30 + nl + el;
    let fimDados, seguinte;
    if (!(flag & 8) && cs > 0 && cs !== 0xffffffff) { fimDados = dados + cs; seguinte = fimDados; }
    else {
      seguinte = await proximo(file, dados);
      if (seguinte < 0) { cortado = true; break; }
      const t = await ler(file, seguinte - 24, seguinte);
      fimDados = seguinte - (b4(t, 8) === 0x08074b50 ? 16 : b4(t, 0) === 0x08074b50 ? 24 : 12);
    }
    const m = nome.match(NOME_PACOTE);
    if (m) {
      lidos++; ano = ano || m[1];
      progresso(pos / file.size, `${lidos} municípios lidos`);
      if (!municipios || municipios.has(m[2])) {
        const comp = await ler(file, dados, fimDados);
        try {
          const interno = metodo === 8 ? inflateSync(comp) : comp;
          out.push({ ibge: m[2], ano: m[1], pagamentos: pagamentosDoMunicipio(csvDoZip(interno), cnpjs) });
        } catch (e) { out.push({ ibge: m[2], ano: m[1], erro: String(e?.message || e), pagamentos: [] }); }
      }
    }
    if (b4(await ler(file, seguinte, seguinte + 4), 0) !== 0x04034b50) break; // índice central: acabou
    pos = seguinte;
  }
  progresso(1, "pronto");
  return { tipo: "pacote", ano, cortado, lidos, municipios: out };
}

/**
 * Créditos esperados no banco: pagamentos do mesmo órgão no mesmo dia viram um grupo (a prefeitura costuma mandar
 * uma ordem bancária por dia com várias notas). Devolve [{ chave, ibge, orgao, data, liquido, pagamentos, nfs }].
 */
export function gruposDePagamento(pagamentos) {
  const m = new Map();
  for (const p of pagamentos) {
    const k = `${p.ibge}|${p.orgao}|${p.data}`;
    const g = m.get(k) || { chave: k, ibge: p.ibge, municipio: p.municipio, orgao: p.orgao, data: p.data, liquido: 0, pagamentos: [], nfs: [] };
    g.liquido = r2(g.liquido + p.liquido); g.pagamentos.push(p);
    for (const n of p.nfs || []) if (!g.nfs.some((x) => x.numero === n.numero)) g.nfs.push(n);
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => (a.data < b.data ? -1 : 1));
}

const dias = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const numNF = (s) => String(s || "").split(/[^\d]+/).filter(Boolean).map((x) => x.replace(/^0+(?=\d)/, ""));

/** Títulos a receber de uma NF (pelo número; com mais de um, o de valor mais perto). */
export function titulosDaNF(nf, porNF) {
  const l = porNF.get(nf.numero) || [];
  if (l.length <= 1) return l;
  return [...l].sort((a, b) => Math.abs(Number(a.valor) - nf.valor) - Math.abs(Number(b.valor) - nf.valor)).slice(0, 1);
}

export function indicePorNF(rec) {
  const m = new Map();
  for (const t of rec) { if (t.status === "cancelado") continue; for (const n of numNF(t.nota_fiscal)) { const l = m.get(n) || []; l.push(t); m.set(n, l); } }
  return m;
}

/**
 * Casa cada grupo de pagamento do TCE com o extrato e com os títulos. `linhas`: créditos do extrato de todos os bancos
 * (com vinculo_id/extras). Situação de cada grupo:
 *   ok        — as notas estão baixadas e ligadas à linha do extrato que bate com o pagamento;
 *   ligar     — achou a linha do extrato (sem ligação) e as notas estão em aberto/"a confirmar": dá para ligar;
 *   conferir  — notas ou linha ligadas a outra coisa (baixa possivelmente errada);
 *   sem_linha — o extrato não tem crédito com esse valor até 7 dias depois (outro banco, extrato que falta…);
 *   sem_nf    — a nota não está no Financeiro.
 */
export function casarComExtrato(grupos, rec, linhas) {
  const porNF = indicePorNF(rec);
  const porId = new Map(rec.map((t) => [t.id, t]));
  const linhaDoTitulo = new Map();
  for (const l of linhas) if (l.status === "conciliado") for (const id of [l.vinculo_id, ...(l.extras || []).map((e) => e.id)]) if (id) linhaDoTitulo.set(id, l);
  const creditos = linhas.filter((l) => Number(l.valor) > 0 && l.status !== "ignorado");
  const usadas = new Set();
  const avaliar = (g) => {
    const titulos = []; const faltam = [];
    for (const n of g.nfs) { const t = titulosDaNF(n, porNF); if (t.length) titulos.push(...t.filter((x) => !titulos.includes(x))); else faltam.push(n.numero); }
    // linha do extrato: mesmo valor (até 1 centavo), do dia do pagamento até 7 dias depois; prefere a mais perto
    const cand = creditos.filter((l) => !usadas.has(l.id) && Math.abs(Number(l.valor) - g.liquido) <= 0.01 && dias(g.data, l.data) >= -1 && dias(g.data, l.data) <= 7)
      .sort((a, b) => dias(g.data, a.data) - dias(g.data, b.data) || (a.status === "pendente" ? -1 : 1));
    const daNota = titulos.map((t) => linhaDoTitulo.get(t.id)).filter(Boolean);
    const linha = cand.find((l) => daNota.includes(l)) || cand[0] || null;
    const ligadosNaLinha = linha ? new Set([linha.vinculo_id, ...(linha.extras || []).map((e) => e.id)].filter(Boolean)) : new Set();
    // crédito que já está ligado só a notas de fora deste pagamento: pode ser de outro órgão (mesmo valor por acaso);
    // fica por último, depois de tentar as somas do dia
    const fraca = !!linha && titulos.length > 0 && linha.status === "conciliado" && ligadosNaLinha.size > 0 && !titulos.some((t) => ligadosNaLinha.has(t.id));
    let situacao, motivo = "";
    if (!g.nfs.length || (faltam.length && !titulos.length)) { situacao = "sem_nf"; motivo = g.nfs.length ? `NF ${faltam.join(", ")} não está no Financeiro` : "o TCE não ligou nota a este pagamento"; }
    else if (!linha) { situacao = "sem_linha"; motivo = "nenhum crédito com esse valor no extrato até 7 dias depois"; }
    else if (linha.status === "conciliado" && titulos.every((t) => ligadosNaLinha.has(t.id)) && ligadosNaLinha.size === titulos.length) situacao = "ok";
    else if (linha.status === "pendente" && !faltam.length && titulos.every((t) => !linhaDoTitulo.has(t.id) && t.status !== "cancelado")) situacao = "ligar";
    else {
      situacao = "conferir";
      const outras = titulos.filter((t) => linhaDoTitulo.has(t.id) && linhaDoTitulo.get(t.id) !== linha).map((t) => `NF ${t.nota_fiscal} ligada ao crédito de ${linhaDoTitulo.get(t.id).data}`);
      const sobra = [...ligadosNaLinha].filter((id) => !titulos.some((t) => t.id === id)).map((id) => porId.get(id)?.nota_fiscal).filter(Boolean);
      motivo = [...outras, sobra.length ? `o crédito está ligado também a NF ${sobra.join(", ")}` : "", linha.status === "conciliado" && !outras.length && !sobra.length ? "o crédito está ligado a outros títulos" : "", faltam.length ? `NF ${faltam.join(", ")} não está no Financeiro` : ""].filter(Boolean).join("; ") || "títulos já baixados sem ligação com este crédito";
    }
    return { ...g, titulos, faltam, linha, candidatos: cand, situacao, motivo, fraca };
  };
  const reservar = (r) => { if (r.linha) usadas.add(r.linha.id); return r; };
  const firme = (r) => !!r.linha && !r.fraca; // achou o crédito e ele não é de outro órgão
  const aberto = (r) => !r.linha || r.fraca; // ainda vale tentar as somas
  const parte = (g, k, pagamentos) => {
    const nfs = []; for (const p of pagamentos) for (const n of p.nfs || []) if (!nfs.some((x) => x.numero === n.numero)) nfs.push(n);
    return { ...g, chave: `${g.chave}|${k}`, pagamentos, nfs, liquido: r2(pagamentos.reduce((s, p) => s + Number(p.liquido), 0)) };
  };
  const juntar = (lista, f) => { const m = new Map(); for (const x of lista) { const k = f(x); m.set(k, [...(m.get(k) || []), x]); } return [...m.entries()]; };
  const out = [], resto = [], sobra = [];
  // 1) o órgão mandou um crédito só no dia
  for (const g of grupos) { const r = avaliar(g); if (firme(r)) out.push(reservar(r)); else if (g.pagamentos.length === 1) sobra.push(r); else resto.push(g); }
  // 2) um crédito por ordem de pagamento, ou por pagamento
  for (const g of resto) {
    const ordens = juntar(g.pagamentos, (p) => p.ordem || p.seq);
    for (const [k, ps] of ordens.length > 1 ? ordens : [[null, g.pagamentos]]) {
      const s = k == null ? g : parte(g, `op${k}`, ps);
      const r = avaliar(s);
      if (firme(r)) { out.push(reservar(r)); continue; }
      if (ps.length === 1) { sobra.push(r); continue; }
      for (const p of ps) { const r1 = avaliar(parte(s, p.seq, [p])); if (firme(r1)) out.push(reservar(r1)); else sobra.push(r1); }
    }
  }
  // 3) o que sobrou do mesmo município no mesmo dia num crédito só (prefeitura + fundo, por exemplo)
  let fim = [];
  for (const [, lista] of juntar(sobra, (r) => `${r.ibge}|${r.data}`)) {
    if (lista.length > 1) {
      const r = avaliar(parte(lista[0], "cidade", lista.flatMap((x) => x.pagamentos)));
      if (firme(r)) { out.push(reservar(r)); continue; }
    }
    fim.push(...lista);
  }
  // 4) o banco juntou só parte das ordens: notas já ligadas ao mesmo crédito cuja soma dá o valor dele
  const comLinha = juntar(fim.filter((r) => aberto(r) && r.titulos.length && r.titulos.every((t) => linhaDoTitulo.get(t.id) === linhaDoTitulo.get(r.titulos[0].id))), (r) => linhaDoTitulo.get(r.titulos[0].id)?.id);
  for (const [lid, lista] of comLinha) {
    const l = linhas.find((x) => x.id === lid);
    if (!l || usadas.has(lid) || Math.abs(lista.reduce((s, r) => s + r.liquido, 0) - Number(l.valor)) > 0.011) continue;
    const r = avaliar(parte(lista[0], `l${lid}`, lista.flatMap((x) => x.pagamentos)));
    if (firme(r)) { out.push(reservar(r)); fim = fim.filter((x) => !lista.includes(x)); }
  }
  // 5) crédito ainda sem ligação que é a soma de alguns pagamentos do mesmo município (até 7 dias antes)
  for (const l of creditos.filter((x) => x.status === "pendente" && !usadas.has(x.id))) {
    for (const [, lista] of juntar(fim.filter(aberto), (r) => r.ibge)) {
      const perto = lista.filter((r) => dias(r.data, l.data) >= -1 && dias(r.data, l.data) <= 7).map((r) => ({ valor: r.liquido, r }));
      const achou = perto.length > 1 ? somaExata(perto, Number(l.valor), 6) : null;
      if (!achou || achou.length < 2) continue;
      const rs = achou.map((x) => x.r);
      const r = avaliar({ ...parte(rs[0], `s${l.id}`, rs.flatMap((x) => x.pagamentos)), data: rs.map((x) => x.data).sort()[0] });
      if (r.linha?.id === l.id) { out.push(reservar({ ...r, motivo: r.motivo || `soma de ${rs.length} pagamentos` })); fim = fim.filter((x) => !rs.includes(x)); break; }
    }
  }
  // o que sobrou: avalia de novo (o crédito "fraco" pode ter ido para uma soma) e mostra como está
  for (const r of fim) out.push(r.linha && !usadas.has(r.linha.id) && !r.fraca ? reservar(r) : reservar(avaliar(r)));
  return out.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
}
