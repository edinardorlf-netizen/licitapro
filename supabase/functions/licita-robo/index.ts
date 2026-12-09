// =====================================================================
// LicitaPro · ponte entre o robô de lances local (pasta robo-lances) e o banco
//
// O robô roda no computador da empresa e chama esta função com a chave dele
// (cabeçalho x-robo-key). No banco fica só o hash SHA-256 da chave, na conta da empresa
// (contas.robo_hash): a chave diz de qual conta é o robô e ele só vê os dados dela.
// verify_jwt = false: a autenticação é a chave.
//
// Ações (POST JSON { acao, ... }):
//   pulso    → sinal de vida; devolve disputas ligadas, itens, pisos, botões Parar e pedidos
//   login    → usuário e senha do portal da PESSOA dona do robô (cofre); só em memória no robô
//
// Arremate Auraxis (03/12/2026): cada computador com o robô tem a sua chave (robo_estacoes, baixada no app pela pessoa
// logada). O processo é de uma pessoa (robo_disputas.pessoa; vazio = dono da conta) e vai só para o computador titular dela.
//   eventos  → grava decisões, avisos e erros
//   pedido   → atualiza o andamento de um pedido (ex.: preencher proposta)
//   proposta → itens cotados do processo (preço, marca, Anvisa) para preencher no portal
//   arquivos → arquivos da versão publicada (atualização automática)
//   captura  → guarda cópia de uma tela do portal para calibrar o leitor
//   verificar→ o robô viu mudança: a nuvem atualiza o processo na próxima rodada (≤ 2 min)
//   lance_dado → o robô enviou um lance no portal: soma 1 em robo_itens.lances_dados
//
// Lance real (03/12/2026, autorização do dono): só em processo com robo_disputas.modo = 'lance' e item com
// robo_itens.lance_liberado — os dois só o dono liga (funções robo_lance_real / robo_liberar_item no banco).
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function iguais(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const UUID = /^[0-9a-f-]{36}$/i;
// Etapas em que o processo ainda pode mudar no portal (fora "Em análise" e o pós-vitória).
const VIGENTES = ["participar", "proposta", "suspenso", "disputa", "julgamento", "habilitacao", "recurso", "homologacao"];
// 09/12/2026 (decisão do dono): o Licitar sai do robô do desktop; a disputa lá é pelo Assistente LicitaPro no Chrome de
// cada computador que disputa. O código do robô para o Licitar fica guardado (true aqui volta a mandar).
const ROBO_LICITAR = false;
const LICITAR_LINK = /^https:\/\/[a-z0-9.-]+\/pesquisa\/\d+/i; // link do processo no Licitar Digital (ou AMM Licita, mesma plataforma)

// O robô viu mudança no portal (chat, situação, lance): pede ao acompanhamento da nuvem
// (função licita, a cada 2 min) para olhar este processo já na próxima rodada.
// Assim movimentações, etapas e avisos continuam saindo de um lugar só, sem duplicar.
async function verificar(C: string, body: any) {
  const ids = (Array.isArray(body.processos) ? body.processos : [body.processo_id]).filter((x: any) => typeof x === "string" && UUID.test(x)).slice(0, 50);
  if (!ids.length) return { ok: false };
  const agora = new Date().toISOString();
  await db.from("processos").update({ proxima_verificacao: agora }).eq("conta_id", C).in("id", ids).gt("proxima_verificacao", agora);
  return { ok: true, processos: ids.length };
}

// Arremate Auraxis: cada pessoa pode ter o robô em vários computadores (casa, empresa). Só um deles — o titular —
// entra no portal pela pessoa (o mesmo login em dois lugares derruba a sessão do PCP): o ÚLTIMO em que o robô foi
// ligado (robo_estacoes.ligado_em; pedido do dono 03/12/2026: "se ligar o robô naquele computador é o lugar que irá
// participar"). Se ele desligar ou cair (sem sinal há 30 s), outro computador ligado da pessoa assume.
const ONLINE_MS = 30000;
async function titularDe(C: string, pessoa: string | null) {
  const { data: lista } = await db.from("robo_estacoes").select("id,pessoa,principal,titular,parado,sinal_em,status,criado_em,ligado_em").eq("conta_id", C).order("criado_em");
  const minhas = (lista || []).filter((s: any) => (s.pessoa || null) === pessoa);
  const ligado = (s: any) => !s.parado && s.status !== "desligado" && s.sinal_em && Date.now() - Date.parse(s.sinal_em) < ONLINE_MS;
  const atual = minhas.find((s: any) => s.titular);
  const t = (s: any) => Date.parse(s.ligado_em || s.criado_em || 0) || 0;
  const novo = minhas.filter(ligado).sort((a: any, b: any) => t(b) - t(a))[0] || atual || null;
  if (novo && novo.id !== atual?.id) {
    await db.from("robo_estacoes").update({ titular: false }).eq("conta_id", C).in("id", minhas.map((s: any) => s.id));
    await db.from("robo_estacoes").update({ titular: true }).eq("id", novo.id);
  }
  return { titular: novo?.id || null, principalPessoa: ((lista || []).find((s: any) => s.principal)?.pessoa) || null };
}

async function pulso(C: string, body: any, E: any) {
  const agora = new Date().toISOString();
  const ligadoEm = typeof body.ligado_em === "string" && !isNaN(Date.parse(body.ligado_em)) ? body.ligado_em : undefined;
  const sinal = { ...(ligadoEm ? { ligado_em: ligadoEm } : {}), no_portal: body.no_portal === true, versao: Number(body.versao) || null, sinal_em: agora, status: String(body.status || "").slice(0, 40), mensagem: String(body.mensagem || "").slice(0, 300), maquina: String(body.maquina || "").slice(0, 60) };
  // Sinal de vida do robô desta pessoa (Arremate Auraxis: um robô por pessoa); o principal também no robo_estado antigo
  if (E.id) await db.from("robo_estacoes").update(sinal).eq("id", E.id);
  if (E.principal) await db.from("robo_estado").upsert({ conta_id: C, id: "pcp", ...sinal }, { onConflict: "conta_id,id" });
  const T = await titularDe(C, E.pessoa || null);
  const souTitular = !E.id || T.titular === E.id;
  const { data: estado } = await db.from("robo_estado").select("parado_geral").eq("conta_id", C).eq("id", "pcp").maybeSingle();
  const { data: ver } = await db.from("robo_arquivos").select("versao").order("versao", { ascending: false }).limit(1);

  // Etapa de lances (14/11/2026): entra sozinho no robô (criado_por = 'automático') só o processo do Portal de
  // Compras Públicas com sessão HOJE (ou sessão ainda aberta, etapa "disputa") e com item cotado (com preço).
  // O acompanhamento dos demais continua pela nuvem (função licita, a cada 2 min).
  // Se a equipe tirar (ligado = false), ele não volta; os ligados à mão ficam.
  const hojeSP = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  // Licitar Digital (09/12/2026, decisão do dono): entra também, SÓ OBSERVANDO (a sala é lida pelo robô com login feito à mão).
  const { data: cand } = await db.from("processos").select("id,data_sessao,etapa,portal,pcp_codigo,link_origem").eq("conta_id", C).in("portal", ROBO_LICITAR ? ["pcp", "licitar"] : ["pcp"]).eq("ativo", true).in("etapa", VIGENTES)
    .or(`and(data_sessao.gte.${hojeSP}T00:00:00-03:00,data_sessao.lte.${hojeSP}T23:59:59-03:00),etapa.eq.disputa`);
  const candIds = (cand || []).filter((p: any) => p.portal === "pcp" ? !!p.pcp_codigo : LICITAR_LINK.test(String(p.link_origem || ""))).map((p: any) => p.id);
  const { data: cotados } = candIds.length
    ? await db.from("itens").select("processo_id").in("processo_id", candIds).eq("participar", true).not("preco_unit", "is", null)
    : { data: [] as any[] };
  const doDia = new Set((cotados || []).map((i: any) => i.processo_id));
  const { data: todas } = await db.from("robo_disputas").select("processo_id").eq("conta_id", C);
  const jaTem = new Set((todas || []).map((d: any) => d.processo_id));
  const novos = [...doDia].filter((id) => !jaTem.has(id)).map((id) => ({ processo_id: id, ligado: true, criado_por: "automático" }));
  if (novos.length) await db.from("robo_disputas").upsert(novos, { onConflict: "processo_id", ignoreDuplicates: true });

  const { data: dispTodas } = await db.from("robo_disputas").select("processo_id,ligado,modo,parado,config,criado_por,pessoa,iniciada_em").eq("conta_id", C).eq("ligado", true);
  // Processo com alguém participando (robo_disputas.pessoa): vai para o computador titular dessa pessoa, que entra
  // na sala com o login dela. Sem ninguém participando: o computador principal só acompanha pelos dados públicos
  // (sem login: "o robô não fica logado à toa", pedido do dono 03/12/2026).
  const meu = (d: any) => d.pessoa ? (souTitular && d.pessoa === E.pessoa) : !!E.principal;
  // "Iniciar a disputa" hoje (pedido do dono, 03/12/2026): o robô abre a sala já, mesmo fora do horário da sessão
  // Disputa iniciada no Arremate fica até a pessoa clicar em "Parar a disputa" (pedido do dono: nada para por tempo;
  // a disputa pode virar a noite). Limite de 3 dias só para não ficar presa se esquecerem de parar.
  const iniciadaHoje = (d: any) => !!d.iniciada_em && Date.now() - Date.parse(d.iniciada_em) < 3 * 864e5;
  const disp = (dispTodas || []).filter((d: any) => meu(d) && (d.criado_por !== "automático" || doDia.has(d.processo_id) || iniciadaHoje(d)));
  const ids = disp.map((d: any) => d.processo_id);
  const disputas: any[] = [];
  if (ids.length) {
    const { data: procs } = await db.from("processos").select("id,pcp_codigo,pcp_path,portal,link_origem,orgao,numero,data_sessao,empresa_id,situacao_portal,etapa").eq("conta_id", C).in("id", ids);
    // Só os itens que vão ser disputados (03/12/2026, pedido do dono): "Vamos disputar" + os postos no robô à mão.
    const CAMPOS = "processo_id,numero,descricao,quantidade,unidade,valor_ref,valor_minimo,participar,participacao";
    let { data: rItens } = await db.from("robo_itens").select("processo_id,numero,ativo,parado,estrategia,lances_dados,lance_liberado").in("processo_id", ids).limit(5000);
    const { data: disputar } = await db.from("itens").select(CAMPOS).in("processo_id", ids).eq("participar", true).limit(5000);
    const itens: any[] = [...(disputar || [])];
    const temI = new Set(itens.map((i: any) => `${i.processo_id}:${i.numero}`));
    for (const pid of ids) {
      const nums = (rItens || []).filter((r: any) => r.processo_id === pid && !temI.has(`${pid}:${r.numero}`)).map((r: any) => r.numero);
      if (nums.length) { const { data } = await db.from("itens").select(CAMPOS).eq("processo_id", pid).in("numero", nums); itens.push(...(data || [])); }
    }
    // Itens da disputa preenchidos sozinhos: todo item marcado "Vamos disputar" entra no robô.
    const tem = new Set((rItens || []).map((r: any) => `${r.processo_id}:${r.numero}`));
    const faltam = (itens || []).filter((i: any) => i.participar && !tem.has(`${i.processo_id}:${i.numero}`)).map((i: any) => ({ processo_id: i.processo_id, numero: i.numero }));
    if (faltam.length) {
      await db.from("robo_itens").upsert(faltam, { onConflict: "processo_id,numero", ignoreDuplicates: true });
      ({ data: rItens } = await db.from("robo_itens").select("processo_id,numero,ativo,parado,estrategia,lances_dados,lance_liberado").in("processo_id", ids));
    }
    const empIds = [...new Set((procs || []).map((p: any) => p.empresa_id).filter(Boolean))];
    const { data: emps } = empIds.length ? await db.from("empresas").select("id,nome,apelidos,cnpj").eq("conta_id", C).in("id", empIds) : { data: [] as any[] };
    const { data: cfgG } = await db.from("config").select("empresa_nome").eq("conta_id", C).maybeSingle();
    const porEmp = new Map((emps || []).map((e: any) => [e.id, e]));
    const porItem = new Map((itens || []).map((i: any) => [`${i.processo_id}:${i.numero}`, i]));
    for (const d of disp || []) {
      const p: any = (procs || []).find((x: any) => x.id === d.processo_id);
      // O robô é só para os lances do DIA (03/12/2026, pedido do dono): sessão hoje, ou disputa de ontem ainda aberta.
      // Mesmo ligado à mão, fora disso ele não lê (o depois dos lances é com a função licita / aba Acompanhamento).
      if (!p) continue;
      const diaP = p.data_sessao ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(p.data_sessao)) : "";
      const ontemSP = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(Date.now() - 864e5));
      if (!(diaP === hojeSP || (p.etapa === "disputa" && diaP >= ontemSP && diaP <= hojeSP) || iniciadaHoje(d))) continue;
      const e: any = porEmp.get(p.empresa_id);
      // Licitar: lance real não existe (só observar); o robô abre a sala pelo link do processo (…/pesquisa/<id>).
      const lic = p.portal === "licitar";
      disputas.push({
        processo_id: p.id, pcp_codigo: p.pcp_codigo, pcp_path: p.pcp_path, portal: p.portal, orgao: p.orgao, numero: p.numero,
        data_sessao: p.data_sessao, etapa: p.etapa, empresa_id: p.empresa_id, modo: lic ? "observar" : d.modo,
        licitar_link: lic && LICITAR_LINK.test(String(p.link_origem || "")) ? p.link_origem : null, login: !!d.pessoa, pessoa: d.pessoa || null, iniciada: iniciadaHoje(d), parado: d.parado, config: d.config || {},
        empresa: { nome: e?.nome || cfgG?.empresa_nome || "", apelidos: e?.apelidos || "", cnpj: e?.cnpj || "" },
        itens: (rItens || []).filter((r: any) => r.processo_id === p.id).map((r: any) => {
          const i: any = porItem.get(`${p.id}:${r.numero}`) || {};
          return { numero: r.numero, descricao: i.descricao || "", quantidade: i.quantidade, unidade: i.unidade, valor_ref: i.valor_ref, piso: i.valor_minimo != null ? Number(i.valor_minimo) : null, ativo: r.ativo, parado: r.parado, estrategia: r.estrategia, lances_dados: r.lances_dados, lance_liberado: !lic && d.modo === "lance" && !!r.lance_liberado, exclusivo_me: /exclusiv/i.test(String(i.participacao || "")) };
        }).sort((a: any, b: any) => a.numero - b.numero),
      });
    }
  }
  const { data: pedTodos } = await db.from("robo_pedidos").select("id,processo_id,tipo,criado_em").eq("conta_id", C).eq("status", "pendente").order("criado_em").limit(20);
  const dono = new Map((dispTodas || []).map((d: any) => [d.processo_id, d]));
  const pedidos = (pedTodos || []).filter((p: any) => { const d = dono.get(p.processo_id); return d ? !!d.pessoa && meu(d) : false; }).slice(0, 5);
  const { data: est } = E.id ? await db.from("robo_estacoes").select("parado,sinc_pedido_em,navegador").eq("id", E.id).maybeSingle() : { data: null as any };
  // A leitura do Acesso Rápido pediu a sessão deste robô (há menos de 10 min): o robô manda pela ação sinc_sessao
  const sinc = !!est?.sinc_pedido_em && Date.now() - Date.parse(est.sinc_pedido_em) < 600000;
  return { agora, parado_geral: !!estado?.parado_geral || !!est?.parado, versao_publicada: ver && ver[0] ? ver[0].versao : null, disputas, pedidos, sinc, estacao: { nome: E.nome, pessoa: E.pessoa, titular: souTitular }, navegador: est?.navegador || null };
}

