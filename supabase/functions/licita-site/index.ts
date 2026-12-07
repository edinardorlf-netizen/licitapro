// =====================================================================
// LicitaPro · Loja do site (Supabase Edge Function "licita-site", 07/12/2026, pedido do dono)
//
// Liga a loja do site da empresa (Wix Stores) aos produtos do PDV: lê os produtos do site e publica preço e estoque.
//   POST { acao: "status" }   → { configurado, site_id, catalogo }            (nunca devolve a chave)
//   POST { acao: "ler" }      → lê todos os produtos da loja e grava em site_produtos (liga pelo código = SKU)
//   POST { acao: "publicar", itens: [{ id, preco?, visivel?, em_estoque?, quantidade? }] }
//        → muda no site só o que veio em cada item; grava o registro em site_publicacoes.
// A chave da API do Wix fica nos Secrets das Edge Functions: WIX_API_KEY_<CODIGO DA CONTA>. O id do site
// (não é segredo) fica em orcamentos_config.dados.site.wix_site_id. O Wix tem 2 catálogos (V1 e V3): a função
// pergunta qual o site usa e fala com o certo.
// Acesso: login de alguém ativo da equipe com Orçamentos; publicar exige "Altera" em Orçamentos.
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const db = createClient(SB_URL, SERVICE, { auth: { persistSession: false } });
const W = "https://www.wixapis.com";
const VAR0 = "00000000-0000-0000-0000-000000000000";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Wix = { chave: string; site: string };

async function wix(w: Wix, metodo: string, caminho: string, corpo?: unknown) {
  for (let t = 0; t < 4; t++) {
    const r = await fetch(W + caminho, {
      method: metodo,
      headers: { Authorization: w.chave, "wix-site-id": w.site, "Content-Type": "application/json" },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(30_000),
    });
    if (r.status === 429 || r.status >= 500) { await espera(1500 * (t + 1)); continue; }
    const txt = await r.text();
    let j: any = {}; try { j = txt ? JSON.parse(txt) : {}; } catch { j = { texto: txt }; }
    if (!r.ok) {
      const msg = j?.message || j?.details?.applicationError?.description || txt.slice(0, 200);
      if (r.status === 401 || r.status === 403) throw new Error(`O Wix recusou a chave (${r.status}): confira se a chave tem as permissões da loja e se o id do site está certo. ${msg}`);
      throw new Error(`Wix ${r.status} em ${caminho}: ${msg}`);
    }
    return j;
  }
  throw new Error("O Wix não respondeu (muitas tentativas). Tente de novo em alguns minutos.");
}

async function versao(w: Wix): Promise<string> {
  const j = await wix(w, "GET", "/stores/v3/provision/version");
  return j.catalogVersion || "V1_CATALOG";
}

const num = (v: any) => (v == null || v === "" ? null : Number(v));

/** Catálogo V1: produtos com variações e estoque */
async function lerV1(w: Wix) {
  const out: any[] = [];
  for (let off = 0; off < 20000; off += 100) {
    const j = await wix(w, "POST", "/stores-reader/v1/products/query", {
      query: { paging: { limit: 100, offset: off } }, includeVariants: true, includeHiddenProducts: true,
    });
    const ps = j.products || [];
    for (const p of ps) {
      const base = {
        ext_id: p.id, nome: p.name, marca: p.brand || null,
        url: p.productPageUrl ? `${p.productPageUrl.base || ""}${p.productPageUrl.path || ""}` : null,
        visivel: p.visible !== false, rastreia: !!p.stock?.trackInventory, inventario_id: p.inventoryItemId || null,
      };
      const temOp = (p.productOptions || []).length > 0 && (p.variants || []).length > 1;
      if (!temOp) {
        out.push({ ...base, variante_id: "", sku: p.sku || null, preco: num(p.priceData?.price),
          quantidade: num(p.stock?.quantity), em_estoque: p.stock?.inventoryStatus ? p.stock.inventoryStatus !== "OUT_OF_STOCK" : p.stock?.inStock !== false, tem_opcoes: false });
      } else {
        for (const v of p.variants) {
          const nomeVar = Object.values(v.choices || {}).join(" / ");
          out.push({ ...base, variante_id: v.id, nome: `${p.name}${nomeVar ? ` (${nomeVar})` : ""}`, sku: v.variant?.sku || null,
            preco: num(v.variant?.priceData?.price), quantidade: num(v.stock?.quantity), em_estoque: v.stock?.inStock !== false,
            visivel: base.visivel && v.variant?.visible !== false, tem_opcoes: true });
        }
      }
    }
    if (ps.length < 100) break;
  }
  return out;
}

