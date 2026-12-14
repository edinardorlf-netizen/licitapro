// Pré-cadastro dos órgãos nas 🔑 Origens conhecidas (14/12/2026, pedido do dono: "pegar tudo que pode ter uma conta
// de pagamento", não só a saúde). Funções puras; a tela fica em FinConciliacao.jsx.
// Para cada município com que a empresa trabalha (clientes públicos do Financeiro + órgãos dos processos), a Receita
// (minhareceita.org) devolve TODOS os CNPJs públicos da cidade — município, câmara, fundos (saúde, assistência,
// educação…), autarquias (SAAE), fundações, hospitais e órgãos estaduais/federais ali — e cada um é ligado ao cliente
// daquela cidade de mesmo tipo (saúde → cliente de saúde; senão a prefeitura/município). O código IBGE da cidade
// também entra (ambíguo quando a cidade tem mais de um cliente).

const sem = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/**
 * Naturezas jurídicas buscadas: municipais (órgão do executivo, câmara, autarquia como o SAAE, fundação, órgão autônomo,
 * município, fundos) e associação pública (consórcios) — e estaduais (órgão, autarquia, fundação), que só entram quando
 * a cidade tem cliente do mesmo tipo (ex.: hospital do estado). Federais (Correios, Caixa, INSS) ficam de fora.
 */
export const NATUREZAS_MUNICIPAIS = ["1031", "1066", "1120", "1155", "1180", "1244", "1309", "1333", "1341"];
export const NATUREZAS_ESTADUAIS = ["1023", "1112", "1147"];
export const NATUREZAS_PUBLICAS = [...NATUREZAS_MUNICIPAIS, ...NATUREZAS_ESTADUAIS].join(",");

/** Tipo do órgão pelo nome, para ligar o CNPJ ao cliente certo da mesma cidade. */
export function tipoOrgao(nome) {
  const n = sem(nome);
  if (/\bcamara\b|legislativ/.test(n)) return "camara";
  // hospital e fundação de saúde são entidades próprias; o fundo/secretaria de saúde paga pela prefeitura no Ouro Web
  if (/hospital|policlinica|pronto atend|\bupa\b/.test(n) || (/fundacao/.test(n) && /saude/.test(n))) return "hospital";
  if (/saude|\bfms\b|\bsus\b|\basps\b/.test(n)) return "saude";
  if (/educa|\bescola|ensino|fundeb|\bcaixa escolar/.test(n)) return "educacao";
  if (/assist|social|\bcras\b|\bcreas\b|crianca|idoso|\bfmas\b/.test(n)) return "assistencia";
  if (/\bsaae\b|\bagua\b|esgoto|saneamento/.test(n)) return "saneamento";
  if (/consorcio|cisn|\bcis\b|associacao publica/.test(n)) return "consorcio";
  if (/prefeitura|\bmunicipio\b|\bpm\b|\bpmm\b/.test(n)) return "prefeitura";
  return "outro";
}

/**
 * Cidade de um nome ("PREFEITURA MUNICIPAL DE SÃO JOÃO DA PONTE") pela lista do IBGE da UF.
 * `cidades`: [{ cod7, nome }]. Devolve a de nome mais longo que aparece inteira no texto, ou null.
 */
export function cidadeDoNome(nome, cidades) {
  const n = ` ${sem(nome)} `;
  let melhor = null;
  for (const c of cidades) {
    const k = sem(c.nome);
    if (k.length >= 3 && n.includes(` ${k} `) && (!melhor || k.length > sem(melhor.nome).length)) melhor = c;
  }
  return melhor;
}

