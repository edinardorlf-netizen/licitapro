// =====================================================================
// Arremate Auraxis · robô de lances (app separado do LicitaPro, mesmo login e mesmo banco)
// Pedido do dono (03/12/2026): cada pessoa baixa o robô no computador que quiser (casa, empresa…),
// todos ficam ligados e nenhum derruba o outro. A pessoa participa de qualquer computador: "Participar deste
// computador" no processo faz o robô DESTE computador entrar na sala (só ele, porque o mesmo login em dois lugares
// derruba a sessão do PCP). Sem ninguém participando, o robô não entra no portal: só acompanha os dados públicos.
// Tudo fica na nuvem (banco): processos, valores mínimos, regras, registro. O computador só roda o programa.
// =====================================================================
import React, { useState, useEffect, useCallback } from "react";
import { zipSync, strToU8 } from "fflate";
import { sb } from "./util.js";

const URL_ROBO = "https://ginvqrnyvtpmorgvtcun.supabase.co/functions/v1/licita-robo";
// Arquivos do programa (pasta robo-lances do site). main.js e portal.js se atualizam sozinhos depois pela nuvem.
const ARQUIVOS = ["main.js", "portal.js", "cerebro.js", "proposta.js", "juntar-config.js", "package.json", "package-lock.json",
  "INSTALAR.bat", "INICIAR.bat", "LIGAR.bat", "PARAR.bat", "TESTE-LOGIN.bat", "VER-LOG.bat", "REMOVER-INICIO-AUTOMATICO.bat", "ROBO-OCULTO.vbs", "LEIA-ME.txt"];
const ONLINE_MS = 30000;

const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
export const ligadoAgora = (s) => !!s && !s.parado && s.status !== "desligado" && !!s.sinal_em && Date.now() - Date.parse(s.sinal_em) < ONLINE_MS;

// Lista dos computadores (robo_estacoes) com atualização a cada 5 s
export function useComputadores() {
  const [lista, setLista] = useState(null);
  const carregar = useCallback(async () => {
    const { data, error } = await sb.from("robo_estacoes").select("id,nome,pessoa,principal,versao,sinal_em,status,mensagem,maquina,parado,titular,no_portal,criado_em").order("criado_em");
    if (!error) setLista(data || []);
  }, []);
  useEffect(() => { carregar(); const t = setInterval(carregar, 5000); return () => clearInterval(t); }, [carregar]);
  return [lista, carregar];
}

// Qual dos computadores é este (guardado no navegador ao baixar o robô ou ao marcar "É este computador")
const CHAVE_LOCAL = "arremate.computador";
export const computadorLocal = () => { try { return localStorage.getItem(CHAVE_LOCAL) || ""; } catch (e) { return ""; } };
const marcarLocal = (id) => { try { localStorage.setItem(CHAVE_LOCAL, id); } catch (e) { /* sem armazenamento */ } };

export const nomePessoa = (equipe, email) => {
  const p = (equipe || []).find((x) => x.email === email);
  return p ? p.nome : email ? String(email).split(".")[0] : "dono da conta";
};

async function montarZip(chave, nome) {
  const base = new URL("robo-lances/", location.href).href;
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
      // O novo computador costuma ser este: o navegador guarda para o botão "Participar deste computador"
      const { data: novos } = await sb.from("robo_estacoes").select("id").eq("pessoa", eu).order("criado_em", { ascending: false }).limit(1);
      if (novos && novos[0]) marcarLocal(novos[0].id);
      ctx.notify("Robô baixado. Leve o arquivo para o computador, extraia e dê dois cliques em INSTALAR.bat.");
      carregar();
    } catch (e) { ctx.notify(e.message || String(e)); }
    setBusy(false);
  };
  const [local, setLocal] = useState(computadorLocal());
  const ehEste = (s) => { marcarLocal(s.id); setLocal(s.id); ctx.notify(`Este navegador está no computador "${s.nome}".`); };
  const renomear = async (s) => { const n = prompt("Novo nome:", s.nome); if (n && erroOu(await sb.rpc("robo_renomear_computador", { p_estacao: s.id, p_nome: n }))) carregar(); };
  const remover = async (s) => {
    if (!confirm(`Remover "${s.nome}"? A chave desse computador para de funcionar na hora (o robô dele fica sem processos).`)) return;
    if (erroOu(await sb.rpc("robo_remover_estacao", { p_estacao: s.id }))) carregar();
  };
  const parar = async (s) => {
    if (!s.parado && !confirm(`Parar o robô de "${s.nome}"? Se outro computador dessa pessoa estiver ligado, ele assume os processos em que ela participa. Para parar os lances de vez, use 🛑 Parar robô em Lances ao vivo.`)) return;
    if (erroOu(await sb.from("robo_estacoes").update({ parado: !s.parado, atualizado_por: eu }).eq("id", s.id))) carregar(); };

  const pessoas = [...new Set((lista || []).map((s) => s.pessoa || ""))].sort((a, b) => (a === eu ? -1 : b === eu ? 1 : a.localeCompare(b)));
  return (
    <div className="stack">
      <div className="top"><div><h1>Computadores com o robô</h1><p>Baixe o robô em <b>quantos computadores quiser</b> (casa, empresa…) e participe de qualquer um: no processo, <b>“▶ Participar deste computador”</b>. O robô só entra no portal com o seu login quando você participa, e só por um computador de cada vez (o mesmo login em dois lugares derruba a sessão). Sem ninguém participando, ele só acompanha os dados públicos.</p></div></div>
      <div className="banner info"><span>☁️ Tudo fica guardado na nuvem: processos, valores mínimos, regras e o registro dos lances. Se um computador quebrar, é só baixar o robô em outro: nada se perde.</span></div>
      {podeRobo && !ctx.celular && (
        <div className="card form">
          <div className="card-h" style={{ marginBottom: 0 }}><h2>Baixar o robô para um computador</h2></div>
          <ol className="hint" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Clique em <b>Baixar o robô</b> (o arquivo já vai com a chave do seu robô).</li>
            <li>Leve o arquivo para o computador (pendrive ou AnyDesk). <b>Não mande por WhatsApp nem e-mail</b>: ele tem a sua chave.</li>
            <li>Extraia e dê dois cliques em <b>robo-lances\INSTALAR.bat</b>. Se o computador já tiver o robô de outra pessoa, os dois ficam juntos, cada um com o seu navegador.</li>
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
                        <td><b>{s.nome}</b>{s.id === local && <span className="hint"> · 📍 este computador</span>}{s.principal && <span className="hint"> · principal</span>}<div className="hint">{s.maquina || ""}{s.versao ? ` · v${s.versao}` : ""}</div></td>
                        <td>
                          <b style={{ color: s.parado ? "#B91C1C" : on ? "#15803D" : "#64748B" }}>{s.parado ? "🛑 Parado" : on ? "● Ligado" : "○ Desligado"}</b>
                          {on && s.no_portal && <div className="hint">🔐 No portal agora (sala de disputa)</div>}
                          {on && !s.no_portal && <div className="hint">Fora do portal (só acompanha)</div>}
                        </td>
                        <td className="hint">{dataHora(s.sinal_em)}{s.mensagem ? <div>{s.mensagem}</div> : null}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {s.pessoa === eu && s.id !== local && <button className="btn ghost sm" onClick={() => ehEste(s)} title="Marque no navegador do computador onde este robô está instalado">📍 É este computador</button>}{" "}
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
