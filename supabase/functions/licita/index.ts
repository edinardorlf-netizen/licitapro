// =====================================================================
// LicitaPro · robô na nuvem (Supabase Edge Function "licita")
//
// Tarefas automáticas (chamadas pelo agendador do banco, com chave):
//   ?tarefa=acompanhar  → confere os processos cadastrados e registra movimentações
// Ações do app (com login de alguém da equipe):
//   { acao: "cadastrar", entrada, portal?, data? } → cadastra um processo a partir de um link, do
//                                    número de controle do PNCP ou do ID do processo no portal
//   { acao: "verificar", id }       → confere um processo agora
//
// Fontes: PNCP (dados públicos de todos os portais) e as páginas públicas do
// Portal de Compras Públicas (chat da sessão, situação, itens e documentos).
// O radar de editais fica na função "licita-radar" e a puxada com login, na "licita-sinc".
// Licitar Digital: PNCP + API de parceiros (chat, avisos, pedidos, situação), quando há credenciais.
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SB_URL, SERVICE, { auth: { persistSession: false } });

const PNCP = "https://pncp.gov.br";
const PCP_API = "https://compras.api.portaldecompraspublicas.com.br";
const APP_URL = "https://licitapro.auraxistec.com.br/";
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
let limiteExec = Infinity; // horário-limite da execução atual (as funções têm ~150 s)
// A partir desta data, nº do processo, modalidade e registro de preços são gravados (do PNCP) nos processos novos.
const NOVOS_DESDE = "2026-11-24T00:00:00-03:00";

// ---------- Acesso às fontes, com ritmo controlado ----------
let lastPncp = 0;
let pncpBloqueado = false;
let lastPcp = 0;
let pcpBloqueado = false;

// Toda consulta a uma fonte de fora tem prazo: portal que não responde não segura a execução inteira (23/12/2026).
const PRAZO_FONTE = 25_000;
async function buscarFonte(nome: string, url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(PRAZO_FONTE) });
  } catch (e) {
    const n = (e as Error)?.name || "";
    if (n === "TimeoutError" || n === "AbortError") throw new Error(`${nome} demorou para responder; tentaremos de novo mais tarde.`);
    throw new Error(`${nome} está fora do ar; tentaremos de novo mais tarde.`);
  }
}
// Pausa pedida por uma fonte (resposta 429): fica gravada em fontes_pausa, para as próximas execuções (e o
// agendador) não baterem de novo antes da hora. O tempo vem do cabeçalho Retry-After; sem ele, 10 minutos.
async function pausarFonte(fonte: string, r: Response) {
  const ra = Number(r.headers.get("retry-after"));
  const min = Math.min(60, Math.max(5, isFinite(ra) && ra > 0 ? Math.ceil(ra / 60) : 10));
  try { await db.from("fontes_pausa").upsert({ fonte, ate: new Date(Date.now() + min * 60e3).toISOString(), motivo: "429" }); } catch (_) { /* segue */ }
}
async function fontePausada(fonte: string): Promise<boolean> {
  try {
    const { data } = await db.from("fontes_pausa").select("ate").eq("fonte", fonte).maybeSingle();
    return !!(data && new Date(data.ate).getTime() > Date.now());
  } catch (_) { return false; }
}

