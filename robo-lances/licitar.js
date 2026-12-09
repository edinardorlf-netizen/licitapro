// =====================================================================
// LicitaPro · robô de lances — sala de disputa do Licitar Digital (SÓ OBSERVAR)
//
// Decisão do dono (09/12/2026): arriscar o robô no Licitar, igual ao PCP, mesmo com o "não" por escrito do Licitar
// (26/11/2026). Regras: o robô usa o Chrome com o login da equipe, SEM disfarce; o login é feito À MÃO na janela do
// robô (o robô nunca digita a senha do Licitar); verificação de segurança/captcha = para e avisa; nunca usa a API de
// parceiros para lance. Nesta versão o robô só LÊ a sala e mostra no app o que faria: o envio do lance ainda não existe
// (falta ver um lote aberto: campo, botão Enviar, confirmação e resposta).
//
// Sala mapeada em Porteirinha PE 61/2026 (09/12/2026; lotes abertos vistos às 14h):
//   lote recebendo lance: etapa "Tempo fixo" + contagem (03:39), campo e Enviar habilitados, círculo com a nossa
//   posição (title "Sua posição neste lote", "01º"; azul quando 1º). Lote parado: "Lances finalizados", "--:--".
//   pesquisa: https://app2.licitardigital.com.br/pesquisa/<id>  → botão "Acessar disputa" abre nova aba
//   sala:     https://disputa.licitardigital.com.br/a/<token>  (React; classes mudam a cada versão: usar texto/títulos)
//   cada lote: input.inputBid#createBid:<loteId> + botão "Enviar" (desabilitados quando o lote não recebe lance)
//   texto da linha: "LOTE 01 | 05 | Part. | Lances finalizados | --:-- | 0.00% | Melhor valor | R$ 9,00 | Seu valor | R$ 9,00 | Enviar"
//   topo: "Você é o fornecedor 64" e "Modo aberto"; 10 lotes por página, paginação "< 1 2 … >".
// =====================================================================
import { norm, numeroBR } from "./portal.js";

/** Id do processo no Licitar a partir do link (…/pesquisa/120414). */
export function idDoLink(link) {
  const m = String(link || "").match(/\/pesquisa\/(\d+)/);
  return m ? m[1] : null;
}

const CAPTCHA = 'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="challenges.cloudflare"], iframe[title*="captcha" i], .g-recaptcha, .h-captcha, .cf-turnstile';
const erroTipo = (tipo, msg) => Object.assign(new Error(msg), { tipo });

async function emVerificacao(page) {
  const t = await page.title().catch(() => "");
  return /um momento|just a moment|attention required|verifica/i.test(t);
}
async function pedeSenha(page) {
  try { return (await page.locator('input[type="password"]:visible').count()) > 0; } catch { return false; }
}
async function temCaptcha(page) {
  try { return (await page.locator(CAPTCHA).count()) > 0; } catch { return false; }
}

// Verificação de segurança da Cloudflare na entrada: no Chrome normal passa sozinha (~8 s, visto em 09/12).
// Se pedir clique (captcha) ou não passar em 40 s, o robô PARA e avisa: quem resolve é a pessoa.
async function esperarVerificacao(page) {
  const fim = Date.now() + 40000;
  while (await emVerificacao(page)) {
    if (await temCaptcha(page)) throw erroTipo("captcha", "O Licitar pediu verificação de robô (captcha). Resolva na janela do robô; ele não tenta passar sozinho.");
    if (Date.now() > fim) throw erroTipo("captcha", "A verificação de segurança do Licitar não passou sozinha em 40 s. O robô parou: confira a janela dele.");
    await page.waitForTimeout(1000);
  }
}

/**
 * Abre a sala de disputa: página do processo → "Acessar disputa" → aba nova da sala.
 * O login no Licitar é feito À MÃO na janela do robô (o perfil do navegador guarda): sem login, avisa e espera.
 */
