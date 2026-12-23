// =====================================================================
// LicitaPro · robô de lances AO VIVO
// Mostra o robô local (pasta robo-lances) acompanhando as disputas reais:
// o que ele faria em cada item, com horário e motivo, e os erros.
// Botões: Parar tudo, Parar por processo, Parar por item, ligar/desligar processos,
// valor mínimo (piso) digitado à mão e "Preencher proposta no portal".
// Lance real (03/12/2026, autorização do dono): só o dono liga, por processo ("🔴 Ligar lance real", digitando
// LANCE REAL) e item a item ("Lance real" na tabela, só com valor mínimo) — funções robo_lance_real/robo_liberar_item.
// Sem isso o robô só observa.
// =====================================================================
import React, { useState, useEffect, useRef, useCallback } from "react";
import { sb, brl, parseNum, fmtIn, ROBO_PAUSADO } from "./util.js";
import { todas } from "./dados.js";
import { ESTRATEGIAS, CONFIG_PADRAO, margemDoItem, tetoMargem } from "./robo.js";
import MargemPreferencia from "./MargemPreferencia.jsx";
import { useComputadores, ligadoAgora, nomePessoa } from "./Arremate.jsx";

const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "");
const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const COR = { erro: "#B91C1C", aviso: "#B45309", chat: "#7C3AED", proposta: "#1D4ED8", status: "#475569", lance: "#DC2626" };
const ACAO = { daria_lance: { t: "Daria lance", c: "#15803D" }, vai_lancar: { t: "🔴 Lançando", c: "#DC2626" }, lance: { t: "🔴 Lance enviado", c: "#DC2626" }, nao_enviado: { t: "Lance não enviado", c: "#B45309" }, esperar: { t: "Esperar", c: "#475569" }, parar: { t: "Parado", c: "#B91C1C" } };

function bip(forte) {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(); const g = ac.createGain();
    o.frequency.value = forte ? 880 : 660; o.connect(g); g.connect(ac.destination);
    g.gain.setValueAtTime(0.15, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.5);
    o.start(); o.stop(ac.currentTime + 0.5);
  } catch { /* sem som */ }
}

