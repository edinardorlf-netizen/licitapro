// =====================================================================
// LicitaPro · leitura do Portal de Compras Públicas para o robô de lances
//
// 1) Dados públicos da disputa (API pública do portal, a mesma que o app usa):
//    situação e melhor lance de cada item, e o chat da sessão
//    ("O item 0005 tem como novo arrematante EMPRESA com lance de R$ 6,00.").
// 2) Navegador controlado (Playwright) com o login da empresa: mantém a sala
//    aberta, confere se a sessão continua viva e guarda cópias da tela para
//    calibrar a leitura da sala; no modo "lance" (só o dono liga) envia o lance pela própria sala.
//
// Nunca resolve captcha nem contorna bloqueio: se aparecer, para e avisa.
// =====================================================================

export const PCP_OP = "https://operacao.portaldecompraspublicas.com.br";
export const PCP_API = "https://compras.api.portaldecompraspublicas.com.br";
const UA = "LicitaPro/1.0 (acompanhamento de processos publicos)"; // o mesmo do app; só ASCII

export const norm = (s) => ` ${String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

export class ErroPortal extends Error {
  constructor(msg, tipo = "portal") { super(msg); this.tipo = tipo; }
}

// Trava dura: em 13/11 uma leitura ficou parada 13 min (o timeout do fetch não cobre tudo,
// p.ex. corpo da resposta lento ou o computador voltando da suspensão).
function getJson(url) {
  let t;
  const limite = new Promise((_, rej) => { t = setTimeout(() => rej(new ErroPortal("Sem resposta do portal (demorou demais).", "internet")), 15000); });
  return Promise.race([getJsonSemLimite(url), limite]).finally(() => clearTimeout(t));
}

async function getJsonSemLimite(url) {
  let r;
  try {
    r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": UA }, signal: AbortSignal.timeout(12000) });
  } catch (e) {
    throw new ErroPortal(`Sem resposta do portal (${e.name === "TimeoutError" ? "demorou demais" : "sem internet ou portal fora do ar"}).`, "internet");
  }
  if (r.status === 204 || r.status === 404) return null;
  // 405 apareceu quando o robô pediu dezenas de processos de uma vez (14/11): o portal trata como excesso de acesso
  if (r.status === 429 || r.status === 403 || r.status === 405) throw new ErroPortal(`O portal limitou o acesso automático (código ${r.status}). O robô vai ler mais devagar; não contorna bloqueio.`, "bloqueio");
  if (!r.ok) throw new ErroPortal(`O portal respondeu com erro ${r.status}.`, "portal");
  const t = await r.text();
  try { return t ? JSON.parse(t) : null; } catch { throw new ErroPortal("O portal devolveu uma resposta inesperada.", "portal"); }
}

/** Itens do processo: número → { situacao, melhor, descricao } (todas as páginas). */
export async function lerItensPublicos(codigo) {
  const out = new Map();
  for (let pg = 1; pg <= 40; pg++) {
    const r = await getJson(`${PCP_API}/v2/licitacao/${codigo}/itens?pagina=${pg}`);
    if (!r) break;
    const lista = r.isLote ? (r.lotes?.result || []).flatMap((l) => l.itens || []) : (r.itens?.result || r.itens || []);
    if (!Array.isArray(lista) || !lista.length) break;
    for (const it of lista) {
      out.set(Number(it.codigo), {
        situacao: it.situacao?.descricao ? String(it.situacao.descricao).trim() : "",
        melhor: it.melhorLance != null ? Number(it.melhorLance) : null,
        descricao: it.descricao || "",
      });
    }
    const tot = r.isLote ? r.lotes?.total : r.itens?.total;
    const lim = r.isLote ? r.lotes?.limit : r.itens?.limit;
    if (!tot || !lim || pg * lim >= tot) break;
  }
  return out;
}

/** Últimas 50 mensagens do chat (mais novas primeiro). */
export async function lerChat(codigo) {
  const r = await getJson(`${PCP_API}/v1/licitacao/${codigo}/chat`);
  return (r && r.frasesChat) || [];
}

/** Hora do chat (Brasília, sem fuso) → segundos desde 1970. */
export function horaChat(s) {
  if (!s) return null;
  const t = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? Date.parse(s) : Date.parse(`${s}-03:00`);
  return Number.isFinite(t) ? t / 1000 : null;
}

/** "O item 0005 tem como novo arrematante EMPRESA com lance de R$ 6,00." */
export function lerArrematante(frase) {
  const m = String(frase || "").match(/item\s+0*(\d+)\s+tem como novo arrematante\s+(.+?)\s+com lance de\s+R\$\s*([\d.,]+)/i);
  if (!m) return null;
  return { numero: Number(m[1]), nome: m[2].trim(), valor: Number(m[3].replace(/\./g, "").replace(",", ".")) };
}

/** Nomes que identificam a empresa (nome, apelidos, CNPJ). */
export function identificacao(empresa) {
  const out = [norm(empresa?.nome).trim(), String(empresa?.cnpj || "").replace(/\D/g, "")];
  for (const a of String(empresa?.apelidos || "").split(/[,;\n]+/)) out.push(norm(a).trim());
  return [...new Set(out.filter((e) => e.length > 3))];
}
export function ehNosso(texto, ident) {
  const t = norm(texto);
  const dig = String(texto || "").replace(/\D/g, "");
  return ident.some((e) => (/^\d{14}$/.test(e) ? dig.includes(e) : t.includes(` ${e} `)));
}

/**
 * Situação do item no portal → fase do cérebro (robo.js).
 * null = situação que o robô ainda não conhece (ele espera e avisa no app).
 */
export function faseDe(situacao) {
  const s = norm(situacao);
  if (!s.trim()) return null;
  if (/ imin| prorrog/.test(s)) return "reta_final";
  if (/ aleatori/.test(s)) return "aleatorio";
  // Visto em Bocaiúva 107/2026 (03/12/2026): "Em Processo de Desempate" = desempate ME/EPP no fim do item.
  if (/ desempat/.test(s)) return "desempate";
  if (/ fechad/.test(s) && / lance/.test(s)) return "fechado";
  // Visto em 13/11/2026: "Fechado" sozinho = processo suspenso/fechado pelo pregoeiro (sem lances).
  if (s === " fechado ") return "aguardando";
  if (/ arremat| encerrad| divulgad| homolog| habilit| document| fracass| desert| cancel| revog| anulad| adjudic| recurso| negocia| julgament| vencedor| aceit| finalizad/.test(s)) return "encerrado";
  if (/ disputa| em lance| lances? abert| aberto para lance| etapa de lance| fase de lance| aberto /.test(s)) return "aberto";
  if (/ recebendo propost| aguardando| analise de propost| propostas? em analise| suspens| agendad| publicad| em analise /.test(s)) return "aguardando";
  return null;
}

// ---------------------------------------------------------------------
// Navegador
// ---------------------------------------------------------------------
const CAPTCHA = 'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[title*="captcha" i], .g-recaptcha, .h-captcha, .cf-turnstile';

export async function temCaptcha(page) {
  try { return (await page.locator(CAPTCHA).count()) > 0; } catch { return false; }
}
const naTelaDeLogin = (page) => { try { return new URL(page.url()).hostname.startsWith("iam."); } catch { return false; } };

/**
 * Garante que o navegador está logado no portal.
 * obterCredenciais() busca usuário/senha no cofre (só quando precisar).
 */
export async function garantirLogin(ctx, obterCredenciais, log) {
  const page = ctx.pages().find((p) => p.url().startsWith(PCP_OP) || p.url() === "about:blank") || (await ctx.newPage());
  await page.goto(`${PCP_OP}/4/Dashboard/`, { waitUntil: "domcontentloaded", timeout: 45000 }).catch((e) => { throw new ErroPortal(`Não consegui abrir o portal: ${e.message.split("\n")[0]}`, "internet"); });
  if (!naTelaDeLogin(page)) return page; // já está logado (sessão guardada)
  if (await temCaptcha(page)) throw new ErroPortal("O portal pediu verificação de robô (captcha). Resolva na janela do robô; ele não contorna isso.", "captcha");
  const { usuario, senha } = await obterCredenciais();
  log("Entrando no portal com o login da empresa (senha do cofre, não fica gravada).");
  await page.locator('input[name="username"]').fill(usuario);
  await page.locator('input[name="password"]').fill(senha);
  await Promise.all([page.waitForLoadState("domcontentloaded").catch(() => {}), page.locator('input[name="password"]').press("Enter")]);
  await page.waitForTimeout(3000);
  if (naTelaDeLogin(page)) {
    if (await temCaptcha(page)) throw new ErroPortal("O portal pediu verificação de robô (captcha). Resolva na janela do robô; ele não contorna isso.", "captcha");
    const txt = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ");
    if (/otp|c[oó]digo de verifica|autentica[cç][aã]o em dois/i.test(txt)) throw new ErroPortal("O portal pediu código de verificação em duas etapas. Digite na janela do robô.", "login");
    const frase = (txt.match(/[^.]{0,60}(inv[aá]lid|incorret|bloquead|expirad)[^.]{0,60}/i) || [])[0];
    throw new ErroPortal(`O portal recusou o login${frase ? `: ${frase.trim()}` : ""}. Confira usuário e senha em Ajustes → Empresas.`, "login");
  }
  return page;
}

export const urlSala = (codigo) => `${PCP_OP}/4/SessaoPublica/?ttCD_CHAVE=${codigo}`;

/** Confere se a aba da sala continua logada e sem captcha. */
export async function conferirSala(page) {
  if (page.isClosed()) return { ok: false, tipo: "fechada", msg: "A janela da sala foi fechada." };
  if (naTelaDeLogin(page)) return { ok: false, tipo: "sessao", msg: "A sessão no portal caiu (voltou para a tela de login). Pode ter sido o mesmo login aberto em outro lugar." };
  if (await temCaptcha(page)) return { ok: false, tipo: "captcha", msg: "O portal pediu verificação de robô (captcha). Resolva na janela do robô." };
  const txt = (await page.locator("body").innerText({ timeout: 5000 }).catch(() => "")).slice(0, 4000);
  if (/sess[aã]o (expirou|expirada|encerrada por inatividade)|conectado em outro|acesso simult/i.test(txt)) return { ok: false, tipo: "sessao", msg: "O portal encerrou a sessão (expirada ou login usado em outro lugar)." };
  return { ok: true };
}

// ---------------------------------------------------------------------
// Sala logada: leitura dos itens e envio do lance (03/12/2026, autorização do dono)
// Estrutura vista na sala de Bocaiúva 107/2026 (página /4/SessaoPublica/ + script /4/lib/pregao.js):
//   tabela #tabTableSorter, uma linha tr#item<CD> por item (número em td.td70 span, "0008");
//   situação em [data-status]; melhor lance em td[id^=lstLances]; item aberto mostra um
//   form.formInsertValue com o campo ttPRECO_UNITARIO (maskMoney) e input[name=precoItem];
//   ao enviar, a sala abre a confirmação ".shadeBlock .infoModalBlock" ("Tem certeza que deseja
//   submeter esse lance? Lance: R$ x" + OK/Cancelar) e depois mostra a resposta do portal.
// Abas: Todos(0) Seus(10) Abertos(1) Fechados(2) Suspensos(3) Desempate(4) Encerrados(5) Outros(6).
// ---------------------------------------------------------------------
const reais = (v) => Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function numeroBR(t) {
  const m = String(t || "").replace(/\s/g, "").match(/\d[\d.]*,\d+|\d+(?:\.\d+)?/);
  if (!m) return null;
  const s = m[0];
  const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s);
  return Number.isFinite(n) ? n : null;
}

/** Linhas visíveis da tabela de itens da sala: [{ numero, cd, status, titulo, melhor, temForm, precoItem, lancesTxt }]. */
export async function lerSalaLogada(page) {
  const linhas = await page.evaluate(() => {
    const out = [];
    for (const tr of document.querySelectorAll("#tabTableSorter tbody tr[id^='item']")) {
      const num = Number(((tr.querySelector("td.td70 span") || {}).textContent || "").trim());
      if (!num) continue;
      const st = tr.querySelector("[data-status]");
      const form = tr.querySelector("form.formInsertValue");
      const pi = tr.querySelector("input[name=precoItem]");
      // Posição (visto em 03/12/2026): a.stateIMGLink no melhor lance, ícone icoPerdendo.png e título
      // "A melhor proposta é de um concorrente Sua posição atual: …" quando outra empresa está na frente.
      const pos = tr.querySelector("td[id^='lstLances'] a.stateIMGLink");
      const posImg = pos ? ((pos.querySelector("img") || {}).getAttribute ? pos.querySelector("img").getAttribute("src") || "" : "") : "";
      const hf = tr.querySelector("input[name=horaFechamento]");
      const im = tr.querySelector("span.minBidValue"); // "Inter. min.: R$ 0,10" (no form do lance)
      out.push({
        numero: num, cd: tr.id.replace("item", ""), status: st ? st.getAttribute("data-status") || "" : "", titulo: st ? st.getAttribute("title") || "" : "",
        melhorTxt: ((tr.querySelector("td[id^='lstLances'] span") || tr.querySelector("td[id^='lstLances']") || {}).textContent || "").trim(), temForm: !!form, precoItem: pi ? pi.value : null,
        posTitulo: pos ? pos.getAttribute("title") || "" : "", posImg, horaFechamento: hf ? hf.value : null, interMinTxt: im ? im.textContent || "" : "",
        lancesTxt: ((tr.querySelector("td.td150") || {}).textContent || "").replace(/\s+/g, " ").trim(), html: tr.outerHTML.length > 6000 ? "" : tr.outerHTML,
      });
    }
    const pag = document.querySelectorAll("#tabTableSorter ul.paginacao a[title^='Ir para a página ']").length;
    const aba = (document.querySelector(".tabDataList .tabDataMarked a") || {}).textContent || "";
    return { linhas: out, paginas: pag, aba: aba.trim() };
  });
  for (const l of linhas.linhas) {
    // precoItem = melhor lance do item (não é o nosso lance): visto na sala de Bocaiúva em 03/12/2026
    l.melhor = l.precoItem != null && l.precoItem !== "" && Number.isFinite(Number(l.precoItem)) ? Number(l.precoItem) : numeroBR(l.melhorTxt);
    l.naoParticipa = /n[aã]o participa/i.test(l.lancesTxt);
    // "Sua posição atual: 1º" = estamos na frente; 2º, 3º… ou "Desclassificado" = não. Vistos em 03/12/2026:
    // "A melhor proposta é de um concorrente Sua posição atual: Desclassificado" (icoPerdendo.png) e
    // "Item empatado Sua posição atual: 2º" (icoEmpatado.png).
    const t = `${l.posTitulo} ${l.posImg}`;
    const pm = l.posTitulo.match(/posi[cç][aã]o atual:\s*(\d+)/i);
    l.posicao = pm ? Number(pm[1]) : null;
    l.ganhando = l.posicao != null ? l.posicao === 1 : /perdendo|concorrente|desclassific/i.test(t) ? false : /ganhando|vencendo/i.test(t) ? true : null;
    l.interMin = numeroBR(l.interMinTxt);
    l.nosso = numeroBR((l.posTitulo.match(/melhor proposta:\s*R?\$?\s*([\d.,]+)/i) || [])[1]); // "Sua melhor proposta: R$ 7,98"
  }
  return linhas;
}

/** Mostra a aba "Abertos" (só os itens em disputa). */
export async function abrirAbaAbertos(page) {
  const marcada = await page.locator(".tabDataList li.tabDataMarked a[data-param='1']").count();
  const temLinhas = await page.locator("#tabTableSorter tbody tr[id^='item']").count();
  if (marcada && temLinhas) return;
  // A página da lista fica guardada ao trocar de aba (visto em 03/12/2026: "Abertos" na página 2 = "Sem Registros").
  // Volta para a página 1 antes de abrir a aba.
  await page.evaluate(() => { for (const el of document.querySelectorAll("input.numeroPaginaCorrente")) el.value = "1"; }).catch(() => {});
  await page.locator(".tabDataList a[data-param='1']").click({ timeout: 5000 });
  await page.waitForTimeout(1500);
}

/** Vai para a página N da lista de itens (paginação de 10 em 10). */
export async function irParaPagina(page, n) {
  const link = page.locator(`#tabTableSorter ul.paginacao a[title='Ir para a página ${n}']`).first();
  if (!(await link.count())) return false;
  await link.click({ timeout: 5000 });
  await page.waitForTimeout(1200);
  return true;
}

