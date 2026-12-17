// =====================================================================
// LicitaPro · abre sempre na versão nova (11/12/2026, pedido do dono)
//
// O celular e o app instalado costumam "dormir" em vez de fechar, e a tela antiga volta da memória.
// Aqui o app confere a versão publicada (o "app.js?v=N" do index.html do site) ao abrir e ao voltar:
//  - voltou depois de 20 s fora (ou acabou de abrir) e nada foi digitado → recarrega sozinho;
//  - tem algo digitado na tela, é a janela da disputa ou a pessoa está usando → só mostra a faixa "Atualizar".
// __VERSAO__ é posto na compilação (scripts/build.mjs), a partir do mesmo index.html.
// =====================================================================
/* global __VERSAO__ */
const VERSAO = Number(typeof __VERSAO__ === "undefined" ? 0 : __VERSAO__);
const CHAVE = "licitapro.atualizou";

/** Deve recarregar sozinho ("ja"), só avisar ("avisar") ou nada (null)? */
export function decidirAtualizacao({ atual, nova, entrando, ocupado, jaTentou }) {
  if (!(nova > atual) || !atual) return null;
  if (entrando && !ocupado && !jaTentou) return "ja";
  return "avisar";
}

export function vigiarVersao() {
  if (typeof window === "undefined" || !VERSAO) return;
  const site = window.SITE_BASE || new URL("./", location.href).href;
  const mexidos = new Set(); // campos em que a pessoa mexeu e que ainda estão na tela
  const anotar = (e) => { const t = e.target; if (t && t.matches && t.matches("input,textarea,select")) mexidos.add(t); };
  document.addEventListener("input", anotar, true);
  document.addEventListener("change", anotar, true);
  // Abrir a câmera ou escolher arquivo também esconde o app: na volta não pode recarregar (perderia as fotos).
  document.addEventListener("click", (e) => { if (e.target && e.target.type === "file") mexidos.add(e.target); }, true);
  const ocupado = () => {
    if (/^#disputa=/.test(location.hash)) return true; // janela da disputa (Arremate): nunca recarrega no meio
    for (const c of mexidos) {
      if (!c.isConnected) mexidos.delete(c);
      else if (c.tagName === "SELECT" || /^(checkbox|radio|file)$/.test(c.type) || String(c.value || "").trim()) return true;
    }
    return false;
  };
  const recarregar = (n) => {
    try { sessionStorage.setItem(CHAVE, `${n}|${Date.now()}`); } catch (e) { /* sem memória */ }
    { const q = new URLSearchParams(location.search); q.set("v", `${n}-${Date.now()}`); location.replace(`${location.pathname}?${q}${location.hash}`); } // endereço novo: não vem do cache (mantém ?empresa=)
  };
  // Já recarregou por esta versão há menos de 10 min e não adiantou (site ainda espalhando): não fica em laço.
  const jaTentou = (n) => { try { const [v, t] = String(sessionStorage.getItem(CHAVE) || "").split("|"); return Number(v) === n && Date.now() - Number(t) < 600000; } catch (e) { return true; } };

  let faixa = null, dispensada = 0;
  const avisar = (n) => {
    if (faixa || dispensada === n) return;
    faixa = document.createElement("div");
    faixa.id = "faixa-versao";
    faixa.setAttribute("role", "status");
    faixa.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top,0px) + 8px);z-index:9999;display:flex;gap:10px;align-items:center;background:#0E1B2E;color:#fff;padding:9px 12px;border-radius:10px;font:14px system-ui,Segoe UI,Arial;box-shadow:0 6px 24px rgba(0,0,0,.3);max-width:calc(100vw - 24px)";
    const b = (txt, cor, fn) => { const x = document.createElement("button"); x.type = "button"; x.textContent = txt; x.style.cssText = `border:0;border-radius:7px;padding:7px 11px;font:600 14px system-ui,Segoe UI,Arial;cursor:pointer;${cor}`; x.onclick = fn; return x; };
    const txt = document.createElement("span"); txt.textContent = "Há uma versão nova do app.";
    faixa.append(txt, b("Atualizar", "background:#F59E0B;color:#0E1B2E", () => recarregar(n)), b("Depois", "background:transparent;color:#fff", () => { dispensada = n; faixa.remove(); faixa = null; }));
    document.body.appendChild(faixa);
  };

  let conferindo = false;
  async function conferir(entrando) {
    if (conferindo || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
    conferindo = true;
    try {
      const r = await fetch(`${site}index.html?t=${Date.now()}`, { cache: "no-store" });
      const nova = r.ok ? Number(((await r.text()).match(/app\.js\?v=(\d+)/) || [])[1]) : 0;
      const dec = decidirAtualizacao({ atual: VERSAO, nova, entrando, ocupado: ocupado(), jaTentou: jaTentou(nova) });
      if (dec === "ja") recarregar(nova);
      else if (dec === "avisar") avisar(nova);
    } catch (e) { /* sem internet: confere na próxima */ }
    conferindo = false;
  }

  let saiu = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saiu = Date.now();
    else conferir(saiu > 0 && Date.now() - saiu >= 20000);
  });
  window.addEventListener("pageshow", (e) => { if (e.persisted) conferir(true); });
  setInterval(() => { if (document.visibilityState === "visible") conferir(false); }, 10 * 60e3);
  conferir(true);
}
