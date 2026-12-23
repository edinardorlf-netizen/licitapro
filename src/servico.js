// =====================================================================
// LicitaPro · estado do servidor e medidor de uso (23/12/2026, Etapa 0 do plano 2027)
//
// Toda chamada ao banco passa por `buscar` (o fetch do cliente Supabase, ligado em util.js):
//  • estado do serviço: "ok" | "offline" (aparelho sem internet) | "fora" (servidor não responde) |
//    "bloqueado" (o provedor recusou por cota: HTTP 402). O App mostra uma faixa clara em vez de erro técnico.
//  • uso: conta as chamadas às funções na nuvem e os bytes recebidos (as duas cotas que bloquearam o sistema
//    em 21/12/2026) e manda o total de tempos em tempos para `uso_registrar`. É estimativa: o número oficial
//    fica no painel do provedor. O Painel Auraxis mostra e avisa aos 50% e 80% (RPC ax_uso).
// =====================================================================
let estado = typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "ok";
let falhas = 0;
const ouvintes = new Set();
export const estadoServico = () => estado;
export function ouvirServico(f) { ouvintes.add(f); return () => ouvintes.delete(f); }
function mudar(e) {
  if (e === estado) return;
  estado = e;
  ouvintes.forEach((f) => { try { f(e); } catch (x) { /* ignora */ } });
}
/** Decide o estado a partir de uma resposta (status) ou de uma falha de rede. Função pura, para teste. */
export function proximoEstado({ atual, status, falhaRede, online, falhasSeguidas }) {
  if (online === false) return "offline";
  if (status === 402) return "bloqueado";
  if (falhaRede || (status >= 502 && status <= 504)) return falhasSeguidas >= 2 ? "fora" : atual === "offline" ? "ok" : atual;
  return "ok";
}

const INTERVALO = 10 * 60 * 1000;
const uso = { chamadas: 0, bytes: 0 };
let cliente = null, ultimoEnvio = Date.now(), enviando = false;

async function enviarUso(forcar) {
  if (!cliente || enviando || !(uso.chamadas || uso.bytes)) return;
  if (!forcar && Date.now() - ultimoEnvio < INTERVALO) return;
  if (estado !== "ok") return;
  enviando = true;
  const c = uso.chamadas, b = uso.bytes;
  try {
    const { data } = await cliente.auth.getSession();
    if (data && data.session) {
      const { error } = await cliente.rpc("uso_registrar", { p_chamadas: c, p_bytes: b });
      if (!error) { uso.chamadas -= c; uso.bytes -= b; }
    }
  } catch (e) { /* tenta de novo na próxima */ }
  ultimoEnvio = Date.now();
  enviando = false;
}

function contar(url, r) {
  if (/\/rpc\/uso_registrar/.test(url)) return;
  if (/\/functions\/v1\//.test(url)) uso.chamadas++;
  const cl = Number(r.headers.get("content-length"));
  if (cl > 0) uso.bytes += cl;
  else if (/\/(rest|functions)\/v1\//.test(url) && r.status !== 204) {
    // resposta sem tamanho declarado: mede numa cópia, sem atrasar quem pediu
    try { r.clone().arrayBuffer().then((x) => { uso.bytes += x.byteLength; }, () => {}); } catch (e) { /* ignora */ }
  }
  enviarUso(false);
}

export async function buscar(input, init) {
  const url = typeof input === "string" ? input : (input && input.url) || "";
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  let r;
  try { r = await fetch(input, init); } catch (e) {
    if (!(e && e.name === "AbortError")) { falhas++; mudar(proximoEstado({ atual: estado, falhaRede: true, online, falhasSeguidas: falhas })); }
    throw e;
  }
  if (r.status >= 502 && r.status <= 504) falhas++; else falhas = 0;
  mudar(proximoEstado({ atual: estado, status: r.status, online: true, falhasSeguidas: falhas }));
  try { contar(url, r); } catch (e) { /* medir nunca pode quebrar a chamada */ }
  return r;
}

/** Chamado uma vez por util.js, com o cliente já criado */
export function ligarServico(sb) {
  cliente = sb;
  if (typeof window === "undefined") return;
  window.addEventListener("offline", () => mudar("offline"));
  window.addEventListener("online", () => { falhas = 0; mudar("ok"); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") enviarUso(true); });
}

export const FORA_DO_AR = "O LicitaPro está temporariamente fora do ar. Seus dados estão guardados e nada foi perdido. Tente de novo em alguns minutos.";
