// =====================================================================
// LicitaPro · Compras → pedidos por planilha (Excel/CSV) de qualquer sistema de gestão.
// Devolve o mesmo formato do leitor do PDF (lerRelatorioPendentes), para a mesma tela gravar.
// Obrigatórios: descrição e quantidade. O resto ajuda (cliente, OF, pedido, código, unidade, venda…).
// =====================================================================
import { numBR, normalizar } from "./estoque.js";

export const COLUNAS_PEDIDOS = ["Nº da OF", "Pedido", "Data", "Cliente", "Código", "Descrição", "Unidade", "Quantidade", "Valor de venda", "Marca", "Processo", "Empenho"];
const CAMPOS = [
  ["of", /^(N[º°O.]* ?(DA )?)?(OF|AF|NAF|OC|ORDEM|AUTORIZACAO)\b/],
  ["pedido", /^(N[º°O.]* ?(DO )?)?(PEDIDO|PED)\b(?!.*(QTD|QUANT))/],
  ["data", /^(DATA|EMISSAO)/],
  ["cliente", /CLIENTE|ORGAO|MUNICIPIO|PREFEITURA|CIDADE/],
  ["codigo", /^(COD|CODIGO)\b|^REFERENCIA/],
  ["descritivo", /DESCRI|^PRODUTO|^ITEM$|^NOME/],
  ["un", /^(UN|UND|UNID|UNIDADE)\b/],
  ["qtde", /^(QTD|QTDE|QUANT|QUANTIDADE|SALDO|PENDENTE)/],
  ["venda", /VENDA|UNITARIO|^VALOR|^PRECO|^VLR/],
  ["marca", /^(MARCA|FABRICANTE)/],
  ["processo", /PROCESSO|PREGAO|LICITACAO/],
  ["empenho", /EMPENHO/],
];
function cabecalho(celulas) {
  const m = {};
  (celulas || []).forEach((c, i) => {
    const t = normalizar(c).replace(/\(R\$\)/g, "").trim();
    if (!t || t.length > 40 || /TOTAL/.test(t)) return;
    for (const [k, re] of CAMPOS) if (m[k] == null && re.test(t)) { m[k] = i; break; }
  });
  return m.descritivo != null && m.qtde != null ? m : null;
}
function dataIso(v) {
  const s = String(v == null ? "" : v).trim();
  let x = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (x) return x[0];
  x = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return x ? `${x[3]}-${x[2].padStart(2, "0")}-${x[1].padStart(2, "0")}` : "";
}

/** rows = linhas da planilha (listas de células) */
export function lerPedidosPlanilha(rows, nomeArq = "planilha") {
  let cab = -1, m = null;
  for (let i = 0; i < Math.min(rows.length, 20); i++) { m = cabecalho(rows[i]); if (m) { cab = i; break; } }
  if (!m) throw new Error(`Não achei o cabeçalho em "${nomeArq}". A planilha precisa das colunas Descrição e Quantidade. Baixe o modelo para ver.`);
  const linhas = [], naoEntendidas = [], vistos = {};
  for (let i = cab + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const txt = (k) => (m[k] == null ? "" : String(r[m[k]] == null ? "" : r[m[k]]).trim());
    const valor = (k) => (m[k] == null ? null : numBR(r[m[k]]));
    const descritivo = txt("descritivo"), codigo = txt("codigo").replace(/\.0+$/, "");
    if (!descritivo && !codigo) continue;
    const qtde = valor("qtde"), venda = valor("venda");
    const ruim = !descritivo ? "sem descrição" : !(qtde > 0) ? "sem quantidade" : txt("venda") && venda == null ? "valor não é número" : "";
    if (ruim) { if (!/^(SUB)?TOTAL/.test(normalizar(descritivo))) naoEntendidas.push({ pagina: i + 1, texto: r.filter((x) => x !== "" && x != null).join(" · "), motivo: ruim }); continue; }
    const l = { pagina: i + 1, of: txt("of"), pedido: txt("pedido").replace(/\.0+$/, ""), orcamento: "", data: dataIso(m.data == null ? "" : r[m.data]), cliente: txt("cliente"), codigo, descritivo,
      un: (txt("un") || "UN").toUpperCase(), unidades_item: "", und_aviso: "", qtde, venda, marca: txt("marca"), processo: txt("processo"), empenho: txt("empenho"), obs_produto: "", chave_sem_of: "" };
    const base = ["PL", l.pedido || (l.of ? "" : l.data), l.codigo || normalizar(l.descritivo), l.of, normalizar(l.cliente), l.un].join("|");
    vistos[base] = (vistos[base] || 0) + 1;
    l.chave = vistos[base] > 1 ? `${base}#${vistos[base]}` : base;
    linhas.push(l);
  }
  if (!linhas.length) throw new Error(`Não achei nenhum pedido em "${nomeArq}". Nada foi gravado.`);
  return { periodo: "", linhas, naoEntendidas };
}