async function pncpGet(path: string): Promise<any> {
  if (pncpBloqueado) throw new Limite("PNCP pediu para esperar");
  // O PNCP aceita poucas consultas por minuto: uma a cada 4,5 s fica dentro do limite.
  const wait = lastPncp + 4500 - Date.now();
  if (wait > 0) await sleep(wait);
  lastPncp = Date.now();
  const r = await buscarFonte("O PNCP", PNCP + path, { headers: { Accept: "application/json", "User-Agent": UA } });
  if (r.status === 429) { pncpBloqueado = true; await pausarFonte("pncp", r); throw new Limite("PNCP pediu para esperar"); }
  if (r.status === 204 || r.status === 404) return null;
  if (!r.ok) throw new Error(`PNCP respondeu ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

async function pcpGet(path: string): Promise<any> {
  if (pcpBloqueado) throw new Error("O Portal de Compras Públicas pediu uma pausa; tentaremos de novo mais tarde.");
  const wait = lastPcp + 700 - Date.now();
  if (wait > 0) await sleep(wait);
  lastPcp = Date.now();
  const r = await buscarFonte("O Portal de Compras Públicas", PCP_API + path, { headers: { Accept: "application/json", "User-Agent": UA } });
  if (r.status === 429) { pcpBloqueado = true; throw new Error("O Portal de Compras Públicas pediu uma pausa; tentaremos de novo mais tarde."); }
  if (r.status === 204 || r.status === 404) return null;
  if (!r.ok) throw new Error(`Portal de Compras Públicas respondeu ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// ---------- Compras.gov.br (dados abertos do governo, sem chave) ----------
// Só consulta o que é público. A página do processo e a sala têm captcha: o LicitaPro não entra lá;
// chat e convocações chegam pelo aplicativo oficial Compras.gov.br, no celular de quem acompanha.
// Se o serviço falhar, devolve null e o acompanhamento segue só pelo PNCP.
const CGOV_API = "https://dadosabertos.compras.gov.br/modulo-contratacoes";
async function comprasGovGet(recurso: string, params: Record<string, string>): Promise<any[] | null> {
  try {
    const r = await fetch(`${CGOV_API}/${recurso}?${new URLSearchParams(params)}`, { headers: { Accept: "application/json", "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return null;
    const j = await r.json();
    return Array.isArray(j?.resultado) ? j.resultado : null;
  } catch (_) { return null; }
}
// Número da compra (17 dígitos: UASG + modalidade + número + ano), solto ou no link (…compra=…)
const compraGovDe = (txt?: string | null) => ((txt || "").match(/[?&]compra=(\d{17})(?!\d)/i) || (txt || "").trim().match(/^(\d{17})$/) || [])[1] || null;
async function acharCompraGov(idCompra: string): Promise<{ cnpj: string; ano: number; seq: number } | null> {
  const r = await comprasGovGet("1.1_consultarContratacoes_PNCP_14133_Id", { tipo: "idCompra", codigo: idCompra });
  const m = String(r?.[0]?.numeroControlePNCP || "").match(/^(\d{14})-\d-(\d+)\/(\d{4})$/);
  return m ? { cnpj: m[1], seq: Number(m[2]), ano: Number(m[3]) } : null;
}

// ---------- Licitar Digital (API de parceiros, só consulta) ----------
// Credenciais nos Secrets das Edge Functions: LICITAR_CLIENT_ID, LICITAR_CLIENT_SECRET e LICITAR_API_BASE
// (homologação: https://app-qa.licitardigital.com.br/api/v1 · produção: https://app.licitardigital.com.br/api/v1).
// Sem as credenciais, o Licitar continua acompanhado só pelo PNCP. O limite da plataforma é 60 consultas
// por minuto; aqui fica uma a cada 2,2 s (~27/min), para sobrar folga quando duas execuções se cruzam.
// A API não dá lance: o Licitar não permite robô de lances (resposta da plataforma em 26/11/2026).
const LIC_ID = Deno.env.get("LICITAR_CLIENT_ID") || "";
const LIC_SECRET = Deno.env.get("LICITAR_CLIENT_SECRET") || "";
const LIC_BASE = (Deno.env.get("LICITAR_API_BASE") || "https://app-qa.licitardigital.com.br/api/v1").replace(/\/+$/, "");
const licitarLigado = !!(LIC_ID && LIC_SECRET);
let lastLic = 0;
let licBloqueado = false;
async function licitarGet(path: string): Promise<any> {
  if (licBloqueado) return null;
  const wait = lastLic + 2200 - Date.now();
  if (wait > 0) await sleep(wait);
  lastLic = Date.now();
  const r = await buscarFonte("O Licitar Digital", `${LIC_BASE}/${path.replace(/^\/+/, "")}`, {
    headers: { Accept: "application/json", "User-Agent": UA, Authorization: `Basic ${btoa(`${LIC_ID}:${LIC_SECRET}`)}` },
  });
  if (r.status === 429) { licBloqueado = true; return null; }
  if (r.status === 401 || r.status === 403) throw new Error(`Licitar Digital recusou as credenciais da API (${r.status}). Confira LICITAR_CLIENT_ID/SECRET e LICITAR_API_BASE.`);
  if (r.status === 204 || r.status === 404) return null;
  if (!r.ok) throw new Error(`Licitar Digital respondeu ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
// ID do processo no Licitar (o mesmo do link "…/pesquisa/120355"; a AMM Licita usa a mesma plataforma).
const licitarIdDe = (link?: string | null) => Number(((link || "").match(/(?:licitardigital|ammlicita)[^\s]*\/pesquisa\/(\d+)/i) || [])[1] || 0) || null;
const semHtml = (s?: string | null) => (s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
// Fase do processo no Licitar → palavras que as regras de etapa já entendem.
function situacaoLicitar(d: any): string {
  if (d.isItCanceled) return "Cancelado";
  const st = String(d.stage?.description || "").toLowerCase();
  if (/contract|homolog/.test(st)) return "Homologado (contrato)";
  if (/adjudic/.test(st)) return "Adjudicado";
  if (d.isItFinished) return "Finalizado";
  if (/suspen/.test(st)) return "Suspenso";
  if (/appeal|recurs/.test(st)) return "Em andamento: recurso";
  if (/habilit|qualif/.test(st)) return "Em andamento: habilitação";
  if (/decision|judg|accept|negotia/.test(st)) return "Em andamento: julgamento";
  if (/dispute|bid|lance/.test(st)) return "Em andamento: disputa";
  if (/proposal|publish|receiv|open/.test(st)) return "Recebendo propostas";
  return st ? `Licitar Digital: ${d.stage.description}` : "Licitar Digital";
}
const LOTE_SIT: Record<string, string> = {
  deserted: "Deserto", frustrated: "Fracassado", canceled: "Cancelado", cancelled: "Cancelado",
  negotiation_finished: "Finalizado", finished: "Finalizado",
};

// ---------- Utilidades ----------
const norm = (s: string) =>
  ` ${(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

// Datas do PNCP vêm no horário de Brasília sem fuso.
const brt = (s?: string | null) => (s ? (/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}-03:00`) : null);
const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
const money = (v: number | null | undefined) =>
  v == null ? "" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtDT = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() - 3 * 3600e3);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)} às ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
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
const pcpPathDe = (link?: string | null) => {
  const m = (link || "").match(/portaldecompraspublicas\.com\.br\/processos\/([^?#]+)/i);
  return m ? m[1].replace(/\/+$/, "") : null;
};
const pcpCodigoDe = (path?: string | null) => {
  const m = (path || "").match(/-(\d+)$/);
  return m ? Number(m[1]) : null;
};

// ---------- Movimentações ----------
type Mov = {
  processo_id: string; fonte: string; tipo: string; titulo: string; detalhe?: string | null; link?: string | null;
  autor?: string | null; ocorrido_em: string; importante: boolean; historico: boolean; chave: string;
};

const ALERTA_CHAT = [
  "vencedor", "vencedora", "habilitad", "inabilitad", "desclassific", "recurso", "convoc", "diligenc", "suspens",
  "suspend", "reabert", "retomad", "negocia", "contraproposta", "adjudic", "homolog", "cancelad", "revogad", "anulad",
  "fracassad", "desert", "iniciad", "encerrad", "prazo", "anexo", "documentos complementares", "proposta ajustada",
];

function importanteChat(frase: string, empresa: string[]) {
  const t = norm(frase);
  const digitos = (frase || "").replace(/\D/g, "");
  if (empresa.some((e) => e.length > 3 && (/^\d{14}$/.test(e) ? digitos.includes(e) : t.includes(` ${e} `)))) return true;
  return ALERTA_CHAT.some((k) => t.includes(` ${k}`));
}

// O nome (ou CNPJ) que aparece no portal é de uma das nossas empresas?
function ehNosso(texto: string, empresa: string[]) {
  const t = norm(texto);
  const dig = (texto || "").replace(/\D/g, "");
  return empresa.some((e) => (/^\d{14}$/.test(e) ? dig.includes(e) : t.includes(` ${e} `)));
}

// ---------- Etapa automática ----------
// Etapas pela Lei 14.133 (art. 17) e pelas situações dos portais. Depois da vitória, "Ata / contrato"
// e "Empenho / entrega" são marcadas pela equipe. O resultado (ganhamos, perdemos…) fica num campo à parte.
const NOME_ETAPA: Record<string, string> = {
  analise: "Em análise", participar: "Vamos participar", proposta: "Proposta enviada", suspenso: "Suspenso / em republicação",
  disputa: "Disputa de lances", julgamento: "Julgamento / aceitação", habilitacao: "Habilitação", recurso: "Recurso",
  homologacao: "Adjudicação / homologação", ata: "Ata / contrato assinado", execucao: "Empenho / entrega", concluido: "Concluído",
};
const NOME_RESULTADO: Record<string, string> = {
  ganhamos: "Ganhamos", ganhamos_parte: "Ganhamos parte dos itens", perdemos: "Perdemos", desistimos: "Desistimos", cancelado: "Cancelado / deserto / fracassado",
};
const ORDEM_ETAPA: Record<string, number> = {
  analise: 0, participar: 1, proposta: 2, disputa: 3, julgamento: 4, habilitacao: 5, recurso: 6, homologacao: 7, ata: 8, execucao: 9, concluido: 10,
};
const POS_VITORIA = ["ata", "execucao", "concluido"];
// A etapa só anda para frente. "Suspenso" pode vir de qualquer fase e, ao sair, volta para a fase em que estava.
// Ata, execução e concluído não são mais mexidos pelo robô.
function podeMudar(p: any, para: string) {
  const de = p.etapa;
  if (de === para || POS_VITORIA.includes(de)) return false;
  if (para === "suspenso") return true;
  if (de === "suspenso") return (ORDEM_ETAPA[para] ?? 0) >= (ORDEM_ETAPA[p.etapa_antes || "proposta"] ?? 0);
  return (ORDEM_ETAPA[para] ?? 0) > (ORDEM_ETAPA[de] ?? 0);
}

// Situações oficiais do Portal de Compras Públicas (tabela do próprio site do portal).
// Processo: Aguardando início de recebimento de propostas, Recebendo Propostas, Aguardando Início de Sessão,
//   Suspenso antes da abertura, Em republicação, Sessão Pública Iniciada, Em Andamento, Suspenso,
//   Encaminhado p/ Adjudicação-Homologação, Adjudicado, Homologado, Finalizado, Cancelado, Revogado, Anulado, Fracassado, Deserto.
// Item: Fechado, Aberto, Suspenso, Em processo de desempate, Empate Lei 123, Agendamento da Lei 123, Aguardando Encerramento,
//   Tempo Aleatório, Iminência de Fechamento, Encerrado, Em Negociação, Recebendo Documentos, Analisando documentação, Aceito,
//   Fornecedor divulgado, Fornecedor Habilitado, Empate Lei 123 na Habilitação/Adjudicação/Homologação, Adjudicado, Homologado,
//   Finalizado, Cancelado (na Adjudicação/Homologação), Anulado, Revogado, Deserto, Fracassado, Recebendo Propostas, Em Republicação.
const IT_SEM = /cancelad|anulad|revogad|desert|fracassad/i;
const IT_FINAL = /adjudicad|homologad|empate lei 123 na (adjudica|homologa)|finalizad/i;
const IT_JULG = /^encerrado|negocia|aceito|fornecedor divulgado/i; // julgamento/aceitação da proposta
const IT_HAB = /recebendo documentos|analis|an[aá]lise de doc|habilitad|empate lei 123 na habilita/i; // habilitação
const IT_LANCES = /^aberto$|desempate|^empate lei 123$|agendamento da lei 123|aguardando encerramento|tempo aleat|imin[eê]ncia de fechamento/i;
const PR_SEM = /cancelad|revogad|anulad|fracassad|desert/i;
const PR_FINAL = /encaminhado|adjudica|homolog|finalizad/i;
const PR_SUSP = /suspens|republica/i;
const PR_SESSAO = /sess[aã]o p[uú]blica iniciada|em andamento/i;
const PR_ANTES = /aguardando in[ií]cio|recebendo propostas|^aberto|publicad|divulgad/i;

async function calcularEtapa(p: any, empresa: string[]): Promise<{ etapa: string | null; motivo: string; resultado: string | null; resultadoMotivo: string }> {
  const { data: itens } = await db.from("itens").select("numero,situacao,situacao_portal,nosso_arremata,nosso_vence,resultado_fornecedor,vencedor_portal,participar").eq("processo_id", p.id);
  const lista: any[] = itens || [];
  const sitItem = (i: any) => String(i.situacao_portal || i.situacao || "").trim();
  const sit = String(p.situacao_portal || p.situacao_pncp || "").trim();
  const nums = (arr: any[]) => arr.map((i) => i.numero).sort((a, b) => a - b);
  const resumo = (n: number[]) => (n.length > 6 ? `${n.slice(0, 6).join(", ")} e mais ${n.length - 6}` : n.join(", "));
  const out = { etapa: null as string | null, motivo: "", resultado: null as string | null, resultadoMotivo: "" };

  // ---- Resultado ----
  const vencidos = nums(lista.filter((i) => i.nosso_vence || (i.resultado_fornecedor && ehNosso(i.resultado_fornecedor, empresa))));
  const perdidos = nums(lista.filter((i) => (i.participar || i.nosso_arremata) && !i.nosso_vence &&
    ((i.vencedor_portal && !ehNosso(i.vencedor_portal, empresa)) || (i.resultado_fornecedor && !ehNosso(i.resultado_fornecedor, empresa)))));
  const ativos = lista.filter((i) => !IT_SEM.test(sitItem(i)));
  const cancelado = PR_SEM.test(sit) || (lista.length > 0 && !ativos.length);
  const emFinal = ativos.filter((i) => IT_FINAL.test(sitItem(i)));
  const final = PR_FINAL.test(sit) || (ativos.length > 0 && emFinal.length === ativos.length);
  const participou = (ORDEM_ETAPA[p.etapa === "suspenso" ? (p.etapa_antes || "proposta") : p.etapa] ?? 0) >= 2;
  if (vencidos.length) {
    out.resultado = perdidos.length ? "ganhamos_parte" : "ganhamos";
    out.resultadoMotivo = `A empresa foi declarada vencedora do(s) item(ns) ${resumo(vencidos)}${perdidos.length ? `; perdeu o(s) item(ns) ${resumo(perdidos)}` : ""}.`;
  } else if (cancelado) {
    out.resultado = "cancelado";
    out.resultadoMotivo = PR_SEM.test(sit) ? `Processo ${sit.toLowerCase()} no portal.` : "Todos os itens foram cancelados, desertos ou fracassados.";
  } else if (final && participou && (p.chat_historico_ok || !p.pcp_path)) {
    // "Perdemos" só com o histórico do chat lido por inteiro (senão poderia faltar um "declarado vencedor").
    out.resultado = "perdemos";
    out.resultadoMotivo = `Processo ${sit ? sit.toLowerCase() : "concluído"} e a empresa não aparece como vencedora de nenhum item.`;
  }

  // ---- Etapa ----
  const fase = (etapa: string, motivo: string) => { out.etapa = etapa; out.motivo = motivo; return out; };
  if (cancelado) return fase("concluido", out.resultadoMotivo);
  if (PR_SUSP.test(sit)) return fase("suspenso", `Processo ${sit.toLowerCase()} no portal.`);
  if (final) {
    if (out.resultado === "perdemos") return fase("concluido", out.resultadoMotivo);
    return fase("homologacao", `Processo ${sit ? sit.toLowerCase() : "na fase final"}${vencidos.length ? "" : "; aguardando o resultado dos itens"}.`);
  }

  const emLances = ativos.filter((i) => IT_LANCES.test(sitItem(i)));
  const emHab = ativos.filter((i) => IT_HAB.test(sitItem(i)));
  const emJulg = ativos.filter((i) => IT_JULG.test(sitItem(i)));
  const arrematando = nums(lista.filter((i) => i.nosso_arremata));
  const sess = p.data_sessao ? Date.parse(p.data_sessao) : null;
  const sessaoPassou = !!sess && Date.now() > sess;
  if (PR_SESSAO.test(sit) || (sessaoPassou && !PR_ANTES.test(sit))) {
    // Recurso: o chat da sala anuncia intenção de recurso, razões ou contrarrazões.
    const { data: rec } = await db.from("movimentacoes").select("id").eq("processo_id", p.id).eq("tipo", "chat")
      .gte("ocorrido_em", new Date(Date.now() - 20 * 864e5).toISOString())
      .or("detalhe.ilike.%intenção de recurso%,detalhe.ilike.%intencao de recurso%,detalhe.ilike.%razões de recurso%,detalhe.ilike.%razões do recurso%,detalhe.ilike.%contrarraz%,detalhe.ilike.%prazo recursal%,detalhe.ilike.%fase recursal%")
      .limit(1);
    if (rec && rec.length && !emLances.length) return fase("recurso", "A sala abriu a fase de recurso (intenção, razões ou contrarrazões).");
    if (emLances.length) return fase("disputa", `${emLances.length} item(ns) em disputa de lances${arrematando.length ? `; a empresa está arrematando o(s) item(ns) ${resumo(arrematando)}` : ""}.`);
    if (emHab.length) return fase("habilitacao", `${emHab.length} item(ns) em análise de documentos de habilitação${arrematando.length ? `. A empresa arrematou o(s) item(ns) ${resumo(arrematando)}` : ""}.`);
    if (emJulg.length || emFinal.length) return fase("julgamento", `Lances encerrados; itens em aceitação ou negociação${arrematando.length ? `. A empresa arrematou o(s) item(ns) ${resumo(arrematando)}` : ""}.`);
    return fase("disputa", PR_SESSAO.test(sit) ? "A sessão pública começou no portal." : "Passou a data da sessão.");
  }
  // Saiu da suspensão e ainda não abriu a sessão: volta para a fase em que estava.
  if (p.etapa === "suspenso") return fase(p.etapa_antes || "proposta", "O processo voltou a andar no portal.");
  return out;
}

function proxima(p: any): number {
  const agora = Date.now();
  const s = p.data_sessao ? Date.parse(p.data_sessao) : null;
  const sit = `${p.situacao_portal || ""} ${p.situacao_pncp || ""}`.toLowerCase();
  const final = /finalizad|revogad|anulad|desert|fracassad|cancelad/.test(sit) || ["concluido", "ata", "execucao"].includes(p.etapa);
  if (final) return 12 * 60;
  // Dia da disputa no Portal de Compras Públicas: chat e itens a cada 2 min (de 30 min antes até 12 h depois do início).
  if ((p.pcp_path || (licitarLigado && p.portal === "licitar")) && s && s - agora < 30 * 60e3 && agora - s < 12 * 3600e3) return 2;
  if (s && s - agora < 90 * 60e3 && agora - s < 3 * 24 * 3600e3) return p.pcp_path ? 10 : 20;
  // Depois dos lances (julgamento, habilitação, recurso): item pode passar para nós se outra empresa cair → a cada 15 min
  if (["julgamento", "habilitacao", "recurso"].includes(p.etapa) && s && agora - s < 60 * 24 * 3600e3) return 15;
  if (s && s - agora < 2 * 24 * 3600e3) return 60;
  if (s && agora - s < 30 * 24 * 3600e3) return 60;
  return 180;
}

// Nomes e CNPJs que identificam "nós" num processo: a empresa do processo,
// ou todas as empresas ativas se o processo não tiver empresa marcada.
async function identificacao(p: any): Promise<string[]> {
  let q = db.from("empresas").select("nome,cnpj,apelidos").eq("ativa", true).eq("conta_id", p.conta_id);
  if (p.empresa_id) q = db.from("empresas").select("nome,cnpj,apelidos").eq("id", p.empresa_id).eq("conta_id", p.conta_id);
  const { data } = await q;
  const out: string[] = [];
  for (const e of data || []) {
    out.push(norm(e.nome).trim(), String(e.cnpj || "").replace(/\D/g, ""));
    for (const a of String(e.apelidos || "").split(/[,;\n]+/)) out.push(norm(a).trim());
  }
  return [...new Set(out.filter((e) => e.length > 3))];
}

// Acha no PNCP o processo do Portal de Compras Públicas pelo código dele no link de origem,
// lendo só os pregões e dispensas publicados no dia (e no dia seguinte) em que o portal publicou.
async function acharNoPncpPeloDia(codigo: number, dia: string, uf: string): Promise<{ cnpj: string; ano: number; seq: number } | null> {
  const ehEste = (l: string) => /portaldecompraspublicas/i.test(l) && Number(((l || "").match(/-(\d+)\/?(?:[?#].*)?$/) || [])[1]) === Number(codigo);
  for (const dd of [0, 1]) {
    const d = new Date(Date.parse(`${dia}T12:00:00-03:00`) + dd * 864e5);
    for (const mod of [6, 8]) {
      for (let pag = 1; pag <= 15; pag++) {
        if (Date.now() > limiteExec - 30000) return null;
        const r = await pncpGet(`/api/consulta/v1/contratacoes/publicacao?dataInicial=${diaBR(d)}&dataFinal=${diaBR(d)}&codigoModalidadeContratacao=${mod}&uf=${uf}&pagina=${pag}&tamanhoPagina=50`);
        const c = ((r && r.data) || []).find((x: any) => ehEste(x.linkSistemaOrigem || ""));
        if (c) return { cnpj: c.orgaoEntidade.cnpj, ano: c.anoCompra, seq: c.sequencialCompra };
        if (!r || pag >= (r.totalPaginas || 1)) break;
      }
    }
  }
  return null;
}

async function verificarProcesso(p: any, opts: { inicial?: boolean } = {}) {
  const empresa = await identificacao(p);
  const inicial = !!opts.inicial;
  const movs: Mov[] = [];
  const upd: Record<string, unknown> = {};
  const add = (m: Omit<Mov, "processo_id" | "historico"> & { historico?: boolean }) =>
    movs.push({ processo_id: p.id, historico: inicial, ...m });

  // Processos cadastrados a partir de 24/11/2026: nº do processo, modalidade e registro de preços vêm do PNCP.
  const novoParaProposta = !!p.created_at && Date.parse(p.created_at) >= Date.parse(NOVOS_DESDE);
  // Processo do Portal de Compras Públicas sem ligação com o PNCP (ex.: puxado do "Acesso Rápido"):
  // liga ao PNCP sempre que possível (decisão do dono, 24/11/2026) — primeiro pelo radar, depois procurando
  // no PNCP pelo dia em que o portal diz que publicou. Tenta no máximo 1 vez por dia; só nos processos novos.
  let ligouAgora = false;
  if (novoParaProposta && !p.cnpj && p.pcp_path && Date.now() < limiteExec - 60000 && (!p.pncp_checado_em || Date.now() - Date.parse(p.pncp_checado_em) > 24 * 3600e3)) {
    upd.pncp_checado_em = new Date().toISOString();
    try {
      let alvo: { cnpj: string; ano: number; seq: number } | null = null;
      const { data: ed } = await db.from("editais").select("cnpj,ano,seq").eq("conta_id", p.conta_id).ilike("link_origem", `%${p.pcp_path}%`).limit(1);
      if (ed && ed[0] && ed[0].cnpj) alvo = ed[0];
      const codigo = p.pcp_codigo || pcpCodigoDe(p.pcp_path);
      if (!alvo && codigo) {
        const proc = await pcpGet(`/v2/licitacao/${p.pcp_path}`);
        const pub = proc?.dataHoraPublicacao ? new Date(Date.parse(brt(proc.dataHoraPublicacao)!) - 3 * 3600e3).toISOString().slice(0, 10) : null;
        const uf = String(p.pcp_path).split("/")[0].toUpperCase();
        if (pub && /^[A-Z]{2}$/.test(uf)) alvo = await acharNoPncpPeloDia(codigo, pub, uf);
      }
      if (alvo) {
        const d = await pncpGet(`/api/consulta/v1/orgaos/${alvo.cnpj}/compras/${alvo.ano}/${alvo.seq}`);
        const ctrl = d?.numeroControlePNCP || null;
        const { data: outro } = ctrl ? await db.from("processos").select("id").eq("conta_id", p.conta_id).eq("controle_pncp", ctrl).neq("id", p.id).maybeSingle() : { data: null };
        if (d && !outro) {
          Object.assign(upd, { cnpj: alvo.cnpj, ano: alvo.ano, seq: alvo.seq, controle_pncp: ctrl });
          Object.assign(p, { cnpj: alvo.cnpj, ano: alvo.ano, seq: alvo.seq, pncp_checado_em: null });
          ligouAgora = true;
          add({ fonte: "sistema", tipo: "pncp", titulo: "Processo ligado ao PNCP", detalhe: `Controle ${ctrl}. Dados do processo, documentos e resultados passam a vir também do PNCP.`, ocorrido_em: new Date().toISOString(), importante: false, historico: false, chave: `ligou-pncp-${ctrl}` });
        }
      }
    } catch (_) { /* tenta de novo amanhã */ }
  }
  const movsAntesPncp = movs.length;

  // Compras.gov.br: os dados abertos trazem o resultado de todos os itens de uma vez (o PNCP é um por um).
  let resGov: any[] | null = null;
  // ---- PNCP ---- (no máximo a cada ~10 min, mesmo quando o portal é conferido a cada 2 min)
  const pncpDevido = inicial || !p.pncp_checado_em || Date.now() - Date.parse(p.pncp_checado_em) > 9 * 60e3;
  if (p.cnpj && p.ano && p.seq && pncpDevido) {
    upd.pncp_checado_em = new Date().toISOString();
    if (p.portal === "comprasgov" && p.controle_pncp) resGov = await comprasGovGet("3.1_consultarResultadoItensContratacoes_PNCP_14133_Id", { tipo: "numeroControlePNCPCompra", codigo: p.controle_pncp });
    const base = `/orgaos/${p.cnpj}/compras/${p.ano}/${p.seq}`;
    const det = await pncpGet(`/api/consulta/v1${base}`);
    if (det) {
      upd.situacao_pncp = det.situacaoCompraNome;
      upd.valor_homologado = det.valorTotalHomologado;
      upd.valor_estimado = det.valorTotalEstimado;
      if (!p.objeto) upd.objeto = limpaObjeto(det.objetoCompra);
      // Para a proposta em Word sair pronta: nº do processo licitatório, modalidade e registro de preços,
      // sempre do PNCP (os portais só dão notificações) e só nos processos novos (os antigos ficam como estão).
      if (novoParaProposta) {
        if (!p.numero_processo && det.processo) upd.numero_processo = String(det.processo).trim();
        if (det.modalidadeNome && p.modalidade !== det.modalidadeNome) upd.modalidade = det.modalidadeNome;
        if (typeof det.srp === "boolean" && p.srp !== det.srp) upd.srp = det.srp;
      }
      if (!p.link_origem && det.linkSistemaOrigem) upd.link_origem = det.linkSistemaOrigem;
      if (!p.pcp_path) {
        const path = pcpPathDe(det.linkSistemaOrigem);
        if (path) { upd.pcp_path = path; upd.pcp_codigo = pcpCodigoDe(path); p.pcp_path = path; p.pcp_codigo = upd.pcp_codigo; }
      }
      if (!p.pcp_path && det.dataEncerramentoProposta) upd.data_sessao = brt(det.dataEncerramentoProposta);
      // Compras.gov.br: a data da sessão só vem do PNCP. Se mudou, avisa e os lembretes valem para a data nova.
      const sessaoNova = upd.data_sessao ? Date.parse(String(upd.data_sessao)) : NaN;
      if (!inicial && p.portal === "comprasgov" && p.data_sessao && sessaoNova && sessaoNova !== Date.parse(p.data_sessao)) {
        add({ fonte: "pncp", tipo: "situacao", titulo: `📅 A sessão mudou para ${fmtDT(new Date(sessaoNova).toISOString())}`, detalhe: `Antes: ${fmtDT(p.data_sessao)}.`, ocorrido_em: new Date().toISOString(), importante: true, chave: `sessao-mudou-${Date.parse(p.data_sessao)}-${sessaoNova}` });
        Object.assign(upd, { lembrete_24h: false, lembrete_1h: false });
        Object.assign(p, { lembrete_24h: false, lembrete_1h: false });
      }
      if (!inicial && p.situacao_pncp && det.situacaoCompraNome && p.situacao_pncp !== det.situacaoCompraNome) {
        add({ fonte: "pncp", tipo: "situacao", titulo: `Situação no PNCP: ${det.situacaoCompraNome}`, ocorrido_em: new Date().toISOString(), importante: true, chave: `pncp-sit-${hash(det.situacaoCompraNome + det.dataAtualizacaoGlobal)}` });
      }

      if (inicial || det.dataAtualizacaoGlobal !== p.pncp_atualizacao) {
        // Histórico de alterações, agrupado por momento e tipo
        const hist: any[] = (await pncpGet(`/api/pncp/v1${base}/historico`)) || [];
        const grupos = new Map<string, any[]>();
        for (const h of hist) {
          const k = `${(h.logManutencaoDataInclusao || "").slice(0, 16)}|${h.categoriaLogManutencao}|${h.tipoLogManutencao}`;
          if (!grupos.has(k)) grupos.set(k, []);
          grupos.get(k)!.push(h);
        }
        for (const [k, hs] of grupos) {
          const h = hs[0];
          const acao = (h.tipoLogManutencaoNome || "Alteração").toLowerCase();
          const cat = Number(h.categoriaLogManutencao);
          let titulo = `${h.categoriaLogManutencaoNome || "Registro"}: ${acao}`;
          let detalhe: string | null = h.justificativa || null;
          let importante = false;
          let link: string | null = null;
          if (cat === 1) {
            titulo = h.tipoLogManutencao === 0 ? "Processo publicado no PNCP" : `Dados do processo ${acao === "retificação" ? "retificados" : acao} no PNCP`;
            importante = h.tipoLogManutencao !== 0;
          } else if (cat === 4) {
            const nums = hs.map((x) => x.itemNumero).filter((n) => n != null);
            titulo = `${nums.length} ${nums.length === 1 ? "item" : "itens"} ${acao === "inclusão" ? "incluídos" : acao === "exclusão" ? "excluídos" : "retificados"}`;
            detalhe = (detalhe ? detalhe + " · " : "") + `Itens: ${nums.slice(0, 20).join(", ")}${nums.length > 20 ? "…" : ""}`;
            importante = h.tipoLogManutencao !== 0;
          } else if (cat === 5) {
            const nums = hs.map((x) => x.itemResultadoNumero ?? x.itemNumero).filter((n) => n != null);
            titulo = `Resultado publicado para ${nums.length === 1 ? "o item " + nums[0] : nums.length + " itens"}`;
            detalhe = nums.length > 1 ? `Itens: ${nums.slice(0, 30).join(", ")}${nums.length > 30 ? "…" : ""}` : detalhe;
            importante = true;
          } else if (cat === 6) {
            const titulos = hs.map((x) => x.documentoTitulo).filter(Boolean);
            titulo = `Documento ${acao === "inclusão" ? "publicado" : acao === "exclusão" ? "removido" : "retificado"}: ${titulos[0] || "sem título"}${titulos.length > 1 ? ` e mais ${titulos.length - 1}` : ""}`;
            importante = true;
            if (h.documentoSequencial) link = `${PNCP}/pncp-api/v1${base}/arquivos/${h.documentoSequencial}`;
          }
          add({ fonte: "pncp", tipo: cat === 5 ? "resultado" : cat === 6 ? "documento" : "pncp", titulo, detalhe, link, ocorrido_em: brt(h.logManutencaoDataInclusao) || new Date().toISOString(), importante, chave: `pncp-h-${hash(k)}-${hs.length}` });
        }

        // Itens
        const { data: atuais } = await db.from("itens").select("numero,situacao,tem_resultado,participar,resultado_fornecedor").eq("processo_id", p.id);
        const porNum = new Map((atuais || []).map((i: any) => [i.numero, i]));
        const linhas: any[] = [];
        for (let pg = 1; pg <= 20; pg++) {
          const itens: any[] = (await pncpGet(`/api/pncp/v1${base}/itens?pagina=${pg}&tamanhoPagina=500`)) || [];
          for (const it of itens) {
            const ant: any = porNum.get(it.numeroItem);
            linhas.push({
              processo_id: p.id, numero: it.numeroItem, descricao: it.descricao, quantidade: it.quantidade, unidade: it.unidadeMedida,
              valor_ref: it.orcamentoSigiloso ? null : it.valorUnitarioEstimado, situacao: it.situacaoCompraItemNome,
              tem_resultado: !!it.temResultado, atualizado_em: new Date().toISOString(),
            });
            if (!inicial && ant && ant.participar && ant.situacao && it.situacaoCompraItemNome && ant.situacao !== it.situacaoCompraItemNome) {
              add({ fonte: "pncp", tipo: "item", titulo: `Item ${it.numeroItem}: ${it.situacaoCompraItemNome}`, detalhe: (it.descricao || "").slice(0, 160), ocorrido_em: new Date().toISOString(), importante: true, chave: `pncp-it-${it.numeroItem}-${hash(it.situacaoCompraItemNome)}` });
            }
          }
          if (itens.length < 500) break;
        }
        if (linhas.length) {
          const { error } = await db.from("itens").upsert(linhas, { onConflict: "processo_id,numero" });
          if (error) throw new Error(`Erro ao salvar itens: ${error.message}`);
        }

        // Resultados dos itens que a empresa disputa
        const alvo = linhas.filter((l) => l.tem_resultado && !porNum.get(l.numero)?.resultado_fornecedor)
          .sort((a, b) => Number(!!porNum.get(b.numero)?.participar) - Number(!!porNum.get(a.numero)?.participar));
        for (const l of resGov?.length ? [] : alvo.slice(0, 6)) {
          if (Date.now() > limiteExec - 20000) break;
          const res: any[] = (await pncpGet(`/api/pncp/v1${base}/itens/${l.numero}/resultados`)) || [];
          const r = res.find((x) => x.situacaoCompraItemResultadoId !== 2) || res[0];
          if (!r) continue;
          const nome = r.nomeRazaoSocialFornecedor || r.niFornecedor || "Fornecedor";
          const valor = r.valorUnitarioHomologado ?? r.valorTotalHomologado;
          const nosso = ehNosso(`${nome} ${r.niFornecedor || ""}`, empresa);
          await db.from("itens").update({ resultado_fornecedor: nome, resultado_valor: valor, ...(nosso ? { nosso_vence: true } : {}) }).eq("processo_id", p.id).eq("numero", l.numero);
          const marcado = !!porNum.get(l.numero)?.participar;
          if (nosso || marcado) add({ fonte: "pncp", tipo: "resultado", titulo: nosso ? `🏆 Vocês venceram o item ${l.numero}` : `Item ${l.numero}: vencedor ${nome}`, detalhe: valor != null ? `Valor unitário homologado: ${money(valor)}` : null, ocorrido_em: new Date().toISOString(), importante: true, chave: `pncp-res-${l.numero}` });
        }
        upd.pncp_atualizacao = det.dataAtualizacaoGlobal;
      }
    }
  }

  // ---- Compras.gov.br: resultado dos itens (dados abertos) ----
  if (resGov?.length) {
    const { data: its } = await db.from("itens").select("numero,participar,resultado_fornecedor,nosso_vence").eq("processo_id", p.id);
    const porN = new Map((its || []).map((i: any) => [i.numero, i]));
    const vencedor = new Map<number, any>();
    for (const r of resGov) {
      if (Number(r.situacaoCompraItemResultadoId) === 2) continue; // resultado cancelado
      const a = vencedor.get(r.numeroItemPncp);
      const ordem = (x: any) => Number(x.ordemClassificacaoSrp || 1) * 1000 - Number(x.sequencialResultado || 0); // 1º colocado; entre iguais, o resultado mais novo
      if (!a || ordem(r) < ordem(a)) vencedor.set(r.numeroItemPncp, r);
    }
    const gravar: { numero: number; patch: Record<string, unknown> }[] = [];
    for (const [numero, r] of vencedor) {
      const it: any = porN.get(numero);
      const nome = r.nomeRazaoSocialFornecedor || r.niFornecedor;
      if (!it || !nome || it.resultado_fornecedor === nome) continue;
      const valor = r.valorUnitarioHomologado ?? null;
      const nosso = ehNosso(`${nome} ${r.niFornecedor || ""}`, empresa);
      gravar.push({ numero, patch: { resultado_fornecedor: nome, resultado_valor: valor, ...(nosso ? { nosso_vence: true } : {}) } });
      if (nosso || it.participar) add({ fonte: "portal", tipo: "resultado", titulo: nosso ? `🏆 Vocês venceram o item ${numero}` : `Item ${numero}: vencedor ${nome}`, detalhe: [valor != null ? `Valor unitário homologado: ${money(valor)}` : null, !nosso && it.nosso_vence ? "Esse item estava marcado como ganho por vocês: confira." : null].filter(Boolean).join(" · ") || null, ocorrido_em: new Date().toISOString(), importante: true, chave: `cgov-res-${numero}-${hash(nome)}` });
    }
    for (let i = 0; i < gravar.length; i += 20) {
      const rs = await Promise.all(gravar.slice(i, i + 20).map((g) => db.from("itens").update(g.patch).eq("processo_id", p.id).eq("numero", g.numero)));
      const ruim = rs.find((x) => x.error);
      if (ruim) throw new Error(`Erro ao salvar resultados: ${ruim.error!.message}`);
    }
  }

  // Acabou de ligar ao PNCP: o que o PNCP já tinha (histórico, documentos) entra como histórico, sem alarme.
  if (ligouAgora) for (let i = movsAntesPncp; i < movs.length; i++) { movs[i].historico = true; movs[i].importante = false; }

  // ---- Portal de Compras Públicas (páginas públicas) ----
  if (p.pcp_path) {
    const codigo = p.pcp_codigo || pcpCodigoDe(p.pcp_path);
    const proc = await pcpGet(`/v2/licitacao/${p.pcp_path}`);
    if (proc) {
      const status = proc.statusProcesso?.descricao || null;
      if (!inicial && status && p.situacao_portal && status !== p.situacao_portal) {
        add({ fonte: "portal", tipo: "situacao", titulo: `Situação no portal: ${status}`, ocorrido_em: new Date().toISOString(), importante: true, chave: `pcp-sit-${hash(status)}-${Date.now()}` });
      }
      upd.situacao_portal = status;
      // O PCP manda data/hora de Brasília sem fuso ("2026-12-03T09:30:00"): brt() acrescenta -03:00.
      if (proc.dataHoraAbertura) upd.data_sessao = brt(proc.dataHoraAbertura);
      upd.prazo_impugnacao = brt(proc.dataHoraLimiteImpugnacoes);
      upd.prazo_esclarecimento = brt(proc.dataHoraLimiteEsclarecimentos || proc.dataHoraLimiteEsclarecimento);
      if ((!p.orgao || inicial) && proc.razaoSocialComprador) upd.orgao = proc.razaoSocialComprador;
      if ((!p.numero || inicial) && proc.numeroProcesso) upd.numero = proc.numeroProcesso;
      if (!p.objeto) upd.objeto = proc.resumo;
      if (!p.municipio && proc.cidadeEstadoComprador) upd.municipio = String(proc.cidadeEstadoComprador).split("/")[0];
      if (!p.pcp_codigo && proc.codigoLicitacao) upd.pcp_codigo = proc.codigoLicitacao;
    }
    if (codigo) {
      // ---- Chat da sessão ----
      // O portal entrega 50 mensagens por página, das mais novas para as mais antigas.
      // Na primeira vez lê o histórico inteiro (para saber arrematantes e vencedores de cada item).
      const ult = p.pcp_chat_ult || "";
      // Processo encerrado e já com item ganho: não relê o histórico (chat com mais de 3.000 mensagens nunca
      // chegava ao fim e gastava 60 páginas por conferência). Só as mensagens novas. O "perdemos" não depende disto,
      // porque só vale para quem não tem item ganho; chat_historico_ok continua como está.
      const encerradoComGanho = ["homologacao", "ata", "concluido"].includes(p.etapa) && ["ganhamos", "ganhamos_parte"].includes(p.resultado);
      const lerHistorico = !p.chat_historico_ok && !encerradoComGanho;
      const frases: any[] = [];
      let chegouAoFim = false;
      for (let pg = 1; pg <= (lerHistorico ? 60 : 12); pg++) {
        if (pg > 1 && Date.now() > limiteExec - 25000) break;
        const chat = await pcpGet(`/v1/licitacao/${codigo}/chat${pg > 1 ? `?pagina=${pg}` : ""}`);
        const lote: any[] = (chat && chat.frasesChat) || [];
        frases.push(...lote);
        if (lote.length < 50) { chegouAoFim = true; break; }
        const maisAntiga = lote[lote.length - 1]?.dataHoraFrase || "";
        if (!lerHistorico && ult && maisAntiga < ult) break;
      }
      if (lerHistorico && chegouAoFim) upd.chat_historico_ok = true;

      // Estado atual dos itens (arrematante, vencedor) para comparar com o que o chat anuncia
      const { data: itAtuais } = await db.from("itens").select("numero,arrematante,arrematante_em,nosso_arremata,vencedor_portal,nosso_vence,participar").eq("processo_id", p.id);
      const estado = new Map<number, any>((itAtuais || []).map((i: any) => [Number(i.numero), { ...i }]));
      const mudou = new Set<number>();
      const pegar = (n: number) => { if (!estado.has(n)) estado.set(n, { numero: n }); return estado.get(n); };

      let novoUlt = ult;
      for (const f of [...frases].reverse()) { // do mais antigo para o mais novo
        const quando: string = f.dataHoraFrase || "";
        const texto: string = f.frase || "";
        const autor = f.apelido || "Portal";
        const antiga = inicial || (!!ult && quando < ult);
        if (quando > novoUlt) novoUlt = quando;
        const imp = !antiga && importanteChat(texto, empresa);
        // Mensagem anterior à última já lida não é gravada de novo: ela já entrou antes e, em processo encerrado,
        // a limpeza diária apaga o chat comum (sem isto, o chat apagado voltava a cada conferência).
        // Só continua gravando o que é antigo enquanto o histórico de um processo em andamento ainda está sendo lido.
        const jaLida = !inicial && !!ult && quando < ult && (!lerHistorico || ["homologacao", "ata", "concluido"].includes(p.etapa));
        if (!jaLida) add({ fonte: "portal", tipo: "chat", titulo: autor === "Sistema" ? "Mensagem do sistema" : `Mensagem de ${autor}`, detalhe: texto, autor, ocorrido_em: quando || new Date().toISOString(), importante: imp, historico: antiga, chave: `pcp-c-${quando}-${hash(texto)}` });

        // "O item 0005 tem como novo arrematante EMPRESA com lance de R$ 6,00."
        const mA = texto.match(/item\s+0*(\d+)\s+tem como novo arrematante\s+(.+?)\s+com lance de\s+R\$\s*([\d.,]+)/i);
        if (mA) {
          const n = Number(mA[1]); const it = pegar(n);
          if (!it.arrematante_em || quando >= String(it.arrematante_em)) {
            const nosso = ehNosso(mA[2], empresa);
            const valor = Number(mA[3].replace(/\./g, "").replace(",", "."));
            if (!antiga && nosso && !it.nosso_arremata) add({ fonte: "portal", tipo: "item", titulo: `🟢 Item ${n}: vocês estão arrematando`, detalhe: `Lance de ${money(valor)}`, ocorrido_em: quando, importante: true, chave: `arr-${n}-${quando}` });
            if (!antiga && !nosso && it.nosso_arremata) add({ fonte: "portal", tipo: "item", titulo: `🔴 Item ${n}: outra empresa passou à frente`, detalhe: `${mA[2]} com ${money(valor)}`, ocorrido_em: quando, importante: true, chave: `perdeu-${n}-${quando}` });
            Object.assign(it, { arrematante: mA[2].trim(), arrematante_lance: valor, arrematante_em: quando, nosso_arremata: nosso });
            mudou.add(n);
          }
          continue;
        }
        // "Para o item 0153 foi habilitado e declarado vencedor o fornecedor EMPRESA."
        const mV = texto.match(/item\s+0*(\d+)\s+foi habilitado e declarado vencedor o fornecedor\s+(.+?)\.?\s*$/i);
        if (mV) {
          const n = Number(mV[1]); const it = pegar(n);
          const nosso = ehNosso(mV[2], empresa);
          if (!antiga && nosso && !it.nosso_vence) add({ fonte: "portal", tipo: "resultado", titulo: `🏆 Item ${n}: vocês foram declarados vencedores`, detalhe: mV[2], ocorrido_em: quando, importante: true, chave: `venc-${n}` });
          Object.assign(it, { vencedor_portal: mV[2].trim(), nosso_vence: nosso || !!it.nosso_vence });
          mudou.add(n);
          continue;
        }
        // Inabilitação / desclassificação citando a empresa
        if (!antiga && /inabilitad|desclassificad|recusad/i.test(texto) && ehNosso(texto, empresa)) {
          const n = Number((texto.match(/item\s+0*(\d+)/i) || [])[1] || 0);
          add({ fonte: "portal", tipo: "item", titulo: `⚠ ${n ? `Item ${n}: ` : ""}a empresa foi citada em inabilitação/desclassificação`, detalhe: texto, ocorrido_em: quando, importante: true, chave: `inab-${hash(texto)}-${quando}` });
        }
        // Depois dos lances (03/12/2026, pedido do dono): outra empresa inabilitada/desclassificada/recusada num item
        // que disputamos → podemos assumir o item; e convocação que cita a empresa.
        else if (!antiga && /inabilitad|desclassificad|recusad|n[aã]o aceit/i.test(texto)) {
          const n = Number((texto.match(/item\s+0*(\d+)/i) || [])[1] || 0);
          if (n && estado.get(n)?.participar) add({ fonte: "portal", tipo: "item", titulo: `📣 Item ${n}: outra empresa foi inabilitada/desclassificada — confira se vocês são os próximos`, detalhe: texto, ocorrido_em: quando, importante: true, chave: `inab-outra-${n}-${hash(texto)}` });
        }
        if (!antiga && /convoc|chamad[ao] para|anexar|envi[ae]r? (a )?proposta/i.test(texto) && ehNosso(texto, empresa)) {
          const n = Number((texto.match(/item\s+0*(\d+)/i) || [])[1] || 0);
          add({ fonte: "portal", tipo: "item", titulo: `📣 ${n ? `Item ${n}: ` : ""}a empresa foi convocada`, detalhe: texto, ocorrido_em: quando, importante: true, chave: `conv-${hash(texto)}-${quando}` });
        }
      }
      if (novoUlt) upd.pcp_chat_ult = novoUlt;
      if (mudou.size) {
        const linhasIt = [...mudou].map((n) => {
          const it = estado.get(n);
          return { processo_id: p.id, numero: n, arrematante: it.arrematante ?? null, arrematante_lance: it.arrematante_lance ?? null, arrematante_em: it.arrematante_em ?? null, nosso_arremata: !!it.nosso_arremata, vencedor_portal: it.vencedor_portal ?? null, nosso_vence: !!it.nosso_vence };
        });
        for (let i = 0; i < linhasIt.length; i += 300) {
          const { error } = await db.from("itens").upsert(linhasIt.slice(i, i + 300), { onConflict: "processo_id,numero" });
          if (error) throw new Error(`Erro ao salvar itens do chat: ${error.message}`);
        }
      }

      // Documentos publicados no portal
      const docs: any[] = (await pcpGet(`/v2/licitacao/${codigo}/documentos/processo`)) || [];
      for (const d of docs) {
        if (!d.idArquivo) continue;
        add({ fonte: "portal", tipo: "documento", titulo: `Documento no portal: ${d.nome || d.tituloDocumento || "arquivo"}`, detalhe: d.tipo || null, link: d.url || null, ocorrido_em: new Date().toISOString(), importante: !inicial, chave: `pcp-d-${d.idArquivo}` });
      }

      // ---- Itens: situação e melhor lance ----
      // No cadastro; perto da sessão a cada ~8 min; depois da sessão, de hora em hora.
      const s = upd.data_sessao ? Date.parse(String(upd.data_sessao)) : p.data_sessao ? Date.parse(p.data_sessao) : null;
      const desdeItens = p.itens_checado_em ? Date.now() - Date.parse(p.itens_checado_em) : Infinity;
      const pertoDaSessao = !!s && Math.abs(Date.now() - s) < 3 * 24 * 3600e3;
      const depoisDaSessao = !!s && Date.now() > s;
      if (inicial || desdeItens === Infinity || (pertoDaSessao && desdeItens > 8 * 60e3) || (depoisDaSessao && desdeItens > 60 * 60e3)) {
        const { data: meus } = await db.from("itens").select("numero,participar,situacao_portal").eq("processo_id", p.id);
        const mapa = new Map((meus || []).map((i: any) => [Number(i.numero), i]));
        let completo = false;
        for (let pg = 1; pg <= 45; pg++) {
          if (pg > 1 && Date.now() > limiteExec - 20000) break;
          const r = await pcpGet(`/v2/licitacao/${codigo}/itens?pagina=${pg}`);
          if (!r) { completo = true; break; }
          const lista: any[] = r.isLote ? (r.lotes?.result || []).flatMap((l: any) => l.itens || []) : (r.itens?.result || r.itens || []);
          if (!Array.isArray(lista) || !lista.length) { completo = true; break; }
          const linhasIt: any[] = [];
          for (const it of lista) {
            const num = Number(it.codigo);
            const ant: any = mapa.get(num);
            const sit = it.situacao?.descricao ? String(it.situacao.descricao).trim() : null;
            const lance = it.melhorLance ?? null;
            if (!inicial && ant && ant.participar && sit && ant.situacao_portal && sit !== String(ant.situacao_portal).trim()) {
              add({ fonte: "portal", tipo: "item", titulo: `Item ${num} no portal: ${sit}`, detalhe: lance != null ? `Melhor lance: ${money(lance)}` : null, ocorrido_em: new Date().toISOString(), importante: true, chave: `pcp-it-${num}-${hash(sit)}` });
            }
            linhasIt.push({ processo_id: p.id, numero: num, descricao: it.descricao, quantidade: it.quantidade, unidade: it.unidade, valor_ref: it.valorReferencia ?? null, situacao_portal: sit, melhor_lance: lance });
          }
          const { error } = await db.from("itens").upsert(linhasIt, { onConflict: "processo_id,numero" });
          if (error) throw new Error(`Erro ao salvar itens: ${error.message}`);
          const tot = r.isLote ? r.lotes?.total : r.itens?.total;
          const lim = r.isLote ? r.lotes?.limit : r.itens?.limit;
          if (!tot || !lim || pg * lim >= tot) { completo = true; break; }
        }
        if (completo) upd.itens_checado_em = new Date().toISOString();
      }
    }
  }

  // ---- Licitar Digital (API de parceiros) ----
  // Situação, data da disputa, chat da sala, avisos, esclarecimentos/impugnações/recursos e documentos.
  const licId = licitarLigado && p.portal === "licitar" ? licitarIdDe(p.link_origem) : null;
  if (licId && !licBloqueado) {
    const r = await licitarGet(`partner/process?id=${licId}`);
    const d = r?.data && !Array.isArray(r.data) ? r.data : null;
    // Primeira leitura pela API (processo antigo, ou chaves de produção recém-ligadas): tudo o que já
    // existia entra como histórico, sem alarme (30/11/2026: sem isso entraram ~1.900 "novidades" antigas).
    const licIni = inicial || !p.licitar_extra_em;
    if (d) {
      const sit = situacaoLicitar(d);
      if (!licIni && p.situacao_portal && sit !== p.situacao_portal) {
        add({ fonte: "portal", tipo: "situacao", titulo: `Situação no Licitar: ${sit}`, ocorrido_em: new Date().toISOString(), importante: true, chave: `lic-sit-${hash(sit)}-${Date.now()}` });
      }
      upd.situacao_portal = sit;
      if (d.startDateTimeToDispute) upd.data_sessao = brt(String(d.startDateTimeToDispute).replace(" ", "T"));
      if (!p.objeto && d.simpleDescription) upd.objeto = d.simpleDescription;
      // Lotes: avisa quando um lote que a empresa disputa muda de situação.
      const { data: meus } = await db.from("itens").select("numero,participar").eq("processo_id", p.id).eq("participar", true);
      const disputa = new Set((meus || []).map((i: any) => Number(i.numero)));
      for (const l of d.lotsItems || []) {
        const nums = (l.items || []).map((i: any) => Number(i.itemNumber ?? i.sequentialNumber)).filter(Boolean);
        const nosso = disputa.has(Number(l.lotNumber)) || nums.some((n: number) => disputa.has(n));
        const st = l.isItDeserted ? "Deserto" : l.isItFrustrated ? "Fracassado" : LOTE_SIT[String(l.lotStatus || "")] || String(l.lotStatus || "");
        if (!st || !nosso) continue;
        add({ fonte: "portal", tipo: "item", titulo: `Lote ${l.lotNumber} no Licitar: ${st}`, detalhe: (l.lotDescription || "").slice(0, 160) || null, ocorrido_em: new Date().toISOString(), importante: !licIni, historico: licIni, chave: `lic-lote-${l.lotNumber}-${hash(st)}` });
      }
    }

    // Chat da sala: lê a partir do que já foi lido (offset), 100 por página.
    // Só quando a API conhece o processo (com chaves de homologação os processos reais não existem;
    // assim o chat real entra como histórico, sem alarme, quando vierem as chaves de produção).
    if (d) {
    let n = Number(p.licitar_chat_n || 0);
    const primeira = p.licitar_chat_n == null;
    for (let pg = 0; pg < (primeira ? 30 : 6); pg++) {
      if (licBloqueado || Date.now() > limiteExec - 20000) break;
      const c = await licitarGet(`partner/chats?processId=${licId}&limit=100&offset=${n}`);
      const lote: any[] = (c && Array.isArray(c.data)) ? c.data : [];
      const total = Number(c?.pagination?.total ?? 0);
      if (total && total < n) { n = 0; continue; } // a contagem voltou: relê tudo (as repetidas são ignoradas)
      for (const m of lote) {
        const texto = String(m.message || "");
        const autor = String(m.senderType || "Licitar");
        const quando = brt(String(m.createdAt || "").replace(" ", "T").replace(/\.\d+$/, "")) || new Date().toISOString();
        const nossa = !!m.docSupplier && empresa.includes(String(m.docSupplier).replace(/\D/g, ""));
        const antiga = licIni || primeira;
        add({ fonte: "portal", tipo: "chat", titulo: /sistema/i.test(autor) ? "Mensagem do sistema" : nossa ? "Mensagem da empresa" : `Mensagem de ${autor}`, detalhe: texto, autor, ocorrido_em: quando, importante: !antiga && !nossa && importanteChat(texto, empresa), historico: antiga, chave: `lic-c-${m.id ?? hash(quando + texto)}` });
      }
      n += lote.length;
      if (lote.length < 100) break;
    }
    upd.licitar_chat_n = n;

    // Avisos, pedidos e documentos mudam pouco: no máximo a cada 30 min.
    if (!licBloqueado && (inicial || !p.licitar_extra_em || Date.now() - Date.parse(p.licitar_extra_em) > 30 * 60e3)) {
      const link = `https://app2.licitardigital.com.br/pesquisa/${licId}`;
      const av = await licitarGet(`partner/process-notice?id=${licId}`);
      for (const a of (av && Array.isArray(av.data)) ? av.data : []) {
        add({ fonte: "portal", tipo: "aviso", titulo: "Aviso do processo no Licitar", detalhe: semHtml(a.description).slice(0, 1500), autor: a.user || null, link, ocorrido_em: brt(String(a.dateTime || "").replace(" ", "T")) || new Date().toISOString(), importante: !licIni, historico: licIni, chave: `lic-a-${a.id}` });
      }
      const rq = await licitarGet(`partner/process-requests?id=${licId}`);
      const grupos = rq?.data ? [rq.data.clarificationsAndObjections, rq.data.appealsAndcounterReasons] : [];
      for (const g of grupos) for (const x of (g?.items || [])) {
        const tipo = String(x.type || "Pedido");
        const daEmpresa = ehNosso(String(x.provider || ""), empresa);
        const det = `${x.provider ? `${x.provider}: ` : ""}${String(x.message || "").trim()}`.slice(0, 1200);
        add({ fonte: "portal", tipo: /recurso|contrarraz/i.test(tipo) ? "recurso" : "pedido", titulo: `${tipo}${daEmpresa ? " da empresa" : ""} no Licitar`, detalhe: det, link, ocorrido_em: new Date().toISOString(), historico: licIni, importante: !licIni && (daEmpresa || /recurso|contrarraz|impugna/i.test(tipo)), chave: `lic-p-${x.id}` });
        if (x.answer) add({ fonte: "portal", tipo: "pedido", titulo: `Resposta: ${tipo.toLowerCase()}${daEmpresa ? " da empresa" : ""}`, detalhe: `${x.answerName ? `${x.answerName}: ` : ""}${String(x.answer).trim()}`.slice(0, 1500), link, ocorrido_em: new Date().toISOString(), importante: !licIni, historico: licIni, chave: `lic-pr-${x.id}-${hash(String(x.answer))}` });
      }
      const docs = await licitarGet(`partner/processDocuments?processId=${licId}`);
      for (const x of (docs && Array.isArray(docs.data)) ? docs.data : []) {
        // Formato real (homologação, 26/11): description, file.url, file.originalName (a documentação fala em name/documentType).
        const nomeDoc = x.name || x.description || x.file?.originalName || x.documentType || "arquivo";
        add({ fonte: "portal", tipo: "documento", titulo: `Documento no Licitar: ${nomeDoc}`, detalhe: x.file?.originalName && x.file.originalName !== nomeDoc ? x.file.originalName : (x.documentType || null), link: x.file?.url || link, ocorrido_em: new Date().toISOString(), importante: !licIni, historico: licIni, chave: `lic-d-${x.documentId}` });
      }
      if (!licBloqueado) upd.licitar_extra_em = new Date().toISOString();
    }
    }
  }

  // ---- Lembretes de sessão e prazos ----
  const agora = Date.now();
  const sess = upd.data_sessao ? Date.parse(String(upd.data_sessao)) : p.data_sessao ? Date.parse(p.data_sessao) : null;
  if (!inicial && sess && sess > agora) {
    const marc = p.checklist || {};
    const faltas = p.portal === "comprasgov" ? [!marc.minimo && "cadastrar o valor final mínimo no Compras.gov.br", !marc.app && "ligar as notificações do processo no aplicativo Compras.gov.br"].filter(Boolean) : [];
    const faltaGov = faltas.length ? `Falta: ${faltas.join("; ")}.` : null;
    if (!p.lembrete_24h && sess - agora < 24 * 3600e3 && sess - agora > 2 * 3600e3) {
      add({ fonte: "lembrete", tipo: "lembrete", titulo: `Sessão amanhã: ${fmtDT(new Date(sess).toISOString())}`, detalhe: faltaGov, ocorrido_em: new Date().toISOString(), importante: true, chave: `lemb-24-${sess}` });
      upd.lembrete_24h = true;
    }
    if (!p.lembrete_1h && sess - agora <= 75 * 60e3) {
      add({ fonte: "lembrete", tipo: "lembrete", titulo: `A sessão começa em menos de 1 hora (${fmtDT(new Date(sess).toISOString())})`, ocorrido_em: new Date().toISOString(), importante: true, chave: `lemb-1h-${sess}` });
      upd.lembrete_1h = true;
    }
  }
  const prazo = (upd.prazo_impugnacao as string) || p.prazo_impugnacao;
  if (!inicial && prazo && !p.lembrete_prazo) {
    const pz = Date.parse(prazo);
    if (pz > agora && pz - agora < 24 * 3600e3) {
      add({ fonte: "lembrete", tipo: "lembrete", titulo: `Prazo de impugnação e esclarecimento termina ${fmtDT(prazo)}`, ocorrido_em: new Date().toISOString(), importante: true, chave: `lemb-prazo-${pz}` });
      upd.lembrete_prazo = true;
    }
  }

  // ---- Etapa e resultado automáticos ----
  if (p.etapa_auto !== false || p.resultado_auto !== false) {
    const atual = { ...p, ...upd };
    const calc = await calcularEtapa(atual, empresa);
    if (p.etapa_auto !== false && calc.etapa && podeMudar(atual, calc.etapa)) {
      if (calc.etapa === "suspenso") upd.etapa_antes = p.etapa;
      upd.etapa = calc.etapa;
      upd.etapa_motivo = calc.motivo;
      const chave = calc.etapa === "suspenso" || p.etapa === "suspenso" ? `etapa-${calc.etapa}-${Date.now()}` : `etapa-${calc.etapa}`;
      add({ fonte: "sistema", tipo: "etapa", titulo: `Etapa: ${NOME_ETAPA[calc.etapa]} (automático)`, detalhe: calc.motivo, ocorrido_em: new Date().toISOString(), importante: !inicial && ["suspenso", "recurso", "homologacao", "concluido"].includes(calc.etapa), historico: false, chave });
    }
    if (p.resultado_auto !== false && calc.resultado && calc.resultado !== p.resultado) {
      upd.resultado = calc.resultado;
      upd.resultado_motivo = calc.resultadoMotivo;
      add({ fonte: "sistema", tipo: "etapa", titulo: `Resultado: ${NOME_RESULTADO[calc.resultado]} (automático)`, detalhe: calc.resultadoMotivo, ocorrido_em: new Date().toISOString(), importante: !inicial, historico: false, chave: `resultado-${calc.resultado}` });
    }
  }

  // ---- Grava ----
  if (movs.length) {
    const unicos = [...new Map(movs.map((m) => [m.chave, m])).values()];
    for (let i = 0; i < unicos.length; i += 200) {
      const { error } = await db.from("movimentacoes").upsert(unicos.slice(i, i + 200), { onConflict: "processo_id,chave", ignoreDuplicates: true });
      if (error) throw new Error(`Erro ao salvar movimentações: ${error.message}`);
    }
  }
  const novo = { ...p, ...upd };
  upd.ultima_verificacao = new Date().toISOString();
  upd.proxima_verificacao = new Date(Date.now() + proxima(novo) * 60e3).toISOString();
  upd.erro = null;
  await db.from("processos").update(upd).eq("id", p.id);

  const importantes = movs.filter((m) => m.importante && !m.historico);
  if (importantes.length) await avisar(novo, importantes);
  return { novas: movs.length, importantes: importantes.length };
}

// ---------- Notificações no computador/celular (Web Push) ----------
let vapidPronto: boolean | null = null;
async function prepararPush() {
  if (vapidPronto !== null) return vapidPronto;
  const { data } = await db.from("segredos").select("chave,valor").in("chave", ["vapid_publica", "vapid_privada"]);
  const k = Object.fromEntries((data || []).map((r: any) => [r.chave, r.valor]));
  if (!k.vapid_publica || !k.vapid_privada) return (vapidPronto = false);
  webpush.setVapidDetails("mailto:licitapro@auraxis.app", k.vapid_publica, k.vapid_privada);
  return (vapidPronto = true);
}
// Manda para os aparelhos ativados da equipe da conta (ou só os de um e-mail). Inscrição vencida é apagada.
async function enviarPush(msg: { titulo: string; corpo: string; url?: string; tag?: string; fixar?: boolean }, soEmail?: string, contaId?: string) {
  if (!(await prepararPush())) return 0;
  let q = db.from("push_inscricoes").select("id,endpoint,p256dh,auth,email,falhas");
  if (soEmail) q = q.eq("email", soEmail);
  else {
    if (!contaId) return 0;
    const { data: ativos } = await db.from("equipe").select("email").eq("ativo", true).eq("conta_id", contaId);
    q = q.in("email", (ativos || []).map((a: any) => a.email));
  }
  const { data: subs } = await q;
  let ok = 0;
  await Promise.all((subs || []).map(async (s: any) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), { TTL: 6 * 3600, urgency: msg.fixar ? "high" : "normal" });
      ok++;
      await db.from("push_inscricoes").update({ ultimo_envio: new Date().toISOString(), falhas: 0 }).eq("id", s.id);
    } catch (e: any) {
      const st = Number(e?.statusCode || 0);
      if (st === 404 || st === 410 || s.falhas >= 5) await db.from("push_inscricoes").delete().eq("id", s.id);
      else await db.from("push_inscricoes").update({ falhas: (s.falhas || 0) + 1 }).eq("id", s.id);
    }
  }));
  return ok;
}

// ---------- Aviso pelo Telegram e notificação ----------
async function avisar(p: any, movs: Mov[]) {
  try {
    const m0 = movs[0];
    const urgente = movs.some((m) => /🔴|🏆|inabilita|desclassific|suspens|convoc|diligenc|menos de 1 hora/i.test(`${m.titulo} ${m.detalhe || ""}`));
    await enviarPush({
      titulo: `${p.orgao || "Processo"}${p.numero ? ` · ${p.numero}` : ""}`.slice(0, 90),
      corpo: (movs.length > 1 ? `${m0.titulo} (+${movs.length - 1})` : `${m0.titulo}${m0.detalhe ? ` — ${m0.detalhe}` : ""}`).slice(0, 220),
      url: `${APP_URL}#p=${p.id}`, tag: `p-${p.id}`, fixar: urgente,
    }, undefined, p.conta_id);
  } catch (_) { /* notificação é opcional */ }
  const [{ data: cfg }, { data: seg }] = await Promise.all([
    db.from("config").select("telegram_chat_id,telegram_ativo").eq("conta_id", p.conta_id).maybeSingle(),
    db.from("segredos").select("valor").eq("chave", `telegram_token:${p.conta_id}`).maybeSingle(),
  ]);
  if (!cfg?.telegram_ativo || !cfg.telegram_chat_id || !seg?.valor) return;
  const esc = (s: string) => (s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const linhas = movs.slice(0, 8).map((m) => `• <b>${esc(m.titulo)}</b>${m.detalhe ? `\n   ${esc(m.detalhe.slice(0, 300))}` : ""}`);
  const texto = `🔔 <b>${esc(p.orgao || "Processo")}</b>${p.numero ? ` · ${esc(p.numero)}` : ""}\n${linhas.join("\n")}${movs.length > 8 ? `\n…e mais ${movs.length - 8}` : ""}\n\n<a href="${APP_URL}#p=${p.id}">Abrir no LicitaPro</a>`;
  try {
    await fetch(`https://api.telegram.org/bot${seg.valor}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: cfg.telegram_chat_id, text: texto, parse_mode: "HTML", disable_web_page_preview: true }),
    });
  } catch (_) { /* aviso é opcional */ }
}

// ---------- ACOMPANHAR (fila) ----------
async function acompanhar(deadline: number) {
  // O PNCP pediu pausa numa execução anterior: não insiste antes da hora.
  if (await fontePausada("pncp")) return { verificados: 0, erros: 0, fila: 0, pausado: "pncp" };
  const { data: fila } = await db.from("processos").select("*").eq("ativo", true).lte("proxima_verificacao", new Date().toISOString()).order("proxima_verificacao").limit(25);
  let ok = 0, erros = 0;
  for (const p of fila || []) {
    if (Date.now() > deadline) break;
    try {
      // Processo puxado do portal e ainda não verificado: a primeira leitura vira histórico (sem alarme).
      await verificarProcesso(p, { inicial: !p.ultima_verificacao });
      ok++;
    } catch (e) {
      erros++;
      const msg = e instanceof Limite ? "O PNCP pediu uma pausa; tentaremos de novo em alguns minutos." : String((e as Error).message || e);
      await db.from("processos").update({ erro: msg, ultima_verificacao: new Date().toISOString(), proxima_verificacao: new Date(Date.now() + (e instanceof Limite ? 15 : p.erro ? 120 : 30) * 60e3).toISOString() }).eq("id", p.id); // erro repetido no mesmo processo: espera 2 h
      if (e instanceof Limite) break;
    }
  }
  return { verificados: ok, erros, fila: (fila || []).length };
}

// ---------- BUSCA PELO ID DO PORTAL ----------
// Cada portal tem o seu número do processo (ex.: Licitar Digital "ID 117160", Portal de Compras
// Públicas "…-345678"). O PNCP guarda o link original de cada processo (linkSistemaOrigem), onde
// esse número aparece. Então procuramos nas publicações do PNCP dos estados do radar até achar.
// Os IDs do mesmo portal crescem com o tempo: usamos os que já conhecemos para estimar o dia
// e, a cada dia lido, vemos se o ID procurado é mais novo ou mais velho para andar na direção certa.
const ID_NO_LINK: Record<string, RegExp> = {
  licitar: /\/pesquisa\/(\d+)/i,
  pcp: /portaldecompraspublicas\.com\.br\/processos\/[^?#]*-(\d+)\/?(?:[?#]|$)/i,
  "licitacoes-e": /(?:numeroLicitacao|licitacao)[=/](\d+)/i,
  comprasgov: /compra=(\d+)/i,
  licitanet: /licitanet\.com\.br\/sessao\/(\d+)/i,
};
const contemId = (link: string | null | undefined, id: string) => new RegExp(`(^|\\D)${id}(\\D|$)`).test(link || "");
const diaBR = (d: Date) => { const b = new Date(d.getTime() - 3 * 3600e3); return `${b.getUTCFullYear()}${String(b.getUTCMonth() + 1).padStart(2, "0")}${String(b.getUTCDate()).padStart(2, "0")}`; };
const fmtDia = (d: Date) => { const b = new Date(d.getTime() - 3 * 3600e3); return `${String(b.getUTCDate()).padStart(2, "0")}/${String(b.getUTCMonth() + 1).padStart(2, "0")}`; };

// Mediana e quartis: processos antigos que são alterados voltam ao PNCP com data nova (IDs "fora da curva"),
// então olhamos o meio da distribuição de cada dia, não os extremos.
const quantil = (arr: number[], q: number) => { const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.max(0, Math.floor(q * (a.length - 1))))]; };

async function estimarDia(portalK: string, id: number): Promise<Date | null> {
  const rx = ID_NO_LINK[portalK];
  if (!rx || portalK === "comprasgov") return null; // no Compras.gov o número junta UASG + compra: não cresce com o tempo
  const { data } = await db.from("editais").select("link_origem,publicado_em").not("link_origem", "is", null).not("publicado_em", "is", null).order("publicado_em", { ascending: false }).limit(5000);
  const porDia = new Map<string, number[]>();
  for (const e of data || []) {
    const m = (e.link_origem || "").match(rx);
    if (!m) continue;
    const k = diaBR(new Date(e.publicado_em));
    if (!porDia.has(k)) porDia.set(k, []);
    porDia.get(k)!.push(Number(m[1]));
  }
  const dias = [...porDia.entries()].filter(([, v]) => v.length >= 3).map(([k, v]) => ({ t: Date.parse(`${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}T12:00:00-03:00`), med: quantil(v, 0.5) })).sort((a, b) => a.t - b.t);
  if (dias.length < 2) return null;
  // Ritmo de IDs por dia (do primeiro ao último dia conhecido)
  const ritmo = Math.max(1, (dias[dias.length - 1].med - dias[0].med) / ((dias[dias.length - 1].t - dias[0].t) / 864e5));
  if (id <= dias[0].med) return new Date(dias[0].t - ((dias[0].med - id) / ritmo) * 864e5);
  if (id >= dias[dias.length - 1].med) return new Date(Math.min(Date.now(), dias[dias.length - 1].t + ((id - dias[dias.length - 1].med) / ritmo) * 864e5));
  for (let i = 1; i < dias.length; i++) {
    if (dias[i].med >= id) {
      const a = dias[i - 1], b = dias[i];
      return new Date(a.t + ((id - a.med) / Math.max(1, b.med - a.med)) * (b.t - a.t));
    }
  }
  return null;
}

async function buscarPorId(idTxt: string, portalK: string, dataDica: string | null, contaId: string) {
  const id = idTxt.replace(/\D/g, "");
  if (id.length < 4) throw new Error("Esse ID parece curto demais. Confira o número do processo no portal.");
  // 1) Já está no radar?
  const { data: noRadar } = await db.from("editais").select("*").eq("conta_id", contaId).ilike("link_origem", `%${id}%`).limit(20);
  const ed = (noRadar || []).find((e) => contemId(e.link_origem, id) && (portalK === "outro" || portalDe(e.link_origem, e.sistema) === portalK));
  if (ed) return { cnpj: ed.cnpj as string, ano: ed.ano as number, seq: ed.seq as number, onde: "radar" };

  // 2) Procura no PNCP, dia a dia
  const { data: cfg } = await db.from("config").select("ufs,uf").eq("conta_id", contaId).maybeSingle();
  const ufs: string[] = (cfg?.ufs && cfg.ufs.length ? cfg.ufs : [cfg?.uf || "MG"]);
  const rx = ID_NO_LINK[portalK];
  const dica = dataDica && /^\d{4}-\d{2}-\d{2}$/.test(dataDica) ? new Date(`${dataDica}T12:00:00-03:00`) : null;
  const est = dica || await estimarDia(portalK, Number(id));
  const guiado = !!est && !dica && !!rx;
  let dia = est || new Date();
  const lidos = new Set<string>();
  const deadline = Math.min(limiteExec - 8000, Date.now() + 95_000);
  const linha: string[] = [];
  let dirAnt = -1;

  // deno-lint-ignore no-explicit-any
  const lerDia = async (d: Date, mods: number[]): Promise<{ achou: any; ids: number[]; completo: boolean }> => {
    const ids: number[] = [];
    for (const uf of ufs) for (const mod of mods) {
      for (let pag = 1; pag <= 30; pag++) {
        if (Date.now() > deadline) return { achou: null, ids, completo: false };
        const r = await pncpGet(`/api/consulta/v1/contratacoes/publicacao?dataInicial=${diaBR(d)}&dataFinal=${diaBR(d)}&codigoModalidadeContratacao=${mod}&uf=${uf}&pagina=${pag}&tamanhoPagina=50`);
        // deno-lint-ignore no-explicit-any
        const lst: any[] = (r && r.data) || [];
        for (const c of lst) {
          const link = c.linkSistemaOrigem || "";
          if (contemId(link, id) && (portalK === "outro" || portalDe(link, c.usuarioNome) === portalK)) return { achou: c, ids, completo: true };
          const m = rx ? link.match(rx) : null;
          if (m) ids.push(Number(m[1]));
        }
        if (!r || pag >= (r.totalPaginas || 1)) break;
      }
    }
    return { achou: null, ids, completo: true };
  };

  for (let passo = 0; passo < 12 && Date.now() < deadline; passo++) {
    if (dia.getTime() > Date.now() + 3600e3) dia = new Date();
    const chave = diaBR(dia);
    if (lidos.has(chave)) break;
    lidos.add(chave);
    const r6 = await lerDia(dia, [6]);
    if (r6.achou) return { cnpj: r6.achou.orgaoEntidade.cnpj, ano: r6.achou.anoCompra, seq: r6.achou.sequencialCompra, onde: `PNCP (${fmtDia(dia)})` };
    linha.push(fmtDia(dia));
    if (!r6.completo) break;
    // Faixa "normal" de IDs do dia (sem os processos antigos republicados)
    const max = r6.ids.length >= 3 ? quantil(r6.ids, 0.8) : r6.ids.length ? Math.max(...r6.ids) : null;
    const min = r6.ids.length >= 3 ? quantil(r6.ids, 0.2) : r6.ids.length ? Math.min(...r6.ids) : null;
    let dir = r6.ids.length ? -1 : dirAnt; // sem pista: volta no tempo; dia sem publicação (fim de semana): segue na mesma direção
    if (guiado && max != null && min != null) {
      if (Number(id) > max) dir = 1;
      else if (Number(id) < min) dir = -1;
      else {
        // O ID cai dentro do dia: pode ser dispensa ou concorrência, ou ter sido publicado um pouco depois
        const r2 = await lerDia(dia, [8, 4]);
        if (r2.achou) return { cnpj: r2.achou.orgaoEntidade.cnpj, ano: r2.achou.anoCompra, seq: r2.achou.sequencialCompra, onde: `PNCP (${fmtDia(dia)})` };
        dir = 1;
      }
    }
    dirAnt = dir;
    dia = new Date(dia.getTime() + dir * 864e5);
  }
  throw new Error(
    `Não encontrei o ID ${id} no PNCP${linha.length ? ` (procurei nos pregões publicados em ${linha.join(", ")})` : ""}. ` +
    `Informe a data de publicação do processo (aparece na página dele no portal) para eu procurar no dia certo, ou cole o link do PNCP.`,
  );
}

// ---------- CADASTRAR ----------
async function cadastrar(contaId: string, entrada: string, email: string | null, empresaId: string | null = null, portalK: string | null = null, dataDica: string | null = null, favorito = false) {
  if (!contaId) throw new Error("Conta não identificada.");
  if (empresaId) {
    const { data: e } = await db.from("empresas").select("id").eq("id", empresaId).eq("conta_id", contaId).maybeSingle();
    if (!e) empresaId = null;
  }
  if (!empresaId) {
    const { data: ativas } = await db.from("empresas").select("id").eq("ativa", true).eq("conta_id", contaId).limit(2);
    if (ativas && ativas.length === 1) empresaId = ativas[0].id;
  }
  const txt = (entrada || "").trim();
  if (!txt) throw new Error("Cole o link do processo, o ID dele no portal ou o número de controle do PNCP.");
  let cnpj: string | null = null, ano: number | null = null, seq: number | null = null;
  let pcpPath: string | null = null;
  let edital: any = null;

  const mApp = txt.match(/pncp\.gov\.br\/app\/editais\/(\d{14})\/(\d{4})\/(\d+)/i);
  const mCtrl = txt.match(/(\d{14})-\d-(\d{1,7})\/(\d{4})/);
  const mLic = txt.match(/(?:licitardigital|ammlicita)[^\s]*\/pesquisa\/(\d+)/i);
  const compraGov = compraGovDe(txt.replace(/^\s*id[:#]?\s*/i, ""));
  pcpPath = pcpPathDe(txt);
  // Só o número (ID do processo no portal), ex.: "117160" ou "ID: 117160"
  const mId = !mApp && !mCtrl && !pcpPath && !mLic ? txt.replace(/[\s.\-\/]/g, "").match(/^(?:id[:#]?)?(\d{4,20})$/i) : null;
  if (mApp) { cnpj = mApp[1]; ano = Number(mApp[2]); seq = Number(mApp[3]); }
  else if (mCtrl) { cnpj = mCtrl[1]; seq = Number(mCtrl[2]); ano = Number(mCtrl[3]); }
  else if (pcpPath) {
    const { data } = await db.from("editais").select("*").eq("conta_id", contaId).ilike("link_origem", `%${pcpPath}%`).limit(1);
    edital = data && data[0];
  } else if (compraGov) {
    // Compras.gov.br: os dados abertos do governo dizem na hora qual é o processo no PNCP.
    const r = await acharCompraGov(compraGov) || await buscarPorId(compraGov, "comprasgov", dataDica, contaId);
    cnpj = r.cnpj; ano = r.ano; seq = r.seq;
  } else if (mLic || mId) {
    const r = await buscarPorId(mLic ? mLic[1] : mId![1], mLic ? "licitar" : (portalK || "outro"), dataDica, contaId);
    cnpj = r.cnpj; ano = r.ano; seq = r.seq;
  } else {
    throw new Error("Não reconheci esse link. Use o ID do processo no portal, o link do PNCP, o número de controle do PNCP (ex.: 18192898000102-1-000167/2026) ou o link do Portal de Compras Públicas.");
  }
  if (edital) { cnpj = edital.cnpj; ano = edital.ano; seq = edital.seq; }
  if (cnpj && !edital) {
    const { data } = await db.from("editais").select("*").eq("conta_id", contaId).eq("cnpj", cnpj).eq("ano", ano).eq("seq", seq).limit(1);
    edital = data && data[0];
  }

  let det: any = null;
  if (cnpj) {
    det = await pncpGet(`/api/consulta/v1/orgaos/${cnpj}/compras/${ano}/${seq}`);
    if (!det && !pcpPath) throw new Error("Não encontrei esse processo no PNCP. Confira o link ou o número.");
    if (det && !pcpPath) pcpPath = pcpPathDe(det.linkSistemaOrigem);
  }
  const controle = det?.numeroControlePNCP || edital?.controle_pncp || null;
  const pcpCodigo = pcpCodigoDe(pcpPath);

  // Já cadastrado?
  if (controle) {
    const { data } = await db.from("processos").select("id").eq("conta_id", contaId).eq("controle_pncp", controle).maybeSingle();
    if (data) return { id: data.id, existente: true };
  }
  if (pcpCodigo) {
    const { data } = await db.from("processos").select("id").eq("conta_id", contaId).eq("pcp_codigo", pcpCodigo).maybeSingle();
    if (data) return { id: data.id, existente: true };
  }

  const link = det?.linkSistemaOrigem || edital?.link_origem || (pcpPath ? `https://www.portaldecompraspublicas.com.br/processos/${pcpPath}` : null);
  const novo = {
    conta_id: contaId,
    edital_id: edital?.id || null,
    controle_pncp: controle,
    cnpj, ano, seq,
    pcp_path: pcpPath,
    pcp_codigo: pcpCodigo,
    portal: portalDe(link, det?.usuarioNome || edital?.sistema),
    link_origem: link,
    orgao: det?.orgaoEntidade?.razaoSocial || edital?.orgao || null,
    municipio: det?.unidadeOrgao?.municipioNome || edital?.municipio || null,
    numero: det?.numeroCompra || edital?.numero || null,
    objeto: limpaObjeto(det?.objetoCompra || edital?.objeto || ""),
    modalidade: det?.modalidadeNome || edital?.modalidade || null,
    numero_processo: (det?.processo ? String(det.processo).trim() : null) || edital?.processo_num || null,
    srp: typeof det?.srp === "boolean" ? det.srp : (edital?.srp ?? null),
    ...(favorito ? { favorito: true, etapa: "participar" } : {}),
    valor_estimado: det?.valorTotalEstimado ?? edital?.valor_estimado ?? null,
    data_sessao: brt(det?.dataEncerramentoProposta) || edital?.encerramento_propostas || null,
    situacao_pncp: det?.situacaoCompraNome || null,
    empresa_id: empresaId,
    responsavel: email,
    created_by: email || "robô",
  };
  const { data: criado, error } = await db.from("processos").insert(novo).select("*").single();
  if (error) throw new Error(`Não foi possível cadastrar: ${error.message}`);
  if (edital) await db.from("editais").update({ status: "acompanhando" }).eq("id", edital.id);
  await db.from("movimentacoes").insert({ processo_id: criado.id, fonte: "sistema", tipo: "cadastro", titulo: "Processo cadastrado para acompanhamento", autor: email || "robô", ocorrido_em: new Date().toISOString(), chave: "cadastro" });
  // A primeira verificação completa (itens, documentos, chat) leva de 10 a 60 s: roda em segundo plano,
  // e o app já recebe a resposta (a tela do processo atualiza sozinha quando terminar).
  const primeira = verificarProcesso(criado, { inicial: true }).catch(async (e) => {
    await db.from("processos").update({ erro: String((e as Error).message || e), proxima_verificacao: new Date(Date.now() + 10 * 60e3).toISOString() }).eq("id", criado.id);
  });
  // @ts-ignore EdgeRuntime existe nas funções do Supabase
  if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(primeira); else await primeira;
  return { id: criado.id, existente: false, favorito: !!favorito };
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
  const deadline = Date.now() + 110_000;
  limiteExec = deadline;

  try {
    if (tarefa) {
      const chave = req.headers.get("x-cron-key") || "";
      const { data: seg } = await db.from("segredos").select("valor").eq("chave", "cron").maybeSingle();
      if (!seg || chave !== seg.valor) return json({ erro: "não autorizado" }, 401);
      if (tarefa === "acompanhar") return json(await acompanhar(deadline));
      if (tarefa === "cadastrar") {
        const body = await req.json().catch(() => ({}));
        // Conta pelo código (body.conta); sem código, só funciona se houver uma conta só.
        let contaQ = db.from("contas").select("id").eq("ativa", true);
        if (typeof body.conta === "string" && body.conta) contaQ = contaQ.eq("codigo", body.conta.toLowerCase());
        const { data: contas } = await contaQ.limit(2);
        if (!contas || contas.length !== 1) return json({ erro: "Informe o código da conta (campo conta)." }, 400);
        return json(await cadastrar(contas[0].id, String(body.entrada || ""), null, null, typeof body.portal === "string" ? body.portal : null, typeof body.data === "string" ? body.data : null));
      }
      return json({ erro: "tarefa desconhecida" }, 400);
    }

    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(token);
    const email = (u?.user?.email || "").toLowerCase();
    if (!email) return json({ erro: "Faça login novamente." }, 401);
    const { data: membro } = await db.from("equipe").select("papel,ativo,conta_id,permissoes,contas(ativa)").eq("email", email).maybeSingle();
    if (!membro || !membro.ativo || !(membro as any).contas?.ativa) return json({ erro: "Seu acesso ainda não foi liberado pelo administrador." }, 403);

    const body = await req.json().catch(() => ({}));
    if (body.acao === "cadastrar") {
      // Cadastrar cria um processo: vale quem altera o Acompanhamento ou a Busca de Editais ("Vamos acompanhar" no edital).
      if (!podeAlterar(membro, "processos") && !podeAlterar(membro, "radar")) return json(SEM_PERMISSAO("cadastrar processos"), 403);
      const emp = typeof body.empresa_id === "string" && /^[0-9a-f-]{36}$/i.test(body.empresa_id) ? body.empresa_id : null;
      const portalK = typeof body.portal === "string" && /^[a-z-]{2,15}$/.test(body.portal) ? body.portal : null;
      const dataDica = typeof body.data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.data) ? body.data : null;
      return json(await cadastrar(membro.conta_id, String(body.entrada || ""), email, emp, portalK, dataDica, body.favorito === true));
    }
    if (body.acao === "push_teste") {
      const enviados = await enviarPush({ titulo: "LicitaPro", corpo: "✅ Notificações ligadas neste aparelho. Os avisos do robô vão aparecer assim.", url: APP_URL, tag: "teste" }, email);
      return json({ ok: true, enviados });
    }
    if (body.acao === "verificar") {
      if (!podeVer(membro, "processos")) return json(SEM_PERMISSAO("ver o Acompanhamento"), 403);
      const { data: p } = await db.from("processos").select("*").eq("id", body.id).eq("conta_id", membro.conta_id).maybeSingle();
      if (!p) return json({ erro: "Processo não encontrado." }, 404);
      return json(await verificarProcesso(p));
    }
    return json({ erro: "Ação desconhecida." }, 400);
  } catch (e) {
    const msg = e instanceof Limite ? "O PNCP está limitando consultas agora. Tente de novo em alguns minutos." : String((e as Error).message || e);
    return json({ erro: msg }, 500);
  }
});
