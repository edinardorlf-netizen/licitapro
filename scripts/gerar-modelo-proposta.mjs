// Gera o modelo inicial de proposta (Word) que toda empresa usa até enviar o seu.
// Neutro: nenhum dado de empresa; só texto fixo e os marcadores {{...}} de src/propostaWord.js.
//   node scripts/gerar-modelo-proposta.mjs   →  modelos-padrao/proposta.docx
import fs from "fs";
import { zipSync, strToU8 } from "fflate";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const run = (t, { b = false, sz = 22 } = {}) => `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>${b ? "<w:b/>" : ""}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const par = (t, { al = "both", b = false, sz = 22, antes = 0, depois = 120, manter = false } = {}) =>
  `<w:p><w:pPr>${manter ? "<w:keepNext/>" : ""}<w:spacing w:before="${antes}" w:after="${depois}" w:line="276" w:lineRule="auto"/><w:jc w:val="${al}"/></w:pPr>${t === "" ? "" : run(t, { b, sz })}</w:p>`;

const COLS = [["Item", 700, "{{I_NUM}}", "center"], ["Descrição", 3738, "{{I_DESC}}", "both"], ["Qtde", 900, "{{I_QTD}}", "center"], ["Unid", 700, "{{I_UNID}}", "center"],
  ["Valor Unitário", 1300, "{{I_VU}}", "right"], ["Valor Total", 1400, "{{I_VT}}", "right"], ["Marca", 900, "{{I_MARCA}}", "center"]];
const borda = (n) => `<w:${n} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`;
const cel = (t, w, al, cab) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${cab ? '<w:shd w:val="clear" w:color="auto" w:fill="D9D9D9"/>' : ""}<w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/><w:jc w:val="${al}"/></w:pPr>${run(t, { b: cab, sz: 18 })}</w:p></w:tc>`;
const tabela = `<w:tbl><w:tblPr><w:tblW w:w="${COLS.reduce((a, c) => a + c[1], 0)}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(borda).join("")}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr>`
  + `<w:tblGrid>${COLS.map((c) => `<w:gridCol w:w="${c[1]}"/>`).join("")}</w:tblGrid>`
  + `<w:tr><w:trPr><w:tblHeader/></w:trPr>${COLS.map((c) => cel(c[0], c[1], "center", true)).join("")}</w:tr>`
  + `<w:tr><w:trPr><w:cantSplit/></w:trPr>${COLS.map((c) => cel(c[2], c[1], c[3], false)).join("")}</w:tr></w:tbl>`;

const corpo = [
  par("{{TITULO}}", { al: "center", b: true, sz: 28, depois: 240 }),
  par("AO PREGOEIRO E EQUIPE DE APOIO", { al: "left", b: true, depois: 0 }),
  par("{{ORGAO}}", { al: "left", b: true, depois: 0 }),
  par("{{MODALIDADE}} Nº {{PREGAO}}{{SRP}}", { al: "left", b: true, depois: 0 }),
  par("PROCESSO Nº {{PROCESSO}}", { al: "left", b: true, depois: 240 }),
  par("A empresa {{EMPRESA}}, inscrita no CNPJ sob o nº {{CNPJ}}, com sede em {{ENDERECO}}, por seu representante legal abaixo assinado, apresenta sua proposta de preços para o objeto da licitação em referência, de acordo com as condições do edital e de seus anexos, conforme a relação de itens a seguir."),
  par("", { depois: 0 }),
  tabela,
  par("", { depois: 0 }),
  par("VALOR TOTAL DA PROPOSTA: R$ {{TOTAL}} ({{TOTAL_EXTENSO}}).", { b: true, antes: 120, depois: 240 }),
  par("CONDIÇÕES DA PROPOSTA", { al: "left", b: true, manter: true }),
  par("1. Validade da proposta: {{VALIDADE}}, contados da data de sua apresentação."),
  par("2. Nos preços propostos estão incluídos todos os custos, tributos, fretes, seguros, encargos e demais despesas necessárias ao cumprimento integral do objeto."),
  par("3. Prazo e local de entrega, forma e prazo de pagamento: conforme o edital e seus anexos."),
  par("4. A empresa declara que tomou conhecimento de todas as condições do edital e de seus anexos e que as aceita integralmente."),
  par("5. Dados bancários para pagamento: {{BANCO}}", { depois: 240 }),
  par("REPRESENTANTE LEGAL", { al: "left", b: true, manter: true }),
  par("Nome: {{REPRESENTANTE}}", { al: "left", depois: 0 }),
  par("Cargo: {{CARGO}}", { al: "left", depois: 0 }),
  par("RG: {{RG}}     CPF: {{CPF}}", { al: "left", depois: 0 }),
  par("E-mail: {{EMAIL}}", { al: "left", depois: 360 }),
  par("{{CIDADE}}, {{DATA}}.", { al: "right", depois: 720, manter: true }),
  par("_______________________________________________", { al: "center", depois: 0, manter: true }),
  par("{{REPRESENTANTE_MAIUSC}}", { al: "center", b: true, depois: 0, manter: true }),
  par("{{EMPRESA_ASSINATURA}}", { al: "center", depois: 0, manter: true }),
  par("CNPJ {{CNPJ}}", { al: "center", depois: 0 }),
].join("");

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const documento = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${corpo}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`;
const arquivos = {
  "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  "word/_rels/document.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
  "word/document.xml": documento,
};
const zip = zipSync(Object.fromEntries(Object.entries(arquivos).map(([k, v]) => [k, strToU8(v)])), { level: 9 });
fs.mkdirSync("modelos-padrao", { recursive: true });
fs.writeFileSync("modelos-padrao/proposta.docx", zip);
console.log("modelos-padrao/proposta.docx", zip.length, "bytes");
