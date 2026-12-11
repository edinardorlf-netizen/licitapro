// =====================================================================
// LicitaPro · radar de editais (Supabase Edge Function "licita-radar")
//
//   ?tarefa=radar            → (agendador, com chave) lê os editais publicados no PNCP nos estados
//                              de cada empresa, de todos os tipos, continuando de onde parou
//   ?tarefa=documentos       → (agendador) só busca documentos e itens dos relevantes pendentes
//   { acao: "radar" }        → (app) roda o radar agora
//   { acao: "edital", id }   → (app) busca agora o detalhe completo de um edital:
//                              dados, documentos e itens publicados no PNCP
// Só leitura de dados públicos do PNCP.
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SB_URL, SERVICE, { auth: { persistSession: false } });

const PNCP = "https://pncp.gov.br";
const UA = "LicitaPro/1.0 (acompanhamento de processos publicos)";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class Limite extends Error {}

let lastPncp = 0;
let bloqueadoAte = 0; // a função fica viva entre rodadas: o bloqueio precisa vencer sozinho
// deno-lint-ignore no-explicit-any
async function pncpGet(path: string): Promise<any> {
  if (Date.now() < bloqueadoAte) throw new Limite("PNCP pediu para esperar");
  // O PNCP aceita poucas consultas por minuto: uma a cada 4,5 s fica dentro do limite.
  const wait = lastPncp + 4500 - Date.now();
  if (wait > 0) await sleep(wait);
  lastPncp = Date.now();
  const r = await fetch(PNCP + path, { headers: { Accept: "application/json", "User-Agent": UA }, signal: AbortSignal.timeout(30_000) });
  if (r.status === 429) { bloqueadoAte = Date.now() + 60_000; throw new Limite("PNCP pediu para esperar"); }
  if (r.status === 204 || r.status === 404) return null;
  if (!r.ok) throw new Error(`PNCP respondeu ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// Datas do PNCP vêm no horário de Brasília sem fuso.
const brt = (s?: string | null) => (s ? (/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}-03:00`) : null);
const ymd = (d: Date) => {
  const b = new Date(d.getTime() - 3 * 3600e3);
  return `${b.getUTCFullYear()}${String(b.getUTCMonth() + 1).padStart(2, "0")}${String(b.getUTCDate()).padStart(2, "0")}`;
};
const limpaObjeto = (s?: string | null) => (s || "").replace(/^\s*\[[^\]]{2,40}\]\s*-\s*/, "").trim();

function portalDe(link?: string | null, sistema?: string | null): string {
  const l = (link || "").toLowerCase();
  const s = (sistema || "").toLowerCase();
  if (l.includes("portaldecompraspublicas") || s.startsWith("ecustomize")) return "pcp";
  if (l.includes("licitardigital") || l.includes("ammlicita") || s.startsWith("licitar digital")) return "licitar";
  if (l.includes("cnetmobile") || l.includes("compras.gov.br") || s === "compras.gov.br") return "comprasgov";
  if (l.includes("bllcompras") || s.startsWith("bll")) return "bll";
  if (l.includes("licitacoes-e") || s.startsWith("licitações-e")) return "licitacoes-e";
  if (l.includes("compras.mg.gov.br") || s.startsWith("portal de compras do estado de minas")) return "mg";
  if (l.includes("bnccompras") || s.startsWith("bolsa nacional")) return "bnc";
  if (l.includes("licitanet") || s.startsWith("licitanet")) return "licitanet";
  return "outro";
}

// Cada conta (empresa cliente) tem o seu radar: estados, categorias e palavras dela.
async function contasDoRadar(): Promise<{ id: string; ufs: string[] }[]> {
  const { data, error } = await db.from("contas").select("id,uf,config(uf,ufs)").eq("ativa", true).order("criado_em");
  if (error) throw new Error(`Erro ao ler as contas: ${error.message}`);
  // deno-lint-ignore no-explicit-any
  return (data || []).map((c: any) => {
    const cfg = Array.isArray(c.config) ? c.config[0] : c.config;
    return { id: c.id, ufs: cfg?.ufs?.length ? cfg.ufs : [cfg?.uf || c.uf || "MG"] };
  });
}
// A classificação (categorias marcadas + palavras extras) é feita no banco, pelo gatilho
// editais_classificar, para valer igual aqui e quando a equipe muda as categorias no app.

