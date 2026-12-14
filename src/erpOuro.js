// Leitura dos relatórios "Posição do Contas a Receber" e "Posição do Contas a Pagar" do Ouro Web
// (Relatórios Gerais → Financeiros → exportar para Excel). Funções puras: recebem as linhas da planilha
// (listas de células) e devolvem os títulos. Quem grava é o Financeiro (➕ Lançar → Importar do Ouro Web).
//
// Formato visto em 14/12/2026: linha de cabeçalho com NomeEmpresa, DataCadastro, NúmeroDocumento,
// DataVencimento, ValorDocumento (+ Histórico no a receber; ValorJuros no a pagar). Depois vêm blocos:
// linha do cliente/fornecedor (nome, endereço, cidade) e as linhas dos títulos dele. No a pagar há ainda
// uma linha só com a cidade (1ª coluna) antes de cada grupo.

const sem = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const c2 = (v) => Math.round(Number(v) * 100) / 100;

/** Data da célula (Date, ISO, número de série do Excel ou dd/mm/aaaa) → "aaaa-mm-dd". */
export function dataCelula(v) {
  if (v == null || v === "") return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "number" || /^\d{5}(\.\d+)?$/.test(String(v))) {
    const n = Math.floor(Number(v));
    if (n < 20000 || n > 80000) return null;
    return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

/** Valor da célula (número ou "1.234,56") → número. */
export function valorCelula(v) {
  if (typeof v === "number") return v;
  const s = String(v ?? "").trim();
  if (!s) return NaN;
  return Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s);
}

// Órgão público → origem "licitacao" (o resto é venda privada).
const PUBLICO = /municip|prefeit|fundo |fundacao municipal|secretar|consorcio|camara|estado d|autarquia|saae|instituto|hospital municipal|servico autonomo/;
export const ehPublico = (nome) => PUBLICO.test(sem(nome));

/**
 * Lê as linhas da planilha. Devolve { tipo: 'receber'|'pagar', titulos, ignorados } ou lança erro.
 * Cada título: { nome, cidade, uf, emissao, documento, historico, vencimento, valor }.
 * `ignorados`: linhas de "Previsão" (não são títulos de verdade).
 */
export function lerPosicaoOuro(rows, nomeArquivo = "") {
  const iCab = rows.findIndex((r) => r && r.some((c) => sem(c) === "nomeempresa") && r.some((c) => sem(c) === "datavencimento"));
  if (iCab < 0) throw new Error(`"${nomeArquivo}" não parece o relatório "Posição do Contas a Receber/Pagar" do Ouro Web exportado em Excel.`);
  const cab = rows[iCab].map(sem);
  const col = (n) => cab.findIndex((c) => c === n);
  const iNome = col("nomeempresa"), iCid = col("cidade"), iUf = col("estado"), iCad = col("datacadastro"), iDoc = col("numerodocumento");
  const iHist = col("historico"), iVenc = col("datavencimento"), iValor = col("valordocumento");
  if (iNome < 0 || iVenc < 0 || iValor < 0 || iDoc < 0) throw new Error(`"${nomeArquivo}": faltam colunas (NomeEmpresa, NúmeroDocumento, DataVencimento, ValorDocumento).`);
  const tituloPlan = sem(rows.slice(0, iCab).flat().join(" ") + " " + nomeArquivo);
  const tipo = cab.includes("valorjuros") || /pagar/.test(tituloPlan) && !/receber/.test(tituloPlan) ? "pagar" : "receber";
  const titulos = [], ignorados = [];
  let parte = null, cidadeGrupo = "";
  for (const r of rows.slice(iCab + 1)) {
    if (!r || !r.some((c) => c != null && String(c).trim() !== "")) continue;
    const venc = dataCelula(r[iVenc]), valor = valorCelula(r[iValor]);
    if (venc && !Number.isNaN(valor)) {
      if (!parte) continue;
      const doc = String(r[iDoc] ?? "").trim();
      const hist = iHist >= 0 ? String(r[iHist] ?? "").replace(/\s+/g, " ").trim() : "";
      const t = { nome: parte.nome, cidade: parte.cidade, uf: parte.uf, emissao: dataCelula(r[iCad]), documento: doc, historico: hist, vencimento: venc, valor: c2(valor) };
      if (/^previs/i.test(hist)) ignorados.push(t);
      else if (t.valor > 0) titulos.push(t);
      continue;
    }
    const nome = String(r[iNome] ?? "").replace(/\s+/g, " ").trim();
    if (nome) { parte = { nome, cidade: String((iCid >= 0 ? r[iCid] : "") || cidadeGrupo || "").trim(), uf: String((iUf >= 0 ? r[iUf] : "") || "").trim() }; continue; }
    const primeira = String(r[0] ?? "").trim();
    if (primeira && r.filter((c) => c != null && String(c).trim() !== "").length === 1) cidadeGrupo = primeira; // a pagar: linha da cidade
  }
  if (!titulos.length) throw new Error(`"${nomeArquivo}": nenhum título encontrado.`);
  return { tipo, titulos, ignorados };
}

