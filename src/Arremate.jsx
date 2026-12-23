// =====================================================================
// Arremate Auraxis · robô de lances (app separado do LicitaPro, mesmo login e mesmo banco)
// Pedido do dono (03/12/2026): "Meus processos" busca no PCP (com o login de quem clicou) os processos com proposta;
// escolher um abre a janela da disputa dele; ali se configura tudo e, na hora, "▶ Iniciar a disputa" avisa a nuvem e o robô
// que já está ligado no computador da empresa (liga com o Windows) entra na sala. Clica-se de qualquer computador, sem instalar nada.
// Tudo fica na nuvem (banco): processos, valores mínimos, regras, registro. O computador só roda o programa.
// =====================================================================
import React, { useState, useEffect, useCallback } from "react";
import { zipSync, strToU8 } from "fflate";
import { sb, chamarRobo, ROBO_PAUSADO } from "./util.js";

const URL_ROBO = "https://ginvqrnyvtpmorgvtcun.supabase.co/functions/v1/licita-robo";
// Arquivos do programa (pasta robo-lances do site). main.js e portal.js se atualizam sozinhos depois pela nuvem.
const ARQUIVOS = ["main.js", "portal.js", "licitar.js", "cerebro.js", "proposta.js", "juntar-config.js", "package.json", "package-lock.json",
  "INSTALAR.bat", "INICIAR.bat", "LIGAR.bat", "PARAR.bat", "TESTE-LOGIN.bat", "VER-LOG.bat", "REMOVER-INICIO-AUTOMATICO.bat", "ROBO-OCULTO.vbs", "LEIA-ME.txt"];
const ONLINE_MS = 30000;

const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
export const ligadoAgora = (s) => !!s && !s.parado && s.status !== "desligado" && !!s.sinal_em && Date.now() - Date.parse(s.sinal_em) < ONLINE_MS;

// Lista dos computadores (robo_estacoes) com atualização a cada 5 s
export function useComputadores() {
  const [lista, setLista] = useState(null);
  const carregar = useCallback(async () => {
    const { data, error } = await sb.from("robo_estacoes").select("id,nome,pessoa,principal,versao,sinal_em,status,mensagem,maquina,parado,titular,no_portal,ligado_em,criado_em").order("criado_em");
    if (!error) setLista(data || []);
  }, []);
  useEffect(() => { carregar(); const t = ROBO_PAUSADO ? null : setInterval(carregar, 5000); return () => clearInterval(t); }, [carregar]);
  return [lista, carregar];
}

export const nomePessoa = (equipe, email) => {
  const p = (equipe || []).find((x) => x.email === email);
  return p ? p.nome : email ? String(email).split(".")[0] : "dono da conta";
};

