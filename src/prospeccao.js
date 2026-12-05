// =====================================================================
// LicitaPro · regras da Prospecção (Orçamentos → 🎯 Prospecção). Funções puras, sem banco.
// Receita (minhareceita.org) + CNES → linhas para a RPC prospeccao_gravar; telefones, WhatsApp,
// rede (CNPJ raiz), provável contador (mesmo telefone/e-mail em várias empresas), roteiro de visita.
// =====================================================================

export const STATUS_P = [
  { id: "novo", nome: "Novo", cor: "var(--muted)" },
  { id: "contatado", nome: "Contatado", cor: "var(--accent)" },
  { id: "visita_agendada", nome: "Visita agendada", cor: "var(--amber)" },
  { id: "visitado", nome: "Visitado", cor: "#7C3AED" },
  { id: "cadastrado", nome: "Cadastrado", cor: "var(--green)" },
  { id: "sem_interesse", nome: "Sem interesse", cor: "var(--red)" },
];
export const statusP = (id) => STATUS_P.find((s) => s.id === id) || STATUS_P[0];

export const soDig = (s) => String(s == null ? "" : s).replace(/\D/g, "");
export const normal = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
export const fmtCnpj = (s) => { const d = soDig(s); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : String(s || ""); };
export const fmtCnae = (c) => { const d = soDig(c).padStart(7, "0"); return `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5)}`; };

/**
 * Telefone → { tel: "(DD) 9XXXX-XXXX" | "(DD) XXXX-XXXX", celular, zap: "https://wa.me/55DDNUM" | null }.
 * Celular com 8 dígitos começando em 6, 7, 8 ou 9 recebe o 9 na frente. Sem DDD usa o padrão (38).
 */
export function normalizarTelefone(s, dddPadrao = "38") {
  let d = soDig(s);
  if (!d) return null;
  if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
  if (d.startsWith("0") && d.length >= 11) d = d.replace(/^0+/, "");
  if (d.length === 8 || d.length === 9) d = dddPadrao + d;
  if (d.length !== 10 && d.length !== 11) return null;
  const ddd = d.slice(0, 2);
  let n = d.slice(2);
  if (n.length === 8 && /^[6-9]/.test(n)) n = "9" + n;
  const celular = n.length === 9 && n[0] === "9";
  if (n.length === 8 && !/^[2-5]/.test(n)) return null;
  const tel = celular ? `(${ddd}) 9 ${n.slice(1, 5)}-${n.slice(5)}` : `(${ddd}) ${n.slice(0, 4)}-${n.slice(4)}`; // (38) 9 9999-9999 · (38) 3333-3333
  return { tel, celular, zap: celular ? `https://wa.me/55${ddd}${n}` : null, chave: ddd + n };
}
/** Máscara enquanto digita: (38) 9 9999-9999 (celular) ou (38) 3333-3333 (fixo). antes = valor anterior (apagar o "-" ou o espaço apaga o número antes dele) */
export function mascaraTelefone(v, antes = "") {
  let d = soDig(v);
  if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
  if (String(v).length < String(antes).length && d === soDig(antes)) d = d.slice(0, -1);
  d = d.slice(0, 11);
  if (!d) return "";
  if (d.length <= 2) return `(${d}`;
  const ddd = d.slice(0, 2), r = d.slice(2);
  if (r[0] === "9") return `(${ddd}) 9${r.length > 1 ? " " + r.slice(1, 5) : ""}${r.length > 5 ? "-" + r.slice(5, 9) : ""}`;
  return `(${ddd}) ${r.slice(0, 4)}${r.length > 4 ? "-" + r.slice(4, 8) : ""}`;
}
const telefones = (lista, ddd) => {
  const out = [], vistos = new Set();
  for (const s of lista) { const t = normalizarTelefone(s, ddd); if (t && !vistos.has(t.chave)) { vistos.add(t.chave); out.push(t.tel); } }
  return out;
};
const email = (s) => { const e = String(s || "").trim().toLowerCase(); return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null; };