async function login(C: string, body: any, E: any) {
  const emp = typeof body.empresa_id === "string" && UUID.test(body.empresa_id) ? body.empresa_id : null;
  // O login do portal é o da pessoa dona do robô (acessos.pessoa). O robô principal também pode usar o login da empresa.
  // Nunca o login de outra pessoa: o mesmo login em dois computadores derruba a sessão do portal.
  const { principalPessoa } = await titularDe(C, E.pessoa || null);
  let q = db.from("acessos").select("id,usuario,senha_id,empresa_id,pessoa").eq("conta_id", C).eq("portal", "pcp").not("senha_id", "is", null);
  if (emp) q = q.eq("empresa_id", emp);
  const { data: lista } = await q.limit(50);
  const a = (lista || []).find((x: any) => E.pessoa && x.pessoa === E.pessoa) || (E.principal || (E.pessoa && E.pessoa === principalPessoa) ? (lista || []).find((x: any) => !x.pessoa) : null);
  if (!a) throw new Error(E.principal || (E.pessoa && E.pessoa === principalPessoa) ? "Não há login do Portal de Compras Públicas guardado para essa empresa. Cadastre em Ajustes → Empresas e acessos."
    : `Não há login do Portal de Compras Públicas de ${E.nome}. O dono cadastra em Ajustes → Empresas e acessos, no nome dessa pessoa.`);
  // Guarda qual login este robô usa: a leitura automática (licita-sinc) não entra com ele enquanto o robô está no portal
  if (E.id) await db.from("robo_estacoes").update({ acesso_id: a.id }).eq("id", E.id);
  const { data: senha, error } = await db.rpc("senha_acesso", { p_id: a.id });
  if (error || !senha) throw new Error("A senha desse acesso não está guardada. Cadastre de novo em Ajustes → Empresas.");
  return { usuario: a.usuario, senha: String(senha) };
}

