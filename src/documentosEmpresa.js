// Documentos da empresa usados nas licitações (seção Documentos): regras puras, sem banco nem tela.
// Leitura do texto de uma certidão: nunca inventa. O que não achar fica vazio e a pessoa digita.

export const CATEGORIAS = [
  { id: "juridica", nome: "Habilitação jurídica" },
  { id: "fiscal", nome: "Regularidade fiscal" },
  { id: "trabalhista", nome: "Trabalhista e FGTS" },
  { id: "economica", nome: "Econômico-financeira" },
  { id: "tecnica", nome: "Qualificação técnica" },
  { id: "declaracoes", nome: "Declarações" },
  { id: "outros", nome: "Outros" },
];
export const nomeCategoria = (id) => (CATEGORIAS.find((c) => c.id === id) || CATEGORIAS[6]).nome;

// Documentos que quase todo edital pede (valem para qualquer empresa). "onde" só nos de emissão nacional;
// os estaduais e municipais mudam de lugar para lugar e a empresa preenche o dela.
export const TIPOS_COMUNS = [
  { nome: "Certidão de Débitos Federais e Dívida Ativa da União", categoria: "fiscal", onde: "https://servicos.receitafederal.gov.br/servico/certidoes/", re: /tributos\s+federais|d[íi]vida\s+ativa\s+da\s+uni[ãa]o/i },
  { nome: "Certificado de Regularidade do FGTS (CRF)", categoria: "trabalhista", onde: "https://consulta-crf.caixa.gov.br/consultacrf/pages/consultaEmpregador.jsf", re: /regularidade\s+do\s+fgts/i },
  { nome: "Certidão Negativa de Débitos Trabalhistas (CNDT)", categoria: "trabalhista", onde: "https://www.tst.jus.br/certidao", re: /d[ée]bitos\s+trabalhistas/i },
  { nome: "Certidão de Falência e Recuperação Judicial", categoria: "economica", re: /fal[êe]ncia|recupera[çc][ãa]o\s+judicial|concordata/i },
  { nome: "Certidão de Débitos Estaduais", categoria: "fiscal", re: /secretaria\s+d[eo]\s+estado\s+d[ae]\s+fazenda|fazenda\s+p[úu]blica\s+estadual|d[ée]bitos\s+(tribut[áa]rios\s+)?estaduais|tributos\s+estaduais/i },
  { nome: "Certidão de Débitos Municipais", categoria: "fiscal", re: /(prefeitura|munic[íi]p)[\s\S]{0,400}(d[ée]bitos|tributos)|(d[ée]bitos|tributos)\s+(tribut[áa]rios\s+)?municipais/i },
  { nome: "Alvará de Funcionamento", categoria: "juridica", re: /alvar[áa]\s+de\s+(localiza[çc][ãa]o|funcionamento|licen[çc]a)/i },
  { nome: "Licença Sanitária", categoria: "juridica", re: /(alvar[áa]|licen[çc]a)\s+sanit[áa]ri[ao]/i },
  { nome: "Comprovante de Inscrição no CNPJ", categoria: "juridica", onde: "https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/Cnpjreva_Solicitacao.asp", re: /comprovante\s+de\s+inscri[çc][ãa]o\s+e\s+de\s+situa[çc][ãa]o\s+cadastral/i },
  { nome: "Contrato Social e alterações", categoria: "juridica", re: /contrato\s+social|altera[çc][ãa]o\s+contratual|consolida[çc][ãa]o\s+contratual/i },
  { nome: "Inscrição Estadual", categoria: "fiscal" },
  { nome: "Inscrição Municipal", categoria: "fiscal" },
  { nome: "Balanço Patrimonial", categoria: "economica", re: /balan[çc]o\s+patrimonial/i },
  { nome: "Atestado de Capacidade Técnica", categoria: "tecnica", re: /atestado\s+de\s+capacidade\s+t[ée]cnica/i },
];