export async function abrirSala(ctx, link, abrirPagina) {
  const page = await abrirPagina();
  // Verificação de segurança na tela (09/12: no Chrome do robô ela NÃO passou sozinha): não recarrega por cima;
  // a janela fica parada para uma pessoa resolver à mão. O robô não tenta passar nem disfarçar que é automático.
  if ((await emVerificacao(page)) || (await temCaptcha(page))) throw erroTipo("captcha", "O Licitar está pedindo a verificação de segurança na janela do robô. Uma pessoa precisa resolver À MÃO ali; o robô espera e confere de novo em 1 minuto.");
  // A pessoa pode estar digitando o login nessa janela: não recarrega por cima dela.
  if (await pedeSenha(page)) throw erroTipo("login", "O Licitar pediu login. Entre À MÃO na janela do robô (no computador da empresa); o robô não digita a senha do Licitar. Depois ele abre a sala sozinho.");
  await page.goto(link, { waitUntil: "domcontentloaded", timeout: 45000 });
  await esperarVerificacao(page);
  // O login passa por minhaconta.licitardigital.com.br (oauth); dá alguns segundos para o redirecionamento terminar
  const botao = page.getByRole("button", { name: /acessar disputa/i }).first();
  const fim = Date.now() + 25000;
  while (!(await botao.isVisible().catch(() => false))) {
    if (await pedeSenha(page)) throw erroTipo("login", "O Licitar pediu login. Entre À MÃO na janela do robô (no computador da empresa); o robô não digita a senha do Licitar. Depois ele abre a sala sozinho.");
    if (await temCaptcha(page)) throw erroTipo("captcha", "O Licitar pediu verificação de robô (captcha). Resolva na janela do robô.");
    if (Date.now() > fim) throw erroTipo("nav", "Não achei o botão “Acessar disputa” na página do processo no Licitar (a sessão ainda não abriu, ou falta login).");
    await page.waitForTimeout(1000);
  }
  const nova = ctx.waitForEvent("page", { timeout: 30000 });
  await botao.click();
  const sala = await nova;
  await sala.waitForLoadState("domcontentloaded", { timeout: 45000 }).catch(() => {});
  await esperarVerificacao(sala);
  await sala.locator("input.inputBid").first().waitFor({ timeout: 45000 });
  await page.close().catch(() => {}); // fica só a janela da sala
  return sala;
}

/** Confere se a sala continua aberta, logada e sem verificação de robô. */
export async function conferirSala(page) {
  if (page.isClosed()) return { ok: false, tipo: "fechada", msg: "A janela da sala do Licitar foi fechada." };
  if (await temCaptcha(page)) return { ok: false, tipo: "captcha", msg: "O Licitar pediu verificação de robô (captcha). Resolva na janela do robô." };
  if (await pedeSenha(page)) return { ok: false, tipo: "sessao", msg: "A sessão no Licitar caiu (pediu login de novo). Entre à mão na janela do robô." };
  let host = "";
  try { host = new URL(page.url()).hostname; } catch { /* */ }
  if (!/^disputa\./.test(host)) return { ok: false, tipo: "sessao", msg: `A janela da sala saiu da disputa (${host || "sem endereço"}).` };
  const txt = (await page.locator("body").innerText({ timeout: 5000 }).catch(() => "")).slice(0, 4000);
  if (/sess[aã]o (expirou|expirada|encerrada)|desconectad|outro dispositivo|acesso simult/i.test(txt)) return { ok: false, tipo: "sessao", msg: "O Licitar encerrou a sessão (expirada ou login usado em outro lugar)." };
  return { ok: true };
}

/**
 * Lê os lotes da página atual da sala.
 * → { fornecedor, modo, pagina, paginas, linhas: [{ numero, participantes, etapa, tempo, diferenca, melhor, nosso, aberto, statusTitulo, corMelhor }] }
 */
export async function lerSala(page) {
  const r = await page.evaluate(() => {
    const corpo = document.body.innerText || "";
    const fornecedor = (corpo.match(/Voc[eê] [eé] o fornecedor\s*(\d+)/i) || [])[1] || null;
    const modo = (corpo.match(/Modo\s+(aberto e fechado|fechado e aberto|aberto|fechado)/i) || [])[1] || null;
    const linhas = [];
    for (const inp of document.querySelectorAll("input.inputBid")) {
      let row = inp;
      // Sobe até a linha inteira do lote (a que tem o título "LOTE nn"); visto em 09/12: o 1º pedaço com
      // "Melhor valor" ainda não tem o nº do lote.
      for (let k = 0; k < 14 && row && !(row.querySelector('[title^="LOTE"]') && /Melhor valor/.test(row.innerText || "")); k++) row = row.parentElement;
      if (row && row.querySelectorAll("input.inputBid").length !== 1) continue;
      if (!row) continue;
      const tl = row.querySelector('[title^="LOTE"]');
      const numero = Number(((tl && tl.getAttribute("title")) || (row.innerText.match(/LOTE\s*(\d+)/) || [])[1] || "").replace(/\D/g, ""));
      if (!numero) continue;
      const ls = row.innerText.split(/\n+/).map((x) => x.trim()).filter(Boolean);
      const iPart = ls.findIndex((x) => /^Part\.?$/i.test(x));
      const depois = (rotulo) => { const i = ls.findIndex((x) => x === rotulo); return i >= 0 ? ls[i + 1] || "" : ""; };
      const tempo = ls.find((x) => /^(--\s*:\s*--|\d{1,2}\s*:\s*\d{2}(\s*:\s*\d{2})?)$/.test(x)) || "";
      const etapa = iPart >= 0 && ls[iPart + 1] && ls[iPart + 1] !== tempo ? ls[iPart + 1] : "";
      const img = row.querySelector("img[title]");
      // Lote recebendo lance mostra a nossa posição num círculo: <div title="Sua posição neste lote">01º</div> (09/12)
      const posEl = row.querySelector('[title="Sua posição neste lote"]');
      // Cor do "Melhor valor": anotada para calibrar (no print de 09/12: vermelho = concorrente na frente; azul = nós)
      const mTxt = depois("Melhor valor");
      const elM = mTxt ? [...row.querySelectorAll("*")].find((e) => e.children.length === 0 && (e.textContent || "").trim() === mTxt) : null;
      const btn = [...row.querySelectorAll("button")].find((b) => /enviar/i.test(b.textContent || ""));
      linhas.push({
        numero, id: inp.id || "", participantes: iPart > 0 ? Number(ls[iPart - 1]) || null : null, etapa, tempo: tempo.replace(/\s/g, ""),
        diferenca: ls.find((x) => /^-?\d+([.,]\d+)?%$/.test(x)) || "", melhorTxt: depois("Melhor valor"), nossoTxt: depois("Seu valor"),
        aberto: !inp.disabled && !inp.readOnly && !!btn && !btn.disabled, statusTitulo: img ? img.getAttribute("title") : "",
        corMelhor: elM ? getComputedStyle(elM).color : "", posicaoTxt: posEl ? (posEl.textContent || "").trim() : "",
      });
    }
    // Paginação: botões com números perto do rodapé da lista de lotes
    const nums = [...document.querySelectorAll("button, li, a")].filter((e) => /^\d{1,3}$/.test((e.textContent || "").trim()) && e.offsetParent && e.getBoundingClientRect().top > window.innerHeight * 0.6);
    const paginas = nums.length ? Math.max(...nums.map((e) => Number(e.textContent.trim()))) : 1;
    const atual = nums.find((e) => /active|selected|current/i.test(e.className + " " + (e.getAttribute("aria-current") || "")) || e.getAttribute("aria-current") === "page");
    return { fornecedor, modo, linhas, paginas, pagina: atual ? Number(atual.textContent.trim()) : null };
  });
  for (const l of r.linhas) {
    l.melhor = numeroBR(l.melhorTxt);
    l.nosso = numeroBR(l.nossoTxt);
    l.posicao = Number(String(l.posicaoTxt || "").replace(/\D/g, "")) || null;
    l.fase = faseLicitar(l);
  }
  return r;
}