/** Todos os telefones de um prospect: manuais primeiro, depois CNES, depois Receita (sem repetir) */
export function telefonesDe(p) {
  const out = [], vistos = new Set();
  for (const [fonte, l] of [["manual", p.telefones_manuais], ["CNES", p.telefones_cnes], ["Receita", p.telefones_receita]]) {
    for (const s of l || []) { const t = normalizarTelefone(s); if (t && !vistos.has(t.chave)) { vistos.add(t.chave); out.push({ ...t, fonte }); } }
  }
  return out;
}
export const emailDe = (p) => p.email_manual || p.email_cnes || p.email_receita || null;
export const zapDe = (p) => (telefonesDe(p).find((t) => t.zap) || {}).zap || null;
export const nomeDe = (p) => p.nome_fantasia || p.razao_social;
export const enderecoDe = (p) => [[p.logradouro, p.numero].filter(Boolean).join(", "), p.complemento, p.bairro].filter(Boolean).join(" - ");

const ativa = (s) => normal(s) === "ATIVA";

/** CNES do município → mapa por CNPJ e lista dos privados sem CNPJ (profissional com CPF) */
export function indexarCnes(estab) {
  const porCnpj = new Map(), semCnpj = [];
  for (const e of estab || []) {
    const nat = String(e.descricao_natureza_juridica_estabelecimento || "");
    const cnpj = soDig(e.numero_cnpj);
    if (cnpj.length === 14) { porCnpj.set(cnpj, e); continue; }
    if (nat.startsWith("1")) continue; // administração pública
    semCnpj.push(e);
  }
  return { porCnpj, semCnpj };
}