async function acharLinha(page, numero) {
  const alvo = String(numero).padStart(4, "0");
  const linha = () => page.locator("#tabTableSorter tbody tr[id^='item']").filter({ has: page.locator("td.td70 span", { hasText: new RegExp(`^\\s*${alvo}\\s*$`) }) }).first();
  if (await linha().count()) return linha();
  await abrirAbaAbertos(page).catch(() => {});
  if (await linha().count()) return linha();
  for (let pg = 1; pg <= 15; pg++) {
    if (!(await irParaPagina(page, pg))) break;
    if (await linha().count()) return linha();
  }
  return null;
}

async function modalAberto(page) {
  const m = page.locator(".shadeBlock .infoModalBlock").last();
  return (await m.count()) ? m : null;
}

/**
 * Envia um lance no item. Travas aqui dentro (além das do cérebro): valor ≥ piso, valor < melhor lance
 * da própria sala menos a diferença mínima, valor digitado conferido antes de enviar, texto da confirmação
 * conferido (valor exato), captcha ou aviso "muito abaixo/acima" = cancela e não envia.
 * Devolve { enviado, motivo, resposta }.
 */
export async function darLance(page, numero, valor, { piso, difMinima = 0.01, intermediario = false } = {}) {
  const v = Math.round(Number(valor) * 100) / 100;
  if (!(v > 0) || !(Number(piso) > 0) || v < Number(piso) - 1e-9) return { enviado: false, motivo: `Trava: ${reais(v)} abaixo do valor mínimo (${reais(piso)}). Não enviado.` };
  if (await modalAberto(page)) return { enviado: false, motivo: "Há uma janela do portal aberta na sala; o robô não envia com ela aberta." };
  const tr = await acharLinha(page, numero);
  if (!tr) return { enviado: false, motivo: `Item ${numero} não aparece na sala logada (aba Abertos).` };
  const form = tr.locator("form.formInsertValue").first();
  if (!(await form.count())) return { enviado: false, motivo: `O campo de lance do item ${numero} não está aberto na sala.` };
  const pi = await tr.locator("input[name=precoItem]").first().inputValue().catch(() => "");
  const melhorSala = pi !== "" && Number.isFinite(Number(pi)) ? Number(pi) : numeroBR(await tr.locator("td[id^='lstLances'] span").first().innerText().catch(() => ""));
  const interSala = numeroBR(await tr.locator("span.minBidValue").first().innerText().catch(() => ""));
  if (interSala != null && interSala > difMinima) difMinima = interSala; // o intervalo mostrado na sala manda
  if (intermediario) {
    // Lance intermediário (segurar na margem de preferência ME/EPP): acima do melhor e abaixo do nosso.
    const tit = (await tr.locator("td[id^='lstLances'] a.stateIMGLink").first().getAttribute("title").catch(() => "")) || "";
    const nossoSala = numeroBR((tit.match(/melhor proposta:\s*R?\$?\s*([\d.,]+)/i) || [])[1]);
    if (nossoSala == null) return { enviado: false, motivo: "Trava: não li o nosso lance na sala; lance intermediário não enviado." };
    if (v > nossoSala - difMinima + 1e-9) return { enviado: false, motivo: `Trava: ${reais(v)} não fica abaixo do nosso lance (${reais(nossoSala)}) com a diferença mínima. Não enviado.` };
    if (melhorSala != null && v < melhorSala - 1e-9) return { enviado: false, motivo: `Trava: lance intermediário de ${reais(v)} ficaria abaixo do melhor (${reais(melhorSala)}): diferente do esperado. Não enviado.`, duvida: true };
  } else if (melhorSala != null && v > melhorSala - difMinima + 1e-9) return { enviado: false, motivo: `Trava: ${reais(v)} não cobre o melhor lance da sala (${reais(melhorSala)}) com a diferença mínima (${reais(difMinima)}). Não enviado.` };
  const campo = form.locator("input[name=ttPRECO_UNITARIO]").first();
  // Casas decimais do campo: classe preco0…preco4 (máscara do portal, jquery.mascaraPreco.js). Taxa/percentual: não.
  const classe = (await campo.getAttribute("class").catch(() => "")) || "";
  if (/\btaxa\d/.test(classe)) return { enviado: false, motivo: `O item ${numero} é disputado por taxa/percentual: o robô não lança nesse formato.` };
  const casas = Number((classe.match(/\bpreco(\d)\b/) || [])[1] ?? 2);
  if (casas < 2) return { enviado: false, motivo: `O campo de lance do item ${numero} aceita só ${casas} casa(s) decimal(is): o robô não lança nesse formato.` };
  await campo.click({ timeout: 3000 });
  await campo.press("Control+A");
  await campo.press("Backspace");
  await campo.pressSequentially(String(Math.round(v * 10 ** casas)), { delay: 25 });
  const digitado = await campo.evaluate((el) => {
    try { if (window.jQuery && window.jQuery(el).maskMoney) return Number(window.jQuery(el).maskMoney("unmasked")[0]); } catch (_) { /* segue */ }
    return null;
  }).catch(() => null);
  const conferido = digitado != null ? digitado : numeroBR(await campo.inputValue().catch(() => ""));
  if (conferido == null || Math.abs(conferido - v) > 0.001) {
    await campo.fill("").catch(() => {});
    return { enviado: false, motivo: `O valor no campo (${conferido == null ? "vazio" : reais(conferido)}) não bate com o lance (${reais(v)}). Não enviado.` };
  }
  await form.locator("input[type=submit]").first().click({ timeout: 3000 });
  let modal = null;
  for (let i = 0; i < 25 && !modal; i++) { await page.waitForTimeout(200); modal = await modalAberto(page); }
  if (!modal) return { enviado: false, motivo: "A sala não mostrou a confirmação do lance. Não sei se foi enviado: confira na sala.", duvida: true };
  const cancelar = async () => { await modal.locator("a.cancelLink").first().click({ timeout: 2000 }).catch(() => {}); };
  const txt = (await modal.innerText().catch(() => "")).replace(/\s+/g, " ");
  if (await modal.locator("#recaptchaContainer iframe, iframe[src*='recaptcha']").count()) { await cancelar(); throw new ErroPortal("O portal pediu captcha para confirmar o lance. O robô não contorna: lance cancelado.", "captcha"); }
  if (/muito (abaixo|acima)/i.test(txt)) { await cancelar(); return { enviado: false, motivo: `O portal avisou: "${txt.slice(0, 160)}". O robô não confirma esse aviso: lance cancelado.` }; }
  const naConfirmacao = numeroBR((txt.match(/Lance:\s*R?\$?\s*([\d.,]+)/i) || [])[1]);
  if (!/tem certeza/i.test(txt) || naConfirmacao == null || Math.abs(naConfirmacao - v) > 0.001) { await cancelar(); return { enviado: false, motivo: `Confirmação diferente do esperado ("${txt.slice(0, 160)}"). Lance cancelado.` }; }
  await modal.locator("a.confirmLink").first().click({ timeout: 2000 });
  // Resposta do portal (janela com OK)
  let resp = "";
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(250);
    const m = await modalAberto(page);
    if (!m) continue;
    const t = (await m.innerText().catch(() => "")).replace(/\s+/g, " ").replace(/\bOK\b\s*$/, "").trim();
    if (t && !/tem certeza/i.test(t)) { resp = t; await m.locator("a.confirmLink").first().click({ timeout: 2000 }).catch(() => {}); break; }
  }
  return { enviado: true, motivo: `Lance de ${reais(v)} enviado no item ${numero}.`, resposta: resp.replace(/^Aten[cç][aã]o\s*/i, "").slice(0, 300) };
}