/** Catálogo V3: a consulta não traz variações; cada produto é lido inteiro, e o estoque vem dos inventory items */
async function lerV3(w: Wix) {
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 300; i++) {
    const j = await wix(w, "POST", "/stores/v3/products/query", { query: { cursorPaging: cursor ? { limit: 100, cursor } : { limit: 100 } } });
    (j.products || []).forEach((p: any) => ids.push(p.id));
    cursor = j.pagingMetadata?.cursors?.next;
    if (!cursor) break;
  }
  const out: any[] = [];
  const fila = [...ids];
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (fila.length) {
      const id = fila.shift()!;
      const j = await wix(w, "GET", `/stores/v3/products/${id}?fields=URL&fields=VARIANT_OPTION_CHOICE_NAMES`);
      const p = j.product || j;
      const vs = p.variantsInfo?.variants || [];
      const temOp = vs.length > 1;
      for (const v of vs) {
        const nomeVar = (v.choices || []).map((c: any) => c.optionChoiceNames?.choiceName || c.optionChoiceIds?.choiceId || "").filter(Boolean).join(" / ");
        out.push({
          ext_id: p.id, variante_id: temOp ? v.id : "", var_v3: v.id, revisao: p.revision ? String(p.revision) : null,
          nome: temOp && nomeVar ? `${p.name} (${nomeVar})` : p.name, sku: v.sku || null, marca: p.brand?.name || null,
          url: p.url?.url || (p.url ? `${p.url.base || ""}${p.url.path || ""}` : null),
          preco: num(v.price?.actualPrice?.amount), visivel: p.visible !== false && v.visible !== false,
          rastreia: v.inventoryStatus?.trackQuantity ?? null, quantidade: null,
          em_estoque: v.inventoryStatus ? v.inventoryStatus.inStock !== false : null, tem_opcoes: temOp,
        });
      }
    }
  }));
  // estoque por variação
  try {
    let cur: string | undefined;
    const porVar = new Map<string, any>();
    for (let i = 0; i < 300; i++) {
      const j = await wix(w, "POST", "/stores/v3/inventory-items/query", { query: { cursorPaging: cur ? { limit: 1000, cursor: cur } : { limit: 1000 } } });
      (j.inventoryItems || []).forEach((it: any) => porVar.set(it.variantId, it));
      cur = j.pagingMetadata?.cursors?.next;
      if (!cur) break;
    }
    for (const o of out) {
      const it = porVar.get(o.var_v3);
      if (!it) continue;
      o.inventario_id = `${it.id}|${it.revision ?? ""}`;
      o.rastreia = !!it.trackQuantity;
      o.quantidade = it.trackQuantity ? num(it.quantity) : null;
      o.em_estoque = it.trackQuantity ? Number(it.quantity) > 0 : it.inStock !== false && it.availabilityStatus !== "OUT_OF_STOCK";
    }
  } catch (_) { /* sem estoque: segue só com preço */ }
  return out.map(({ var_v3, ...o }) => ({ ...o, variante_id: o.variante_id || "", _var: var_v3 }));
}

async function publicarV1(w: Wix, s: any, it: any) {
  if (it.preco != null || it.visivel != null) {
    const product: any = {};
    if (it.preco != null) {
      if (s.variante_id) {
        await wix(w, "PATCH", `/stores/v1/products/${s.ext_id}/variants`, { variants: [{ variantIds: [s.variante_id], price: Number(it.preco) }] });
      } else product.priceData = { price: Number(it.preco) };
    }
    if (it.visivel != null && !s.variante_id) product.visible = !!it.visivel;
    if (Object.keys(product).length) await wix(w, "PATCH", `/stores/v1/products/${s.ext_id}`, { product });
  }
  if (it.em_estoque != null || it.quantidade != null) {
    const rastreia = it.quantidade != null;
    const v: any = { variantId: s.variante_id || VAR0 };
    if (rastreia) v.quantity = Math.max(0, Math.round(Number(it.quantidade)));
    else v.inStock = !!it.em_estoque;
    await wix(w, "PATCH", `/stores/v2/inventoryItems/product/${s.ext_id}`, { inventoryItem: { trackQuantity: rastreia, variants: [v] } });
  }
}

