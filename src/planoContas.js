// =====================================================================
// LicitaPro · plano de contas enviado pela própria empresa (Excel/CSV): Código · Nome · Grupo · Linha do DRE
// Nada é adivinhado em silêncio: conta sem linha do DRE conhecida entra em "despesas fixas" e é contada em semDre.
// =====================================================================
import { normalizar } from "./estoque.js";

const DRE = [
  ["deducoes", /DEDUC|IMPOSTO/], ["cmv", /CMV|CUSTO|MERCADORIA/], ["variaveis", /VARIAVE|DESPESAS? COM VENDA/], ["receitas_financeiras", /RECEITAS? FINANCEIRA/],
  ["financeiras", /FINANCEIRA/], ["nao_resultado", /NAO (ENTRA|RESULTADO)|FORA/], ["fixas", /FIXA|OPERACIONA|ADMINISTRATIVA|PESSOAL/], ["receita", /RECEITA|FATURAMENTO|VENDAS?$/],
];
const IDS = new Set(DRE.map((x) => x[0]));
export function linhaDre(txt) {
  const bruto = String(txt || "").trim().toLowerCase();
  if (IDS.has(bruto)) return bruto;
  const t = normalizar(txt);
  if (!t) return null;
  const r = DRE.find(([, re]) => re.test(t));
  return r ? r[0] : null;
}

/** rows = linhas da planilha (listas de células) → { contas, erros, semDre } */
export function lerPlanoContas(rows) {
  let cab = -1, m = null;
  for (let i = 0; i < Math.min(rows.length, 20) && cab < 0; i++) {
    const k = {};
    (rows[i] || []).forEach((c, j) => {
      const t = normalizar(c);
      if (k.codigo == null && /^(COD|CODIGO)\b/.test(t)) k.codigo = j;
      else if (k.nome == null && /^(NOME|DESCRI|CONTA)/.test(t)) k.nome = j;
      else if (k.grupo == null && /^GRUPO/.test(t)) k.grupo = j;
      else if (k.dre == null && /DRE/.test(t)) k.dre = j;
      else if (k.tipo == null && /^TIPO/.test(t)) k.tipo = j;
    });
    if (k.codigo != null && k.nome != null) { cab = i; m = k; }
  }
  if (!m) throw new Error("Não achei o cabeçalho. A planilha precisa das colunas Código e Nome (e, se quiser, Grupo e Linha do DRE).");
  const contas = [], erros = [], vistos = new Set(), grupos = new Map();
  let semDre = 0;
  for (let i = cab + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const txt = (k) => (m[k] == null ? "" : String(r[m[k]] == null ? "" : r[m[k]]).trim());
    const codigo = txt("codigo"), nome = txt("nome");
    if (!codigo && !nome) continue;
    if (!codigo || !nome) { erros.push(`linha ${i + 1}: falta ${codigo ? "o nome" : "o código"}`); continue; }
    if (vistos.has(codigo)) { erros.push(`linha ${i + 1}: código ${codigo} repetido`); continue; }
    vistos.add(codigo);
    const grupo = (txt("grupo") || "GERAL").toUpperCase();
    if (!grupos.has(grupo)) grupos.set(grupo, String(grupos.size + 1));
    let dre = linhaDre(txt("dre")) || linhaDre(grupo);
    if (!dre) { dre = "fixas"; semDre++; }
    const tp = normalizar(txt("tipo"));
    const tipo = /AMBOS/.test(tp) ? "ambos" : /RECEB|ENTRADA/.test(tp) ? "receber" : /PAGA|SAIDA/.test(tp) ? "pagar" : dre === "receita" || dre === "receitas_financeiras" ? "receber" : "pagar";
    contas.push({ codigo, nome: nome.toUpperCase().slice(0, 200), grupo_codigo: grupos.get(grupo), grupo_nome: grupo, dre, tipo, ordem: contas.length + 1 });
  }
  if (!contas.length) throw new Error("Não achei nenhuma conta na planilha.");
  return { contas, erros, semDre };
}