// ---------- Detalhe do edital: dados completos, documentos e itens ----------
async function detalharEdital(ed: { id: string; cnpj: string; ano: number; seq: number }) {
  const base = `/api/pncp/v1/orgaos/${ed.cnpj}/compras/${ed.ano}/${ed.seq}`;
  // deno-lint-ignore no-explicit-any
  const det: any = await pncpGet(`/api/consulta/v1/orgaos/${ed.cnpj}/compras/${ed.ano}/${ed.seq}`);
  // deno-lint-ignore no-explicit-any
  const arqs: any[] = (await pncpGet(`${base}/arquivos`)) || [];
  // deno-lint-ignore no-explicit-any
  const brutos: any[] = [];
  for (let pg = 1; pg <= 4; pg++) {
    // deno-lint-ignore no-explicit-any
    const r: any[] = (await pncpGet(`${base}/itens?pagina=${pg}&tamanhoPagina=500`)) || [];
    brutos.push(...r);
    if (r.length < 500) break;
  }
  const documentos = arqs
    .filter((a) => a.statusAtivo !== false)
    .map((a) => ({
      titulo: a.titulo || a.tipoDocumentoNome || "Documento",
      tipo: a.tipoDocumentoNome || null,
      // O PNCP às vezes devolve o link com uma porta interna (pncp.gov.br:57738); monta o link público.
      url: a.sequencialDocumento != null
        ? `${PNCP}/pncp-api/v1/orgaos/${ed.cnpj}/compras/${ed.ano}/${ed.seq}/arquivos/${a.sequencialDocumento}`
        : String(a.url || a.uri || "").replace(/^https?:\/\/pncp\.gov\.br:\d+/i, PNCP),
      publicado: brt(a.dataPublicacaoPncp),
    }));
  const itens = brutos.map((i) => ({
    n: i.numeroItem,
    d: i.descricao,
    q: i.quantidade,
    u: i.unidadeMedida,
    vu: i.orcamentoSigiloso ? null : i.valorUnitarioEstimado,
    vt: i.orcamentoSigiloso ? null : i.valorTotal,
    b: i.tipoBeneficioNome || null,
    s: i.situacaoCompraItemNome || null,
  }));
  const info = det ? {
    complemento: det.informacaoComplementar || null,
    modo_disputa: det.modoDisputaNome || null,
    amparo: det.amparoLegal?.nome || null,
    instrumento: det.tipoInstrumentoConvocatorioNome || null,
    criterio: brutos[0]?.criterioJulgamentoNome || null,
  } : null;
  const patch: Record<string, unknown> = { documentos, itens, info, detalhe_em: new Date().toISOString() };
  if (det) {
    if (det.objetoCompra) patch.objeto = limpaObjeto(det.objetoCompra);
    if (det.situacaoCompraNome) patch.situacao = det.situacaoCompraNome;
    if (det.dataEncerramentoProposta) patch.encerramento_propostas = brt(det.dataEncerramentoProposta);
    if (det.dataAberturaProposta) patch.abertura_propostas = brt(det.dataAberturaProposta);
    if (det.linkSistemaOrigem) patch.link_origem = det.linkSistemaOrigem;
    if (det.valorTotalEstimado != null) patch.valor_estimado = det.valorTotalEstimado;
    if (det.unidadeOrgao?.codigoIbge) patch.municipio_ibge = Number(det.unidadeOrgao.codigoIbge);
  }
  const { data, error } = await db.from("editais").update(patch).eq("id", ed.id).select("*").single();
  if (error) throw new Error(`Erro ao salvar o detalhe: ${error.message}`);
  return data;
}