async function montarZip(chave, nome) {
  const base = new URL((window.SITE_BASE || "") + "robo-lances/", location.href).href;
  const arquivos = {};
  for (const a of ARQUIVOS) {
    const r = await fetch(base + a, { cache: "no-store" });
    if (!r.ok) throw new Error(`Não consegui baixar ${a} (${r.status}).`);
    // .bat/.vbs/.txt com quebra de linha do Windows (o cmd se perde com rótulos em arquivo só com LF)
    arquivos[`robo-lances/${a}`] = /\.(bat|vbs|txt)$/i.test(a) ? strToU8((await r.text()).replace(/\r?\n/g, "\r\n")) : new Uint8Array(await r.arrayBuffer());
  }
  const env = [
    "# Arremate Auraxis · chave do robô deste computador. NÃO mande por WhatsApp nem e-mail.",
    `# Baixado em ${new Date().toLocaleString("pt-BR")} por ${nome}`,
    `URL=${URL_ROBO}`, `CHAVE=${chave}`, `NOME=${nome}`, "USAR_LOGIN=sim", "MAQUINA=", "NAVEGADOR=", "",
  ].join("\r\n");
  arquivos["robo-lances/config-novo.env"] = strToU8(env);
  const zip = zipSync(arquivos, { level: 6 });
  const blob = new Blob([zip], { type: "application/zip" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "Arremate-robo.zip";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function Computadores({ ctx }) {
  const [lista, carregar] = useComputadores();
  const [busy, setBusy] = useState(false);
  const eu = ctx.email;
  const podeRobo = ctx.alt ? ctx.alt("robo") : ctx.pode;
  const erroOu = (r) => { if (r.error) ctx.notify(r.error.message); return !r.error; };

  const baixar = async () => {
    const nome = prompt("Nome do computador onde o robô vai ficar (ex.: Casa, Empresa, Notebook):", (lista || []).some((s) => s.pessoa === eu) ? "Casa" : "Empresa");
    if (nome == null) return;
    setBusy(true);
    try {
      const { data, error } = await sb.rpc("robo_minha_chave", { p_nome: nome, p_maquina: null });
      if (error) throw error;
      await montarZip(data, nomePessoa(ctx.equipe, eu));
      ctx.notify("Robô baixado. Leve o arquivo para o computador, extraia e dê dois cliques em INSTALAR.bat.");
      carregar();
    } catch (e) { ctx.notify(e.message || String(e)); }
    setBusy(false);
  };
  const renomear = async (s) => { const n = prompt("Novo nome:", s.nome); if (n && erroOu(await sb.rpc("robo_renomear_computador", { p_estacao: s.id, p_nome: n }))) carregar(); };
  const remover = async (s) => {
    if (!confirm(`Remover "${s.nome}"? A chave desse computador para de funcionar na hora (o robô dele fica sem processos).`)) return;
    if (erroOu(await sb.rpc("robo_remover_estacao", { p_estacao: s.id }))) carregar();
  };
  const parar = async (s) => {
    if (!s.parado && !confirm(`Parar o robô de "${s.nome}"? Se outro computador dessa pessoa estiver ligado, ele assume os lances automáticos dela. Para parar os lances de vez, use 🛑 Parar robô em Lances ao vivo.`)) return;
    if (erroOu(await sb.from("robo_estacoes").update({ parado: !s.parado, atualizado_por: eu }).eq("id", s.id))) carregar(); };

  const pessoas = [...new Set((lista || []).map((s) => s.pessoa || ""))].sort((a, b) => (a === eu ? -1 : b === eu ? 1 : a.localeCompare(b)));
  return (
    <div className="stack">
      <div className="top"><div><h1>Computadores com o robô</h1><p>O <b>robô</b> é o programa que entra na sala do portal e dá os lances: ele fica instalado e <b>sempre ligado</b> no computador da empresa (liga sozinho com o Windows). Para participar você <b>não precisa instalar nada</b> no computador onde está: no Arremate, abra o processo e clique em <b>“▶ Iniciar a disputa”</b>. Só baixe o robô aqui para instalar num computador que vai ficar ligado fazendo os lances.</p></div></div>
      <div className="banner info"><span>☁️ Tudo fica guardado na nuvem: processos, valores mínimos, regras e o registro dos lances. Se um computador quebrar, é só baixar o robô em outro: nada se perde.</span></div>
      {podeRobo && !ctx.celular && (
        <div className="card form">
          <div className="card-h" style={{ marginBottom: 0 }}><h2>Baixar o robô para um computador</h2></div>
          <ol className="hint" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Clique em <b>Baixar o robô</b> (o arquivo já vai com a chave do seu robô).</li>
            <li>Leve o arquivo para o computador (pendrive ou AnyDesk). <b>Não mande por WhatsApp nem e-mail</b>: ele tem a sua chave.</li>
            <li>Extraia e dê dois cliques em <b>robo-lances\INSTALAR.bat</b>. Pronto: o robô liga agora e sempre que o Windows ligar. Se o computador já tiver o robô de outra pessoa, os dois ficam juntos.</li>
          </ol>
          <div className="row-inline"><button className="btn" disabled={busy} onClick={baixar}>{busy ? "Preparando…" : "⬇ Baixar o robô"}</button></div>
          <p className="hint" style={{ margin: 0 }}>O login do portal é o <b>seu</b>, cadastrado pelo dono no LicitaPro (Ajustes → Empresas e acessos, no seu nome). Sem ele, o seu robô não entra na sala.</p>
        </div>
      )}
      {lista === null && <div className="card empty">Carregando…</div>}
      {lista && !lista.length && <div className="card empty"><b>Nenhum computador ainda</b>Baixe o robô para começar.</div>}
      {pessoas.map((pe) => {
        const minhas = (lista || []).filter((s) => (s.pessoa || "") === pe);
        const meu = pe === eu || ctx.admin;
        return (
          <div className="card" key={pe || "-"}>
            <div className="card-h"><h2>{pe === eu ? "Meus computadores" : nomePessoa(ctx.equipe, pe)}</h2><small>{minhas.filter(ligadoAgora).length} ligado(s) de {minhas.length}</small></div>
            <div style={{ overflowX: "auto" }}>
              <table className="itab">
                <thead><tr><th>Computador</th><th>Situação</th><th>Último sinal</th><th></th></tr></thead>
                <tbody>
                  {minhas.map((s) => {
                    const on = ligadoAgora(s);
                    return (
                      <tr key={s.id}>
                        <td><b>{s.nome}</b>{s.principal && <span className="hint"> · principal</span>}<div className="hint">{s.maquina || ""}{s.versao ? ` · v${s.versao}` : ""}</div></td>
                        <td>
                          <b style={{ color: s.parado ? "#B91C1C" : on ? "#15803D" : "#64748B" }}>{s.parado ? "🛑 Parado" : on ? "● Ligado" : "○ Desligado"}</b>
                          {on && s.titular && <div className="hint">É daqui que {s.pessoa === eu ? "você participa" : "participa"}{s.no_portal ? " · 🔐 na sala agora" : ""}</div>}
                          {on && !s.titular && <div className="hint">Ligado, de reserva (outro computador dessa pessoa foi ligado depois)</div>}
                        </td>
                        <td className="hint">{dataHora(s.sinal_em)}{s.mensagem ? <div>{s.mensagem}</div> : null}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {meu && <button className="btn ghost sm" onClick={() => renomear(s)}>Renomear</button>}{" "}
                          <button className={`btn sm ${s.parado ? "" : "danger"}`} onClick={() => parar(s)}>{s.parado ? "▶ Religar" : "🛑 Parar"}</button>{" "}
                          {meu && !s.principal && <button className="btn ghost sm" onClick={() => remover(s)}>Remover</button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------- Meus processos (buscar no PCP e escolher) ----------
const hojeSP = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const diaSP = (iso) => (iso ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(iso)) : "");
export function abrirJanelaDisputa(id) {
  const url = new URL(location.href); url.hash = "disputa=" + id;
  const w = window.open(url.href, "arremate-" + id, "width=1280,height=860");
  if (!w) location.hash = "disputa=" + id; // bloqueador de janelas: abre aqui mesmo
}

export function MeusProcessos({ ctx }) {
  const [procs, setProcs] = useState(null);
  const [disp, setDisp] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [filtro, setFiltro] = useState("");
  const eu = ctx.email;
  const carregar = useCallback(async () => {
    const [{ data: ps }, { data: ds }] = await Promise.all([
      sb.from("processos").select("id,orgao,objeto,numero,pcp_codigo,portal,etapa,data_sessao,municipio").eq("portal", "pcp")
        .in("etapa", ["participar", "proposta", "disputa", "analise", "suspenso"]).gte("data_sessao", hojeSP() + "T00:00:00-03:00").order("data_sessao"),
      sb.from("robo_disputas").select("processo_id,pessoa,iniciada_em,modo"),
    ]);
    setProcs(ps || []); setDisp(ds || []);
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const buscar = async () => {
    setBusy(true); setMsg("");
    try {
      const r = await chamarRobo({ acao: "meus" }, "licita-sinc");
      const rs = r.resultados || [];
      const e = rs.find((x) => x.erro);
      const pelo = rs.find((x) => x.pelo_robo);
      const novos = rs.reduce((t, x) => t + ((x.novos || []).length || 0), 0);
      setMsg(e ? "⚠ " + e.erro : pelo ? `O robô (${pelo.pelo_robo}) está no portal com o seu login: a busca usa a sessão dele e chega em instantes.` : `Busca feita no PCP com o seu login: ${novos} processo(s) novo(s).`);
      await carregar();
    } catch (e) { setMsg("⚠ " + (e.message || String(e))); }
    setBusy(false);
  };

  const dd = (id) => disp.find((d) => d.processo_id === id);
  const f = filtro.trim().toLowerCase();
  const lista = (procs || []).filter((p) => !f || [p.orgao, p.objeto, p.numero, p.pcp_codigo, p.municipio].join(" ").toLowerCase().includes(f));
  return (
    <div className="stack">
      <div className="top"><div><h1>Meus processos</h1><p>Busque no Portal de Compras Públicas, com o <b>seu</b> login, os processos em que há proposta lançada. Escolha o que vai disputar: ele abre numa janela própria, onde você confere os itens, os valores mínimos e o intervalo de lances. Na hora da sessão, clique em <b>“▶ Iniciar a disputa”</b> e o robô faz o resto.</p></div></div>
      <div className="card form">
        <div className="row-inline">
          <button className="btn" disabled={busy} onClick={buscar}>{busy ? "Buscando no PCP…" : "🔎 Buscar meus processos no PCP"}</button>
          <input placeholder="Filtrar por órgão, número, cidade…" value={filtro} onChange={(e) => setFiltro(e.target.value)} style={{ flex: 1, minWidth: 180 }} />
        </div>
        {msg && <p className="hint" style={{ margin: 0 }}>{msg}</p>}
        <p className="hint" style={{ margin: 0 }}>A busca entra no portal uma vez com o seu login e sai. Se o seu robô já estiver na sala, ela usa a sessão dele (o mesmo login em dois lugares derruba a sessão).</p>
      </div>
      {procs === null && <div className="card empty">Carregando…</div>}
      {procs && !lista.length && <div className="card empty"><b>Nenhum processo com sessão de hoje em diante</b>Clique em “Buscar meus processos no PCP”.</div>}
      {!!lista.length && (
        <div className="card">
          <div style={{ overflowX: "auto" }}>
            <table className="itab">
              <thead><tr><th>Sessão</th><th>Processo</th><th>Situação</th><th></th></tr></thead>
              <tbody>
                {lista.map((p) => {
                  const d = dd(p.id);
                  const hoje = diaSP(p.data_sessao) === hojeSP();
                  return (
                    <tr key={p.id}>
                      <td style={{ whiteSpace: "nowrap" }}><b style={hoje ? { color: "#B91C1C" } : null}>{hoje ? "HOJE " : ""}{dataHora(p.data_sessao)}</b></td>
                      <td><b>{p.orgao}</b><div className="hint">{p.numero || ""}{p.pcp_codigo ? ` · PCP ${p.pcp_codigo}` : ""}{p.municipio ? ` · ${p.municipio}` : ""}</div>{p.objeto && <div className="hint" style={{ maxWidth: 520 }}>{String(p.objeto).slice(0, 160)}</div>}</td>
                      <td className="hint">{d && d.pessoa ? <>▶ {d.pessoa === eu ? "Você" : nomePessoa(ctx.equipe, d.pessoa)}{d.iniciada_em ? " · disputa iniciada" : ""}</> : "Não iniciada"}{d && d.modo === "lance" ? " · 🔴 lance real" : ""}</td>
                      <td><button className="btn sm" onClick={() => abrirJanelaDisputa(p.id)}>Abrir disputa ↗</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Métricas do robô (pedido do dono, 03/12/2026): ver se algo está fora do normal ----------
// Números vêm da função robo_metricas (banco); os limites de alerta ficam aqui.
const brl2 = (v) => Number(v || 0).toLocaleString("pt-BR");
function alertasDe(m, comps) {
  const a = [];
  const crit = (t, d) => a.push({ n: "🔴", t, d }); const aten = (t, d) => a.push({ n: "🟡", t, d });
  if (m.lances_abaixo_minimo) crit(`${m.lances_abaixo_minimo} lance(s) abaixo do valor mínimo`, "Nunca deveria acontecer. Pare o robô e me chame.");
  if (m.lances_sem_minimo) crit(`${m.lances_sem_minimo} lance(s) sem valor mínimo registrado`, "Nunca deveria acontecer. Pare o robô e me chame.");
  if (m.itens_acima_limite) crit(`${m.itens_acima_limite} item(ns) passaram do limite de lances`, "Confira o limite nas regras da disputa.");
  if (m.leitura_maior_intervalo_s > 30) crit(`Robô ficou ${m.leitura_maior_intervalo_s} s sem ler a disputa com item aberto`, "Internet, portal lento ou computador sobrecarregado: nesse tempo ele não reage aos lances.");
  else if (m.leitura_lenta) aten(`Leitura lenta em ${m.leitura_lenta} minuto(s) de disputa (intervalo acima de 10 s)`, `Maior intervalo: ${m.leitura_maior_intervalo_s} s. O normal é 3 a 5 s.`);
  if (m.sala_sem_leitura) aten(`Sala logada sem leitura em ${m.sala_sem_leitura} minuto(s)`, "Sem a sala, o robô não sabe quem está na frente e não cobre.");
  if (m.erros_sala) aten(`${m.erros_sala} erro(s) ao ler a sala logada`, "Veja os últimos erros abaixo.");
  if (m.lances_nao_enviados) aten(`${m.lances_nao_enviados} lance(s) decididos e não enviados`, "O portal recusou ou o robô teve dúvida e travou o item. Veja o registro.");
  if (m.lances_intervalo_curto) aten(`${m.lances_intervalo_curto} lance(s) com intervalo menor que o configurado`, "Confira o intervalo entre nossos lances.");
  if (m.login_captcha) aten(`${m.login_captcha} aviso(s) de login, sessão ou captcha`, "Captcha o robô não resolve: alguém precisa entrar no portal.");
  if ((m.reinicios || 0) - (m.atualizacoes || 0) > 3) aten(`Robô reiniciou ${m.reinicios - m.atualizacoes} vez(es) sem ser atualização`, "Computador desligando, falta de energia ou o robô caindo.");
  if (m.erros_portal > 3) aten(`${m.erros_portal} erro(s) do portal`, "Portal instável (ex.: erro 502).");
  if (m.erros_nuvem > 5) aten(`${m.erros_nuvem} falha(s) de contato com a nuvem`, "Internet do computador do robô instável.");
  (m.situacoes_novas || []).forEach((x) => aten(`Situação nova no portal: “${x}”`, "O robô espera nessa situação até aprendermos o que fazer nela."));
  const off = (comps || []).filter((s) => !ligadoAgora(s) && !s.parado);
  if ((comps || []).length && !(comps || []).some(ligadoAgora)) crit("Nenhum robô ligado agora", "Ligue o computador da empresa (o robô liga com o Windows).");
  else if (off.length) aten(`${off.length} computador(es) com o robô desligado`, off.map((s) => s.nome).join(", "));
  return a;
}

export function Metricas({ ctx }) {
  const [periodo, setPeriodo] = useState("hoje");
  const [m, setM] = useState(null);
  const [err, setErr] = useState("");
  const [comps] = useComputadores();
  const carregar = useCallback(async () => {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    if (periodo === "7") d.setDate(d.getDate() - 6);
    if (periodo === "30") d.setDate(d.getDate() - 29);
    const { data, error } = await sb.rpc("robo_metricas", { p_desde: d.toISOString() });
    if (error) setErr(error.message); else { setErr(""); setM(data); }
  }, [periodo]);
  useEffect(() => { carregar(); const t = ROBO_PAUSADO ? null : setInterval(carregar, 30000); return () => clearInterval(t); }, [carregar]);
  const al = m ? alertasDe(m, comps) : [];
  const Num = ({ v, t, cor }) => <div className="card" style={{ padding: 12, minWidth: 130, flex: 1 }}><div style={{ fontSize: 24, fontWeight: 700, color: cor || "inherit" }}>{v}</div><div className="hint">{t}</div></div>;
  const dec = (m && m.decisoes) || {};
  return (
    <div className="stack">
      <div className="top"><div><h1>Métricas do robô</h1><p>Mostra se o robô está funcionando normal: se lê a disputa no ritmo certo, se algum lance saiu fora das regras, erros do portal, da internet e do login. Atualiza a cada 30 s.</p></div></div>
      <div className="row-inline">
        {[["hoje", "Hoje"], ["7", "7 dias"], ["30", "30 dias"]].map(([k, t]) => <button key={k} className={`btn sm ${periodo === k ? "" : "ghost"}`} onClick={() => setPeriodo(k)}>{t}</button>)}
      </div>
      {err && <div className="banner err"><span>{err}</span></div>}
      {!m && !err && <div className="card empty">Carregando…</div>}
      {m && (
        <>
          <div className="card">
            <div className="card-h"><h2>{al.some((x) => x.n === "🔴") ? "🔴 Precisa de atenção agora" : al.length ? "🟡 Pontos para conferir" : "🟢 Tudo normal"}</h2></div>
            {!al.length && <p className="hint" style={{ margin: 0 }}>Nenhum sinal fora do normal no período.</p>}
            {al.map((x, i) => <div key={i} style={{ padding: "6px 0", borderTop: i ? "1px solid #E5E7EB" : 0 }}><b>{x.n} {x.t}</b><div className="hint">{x.d}</div></div>)}
          </div>
          <div className="card"><div className="card-h"><h2>Lances</h2><small>Travas que nunca podem falhar ficam em vermelho se aparecerem</small></div>
            <div className="row-inline" style={{ flexWrap: "wrap", alignItems: "stretch" }}>
              <Num v={brl2(m.lances)} t="lances enviados" />
              <Num v={brl2(dec.daria_lance)} t="vezes que daria lance (item não liberado)" />
              <Num v={brl2(m.lances_nao_enviados)} t="decididos e não enviados" cor={m.lances_nao_enviados ? "#B45309" : null} />
              <Num v={brl2(m.lances_abaixo_minimo)} t="abaixo do mínimo (tem que ser 0)" cor={m.lances_abaixo_minimo ? "#B91C1C" : "#15803D"} />
              <Num v={brl2(m.itens_acima_limite)} t="itens acima do limite de lances" cor={m.itens_acima_limite ? "#B91C1C" : "#15803D"} />
            </div>
          </div>
          <div className="card"><div className="card-h"><h2>Leitura da disputa</h2><small>Com item aberto, o normal é ler a cada 3 a 5 s</small></div>
            <div className="row-inline" style={{ flexWrap: "wrap", alignItems: "stretch" }}>
              <Num v={brl2(m.leitura_minutos_em_lances)} t="minutos de disputa acompanhados" />
              <Num v={brl2(m.leitura_por_minuto)} t="leituras por minuto (média)" />
              <Num v={`${m.leitura_maior_intervalo_s || 0} s`} t="maior intervalo sem ler" cor={m.leitura_maior_intervalo_s > 30 ? "#B91C1C" : m.leitura_maior_intervalo_s > 10 ? "#B45309" : "#15803D"} />
              <Num v={brl2(m.sala_sem_leitura)} t="minutos sem ler a sala logada" cor={m.sala_sem_leitura ? "#B45309" : null} />
            </div>
            {!m.leitura_minutos && <p className="hint" style={{ margin: "8px 0 0" }}>Ainda sem medição no período: o robô v13 passa a medir a leitura a cada minuto durante as sessões.</p>}
          </div>
          <div className="card"><div className="card-h"><h2>Robô e conexões</h2></div>
            <div className="row-inline" style={{ flexWrap: "wrap", alignItems: "stretch" }}>
              <Num v={brl2(m.reinicios)} t={`vezes que ligou (${brl2(m.atualizacoes)} por atualização)`} />
              <Num v={brl2(m.erros_portal)} t="erros do portal" />
              <Num v={brl2(m.erros_nuvem)} t="falhas de contato com a nuvem" />
              <Num v={brl2(m.login_captcha)} t="avisos de login/sessão/captcha" />
            </div>
          </div>
          <div className="card"><div className="card-h"><h2>Por que o robô não deu lance</h2><small>As decisões “parar” mais comuns</small></div>
            {(m.motivos_parar || []).map((x, i) => <div key={i} className="row-inline" style={{ justifyContent: "space-between" }}><span>{x.motivo.replace(/R\$ N/g, "R$ …")}</span><b>{brl2(x.n)}</b></div>)}
            {!(m.motivos_parar || []).length && <p className="hint" style={{ margin: 0 }}>Nada no período.</p>}
          </div>
          {!!(m.processos || []).length && (
            <div className="card"><div className="card-h"><h2>Por processo</h2></div>
              <div style={{ overflowX: "auto" }}><table className="itab"><thead><tr><th>Processo</th><th>Itens lidos</th><th>Lances</th><th>Daria lance</th><th>Não enviados</th><th>Erros</th><th>Período</th></tr></thead>
                <tbody>{m.processos.map((p) => <tr key={p.id}><td><b>{p.orgao}</b> {p.numero}</td><td>{p.itens_lidos}</td><td>{p.lances}</td><td>{p.daria}</td><td>{p.nao_enviados}</td><td>{p.erros}</td><td className="hint">{dataHora(p.de)} – {dataHora(p.ate)}</td></tr>)}</tbody></table></div>
            </div>
          )}
          <div className="card"><div className="card-h"><h2>Últimos erros e avisos</h2></div>
            {(m.ultimos_erros || []).map((x, i) => <div key={i} className="hint" style={{ padding: "3px 0" }}><b>{dataHora(x.em)}</b> · {x.tipo === "erro" ? "❌" : "⚠"} {x.motivo}</div>)}
            {!(m.ultimos_erros || []).length && <p className="hint" style={{ margin: 0 }}>Nenhum.</p>}
          </div>
        </>
      )}
    </div>
  );
}