/** Chave para não lançar duas vezes: nome + documento (o documento do Ouro Web já traz a parcela, ex. 2536/1NFEEM). */
export const chaveOuro = (nome, documento) => `${sem(nome).replace(/\s+/g, " ")}|${sem(documento)}`;

/** Compra de mercadoria no Ouro Web = documento terminado em COEM (nota de compra). */
export const ehCompraOuro = (documento) => /COEM$/i.test(String(documento || "").trim());

/**
 * "Analítico de contas pagas e a pagar no período" (Financeiros → Financeiro_ContasPagas_Pagar_Período_Analítico),
 * exportado com Contas Pagas, Contas Recebidas ou Contas a Pagar. Devolve { tipo: 'pagas'|'recebidas'|'a_pagar', linhas }.
 * Cada linha: { nome, valor, documento, conta, pago_em, historico }.
 */
export function lerAnaliticoOuro(rows, nomeArquivo = "") {
  const iCab = rows.findIndex((r) => r && r.some((c) => sem(c) === "datapagamento") && r.some((c) => sem(c) === "descricaoconta"));
  if (iCab < 0) throw new Error(`"${nomeArquivo}" não é o relatório Analítico de contas pagas e a pagar.`);
  const cab = rows[iCab].map(sem);
  const col = (n) => cab.findIndex((c) => c === n);
  const iNome = col("nomeempresa"), iPago = col("texto163"), iAPagar = col("texto162"), iDoc = col("numerodocumento");
  const iConta = col("descricaoconta"), iData = col("datapagamento"), iHist = col("historico");
  const filtro = sem(rows.slice(0, iCab).flat().join(" "));
  const tipo = /contas recebidas/.test(filtro) ? "recebidas" : /contas pagas/.test(filtro) ? "pagas" : /contas a pagar/.test(filtro) ? "a_pagar" : /contas a receber/.test(filtro) ? "a_receber" : null;
  if (!tipo) throw new Error(`"${nomeArquivo}": não sei se é de contas pagas, recebidas ou a pagar.`);
  const linhas = [];
  for (const r of rows.slice(iCab + 1)) {
    if (!r) continue;
    const nome = String(r[iNome] ?? "").replace(/\s+/g, " ").trim();
    if (!nome) continue;
    const pago = Math.abs(valorCelula(r[iPago])), aPagar = Math.abs(valorCelula(r[iAPagar]));
    const valor = c2((tipo === "pagas" || tipo === "recebidas") ? pago : aPagar);
    if (!(valor > 0)) continue;
    linhas.push({ nome, valor, documento: String(r[iDoc] ?? "").trim(), conta: String(r[iConta] ?? "").trim(), pago_em: dataCelula(r[iData]), historico: iHist >= 0 ? String(r[iHist] ?? "").replace(/\s+/g, " ").trim() : "" });
  }
  if (!linhas.length) throw new Error(`"${nomeArquivo}": nenhuma linha encontrada.`);
  return { tipo, linhas };
}

/** Relatório de Clientes/Fornecedores (Cadastro → Agrupado por Estado): { tipo: 'cadastro', docs: Map(nome normalizado → CNPJ/CPF só dígitos) }. */
export function lerCadastroOuro(rows, nomeArquivo = "") {
  const iCab = rows.findIndex((r) => r && r.some((c) => sem(c) === "razao social") && r.some((c) => sem(c) === "cgc"));
  if (iCab < 0) throw new Error(`"${nomeArquivo}" não é o relatório de Clientes/Fornecedores.`);
  const cab = rows[iCab].map(sem);
  const iNome = cab.indexOf("razao social"), iDoc = cab.indexOf("cgc");
  const docs = new Map();
  for (const r of rows.slice(iCab + 1)) {
    const nome = String(r?.[iNome] ?? "").trim(), doc = String(r?.[iDoc] ?? "").replace(/\D/g, "");
    if (nome && (doc.length === 11 || doc.length === 14)) docs.set(nomeChave(nome), doc);
  }
  if (!docs.size) throw new Error(`"${nomeArquivo}": nenhum CNPJ encontrado.`);
  return { tipo: "cadastro", docs };
}

/** Nome para comparar entre relatórios (sem acento, sem pontuação, espaços únicos). */
export const nomeChave = (s) => sem(s).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/** Lê qualquer um dos relatórios do Ouro Web que o Financeiro entende. */
export function lerRelatorioOuro(rows, nomeArquivo = "") {
  const erros = [];
  for (const f of [(r, n) => ({ ...lerPosicaoOuro(r, n), formato: "posicao" }), (r, n) => ({ ...lerAnaliticoOuro(r, n), formato: "analitico" }), (r, n) => ({ ...lerCadastroOuro(r, n), formato: "cadastro" })]) {
    try { return f(rows, nomeArquivo); } catch (e) { erros.push(e); }
  }
  throw new Error(`"${nomeArquivo}" não é um relatório do Ouro Web que eu conheça (Posição do contas a receber/pagar, Analítico de contas pagas e a pagar, ou Clientes/Fornecedores).`);
}
