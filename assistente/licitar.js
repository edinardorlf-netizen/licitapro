// =====================================================================
// LicitaPro · Assistente de lances do Licitar Digital (09/12/2026, pedido do dono)
//
// Favorito do Chrome que a PESSOA clica dentro da sala de disputa do Licitar (disputa.licitardigital.com.br).
// Abre um painel que lê os lotes da tela, mostra posição/tempo/melhor/nosso, sugere o próximo lance
// (melhor − intervalo, nunca abaixo do mínimo) e toca um aviso. NÃO envia lance: quem clica em "Enviar"
// no Licitar é sempre a pessoa (o Licitar não permite robô de lance; o modo assistido é o permitido).
// O botão "Preencher" só escreve o valor no campo do lote que está na tela.
// Gerado para favorito por scripts/gerar-assistente.mjs → assistente-licitar.html.
// =====================================================================
(() => {
  if (window.__assistLP) { window.__assistLP.mostrar(); return; }
  if (!/^disputa\./.test(location.hostname) && !window.__assistTeste) {
    alert("Assistente LicitaPro: abra a SALA de disputa do Licitar (botão “Acessar disputa”) e clique no favorito de novo.");
    return;
  }
  // Mínimos guardados por processo (nº do processo licitatório + órgão do topo da sala); sem isso, pelo endereço da sala.
  const topo = (document.body.innerText || "").slice(0, 600);
  const proc = (topo.match(/Processo licitat[óo]rio N[ºo°]?:?\s*([\w./-]+)/i) || [])[1];
  const unid = (topo.match(/Unidade[^:]*:\s*([^\n]+)/i) || [])[1];
  const CHAVE = "licitapro.assistente." + (proc ? `${proc}|${(unid || "").trim()}` : location.pathname);
  // Memória do navegador (se estiver bloqueada, o painel funciona igual, só não lembra os mínimos ao recarregar)
  let guardado = {};
  try { guardado = JSON.parse(localStorage.getItem(CHAVE) || "{}"); } catch { /* sem memória */ }
  if (window.__assistTesteDados) guardado = window.__assistTesteDados;
  const st = Object.assign({ min: {}, passo: null, som: true, lado: "dir" }, guardado);
  const salvar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(st)); } catch { /* sem memória */ } };
  const r2 = (v) => Math.round(v * 100) / 100;
  const brl = (v) => (v == null || !isFinite(v) ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const num = (t) => {
    const m = String(t || "").replace(/\s/g, "").match(/\d[\d.]*,\d+|\d+(?:\.\d+)?/);
    if (!m) return null;
    const n = Number(m[0].includes(",") ? m[0].replace(/\./g, "").replace(",", ".") : m[0]);
    return isFinite(n) ? n : null;
  };

  // ---------- Som ----------
  let audio = null;
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* sem som */ }
  function bip(vezes = 1, freq = 880) {
    if (!st.som || !audio) return;
    for (let i = 0; i < vezes; i++) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = freq; o.connect(g); g.connect(audio.destination);
      const t = audio.currentTime + i * 0.25;
      g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      o.start(t); o.stop(t + 0.21);
    }
  }

  // ---------- Leitura da sala (mesma regra do robô: robo-lances/licitar.js) ----------
  const lotes = new Map(); // numero → última leitura
  function ler() {
    const corpo = document.body.innerText || "";
    const im = corpo.match(/Intervalo m[ií]nimo\s*R\$\s*([\d.,]+)/i);
    const intervaloSala = im ? num(im[1]) : null;
    const agora = Date.now();
    for (const inp of document.querySelectorAll("input.inputBid")) {
      let row = inp;
      for (let k = 0; k < 14 && row && !(row.querySelector('[title^="LOTE"]') && /Melhor valor/.test(row.innerText || "")); k++) row = row.parentElement;
      if (!row || row.querySelectorAll("input.inputBid").length !== 1) continue;
      const tl = row.querySelector('[title^="LOTE"]');
      const numero = Number(String(tl.getAttribute("title")).replace(/\D/g, ""));
      if (!numero) continue;
      const ls = row.innerText.split(/\n+/).map((x) => x.trim()).filter(Boolean);
      const iPart = ls.findIndex((x) => /^Part\.?$/i.test(x));
      const depois = (r) => { const i = ls.indexOf(r); return i >= 0 ? ls[i + 1] || "" : ""; };
      const tempo = (ls.find((x) => /^(--\s*:\s*--|\d{1,2}\s*:\s*\d{2}(\s*:\s*\d{2})?)$/.test(x)) || "").replace(/\s/g, "");
      const btn = [...row.querySelectorAll("button")].find((b) => /enviar/i.test(b.textContent || ""));
      const pos = row.querySelector('[title="Sua posição neste lote"]');
      const seg = /^\d+:\d{2}$/.test(tempo) ? Number(tempo.split(":")[0]) * 60 + Number(tempo.split(":")[1]) : null;
      lotes.set(numero, {
        numero, inputId: inp.id, etapa: iPart >= 0 ? ls[iPart + 1] || "" : "", tempo, seg,
        melhor: num(depois("Melhor valor")), nosso: num(depois("Seu valor")),
        posicao: pos ? Number((pos.textContent || "").replace(/\D/g, "")) || null : null,
        aberto: !inp.disabled && !!btn && !btn.disabled, naTela: true, em: agora,
      });
    }
    for (const l of lotes.values()) if (l.em !== agora) l.naTela = false;
    return intervaloSala;
  }

  // Lance sugerido: melhor − intervalo (o maior entre o da sala e o digitado), nunca abaixo do mínimo.
  function sugerir(l, intervalo) {
    const min = st.min[l.numero];
    if (!l.aberto || l.melhor == null) return { txt: "" };
    const perdendo = l.posicao ? l.posicao > 1 : l.nosso == null || l.nosso > l.melhor + 0.005;
    if (!perdendo) return { txt: "✔ na frente", ok: true };
    if (min == null) return { txt: "sem mínimo", aviso: true };
    const v = r2(l.melhor - intervalo);
    if (v < min - 0.0001) return { txt: `parar: mínimo ${brl(min)}`, parar: true };
    return { txt: brl(v), valor: v, perdendo: true };
  }

  // ---------- Painel ----------
  const box = document.createElement("div");
  box.id = "assistente-licitapro";
  box.style.cssText = "position:fixed;bottom:10px;z-index:2147483647;width:390px;max-height:70vh;overflow:auto;background:#0E1B2E;color:#fff;font:13px/1.35 system-ui,Segoe UI,Arial;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.35);border:2px solid #F59E0B";
  document.body.appendChild(box);
  const posLado = () => { box.style.right = st.lado === "dir" ? "10px" : ""; box.style.left = st.lado === "esq" ? "10px" : ""; };
  posLado();
  let minimizado = false, mostrarMins = false;
  const avisados = new Map();

  function preencher(l, v) {
    const inp = document.getElementById(l.inputId);
    if (!inp || inp.disabled) return alert("Esse lote não está na tela agora. Vá até a página dele.");
    const min = st.min[l.numero];
    if (min == null || v < min) return alert("Abaixo do mínimo: o assistente não preenche.");
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    inp.focus();
    set.call(inp, brl(v));
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
    inp.scrollIntoView({ block: "center" });
    inp.style.outline = "3px solid #F59E0B";
    setTimeout(() => (inp.style.outline = ""), 4000);
    // Não envia: a pessoa confere o valor no campo e clica em "Enviar" do Licitar.
  }

  function desenhar(intervalo) {
    const abertos = [...lotes.values()].filter((l) => l.aberto).sort((a, b) => (a.seg ?? 9e9) - (b.seg ?? 9e9));
    const comMin = Object.keys(st.min).length;
    let h = `<div style="display:flex;align-items:center;gap:6px;padding:8px 10px;background:#13243d;border-radius:8px 8px 0 0">
      <b style="color:#F59E0B">Assistente LicitaPro</b><span style="opacity:.7;font-size:11px">sugere · quem lança é você</span>
      <span style="flex:1"></span>
      <button data-a="som" title="Som">${st.som ? "🔔" : "🔕"}</button>
      <button data-a="lado" title="Mudar de lado">⇄</button>
      <button data-a="min" title="Minimizar">${minimizado ? "▢" : "–"}</button>
      <button data-a="fechar" title="Fechar">✕</button></div>`;
    if (!minimizado) {
      h += `<div style="padding:6px 10px;font-size:12px;opacity:.9">Intervalo usado: <b>R$ ${brl(intervalo)}</b>
        <input data-a="passo" placeholder="intervalo" value="${st.passo ?? ""}" style="width:70px;margin-left:6px"> ·
        ${comMin} mínimo(s) · <a href="#" data-a="mins" style="color:#F59E0B">${mostrarMins ? "fechar" : "colar mínimos"}</a></div>`;
      if (mostrarMins) h += `<div style="padding:0 10px 8px"><textarea data-a="txt" rows="4" style="width:100%" placeholder="Cole aqui os mínimos copiados no LicitaPro (ou uma linha por lote: lote;valor)"></textarea>
        <button data-a="colar">Guardar mínimos</button> <button data-a="limpar">Apagar mínimos</button></div>`;
      h += `<table style="width:100%;border-collapse:collapse;font-size:12px"><tr style="text-align:left;opacity:.7">
        <th style="padding:4px 6px">Lote</th><th>Tempo</th><th>Pos.</th><th>Melhor</th><th>Nosso</th><th>Mín.</th><th>Sugestão</th><th></th></tr>`;
      if (!abertos.length) h += `<tr><td colspan="8" style="padding:8px;opacity:.75">Nenhum lote recebendo lances nesta página. Passe pelas páginas da sala: o assistente lembra o que já viu.</td></tr>`;
      for (const l of abertos) {
        const s = sugerir(l, intervalo);
        const cor = s.ok ? "#16a34a" : s.parar ? "#64748b" : s.perdendo ? "#dc2626" : "#334155";
        const urg = s.perdendo && l.seg != null && l.seg <= 30;
        h += `<tr style="border-top:1px solid #23395a;${urg ? "background:#7f1d1d" : ""}">
          <td style="padding:4px 6px"><b>${l.numero}</b></td><td>${l.tempo || "—"}</td>
          <td>${l.posicao ? l.posicao + "º" : "—"}</td><td>${brl(l.melhor)}</td><td>${brl(l.nosso)}</td>
          <td><input data-a="m" data-n="${l.numero}" value="${st.min[l.numero] != null ? brl(st.min[l.numero]) : ""}" style="width:62px"></td>
          <td style="color:#fff;background:${cor};padding:2px 6px;border-radius:4px;white-space:nowrap">${s.txt}</td>
          <td>${s.valor != null && l.naTela ? `<button data-a="pre" data-n="${l.numero}" data-v="${s.valor}" title="Escreve o valor no campo do lote (não envia)">Preencher</button>` : ""}</td></tr>`;
        // Avisos: lote nosso perdendo (1 bip) e perdendo com 30 s ou menos (3 bips), uma vez por situação
        const chave = `${l.numero}|${s.perdendo ? "p" : ""}|${urg ? "u" : ""}|${l.melhor}`;
        if (avisados.get(l.numero) !== chave) {
          avisados.set(l.numero, chave);
          if (urg && s.valor != null) bip(3, 1100);
          else if (s.perdendo && s.valor != null) bip(1, 880);
        }
      }
      h += `</table>`;
    }
    box.innerHTML = h;
    box.querySelectorAll("button").forEach((b) => (b.style.cssText = "background:#F59E0B;color:#0E1B2E;border:0;border-radius:5px;padding:2px 7px;cursor:pointer;font-weight:600"));
  }

  box.addEventListener("click", (e) => {
    const a = e.target.dataset && e.target.dataset.a;
    if (!a) return;
    if (a === "som") { st.som = !st.som; salvar(); if (st.som) bip(); }
    if (a === "lado") { st.lado = st.lado === "dir" ? "esq" : "dir"; salvar(); posLado(); }
    if (a === "min") minimizado = !minimizado;
    if (a === "fechar") { box.style.display = "none"; return; }
    if (a === "mins") { e.preventDefault(); mostrarMins = !mostrarMins; }
    if (a === "colar") {
      const t = box.querySelector('[data-a="txt"]').value.trim();
      let m = {};
      try { const j = JSON.parse(t); m = j.minimos || j.m || j; if (Number(j.intervalo) > 0) st.passo = Number(j.intervalo); } catch {
        for (const linha of t.split(/\n+/)) { const [n, v] = linha.split(/[;\t]/); if (Number(n) && num(v) != null) m[Number(n)] = num(v); }
      }
      for (const [n, v] of Object.entries(m)) if (Number(n) && Number(v) > 0) st.min[Number(n)] = Number(v);
      salvar(); mostrarMins = false;
    }
    if (a === "limpar" && confirm("Apagar os mínimos guardados desta sala?")) { st.min = {}; salvar(); }
    if (a === "pre") preencher(lotes.get(Number(e.target.dataset.n)), Number(e.target.dataset.v));
    tique(true);
  });
  box.addEventListener("change", (e) => {
    const a = e.target.dataset && e.target.dataset.a;
    if (a === "m") { const v = num(e.target.value); if (v != null && v > 0) st.min[Number(e.target.dataset.n)] = v; else delete st.min[Number(e.target.dataset.n)]; salvar(); }
    if (a === "passo") { const v = num(e.target.value); st.passo = v != null && v > 0 ? v : null; salvar(); }
  });

  let editando = false;
  box.addEventListener("focusin", () => (editando = true));
  box.addEventListener("focusout", () => (editando = false));
  function tique(forcar) {
    const intervaloSala = ler();
    const intervalo = Math.max(st.passo || 0, intervaloSala || 0, 0.01);
    if (!editando || forcar) desenhar(intervalo);
  }
  const timer = setInterval(tique, 1000);
  window.__assistLP = { mostrar() { box.style.display = ""; }, parar() { clearInterval(timer); box.remove(); delete window.__assistLP; } };
  tique(true);
  bip(1, 660);
})();