// foco: janela de UM processo (Arremate, "Meus processos" → abrir), em qualquer dia: configura antes e inicia no dia.
export default function RoboAoVivo({ ctx, foco = null }) {
  const [estado, setEstado] = useState(null);
  const [disputas, setDisputas] = useState([]);
  const [rItens, setRItens] = useState([]);
  const [itens, setItens] = useState([]);
  const [eventos, setEventos] = useState([]);
  const [pedidos, setPedidos] = useState([]);
  const [novo, setNovo] = useState("");
  const [som, setSom] = useState(true);
  const [preparar, setPreparar] = useState("");
  const [abertos, setAbertos] = useState({});
  const [verTodos, setVerTodos] = useState({}); // por processo: mostrar todos os itens (padrão: só os com lance aberto)
  const ultimoId = useRef(0);
  const somRef = useRef(som); somRef.current = som;
  const pode = ctx.pode;
  const [comps] = useComputadores();

  const carregar = useCallback(async () => {
    const [e, d, pe] = await Promise.all([
      sb.from("robo_estado").select("*").eq("id", "pcp").maybeSingle(),
      sb.from("robo_disputas").select("*").order("criado_em"),
      sb.from("robo_pedidos").select("*").order("criado_em", { ascending: false }).limit(20),
    ]);
    if (e.error) return;
    setEstado(e.data); setDisputas(d.data || []); setPedidos(pe.data || []);
    // Só o que é do robô hoje (03/12/2026, pedido do dono): processos ligados à mão ou com sessão hoje / em disputa,
    // e deles só os itens que vão ser disputados ("Vamos disputar" ou colocados no robô). Nada dos outros processos.
    const lig = (d.data || []).filter((x) => x.ligado);
    let ids = foco ? [foco] : lig.filter((x) => x.criado_por !== "automático").map((x) => x.processo_id);
    const autos = lig.filter((x) => x.criado_por === "automático").map((x) => x.processo_id);
    if (autos.length && !foco) {
      const diaSP = (v) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(v));
      const hoje = diaSP(Date.now());
      const { data: ps } = await sb.from("processos").select("id,data_sessao,etapa").in("id", autos);
      ids = ids.concat((ps || []).filter((p) => p.etapa === "disputa" || (p.data_sessao && diaSP(p.data_sessao) === hoje)).map((p) => p.id));
    }
    if (!ids.length) { setRItens([]); setItens([]); }
    else {
      try {
        const CAMPOS = "id,processo_id,numero,descricao,quantidade,unidade,valor_ref,valor_minimo,piso_sugerido,melhor_lance,participar,preco_unit,participacao";
        const [ri, disputar] = await Promise.all([
          todas(() => sb.from("robo_itens").select("*").in("processo_id", ids).order("processo_id").order("numero")),
          todas(() => sb.from("itens").select(CAMPOS).in("processo_id", ids).eq("participar", true).order("processo_id").order("numero")),
        ]);
        // Itens postos no robô à mão sem "Vamos disputar": busca só esses números
        const tem = new Set(disputar.map((i) => `${i.processo_id}:${i.numero}`));
        const extras = [];
        for (const pid of ids) {
          const nums = ri.filter((r) => r.processo_id === pid && !tem.has(`${pid}:${r.numero}`)).map((r) => r.numero);
          if (nums.length) { const { data } = await sb.from("itens").select(CAMPOS).eq("processo_id", pid).in("numero", nums); extras.push(...(data || [])); }
        }
        setRItens(ri); setItens([...disputar, ...extras]);
      } catch { /* mantém o que já estava na tela */ }
    }
    // Eventos novos desde o último lido
    let q = sb.from("robo_eventos").select("*").neq("tipo", "leitura").order("id", { ascending: false }).limit(300);
    if (ultimoId.current) q = q.gt("id", ultimoId.current);
    const { data: ev } = await q;
    if (ev && ev.length) {
      if (ultimoId.current && somRef.current && ev.some((x) => x.tipo === "erro" || x.tipo === "chat" || x.acao === "daria_lance")) bip(ev.some((x) => x.tipo === "erro" || x.tipo === "chat"));
      ultimoId.current = ev[0].id;
      setEventos((l) => [...ev, ...l].slice(0, 1500));
    }
  }, []);

  useEffect(() => { carregar(); const t = ROBO_PAUSADO ? null : setInterval(carregar, 3000); return () => clearInterval(t); }, [carregar]);
  // Janela do processo: garante que ele está no robô (sem ninguém participando ainda) com os itens "Vamos disputar"
  useEffect(() => {
    if (!foco) return;
    (async () => {
      const { data: ja } = await sb.from("robo_disputas").select("processo_id").eq("processo_id", foco).maybeSingle();
      if (!ja) await sb.rpc("robo_escolher", { p_processo: foco, p_pessoa: null });
      const { data: meus } = await sb.from("itens").select("numero").eq("processo_id", foco).eq("participar", true);
      if (meus && meus.length) await sb.from("robo_itens").upsert(meus.map((i) => ({ processo_id: foco, numero: i.numero })), { onConflict: "processo_id,numero", ignoreDuplicates: true });
      carregar();
    })();
  }, [foco]);
  // Itens com preço por processo (mesma regra do robô para entrar no dia)
  const [resumo, setResumo] = useState({});
  useEffect(() => {
    const f = () => sb.rpc("resumo_propostas").then(({ data }) => { if (data) setResumo(Object.fromEntries(data.map((r) => [r.processo_id, r]))); });
    f(); const t = ROBO_PAUSADO ? null : setInterval(f, 30000); return () => clearInterval(t);
  }, []);

  const quem = ctx.email || null;
  // Arremate (pedido do dono, 03/12/2026): tudo se prepara sem o robô; no dia, "⚡ Ligar lances automáticos" no processo
  // põe o processo no nome de quem clicou. O robô dessa pessoa entra na sala pelo computador em que ela LIGOU o robô
  // por último (atalho "Arremate - LIGAR robo"). Sem lances automáticos ligados, o robô não entra na sala (só acompanha).
  const donoDe = (d) => d.pessoa || null;
  const meusComps = (comps || []).filter((s) => s.pessoa === quem);
  // "▶ Iniciar a disputa" (decisão do dono, 03/12/2026): o robô fica ligado no computador da empresa (liga com o Windows).
  // O botão só avisa a nuvem (robo_iniciar_disputa); o robô dessa pessoa que já está ligado entra na sala em segundos.
  // Pode clicar de qualquer computador ou celular: nada precisa ser instalado onde se clica.
  const iniciarDisputa = async (d) => {
    const rob = titularDe(quem);
    if (!rob && !confirm("O seu robô não está ligado agora (computador da empresa desligado ou sem internet). Iniciar mesmo assim? Ele entra na sala assim que ligar.")) return;
    if (!erroOu(await sb.rpc("robo_iniciar_disputa", { p_processo: d.processo_id }))) return;
    ctx.notify(rob ? `Disputa iniciada: o robô de "${rob.nome}" está entrando na sala.` : "Disputa iniciada: o robô entra na sala quando o computador ligar.");
    carregar();
  };
  const pararDisputa = async (d) => {
    if (!confirm("Parar a disputa? O robô sai da sala deste processo e para de dar lances (ele continua ligado para as próximas).")) return;
    if (erroOu(await sb.rpc("robo_escolher", { p_processo: d.processo_id, p_pessoa: null }))) { ctx.notify("Disputa parada."); carregar(); }
  };
  const titularDe = (pessoa) => (comps || []).find((s) => s.pessoa === pessoa && s.titular && ligadoAgora(s));
  const compLigados = (comps || []).filter(ligadoAgora);
  const online = compLigados.length > 0;
  const escolher = async (pid, pessoa) => { if (erroOu(await sb.rpc("robo_escolher", { p_processo: pid, p_pessoa: pessoa }))) { ctx.notify(pessoa ? `Processo com ${nomePessoa(ctx.equipe, pessoa)}.` : "Processo solto (fica com o dono da conta)."); carregar(); } };

  const erroOu = (r) => { if (r.error) ctx.notify(r.error.message); return !r.error; };
  const pararTudo = async () => { if (erroOu(await sb.from("robo_estado").update({ parado_geral: !estado?.parado_geral, atualizado_por: quem }).eq("id", "pcp"))) carregar(); };
  const ligar = async () => {
    if (!novo) return;
    // Ligar = acompanhar; para entrar na sala com login, alguém clica "Participar deste computador"
    if (!erroOu(await sb.rpc("robo_escolher", { p_processo: novo, p_pessoa: null }))) return;
    // Itens "Vamos disputar" entram sozinhos no robô
    const { data: meus } = await sb.from("itens").select("numero").eq("processo_id", novo).eq("participar", true);
    if (meus && meus.length) await sb.from("robo_itens").upsert(meus.map((i) => ({ processo_id: novo, numero: i.numero })), { onConflict: "processo_id,numero", ignoreDuplicates: true });
    setNovo(""); carregar();
    ctx.notify(meus && meus.length ? `Processo ligado no robô (só observar) com ${meus.length} item(ns) “Vamos disputar”.` : "Processo ligado, mas nenhum item está marcado como “Vamos disputar”.");
  };
  const mudarDisputa = async (pid, patch) => { if (erroOu(await sb.from("robo_disputas").update({ ...patch, atualizado_em: new Date().toISOString() }).eq("processo_id", pid))) carregar(); };
  // Desliga (não apaga): assim o robô não liga de novo sozinho um processo que a equipe tirou.
  const tirar = async (pid) => { if (!confirm("Tirar este processo do robô? Ele para de acompanhar até alguém ligar de novo.")) return; mudarDisputa(pid, { ligado: false }); };
  const mudarItem = async (pid, numero, patch) => {
    const r = await sb.from("robo_itens").update({ ...patch, atualizado_em: new Date().toISOString() }).eq("processo_id", pid).eq("numero", numero);
    if (erroOu(r)) carregar();
  };
  // Lance real: o dono, ou quem tem a permissão "Lance real" (Auraxis libera) nos processos no nome dela (o banco confere).
  const temLance = ctx.admin || ctx.perm("robo_lance");
  const podeLance = (d) => ctx.admin || (ctx.perm("robo_lance") && d.pessoa === quem);
  const lanceReal = async (d, ligar) => {
    if (ligar) {
      const t = prompt("LANCE REAL: o robô vai enviar lances de verdade no portal, neste processo, nos itens que você liberar (nunca abaixo do valor mínimo).\nO regulamento do Portal de Compras Públicas proíbe robô sem autorização da ECUSTOMIZE: o risco é da empresa.\n\nPara ligar, digite LANCE REAL:");
      if (t == null) return;
      if (erroOu(await sb.rpc("robo_lance_real", { p_processo: d.processo_id, p_ligar: true, p_confirmacao: t }))) { ctx.notify("Lance real ligado. Agora libere item a item na coluna “Lance real”."); carregar(); }
    } else if (erroOu(await sb.rpc("robo_lance_real", { p_processo: d.processo_id, p_ligar: false }))) { ctx.notify("Lance real desligado: o robô volta a só observar."); carregar(); }
  };
  // "🔴 Iniciar disputa" (pedido do dono, 03/12/2026; antes "Iniciar valendo"): num clique só, inicia a disputa, liga o lance real e libera
  // todos os itens "Vamos disputar" que têm valor mínimo. Item sem mínimo fica fora (o robô nunca lança sem ele).
  const iniciarValendo = async (d) => {
    const { data: its, error } = await sb.from("itens").select("numero,valor_minimo").eq("processo_id", d.processo_id).eq("participar", true).order("numero");
    if (error) return ctx.notify(error.message);
    const com = (its || []).filter((i) => Number(i.valor_minimo) > 0), sem = (its || []).length - com.length;
    if (!com.length) return ctx.notify("Nenhum item “Vamos disputar” com valor mínimo: defina os mínimos antes de iniciar a disputa.");
    const t = prompt(`INICIAR DISPUTA (lance real): o robô vai dar lances DE VERDADE no portal em ${com.length} item(ns) (${com.map((i) => i.numero).join(", ")}), nunca abaixo do valor mínimo de cada um.${sem ? `
${sem} item(ns) sem valor mínimo ficam de fora.` : ""}
O regulamento do Portal de Compras Públicas proíbe robô sem autorização da ECUSTOMIZE: o risco é da empresa.

Para confirmar, digite LANCE REAL:`);
    if (t == null) return;
    if (!erroOu(await sb.rpc("robo_iniciar_disputa", { p_processo: d.processo_id }))) return;
    if (!erroOu(await sb.rpc("robo_lance_real", { p_processo: d.processo_id, p_ligar: true, p_confirmacao: t }))) { ctx.notify("A disputa foi iniciada, mas SÓ OBSERVANDO: o lance real não ligou (veja o aviso acima)."); carregar(); return; }
    let ok = 0;
    for (const i of com) if (erroOu(await sb.rpc("robo_liberar_item", { p_processo: d.processo_id, p_numero: i.numero, p_liberar: true }))) ok++;
    ctx.notify(`Disputa iniciada com lance real em ${ok} item(ns). Para parar na hora: 🛑 Parar processo.`);
    carregar();
  };
  const liberarItem = async (pid, numero, liberar) => {
    if (erroOu(await sb.rpc("robo_liberar_item", { p_processo: pid, p_numero: numero, p_liberar: liberar }))) carregar();
  };
  const salvarPiso = async (it, texto) => {
    const v = parseNum(texto);
    const novoPiso = v && v > 0 ? v : null;
    if ((novoPiso ?? null) === (it.valor_minimo != null ? Number(it.valor_minimo) : null)) return;
    if (erroOu(await sb.from("itens").update({ valor_minimo: novoPiso, piso_por: quem, piso_em: new Date().toISOString() }).eq("id", it.id))) carregar();
  };
  const todosItens = async (pid) => {
    const { data, error } = await sb.from("itens").select("numero").eq("processo_id", pid);
    if (error) return ctx.notify(error.message);
    if (!data || !data.length) return ctx.notify("Esse processo ainda não tem itens carregados.");
    if (erroOu(await sb.from("robo_itens").upsert(data.map((i) => ({ processo_id: pid, numero: i.numero })), { onConflict: "processo_id,numero", ignoreDuplicates: true }))) { ctx.notify(`${data.length} item(ns) no robô. Sem valor mínimo, ele só observa.`); carregar(); }
  };
  const preencher = async (pid) => {
    if (!disputas.find((x) => x.processo_id === pid)?.pessoa) return ctx.notify("Antes, clique em “▶ Iniciar a disputa”: é o robô de quem inicia que entra no portal e preenche.");
    if (!confirm("O robô vai digitar preço, marca e Anvisa da cotação na tela de proposta aberta na janela dele.\nEle NÃO salva nem envia: você confere e envia.\n\nA tela de cadastro da proposta já está aberta no Edge do robô?")) return;
    if (erroOu(await sb.from("robo_pedidos").insert({ processo_id: pid, tipo: "proposta", criado_por: quem }))) { ctx.notify("Pedido enviado ao robô."); carregar(); }
  };

  const procs = ctx.procs || [];
  const nomeProc = (pid) => { const p = procs.find((x) => x.id === pid); return p ? `${p.orgao || ""}${p.numero ? ` · ${p.numero}` : ""}` : "Processo"; };
  const ligados = new Set(disputas.filter((d) => d.ligado).map((d) => d.processo_id));
  const sessao = (pid) => procs.find((x) => x.id === pid)?.data_sessao || "9999";
  // Etapa de lances (igual ao robô, função licita-robo): entram sozinhos só os processos com sessão HOJE
  // (ou sessão aberta, etapa "disputa") e com item cotado (com preço). Os ligados à mão ficam sempre.
  const hojeSP = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const diaSP = (iso) => (iso ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(iso)) : null);
  const doDia = (p) => !!p && (diaSP(p.data_sessao) === hojeSP || p.etapa === "disputa");
  const cotados = (pid) => (resumo[pid]?.cotados || 0);
  // O robô é só para os lances do DIA (03/12/2026, pedido do dono): aqui ficam só as sessões de hoje
  // (ou a disputa que começou ontem e ainda está aberta). O que vem depois dos lances é na aba Acompanhamento.
  const ontem = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(Date.now() - 864e5));
  const aindaNao = (p) => !!p && (diaSP(p.data_sessao) === hojeSP || (p.etapa === "disputa" && diaSP(p.data_sessao) >= ontem && diaSP(p.data_sessao) <= hojeSP));
  const lista = foco ? disputas.filter((d) => d.processo_id === foco) : disputas.filter((d) => d.ligado && aindaNao(procs.find((x) => x.id === d.processo_id)) && (d.criado_por !== "automático" || (doDia(procs.find((x) => x.id === d.processo_id)) && cotados(d.processo_id) > 0)))
    .sort((a, b) => String(sessao(a.processo_id)).localeCompare(String(sessao(b.processo_id))));
  const perto = (pid) => { const t = Date.parse(sessao(pid)); return Number.isFinite(t) && t - Date.now() < 36 * 3600e3 && Date.now() - t < 3 * 24 * 3600e3; };
  // Licitar Digital (09/12/2026, decisão do dono): entra também, só observando (lance real só no PCP).
  const portalRobo = (p) => p.portal === "pcp" || p.portal === "licitar";
  const candidatos = procs.filter((p) => portalRobo(p) && !ligados.has(p.id) && aindaNao(p))
    .sort((a, b) => String(a.data_sessao || "9").localeCompare(String(b.data_sessao || "9")));
  const ultimaDecisao = (pid, n) => eventos.find((e) => e.processo_id === pid && e.numero === n && (e.tipo === "decisao" || e.tipo === "lance"));
  // Última leitura da sala do item (fase, melhor lance, posição): vem das decisões, não do evento de lance enviado
  const ultimaLeitura = (pid, n) => eventos.find((e) => e.processo_id === pid && e.numero === n && e.tipo === "decisao" && e.dados && e.dados.situacao !== undefined);
  // Próximas sessões (7 dias) do Portal: o que vai entrar no robô no dia e o que ainda falta
  const naLista = new Set(lista.map((d) => d.processo_id));
  const proximas = procs.filter((p) => portalRobo(p) && !naLista.has(p.id) && ["analise", "participar", "proposta", "suspenso"].includes(p.etapa)
    && p.data_sessao && Date.parse(p.data_sessao) > Date.now() - 3600e3 && Date.parse(p.data_sessao) < Date.now() + 10 * 24 * 3600e3)
    .sort((a, b) => String(a.data_sessao).localeCompare(String(b.data_sessao)));

  // Regras da disputa: mesmo quadro do simulador (editável por quem altera, no computador)
  const editaRegras = pode && !ctx.celular;
  const regra = (conf, setConf, k) => (editaRegras ? (
    <div className="row-inline" style={{ gap: 6, flexWrap: "nowrap" }}>
      <input key={`${k}-${conf[k].valor}`} className="input num mini" defaultValue={fmtIn(conf[k].valor)} onBlur={(e) => setConf(k, { ...conf[k], valor: parseNum(e.target.value) || 0 })} />
      <select className="input mini" style={{ width: 70 }} value={conf[k].tipo} onChange={(e) => setConf(k, { ...conf[k], tipo: e.target.value })}><option value="valor">R$</option><option value="pct">%</option></select>
    </div>
  ) : <b>{conf[k].tipo === "pct" ? `${fmtIn(conf[k].valor)} %` : brl(conf[k].valor)}</b>);
  const numero = (conf, setConf, k, min) => (editaRegras
    ? <input key={`${k}-${conf[k]}`} className="input num" type="number" min={min} defaultValue={conf[k]} onBlur={(e) => setConf(k, Number(e.target.value) || min)} />
    : <b>{conf[k]}</b>);
  // Margem de preferência ME/EPP (%): 0 = não usa.
  const pct = (conf, setConf, k) => (editaRegras
    ? <input key={`${k}-${conf[k]}`} className="input num" type="number" min={0} max={10} step={0.5} defaultValue={conf[k] || 0} onBlur={(e) => setConf(k, Math.min(Math.max(Number(String(e.target.value).replace(",", ".")) || 0, 0), 10))} />
    : <b>{conf[k] ? `${conf[k]}%` : "não usa"}</b>);

  return (
    <div className="stack">
      <div className="top">
        <div><h1>Robô de lances · ao vivo</h1><p>Só as <b>sessões de hoje</b> do Portal de Compras Públicas com <b>itens com preço</b>. O robô roda no computador da empresa, lê a sala de disputa e mostra aqui o que faz em cada item. Ele <b>só observa</b>, a não ser no processo em que o dono ligou o <b>lance real</b> e nos itens que ele liberou. O que vem depois dos lances fica na aba <b>Acompanhamento</b>.</p></div>
      </div>

      <div className="banner info"><span>O robô decide sozinho a cada instante: <b>dar lance</b>, <b>esperar</b> ou <b>parar</b>, sempre com o motivo. Ele nunca passa do valor mínimo do item, respeita a diferença mínima entre lances e os intervalos, e para na hora pelo botão vermelho.</span></div>
      <MargemPreferencia />

      <div className="grid2">
        <div className="card form">
          <div className="card-h" style={{ marginBottom: 0 }}><h2>Robô</h2></div>
          <div>
            <b style={{ color: online ? "#15803D" : "#B91C1C" }}>{online ? `● ${compLigados.length} computador(es) ligado(s)` : "● Nenhum computador com o robô ligado"}</b>
            {[...new Set(compLigados.map((s) => s.pessoa))].map((pe) => {
              const t = titularDe(pe);
              return <div className="hint" key={pe || "-"}>👤 <b>{nomePessoa(ctx.equipe, pe)}</b>: {t ? <>no portal pelo <b>{t.nome}</b>{t.versao ? ` · v${t.versao}` : ""}{t.mensagem ? ` · ${t.mensagem}` : ""}</> : "trocando de computador…"}</div>;
            })}
            {!online && <div className="hint">O robô fica no computador da empresa e liga com o Windows. Se estiver desligado: ligue esse computador (ou dois cliques em LIGAR.bat na pasta do robô).</div>}
          </div>
          <div className="row-inline">
            <button className={`btn ${estado?.parado_geral ? "" : "danger"}`} onClick={pararTudo}>{estado?.parado_geral ? "▶ Religar robô" : "🛑 Parar robô"}</button>
            <label className="hint" style={{ display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" checked={som} onChange={(e) => setSom(e.target.checked)} />Som</label>
          </div>
          {estado?.parado_geral && <div className="hint">🛑 Robô parado pelo botão geral{estado.atualizado_por ? ` (${estado.atualizado_por})` : ""}. Nenhuma decisão vira lance.</div>}
          <div className="hint">{lista.length ? `${lista.length} licitação(ões) no robô hoje.` : "Nenhuma licitação no robô hoje."}</div>
        </div>
        {pode && !ctx.celular ? (
          <div className="card form">
            <div className="card-h" style={{ marginBottom: 0 }}><h2>Ligar processo no robô</h2></div>
            <div className="fgrid">
              <div className="field"><label>Processo</label>
                <select className="input" value={novo} onChange={(e) => setNovo(e.target.value)}>
                  <option value="">Escolha o processo…</option>
                  {candidatos.map((p) => <option key={p.id} value={p.id}>{dataHora(p.data_sessao)} · {p.orgao}{p.numero ? ` · ${p.numero}` : ""}</option>)}
                </select></div>
            </div>
            <div className="row-inline"><button className="btn" disabled={!novo} onClick={ligar}>Ligar</button></div>
            <p className="hint" style={{ margin: 0 }}>Só Portal de Compras Públicas, vários processos ao mesmo tempo. Os da sessão de hoje com itens com preço entram sozinhos.</p>
          </div>
        ) : <div />}
      </div>

      {!lista.length && <div className="card empty"><b>Nenhuma licitação no robô hoje</b>Entram sozinhas as licitações com sessão hoje (Portal de Compras Públicas) que têm itens com preço na etapa Proposta.</div>}

      {lista.map((d) => {
        const p = procs.find((x) => x.id === d.processo_id);
        const its = rItens.filter((r) => r.processo_id === d.processo_id).sort((a, b) => a.numero - b.numero);
        const dados = new Map(itens.filter((i) => i.processo_id === d.processo_id).map((i) => [i.numero, i]));
        const semPiso = its.filter((r) => !(Number(dados.get(r.numero)?.valor_minimo) > 0)).length;
        // 09/12/2026 (pedido do dono): por padrão só os itens com lance aberto (a tela com todos fica grande demais)
        const todosVis = !!verTodos[d.processo_id];
        const itensVisiveis = todosVis ? its : its.filter((r) => lanceAberto(ultimaLeitura(d.processo_id, r.numero)?.dados?.situacao));
        const conf = { ...CONFIG_PADRAO, ...(d.config || {}) };
        const ped = pedidos.find((x) => x.processo_id === d.processo_id);
        const setConf = (k, v) => mudarDisputa(d.processo_id, { config: { ...(d.config || {}), [k]: v } });
        const aberto = abertos[d.processo_id] ?? perto(d.processo_id);
        const licitar = p?.portal === "licitar";
        const lr = d.modo === "lance" && !licitar;
        return (
          <React.Fragment key={d.processo_id}>
            <div className="card" style={{ cursor: "pointer" }} onClick={() => setAbertos({ ...abertos, [d.processo_id]: !aberto })}>
              <div className="card-h" style={{ marginBottom: 0, flexWrap: "wrap", gap: 8 }}>
                <h2 style={{ margin: 0 }}>{aberto ? "▾" : "▸"} {nomeProc(d.processo_id)}</h2>
                <small>{donoDe(d) ? <>▶ <b>{nomePessoa(ctx.equipe, donoDe(d))}</b></> : <>⏸ <b>disputa não iniciada</b> (só acompanha)</>}{!donoDe(d) ? "" : titularDe(donoDe(d)) ? ` (${titularDe(donoDe(d)).nome})` : " (computador desligado)"} · Sessão {dataHora(p?.data_sessao)} · {its.length} item(ns) no robô{semPiso ? ` · ${semPiso} sem valor mínimo` : ""}{d.criado_por === "automático" ? " · entrou sozinho" : ""} · modo: {licitar ? <b>Licitar · pelo Assistente no Chrome de quem disputa</b> : lr ? <b style={{ color: "#DC2626" }}>🔴 LANCE REAL ({its.filter((r) => r.lance_liberado).length} item(ns) liberado(s))</b> : "só observar"}</small>
              </div>
            </div>
            {aberto && <>
              {lr && <div style={{ background: "#FEE2E2", border: "1px solid #DC2626", color: "#7F1D1D", padding: "8px 10px", borderRadius: 8 }}>🔴 <b>LANCE REAL LIGADO</b>{d.lance_por ? ` por ${d.lance_por}` : ""}{d.lance_em ? ` às ${hora(d.lance_em)}` : ""}. O robô envia lances de verdade nos itens marcados em “Lance real”, nunca abaixo do valor mínimo. Para parar na hora: 🛑 Parar processo (ou Parar robô).</div>}
              <div className="grid2">
                <div className="card form">
                  <div className="card-h" style={{ marginBottom: 0 }}><h2>Regras da disputa</h2></div>
                  <div className="fgrid">
                    <div className="field"><label>Modo de disputa</label>
                      {editaRegras ? <select className="input" value={conf.modo} onChange={(e) => setConf("modo", e.target.value)}>
                        <option value="aberto">Aberto (prorrogação de 2 min)</option>
                        <option value="aberto_fechado">Aberto e fechado (tempo aleatório + lance final)</option>
                      </select> : <b>{conf.modo === "aberto" ? "Aberto" : "Aberto e fechado"}</b>}</div>
                    <div className="field"><label>Diferença mínima entre lances (edital)</label>{regra(conf, setConf, "difMinima")}</div>
                    <div className="field"><label>Desconto a cada lance do robô</label>{regra(conf, setConf, "decremento")}</div>
                    <div className="field"><label>Intervalo entre nossos lances (s)</label>{numero(conf, setConf, "intervaloProprio", 0)}</div>
                    <div className="field"><label>Espera após lance de outra empresa (s)</label>{numero(conf, setConf, "intervaloAposOutro", 0)}</div>
                    <div className="field"><label>Limite de lances por item</label>{numero(conf, setConf, "maxLances", 1)}</div>
                    {conf.modo === "aberto_fechado" && <div className="field"><label>Lance fechado final</label>
                      {editaRegras ? <select className="input" value={conf.lanceFechado} onChange={(e) => setConf("lanceFechado", e.target.value)}>
                        <option value="decremento">Melhor lance menos o desconto</option><option value="piso">Direto no valor mínimo</option>
                      </select> : <b>{conf.lanceFechado === "piso" ? "Direto no valor mínimo" : "Melhor lance menos o desconto"}</b>}</div>}
                    <div className="field"><label>“Reta final” para a estratégia guardar (s)</label>{numero(conf, setConf, "retaFinal", 0)}</div>
                    <div className="field"><label>Prioridade regional ME/EPP (%) — só se o edital prever</label>{pct(conf, setConf, "margemRegional")}</div>
                    <div className="field"><label>Empate ME/EPP (%) — pregão 5; não vale em item exclusivo</label>{pct(conf, setConf, "empateMe")}</div>
                  </div>
                  <p className="hint" style={{ margin: 0 }}>O intervalo mínimo mostrado na sala do portal manda, se for maior que o daqui.</p>
                  {(conf.margemRegional > 0 || conf.empateMe > 0) && <p className="hint" style={{ margin: 0 }}>🎯 <b>Segurando na margem:</b> o robô não briga pelo 1º lugar; só lança para ficar até {Math.max(conf.margemRegional || 0, conf.empateMe || 0)}% acima do melhor lance e, quando o portal chamar para o desempate, cobre o vencedor uma vez (nunca abaixo do mínimo). Se quem está na frente também tiver o benefício, não há desempate.</p>}
                </div>
                <div className="card form">
                  <div className="card-h" style={{ marginBottom: 0 }}><h2>Disputa</h2></div>
                  <div className="hint">Sessão <b>{dataHora(p?.data_sessao)}</b> · {lr ? <b style={{ color: "#DC2626" }}>lance real</b> : "só observar"}</div>
                  <div className="row-inline" style={{ flexWrap: "wrap" }}>
                    <button className={`btn ${d.parado ? "" : "danger"}`} onClick={() => mudarDisputa(d.processo_id, { parado: !d.parado })}>{d.parado ? "▶ Retomar processo" : "🛑 Parar processo"}</button>
                    {podeLance(d) && !licitar && !ctx.celular && (lr
                      ? <button className="btn" onClick={() => lanceReal(d, false)}>⚪ Desligar lance real</button>
                      : <button className="btn danger" onClick={() => lanceReal(d, true)}>🔴 Ligar lance real</button>)}
                  </div>
                  {licitar && <AssistenteLicitar p={p} ctx={ctx} />}
                  {pode && !ctx.celular && !licitar && <div className="row-inline" style={{ flexWrap: "wrap" }}>
                    {temLance && !licitar && !ctx.celular && !lr && (!d.pessoa || d.pessoa === quem) && <button className="btn danger" onClick={() => iniciarValendo(d)}>🔴 Iniciar disputa</button>}
                    {(!d.pessoa || d.pessoa === quem) && <button className="btn" onClick={() => iniciarDisputa(d)}>{d.pessoa === quem && d.iniciada_em ? "↻ Iniciar de novo" : lr ? "▶ Iniciar a disputa" : "▶ Iniciar só observando"}</button>}
                    {d.pessoa && <span className="hint">▶ Disputa com <b>{nomePessoa(ctx.equipe, d.pessoa)}</b>{titularDe(d.pessoa) ? <> · robô de <b>{titularDe(d.pessoa).nome}</b>{titularDe(d.pessoa).no_portal ? " · 🔐 na sala" : ""}</> : <> · <b style={{ color: "#B45309" }}>robô desligado</b></>}</span>}
                    {d.pessoa && (d.pessoa === quem || ctx.admin) && <button className="btn danger" onClick={() => pararDisputa(d)}>⏹ Parar a disputa</button>}
                    {ctx.admin && <select className="input mini" style={{ width: 150 }} value="" onChange={(e) => e.target.value && escolher(d.processo_id, e.target.value)} aria-label="Passar o processo para outra pessoa">
                      <option value="">Passar para…</option>
                      {(ctx.equipe || []).filter((x) => x.email !== donoDe(d)).map((x) => <option key={x.email} value={x.email}>{x.nome}</option>)}
                    </select>}
                  </div>}
                  {pode && !ctx.celular && <div className="row-inline" style={{ flexWrap: "wrap" }}>
                    <button className="btn ghost" onClick={() => preencher(d.processo_id)}>📝 Preencher proposta no portal</button>
                    <button className="btn ghost" onClick={() => todosItens(d.processo_id)}>＋ Incluir todos os itens</button>
                    <button className="btn ghost" onClick={() => tirar(d.processo_id)}>Tirar do robô</button>
                  </div>}
                  {d.parado && <div className="hint">🛑 Processo parado: nenhuma decisão vira lance.</div>}
                  {ped && <div className="hint">Proposta: <b>{ped.status}</b> {dataHora(ped.atualizado_em)}{ped.mensagem ? ` · ${ped.mensagem}` : ""}</div>}
                </div>
              </div>

              <div className="card">
                <div className="card-h"><h2>Itens e estratégia</h2><small>{todosVis ? "Todos os itens · defina o valor mínimo (piso): sem ele, o robô não lança" : `Só os itens com lance aberto agora (${itensVisiveis.length} de ${its.length})`}</small>
                  <button type="button" className="btn sm ghost" style={{ marginLeft: "auto" }} onClick={() => setVerTodos({ ...verTodos, [d.processo_id]: !todosVis })}>{todosVis ? "Só lances abertos" : `Ver todos os ${its.length} itens`}</button></div>
                <div style={{ overflowX: "auto" }}>
                  <table className="itab">
                    <thead><tr><th>Item</th><th>Descrição</th><th className="n">Valor ref.</th><th className="n">Nosso mínimo</th><th>Estratégia</th><th>Robô</th>{lr && <th>Lance real</th>}
                      <th>Fase</th><th className="n">Fecha</th><th className="n">Melhor lance</th><th>Quem</th><th className="n">Nossos lances</th><th>O robô agora</th></tr></thead>
                    <tbody>
                      {itensVisiveis.map((r) => {
                        const it = dados.get(r.numero) || {};
                        const dec = ultimaDecisao(d.processo_id, r.numero);
                        const a = dec ? ACAO[dec.acao] || { t: dec.acao, c: "#475569" } : null;
                        const dd = ultimaLeitura(d.processo_id, r.numero)?.dados || {};
                        const nos = dd.ganhando === true || dd.posicao === 1;
                        const mg = margemDoItem({ exclusivoMe: /exclusiv/i.test(String(it.participacao || "")) }, conf);
                        const melhorAgora = dd.melhor != null ? Number(dd.melhor) : it.melhor_lance != null ? Number(it.melhor_lance) : null;
                        const teto = mg > 0 && melhorAgora != null ? tetoMargem(melhorAgora, mg) : null;
                        return (
                          <tr key={r.numero} style={r.parado ? { background: "#FEF2F2" } : nos ? { background: "#DCFCE7" } : undefined}>
                            <td>{r.numero}</td>
                            <td style={{ minWidth: 180 }}><div className="clamp2">{it.descricao}</div></td>
                            <td className="n">{it.valor_ref != null ? brl(it.valor_ref) : "—"}</td>
                            <td className="n">
                              {pode && !ctx.celular
                                ? <input key={`${it.id}-${it.valor_minimo}`} className="input num mini" defaultValue={it.valor_minimo != null ? fmtIn(it.valor_minimo) : ""} placeholder="0,00" onBlur={(e) => salvarPiso(it, e.target.value)} aria-label={`Valor mínimo do item ${r.numero}`} />
                                : it.valor_minimo != null ? brl(it.valor_minimo) : <span className="err-mini">sem mínimo</span>}
                              {it.valor_minimo == null && it.piso_sugerido != null && <div className="hint">sugerido {brl(it.piso_sugerido)}</div>}
                            </td>
                            <td>{pode && !ctx.celular
                              ? <select className="input mini" style={{ width: 150 }} value={r.estrategia} onChange={(e) => mudarItem(d.processo_id, r.numero, { estrategia: e.target.value })} title={ESTRATEGIAS[r.estrategia]?.desc}>
                                  {Object.entries(ESTRATEGIAS).map(([k, v]) => <option key={k} value={k}>{v.nome}</option>)}</select>
                              : ESTRATEGIAS[r.estrategia]?.nome}</td>
                            <td style={{ whiteSpace: "nowrap" }}>
                              {pode && !ctx.celular && <input type="checkbox" checked={r.ativo} onChange={(e) => mudarItem(d.processo_id, r.numero, { ativo: e.target.checked })} aria-label={`Robô ligado no item ${r.numero}`} />}{" "}
                              <button className={`btn mini ${r.parado ? "" : "danger"}`} style={{ padding: "2px 8px" }} onClick={() => mudarItem(d.processo_id, r.numero, { parado: !r.parado })}>{r.parado ? "Retomar" : "Parar"}</button>
                            </td>
                            {lr && <td style={{ whiteSpace: "nowrap" }}>{podeLance(d) && !ctx.celular
                              ? <label style={{ display: "flex", gap: 4, alignItems: "center", color: r.lance_liberado ? "#DC2626" : undefined, fontWeight: r.lance_liberado ? 700 : 400 }}><input type="checkbox" checked={!!r.lance_liberado} disabled={!(Number(it.valor_minimo) > 0)} onChange={(e) => liberarItem(d.processo_id, r.numero, e.target.checked)} />{r.lance_liberado ? "liberado" : Number(it.valor_minimo) > 0 ? "liberar" : "sem mínimo"}</label>
                              : r.lance_liberado ? <b style={{ color: "#DC2626" }}>liberado</b> : <span className="hint">não</span>}</td>}
                            <td>{dd.situacao || <span className="hint">—</span>}</td>
                            <td className="n">{dd.fecha || "—"}</td>
                            <td className="n"><b>{dd.melhor != null ? brl(dd.melhor) : it.melhor_lance != null ? brl(it.melhor_lance) : "—"}</b></td>
                            <td>{nos ? <span className="tag ok">Nós</span> : dd.posicao ? `Concorrente (nós ${dd.posicao}º)` : dd.ganhando === false ? "Concorrente" : <span className="hint">—</span>}{dd.nosso != null && !nos && <div className="hint">nosso {brl(dd.nosso)}</div>}
                              {teto != null && !nos && <div className="hint" style={{ color: dd.nosso != null ? (Number(dd.nosso) <= teto + 1e-9 ? "#15803D" : "#B91C1C") : undefined }}>margem {mg}%: até {brl(teto)}{dd.nosso != null ? (Number(dd.nosso) <= teto + 1e-9 ? " ✓ dentro" : " ✗ fora") : ""}</div>}</td>
                            <td className="n">{r.lances_dados || 0}</td>
                            <td style={{ minWidth: 220, fontSize: 12 }}>{a ? <><b style={{ color: a.c }}>{a.t}{dec.valor != null ? ` ${brl(dec.valor)}` : ""}</b> · {hora(dec.criado_em)}<div>{dec.motivo}</div></> : <span className="hint">sem leitura ainda</span>}</td>
                          </tr>
                        );
                      })}
                      {!!its.length && !itensVisiveis.length && <tr><td colSpan={lr ? 13 : 12} className="hint">Nenhum item com lance aberto agora: eles aparecem aqui sozinhos quando o portal abrir o lance.{" "}<button type="button" className="linkbtn" onClick={() => setVerTodos({ ...verTodos, [d.processo_id]: true })}>Ver todos os {its.length} itens</button></td></tr>}
                      {!its.length && <tr><td colSpan={lr ? 13 : 12} className="hint">Nenhum item. Marque os itens como “Vamos disputar” no processo: eles entram aqui sozinhos quando o robô estiver ligado.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>
            </>}
          </React.Fragment>
        );
      })}

      {proximas.length > 0 && (

        <div className="card">
          <div className="card-h"><h2>Próximas sessões (10 dias)</h2><small>Prepare antes: valor mínimo de cada item e intervalo de lances do edital. No dia da sessão elas entram sozinhas no robô, se tiverem itens com preço.</small></div>
          <div className="stack" style={{ gap: 6 }}>
            {proximas.map((p) => {
              const r = resumo[p.id];
              const ok = r && r.cotados > 0;
              const semPiso = r ? r.marcados - r.com_piso : 0;
              return (
                <div key={p.id} className="row-inline" style={{ justifyContent: "space-between", gap: 10, flexWrap: "wrap", borderTop: "1px solid var(--line-2)", paddingTop: 6 }}>
                  <div style={{ minWidth: 0 }}><b>{dataHora(p.data_sessao)}</b> · {p.orgao}{p.numero ? ` · ${p.numero}` : ""}</div>
                  <div className="row-inline" style={{ gap: 6 }}>
                    <span className={`tag ${ok ? "ok" : "warn"}`}>{ok ? `✓ ${r.cotados} item(ns) com preço: entra no dia` : "sem itens com preço: não entra"}</span>
                    {ok && semPiso > 0 && <span className="tag warn">{semPiso} sem valor mínimo</span>}
                    <button type="button" className="linkbtn" onClick={() => ctx.abrir(p.id, "proposta")}>abrir proposta</button>
                    {ok && <button type="button" className="btn sm" onClick={() => setPreparar(preparar === p.id ? "" : p.id)}>{preparar === p.id ? "Fechar" : "⚙ Preparar lances"}</button>}
                  </div>
                  {preparar === p.id && <div style={{ flexBasis: "100%" }}><Preparar p={p} ctx={ctx} pode={pode} /></div>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-h"><h2>Registro da sessão</h2><small>Tudo o que aconteceu, do mais novo para o mais antigo</small></div>
        {!eventos.length ? <div className="empty">Nada registrado ainda.</div> : (
          <div className="simlog">
            {eventos.slice(0, 300).map((e) => (
              <div key={e.id} className="simrow" style={{ borderLeft: `3px solid ${e.tipo === "decisao" ? (ACAO[e.acao]?.c || "#94A3B8") : COR[e.tipo] || "#94A3B8"}`, paddingLeft: 6 }}>
                <span className="hint">{dataHora(e.criado_em)}:{new Date(e.criado_em).getSeconds().toString().padStart(2, "0")}</span>
                <span>{e.processo_id ? nomeProc(e.processo_id).slice(0, 40) : "Robô"}{e.numero != null ? ` · item ${e.numero}` : ""}</span>
                <b style={{ color: e.tipo === "decisao" ? ACAO[e.acao]?.c : COR[e.tipo] }}>{e.tipo === "decisao" ? (ACAO[e.acao]?.t || e.acao) : e.tipo === "lance" ? "Lance enviado" : e.tipo === "erro" ? "ERRO" : e.tipo === "chat" ? "Chat" : e.tipo === "aviso" ? "Aviso" : e.tipo === "proposta" ? "Proposta" : "Status"}</b>
                <span>{e.motivo}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// Item com lance aberto agora (mesma leitura do robô: faseDe em robo-lances/portal.js): aberto, prorrogação/iminência,
// tempo aleatório, lance fechado e desempate ME/EPP. "Fechado" sozinho = suspenso; encerrado/arrematado = acabou.
const semAcento = (t) => " " + String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim() + " ";
export function lanceAberto(situacao) {
  const s = semAcento(situacao);
  if (!s.trim()) return false;
  if (/ imin| prorrog| aleatori| desempat/.test(s)) return true;
  if (/ fechad/.test(s) && / lance/.test(s)) return true;
  if (/ arremat| encerrad| divulgad| homolog| habilit| document| fracass| desert| cancel| revog| anulad| adjudic| recurso| negocia| julgament| vencedor| aceit| finalizad| suspens/.test(s)) return false;
  return / disputa| em lance| lances? abert| aberto para lance| etapa de lance| fase de lance| aberto /.test(s);
}

// Licitar Digital (09/12/2026, decisão do dono): o robô do desktop não entra no Licitar (o portal proíbe robô de lance e a
// verificação barra a janela dele). Cada computador que disputa tem o Assistente LicitaPro no Chrome (favorito): ele
// sugere, avisa e preenche; a pessoa envia. Aqui: copiar os mínimos para colar no assistente.
const LINK_ASSISTENTE = (window.SITE_BASE || "") + "assistente-licitar.html";
async function copiarMinimosAssistente(its, disp, ctx) {
  const minimos = {};
  for (const i of its || []) if (Number(i.valor_minimo) > 0) minimos[i.numero] = Number(i.valor_minimo);
  if (!Object.keys(minimos).length) return ctx.notify("Nenhum item com valor mínimo para copiar.");
  const txt = JSON.stringify({ licitapro: "minimos", minimos, intervalo: disp?.config?.difMinima?.valor || null });
  try { await navigator.clipboard.writeText(txt); ctx.notify(`${Object.keys(minimos).length} mínimo(s) copiados. Na sala do Licitar: favorito → colar mínimos → Ctrl+V.`); }
  catch { window.prompt("Copie (Ctrl+C) e cole no assistente:", txt); }
}
function AssistenteLicitar({ p, ctx }) {
  const copiar = async () => {
    const [a, b] = await Promise.all([
      sb.from("itens").select("numero,valor_minimo").eq("processo_id", p.id).eq("participar", true),
      sb.from("robo_disputas").select("config").eq("processo_id", p.id).maybeSingle(),
    ]);
    if (a.error) return ctx.notify(a.error.message);
    copiarMinimosAssistente(a.data, b.data, ctx);
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="hint">🧭 <b>Licitar Digital:</b> a disputa é feita no <b>Chrome do computador de quem vai disputar</b>, com o <b>Assistente LicitaPro</b> (favorito). Ele mostra os lotes, avisa quando perdemos, sugere o lance (nunca abaixo do mínimo) e preenche o campo; <b>quem clica em “Enviar” é a pessoa</b>. O robô do desktop não entra no Licitar.</div>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" onClick={copiar}>📋 Copiar mínimos para o assistente</button>
        <a className="btn" href={LINK_ASSISTENTE} target="_blank" rel="noopener">⚖ Instalar o assistente neste computador</a>
        {p?.link_origem && <a className="linkbtn" href={p.link_origem} target="_blank" rel="noopener">abrir o processo no Licitar ↗</a>}
      </div>
    </div>
  );
}

// Preparar lances com antecedência (03/12/2026, pedido do dono): só os itens "Vamos disputar" do processo,
// com preço, valor mínimo (editável) e o intervalo mínimo de lances do edital. No dia, o robô usa isso.
// ---------------------------------------------------------------------
function Preparar({ p, ctx, pode }) {
  const [its, setIts] = useState(null);
  const [disp, setDisp] = useState(null);
  const carregar = async () => {
    const [a, b] = await Promise.all([
      sb.from("itens").select("id,numero,descricao,unidade,quantidade,valor_ref,preco_unit,marca,valor_minimo").eq("processo_id", p.id).eq("participar", true).order("numero"),
      sb.from("robo_disputas").select("*").eq("processo_id", p.id).maybeSingle(),
    ]);
    if (a.error) return ctx.notify(a.error.message);
    setIts(a.data || []); setDisp(b.data || null);
  };
  useEffect(() => { carregar(); }, [p.id]);
  const salvarPiso = async (it, texto) => {
    const v = parseNum(texto); const novo = v && v > 0 ? v : null;
    if ((novo ?? null) === (it.valor_minimo != null ? Number(it.valor_minimo) : null)) return;
    const { error } = await sb.from("itens").update({ valor_minimo: novo, piso_por: ctx.email || null, piso_em: new Date().toISOString() }).eq("id", it.id);
    if (error) return ctx.notify(error.message);
    setIts((l) => l.map((x) => (x.id === it.id ? { ...x, valor_minimo: novo } : x)));
  };
  // Regras do edital → config da disputa; cria a disputa como "automático" para entrar sozinha no dia
  const salvarConfig = async (mudou, aviso) => {
    const config = { ...((disp && disp.config) || {}), ...mudou };
    const r = disp ? await sb.from("robo_disputas").update({ config, atualizado_em: new Date().toISOString() }).eq("processo_id", p.id)
      : await sb.from("robo_disputas").insert({ processo_id: p.id, ligado: true, criado_por: "automático", config });
    if (r.error) return ctx.notify(r.error.message);
    ctx.notify(aviso); carregar();
  };
  const salvarIntervalo = (texto) => {
    const v = parseNum(texto); if (!(v > 0)) return ctx.notify("Informe o intervalo em reais, ex.: 0,10.");
    return salvarConfig({ difMinima: { tipo: "valor", valor: v }, decremento: { tipo: "valor", valor: v } }, "Intervalo de lances guardado.");
  };
  const salvarPct = (k, texto, nome) => {
    const v = Math.min(Math.max(parseNum(texto) || 0, 0), 10);
    if (v === (Number(disp?.config?.[k]) || 0)) return;
    return salvarConfig({ [k]: v }, v ? `${nome}: ${v}%. O robô segura na margem.` : `${nome} desligada.`);
  };
  // Licitar (09/12/2026): o robô não dá lance lá; o Assistente (favorito na sala) sugere e a pessoa envia.
  const copiarMinimos = () => copiarMinimosAssistente(its, disp, ctx);
  if (!its) return <div className="hint">Carregando…</div>;
  const interv = disp?.config?.difMinima?.valor;
  const sem = its.filter((i) => !(Number(i.valor_minimo) > 0)).length;
  return (
    <div className="stack" style={{ gap: 8, marginTop: 6, padding: 10, background: "var(--line-2)", borderRadius: 10 }}>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <span className="hint">Intervalo mínimo de lances do edital (R$):</span>
        {pode ? <input key={String(interv)} className="input num mini" style={{ width: 90 }} defaultValue={interv != null ? fmtIn(interv) : ""} placeholder="0,01" onBlur={(e) => e.target.value && salvarIntervalo(e.target.value)} aria-label="Intervalo mínimo de lances" />
          : <b>{interv != null ? brl(interv) : "padrão R$ 0,01"}</b>}
        {interv == null && <span className="tag warn">confira no edital</span>}
        <span className="hint">Prioridade regional ME/EPP (%):</span>
        {pode ? <input key={`r-${disp?.config?.margemRegional}`} className="input num mini" style={{ width: 60 }} defaultValue={disp?.config?.margemRegional ? fmtIn(disp.config.margemRegional) : ""} placeholder="não" onBlur={(e) => salvarPct("margemRegional", e.target.value, "Prioridade regional")} aria-label="Prioridade regional ME/EPP em %" />
          : <b>{disp?.config?.margemRegional ? `${disp.config.margemRegional}%` : "não"}</b>}
        <span className="hint">Empate ME/EPP (%):</span>
        {pode ? <input key={`e-${disp?.config?.empateMe}`} className="input num mini" style={{ width: 60 }} defaultValue={disp?.config?.empateMe ? fmtIn(disp.config.empateMe) : ""} placeholder="não" onBlur={(e) => salvarPct("empateMe", e.target.value, "Empate ME/EPP")} aria-label="Empate ME/EPP em %" />
          : <b>{disp?.config?.empateMe ? `${disp.config.empateMe}%` : "não"}</b>}
        {disp && disp.ligado === false && <span className="tag warn">processo tirado do robô: não entra sozinho</span>}
        <span className="hint">{its.length} item(ns) “Vamos disputar”{sem ? ` · ${sem} sem valor mínimo` : " · todos com valor mínimo"}</span>
        {p.portal === "licitar" && <button type="button" className="btn sm" onClick={copiarMinimos} title="Para colar no Assistente LicitaPro, dentro da sala do Licitar">📋 Copiar mínimos para o assistente</button>}
        {p.portal === "licitar" && <a className="linkbtn" href={LINK_ASSISTENTE} target="_blank" rel="noopener">instalar o assistente</a>}
      </div>
      {!its.length ? <div className="hint">Nenhum item marcado “Vamos disputar”.</div> : (
        <div style={{ overflowX: "auto" }}>
          <table className="itab compacta">
            <thead><tr><th>Item</th><th>Descrição</th><th className="n">Qtd</th><th className="n">Referência</th><th className="n">Nosso preço</th><th>Marca</th><th className="n">Valor mínimo</th></tr></thead>
            <tbody>{its.map((i) => {
              const alerta = i.valor_minimo != null && i.preco_unit != null && Number(i.valor_minimo) >= Number(i.preco_unit);
              return (
                <tr key={i.id}>
                  <td>{i.numero}</td><td style={{ minWidth: 220 }}>{i.descricao}</td><td className="n">{i.quantidade} {i.unidade}</td>
                  <td className="n">{i.valor_ref != null ? brl(i.valor_ref) : "—"}</td>
                  <td className="n">{i.preco_unit != null ? brl(i.preco_unit) : <span className="err-mini">sem preço</span>}</td>
                  <td>{i.marca || "—"}</td>
                  <td className="n">
                    {pode ? <input key={`${i.id}-${i.valor_minimo}`} className="input num mini" style={{ width: 90 }} defaultValue={i.valor_minimo != null ? fmtIn(i.valor_minimo) : ""} placeholder="sem piso" onBlur={(e) => salvarPiso(i, e.target.value)} aria-label={`Valor mínimo do item ${i.numero}`} />
                      : i.valor_minimo != null ? brl(i.valor_minimo) : <span className="err-mini">sem mínimo</span>}
                    {alerta && <div className="hint" style={{ color: "var(--red)" }}>mínimo ≥ preço: sem espaço para lance</div>}
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