// ---------- Radar ----------
// A busca é pelo OBJETO (categorias e palavras de cada empresa), nunca pelo tipo da licitação: lê todos
// os tipos em que há disputa (o PNCP exige consultar um por vez; fica fora só a inexigibilidade, que não tem).
// Cada página do PNCP é lida uma vez e vale para todas as empresas daquele estado. A tabela radar_leituras
// guarda onde cada leitura (estado × tipo × dia) parou: a rodada seguinte continua dali.
const TIPOS = [6, 8, 4, 5, 7, 12, 1, 2, 3, 10, 11, 13, 15];
const PRINCIPAIS = [6, 8, 4];
const DIAS_ATRAS = 7;
type Leitura = { uf: string; modalidade: number; dia: string; pagina: number; iniciada_em: string | null; concluida_em: string | null; fechada: boolean; falhou_em: string | null };

const diaISO = (d: Date) => new Date(d.getTime() - 3 * 3600e3).toISOString().slice(0, 10);

// O que ler agora, em ordem: hoje e ontem (o que está há mais tempo sem ler primeiro), depois os dias anteriores.
function filaDeLeitura(ufs: string[], salvas: Leitura[], agora: number): Leitura[] {
  const porChave = new Map(salvas.map((l) => [`${l.uf}|${l.modalidade}|${l.dia}`, l]));
  const fila: { l: Leitura; ordem: number[] }[] = [];
  for (let atras = 0; atras <= DIAS_ATRAS; atras++) {
    const dia = diaISO(new Date(agora - atras * 864e5));
    TIPOS.forEach((modalidade, t) => ufs.forEach((uf) => {
      const l = porChave.get(`${uf}|${modalidade}|${dia}`) || { uf, modalidade, dia, pagina: 1, iniciada_em: null, concluida_em: null, fechada: false, falhou_em: null };
      if (l.fechada) return;
      if (l.falhou_em && agora - Date.parse(l.falhou_em) < 20 * 60e3) return; // falhou há pouco: deixa para depois
      const ultima = l.concluida_em ? Date.parse(l.concluida_em) : 0;
      // Dia em andamento: relê de hora em hora os tipos com mais editais e de 4 em 4 horas os outros
      if (atras === 0 && l.pagina === 1 && ultima && agora - ultima < (PRINCIPAIS.includes(modalidade) ? 50 : 240) * 60e3) return;
      fila.push({ l, ordem: [atras <= 1 ? 0 : atras, l.pagina > 1 ? 0 : 1, ultima, t] });
    }));
  }
  fila.sort((x, y) => { for (let i = 0; i < 4; i++) if (x.ordem[i] !== y.ordem[i]) return x.ordem[i] - y.ordem[i]; return 0; });
  return fila.map((x) => x.l);
}

// deno-lint-ignore no-explicit-any
const linhaDoPncp = (d: any) => ({
  controle_pncp: d.numeroControlePNCP,
  cnpj: d.orgaoEntidade?.cnpj,
  ano: d.anoCompra,
  seq: d.sequencialCompra,
  orgao: d.orgaoEntidade?.razaoSocial,
  unidade: d.unidadeOrgao?.nomeUnidade,
  municipio: d.unidadeOrgao?.municipioNome,
  uf: d.unidadeOrgao?.ufSigla,
  municipio_ibge: d.unidadeOrgao?.codigoIbge ? Number(d.unidadeOrgao.codigoIbge) : null,
  modalidade_id: d.modalidadeId,
  modalidade: d.modalidadeNome,
  numero: d.numeroCompra,
  processo_num: d.processo,
  objeto: limpaObjeto(d.objetoCompra),
  valor_estimado: d.valorTotalEstimado,
  srp: d.srp,
  abertura_propostas: brt(d.dataAberturaProposta),
  encerramento_propostas: brt(d.dataEncerramentoProposta),
  publicado_em: brt(d.dataPublicacaoPncp),
  atualizado_pncp: d.dataAtualizacaoGlobal,
  link_origem: d.linkSistemaOrigem,
  sistema: d.usuarioNome,
  portal: portalDe(d.linkSistemaOrigem, d.usuarioNome),
  situacao: d.situacaoCompraNome,
  updated_at: new Date().toISOString(),
});

