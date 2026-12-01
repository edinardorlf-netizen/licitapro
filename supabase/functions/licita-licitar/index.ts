// =====================================================================
// LicitaPro · teste da API de parceiros do Licitar Digital (só consulta)
//
//   GET ?id=<processo>&uf=MG   (cabeçalho x-cron-key = segredos.cron)
//   → confere as credenciais (Secrets LICITAR_CLIENT_ID, LICITAR_CLIENT_SECRET, LICITAR_API_BASE)
//     e mostra o formato das respostas, sem devolver as chaves.
// O acompanhamento de verdade fica na função "licita" (verificarProcesso).
// O Licitar não permite robô de lances (resposta da plataforma em 26/11/2026).
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const LIC_ID = Deno.env.get("LICITAR_CLIENT_ID") || "";
const LIC_SECRET = Deno.env.get("LICITAR_CLIENT_SECRET") || "";
const LIC_BASE = (Deno.env.get("LICITAR_API_BASE") || "https://app-qa.licitardigital.com.br/api/v1").replace(/\/+$/, "");
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b, null, 1), { status: s, headers: { "Content-Type": "application/json" } });

async function get(path: string) {
  await new Promise((r) => setTimeout(r, 1500));
  const r = await fetch(`${LIC_BASE}/${path}`, { headers: { Accept: "application/json", Authorization: `Basic ${btoa(`${LIC_ID}:${LIC_SECRET}`)}` } });
  const t = await r.text();
  let corpo: any = null;
  try { corpo = t ? JSON.parse(t) : null; } catch { corpo = t.slice(0, 300); }
  return { status: r.status, corpo };
}