/** Segmento do estabelecimento só do CNES (sem CNAE): pelas palavras do nome */
export function segmentoPorNome(nome, segmentos) {
  const n = ` ${normal(nome)} `;
  // a palavra vale como está (espaço no fim = palavra inteira, ex.: "DR ", "LAR ")
  const sem = (w) => String(w || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  for (const s of segmentos) if ((s.palavras || []).some((w) => sem(w).trim() && n.includes(sem(w).endsWith(" ") ? ` ${sem(w).trimStart()}` : sem(w)))) return s.nome;
  return null;
}

/**
 * Monta as linhas para prospeccao_gravar.
 * empresas: Receita (já filtradas pela cidade/CNAE); cnesIdx: indexarCnes(); seg: segmento buscado
 * Retorna { linhas, resumo: { encontradas, ativas, comTelefone, soCnes } }
 */
export function montarLinhas({ empresas, cnesIdx, seg, segmentos, cidade, uf, ibge, incluirCnes = true }) {
  const linhas = [], vistos = new Set();
  const ddd = "38";
  for (const x of empresas) {
    const cnpj = soDig(x.cnpj);
    if (cnpj.length !== 14 || vistos.has(cnpj)) continue;
    vistos.add(cnpj);
    const c = cnesIdx && cnesIdx.porCnpj.get(cnpj);
    linhas.push({
      chave: cnpj, cnpj, cnpj_raiz: cnpj.slice(0, 8), matriz_filial: x.descricao_identificador_matriz_filial || null,
      razao_social: x.razao_social || "", nome_fantasia: x.nome_fantasia || (c && c.nome_fantasia) || null,
      situacao: x.descricao_situacao_cadastral || null, situacao_data: x.data_situacao_cadastral || null,
      cnae_principal: x.cnae_fiscal || null, cnae_descricao: x.cnae_fiscal_descricao || null, cnaes_secundarios: x.cnaes_secundarios || [],
      segmento: seg.nome, cidade, uf, ibge,
      logradouro: [x.descricao_tipo_de_logradouro, x.logradouro].filter(Boolean).join(" ") || null, numero: x.numero || null,
      complemento: x.complemento || null, bairro: x.bairro || null, cep: x.cep || null,
      telefones_receita: telefones([x.ddd_telefone_1, x.ddd_telefone_2], ddd), email_receita: email(x.email),
      cnes_codigo: c ? String(c.codigo_cnes) : null, cnes_tipo: c ? c.codigo_tipo_unidade : null,
      telefones_cnes: c ? telefones([c.numero_telefone_estabelecimento], ddd) : [], email_cnes: c ? email(c.endereco_email_estabelecimento) : null,
      fontes: c ? ["receita", "cnes"] : ["receita"],
    });
  }
  let soCnes = 0;
  if (incluirCnes && cnesIdx) {
    for (const e of cnesIdx.semCnpj) {
      if (segmentoPorNome(`${e.nome_fantasia} ${e.nome_razao_social}`, segmentos) !== seg.nome) continue;
      soCnes++;
      linhas.push({
        chave: `CNES:${e.codigo_cnes}`, cnpj: null, cnpj_raiz: null, matriz_filial: null,
        razao_social: e.nome_razao_social || e.nome_fantasia || "", nome_fantasia: e.nome_fantasia || null,
        situacao: "CNES", situacao_data: null, cnae_principal: null, cnae_descricao: null, cnaes_secundarios: [],
        segmento: seg.nome, cidade, uf, ibge,
        logradouro: e.endereco_estabelecimento || null, numero: e.numero_estabelecimento || null, complemento: null,
        bairro: e.bairro_estabelecimento || null, cep: e.codigo_cep_estabelecimento || null,
        telefones_receita: [], email_receita: null,
        cnes_codigo: String(e.codigo_cnes), cnes_tipo: e.codigo_tipo_unidade || null,
        telefones_cnes: telefones([e.numero_telefone_estabelecimento], ddd), email_cnes: email(e.endereco_email_estabelecimento),
        fontes: ["cnes"],
      });
    }
  }
  const daReceita = linhas.filter((l) => l.fontes.includes("receita"));
  const ativas = daReceita.filter((l) => ativa(l.situacao));
  const comTel = (l) => l.telefones_receita.length + l.telefones_cnes.length > 0;
  return {
    linhas,
    resumo: {
      encontradas: daReceita.length, ativas: ativas.length,
      comTelefone: ativas.filter(comTel).length, soCnes, cruzadasCnes: daReceita.filter((l) => l.cnes_codigo).length,
    },
  };
}

/** Marcas da lista: rede (mesma raiz de CNPJ) e provável contador (telefone/e-mail da Receita repetido em 3+ empresas de raízes diferentes) */
export function marcas(lista, minimoContador = 3) {
  const raiz = new Map(), tel = new Map(), mail = new Map();
  const conta = (m, k, id) => { if (!k) return; if (!m.has(k)) m.set(k, new Set()); m.get(k).add(id); };
  for (const p of lista) {
    conta(raiz, p.cnpj_raiz, p.id);
    const dono = p.cnpj_raiz || p.id; // filiais da mesma rede contam como uma empresa só
    for (const t of [...(p.telefones_receita || []), ...(p.telefones_cnes || [])]) { const n = normalizarTelefone(t); if (n) conta(tel, n.chave, dono); }
    conta(mail, (p.email_receita || "").toLowerCase(), dono);
  }
  const out = new Map();
  for (const p of lista) {
    const rede = p.cnpj_raiz && raiz.get(p.cnpj_raiz).size > 1 ? raiz.get(p.cnpj_raiz).size : 0;
    const telRep = [...(p.telefones_receita || [])].map((t) => normalizarTelefone(t)).filter(Boolean).filter((n) => tel.get(n.chave).size >= minimoContador).map((n) => n.tel);
    const mailRep = (p.email_receita && mail.get(p.email_receita.toLowerCase()).size >= minimoContador ? p.email_receita : null)
      || [p.email_receita, p.email_cnes].find((e) => /contab|contador|escritorio/i.test(e || "")) || null; // e-mail de escritório de contabilidade
    out.set(p.id, { rede, contadorTel: telRep, contadorEmail: mailRep, contador: telRep.length > 0 || !!mailRep });
  }
  return out;
}

/** Roteiro de visita: agrupa por cidade e bairro (ordem alfabética) */
export function roteiro(lista) {
  const cid = new Map();
  for (const p of lista) {
    const c = p.cidade || "—", b = normal(p.bairro) || "SEM BAIRRO";
    if (!cid.has(c)) cid.set(c, new Map());
    const m = cid.get(c); if (!m.has(b)) m.set(b, []); m.get(b).push(p);
  }
  return [...cid.entries()].sort((a, b) => a[0].localeCompare(b[0], "pt-BR")).map(([cidade, m]) => ({
    cidade, bairros: [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "pt-BR")).map(([bairro, ps]) => ({ bairro, prospects: ps.sort((a, b) => (a.logradouro || "").localeCompare(b.logradouro || "", "pt-BR")) })),
  }));
}