const TIPOS = new Set(["decisao", "erro", "aviso", "status", "proposta", "chat", "lance", "leitura"]);
async function eventos(C: string, body: any) {
  const lista = (Array.isArray(body.lista) ? body.lista : []).slice(0, 200).filter((e: any) => TIPOS.has(e.tipo) && e.motivo).map((e: any) => ({
    conta_id: C,
    processo_id: typeof e.processo_id === "string" && UUID.test(e.processo_id) ? e.processo_id : null,
    numero: Number.isInteger(e.numero) ? e.numero : null,
    tipo: e.tipo, acao: e.acao ? String(e.acao).slice(0, 30) : null,
    valor: Number.isFinite(Number(e.valor)) && e.valor !== null && e.valor !== "" ? Number(e.valor) : null,
    motivo: String(e.motivo).slice(0, 500), dados: e.dados ?? null,
    criado_em: e.criado_em && !isNaN(Date.parse(e.criado_em)) ? e.criado_em : new Date().toISOString(),
  }));
  if (lista.length) {
    const { error } = await db.from("robo_eventos").insert(lista);
    if (error) throw new Error(error.message);
  }
  return { gravados: lista.length };
}

async function pedido(C: string, body: any) {
  if (!UUID.test(String(body.id || ""))) throw new Error("pedido inválido");
  const st = ["andamento", "feito", "erro"].includes(body.status) ? body.status : "erro";
  await db.from("robo_pedidos").update({ status: st, mensagem: String(body.mensagem || "").slice(0, 1000), atualizado_em: new Date().toISOString() }).eq("conta_id", C).eq("id", body.id);
  return { ok: true };
}