Deno.serve(async (req) => {
  const { data: seg } = await db.from("segredos").select("valor").eq("chave", "cron").maybeSingle();
  if (!seg || (req.headers.get("x-cron-key") || "") !== seg.valor) return json({ erro: "não autorizado" }, 401);
  if (!LIC_ID || !LIC_SECRET) return json({ ok: false, erro: "Faltam os Secrets LICITAR_CLIENT_ID e LICITAR_CLIENT_SECRET." });
  const u = new URL(req.url);
  // ?prop=<id>: formato das propostas de um processo (para achar os processos em que a empresa participa)
  if (u.searchParams.get("prop")) {
    const r = await get(`partner/process?id=${u.searchParams.get("prop")}&include=proposals`);
    const d = r.corpo?.data || {};
    const props = d.proposals || d.lotsItems?.flatMap((l: any) => l.proposals || []) || [];
    return json({ status: r.status, orgao: d.organization || null, chaves_processo: Object.keys(d), qtd: props.length, chaves_proposta: props[0] ? Object.keys(props[0]) : [], amostra: props.slice(0, 2) });
  }
  // ?pncp=<id>,<id>…: link do PNCP de cada processo (para cadastrar no LicitaPro)
  if (u.searchParams.get("pncp")) {
    const out: any[] = [];
    for (const id of u.searchParams.get("pncp")!.split(",").map((x) => x.replace(/\D/g, "")).filter(Boolean).slice(0, 20)) {
      const r = await get(`partner/process?id=${id}`);
      const d = r.corpo?.data || {};
      out.push({ id, status: r.status, numero: d.processNumber, orgao: d.organization?.name, publicado: d.publishedDate, pncp: d.pncpLink || null });
    }
    return json(out);
  }
  // ?ganhos=<id>,<id>…&cnpj=…: itens das propostas vencedoras (status "winner") do CNPJ, com valor final e marca
  if (u.searchParams.get("ganhos")) {
    const cnpj = (u.searchParams.get("cnpj") || "").replace(/\D/g, "");
    const out: any[] = [];
    for (const id of u.searchParams.get("ganhos")!.split(",").map((x) => x.replace(/\D/g, "")).filter(Boolean).slice(0, 10)) {
      const r = await get(`partner/process?id=${id}&include=proposals`);
      const props = (r.corpo?.data?.proposals || []).filter((p: any) => String(p.docNumber || "").replace(/\D/g, "") === cnpj);
      const resumo: Record<string, number> = {};
      for (const p of props) resumo[p.statusFinalClassification || "?"] = (resumo[p.statusFinalClassification || "?"] || 0) + 1;
      out.push({ id, status: r.status, resumo, itens: props.filter((p: any) => p.statusFinalClassification === "winner").flatMap((p: any) => (p.proposalItems || []).map((i: any) => ({
        lote: p.lotNumber, item: i.itemNumber, qtd: i.quantity, inicial: i.initialValue, final: i.finalValue, marca: String(i.mark || i.manufacturer || "").trim() || null, modelo: String(i.modelVersion || "").trim() || null,
      }))) });
    }
    return json(out);
  }
  // ?auto=1: continua a varredura guardada em licitar_varredura (um pedaço por chamada; o cron chama a cada 2 min).
  if (u.searchParams.get("auto")) {
    const { data: v } = await db.from("licitar_varredura").select("*").eq("feito", false).order("org").limit(1).maybeSingle();
    if (!v) return json({ fim: true });
    const t0 = Date.now();
    let prox = v.proximo, total = v.total, achados = v.achados || [], limitado = false;
    const l = await get(`partner/process?state=MG&disputeDateFrom=${v.de}&disputeDateTo=${v.ate}&limit=100&offset=${prox}&orderBy=id&order=asc&organizationDocNumber=${v.org}`);
    if (l.status === 429) return json({ espera: true });
    if (l.status !== 200) return json({ status: l.status, resposta: l.corpo });
    total = l.corpo?.pagination?.total ?? total;
    const lista = l.corpo?.data || [];
    for (const x of lista) {
      if (Date.now() - t0 > 100000) break;
      const r = await fetch(`${LIC_BASE}/partner/process?id=${x.id}&include=proposals`, { headers: { Accept: "application/json", Authorization: `Basic ${btoa(`${LIC_ID}:${LIC_SECRET}`)}` } });
      await new Promise((r2) => setTimeout(r2, 2000)); // ~30 por minuto: sobra limite para a função licita
      if (r.status === 429) { limitado = true; break; }
      prox++;
      const d = (await r.json().catch(() => ({})))?.data || {};
      const nossas = (d.proposals || []).filter((p: any) => String(p.docNumber || "").replace(/\D/g, "") === v.cnpj);
      if (nossas.length) achados.push({ id: x.id, numero: x.processNumber, disputa: x.startDateTimeToDispute, etapa: x.stage?.description, cancelado: x.isItCanceled, finalizado: x.isItFinished,
        lotes: nossas.map((p: any) => ({ lote: p.lotNumber, ranking: p.providerRanking, status: p.statusFinalClassification, valor: p.finalValueProposal })) });
    }
    const feito = !limitado && (lista.length === 0 || prox >= (total ?? 0));
    await db.from("licitar_varredura").update({ proximo: prox, total, achados, feito, atualizado_em: new Date().toISOString() }).eq("org", v.org);
    return json({ org: v.nome, proximo: prox, total, feito, achados: achados.length, limitado });
  }
  // ?varrer=1&de=AAAA-MM-DD&ate=AAAA-MM-DD&offset=N&cnpj=...: lê até 100 processos de MG com disputa no
  // intervalo e devolve os que têm proposta do CNPJ (só aparecem depois que a sessão abre).
  if (u.searchParams.get("varrer")) {
    const de = u.searchParams.get("de"), ate = u.searchParams.get("ate"), off = Number(u.searchParams.get("offset") || 0);
    const cnpj = (u.searchParams.get("cnpj") || "").replace(/\D/g, "");
    const lim = Number(u.searchParams.get("limit") || 90);
    const org = (u.searchParams.get("org") || "").replace(/\D/g, "");
    const l = await get(`partner/process?state=MG&disputeDateFrom=${de}&disputeDateTo=${ate}&limit=${lim}&offset=${off}&orderBy=id&order=asc${org ? `&organizationDocNumber=${org}` : ""}`);
    if (l.status !== 200) return json({ status: l.status, resposta: l.corpo });
    const achados: any[] = []; let lidos = 0;
    const t0 = Date.now();
    for (const x of l.corpo?.data || []) {
      if (Date.now() - t0 > 125000) break;
      if (!cnpj) break;
      await new Promise((r) => setTimeout(r, 0));
      const r = await fetch(`${LIC_BASE}/partner/process?id=${x.id}&include=proposals`, { headers: { Accept: "application/json", Authorization: `Basic ${btoa(`${LIC_ID}:${LIC_SECRET}`)}` } });
      await new Promise((r2) => setTimeout(r2, 1050));
      lidos++;
      if (r.status === 429) return json({ status: 429, lidos, achados, parou_em: x.id });
      const d = (await r.json().catch(() => ({})))?.data || {};
      const nossas = (d.proposals || []).filter((p: any) => String(p.docNumber || "").replace(/\D/g, "") === cnpj);
      if (nossas.length) achados.push({ id: x.id, numero: x.processNumber, orgao: d.organization?.name || d.organizationUnit?.name, disputa: x.startDateTimeToDispute, etapa: x.stage?.description, cancelado: x.isItCanceled,
        lotes: nossas.map((p: any) => ({ lote: p.lotNumber, ranking: p.providerRanking, status: p.statusFinalClassification, valor: p.finalValueProposal })) });
    }
    return json({ total: l.corpo?.pagination?.total ?? null, offset: off, recebidos: (l.corpo?.data || []).length, lidos, proximo: off + lidos, achados });
  }
  const lista = await get(`partner/process?state=${u.searchParams.get("uf") || "MG"}&limit=5&orderBy=updatedAt&order=desc`);
  if (lista.status !== 200) return json({ ok: false, base: LIC_BASE, status: lista.status, resposta: lista.corpo });
  const id = Number(u.searchParams.get("id") || 0) || lista.corpo?.data?.[0]?.id;
  const proc = await get(`partner/process?id=${id}`);
  const chat = await get(`partner/chats?processId=${id}&limit=5`);
  const avisos = await get(`partner/process-notice?id=${id}`);
  const pedidos = await get(`partner/process-requests?id=${id}`);
  const docs = await get(`partner/processDocuments?processId=${id}`);
  const d = proc.corpo?.data || {};
  return json({
    ok: true, base: LIC_BASE, total_uf: lista.corpo?.pagination?.total ?? null,
    exemplos: (lista.corpo?.data || []).map((x: any) => ({ id: x.id, numero: x.processNumber, etapa: x.stage, disputa: x.startDateTimeToDispute, cancelado: x.isItCanceled, finalizado: x.isItFinished })),
    processo: { id, status: proc.status, numero: d.processNumber, etapa: d.stage, disputa: d.startDateTimeToDispute, lotes: (d.lotsItems || []).slice(0, 5).map((l: any) => ({ lote: l.lotNumber, status: l.lotStatus, deserto: l.isItDeserted, itens: (l.items || []).map((i: any) => i.itemNumber) })) },
    chat: { status: chat.status, total: chat.corpo?.pagination?.total ?? null, amostra: (chat.corpo?.data || []).slice(0, 5) },
    avisos: { status: avisos.status, qtd: (avisos.corpo?.data || []).length },
    pedidos: { status: pedidos.status, chaves: Object.keys(pedidos.corpo?.data || {}) },
    documentos: { status: docs.status, amostra: (docs.corpo?.data || []).slice(0, 3) },
  });
});