/** Vai para a página n da lista de lotes (só navegação na lista, nada de lance). */
export async function irParaPagina(page, n) {
  const ok = await page.evaluate((n) => {
    const el = [...document.querySelectorAll("button, li, a")].find((e) => (e.textContent || "").trim() === String(n) && e.offsetParent && e.getBoundingClientRect().top > window.innerHeight * 0.6);
    if (!el) return false;
    el.click();
    return true;
  }, n);
  if (ok) await page.waitForTimeout(600);
  return ok;
}

/**
 * Etapa do lote no Licitar → fase do cérebro.
 * null = etapa que o robô ainda não conhece (ele espera e avisa no app, para calibrarmos).
 * Filtro da sala (09/12): Não iniciados, Recebendo lances, Aberto finalizado, Tempo aleatório finalizado,
 * Fechado finalizado, Em negociação. Lote parado mostra "Lances finalizados" e o tempo "--:--".
 */
export function faseLicitar(l) {
  const s = norm(l.etapa);
  if (/ finaliz| encerrad| negocia| declin| cancel| fracass| desert| anulad| revog| adjudic| homolog| arremat/.test(s)) return "encerrado";
  if (l.aberto) {
    if (/ aleatori/.test(s)) return "aleatorio";
    if (/ fechad/.test(s)) return "fechado";
    if (/ prorrog| imin/.test(s)) return "reta_final";
    return "aberto";
  }
  if (/ nao inici| aguard| suspens/.test(s) || (!s.trim() && /^--:--$/.test(l.tempo || ""))) return "aguardando";
  return null;
}

/**
 * Linha da sala → leitura usada pelo cérebro. Quem está na frente: "Seu valor" igual ao "Melhor valor".
 * (No modo aberto o Licitar não deixa dois lances iguais no mesmo lote; se a cor do melhor valor um dia
 * disser o contrário, a leitura vira dúvida no main.js — leitura contraditória não decide lance.)
 */
export function leituraDaLinha(l) {
  // Posição mostrada pela sala manda; sem ela, "Seu valor" igual ao "Melhor valor" = na frente.
  // Se as duas discordarem, vira dúvida (null): leitura contraditória não decide lance.
  const pelosValores = l.nosso != null && l.melhor != null ? l.nosso <= l.melhor + 0.005 : l.nosso == null ? false : null;
  let ganhando = l.posicao ? l.posicao === 1 : pelosValores;
  if (l.posicao && pelosValores != null && (l.posicao === 1) !== pelosValores) ganhando = null;
  return { numero: l.numero, melhor: l.melhor, nosso: l.nosso, ganhando, posicao: l.posicao || (pelosValores ? 1 : null), status: l.aberto ? "aberto" : "fechado", temForm: l.aberto, interMin: null, horaFechamento: l.tempo && l.tempo !== "--:--" ? l.tempo : null };
}
