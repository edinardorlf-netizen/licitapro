// =====================================================================
// LicitaPro · Prospecção de clientes privados (Supabase Edge Function "licita-prospeccao")
//
// Busca empresas em bases públicas para a aba Orçamentos → 🎯 Prospecção. Não grava prospects:
// devolve os dados para o app tratar (src/prospeccao.js) e gravar pela RPC prospeccao_gravar.
//   POST { acao: "municipios", uf }                 → [{ nome, ibge }] (IBGE localidades)
//   POST { acao: "receita", ibge, cnae, secundarios } → empresas da Receita (minhareceita.org),
//        todas as páginas (parâmetro cursor). secundarios=true usa "cnae" (principal ou secundário).
//   POST { acao: "cnes", ibge }                     → estabelecimentos do CNES no município
//        (apidadosabertos.saude.gov.br, 20 por página, código IBGE de 6 dígitos)
// Cada resposta fica em prospeccao_cache por 30 dias (as bases mudam uma vez por mês).
// Intervalo de 1 s entre chamadas e até 3 tentativas (429/5xx/rede).
// Acesso: login de alguém ativo da equipe, ou cabeçalho x-cron-key = segredos.cron (testes).
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SB_URL, SERVICE, { auth: { persistSession: false } });
const UA = "LicitaPro/1.0 (prospeccao de clientes; dados publicos)";
const VALIDADE_MS = 30 * 24 * 3600 * 1000;
const PAUSA_MS = 1000;
const TEMPO_MAX = 130_000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GET com até 3 tentativas (espera crescente; respeita Retry-After) */
async function pegar(url: string): Promise<any> {
  let ultimo = "";
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(45_000) });
      if (r.ok) return await r.json();
      ultimo = `respondeu ${r.status}`;
      if (r.status === 404) return null;
      if (r.status !== 429 && r.status < 500) throw new Error(ultimo);
      const espera = Number(r.headers.get("retry-after") || 0) * 1000;
      await dormir(Math.min(Math.max(espera, 2000 * (t + 1)), 20_000));
    } catch (e) {
      ultimo = (e as Error).message || String(e);
      if (/respondeu 4\d\d/.test(ultimo) && !/429/.test(ultimo)) break;
      await dormir(2000 * (t + 1));
    }
  }
  throw new Error(`fonte fora do ar (${ultimo})`);
}

async function doCache(chave: string): Promise<any | null> {
  const { data } = await db.from("prospeccao_cache").select("dados,buscado_em").eq("chave", chave).maybeSingle();
  if (data && Date.now() - new Date(data.buscado_em).getTime() < VALIDADE_MS) return { dados: data.dados, em: data.buscado_em };
  return null;
}
async function guardar(chave: string, dados: unknown) {
  await db.from("prospeccao_cache").upsert({ chave, dados, buscado_em: new Date().toISOString() });
}

const CAMPOS_RECEITA = ["cnpj", "razao_social", "nome_fantasia", "descricao_situacao_cadastral", "data_situacao_cadastral", "descricao_identificador_matriz_filial",
  "cnae_fiscal", "cnae_fiscal_descricao", "descricao_tipo_de_logradouro", "logradouro", "numero", "complemento", "bairro", "cep", "uf", "municipio",
  "codigo_municipio_ibge", "ddd_telefone_1", "ddd_telefone_2", "email", "porte", "data_inicio_atividade"];
function enxugarReceita(x: any) {
  const o: any = {};
  for (const k of CAMPOS_RECEITA) o[k] = x[k] ?? null;
  o.cnaes_secundarios = (x.cnaes_secundarios || []).map((c: any) => c.codigo).filter(Boolean);
  return o;
}
const CAMPOS_CNES = ["codigo_cnes", "numero_cnpj", "nome_razao_social", "nome_fantasia", "codigo_tipo_unidade", "descricao_natureza_juridica_estabelecimento",
  "codigo_cep_estabelecimento", "endereco_estabelecimento", "numero_estabelecimento", "bairro_estabelecimento", "numero_telefone_estabelecimento",
  "endereco_email_estabelecimento", "codigo_municipio", "data_atualizacao"];
function enxugarCnes(x: any) {
  const o: any = {};
  for (const k of CAMPOS_CNES) o[k] = x[k] ?? null;
  return o;
}

