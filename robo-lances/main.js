// =====================================================================
// LicitaPro · robô de lances (conector local do Portal de Compras Públicas)
//
// Roda no computador da empresa, sem o Claude Code aberto.
//   node main.js              → fica ligado: acompanha as disputas ligadas no app
//   node main.js login        → só testa o login no portal e sai
//   node main.js teste 518940 → lê uma vez os dados públicos de um processo e mostra
//                                o que o robô faria (não precisa de login nem do app)
//
// Lê a disputa, roda o cérebro (cerebro.js) e mostra no app o que faria, com horário e motivo.
// v8 (03/12/2026, autorização do dono): LANCE REAL só no processo que o dono pôs em modo "lance"
// e só nos itens que ele liberou (com valor mínimo). O resto continua só observando.
// =====================================================================
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { decidir, CONFIG_PADRAO } from "./cerebro.js";
import * as portal from "./portal.js";
import * as licitar from "./licitar.js";
import { preencherProposta } from "./proposta.js";

export const VERSAO = 18;
// v18 (23/12/2026, decisão do dono): robô EM PAUSA para ser refeito como projeto separado. Não lê portal, não abre
// navegador e não manda sinal a cada 5 s (era isso que estourava a cota do Supabase). Só pergunta à nuvem, de 6 em
// 6 horas, se saiu versão nova, para a próxima versão chegar sozinha, sem reinstalar.
const EM_PAUSA = true;
// v16 (09/12/2026): Licitar — verificação de segurança na janela = não recarrega; espera uma pessoa resolver à mão.
// v15 (09/12/2026, decisão do dono): Licitar Digital SÓ OBSERVANDO — lê a sala logada (login à mão na janela do robô),
// mostra no app o que faria; envio de lance no Licitar ainda não existe (licitar.js).
// v11 (03/12/2026, Arremate Auraxis): cada computador tem a sua chave (baixada no app Arremate pela pessoa logada).
// A nuvem manda os processos só para o computador "titular" de cada pessoa; os outros ficam na reserva (sem processos)
// e assumem sozinhos se o titular desligar. O login do portal é o da pessoa dona do robô.
// v6 (30/11/2026, pedido do dono): várias empresas no mesmo computador. Cada empresa é uma conta do LicitaPro
// com a sua chave (CHAVE, CHAVE_2, CHAVE_3… no config.env). Com mais de uma chave, este programa vira o
// "chefe": abre uma cópia do robô para cada empresa (cada uma com o seu navegador/perfil, o seu login no
// portal e o seu robo-N.pid) e, se uma cair ou atualizar, desliga todas para o INICIAR.bat religar juntas.
// v4 (14/11): o sinal ao LicitaPro sai sozinho a cada 5 s (antes saía entre rodadas de leitura; rodadas longas
// atrasavam o sinal > 30 s e a trava "sem contato" disparava à toa) e as leituras rodam em segundo plano:
// processos fora de sessão ocupam no máximo LEITURAS_JUNTAS vagas e sessão em andamento nunca espera na fila.
// v3 (14/11): lê no máximo LEITURAS_JUNTAS processos ao mesmo tempo, espalha as leituras de 5 em 5 min
// (antes, ao ligar com 69 disputas, saíam ~140 pedidos no mesmo segundo e o portal respondia 405)
// e, se o portal limitar o acesso, segura as leituras fora de sessão por 2 minutos.
const LEITURAS_JUNTAS = 3;
let pausaGeralAte = 0;
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const FLAG = path.join(AQUI, "PARAR.flag");
const cfg = Object.fromEntries(
  fs.readFileSync(path.join(AQUI, "config.env"), "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const modo = process.argv[2] || "ligado";
// ---------- Várias empresas ----------
// Chaves: CHAVE (empresa 1), CHAVE_2, CHAVE_3… (até 9). NOME_2… só para o registro.
const CHAVES = [cfg.CHAVE, ...Array.from({ length: 8 }, (_, i) => cfg[`CHAVE_${i + 2}`])].map((c, i) => ({ n: i + 1, chave: c })).filter((x) => x.chave);
// Empresa desta cópia: ROBO_EMPRESA (cópia aberta pelo chefe) ou "node main.js login 2"
const EMPRESA = Number(process.env.ROBO_EMPRESA || (modo === "login" ? process.argv[3] : 0) || 0);
if (EMPRESA > 1) {
  if (!cfg[`CHAVE_${EMPRESA}`]) { console.log(`Não há CHAVE_${EMPRESA} no config.env.`); process.exit(2); }
  cfg.CHAVE = cfg[`CHAVE_${EMPRESA}`];
}
const SUF = EMPRESA > 1 ? `-${EMPRESA}` : ""; // pasta de perfil do navegador de cada empresa
const PIDARQ = path.join(AQUI, process.env.ROBO_EMPRESA ? `robo-${EMPRESA}.pid` : "robo.pid");
const ROTULO = process.env.ROBO_EMPRESA ? `[${cfg[`NOME_${EMPRESA}`] || (EMPRESA === 1 ? cfg.NOME || "empresa 1" : `empresa ${EMPRESA}`)}] ` : "";
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const rs = (v) => (v == null ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));

// ---------- Log (tela + arquivo do dia) ----------
fs.mkdirSync(path.join(AQUI, "logs"), { recursive: true });
function log(...a) {
  const linha = `${new Date().toLocaleString("pt-BR")} · ${ROTULO}${a.join(" ")}`;
  console.log(linha);
  try { fs.appendFileSync(path.join(AQUI, "logs", `${new Date().toISOString().slice(0, 10)}.txt`), linha + os.EOL); } catch { /* disco cheio? segue */ }
}

// ---------- Conversa com o LicitaPro ----------
async function api(acao, corpo = {}) {
  let r;
  try {
    r = await fetch(cfg.URL, { method: "POST", headers: { "Content-Type": "application/json", "x-robo-key": cfg.CHAVE }, body: JSON.stringify({ acao, ...corpo }), signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new Error(`Sem contato com o LicitaPro (${e.name === "TimeoutError" ? "demorou demais" : "internet"}).`);
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || `LicitaPro respondeu ${r.status}`);
  return j;
}

// Eventos vão em lotes; se a internet cair, ficam guardados e vão depois.
const fila = [];
function evento(e) {
  fila.push({ ...e, criado_em: new Date().toISOString() });
  if (fila.length > 3000) fila.splice(0, fila.length - 3000);
}
async function enviarEventos() {
  if (!fila.length) return;
  const lote = fila.slice(0, 150);
  try { await api("eventos", { lista: lote }); fila.splice(0, lote.length); }
  catch (e) { if (!/internet|demorou/.test(e.message)) { log("Eventos recusados:", e.message); fila.splice(0, lote.length); } }
}
// Erro repetido aparece uma vez por minuto (por tipo), para não encher o app.
const ultimoErro = new Map();
function erro(chave, msg, extra = {}) {
  const ant = ultimoErro.get(chave);
  if (ant && ant.msg === msg && Date.now() - ant.em < 60000) return;
  ultimoErro.set(chave, { msg, em: Date.now() });
  log("ERRO:", msg);
  evento({ tipo: "erro", motivo: msg, ...extra });
}

// ---------- Estado ----------
let eraTitular = null;
let sincEnviando = false;

const LIGOU_EM = new Date().toISOString(); // Arremate: o último computador ligado da pessoa é o que entra na sala   // Arremate: este computador é o titular da pessoa?
let ultimoPulso = null;      // resposta do último pulso
let pulsoOkEm = 0;
const salas = new Map();     // processo_id → estado da leitura
let ctxNav = null;           // navegador (Playwright)
let statusTxt = "iniciando";

function sala(pid) {
  // lidoEm inicial sorteado: as primeiras leituras dos processos fora de sessão se espalham pelos 5 minutos
  if (!salas.has(pid)) salas.set(pid, { lidoEm: Date.now() - Math.random() * 300000, okEm: 0, itens: new Map(), arrem: new Map(), chatVisto: new Set(), decisoes: new Map(), situacoesNovas: new Set(), aba: null, conferidaEm: 0, capturas: 0, capturaEm: 0, problema: null, citadas: new Set(), sala: null, enviando: false, enviadoEm: new Map(), lancesLocal: new Map(), travados: new Map() });
  return salas.get(pid);
}
// Fase do item: no Licitar vem pronta da leitura da sala (licitar.faseLicitar); no PCP, da situação pública.
const faseItem = (i) => (i && i.fase !== undefined ? i.fase : portal.faseDe(i?.situacao));

// A disputa está "quente" (ler a cada 3 s) perto da hora da sessão ou com item em disputa.
function quente(d, s) {
  const ini = d.data_sessao ? Date.parse(d.data_sessao) : null;
  if (d.iniciada) return true; // "Iniciar a disputa" no Arremate: sala aberta e leitura de 3 em 3 s já
  const perto = ini && Date.now() > ini - 20 * 60e3 && Date.now() < ini + 12 * 3600e3;
  const emDisputa = [...s.itens.values()].some((i) => ["aberto", "reta_final", "aleatorio", "fechado", "desempate"].includes(faseItem(i)));
  return !!(perto || emDisputa);
}

// ---------- Mudança no portal → a nuvem atualiza o processo no LicitaPro ----------
// (movimentações, etapa, arrematante, avisos: tudo pelo acompanhamento que já existe)
const verificarEm = new Map();
const aVerificar = new Set();
function pedirVerificacao(pid) {
  if (Date.now() - (verificarEm.get(pid) || 0) < 60000) return; // no máximo 1 vez por minuto por processo
  verificarEm.set(pid, Date.now());
  aVerificar.add(pid);
}
async function enviarVerificacoes() {
  if (!aVerificar.size) return;
  const lista = [...aVerificar];
  try { await api("verificar", { processos: lista }); lista.forEach((p) => aVerificar.delete(p)); }
  catch (e) { erro("verificar", `Não consegui pedir a atualização dos processos: ${e.message}`); }
}

// ---------- Leitura de uma disputa + decisões ----------
// Está na hora de ler? Fora da sessão: a cada 5 min (a nuvem também acompanha a cada 2 min). Na sessão: a cada 3 s.
function devido(d, s) {
  if (!d.pcp_codigo && !d.licitar_link) return true; // lerDisputa avisa (uma vez por minuto) que falta o código
  const intervalo = s.bloqueioAte && Date.now() < s.bloqueioAte ? 30000 : quente(d, s) ? 3000 : 300000;
  if (Date.now() - s.lidoEm < intervalo) return false;
  if (!quente(d, s) && Date.now() < pausaGeralAte) return false; // portal pediu calma: só a sessão em andamento continua
  return true;
}

async function lerDisputa(d) {
  if (d.portal === "licitar") return lerDisputaLicitar(d);
  const s = sala(d.processo_id);
  if (!d.pcp_codigo) { erro(`cod-${d.processo_id}`, `Processo ${d.numero || ""} sem código do Portal de Compras Públicas: o robô não sabe qual sala ler.`, { processo_id: d.processo_id }); return; }
  if (!devido(d, s)) return;
  s.lidoEm = Date.now();
  const ident = portal.identificacao(d.empresa);
  try {
    const [itens, chat] = await Promise.all([portal.lerItensPublicos(d.pcp_codigo), portal.lerChat(d.pcp_codigo)]);
    const agoraOk = Date.now();
    if (s.okEm && quente(d, s)) { const m = (s.met ||= { n: 0, maior: 0, sala: 0, desde: agoraOk }); m.n++; m.maior = Math.max(m.maior, agoraOk - s.okEm); }
    s.okEm = agoraOk;
    if (s.problema) { evento({ tipo: "aviso", processo_id: d.processo_id, motivo: "Leitura do portal voltou ao normal." }); s.problema = null; }
    let mudou = false;
    for (const [n, it] of itens) {
      const a = s.itens.get(n);
      if (a && (a.situacao !== it.situacao || a.melhor !== it.melhor)) mudou = true;
      s.itens.set(n, it);
    }
    if (s.chatIniciado && chat.some((f) => !s.chatVisto.has(`${f.dataHoraFrase}|${f.frase}`))) mudou = true;
    if (mudou) pedirVerificacao(d.processo_id);
    // Chat: do mais antigo para o mais novo
    for (const f of [...chat].reverse()) {
      const chave = `${f.dataHoraFrase}|${f.frase}`;
      if (s.chatVisto.has(chave)) continue;
      s.chatVisto.add(chave);
      const a = portal.lerArrematante(f.frase);
      const quando = portal.horaChat(f.dataHoraFrase);
      if (a) {
        const nosso = portal.ehNosso(a.nome, ident);
        s.arrem.set(a.numero, { ...a, nosso, quando, outroEm: nosso ? s.arrem.get(a.numero)?.outroEm ?? null : quando });
      } else if (s.chatIniciado && f.apelido !== "Sistema" && portal.ehNosso(f.frase, ident) && !s.citadas.has(chave)) {
        // Empresa citada no chat (pregoeiro): aviso com som no app
        s.citadas.add(chave);
        evento({ tipo: "chat", processo_id: d.processo_id, motivo: `${f.apelido || "Pregoeiro"} citou a empresa no chat: ${String(f.frase).slice(0, 400)}` });
      }
    }
    s.chatIniciado = true; // mensagens antigas (de antes do robô ligar) não tocam alerta
    await lerSala(d, s);
  } catch (e) {
    if (e.tipo === "bloqueio") { s.bloqueioAte = Date.now() + 5 * 60e3; pausaGeralAte = Date.now() + 2 * 60e3; }
    s.problema = e.message;
    erro(`ler-${d.processo_id}`, `${d.orgao || ""} ${d.numero || ""}: ${e.message}`.trim(), { processo_id: d.processo_id });
  }
  decidirItens(d, s);
  registrarLeitura(d, s);
}

// ---------- Licitar Digital (09/12/2026, decisão do dono; SÓ OBSERVAR) ----------
// O Licitar não tem dados públicos de lances: tudo vem da sala logada, aberta depois de "Iniciar a disputa".
// Lê a página da sala; com lote nosso recebendo lances, gira só entre as páginas onde eles estão.
async function lerDisputaLicitar(d) {
  const s = sala(d.processo_id);
  if (!devido(d, s)) return;
  if (!usarLogin() || !s.aba || s.aba.isClosed() || s.enviando) {
    if (!s.avisouSemSala && !d.iniciada) { s.avisouSemSala = true; evento({ tipo: "aviso", processo_id: d.processo_id, motivo: "Licitar: o robô só lê a disputa com a sala aberta. Clique em “▶ Iniciar só observando” para ele entrar (com o login feito à mão na janela do robô)." }); }
    decidirItens(d, s);
    return;
  }
  s.lidoEm = Date.now();
  try {
    const r = await licitar.lerSala(s.aba);
    const agoraOk = Date.now();
    if (s.okEm && quente(d, s)) { const m = (s.met ||= { n: 0, maior: 0, sala: 0, desde: agoraOk }); m.n++; m.sala++; m.maior = Math.max(m.maior, agoraOk - s.okEm); }
    s.okEm = agoraOk;
    if (s.problema) { evento({ tipo: "aviso", processo_id: d.processo_id, motivo: "Leitura da sala do Licitar voltou ao normal." }); s.problema = null; }
    if (r.fornecedor && s.fornecedor !== r.fornecedor) { s.fornecedor = r.fornecedor; evento({ tipo: "status", processo_id: d.processo_id, motivo: `Licitar: nesta sala a empresa é o “fornecedor ${r.fornecedor}”${r.modo ? ` · modo ${r.modo}` : ""}.` }); }
    if (!s.sala) s.sala = { linhas: new Map(), paginaDe: new Map() };
    let mudou = false;
    const pag = r.pagina || s.sala.pagina || 1;
    for (const l of r.linhas) {
      const a = s.itens.get(l.numero);
      if (a && (a.fase !== l.fase || a.melhor !== l.melhor || a.situacao !== l.etapa)) mudou = true;
      s.itens.set(l.numero, { situacao: `${l.etapa || "sem etapa"}${l.aberto ? " (recebendo lance)" : ""}`, melhor: l.melhor, fase: l.fase });
      s.sala.linhas.set(l.numero, { ...licitar.leituraDaLinha(l), em: agoraOk });
      s.sala.paginaDe.set(l.numero, pag);
      // Calibração: guarda a 1ª vez que cada lote nosso aparece recebendo lance (etapa, tempo, cor do melhor valor)
      if (l.aberto && d.itens.some((it) => Number(it.numero) === l.numero) && !(s.vistosAbertos ||= new Set()).has(l.numero)) {
        s.vistosAbertos.add(l.numero);
        evento({ tipo: "aviso", processo_id: d.processo_id, numero: l.numero, motivo: `Licitar: lote ${l.numero} recebendo lances (etapa “${l.etapa || "—"}”, tempo ${l.tempo || "—"}, melhor ${rs(l.melhor)}, nosso ${rs(l.nosso)}).`, dados: { calibrar: l } });
      }
    }
    if (mudou) pedirVerificacao(d.processo_id);
    s.sala.em = agoraOk;
    // Próxima página: com lote nosso aberto, só as páginas onde eles estão; senão, todas, uma por leitura.
    const nossos = new Set(d.itens.map((it) => Number(it.numero)));
    const abertas = [...new Set([...s.itens.entries()].filter(([n, i]) => nossos.has(n) && ["aberto", "reta_final", "aleatorio", "fechado"].includes(i.fase)).map(([n]) => s.sala.paginaDe.get(n)).filter(Boolean))].sort((a, b) => a - b);
    const ciclo = abertas.length ? abertas : Array.from({ length: Math.max(1, r.paginas || 1) }, (_, i) => i + 1);
    const prox = ciclo.find((x) => x > pag) || ciclo[0];
    if (prox !== pag) { if (await licitar.irParaPagina(s.aba, prox)) s.sala.pagina = prox; }
    else s.sala.pagina = pag;
  } catch (e) {
    s.problema = e.message;
    erro(`ler-${d.processo_id}`, `${d.orgao || ""} ${d.numero || ""}: não consegui ler a sala do Licitar (${String(e.message).split("\n")[0]}).`, { processo_id: d.processo_id });
  }
  decidirItens(d, s);
  registrarLeitura(d, s);
}

// Métricas (03/12/2026, pedido do dono): durante a sessão, a cada minuto grava quantas leituras foram feitas e o maior
// intervalo entre elas — o painel Métricas do Arremate avisa se o robô ficou "cego" (leitura lenta ou parada).
function registrarLeitura(d, s) {
  const m = s.met;
  if (!m || Date.now() - m.desde < 60000) return;
  const emLances = [...s.itens.values()].some((i) => ["aberto", "reta_final", "aleatorio"].includes(faseItem(i)));
  evento({ tipo: "leitura", processo_id: d.processo_id, motivo: `${m.n} leitura(s) em ${Math.round((Date.now() - m.desde) / 1000)} s; maior intervalo ${Math.round(m.maior / 1000)} s; sala lida ${m.sala}x.`,
    dados: { leituras: m.n, segundos: Math.round((Date.now() - m.desde) / 1000), maior_intervalo_s: Math.round(m.maior / 100) / 10, sala_lidas: m.sala, em_lances: emLances, na_sala: !!(s.aba && !s.aba.isClosed()) } });
  s.met = { n: 0, maior: 0, sala: 0, desde: Date.now() };
}

// Sala logada (só com USAR_LOGIN=sim e a aba aberta): quem está na frente e o nosso lance em cada item.
// Com item aberto, mostra a aba "Abertos" e vai girando as páginas (10 itens por página).
async function lerSala(d, s) {
  if (!usarLogin() || !s.aba || s.aba.isClosed() || s.enviando) return;
  try {
    const emLances = [...s.itens.values()].some((i) => ["aberto", "reta_final", "aleatorio"].includes(faseItem(i)));
    if (emLances) await portal.abrirAbaAbertos(s.aba);
    const r = await portal.lerSalaLogada(s.aba);
    if (!s.sala) s.sala = { linhas: new Map() };
    for (const l of r.linhas) s.sala.linhas.set(l.numero, { ...l, em: Date.now() });
    if (s.met) s.met.sala++;
    s.sala.em = Date.now();
    if (!(r.paginas > 1)) s.sala.pagina = 1;
    if (emLances && r.paginas > 1) { s.sala.pagina = ((s.sala.pagina || 1) % r.paginas) + 1; await portal.irParaPagina(s.aba, s.sala.pagina); }
  } catch (e) {
    erro(`sala-ler-${d.processo_id}`, `${d.orgao || ""} ${d.numero || ""}: não consegui ler a sala logada (${String(e.message).split("\n")[0]}).`, { processo_id: d.processo_id });
  }
}

// Linha do item na sala logada lida há no máximo 10 s (senão, não serve para decidir lance).
function linhaSala(s, numero) {
  const l = s.sala?.linhas.get(Number(numero));
  return l && Date.now() - l.em < 10000 ? l : null;
}

function decidirItens(d, s) {
  const pulsoVelho = Date.now() - pulsoOkEm > 30000;
  const dadosVelhos = s.okEm && Date.now() - s.okEm > (quente(d, s) ? 15000 : 180000);
  const conf = { ...CONFIG_PADRAO, ...(d.config || {}), parado: !!(ultimoPulso?.parado_geral || d.parado) };
  const agora = Date.now() / 1000;
  for (const it of d.itens) {
    const p = s.itens.get(Number(it.numero));
    let dec;
    if (!s.okEm) dec = { acao: "esperar", motivo: "Ainda não consegui ler o portal." };
    else if (pulsoVelho) dec = { acao: "parar", motivo: "Sem contato com o LicitaPro há mais de 30 s: por segurança, nada de lance." };
    else if (dadosVelhos) dec = { acao: "parar", motivo: `Sem dados novos do portal há ${Math.round((Date.now() - s.okEm) / 1000)} s: por segurança, nada de lance.` };
    else if (!p) dec = { acao: "esperar", motivo: "Item não aparece na lista do portal." };
    else if (it.parado) dec = { acao: "parar", motivo: "Item parado pelo botão Parar do item." };
    else {
      const fase = faseItem(p);
      if (!fase) {
        if (p.situacao && !s.situacoesNovas.has(p.situacao)) {
          s.situacoesNovas.add(p.situacao);
          evento({ tipo: "aviso", processo_id: d.processo_id, numero: it.numero, motivo: `Situação nova no portal: “${p.situacao}”. O robô espera até aprendermos o que ela significa.` });
        }
        dec = { acao: "esperar", motivo: `Situação no portal: “${p.situacao || "sem situação"}” (o robô ainda não conhece).` };
      } else {
        const a = s.arrem.get(Number(it.numero));
        // Só sabemos se somos o melhor quando o chat confirma o mesmo valor do melhor lance.
        let somosMelhor = null;
        if (a && p.melhor != null && Math.abs(a.valor - p.melhor) < 0.005) somosMelhor = a.nosso;
        // Sala logada: o ícone de posição no melhor lance diz se estamos na frente (icoPerdendo = concorrente na frente).
        const ls = linhaSala(s, it.numero);
        if (ls && ls.ganhando != null) somosMelhor = ls.ganhando;
        // Leitura da sala contraditória (posição × "Sua melhor proposta" × melhor lance) = dúvida: não decide por ela.
        // Visto em Bocaiúva 107/2026 (03/12/2026, item 41): "posição 1º" com nosso R$ 15,00 e melhor lance R$ 14,00.
        if (ls && ls.nosso != null && ls.melhor != null && ls.ganhando != null) {
          const contraditoria = ls.ganhando ? ls.nosso > ls.melhor + 0.005 : ls.nosso < ls.melhor - 0.005;
          if (contraditoria) somosMelhor = null;
        }
        const estado = {
          numero: it.numero, piso: it.piso, estrategia: it.estrategia, ativo: it.ativo, fase, exclusivoMe: !!it.exclusivo_me,
          // Sala logada: nosso melhor lance (margem de preferência) e, no desempate, se o campo de lance abriu para nós.
          nosso: ls?.nosso ?? null, convocado: fase === "desempate" && !!ls?.temForm && ls.status !== "fechado",
          melhor: ls && ls.melhor != null ? ls.melhor : p.melhor, somosMelhor: !!somosMelhor, elegivelFechado: false, lanceFechadoDado: false,
          lancesDados: Math.max(it.lances_dados || 0, s.lancesLocal.get(Number(it.numero)) || 0), ultimoNossoEm: s.enviadoEm.has(Number(it.numero)) ? s.enviadoEm.get(Number(it.numero)) / 1000 : null, ultimoOutroEm: a?.outroEm ?? null, restante: null,
        };
        // O intervalo mínimo mostrado na sala ("Inter. min.: R$ 0,10") manda, se for maior que o configurado.
        let confIt = conf;
        const dmConf = conf.difMinima?.tipo === "valor" ? Number(conf.difMinima.valor) || 0 : 0;
        if (ls && ls.interMin > dmConf) confIt = { ...conf, difMinima: { tipo: "valor", valor: ls.interMin } };
        dec = decidir(estado, confIt, agora);
        if (somosMelhor === null && p.melhor != null && dec.acao === "lance" && fase !== "fechado") {
          dec = { acao: "esperar", motivo: "Não consegui confirmar quem está com o melhor lance: no modo aberto o chat público não mostra o arrematante (visto em 13/11), só a sala logada. Não cobre às cegas." };
        }
      }
    }
    // Lance real só no processo em modo "lance" (o dono liga) e no item liberado por ele; o resto só observa.
    if (dec.acao === "lance" && s.travados.has(Number(it.numero))) dec = { acao: "parar", motivo: `Item travado: ${s.travados.get(Number(it.numero))}` };
    // Licitar (09/12/2026): só observar nesta versão — o envio do lance no Licitar ainda não existe.
    const real = dec.acao === "lance" && d.modo === "lance" && it.lance_liberado === true && d.portal !== "licitar";
    if (real) enviarLance(d, s, it, dec, conf);
    const obs = dec.acao === "lance" && !real;
    // Sala logada (quando lida há pouco): posição, nosso melhor lance e hora de fechamento, para o painel Ao vivo.
    const lx = linhaSala(s, it.numero);
    const registro = { tipo: "decisao", processo_id: d.processo_id, numero: it.numero, acao: obs ? "daria_lance" : real ? "vai_lancar" : dec.acao, valor: dec.valor ?? null, motivo: obs ? `[Só observando] Daria lance de ${rs(dec.valor)}: ${dec.motivo}` : real ? `[LANCE REAL] Lance de ${rs(dec.valor)}: ${dec.motivo}` : dec.motivo,
      dados: { melhor: lx && lx.melhor != null ? lx.melhor : p?.melhor ?? null, situacao: p?.situacao ?? null, piso: it.piso, posicao: lx?.posicao ?? null, ganhando: lx?.ganhando ?? null, nosso: lx?.nosso ?? null, fecha: lx?.horaFechamento || null } };
    const chave = `${registro.acao}|${registro.valor}|${registro.motivo.replace(/\d+ s\b/g, "")}|${registro.dados.melhor}|${registro.dados.posicao}|${registro.dados.nosso}`;
    if (s.decisoes.get(it.numero) !== chave) {
      s.decisoes.set(it.numero, chave);
      evento(registro);
      if (obs || real || dec.acao === "parar") log(`Item ${it.numero}: ${registro.motivo}`);
    }
  }
}

// ---------- Lance real ----------
// Um lance por vez em cada sala. Antes de clicar: pulso e leitura do portal frescos, sala logada lida há ≤ 10 s,
// intervalo mínimo entre os nossos lances, limite de lances do item. Dúvida ou erro = trava o item e avisa.
async function enviarLance(d, s, it, dec, conf) {
  const n = Number(it.numero);
  if (d.portal === "licitar" || s.enviando || !s.aba || s.aba.isClosed() || !usarLogin()) return;
  if (Date.now() - pulsoOkEm > 15000 || !s.okEm || Date.now() - s.okEm > 10000 || !linhaSala(s, n)) return;
  const ult = s.enviadoEm.get(n);
  if (ult && Date.now() - ult < (Number(conf.intervaloProprio) || 20) * 1000) return;
  const dados = Math.max(it.lances_dados || 0, s.lancesLocal.get(n) || 0);
  if (dados >= (Number(conf.maxLances) || 60)) return;
  if (ultimoPulso?.parado_geral || d.parado || it.parado) return;
  s.enviando = true;
  const difMin = conf.difMinima?.tipo === "pct" ? (dec.valor * Number(conf.difMinima.valor || 0)) / 100 : Number(conf.difMinima?.valor || 0.01);
  try {
    log(`Item ${n}: ENVIANDO lance de ${rs(dec.valor)} (${d.orgao || ""} ${d.numero || ""}).`);
    const r = await portal.darLance(s.aba, n, dec.valor, { piso: it.piso, difMinima: difMin, intermediario: !!dec.intermediario });
    if (r.enviado) {
      s.enviadoEm.set(n, Date.now());
      s.lancesLocal.set(n, dados + 1);
      api("lance_dado", { processo_id: d.processo_id, numero: n }).catch(() => {});
      evento({ tipo: "lance", processo_id: d.processo_id, numero: n, acao: "lance", valor: dec.valor, motivo: `${r.motivo}${r.resposta ? ` Portal: ${r.resposta}` : ""}`, dados: { piso: it.piso, resposta: r.resposta || null } });
      log(`Item ${n}: ${r.motivo} ${r.resposta || ""}`);
      if (/n[aã]o (foi )?(aceit|permitid|registrad)|inv[aá]lid|erro|recusad|menor que|maior que|intervalo/i.test(r.resposta || "")) {
        s.travados.set(n, `o portal respondeu "${r.resposta.slice(0, 120)}"`);
        erro(`lance-${d.processo_id}-${n}`, `Item ${n}: o portal recusou ou reclamou do lance (${r.resposta.slice(0, 200)}). Item travado: confira na sala.`, { processo_id: d.processo_id, numero: n });
      }
    } else {
      s.enviadoEm.set(n, Date.now()); // espera o intervalo antes de tentar de novo
      evento({ tipo: "lance", processo_id: d.processo_id, numero: n, acao: "nao_enviado", valor: dec.valor, motivo: r.motivo });
      log(`Item ${n}: ${r.motivo}`);
      if (r.duvida || /muito (abaixo|acima)|diferente do esperado|não bate/i.test(r.motivo)) {
        s.travados.set(n, r.motivo);
        erro(`lance-${d.processo_id}-${n}`, `Item ${n}: ${r.motivo} Item travado: confira na sala.`, { processo_id: d.processo_id, numero: n });
      }
    }
  } catch (e) {
    s.travados.set(n, String(e.message).split("\n")[0]);
    erro(`lance-${d.processo_id}-${n}`, `Item ${n}: erro ao enviar o lance (${String(e.message).split("\n")[0]}). Item travado: confira na sala.`, { processo_id: d.processo_id, numero: n });
    if (e.tipo === "captcha") loginBloqueadoAte = Date.now() + 20000;
  } finally {
    s.enviando = false;
    pedirVerificacao(d.processo_id);
  }
}

// ---------- Navegador ----------
async function credenciais(empresaId) {
  // A senha vem do cofre a cada login, vai direto para o campo do portal e não é guardada.
  return api("login", { empresa_id: empresaId });
}
let loginBloqueadoAte = 0;
let navUsadoEm = 0;
let pedidoEmAndamento = false;
let canalAberto = null;
const navegadorNuvem = () => { const n = ultimoPulso && ultimoPulso.navegador; return n === "chrome" || n === "msedge" ? n : null; };
let loginTentativas = [];
async function navegador() {
  if (ctxNav) return ctxNav;
  const { chromium } = await import("playwright-core");
  // v5 (25/11/2026, pedido do dono): usa o Google Chrome. Se o Chrome não estiver instalado, avisa e usa o Edge.
  // Cada navegador tem a sua pasta de perfil (o Chrome não abre o perfil do Edge).
  const abrir = (canal) => chromium.launchPersistentContext(path.join(AQUI, (canal === "msedge" ? "perfil" : `perfil-${canal}`) + SUF), { headless: false, channel: canal, viewport: null, args: ["--start-maximized"] });
  // v17 (09/12/2026, pedido do dono): o navegador escolhido no LicitaPro (robo_estacoes.navegador) manda sobre o config.env,
  // para trocar sem mexer no computador.
  const canal = navegadorNuvem() || cfg.NAVEGADOR || "chrome";
  canalAberto = canal;
  try { ctxNav = await abrir(canal); }
  catch (e) {
    if (cfg.NAVEGADOR || navegadorNuvem() || canal === "msedge") throw e;
    canalAberto = "msedge";
    evento({ tipo: "aviso", motivo: `Não consegui abrir o Google Chrome neste computador (${String(e.message).slice(0, 120)}). Usei o Edge por enquanto: instale o Chrome para o robô passar a usá-lo.` });
    ctxNav = await abrir("msedge");
  }
  ctxNav.on("close", () => { ctxNav = null; for (const s of salas.values()) s.aba = null; });
  return ctxNav;
}

// O regulamento do portal (itens 5.3.1 e 6.7) proíbe robôs sem permissão expressa.
// Por isso a parte que entra com o login fica desligada até o dono decidir (USAR_LOGIN=sim no config.env).
const usarLogin = () => String(cfg.USAR_LOGIN || "").toLowerCase() === "sim";
let avisouLogin = false;

// Abre uma JANELA nova (não aba) para a sala de cada processo. Se não der, abre aba.
async function novaJanela(ctx) {
  const usadas = new Set([...salas.values()].map((s) => s.aba).filter(Boolean));
  const livre = ctx.pages().find((p) => !usadas.has(p) && !p.isClosed());
  if (!usadas.size && livre) return livre; // a 1ª sala usa a janela que o navegador já abriu
  try {
    const base = livre || ctx.pages()[0] || (await ctx.newPage());
    const cdp = await ctx.newCDPSession(base);
    const nova = ctx.waitForEvent("page", { timeout: 15000 });
    await cdp.send("Target.createTarget", { url: "about:blank", newWindow: true });
    const p = await nova;
    await cdp.detach().catch(() => {});
    return p;
  } catch { return ctx.newPage(); }
}

async function cuidarDoNavegador(disputas) {
  if (!usarLogin()) {
    if (!avisouLogin && disputas.length) { avisouLogin = true; evento({ tipo: "aviso", motivo: "Login no portal desligado (USAR_LOGIN=nao no config.env): o robô acompanha só pelos dados públicos do portal, sem abrir a sala." }); }
    return;
  }
  // Sala aberta com o login só onde a empresa tem proposta (etapa proposta/disputa) e na hora da sessão.
  // v11 (Arremate): só nos processos em que alguém clicou "Participar" (d.login). Sem disputa com login, o robô sai
  // do portal (fecha o navegador) depois de 10 min sem uso: não fica logado à toa (pedido do dono, 03/12/2026).
  const precisam = disputas.filter((d) => d.login !== false && (d.pcp_codigo || d.licitar_link) && (d.iniciada || (["proposta", "disputa"].includes(d.etapa) && quente(d, sala(d.processo_id)))));
  if (precisam.length) navUsadoEm = Date.now();
  else if (ctxNav && !pedidoEmAndamento && Date.now() - navUsadoEm > 10 * 60e3) {
    log("Nenhuma disputa com participante agora: saindo do portal (navegador fechado).");
    try { await ctxNav.close(); } catch { /* já fechado */ }
    ctxNav = null;
  }
  if (!precisam.length || Date.now() < loginBloqueadoAte) return;
  let ctx;
  try { ctx = await navegador(); }
  catch (e) { erro("nav", `Não consegui abrir o navegador (${e.message.split("\n")[0]}). Rode INSTALAR.bat de novo.`); loginBloqueadoAte = Date.now() + 60000; return; }
  for (const d of precisam) {
    const s = sala(d.processo_id);
    if (s.aba && Date.now() - s.conferidaEm < 15000) continue;
    try {
      if ((!s.aba || s.aba.isClosed()) && d.portal === "licitar") {
        // Licitar: o login é feito à mão na janela do robô (o robô não digita a senha); ele só abre a sala.
        // Reaproveita a janela do Licitar que já está aberta (ex.: na tela de login, onde a pessoa está entrando).
        const jaAberta = () => ctx.pages().find((pg) => !pg.isClosed() && /licitardigital|ammlicita/.test(pg.url()) && !/\/\/disputa\./.test(pg.url()) && ![...salas.values()].some((x) => x.aba === pg));
        s.aba = await licitar.abrirSala(ctx, d.licitar_link, async () => jaAberta() || novaJanela(ctx));
        evento({ tipo: "status", processo_id: d.processo_id, motivo: `Sala de disputa do Licitar aberta no navegador do robô (${d.orgao || ""} ${d.numero || ""}): só observando.` });
        log(`Sala do Licitar aberta: ${d.orgao} ${d.numero}`);
      } else if (!s.aba || s.aba.isClosed()) {
        loginTentativas = loginTentativas.filter((t) => Date.now() - t < 3600e3);
        if (loginTentativas.length >= 4) { erro("login-max", "Muitas tentativas de login na última hora. O robô parou de tentar: confira o portal e reinicie."); loginBloqueadoAte = Date.now() + 30 * 60e3; return; }
        loginTentativas.push(Date.now());
        await portal.garantirLogin(ctx, () => credenciais(d.empresa_id), log);
        s.aba = await novaJanela(ctx); // cada processo na sua janela (pedido do dono, 03/12/2026)
        await s.aba.goto(portal.urlSala(d.pcp_codigo), { waitUntil: "domcontentloaded", timeout: 45000 });
        evento({ tipo: "status", processo_id: d.processo_id, motivo: `Sala de disputa aberta no navegador do robô (${d.orgao || ""} ${d.numero || ""}).` });
        log(`Sala aberta: ${d.orgao} ${d.numero}`);
      }
      s.conferidaEm = Date.now();
      const c = d.portal === "licitar" ? await licitar.conferirSala(s.aba) : await portal.conferirSala(s.aba);
      if (!c.ok) {
        erro(`sala-${d.processo_id}-${c.tipo}`, `${d.orgao || ""} ${d.numero || ""}: ${c.msg}`, { processo_id: d.processo_id });
        if (c.tipo === "captcha") { loginBloqueadoAte = Date.now() + 20000; return; } // espera o dono resolver
        if (c.tipo === "sessao") { try { await s.aba.close(); } catch { /* já fechada */ } s.aba = null; loginBloqueadoAte = Date.now() + 60000; }
        if (c.tipo === "fechada") s.aba = null;
        continue;
      }
      // Cópia da sala para calibrar a leitura e o botão de lance (até 12 por execução, a cada 2 min;
      // com item aberto para lances, até 60, a cada 45 s — é dela que sai o envio do lance)
      const emLances = [...s.itens.values()].some((i) => ["aberto", "reta_final", "aleatorio", "fechado", "desempate"].includes(faseItem(i)));
      if (s.capturas < (emLances ? 60 : 12) && Date.now() - s.capturaEm > (emLances ? 45000 : 120000)) {
        s.capturaEm = Date.now(); s.capturas++;
        const html = await s.aba.content().catch(() => "");
        if (html) api("captura", { processo_id: d.processo_id, tipo: "sala", url: s.aba.url(), html }).catch(() => {});
      }
    } catch (e) {
      const tipo = e.tipo || "nav";
      erro(`nav-${d.processo_id}-${tipo}`, `${d.orgao || ""} ${d.numero || ""}: ${e.message.split("\n")[0]}`, { processo_id: d.processo_id });
      if (tipo === "captcha" || tipo === "login") loginBloqueadoAte = Date.now() + (d.portal === "licitar" ? 60000 : tipo === "login" ? 15 * 60e3 : 20000);
      else loginBloqueadoAte = Date.now() + 60000;
      return;
    }
  }
}

// ---------- Pedidos do app (preencher proposta) ----------
const pedidosFeitos = new Set();
async function atenderPedidos(pedidos) {
  for (const p of pedidos || []) {
    if (pedidosFeitos.has(p.id)) continue;
    pedidosFeitos.add(p.id);
    if (!usarLogin()) { await api("pedido", { id: p.id, status: "erro", mensagem: "Login no portal desligado no robô (USAR_LOGIN=nao no config.env). Ligue só depois de decidir sobre o regulamento do portal." }).catch(() => {}); continue; }
    await api("pedido", { id: p.id, status: "andamento", mensagem: "O robô está preenchendo…" }).catch(() => {});
    pedidoEmAndamento = true; navUsadoEm = Date.now();
    try {
      const dados = await api("proposta", { processo_id: p.processo_id });
      const ctx = await navegador();
      await portal.garantirLogin(ctx, () => credenciais(dados.processo?.empresa_id), log);
      const r = await preencherProposta(ctx, dados, log);
      if (r.html) api("captura", { processo_id: p.processo_id, tipo: "proposta", url: r.url, html: r.html }).catch(() => {});
      await api("pedido", { id: p.id, status: r.ok ? "feito" : "erro", mensagem: r.mensagem });
      evento({ tipo: "proposta", processo_id: p.processo_id, motivo: r.mensagem });
    } catch (e) {
      const msg = e.message.split("\n")[0];
      await api("pedido", { id: p.id, status: "erro", mensagem: msg }).catch(() => {});
      erro(`prop-${p.id}`, `Preencher proposta: ${msg}`, { processo_id: p.processo_id });
    } finally {
      // A pessoa confere e envia a proposta na janela do robô: o navegador fica aberto mais 30 min
      pedidoEmAndamento = false; navUsadoEm = Date.now() + 20 * 60e3;
    }
  }
}

// ---------- Atualização automática ----------
async function atualizarSePrecisar(versaoPublicada) {
  if (!versaoPublicada || versaoPublicada <= VERSAO) return;
  if (EMPRESA > 1) return; // com várias empresas, só a cópia da empresa 1 atualiza (o chefe religa todas)
  log(`Versão nova publicada (${versaoPublicada}). Atualizando…`);
  try {
    const { arquivos } = await api("arquivos");
    const pkgAntes = fs.existsSync(path.join(AQUI, "package.json")) ? fs.readFileSync(path.join(AQUI, "package.json"), "utf8") : "";
    for (const a of arquivos) {
      if (!/^[\w.-]+\.(js|json|bat|txt)$/.test(a.nome) || a.nome === "config.env") continue; // só arquivos do programa
      fs.writeFileSync(path.join(AQUI, a.nome), a.conteudo, "utf8");
    }
    const pkgDepois = fs.readFileSync(path.join(AQUI, "package.json"), "utf8");
    evento({ tipo: "status", motivo: `Robô atualizado para a versão ${versaoPublicada}.` });
    await enviarEventos();
    await sair(pkgAntes !== pkgDepois ? 3 : 0); // 3 = INICIAR.bat roda npm install antes de religar
  } catch (e) { erro("atualizar", `Não consegui atualizar: ${e.message}`); }
}

// ---------- Ciclo principal ----------
async function pulso() {
  const ativas = [...salas.values()].filter((s) => s.okEm && Date.now() - s.okEm < 60000).length;
  try {
    const r = await api("pulso", { ligado_em: LIGOU_EM, no_portal: !!ctxNav, versao: VERSAO, status: statusTxt, maquina: cfg.MAQUINA || os.hostname(), mensagem: `${ativas} disputa(s) sendo lida(s) · ${fila.length} evento(s) na fila` });
    if (!pulsoOkEm || Date.now() - pulsoOkEm > 30000) log(`Conectado ao LicitaPro. ${r.disputas.length} disputa(s) ligada(s).`);
    ultimoPulso = r; pulsoOkEm = Date.now();
    // Trocaram o navegador no LicitaPro: fecha o aberto (sem lance em andamento) e o próximo abre no escolhido.
    if (ctxNav && canalAberto && navegadorNuvem() && navegadorNuvem() !== canalAberto && !pedidoEmAndamento && ![...salas.values()].some((x) => x.enviando)) {
      log(`Navegador trocado no LicitaPro para ${navegadorNuvem()}: reabrindo.`);
      const c = ctxNav; ctxNav = null; canalAberto = null; c.close().catch(() => {});
    }
    // A leitura do Acesso Rápido pediu a sessão deste robô (estamos no portal com o mesmo login): manda os cookies
    // do portal para a nuvem ler com a mesma sessão, sem login novo (que derrubaria a sala). Nada fica guardado.
    if (r.sinc && ctxNav && !sincEnviando) {
      sincEnviando = true;
      ctxNav.cookies().then((lista) => api("sinc_sessao", { cookies: lista.filter((c) => /portaldecompraspublicas\.com\.br$/i.test(String(c.domain || "").replace(/^\./, ""))).map((c) => ({ name: c.name, value: c.value, domain: c.domain })) }))
        .then((x) => { if (x && x.ok) log("Leitura do Acesso Rápido feita com a sessão do robô (sem login novo)."); })
        .catch((e) => erro("sinc", `Não consegui passar a sessão para a leitura do Acesso Rápido: ${e.message}`))
        .finally(() => { sincEnviando = false; });
    }
    const titular = r.estacao ? r.estacao.titular !== false : true;
    if (titular !== eraTitular) {
      eraTitular = titular;
      const quem = r.estacao ? `${r.estacao.nome}` : "este computador";
      if (!titular) { log(`Arremate: ${quem} está na RESERVA (outro computador da mesma pessoa está no portal). Assumo sozinho se ele desligar.`); statusTxt = "reserva"; }
      else { log(`Arremate: ${quem} é o computador que entra no portal agora.`); if (statusTxt === "reserva") statusTxt = "observando"; }
    }
    await atualizarSePrecisar(r.versao_publicada);
  } catch (e) {
    erro("pulso", e.message);
    if (/chave do robô/.test(e.message)) erro("chave", "A chave do config.env não confere com o LicitaPro (rode cadastrar-chave.sql no Supabase).");
  }
}

let saindo = false;
async function sair(codigo) {
  if (saindo) return; saindo = true;
  statusTxt = "desligado";
  try { await api("pulso", { versao: VERSAO, status: "desligado", maquina: cfg.MAQUINA || os.hostname(), mensagem: "Robô desligado." }); } catch { /* sem internet */ }
  await enviarEventos().catch(() => {});
  try { if (ctxNav) await ctxNav.close(); } catch { /* já fechado */ }
  try { fs.unlinkSync(PIDARQ); } catch { /* tanto faz */ }
  process.exit(codigo);
}

function jaRodando() {
  // O robô ligado regrava robo.pid a cada 10 s; arquivo velho = sobra de um desligamento.
  try {
    const arq = PIDARQ;
    const pid = Number(fs.readFileSync(arq, "utf8"));
    if (!pid || pid === process.pid || Date.now() - fs.statSync(arq).mtimeMs > 30000) return false;
    process.kill(pid, 0); // e o processo ainda existe
    return true;
  } catch { return false; }
}

// arremate://iniciar/<processo_id>/<email da pessoa> — vem do botão "▶ Iniciar a disputa" do Arremate (ABRIR.vbs).
// Acha a chave da pessoa neste computador, avisa a nuvem (este computador vira o que participa e a sala abre já)
// e sai; o ABRIR.vbs liga o robô em seguida (se já estiver ligado, ele pega a disputa no próximo sinal).
async function abrirPeloLink(url) {
  const m = String(url).match(/^arremate:\/*iniciar\/([0-9a-f-]{36})(?:\/([^/?#]+))?/i);
  if (!m) { log(`Link do Arremate não reconhecido: ${String(url).slice(0, 120)}`); process.exit(1); }
  const pid = m[1]; const pessoa = m[2] ? decodeURIComponent(m[2]).toLowerCase() : "";
  let escolhida = null;
  for (const k of CHAVES) {
    try {
      cfg.CHAVE = k.chave;
      const q = await api("quem", {});
      if (!pessoa || (q.pessoa || "").toLowerCase() === pessoa) { escolhida = k; break; }
    } catch { /* chave de outra conta ou sem internet */ }
  }
  if (!escolhida) { log(`Este computador não tem o robô de ${pessoa || "quem clicou"}. Baixe o robô no Arremate (Computadores).`); process.exit(1); }
  cfg.CHAVE = escolhida.chave;
  try {
    const r = await api("iniciar", { processo_id: pid });
    log(`Disputa iniciada neste computador: ${r.processo || pid}.`);
    process.exit(0);
  } catch (e) { log(`Não consegui iniciar a disputa: ${e.message}`); process.exit(1); }
}

async function emPausa() {
  log(`Robô de lances v${VERSAO} EM PAUSA: não lê o portal nem dá lances. Só confere de 6 em 6 horas se há versão nova. Para desligar use PARAR.bat.`);
  statusTxt = "em pausa";
  let consultaEm = 0;
  while (true) {
    if (fs.existsSync(FLAG)) { log("PARAR.bat acionado. Desligando…"); await sair(2); }
    if (Date.now() - consultaEm >= 6 * 3600e3) {
      consultaEm = Date.now();
      try {
        const r = await api("pulso", { versao: VERSAO, status: "em pausa", maquina: cfg.MAQUINA || os.hostname(), mensagem: "Robô em pausa (sendo refeito). Nada é lido do portal." });
        await atualizarSePrecisar(r.versao_publicada);
      } catch (e) { log(`Sem contato com a nuvem (tento de novo em 6 horas): ${e.message}`); }
    }
    try { fs.writeFileSync(PIDARQ, String(process.pid)); } catch { /* */ }
    await dorme(30000);
  }
}

async function ligado() {
  if (jaRodando()) { log("O robô já está rodando neste computador. Nada a fazer."); process.exit(2); }
  fs.writeFileSync(PIDARQ, String(process.pid));
  if (EM_PAUSA) return emPausa();
  log(`Robô de lances v${VERSAO} ligado (só observa; lance real só onde o dono ligou no app). Para desligar use PARAR.bat.`);
  statusTxt = "observando";
  evento({ tipo: "status", motivo: `Robô ligado (v${VERSAO}; lance real só nos processos e itens liberados pelo dono) em ${cfg.MAQUINA || os.hostname()}.` });
  // Sinal ao LicitaPro a cada 5 s, independente das leituras (uma por vez)
  let pulsando = false;
  const darPulso = () => { if (pulsando) return; pulsando = true; pulso().finally(() => { pulsando = false; }); };
  await pulso();
  setInterval(darPulso, 5000);
  const emLeitura = new Map(); // processo_id → quente?
  let n = 0;
  while (true) {
    if (fs.existsSync(FLAG)) { log("PARAR.bat acionado. Desligando…"); await sair(2); }
    // Arremate (decisão do dono, 03/12/2026): o robô fica SEMPRE ligado no computador da empresa (liga com o Windows).
    // Nem o tempo parado nem o "⏹ Parar a disputa" o desligam: só o PARAR.bat ou o 🛑 Parar em Computadores.
    if (n % 10 === 0) try { fs.writeFileSync(PIDARQ, String(process.pid)); } catch { /* */ }
    const disputas = ultimoPulso?.disputas || [];
    // Disputas desligadas no app saem da memória
    for (const pid of [...salas.keys()]) if (!disputas.some((d) => d.processo_id === pid)) {
      const s = salas.get(pid); try { if (s.aba) await s.aba.close(); } catch { /* */ } salas.delete(pid);
    }
    // Leituras em segundo plano: sessões em andamento sempre começam; fora de sessão, no máximo LEITURAS_JUNTAS juntas
    for (const d of disputas) {
      if (emLeitura.has(d.processo_id) || !devido(d, sala(d.processo_id))) continue;
      const q = quente(d, sala(d.processo_id));
      const frias = [...emLeitura.values()].filter((x) => !x).length;
      if (!q && frias >= LEITURAS_JUNTAS) continue;
      emLeitura.set(d.processo_id, q);
      lerDisputa(d).catch((e) => erro(`ler-${d.processo_id}`, e.message, { processo_id: d.processo_id }))
        .finally(() => emLeitura.delete(d.processo_id));
    }
    await cuidarDoNavegador(disputas).catch((e) => erro("nav", e.message));
    if (ultimoPulso?.pedidos?.length) await atenderPedidos(ultimoPulso.pedidos);
    if (n % 2 === 0) { await enviarEventos(); await enviarVerificacoes(); }
    n++;
    await dorme(1000);
  }
}

// ---------- Modos de teste ----------
async function testeLogin() {
  if (!usarLogin()) { log("Login no portal desligado: coloque USAR_LOGIN=sim no config.env (leia antes o aviso sobre o regulamento do portal no LEIA-ME)."); return; }
  log("Teste de login: busca a senha no cofre e entra no portal.");
  const { disputas } = await api("pulso", { versao: VERSAO, status: "teste de login", maquina: cfg.MAQUINA || os.hostname() });
  const ctx = await navegador();
  try {
    await portal.garantirLogin(ctx, () => credenciais(disputas[0]?.empresa_id), log);
    log("Login OK. A janela fica aberta 20 s para você ver.");
    evento({ tipo: "status", motivo: "Teste de login no portal: OK." });
  } catch (e) {
    log("Login falhou:", e.message);
    evento({ tipo: "erro", motivo: `Teste de login: ${e.message}` });
  }
  await enviarEventos().catch(() => {});
  await dorme(20000);
  await ctx.close().catch(() => {});
}

async function testePublico(codigo) {
  if (!codigo) { console.log("Use: node main.js teste <código do processo no portal>"); return; }
  const itens = await portal.lerItensPublicos(codigo);
  const chat = await portal.lerChat(codigo);
  const arrem = new Map();
  for (const f of [...chat].reverse()) { const a = portal.lerArrematante(f.frase); if (a) arrem.set(a.numero, a); }
  log(`Processo ${codigo}: ${itens.size} item(ns), ${chat.length} mensagem(ns) recentes no chat.`);
  for (const [n, it] of [...itens].slice(0, 15)) {
    const fase = portal.faseDe(it.situacao);
    const dec = fase ? decidir({ numero: n, piso: null, estrategia: "cobrir", ativo: true, fase, melhor: it.melhor, somosMelhor: false, lancesDados: 0 }, { ...CONFIG_PADRAO }, Date.now() / 1000) : { acao: "esperar", motivo: "situação desconhecida" };
    log(`  item ${n}: “${it.situacao}” → fase ${fase || "?"} · melhor ${rs(it.melhor)}${arrem.get(n) ? ` (${arrem.get(n).nome})` : ""} · robô: ${dec.acao} — ${dec.motivo}`);
  }
}

// Calibrar: acompanha processos de QUALQUER empresa (dados públicos) e anota cada mudança de
// situação, de melhor lance e de arrematante, para aprender como o portal mostra a disputa.
//   node main.js calibrar 522130 522430   (para com Ctrl+C; grava em logs\calibrar-AAAA-MM-DD.txt)
// Teste do Licitar (09/12/2026): node main.js licitar <link do processo> → abre a sala no navegador do robô (login à mão),
// lê as páginas de lotes uma vez e mostra o que leu. Só leitura: não preenche nem envia nada.
async function testeLicitar(link) {
  if (!licitar.idDoLink(link)) { console.log("Use: node main.js licitar https://app2.licitardigital.com.br/pesquisa/<id>"); return; }
  const ctx = await navegador();
  const aba = await licitar.abrirSala(ctx, link, async () => ctx.pages()[0] || ctx.newPage());
  let r = await licitar.lerSala(aba);
  log(`Licitar: fornecedor ${r.fornecedor || "?"} · modo ${r.modo || "?"} · ${r.paginas} página(s).`);
  for (let pg = 1; pg <= Math.min(r.paginas || 1, 15); pg++) {
    if (pg > 1) { await licitar.irParaPagina(aba, pg); r = await licitar.lerSala(aba); }
    for (const l of r.linhas) log(`  lote ${l.numero}: “${l.etapa}” ${l.tempo} → fase ${l.fase || "?"} · melhor ${rs(l.melhor)} · nosso ${rs(l.nosso)}${l.aberto ? " · RECEBENDO LANCE" : ""} · cor ${l.corMelhor}`);
  }
  log("Fim do teste (nada foi enviado). Feche o navegador para sair.");
}

async function calibrar(codigos) {
  if (!codigos.length) { console.log("Use: node main.js calibrar <código> [<código>...]"); return; }
  const arq = path.join(AQUI, "logs", `calibrar-${new Date().toISOString().slice(0, 10)}.txt`);
  const anota = (t) => { const l = `${new Date().toLocaleString("pt-BR")} · ${t}`; console.log(l); fs.appendFileSync(arq, l + os.EOL); };
  const ant = new Map(); const vistos = new Set();
  anota(`Calibrando ${codigos.join(", ")} (só dados públicos, a cada 5 s por processo).`);
  while (true) { // para com Ctrl+C (não usa o PARAR.bat, que é do robô)
    for (const c of codigos) {
      try {
        const itens = await portal.lerItensPublicos(c);
        for (const [n, it] of itens) {
          const k = `${c}:${n}`; const a = ant.get(k);
          if (!a || a.situacao !== it.situacao) anota(`${c} item ${n}: situação “${a ? a.situacao : "—"}” → “${it.situacao}” (fase do robô: ${portal.faseDe(it.situacao) || "DESCONHECIDA"})`);
          else if (a.melhor !== it.melhor) anota(`${c} item ${n}: melhor lance ${rs(a.melhor)} → ${rs(it.melhor)} (“${it.situacao}”)`);
          ant.set(k, it);
        }
        for (const f of [...(await portal.lerChat(c))].reverse()) {
          const k = `${c}|${f.dataHoraFrase}|${f.frase}`;
          if (vistos.has(k)) continue; vistos.add(k);
          anota(`${c} CHAT ${f.dataHoraFrase} ${f.apelido || ""}: ${String(f.frase).slice(0, 300)}`);
        }
      } catch (e) { anota(`${c} ERRO: ${e.message}`); }
      await dorme(2500);
    }
    await dorme(2500);
  }
}

if (!(modo === "ligado" && CHAVES.length > 1 && !process.env.ROBO_EMPRESA)) process.on("SIGINT", () => (modo === "ligado" ? sair(2) : process.exit(0)));
process.on("unhandledRejection", (e) => log("Erro inesperado:", e?.message || e));
// ---------- Chefe: uma cópia do robô por empresa ----------
async function chefe() {
  if (jaRodando()) { log("O robô já está rodando neste computador. Nada a fazer."); process.exit(2); }
  fs.writeFileSync(PIDARQ, String(process.pid));
  const { spawn } = await import("node:child_process");
  log(`Robô de lances v${VERSAO}: ${CHAVES.length} empresas neste computador. Abrindo uma cópia para cada.`);
  const filhos = new Map();
  let fim = null;
  const encerrar = (codigo) => {
    if (fim != null) return; fim = codigo;
    for (const f of filhos.values()) try { f.kill(); } catch { /* já saiu */ }
    setTimeout(() => { try { fs.unlinkSync(PIDARQ); } catch { /* */ } process.exit(codigo); }, 4000);
  };
  for (const { n } of CHAVES) {
    const f = spawn(process.execPath, [path.join(AQUI, "main.js")], { cwd: AQUI, env: { ...process.env, ROBO_EMPRESA: String(n) }, stdio: "inherit" });
    filhos.set(n, f);
    f.on("exit", (codigo) => {
      filhos.delete(n);
      if (fim != null) return;
      if (fs.existsSync(FLAG) || codigo === 2) { if (!filhos.size) encerrar(2); return; }
      log(`A cópia da empresa ${n} parou (código ${codigo}). Religando todas.`);
      encerrar(codigo === 3 ? 3 : 1);
    });
    await dorme(3000); // não abre os navegadores todos no mesmo segundo
  }
  process.on("SIGINT", () => encerrar(2));
  while (true) {
    try { fs.writeFileSync(PIDARQ, String(process.pid)); } catch { /* */ }
    if (fs.existsSync(FLAG) && !filhos.size) encerrar(2);
    await dorme(10000);
  }
}

if (modo === "abrir") await abrirPeloLink(process.argv[3] || "");
else if (modo === "ligado" && CHAVES.length > 1 && !process.env.ROBO_EMPRESA) await chefe();
else if (modo === "ligado") await ligado();
else if (modo === "login") await testeLogin();
else if (modo === "teste") await testePublico(Number(process.argv[3]));
else if (modo === "licitar") await testeLicitar(process.argv[3] || "");
else if (modo === "calibrar") await calibrar(process.argv.slice(3).map(Number).filter(Boolean));
else console.log("Modos: (nada) | login | teste <código> | calibrar <código>...");