async function proposta(C: string, body: any) {
  if (!UUID.test(String(body.processo_id || ""))) throw new Error("processo inválido");
  const { data: p } = await db.from("processos").select("id,pcp_codigo,orgao,numero,empresa_id").eq("conta_id", C).eq("id", body.processo_id).maybeSingle();
  if (!p) throw new Error("processo não encontrado");
  const { data: itens } = await db.from("itens").select("numero,descricao,quantidade,unidade,preco_unit,preco_total,marca,anvisa,participar").eq("processo_id", body.processo_id).order("numero");
  return { processo: p, itens: (itens || []).filter((i: any) => i.participar && i.preco_unit != null) };
}

// "▶ Iniciar a disputa" no app abriu o link arremate:// neste computador: o robô avisa aqui. O processo fica no nome
// da pessoa dona do robô, este computador vira o titular dela (ligado_em = agora) e a sala abre na hora.
async function iniciar(C: string, E: any, body: any) {
  if (!E.id || !E.pessoa) throw new Error("Este robô não é de uma pessoa: baixe o robô de novo pelo Arremate.");
  const pid = String(body.processo_id || "");
  if (!UUID.test(pid)) throw new Error("processo inválido");
  const { data: p } = await db.from("processos").select("id,orgao,numero,portal").eq("conta_id", C).eq("id", pid).maybeSingle();
  if (!p) throw new Error("processo não encontrado");
  const { data: d } = await db.from("robo_disputas").select("pessoa,modo").eq("processo_id", pid).maybeSingle();
  if (d?.pessoa && d.pessoa !== E.pessoa) throw new Error("Este processo está com outra pessoa no Arremate.");
  const agora = new Date().toISOString();
  await db.from("robo_estacoes").update({ ligado_em: agora, sinal_em: agora, status: "iniciando" }).eq("id", E.id);
  await db.from("robo_estacoes").update({ titular: false }).eq("conta_id", C).eq("pessoa", E.pessoa).neq("id", E.id);
  await db.from("robo_estacoes").update({ titular: true }).eq("id", E.id);
  const { error } = await db.from("robo_disputas").upsert({ conta_id: C, processo_id: pid, ligado: true, parado: false, pessoa: E.pessoa, escolhido_por: E.pessoa, escolhido_em: agora, iniciada_em: agora, criado_por: E.pessoa }, { onConflict: "processo_id" });
  if (error) throw new Error(error.message);
  await db.from("robo_eventos").insert({ conta_id: C, processo_id: pid, tipo: "status", motivo: `Disputa iniciada em ${E.nome} (${p.orgao || ""} ${p.numero || ""}).` });
  return { ok: true, processo: `${p.orgao || ""} ${p.numero || ""}`.trim() };
}