/** Junta os clientes públicos por cidade. `clientes`: [{ nome, municipio?, erp? }] (municipio = nome da cidade, se souber; erp = nome de título do Financeiro). */
export function clientesPorCidade(clientes, cidades) {
  const porNome = new Map(cidades.map((c) => [sem(c.nome), c]));
  const m = new Map(); // cod7 → { cidade, clientes: Set(nome) }
  const semCidade = [];
  for (const c of clientes) {
    const nome = String(c.nome || "").replace(/\s+/g, " ").trim();
    if (!nome) continue;
    const cid = (c.municipio && porNome.get(sem(c.municipio))) || cidadeDoNome(nome, cidades);
    if (!cid) { semCidade.push(nome); continue; }
    const g = m.get(cid.cod7) || { cidade: cid, itens: [] };
    g.itens.push({ nome: nome.replace(/\s+-\s+unidade [uú]nica$/i, ""), erp: !!c.erp }); m.set(cid.cod7, g);
  }
  // Nomes do Financeiro (Ouro Web) mandam: os dos processos só entram em cidade sem cliente do Financeiro.
  // Um nome por tipo de órgão (prefeitura, saúde, câmara…): "Prefeitura de X" e "MUNICIPIO DE X" são o mesmo cliente.
  const grupos = [...m.values()].map((g) => {
    const base = g.itens.some((i) => i.erp) ? g.itens.filter((i) => i.erp) : g.itens;
    const porTipo = new Map();
    for (const i of base) if (!porTipo.has(tipoOrgao(i.nome))) porTipo.set(tipoOrgao(i.nome), i.nome);
    return { cidade: g.cidade, clientes: new Set(porTipo.values()) };
  });
  return { grupos, semCidade: [...new Set(semCidade)] };
}

/** Cliente da cidade que fica com um CNPJ: o de mesmo tipo; senão a prefeitura/município; senão o primeiro. */
export function clienteDoOrgao(razao, clientes, natureza) {
  const lista = [...clientes];
  const t = tipoOrgao(razao);
  const mesmo = lista.find((c) => tipoOrgao(c) === t);
  if (NATUREZAS_ESTADUAIS.includes(String(natureza))) return mesmo && t !== "prefeitura" && t !== "outro" ? mesmo : null; // estadual: só com cliente do mesmo tipo
  if (mesmo) return mesmo;
  // consórcio só recebe o próprio CNPJ: prefeitura, fundos e câmara da cidade-sede não são dele
  const resto = lista.filter((c) => tipoOrgao(c) !== "consorcio");
  return resto.find((c) => tipoOrgao(c) === "prefeitura") || resto.sort()[0] || null;
}

/**
 * Linhas para fin_origens (tipo 'receber'). `achados`: Map cod7 → [{ cnpj, razao_social, natureza }].
 * Todas as linhas com as mesmas colunas (no insert em lote do PostgREST, coluna que falta vira NULL nas outras).
 */
export function linhasPreCadastro(grupos, achados, por) {
  const out = [];
  for (const g of grupos) {
    const clientes = [...g.clientes];
    const cod6 = String(g.cidade.cod7).slice(0, 6);
    const doMunicipio = clientes.filter((c) => tipoOrgao(c) !== "consorcio"); // o código IBGE no banco é da prefeitura/fundo, não do consórcio
    if (doMunicipio.length) out.push({ tipo: "receber", chave: `ibge:${cod6}`, nome: doMunicipio[0], doc: null, categoria_id: null,
      ambiguo: doMunicipio.length > 1, outros_nomes: doMunicipio.slice(1), vezes: 1, exemplo: `Pré-cadastro: município ${g.cidade.nome}`, criado_por: por });
    for (const o of achados.get(g.cidade.cod7) || []) {
      const nome = clienteDoOrgao(o.razao_social, clientes, o.natureza);
      if (!nome) continue;
      out.push({ tipo: "receber", chave: `cnpj:${o.cnpj}`, nome, doc: o.cnpj, categoria_id: null,
        ambiguo: false, outros_nomes: [], vezes: 1, exemplo: `Pré-cadastro: ${o.razao_social} (${g.cidade.nome})`, criado_por: por });
    }
  }
  // o mesmo CNPJ não entra duas vezes
  const vistos = new Set();
  return out.filter((r) => (vistos.has(r.chave) ? false : vistos.add(r.chave)));
}