const MESES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const D = "(\\d{1,2}\\s*[/.-]\\s*\\d{1,2}\\s*[/.-]\\s*\\d{4}|\\d{1,2}\\s+de\\s+[a-zç]+\\s+de\\s+\\d{4})";
const sa = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** "30/05/2027", "30.05.2027" ou "30 de maio de 2027" → "2027-05-30"; data impossível → null */
export function dataISO(s) {
  const t = sa(s).toLowerCase().trim();
  let d, m, a;
  let r = t.match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})$/);
  if (r) { d = +r[1]; m = +r[2]; a = +r[3]; }
  else { r = t.match(/^(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})$/); if (!r || !MESES[r[2]]) return null; d = +r[1]; m = MESES[r[2]]; a = +r[3]; }
  if (a < 1990 || a > 2100 || m < 1 || m > 12 || d < 1) return null;
  const x = new Date(Date.UTC(a, m - 1, d));
  if (x.getUTCMonth() !== m - 1 || x.getUTCDate() !== d) return null;
  return x.toISOString().slice(0, 10);
}
export const somarDias = (iso, n) => { const x = new Date(iso + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const diasAte = (iso, hoje) => Math.round((new Date(iso + "T12:00:00Z") - new Date(hoje + "T12:00:00Z")) / 864e5);

const achar = (texto, res) => { for (const re of res) { const m = texto.match(re); if (m) { const iso = dataISO(m[m.length - 1]); if (iso) return { iso, trecho: m[0].trim().slice(0, 120) }; } } return null; };

/**
 * Lê o texto de uma certidão e devolve o que achou: { nome, categoria, onde, numero, emissao, validade, calculada,
 * trecho, cnpjs }. "calculada" = a validade veio de "N dias" contados da emissão (a pessoa confere).
 */
export function lerCertidao(textoBruto) {
  const texto = String(textoBruto || "").replace(/\s+/g, " ").trim();
  const out = { nome: "", categoria: "", onde: "", numero: "", emissao: "", validade: "", calculada: false, trecho: "", cnpjs: [] };
  if (!texto) return out;
  const tipo = TIPOS_COMUNS.find((t) => t.re && t.re.test(texto));
  if (tipo) { out.nome = tipo.nome; out.categoria = tipo.categoria; out.onde = tipo.onde || ""; }
  out.cnpjs = [...new Set((texto.match(/(?<![\d.])\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g) || []).map((c) => c.replace(/\D/g, "")).filter((c) => c.length === 14))];

  // emissão
  const em = achar(texto, [
    new RegExp("emitid[ao]\\s+[àa]s\\s+[\\d:hH ]+\\s*(?:horas?\\s*)?(?:do\\s+dia|de|em)\\s+" + D, "i"),
    new RegExp("(?:data\\s+d[ae]\\s+)?(?:emiss[ãa]o|expedi[çc][ãa]o)\\s*:?\\s*" + D, "i"),
    new RegExp("(?:emitid[ao]|expedid[ao])\\s+(?:em|no\\s+dia|aos?)\\s*:?\\s*" + D, "i"),
  ]);
  // período "Validade: 01/12/2026 a 30/12/2026" (FGTS): o começo conta como emissão
  const per = texto.match(new RegExp("validade\\s*:?\\s*" + D + "\\s*(?:a|at[ée]|[àa]|-)\\s*" + D, "i"));
  if (per && dataISO(per[1]) && dataISO(per[2])) {
    out.validade = dataISO(per[2]); out.trecho = per[0].trim().slice(0, 120);
    out.emissao = em ? em.iso : dataISO(per[1]);
    return fim(out, texto);
  }
  if (em) out.emissao = em.iso;
  const val = achar(texto, [
    new RegExp("v[áa]lid[ao]s?\\s+at[ée]\\s*(?:o\\s+dia\\s*)?:?\\s*" + D, "i"),
    new RegExp("(?:data\\s+d[ae]\\s+|prazo\\s+de\\s+)?validade\\s*(?:at[ée]|da\\s+certid[ãa]o)?\\s*:?\\s*" + D, "i"),
    new RegExp("(?:data\\s+d[eo]\\s+)?vencimento\\s*:?\\s*" + D, "i"),
    new RegExp("v[áa]lid[ao]\\s+at[ée][^.]{0,40}?" + D, "i"),
  ]);
  if (val) { out.validade = val.iso; out.trecho = val.trecho; return fim(out, texto); }
  // "validade de 90 (noventa) dias" contados da emissão
  const nd = texto.match(/(?:validade|v[áa]lid[ao])\s*(?:de|por|:)?\s*(\d{2,3})\s*(?:\([^)]{0,30}\))?\s*dias/i);
  if (nd && out.emissao && +nd[1] >= 10 && +nd[1] <= 366) { out.validade = somarDias(out.emissao, +nd[1]); out.calculada = true; out.trecho = nd[0].trim().slice(0, 120); }
  return fim(out, texto);
}
function fim(out, texto) {
  const n = texto.match(/(?:c[óo]digo\s+de\s+controle(?:\s+da\s+certid[ãa]o)?|certid[ãa]o\s+n(?:[ºo°]\.?|\.)(?![a-z])|n[úu]mero\s+da\s+certid[ãa]o|certifica[çc][ãa]o\s+n[úu]mero)\s*:?\s*((?=[A-Z0-9./-]*\d)[A-Z0-9][A-Z0-9./-]{4,40})/i);
  if (n && /\d/.test(n[1])) out.numero = n[1].replace(/[.,;-]+$/, "");
  if (out.emissao && out.validade && out.validade < out.emissao) { out.validade = ""; out.trecho = ""; out.calculada = false; }
  return out;
}

/** Situação de um documento hoje: { k: 'vencido'|'vencendo'|'ok'|'sem', dias, texto } */
export function situacao(doc, hoje) {
  if (!doc.validade) return { k: "sem", dias: null, texto: "Sem validade" };
  const dias = diasAte(doc.validade, hoje);
  if (dias < 0) return { k: "vencido", dias, texto: dias === -1 ? "Venceu ontem" : `Vencido há ${-dias} dias` };
  if (dias === 0) return { k: "vencendo", dias, texto: "Vence hoje" };
  if (dias <= (doc.avisar_dias == null ? 15 : doc.avisar_dias)) return { k: "vencendo", dias, texto: dias === 1 ? "Vence amanhã" : `Vence em ${dias} dias` };
  return { k: "ok", dias, texto: `Em dia · ${dias} dias` };
}

/** Nome de arquivo seguro para o zip: "Regularidade fiscal - Certidão Federal.pdf" (sem repetir) */
export function nomeNoZip(doc, usados) {
  const ext = (String(doc.arquivo_nome || "").match(/\.([A-Za-z0-9]{2,5})$/) || [, "pdf"])[1].toLowerCase();
  const base = `${nomeCategoria(doc.categoria)} - ${doc.nome}`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 110);
  let nome = `${base}.${ext}`, i = 2;
  while (usados.has(nome.toLowerCase())) nome = `${base} (${i++}).${ext}`;
  usados.add(nome.toLowerCase());
  return nome;
}