// soConta: "Buscar agora" de uma empresa (lê só os estados dela; o que achar vale para todas).
async function radar(deadline: number, soConta?: string) {
  const contas = await contasDoRadar();
  const ufs = [...new Set(contas.filter((c) => !soConta || c.id === soConta).flatMap((c) => c.ufs))];
  const inicio = diaISO(new Date(Date.now() - DIAS_ATRAS * 864e5));
  const { data: salvas, error: e0 } = await db.from("radar_leituras").select("*").in("uf", ufs).gte("dia", inicio).limit(5000);
  if (e0) throw new Error(`Erro ao ler o andamento da busca: ${e0.message}`);
  // Empresa nova ou estado novo: recebe os editais que outra empresa do mesmo estado já tem (dados públicos)
  const { data: copiados, error: e1 } = await db.rpc("radar_igualar");
  if (e1) console.error("radar_igualar:", e1.message);

  const guardar = async (l: Leitura) => {
    const { error } = await db.from("radar_leituras").upsert(l, { onConflict: "uf,modalidade,dia" });
    if (error) throw new Error(`Erro ao guardar o andamento da busca: ${error.message}`);
  };
  let lidos = 0, paginas = 0, falhas = 0, parcial = false, aviso = "";
  const relevantes = new Set<string>();
  varredura:
  for (const l of filaDeLeitura(ufs, (salvas || []) as Leitura[], Date.now())) {
    if (l.pagina === 1) l.iniciada_em = new Date().toISOString();
    for (; l.pagina <= 60; l.pagina++) {
      if (Date.now() > deadline - 15_000) { parcial = true; break varredura; }
      const dia = l.dia.replaceAll("-", "");
      // deno-lint-ignore no-explicit-any
      let res: any;
      try {
        res = await pncpGet(`/api/consulta/v1/contratacoes/publicacao?dataInicial=${dia}&dataFinal=${dia}&codigoModalidadeContratacao=${l.modalidade}&uf=${l.uf}&pagina=${l.pagina}&tamanhoPagina=50`);
      } catch (e) {
        parcial = true;
        if (e instanceof Limite) { aviso = "O PNCP pediu uma pausa; o restante entra na próxima rodada."; break varredura; }
        console.error(`PNCP ${l.uf}/${l.modalidade}/${l.dia} pág. ${l.pagina}:`, String(e));
        l.falhou_em = new Date().toISOString();
        await guardar(l);
        if (++falhas >= 3) { aviso = "O PNCP está com erro agora; o restante entra na próxima rodada."; break varredura; }
        continue varredura;
      }
      paginas++;
      // deno-lint-ignore no-explicit-any
      const lista: any[] = ((res && res.data) || []).filter((d: any) => d.numeroControlePNCP);
      if (lista.length) {
        // a mesma compra duas vezes na página faria o banco recusar a gravação inteira
        const unicos = [...new Map(lista.map((d) => [d.numeroControlePNCP, linhaDoPncp(d)])).values()];
        lidos += unicos.length;
        for (const c of contas.filter((x) => x.ufs.includes(l.uf))) {
          const { data: ok, error } = await db.from("editais").upsert(unicos.map((x) => ({ conta_id: c.id, ...x })), { onConflict: "conta_id,controle_pncp" }).select("controle_pncp,relevante");
          if (error) throw new Error(`Erro ao salvar editais: ${error.message}`);
          if (!soConta || c.id === soConta) (ok || []).forEach((x) => { if (x.relevante) relevantes.add(`${c.id}|${x.controle_pncp}`); });
        }
      }
      if (!lista.length || l.pagina >= (res?.totalPaginas || 1)) break;
      await guardar({ ...l, pagina: l.pagina + 1, falhou_em: null });
    }
    l.concluida_em = new Date().toISOString();
    // O dia só fecha quando a leitura inteira começou depois que ele acabou (com 1 h de folga)
    l.fechada = !!l.iniciada_em && Date.parse(l.iniciada_em) > Date.parse(`${l.dia}T23:59:59-03:00`) + 3600e3;
    l.pagina = 1; l.falhou_em = null;
    await guardar(l);
  }
  return { lidos, relevantes: relevantes.size, paginas, ...(copiados ? { copiados } : {}), ...(parcial ? { parcial: true } : {}), ...(aviso ? { aviso } : {}) };
}