// O robô está no portal e mandou os cookies da sessão dele: a leitura do Acesso Rápido (licita-sinc) roda com eles,
// sem login novo (o mesmo login entrando de novo derrubaria a sala). Os cookies só passam, não ficam guardados.
async function sincSessao(E: any, body: any) {
  if (!E.id) throw new Error("robô sem computador cadastrado");
  const { data: st } = await db.from("robo_estacoes").select("acesso_id,sinc_pedido_em").eq("id", E.id).maybeSingle();
  await db.from("robo_estacoes").update({ sinc_pedido_em: null }).eq("id", E.id);
  if (!st?.sinc_pedido_em || !st.acesso_id) return { ok: false, motivo: "nenhuma leitura pedida" };
  const cookies = (Array.isArray(body.cookies) ? body.cookies : []).slice(0, 80)
    .filter((c: any) => c && typeof c.name === "string" && String(c.domain || "").includes("portaldecompraspublicas.com.br"))
    .map((c: any) => ({ name: String(c.name).slice(0, 200), value: String(c.value ?? "").slice(0, 8000), domain: String(c.domain).slice(0, 200) }));
  if (!cookies.length) return { ok: false, motivo: "sem sessão do portal" };
  const { data: seg } = await db.from("segredos").select("valor").eq("chave", "cron").maybeSingle();
  const chamada = fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/licita-sinc?tarefa=sessao_robo`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-cron-key": String(seg?.valor || ""), Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
    body: JSON.stringify({ acesso_id: st.acesso_id, cookies }),
  }).then((r) => r.text()).catch(() => "");
  // deno-lint-ignore no-explicit-any
  const er = (globalThis as any).EdgeRuntime;
  if (er?.waitUntil) er.waitUntil(chamada); else await chamada;
  return { ok: true };
}

async function arquivos() {
  const { data } = await db.from("robo_arquivos").select("nome,conteudo,versao");
  return { arquivos: data || [] };
}

// Lance enviado no portal: soma em robo_itens.lances_dados (a trava de limite de lances por item usa esse número).
async function lanceDado(C: string, body: any) {
  if (!UUID.test(String(body.processo_id || "")) || !Number.isInteger(body.numero)) throw new Error("lance inválido");
  const { data: r } = await db.from("robo_itens").select("lances_dados").eq("conta_id", C).eq("processo_id", body.processo_id).eq("numero", body.numero).maybeSingle();
  if (!r) throw new Error("item não está no robô");
  const n = Number(r.lances_dados || 0) + 1;
  await db.from("robo_itens").update({ lances_dados: n, atualizado_em: new Date().toISOString() }).eq("conta_id", C).eq("processo_id", body.processo_id).eq("numero", body.numero);
  return { lances_dados: n };
}

async function captura(C: string, body: any) {
  const pid = typeof body.processo_id === "string" && UUID.test(body.processo_id) ? body.processo_id : null;
  // Guarda no máximo 200 cópias por processo (03/12/2026: as da sala com item aberto servem para calibrar o envio do lance)
  if (pid) {
    const { count } = await db.from("robo_capturas").select("id", { count: "exact", head: true }).eq("conta_id", C).eq("processo_id", pid);
    if ((count || 0) >= 200) return { ok: false, motivo: "limite de cópias" };
  }
  await db.from("robo_capturas").insert({ conta_id: C, processo_id: pid, tipo: String(body.tipo || "tela").slice(0, 40), url: String(body.url || "").slice(0, 500), html: String(body.html || "").slice(0, 1_500_000) });
  return { ok: true };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);
  try {
    const chave = req.headers.get("x-robo-key") || "";
    if (!chave) return json({ erro: "chave do robô inválida" }, 401);
    const hash = await sha256(chave);
    // Robô de cada pessoa (robo_estacoes); a chave antiga da conta (contas.robo_hash) é o robô principal.
    const { data: ests } = await db.from("robo_estacoes").select("id,conta_id,nome,pessoa,principal,chave_hash,contas!inner(ativa)").eq("contas.ativa", true).not("chave_hash", "is", null);
    let E: any = (ests || []).find((s: any) => iguais(hash, String(s.chave_hash)));
    if (!E) {
      const { data: contas } = await db.from("contas").select("id,robo_hash").eq("ativa", true).not("robo_hash", "is", null);
      const conta = (contas || []).find((c: any) => iguais(hash, String(c.robo_hash)));
      if (conta) E = (ests || []).find((s: any) => s.conta_id === conta.id && s.principal) || { id: null, conta_id: conta.id, nome: "Robô principal", pessoa: null, principal: true };
    }
    if (!E) return json({ erro: "chave do robô inválida" }, 401);
    const C: string = E.conta_id;
    const body = await req.json().catch(() => ({}));
    switch (body.acao) {
      case "pulso": return json(await pulso(C, body, E));
      case "login": return json(await login(C, body, E));
      case "eventos": return json(await eventos(C, body));
      case "pedido": return json(await pedido(C, body));
      case "proposta": return json(await proposta(C, body));
      case "arquivos": return json(await arquivos());
      case "captura": return json(await captura(C, body));
      case "lance_dado": return json(await lanceDado(C, body));
      case "verificar": return json(await verificar(C, body));
      case "sinc_sessao": return json(await sincSessao(E, body));
      case "iniciar": return json(await iniciar(C, E, body));
      case "quem": return json({ pessoa: E.pessoa || null, nome: E.nome || "" });
      default: return json({ erro: "ação desconhecida" }, 400);
    }
  } catch (e) {
    return json({ erro: String((e as Error).message || e) }, 500);
  }
});
