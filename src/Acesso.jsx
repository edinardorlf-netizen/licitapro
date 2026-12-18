// =====================================================================
// LicitaPro · entrada no sistema, no mesmo jeito do LojaPro
// A equipe entra com NOME + senha. O aparelho guarda a empresa (conta) depois da
// primeira vez (link da empresa ou QR code, com o convite secreto), então nas próximas basta nome e senha.
// Por dentro o login usa um e-mail interno que ninguém vê e para onde nada é enviado
// (<nome>.<código>@contas.licitapro.invalid), montado igual na função licita-contas.
// O administrador Auraxis e quem já entrava por e-mail continuam com "Entrar com e-mail".
// =====================================================================
import React, { useState, useEffect } from "react";
import QRCode from "qrcode";
import { sb, appUrl, errMsg } from "./util.js";

export const DOMINIO = "contas.licitapro.invalid";
const normalizar = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const slug = (t) => normalizar(t).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
export const codigoConta = (t) => slug(t).replace(/-/g, "");
export const emailInterno = (codigo, nome) => `${slug(nome)}.${codigo}@${DOMINIO}`;
export const ehInterno = (email) => String(email || "").endsWith("@" + DOMINIO);
// O link leva o CONVITE da conta (secreto, troca no painel Auraxis); o código fica só com a Auraxis (17/12/2026)
// Formato ...?empresa=<convite> (fica no endereço, então o app instalado também abre preso à empresa); #entrar/<convite> ainda vale
export const linkDaConta = (convite) => `${appUrl()}?empresa=${convite}`;
/* Aceita o link inteiro colado ou só o convite */
export const conviteDe = (t) => { const s = String(t || "").trim(); const m = s.match(/(?:#entrar\/|[?&]empresa=)([a-z0-9]{3,30})/i); return (m ? m[1] : s).toLowerCase().replace(/[^a-z0-9]/g, ""); };
/* Convite que veio no endereço aberto (link ou QR), ou "" */
export function conviteDaUrl() {
  if (typeof location === "undefined") return "";
  const q = new URLSearchParams(location.search).get("empresa");
  const h = (location.hash.match(/^#entrar\/([a-z0-9]{3,30})$/i) || [])[1];
  return String(q || h || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
/* O app instalado abre no endereço da empresa (start_url com o convite), também no iPhone */
export function manifestoDaEmpresa(convite) {
  if (ARR || PAINEL_ || !convite || typeof document === "undefined") return;
  const el = document.querySelector('link[rel="manifest"]');
  if (!el || el.dataset.convite === convite) return;
  // iPhone: o app da Tela de Início tem memória separada do Safari e abre no start_url do manifesto.
  // Sem manifesto, o iPhone guarda o endereço aberto (com o ?empresa=), e o app instalado já abre preso à empresa.
  if (ehIphone()) {
    el.remove();
    const q = new URLSearchParams(location.search);
    if (q.get("empresa") !== convite) { q.set("empresa", convite); history.replaceState(history.state, "", `${location.pathname}?${q}${location.hash}`); }
    return;
  }
  const base = location.origin + location.pathname;
  fetch("manifest.webmanifest").then((r) => r.json()).then((m) => {
    const abs = (u) => new URL(u, base).href;
    const novo = { ...m, id: base, start_url: `${base}?empresa=${convite}`, scope: base, icons: (m.icons || []).map((i) => ({ ...i, src: abs(i.src) })) };
    el.href = URL.createObjectURL(new Blob([JSON.stringify(novo)], { type: "application/manifest+json" }));
    el.dataset.convite = convite;
  }).catch(() => {});
}
export const ehIphone = () => typeof navigator !== "undefined" && (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
/* Pedido de instalação guardado pelo index.html (Android/computador) */
export function useInstalar() {
  const [p, setP] = useState(() => (typeof window !== "undefined" ? window.__instalar || null : null));
  useEffect(() => { const f = () => setP(window.__instalar || null); window.addEventListener("licitapro-instalar", f); return () => window.removeEventListener("licitapro-instalar", f); }, []);
  return p;
}
export function InstalarApp() {
  const pedido = useInstalar();
  if (typeof window === "undefined") return null;
  const instalado = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone;
  if (instalado) return null;
  const ios = ehIphone();
  if (pedido) return <button type="button" className="btn ghost block" onClick={async () => { pedido.prompt(); try { await pedido.userChoice; } catch (e) { /* ignora */ } window.__instalar = null; window.dispatchEvent(new Event("licitapro-instalar")); }}>📲 Instalar o app neste aparelho</button>;
  if (ios) return <p className="hint" style={{ margin: 0, textAlign: "center" }}>📲 Para instalar no iPhone: toque em <b>Compartilhar</b> (o quadrado com a seta) e depois em <b>Adicionar à Tela de Início</b>.</p>;
  return null;
}

// ---------- empresas lembradas neste navegador ----------
// O aparelho lembra VÁRIAS empresas (quem tem mais de uma empresa usa o mesmo computador);
// "licitapro.aparelho" é a escolhida agora (abre na tela de entrada).
// O Arremate é independente do LicitaPro (pedido do dono, 03/12/2026): login e empresas lembradas à parte.
const ARR = typeof window !== "undefined" && !!window.ARREMATE;
const PAINEL_ = typeof window !== "undefined" && !!window.PAINEL;
const CHAVE = ARR ? "arremate.aparelho" : "licitapro.aparelho";
const LISTA = ARR ? "arremate.empresas" : "licitapro.empresas";
const avisar = () => window.dispatchEvent(new Event("licitapro-aparelho"));
export function aparelhoLido() {
  try { return JSON.parse(localStorage.getItem(CHAVE)) || null; } catch (e) { return null; }
}
export function empresasLidas() {
  let l = [];
  try { l = JSON.parse(localStorage.getItem(LISTA)) || []; } catch (e) { l = []; }
  if (!Array.isArray(l)) l = [];
  const a = aparelhoLido();
  if (a && !l.some((x) => x.codigo === a.codigo)) l = [...l, a];
  return l;
}
function gravarLista(l) {
  try { localStorage.setItem(LISTA, JSON.stringify(l)); } catch (e) { /* ignora */ }
}
export function prenderAparelho({ codigo, nome, logo, convite }) {
  const l = empresasLidas(); // antes de trocar a escolhida, para não perder a anterior
  const velho = l.find((x) => x.codigo === codigo);
  const ficha = { codigo, nome, logo: logo || null, convite: convite || (velho && velho.convite) || null };
  try { localStorage.setItem(CHAVE, JSON.stringify(ficha)); } catch (e) { /* navegador sem armazenamento: só não lembra */ }
  const i = l.findIndex((x) => x.codigo === codigo);
  gravarLista(i >= 0 ? l.map((x, j) => (j === i ? ficha : x)) : [...l, ficha]);
  avisar();
}
/* Aparelho da Auraxis (entrou no painel com e-mail + duas etapas): lembra TODAS as empresas clientes,
   sem trocar a escolhida. Na entrada aparece o seletor "Empresa" com todas (pedido do dono, 17/12/2026). */
export function lembrarEmpresas(contas) {
  const l = empresasLidas();
  let mudou = false;
  const nova = [...l];
  for (const c of contas || []) {
    if (!c || !c.codigo || c.ativa === false) continue;
    const i = nova.findIndex((x) => x.codigo === c.codigo);
    const ficha = { codigo: c.codigo, nome: c.nome, logo: c.logo || null, convite: (i >= 0 && nova[i].convite) || null };
    if (i < 0) { nova.push(ficha); mudou = true; }
    else if (nova[i].nome !== ficha.nome || (nova[i].logo || null) !== ficha.logo) { nova[i] = ficha; mudou = true; }
  }
  if (!mudou) return;
  gravarLista(nova.sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR")));
  avisar();
}
/* Deixa sem empresa escolhida (para digitar o código de outra); as lembradas continuam */
export function soltarAparelho() {
  try { localStorage.removeItem(CHAVE); } catch (e) { /* ignora */ }
  avisar();
}
/* Tira uma empresa da lista deste aparelho */
export function esquecerEmpresa(codigo) {
  gravarLista(empresasLidas().filter((x) => x.codigo !== codigo));
  const a = aparelhoLido();
  if (a && a.codigo === codigo) { try { localStorage.removeItem(CHAVE); } catch (e) { /* ignora */ } }
  avisar();
}
export function useEmpresas() {
  const [l, setL] = useState(empresasLidas);
  useEffect(() => {
    const f = () => setL(empresasLidas());
    window.addEventListener("licitapro-aparelho", f);
    return () => window.removeEventListener("licitapro-aparelho", f);
  }, []);
  return l;
}
export function useAparelho() {
  const [a, setA] = useState(aparelhoLido);
  useEffect(() => {
    const f = () => setA(aparelhoLido());
    window.addEventListener("licitapro-aparelho", f);
    return () => window.removeEventListener("licitapro-aparelho", f);
  }, []);
  return a;
}

export async function contaPorConvite(texto) {
  const cv = conviteDe(texto);
  if (cv.length < 3) return null;
  const { data, error } = await sb.rpc("conta_convite", { p_convite: cv });
  if (error) throw error;
  return data && data[0] ? data[0] : null;
}

/* Campo de senha com o botão de olho para mostrar/esconder o que foi digitado */
export function CampoSenha({ id, value, onChange, autoComplete }) {
  const [ver, setVer] = useState(false);
  return (
    <div style={{ position: "relative" }}>
      <input id={id} className="input" type={ver ? "text" : "password"} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} style={{ paddingRight: 46 }} spellCheck={false} autoCapitalize="none" />
      <button type="button" onClick={() => setVer((v) => !v)} aria-label={ver ? "Esconder a senha" : "Mostrar a senha"} aria-pressed={ver} title={ver ? "Esconder a senha" : "Mostrar a senha"}
        style={{ position: "absolute", right: 4, top: "50%", transform: "translateY(-50%)", width: 38, height: 34, border: 0, background: "transparent", color: "var(--muted)", cursor: "pointer", borderRadius: 8, display: "grid", placeItems: "center" }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />
          {ver && <path d="M4 4l16 16" />}
        </svg>
      </button>
    </div>
  );
}

const ARREMATE = typeof window !== "undefined" && !!window.ARREMATE;
const PAINEL = typeof window !== "undefined" && !!window.PAINEL;
function Marca({ aparelho }) {
  return (
    <div className="auth-hero">
      {PAINEL ? <img src="icons/painel-512.png" alt="" style={{ width: 56, height: 56, borderRadius: 14 }} />
        : aparelho && aparelho.logo
        ? <img src={aparelho.logo} alt="" style={{ maxWidth: 160, maxHeight: 72, objectFit: "contain" }} />
        : <span className="brand-mark" style={{ width: 48, height: 48, borderRadius: 14 }}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><path d="M12 12l6-6" /></svg></span>}
      <h1>{PAINEL ? "Painel Auraxis" : aparelho ? aparelho.nome : ARREMATE ? "Arremate" : "LicitaPro"}</h1>
      <div className="por-marca">{aparelho ? <>{ARREMATE ? "Arremate" : "LicitaPro"} · um sistema <b>Auraxis</b></> : <>um sistema <b>Auraxis</b></>}</div>
      {ARREMATE && <p>Robô de lances automáticos. Entre com o seu nome e a sua senha.</p>}
      {PAINEL && <p>Clientes, pessoas, permissões e módulos. Só para a equipe da Auraxis.</p>}
      {!aparelho && !ARREMATE && !PAINEL && <p>Editais, processos e disputas da equipe num lugar só.</p>}
    </div>
  );
}

const ERROS = (e) => {
  const m = String((e && e.message) || e || "");
  if (/Invalid login|invalid_credentials/i.test(m)) return "Nome ou senha incorretos.";
  return errMsg(e);
};

/* Tela de entrada: link da empresa (só na 1ª vez no aparelho) + nome + senha */
export function Entrar({ painel = false } = {}) {
  const aparelho = useAparelho();
  const empresas = useEmpresas();
  // Painel Auraxis (programa separado, 18/12/2026): só e-mail; o LicitaPro dos clientes só entra pelo nome
  const [modo, setModo] = useState(painel ? "email" : "nome"); // nome | email | esqueci
  const [f, setF] = useState({ link: "", nome: "", email: "", senha: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [bemVindo] = useState(() => { try { return sessionStorage.getItem("licitapro.bemvindo") || ""; } catch (e) { return ""; } });
  const muda = (k) => (v) => setF((x) => ({ ...x, [k]: typeof v === "string" ? v : v.target.value }));

  const porNome = async (e) => {
    e.preventDefault(); setErr(""); setInfo("");
    if (!f.nome.trim()) return setErr("Digite o seu nome.");
    if (f.senha.length < 6) return setErr("A senha precisa ter pelo menos 6 caracteres.");
    setBusy(true);
    try {
      const ficha = aparelho || (await contaPorConvite(f.link));
      if (!ficha) throw new Error("Link da empresa não encontrado. Abra o link enviado pela Auraxis ou peça um novo.");
      const { error } = await sb.auth.signInWithPassword({ email: emailInterno(ficha.codigo, f.nome), password: f.senha });
      if (error) throw error;
      if (!aparelho) prenderAparelho(ficha); // fica lembrada junto com as outras
    } catch (e2) { setErr(ERROS(e2)); }
    setBusy(false);
  };

  const porEmail = async (e) => {
    e.preventDefault(); setErr(""); setInfo("");
    const email = f.email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setErr("Digite um e-mail válido.");
    setBusy(true);
    try {
      if (modo === "esqueci") {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: appUrl() }); if (error) throw error;
        setInfo(`Se existir um acesso com ${email}, você vai receber um link para criar uma nova senha.`);
      } else {
        if (f.senha.length < 6) throw new Error("A senha precisa ter pelo menos 6 caracteres.");
        const { error } = await sb.auth.signInWithPassword({ email, password: f.senha }); if (error) throw error;
      }
    } catch (e2) { setErr(/Invalid login/i.test(String(e2.message)) ? "E-mail ou senha incorretos." : errMsg(e2)); }
    setBusy(false);
  };

  if (modo !== "nome") {
    return (
      <div className="auth" style={{ paddingInline: 16 }}>
        <Marca />
        <form className="card form" onSubmit={porEmail} noValidate>
          <b>{modo === "esqueci" ? "Criar nova senha" : "Entrar com e-mail"}</b>
          <p className="hint" style={{ margin: 0 }}>Administrador Auraxis: e-mail, senha e depois o código do app autenticador do celular.</p>
          <div className="field"><label htmlFor="a-email">E-mail</label><input id="a-email" className="input" type="email" autoComplete="username" value={f.email} onChange={muda("email")} /></div>
          {modo !== "esqueci" && <div className="field"><label htmlFor="a-senha">Senha</label><CampoSenha id="a-senha" autoComplete="current-password" value={f.senha} onChange={muda("senha")} /></div>}
          {err && <p className="err">{err}</p>}
          {info && <div className="banner info">{info}</div>}
          <button className="btn block" disabled={busy}>{busy ? "Aguarde…" : modo === "esqueci" ? "Enviar link" : "Entrar"}</button>
          {modo === "email" && <button type="button" className="linkbtn" onClick={() => { setModo("esqueci"); setErr(""); }}>Esqueci minha senha</button>}
          {modo === "esqueci" ? <button type="button" className="linkbtn" onClick={() => { setModo("email"); setErr(""); setInfo(""); }}>Voltar</button>
            : !painel && <button type="button" className="linkbtn" onClick={() => { setModo("nome"); setErr(""); setInfo(""); }}>Voltar</button>}
        </form>
      </div>
    );
  }

  return (
    <div className="auth" style={{ paddingInline: 16 }}>
      <Marca aparelho={aparelho} />
      <form className="card form" onSubmit={porNome} noValidate>
        <b>Entrar</b>
        {aparelho && bemVindo === aparelho.codigo && <div className="banner info" style={{ margin: 0 }}><span>Tudo pronto: este aparelho já é da <b>{aparelho.nome}</b>. Entre com o nome e a senha que você recebeu. No primeiro acesso você cria a sua senha.</span></div>}
        {aparelho && empresas.length > 1 && (
          <div className="field">
            <label htmlFor="a-emp">Empresa</label>
            <select id="a-emp" className="input" value={aparelho.codigo} onChange={(e) => { const x = empresas.find((y) => y.codigo === e.target.value); if (x) prenderAparelho(x); }}>
              {empresas.map((x) => <option key={x.codigo} value={x.codigo}>{x.nome}</option>)}
            </select>
          </div>
        )}
        {!aparelho && (
          <>
            {empresas.length > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                <span className="hint">Escolha a empresa:</span>
                {empresas.map((x) => (
                  <div key={x.codigo} className="row-inline" style={{ gap: 6 }}>
                    <button type="button" className="btn ghost sm" style={{ flex: 1, justifyContent: "flex-start" }} onClick={() => prenderAparelho(x)}>{x.nome}</button>
                    <button type="button" className="iconbtn" aria-label={`Tirar ${x.nome} deste aparelho`} title="Tirar deste aparelho" onClick={() => { if (confirm(`Tirar "${x.nome}" da lista deste aparelho? Para voltar, abra o link da empresa de novo.`)) esquecerEmpresa(x.codigo); }}>×</button>
                  </div>
                ))}
              </div>
            )}
            <div className="banner info" style={{ margin: 0 }}><span>{empresas.length ? "Se a sua empresa não está na lista, abra" : "Este aparelho ainda não está ligado à sua empresa. Abra"} o <b>link que a Auraxis enviou</b> (WhatsApp ou e-mail). Depois é só o seu nome e a senha.</span></div>
          </>
        )}
        {aparelho && <>
        <div className="field"><label htmlFor="a-nome">Seu nome</label><input id="a-nome" className="input" autoComplete="username" autoCapitalize="words" value={f.nome} onChange={muda("nome")} /></div>
        <div className="field"><label htmlFor="a-senha2">Senha</label><CampoSenha id="a-senha2" autoComplete="current-password" value={f.senha} onChange={muda("senha")} /></div>
        {err && <p className="err">{err}</p>}
        <button className="btn block" disabled={busy}>{busy ? "Aguarde…" : "Entrar"}</button>
        <p className="hint" style={{ margin: 0, textAlign: "center" }}>Esqueceu a senha? Peça uma senha provisória nova ao administrador da empresa.</p>
        </>}
        {aparelho && <InstalarApp />}
        {aparelho && <button type="button" className="linkbtn" onClick={() => { soltarAparelho(); setErr(""); }}>{empresas.length > 1 ? "Entrar em outra empresa" : `Não é da ${aparelho.nome}? Entrar em outra empresa`}</button>}
      </form>
    </div>
  );
}

/* Aberto pelo link da empresa (…#entrar/codigo) ou pelo QR code: prende este aparelho à empresa */
export function VincularAparelho({ convite }) {
  const aparelho = useAparelho();
  const [ficha, setFicha] = useState(undefined);
  const [antes] = useState(aparelhoLido);
  const [feito, setFeito] = useState(false);
  useEffect(() => { contaPorConvite(convite).then(setFicha, () => setFicha(null)); }, [convite]);
  const prender = () => { prenderAparelho(ficha); setFeito(true); };
  // A empresa do link entra na lista do aparelho (as outras continuam lembradas)
  useEffect(() => { if (ficha && !feito) prender(); }, [ficha]); // eslint-disable-line
  const continuar = () => { location.hash = ""; location.reload(); };
  const outra = false;
  if (ficha === undefined || (ficha && !feito && !outra)) return <div className="auth"><div className="empty">Carregando…</div></div>;
  return (
    <div className="auth" style={{ paddingInline: 16 }}>
      <div className="card form">
        {!ficha ? (
          <>
            <b style={{ fontSize: 17 }}>Empresa não encontrada</b>
            <p style={{ margin: 0 }}>Este link não corresponde a nenhuma empresa ativa. Ele pode ter sido trocado: peça o link novo à Auraxis.</p>
            <button className="btn" onClick={continuar}>Ir para a entrada</button>
          </>
        ) : outra ? (
          <>
            <b style={{ fontSize: 17 }}>Trocar a empresa deste aparelho?</b>
            <p style={{ margin: 0 }}>Este aparelho está configurado para <b>{aparelho.nome}</b>. Quer passar a usá-lo na <b>{ficha.nome}</b>?</p>
            <div className="row-inline"><button className="btn" onClick={prender}>Sim, usar na {ficha.nome}</button><button className="btn ghost" onClick={continuar}>Não, manter</button></div>
          </>
        ) : (
          <>
            <Marca aparelho={ficha} />
            <p style={{ margin: 0, color: "var(--green)", fontWeight: 600 }}>Este aparelho agora entra na {ficha.nome}.</p>
            <p className="hint" style={{ margin: 0 }}>A equipe entra só com o nome e a senha.{antes && antes.codigo !== ficha.codigo ? " As outras empresas deste aparelho continuam na lista da entrada." : ""}</p>
            <button className="btn block" onClick={continuar}>Ir para a entrada</button>
          </>
        )}
      </div>
    </div>
  );
}

/* Primeiro acesso (ou depois de uma senha provisória): a pessoa cria a senha dela */
export function TrocarSenha({ nome, conta, onFeito }) {
  const [s, setS] = useState(""); const [r, setR] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const salvar = async (e) => {
    e.preventDefault(); setErr("");
    if (s.length < 6) return setErr("A senha precisa ter pelo menos 6 caracteres.");
    if (s !== r) return setErr("As duas senhas não são iguais.");
    setBusy(true);
    try {
      const { error } = await sb.auth.updateUser({ password: s });
      if (error && !/should be different/i.test(error.message)) throw error;
      const { error: e2 } = await sb.rpc("senha_criada");
      if (e2) throw e2;
      onFeito();
    } catch (e2) { setErr(/reauthentication|recent/i.test(String(e2.message)) ? "Por segurança, saia e entre de novo com a senha provisória." : errMsg(e2)); setBusy(false); }
  };
  return (
    <form className="auth card form" onSubmit={salvar} noValidate style={{ marginInline: 16 }}>
      <b style={{ fontSize: 17 }}>Olá{nome ? `, ${nome.split(" ")[0]}` : ""}!</b>
      <p className="hint" style={{ margin: 0 }}>Boas-vindas ao {ARREMATE ? "Arremate" : "LicitaPro"}{conta && conta.nome ? ` da ${conta.nome}` : ""}. Crie agora a <b>sua senha</b> — só você vai saber. Use pelo menos 6 letras ou números.</p>
      <div className="field"><label htmlFor="ts1">Nova senha</label><CampoSenha id="ts1" value={s} onChange={setS} autoComplete="new-password" /></div>
      <div className="field"><label htmlFor="ts2">Repita a senha</label><CampoSenha id="ts2" value={r} onChange={setR} autoComplete="new-password" /></div>
      {err && <p className="err">{err}</p>}
      <button className="btn block" disabled={busy}>{busy ? "Salvando…" : "Criar minha senha"}</button>
      <button type="button" className="linkbtn" onClick={() => sb.auth.signOut()}>Sair</button>
    </form>
  );
}

/* QR code do link da empresa: aponta a câmera e o aparelho já fica preso à empresa */
export function QrConta({ convite }) {
  const [img, setImg] = useState(null);
  const link = linkDaConta(convite);
  useEffect(() => { let vivo = true; QRCode.toDataURL(link, { width: 200, margin: 1 }).then((u) => vivo && setImg(u)).catch(() => {}); return () => { vivo = false; }; }, [link]);
  return img ? <img src={img} alt={`QR code do link ${link}`} width="160" height="160" style={{ borderRadius: 8, border: "1px solid var(--line)" }} /> : null;
}

export function LinkConta({ convite, codigo, notify }) {
  const link = linkDaConta(convite);
  const aparelho = useAparelho();
  return (
    <div className="row-inline" style={{ gap: 14, alignItems: "flex-start", flexWrap: "wrap" }}>
      <QrConta convite={convite} />
      <div className="stack" style={{ gap: 6, minWidth: 0, flex: "1 1 220px" }}>
        <code style={{ wordBreak: "break-all", fontSize: 12.5 }}>{link}</code>
        <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
          <button type="button" className="btn ghost sm" onClick={() => navigator.clipboard && navigator.clipboard.writeText(link).then(() => notify && notify("Link copiado"), () => notify && notify("Não deu para copiar"))}>Copiar link</button>
        </div>
        <p className="hint" style={{ margin: 0 }}>Quem abre este link (ou aponta a câmera para o QR code) fica com o aparelho preso a esta empresa e entra só com nome e senha.{aparelho && aparelho.codigo === codigo ? " Este aparelho já está configurado." : ""}</p>
      </div>
    </div>
  );
}