// Documentos e itens dos relevantes ainda abertos: primeiro os nunca buscados, depois os
// buscados há mais de 24 h (para pegar documentos novos e retificações).
async function documentos(deadline: number, contaId?: string) {
  let detalhados = 0, aviso = "";
  const agora = new Date().toISOString();
  const ontem = new Date(Date.now() - 24 * 3600e3).toISOString();
  let q = db.from("editais").select("id,cnpj,ano,seq,detalhe_em");
  if (contaId) q = q.eq("conta_id", contaId);
  const { data: pend } = await q
    .eq("relevante", true).neq("status", "descartado")
    .or(`detalhe_em.is.null,detalhe_em.lt.${ontem}`)
    .gte("encerramento_propostas", agora)
    .order("detalhe_em", { ascending: true, nullsFirst: true })
    .order("encerramento_propostas", { ascending: true }).limit(30);
  for (const ed of pend || []) {
    if (Date.now() > deadline - 15_000) { aviso = "Faltaram documentos de alguns editais; entram na próxima rodada."; break; }
    try { await detalharEdital(ed); detalhados++; } catch (e) { if (e instanceof Limite) { aviso = "O PNCP pediu uma pausa."; break; } }
  }
  return { detalhados, aviso, pendentes: (pend || []).length };
}

// ---------- Entrada ----------
// Permissão por área, igual ao app (perm/alt em App.jsx): o administrador da conta vê e altera tudo;
// os demais precisam de "<área>" (Ver) e, para mudar dados, também de "<área>_alterar" (painel Auraxis).
const podeVer = (m: any, a: string) => m?.papel === "admin" || m?.permissoes?.[a] === true;
const podeAlterar = (m: any, a: string) => m?.papel === "admin" || (m?.permissoes?.[a] === true && m?.permissoes?.[`${a}_alterar`] === true);
const SEM_PERMISSAO = (o: string) => ({ erro: `Seu usuário não tem permissão para ${o}. Peça ao administrador.` });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  const tarefa = url.searchParams.get("tarefa");
  const deadline = Date.now() + 120_000;
  try {
    if (tarefa) {
      const chave = req.headers.get("x-cron-key") || "";
      const { data: seg } = await db.from("segredos").select("valor").eq("chave", "cron").maybeSingle();
      if (!seg || chave !== seg.valor) return json({ erro: "não autorizado" }, 401);
      if (tarefa === "radar") return json(await radar(deadline));
      if (tarefa === "documentos") return json(await documentos(deadline));
      return json({ erro: "tarefa desconhecida" }, 400);
    }
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(token);
    const email = (u?.user?.email || "").toLowerCase();
    if (!email) return json({ erro: "Faça login novamente." }, 401);
    const { data: membro } = await db.from("equipe").select("papel,ativo,conta_id,permissoes,contas(ativa)").eq("email", email).maybeSingle();
    if (!membro || !membro.ativo || !(membro as any).contas?.ativa) return json({ erro: "Seu acesso ainda não foi liberado pelo administrador." }, 403);

    const body = await req.json().catch(() => ({}));
    if (body.acao === "edital") {
      if (!podeVer(membro, "radar")) return json(SEM_PERMISSAO("ver a Busca de Editais"), 403);
      const { data: ed } = await db.from("editais").select("id,cnpj,ano,seq").eq("id", String(body.id || "")).eq("conta_id", membro.conta_id).maybeSingle();
      if (!ed) return json({ erro: "Edital não encontrado." }, 404);
      return json({ edital: await detalharEdital(ed) });
    }
    if (body.acao === "radar") {
      if (!podeAlterar(membro, "radar")) return json(SEM_PERMISSAO("rodar a Busca de Editais"), 403);
      return json(await radar(deadline, membro.conta_id));
    }
    return json({ erro: "Ação desconhecida." }, 400);
  } catch (e) {
    const msg = e instanceof Limite ? "O PNCP está limitando consultas agora. Tente de novo em alguns minutos." : String((e as Error).message || e);
    return json({ erro: msg }, 500);
  }
});