async function receita(ibge: number, cnae: number, secundarios: boolean, ini: number) {
  const chave = `receita|${ibge}|${cnae}|${secundarios ? "sec" : "pri"}`;
  const c = await doCache(chave);
  if (c) return { empresas: c.dados, cache: c.em };
  const todas: any[] = [];
  let cursor: string | null = null;
  for (let pag = 0; pag < 50; pag++) {
    if (Date.now() - ini > TEMPO_MAX) throw new Error("a Receita demorou demais; tente de novo (o que já veio não foi guardado)");
    const u = new URL("https://minhareceita.org/");
    u.searchParams.set("municipio", String(ibge));
    u.searchParams.set(secundarios ? "cnae" : "cnae_fiscal", String(cnae));
    u.searchParams.set("limit", "1000");
    if (cursor) u.searchParams.set("cursor", cursor);
    const r = await pegar(u.toString());
    const lista = (r && r.data) || [];
    todas.push(...lista.map(enxugarReceita));
    cursor = r && r.cursor ? String(r.cursor) : null;
    if (!cursor || !lista.length) break;
    await dormir(PAUSA_MS);
  }
  await guardar(chave, todas);
  return { empresas: todas, cache: null };
}

async function cnes(ibge: number, ini: number) {
  const mun6 = String(ibge).slice(0, 6);
  const chave = `cnes|${mun6}`;
  const c = await doCache(chave);
  if (c) return { estabelecimentos: c.dados, cache: c.em };
  const todos: any[] = [];
  for (let off = 0; off < 20000; off += 20) {
    if (Date.now() - ini > TEMPO_MAX) throw new Error("o CNES demorou demais; tente de novo");
    const r = await pegar(`https://apidadosabertos.saude.gov.br/cnes/estabelecimentos?codigo_municipio=${mun6}&limit=20&offset=${off}`);
    const lista = (r && r.estabelecimentos) || [];
    todos.push(...lista.map(enxugarCnes));
    if (lista.length < 20) break;
    await dormir(PAUSA_MS / 2);
  }
  await guardar(chave, todos);
  return { estabelecimentos: todos, cache: null };
}

async function municipios(uf: string) {
  const chave = `ibge|${uf}`;
  const c = await doCache(chave);
  if (c) return c.dados;
  const r = await pegar(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios`);
  const lista = (r || []).map((m: any) => ({ nome: m.nome, ibge: m.id })).sort((a: any, b: any) => a.nome.localeCompare(b.nome, "pt-BR"));
  await guardar(chave, lista);
  return lista;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Use POST." }, 405);
  const ini = Date.now();
  const cron = req.headers.get("x-cron-key") || "";
  let ok = false;
  if (cron) {
    const { data: seg } = await db.from("segredos").select("valor").eq("chave", "cron").maybeSingle();
    ok = !!seg && seg.valor === cron;
  } else {
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(token);
    const email = (u?.user?.email || "").toLowerCase();
    if (email) {
      const { data: membro } = await db.from("equipe").select("ativo,contas(ativa)").eq("email", email).maybeSingle();
      ok = !!membro && membro.ativo && !!(membro as any).contas?.ativa;
    }
  }
  if (!ok) return json({ erro: "Faça login novamente." }, 401);

  try {
    const b = await req.json().catch(() => ({}));
    if (b.acao === "municipios") {
      const uf = String(b.uf || "MG").toUpperCase();
      if (!/^[A-Z]{2}$/.test(uf)) return json({ erro: "UF inválida." }, 400);
      return json({ municipios: await municipios(uf) });
    }
    const ibge = Number(b.ibge);
    if (!/^\d{7}$/.test(String(ibge))) return json({ erro: "Código IBGE do município inválido." }, 400);
    if (b.acao === "receita") {
      const cnae = Number(b.cnae);
      if (!/^\d{7}$/.test(String(cnae))) return json({ erro: "CNAE inválido (7 números)." }, 400);
      return json(await receita(ibge, cnae, !!b.secundarios, ini));
    }
    if (b.acao === "cnes") return json(await cnes(ibge, ini));
    return json({ erro: "Ação desconhecida." }, 400);
  } catch (e) {
    return json({ erro: (e as Error).message || String(e) }, 502);
  }
});