async function publicarV3(w: Wix, s: any, it: any) {
  if (it.preco != null || it.visivel != null) {
    const atual = (await wix(w, "GET", `/stores/v3/products/${s.ext_id}`)).product;
    const product: any = { id: s.ext_id, revision: String(atual.revision) };
    if (it.visivel != null && !s.variante_id) product.visible = !!it.visivel;
    if (it.preco != null) {
      const vs = (atual.variantsInfo?.variants || []).map((v: any) => {
        const alvo = s.variante_id ? v.id === s.variante_id : true;
        return alvo ? { ...v, price: { ...(v.price || {}), actualPrice: { amount: String(Number(it.preco).toFixed(2)) } } } : v;
      });
      product.variantsInfo = { variants: vs };
      if (atual.options) product.options = atual.options;
    }
    await wix(w, "PATCH", `/stores/v3/products/${s.ext_id}`, { product });
  }
  if (it.em_estoque != null || it.quantidade != null) {
    const [invId] = String(s.inventario_id || "").split("|");
    if (!invId) throw new Error("O site não informou o estoque deste produto (inventory item).");
    const inv = (await wix(w, "GET", `/stores/v3/inventory-items/${invId}`)).inventoryItem;
    const item: any = { id: invId, revision: String(inv.revision) };
    if (it.quantidade != null && inv.trackQuantity) item.quantity = Math.max(0, Math.round(Number(it.quantidade)));
    else item.inStock = it.quantidade != null ? Number(it.quantidade) > 0 : !!it.em_estoque;
    await wix(w, "POST", "/stores/v3/bulk/inventory-items/update", { inventoryItems: [{ inventoryItem: item }], reason: "MANUAL", returnEntity: false });
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(token);
    const email = (u?.user?.email || "").toLowerCase();
    if (!email) return json({ erro: "entre de novo no LicitaPro" }, 401);
    const { data: m } = await db.from("equipe").select("ativo,conta_id,contas(codigo,ativa)").eq("email", email).maybeSingle();
    if (!m || !m.ativo || !(m as any).contas?.ativa) return json({ erro: "acesso negado" }, 403);
    const conta = (m as any).conta_id as string;
    const codigo = (m as any).contas.codigo as string;
    const comoUsuario = createClient(SB_URL, ANON, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
    const { data: podeVer } = await comoUsuario.rpc("tem_perm", { p: "orcamentos" });
    if (!podeVer) return json({ erro: "sem acesso a Orçamentos" }, 403);

    const { data: cfgRow } = await db.from("orcamentos_config").select("dados").eq("conta_id", conta).maybeSingle();
    const site = String((cfgRow?.dados as any)?.site?.wix_site_id || "").trim();
    const chave = (Deno.env.get(`WIX_API_KEY_${codigo.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`) || "").trim();
    const w: Wix = { chave, site };

    if (body.acao === "status") {
      if (!chave || !site) return json({ configurado: false, tem_chave: !!chave, tem_site: !!site });
      return json({ configurado: true, catalogo: await versao(w) });
    }
    if (!chave) return json({ erro: "A chave da API do Wix ainda não foi guardada no cofre (WIX_API_KEY_" + codigo.toUpperCase() + ")." });
    if (!site) return json({ erro: "Falta o id do site do Wix em Orçamentos → 🌐 Site → Ajustes." });

    if (body.acao === "ler") {
      const cat = await versao(w);
      if (cat === "STORES_NOT_INSTALLED") return json({ erro: "Este site do Wix não tem a loja (Wix Stores) instalada." });
      const lidos = cat === "V3_CATALOG" ? await lerV3(w) : await lerV1(w);
      const { data: antigos } = await db.from("site_produtos").select("id,ext_id,variante_id,produto_id").eq("conta_id", conta).eq("plataforma", "wix");
      const ja = new Map((antigos || []).map((a: any) => [`${a.ext_id}|${a.variante_id}`, a]));
      // liga pelo código (SKU do site = código do PDV) quem ainda não está ligado
      const skus = [...new Set(lidos.map((l) => String(l.sku || "").trim()).filter(Boolean))];
      const porCod = new Map<string, string>();
      for (let i = 0; i < skus.length; i += 200) {
        const { data } = await db.from("produtos").select("id,codigo").eq("conta_id", conta).in("origem", ["pdv", "planilha"]).in("codigo", skus.slice(i, i + 200));
        (data || []).forEach((p: any) => porCod.set(String(p.codigo), p.id));
      }
      const agora = new Date().toISOString();
      let novos = 0;
      const ligar: { ext_id: string; variante_id: string; produto_id: string }[] = [];
      // todas as linhas com as MESMAS colunas: no upsert em lote, coluna que falta numa linha vira NULL nas outras
      // (foi assim que a 1ª leitura de 07/12/2026 apagou ligações); a ligação pelo código vai depois, por update
      const linhas = lidos.map(({ _var, ...l }: any) => {
        const a: any = ja.get(`${l.ext_id}|${l.variante_id}`);
        if (!a) novos++;
        if (!a?.produto_id && l.sku && porCod.has(String(l.sku).trim())) ligar.push({ ext_id: l.ext_id, variante_id: l.variante_id, produto_id: porCod.get(String(l.sku).trim())! });
        return { ...l, inventario_id: l.inventario_id ?? null, conta_id: conta, plataforma: "wix", lido_em: agora };
      });
      for (let i = 0; i < linhas.length; i += 200) {
        const { error } = await db.from("site_produtos").upsert(linhas.slice(i, i + 200), { onConflict: "conta_id,plataforma,ext_id,variante_id" });
        if (error) throw new Error(error.message);
      }
      for (const g of ligar) {
        await db.from("site_produtos").update({ produto_id: g.produto_id, ligado_como: "codigo", ligado_por: email, ligado_em: agora })
          .eq("conta_id", conta).eq("plataforma", "wix").eq("ext_id", g.ext_id).eq("variante_id", g.variante_id).is("produto_id", null);
      }
      const ligados = ligar.length;
      // produtos que saíram do site
      const vivos = new Set(lidos.map((l) => `${l.ext_id}|${l.variante_id}`));
      const sumiram = (antigos || []).filter((a: any) => !vivos.has(`${a.ext_id}|${a.variante_id}`)).map((a: any) => a.id);
      if (sumiram.length) await db.from("site_produtos").delete().in("id", sumiram);
      return json({ ok: true, catalogo: cat, lidos: lidos.length, novos, ligados_pelo_codigo: ligados, sairam: sumiram.length });
    }

    if (body.acao === "publicar") {
      const { data: podeAlt } = await comoUsuario.rpc("pode_alterar", { a: "orcamentos" });
      if (!podeAlt) return json({ erro: "Publicar no site exige permissão para alterar Orçamentos." }, 403);
      const itens: any[] = Array.isArray(body.itens) ? body.itens.slice(0, 2000) : [];
      if (!itens.length) return json({ erro: "nada para publicar" });
      const cat = await versao(w);
      const { data: sps } = await db.from("site_produtos").select("*").eq("conta_id", conta).in("id", itens.map((i) => i.id));
      const porId = new Map((sps || []).map((s: any) => [s.id, s]));
      const falhas: any[] = [], feitos: any[] = [];
      const inicio = Date.now();
      for (const it of itens) {
        const s: any = porId.get(it.id);
        if (!s) { falhas.push({ id: it.id, erro: "produto do site não encontrado" }); continue; }
        if (s.nao_mexer) { falhas.push({ id: it.id, nome: s.nome, erro: "marcado para não mexer" }); continue; }
        // só produto conferido publica (pedido do dono, 07/12/2026); "tudo esgotado" vale para todos
        if (!(cfgRow?.dados as any)?.site?.tudo_esgotado && !s.conferido_em) { falhas.push({ id: it.id, nome: s.nome, erro: "falta conferir a ligação com o PDV (✅ Ligados)" }); continue; }
        if (Date.now() - inicio > 120_000) { falhas.push({ id: it.id, nome: s.nome, erro: "tempo esgotado: publique de novo para terminar" }); continue; }
        try {
          if (cat === "V3_CATALOG") await publicarV3(w, s, it); else await publicarV1(w, s, it);
          const de = { preco: s.preco, visivel: s.visivel, em_estoque: s.em_estoque, quantidade: s.quantidade };
          const para: any = {};
          for (const k of ["preco", "visivel", "em_estoque", "quantidade"]) if (it[k] != null) para[k] = it[k];
          const upd: any = { ...para, lido_em: new Date().toISOString() };
          if (it.quantidade != null) { upd.rastreia = true; upd.em_estoque = Number(it.quantidade) > 0; }
          await db.from("site_produtos").update(upd).eq("id", s.id);
          feitos.push({ site_produto_id: s.id, nome: s.nome, de, para });
        } catch (e) { falhas.push({ id: s.id, nome: s.nome, erro: (e as Error).message.slice(0, 300) }); }
        await espera(150);
      }
      await db.from("site_publicacoes").insert({ conta_id: conta, por: email, mudancas: feitos, ok: feitos.length, falhas });
      return json({ ok: feitos.length, falhas });
    }
    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    return json({ erro: (e as Error).message || String(e) }, 200);
  }
});
