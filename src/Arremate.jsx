// =====================================================================
// Arremate Auraxis · robô de lances (app separado do LicitaPro, mesmo login e mesmo banco)
// Pedido do dono (03/12/2026): "Meus processos" busca no PCP (com o login de quem clicou) os processos com proposta;
// escolher um abre a janela da disputa dele; ali se configura tudo e, na hora, "▶ Iniciar a disputa" liga o robô
// DESTE computador (link arremate://, registrado pelo INSTALAR.bat). O robô só para no "⏹ Parar a disputa".
// Tudo fica na nuvem (banco): processos, valores mínimos, regras, registro. O computador só roda o programa.
// =====================================================================
import React, { useState, useEffect, useCallback } from "react";
import { zipSync, strToU8 } from "fflate";
import { sb, chamarRobo } from "./util.js";

const URL_ROBO = "https://ginvqrnyvtpmorgvtcun.supabase.co/functions/v1/licita-robo";
// Arquivos do programa (pasta robo-lances do site). main.js e portal.js se atualizam sozinhos depois pela nuvem.
const ARQUIVOS = ["main.js", "portal.js", "cerebro.js", "proposta.js", "juntar-config.js", "package.json", "package-lock.json",
  "INSTALAR.bat", "INICIAR.bat", "LIGAR.bat", "PARAR.bat", "TESTE-LOGIN.bat", "VER-LOG.bat", "REMOVER-INICIO-AUTOMATICO.bat", "ROBO-OCULTO.vbs", "ABRIR.vbs", "LEIA-ME.txt"];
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
  useEffect(() => { carregar(); const t = setInterval(carregar, 5000); return () => clearInterval(t); }, [carregar]);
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
      <div className="top"><div><h1>Computadores com o robô</h1><p>Baixe o robô em <b>quantos computadores quiser</b> (casa, empresa…). Na hora da sessão, clique em <b>“▶ Iniciar a disputa”</b> no computador de onde vai participar: é por ele que o robô entra na sala com o seu login (se iniciar em outro computador depois, o último assume). O robô só para quando você clicar em <b>“⏹ Parar a disputa”</b>. Os processos você prepara aqui a qualquer hora, sem o robô.</p></div></div>
      <div className="banner info"><span>☁️ Tudo fica guardado na nuvem: processos, valores mínimos, regras e o registro dos lances. Se um computador quebrar, é só baixar o robô em outro: nada se perde.</span></div>
      {podeRobo && !ctx.celular && (
        <div className="card form">
          <div className="card-h" style={{ marginBottom: 0 }}><h2>Baixar o robô para um computador</h2></div>
          <ol className="hint" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Clique em <b>Baixar o robô</b> (o arquivo já vai com a chave do seu robô).</li>
            <li>Leve o arquivo para o computador (pendrive ou AnyDesk). <b>Não mande por WhatsApp nem e-mail</b>: ele tem a sua chave.</li>
            <li>Extraia e dê dois cliques em <b>robo-lances\INSTALAR.bat</b>. Pronto: não precisa ligar nada. O robô liga sozinho quando você clicar em <b>“▶ Iniciar a disputa”</b> neste computador (na primeira vez o navegador pergunta se pode abrir o Arremate: marque “sempre permitir” e confirme). Se o computador já tiver o robô de outra pessoa, os dois ficam juntos.</li>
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
                          {on && !s.titular && <div className="hint">Ligado, mas a disputa foi iniciada em outro computador</div>}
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
