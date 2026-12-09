// =====================================================================
// LicitaPro · puxa os processos do "Acesso Rápido" do Portal de Compras Públicas
//
// Entra com o login de cada empresa (guardado no cofre) e lê a tabela
// "Acesso Rápido - Sessões Públicas/Suas Propostas" do painel: os processos
// em que a empresa ENVIOU PROPOSTA e que o portal ainda não deu como finalizados.
// Também confere a lista "Suas Propostas" (caso o painel mostre só os primeiros).
// Só leitura: não envia proposta, lance nem mensagem.
//
//   ?tarefa=sincronizar (agendador, com chave)   |   { acao: "sincronizar", empresa_id? } (app)
//   ?tarefa=historico&ano=2026 (agendador)       |   { acao: "historico", ano } (app)
//     → todas as participações do ano, inclusive finalizadas, com marca, lance e colocação por item
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { Sessao, PCP_OP, lerSeusProcessos, lerAcessoRapido, urlSuasPropostas, caminhoPublico, type ProcPortal } from "./pcp.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Fica de fora o que o portal já deu como encerrado para a empresa.
const ENCERRADO = /finalizad|cancelad|revogad|anulad|desert|fracassad/i;
const ORDEM: Record<string, number> = { analise: 0, participar: 1, proposta: 2 };

// Dentro da sala do processo, aba "Itens com proposta enviada pelo fornecedor" (param=10).
// Devolve os itens em que ESTE login enviou proposta: nº do item → link da "Colocação dos
// Participantes" daquele item (onde aparecem lance e marca de cada fornecedor). null = não deu para conferir.
let ultimoDiag = "";
async function itensComProposta(s: Sessao, codigo: number, deadline: number): Promise<Map<number, string> | null> {
  const salaUrl = `${PCP_OP}/4/SessaoPublica/?ttCD_CHAVE=${codigo}`;
  const sala = await s.texto(salaUrl);
  ultimoDiag = `sala→${sala.url.replace(PCP_OP, "")} (${sala.status}, ${sala.html.length}b)`;
  const itens = new Map<number, string>();
  for (let pg = 1; pg <= 60; pg++) {
    if (pg > 1 && Date.now() > deadline - 20000) return null;
    const { html, status, url } = await s.texto(`${PCP_OP}/4/SessaoPublica/lances/htmlAba.asp?param=10`, {
      method: "POST",
      body: `param=10&ttCD_LICITACAO=${codigo}&ttPagina=${pg}&ttPaginaItemLote=1`,
      extra: { Referer: salaUrl, Origin: PCP_OP, "X-Requested-With": "XMLHttpRequest", Accept: "text/html, */*; q=0.01" },
    });
    let novos = 0;
    for (const tr of html.split(/<tr[\s>]/i).slice(1)) {
      const td = tr.match(/<td[^>]*>([\s\S]*?)<\/td>/i);
      const n = td ? td[1].replace(/<[^>]+>/g, "").trim() : "";
      if (!/^\d{1,5}$/.test(n) || itens.has(Number(n))) continue;
      const rk = (tr.match(/href="(\/4\/SessaoPublica\/RankingItem\/\?[^"]+)"/i) || [])[1];
      itens.set(Number(n), rk ? rk.replace(/&amp;/g, "&") : "");
      novos++;
    }
    const t = html.replace(/<[^>]+>/g, " ").match(/Total de Registros:?\s*(\d+)/i);
    if (pg === 1 && !novos && !/Descri/i.test(html)) {
      // Sem a tabela de itens: sala indisponível
      ultimoDiag += ` · aba→${url.replace(PCP_OP, "")} (${status}): ${html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160)}`;
      return null;
    }
    if (!novos || (t && itens.size >= Number(t[1]))) break;
  }
  return itens;
}

// "Colocação dos Participantes" de um item: Fornecedor | CPF/CNPJ | Lance | Marca/Fabricante | Observações
const limpaTd = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const numBR = (t: string) => { const v = Number(t.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? v : null; };
async function lerRanking(s: Sessao, codigo: number, url: string, cnpj: string) {
  const { html } = await s.texto(PCP_OP + url, { extra: { Referer: `${PCP_OP}/4/SessaoPublica/?ttCD_CHAVE=${codigo}` } });
  const linhas: string[][] = [];
  for (const tr of html.split(/<tr[\s>]/i).slice(1)) {
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => limpaTd(m[1]));
    if (tds.length >= 4 && /\d{2,3}\.?\d{3}\.?\d{3}/.test(tds[1])) linhas.push(tds);
  }
  if (!/Marca/i.test(html) || !linhas.length) return null;
  const i = linhas.findIndex((l) => l[1].replace(/\D/g, "") === cnpj);
  if (i < 0) return { achou: false, participantes: linhas.length } as const;
  return { achou: true, marca: linhas[i][3] || "", lance: numBR(linhas[i][2]), posicao: i + 1, participantes: linhas.length } as const;
}

// Busca marca, lance e colocação da empresa nos itens que ainda não têm (para quando o tempo acaba no meio).
// Devolve true quando todos os itens foram lidos.
async function marcasDoProcesso(s: Sessao, procId: string, codigo: number, mapa: Map<number, string>, cnpj: string, deadline: number) {
  const { data: atuais } = await db.from("itens").select("numero,marca,marca_ofertada").eq("processo_id", procId);
  const porNum = new Map((atuais || []).map((i: any) => [Number(i.numero), i]));
  let feitos = 0;
  for (const [n, url] of mapa) {
    const at: any = porNum.get(n);
    if (at && at.marca_ofertada !== null && at.marca_ofertada !== undefined) continue;
    if (!url) continue;
    if (Date.now() > deadline - 15000) return { completo: false, feitos };
    const r = await lerRanking(s, codigo, url, cnpj);
    const chave = Number((url.match(/ttCD_CHAVE=(\d+)/) || [])[1] || 0) || null;
    const linha: Record<string, unknown> = { processo_id: procId, numero: n, participar: true, pcp_item_chave: chave };
    if (r && r.achou) {
      Object.assign(linha, { marca_ofertada: r.marca, nosso_lance: r.lance, nossa_posicao: r.posicao, participantes: r.participantes });
      if (!at || !at.marca) linha.marca = r.marca || null;
    } else {
      // Sem a linha da empresa (ex.: proposta desclassificada antes da disputa): marca como lido
      Object.assign(linha, { marca_ofertada: "", participantes: r ? r.participantes : null });
    }
    await db.from("itens").upsert(linha, { onConflict: "processo_id,numero" });
    feitos++;
  }
  return { completo: true, feitos };
}

async function cnpjDaEmpresa(empresaId: string | null) {
  if (!empresaId) return "";
  const { data } = await db.from("empresas").select("cnpj").eq("id", empresaId).maybeSingle();
  return String(data?.cnpj || "").replace(/\D/g, "");
}

// Cadastra no LicitaPro um processo da área do fornecedor.
async function cadastrarDoPortal(s: Sessao, x: ProcPortal, a: any, criadoPor: string, titulo: string, qtdItens: number) {
  const dados = await s.texto(`${PCP_OP}/4/Pregoes/DadosPregao/?slA=Edit&ttCD_CHAVE=${x.codigo}`);
  const caminho = caminhoPublico(dados.html);
  const link = caminho ? `https://www.portaldecompraspublicas.com.br/processos/${caminho}` : null;
  let edital: any = null;
  if (caminho) {
    const { data } = await db.from("editais").select("*").eq("conta_id", a.conta_id).ilike("link_origem", `%${caminho}%`).limit(1);
    edital = data && data[0];
  }
  const novo = {
    conta_id: a.conta_id,
    edital_id: edital?.id || null,
    controle_pncp: edital?.controle_pncp || null,
    cnpj: edital?.cnpj || null, ano: edital?.ano || null, seq: edital?.seq || null,
    pcp_path: caminho, pcp_codigo: x.codigo, portal: "pcp", link_origem: link,
    orgao: edital?.orgao || x.orgao || null, municipio: edital?.municipio || null,
    numero: (x.numero || "").split(" ")[0] || null, objeto: x.objeto || edital?.objeto || null,
    modalidade: edital?.modalidade || null, valor_estimado: edital?.valor_estimado ?? null,
    data_sessao: x.abertura, empresa_id: a.empresa_id, etapa: "proposta",
    etapa_motivo: "A proposta da empresa aparece em “Suas Propostas” no portal.",
    created_by: criadoPor, proxima_verificacao: new Date().toISOString(),
  };
  const { data: criado, error } = await db.from("processos").insert(novo).select("id,orgao,numero,data_sessao").single();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) {
      const { data: ex } = await db.from("processos").select("id,orgao,numero,data_sessao").eq("conta_id", a.conta_id).eq("pcp_codigo", x.codigo).maybeSingle();
      return { proc: ex, novo: false };
    }
    throw new Error(`Erro ao cadastrar ${x.numero}: ${error.message}`);
  }
  if (edital) await db.from("editais").update({ status: "acompanhando" }).eq("id", edital.id);
  await db.from("movimentacoes").insert({ processo_id: criado.id, fonte: "sistema", tipo: "cadastro", titulo, detalhe: `Login ${a.usuario} · proposta em ${qtdItens} item(ns)`, autor: "robô", ocorrido_em: new Date().toISOString(), chave: "cadastro" });
  return { proc: criado, novo: true };
}

// cookies: sessão do robô de lances que está no portal com este login (Arremate). Com ela, nada de login novo:
// o mesmo login entrando de novo derrubaria a sala de disputa do robô.
async function sincronizarAcesso(a: any, deadline: number, quem: string, cookies?: any[]) {
  const r = { portal: a.portal, empresa_id: a.empresa_id, lidos: 0, novos: [] as any[], ja: 0, ignorados: 0, semProposta: [] as string[], naoConferidos: [] as string[], removidos: [] as string[], aviso: "" };
  const cnpj = await cnpjDaEmpresa(a.empresa_id);
  const s = new Sessao();
  if (cookies) s.usarCookies(cookies);
  else {
    const { data: senha, error: eS } = await db.rpc("senha_acesso", { p_id: a.id });
    if (eS || !senha) throw new Error("A senha desse acesso não está guardada. Cadastre de novo em Ajustes → Empresas.");
    await s.entrar(a.usuario, String(senha));
  }
  try {

    // 1) Acesso Rápido do painel
    const painel = await s.texto(`${PCP_OP}/4/Dashboard/`);
    const mapa = new Map<number, ProcPortal>();
    for (const x of lerAcessoRapido(painel.html)) mapa.set(x.codigo, x);
    if (!/linhasFornecimento/i.test(painel.html)) throw new Error(cookies ? "A sessão do robô não abriu o painel do portal (fica para a próxima leitura)." : "Não encontrei a tabela “Acesso Rápido” no painel do portal.");

    // 2) "Suas Propostas" com a mesma regra (o painel pode mostrar só os primeiros)
    for (let pg = 1; pg <= 6; pg++) {
      if (Date.now() > deadline - 40000) break;
      const { html } = await s.texto(urlSuasPropostas(pg));
      const linhas = lerSeusProcessos(html);
      for (const x of linhas) if (!mapa.has(x.codigo) && x.situacao && !ENCERRADO.test(x.situacao)) mapa.set(x.codigo, x);
      if (linhas.length < 10) break;
      // Daí para trás é tudo finalizado: para de paginar
      if (linhas.every((x) => ENCERRADO.test(x.situacao))) break;
    }

    const lista = [...mapa.values()];
    r.lidos = lista.length;
    const candidatos = lista.filter((x) => !ENCERRADO.test(x.situacao));
    r.ignorados = lista.length - candidatos.length;

    const codigos = candidatos.map((x) => x.codigo);
    const { data: existentes } = codigos.length
      ? await db.from("processos").select("id,pcp_codigo,etapa,etapa_auto,created_by,favorito,orgao,numero").eq("conta_id", a.conta_id).in("pcp_codigo", codigos)
      : { data: [] as any[] };
    const porCodigo = new Map((existentes || []).map((p: any) => [Number(p.pcp_codigo), p]));

    for (const x of candidatos) {
      const ja = porCodigo.get(x.codigo);
      if (Date.now() > deadline - 12000) { r.aviso = "Ficaram processos para a próxima rodada."; break; }

      // Confere na sala se este login enviou proposta em algum item
      const itens = await itensComProposta(s, x.codigo, deadline);
      const nome = `${(x.orgao || "").slice(0, 60)} ${x.numero ? "Nº " + x.numero.split(" ")[0] : ""}`.trim();
      if (itens === null) {
        // Sala indisponível (ex.: suspenso antes da abertura): não cadastra nem remove; confere de novo na próxima rodada
        r.naoConferidos.push(`${nome} [${ultimoDiag}]`);
        r.ignorados++;
        continue;
      }
      if (!itens.size) {
        r.semProposta.push(nome);
        r.ignorados++;
        // Cadastrado antes pelo robô, sem anotação da equipe e sem estrela: sai do acompanhamento
        if (ja && String(ja.created_by || "").startsWith("robô") && !ja.favorito) {
          const { count } = await db.from("movimentacoes").select("id", { count: "exact", head: true }).eq("processo_id", ja.id).eq("fonte", "equipe");
          if (!count) { await db.from("processos").delete().eq("id", ja.id); r.removidos.push(nome); }
        }
        continue;
      }
      // Marca como "Vamos disputar" os itens com proposta deste login
      const marcar = [...itens.keys()].map((n) => ({ processo_id: "", numero: n, participar: true }));

      if (ja) {
        for (let i = 0; i < marcar.length; i += 300) {
          await db.from("itens").upsert(marcar.slice(i, i + 300).map((m) => ({ ...m, processo_id: ja.id })), { onConflict: "processo_id,numero" });
        }
        r.ja++;
        // Estava como "Em análise" ou "Vamos participar" e a proposta apareceu no portal → "Proposta enviada"
        if (ja.etapa_auto !== false && (ORDEM[ja.etapa] ?? 9) < 2) {
          await db.from("processos").update({ etapa: "proposta", etapa_motivo: "A proposta da empresa aparece em “Suas Propostas” no portal." }).eq("id", ja.id);
          await db.from("movimentacoes").upsert({ processo_id: ja.id, fonte: "sistema", tipo: "etapa", titulo: "Etapa: Proposta enviada (automático)", detalhe: "A proposta da empresa apareceu no portal.", autor: "robô", ocorrido_em: new Date().toISOString(), importante: true, chave: "etapa-proposta" }, { onConflict: "processo_id,chave", ignoreDuplicates: true });
        }
        // Marca ofertada, lance e colocação nos itens
        await marcasDoProcesso(s, ja.id, x.codigo, itens, cnpj, deadline);
        continue;
      }
      if (r.novos.length >= 25) { r.aviso = "Ficaram processos para a próxima rodada."; break; }

      const { proc: criado } = await cadastrarDoPortal(s, x, a, `robô · Acesso Rápido (${quem})`, "Processo puxado do “Acesso Rápido” do portal (proposta enviada)", itens.size);
      if (!criado) { r.ja++; continue; }
      for (let i = 0; i < marcar.length; i += 300) {
        await db.from("itens").upsert(marcar.slice(i, i + 300).map((m) => ({ ...m, processo_id: criado.id })), { onConflict: "processo_id,numero" });
      }
      await marcasDoProcesso(s, criado.id, x.codigo, itens, cnpj, deadline);
      r.novos.push(criado);
    }
  } finally {
    await s.sair();
  }
  return r;
}

// contaId: só os acessos daquela conta (chamada pelo app); sem conta (tarefa automática), todas as contas ativas.
// Arremate (03/12/2026, pedido do dono): o mesmo login do PCP em dois lugares derruba a sessão. Se um robô está no
// portal agora com este login (robo_estacoes.no_portal, sinal nos últimos 2 min), a leitura NÃO entra de novo:
// pede ao robô a sessão dele (robo_estacoes.sinc_pedido_em). O robô responde em segundos pela licita-robo, que chama
// esta função com ?tarefa=sessao_robo e os cookies; a leitura roda com a mesma sessão e não sai do portal.
async function loginEmUsoPeloRobo(acessoId: string) {
  const desde = new Date(Date.now() - 120000).toISOString();
  const { data } = await db.from("robo_estacoes").select("id,nome").eq("acesso_id", acessoId).eq("no_portal", true).gt("sinal_em", desde).limit(1);
  return data && data[0] ? { id: data[0].id as string, nome: String(data[0].nome || "robô") } : null;
}

async function sincronizarPelaSessao(acessoId: string, cookies: any[], deadline: number) {
  const { data: a } = await db.from("acessos").select("id,empresa_id,conta_id,portal,usuario,senha_id").eq("id", acessoId).maybeSingle();
  if (!a) throw new Error("acesso não encontrado");
  try {
    const r = await sincronizarAcesso(a, deadline, "robô · sessão do Arremate", cookies);
    await db.from("acessos").update({ sinc_em: new Date().toISOString(), sinc_ok: true, sinc_msg: `Pela sessão do robô: ${r.novos.length} novo(s), ${r.ja} já acompanhado(s), ${r.ignorados} sem proposta ou encerrado(s)${r.removidos.length ? `, ${r.removidos.length} removido(s)` : ""}` }).eq("id", a.id);
    return r;
  } catch (e) {
    const msg = String((e as Error).message || e);
    await db.from("acessos").update({ sinc_em: new Date().toISOString(), sinc_ok: false, sinc_msg: `Pela sessão do robô: ${msg}`.slice(0, 300) }).eq("id", a.id);
    return { erro: msg };
  }
}

// pessoa: "Buscar meus processos" do Arremate (pedido do dono, 03/12/2026) usa só o login do PCP de quem clicou
// (o dono, sem login próprio, usa o da empresa).
async function sincronizar(empresaId: string | undefined, deadline: number, quem: string, contaId?: string, pessoa?: { email: string; admin: boolean }) {
  let q = db.from("acessos").select("id,empresa_id,conta_id,portal,usuario,senha_id,pessoa,contas!inner(ativa)").not("senha_id", "is", null).eq("portal", "pcp").eq("contas.ativa", true);
  if (contaId) q = q.eq("conta_id", contaId);
  if (empresaId) q = q.eq("empresa_id", empresaId);
  let { data: acessos } = await q;
  if (pessoa) {
    const meus = (acessos || []).filter((a: any) => a.pessoa === pessoa.email);
    acessos = meus.length ? meus : pessoa.admin ? (acessos || []).filter((a: any) => !a.pessoa) : [];
    if (!acessos.length) throw new Error("Você ainda não tem login do Portal de Compras Públicas no seu nome. O dono cadastra em LicitaPro → Ajustes → Empresas e acessos.");
  }
  if (!acessos || !acessos.length) throw new Error("Não há login do Portal de Compras Públicas guardado. Cadastre em Ajustes → Empresas e acessos.");
  const resultados: any[] = [];
  for (const a of acessos) {
    if (Date.now() > deadline - 15000) break;
    const robo = await loginEmUsoPeloRobo(a.id);
    if (robo) {
      await db.from("robo_estacoes").update({ sinc_pedido_em: new Date().toISOString() }).eq("id", robo.id);
      await db.from("acessos").update({ sinc_em: new Date().toISOString(), sinc_ok: true, sinc_msg: `O robô (${robo.nome}) está no portal com este login: a leitura usa a sessão dele, sem entrar de novo.` }).eq("id", a.id);
      resultados.push({ pelo_robo: robo.nome });
      continue;
    }
    try {
      const r = await sincronizarAcesso(a, deadline, quem);
      await db.from("acessos").update({ sinc_em: new Date().toISOString(), sinc_ok: true, sinc_msg: `${r.novos.length} novo(s), ${r.ja} já acompanhado(s), ${r.ignorados} sem proposta ou encerrado(s)${r.removidos.length ? `, ${r.removidos.length} removido(s)` : ""}` }).eq("id", a.id);
      resultados.push(r);
    } catch (e) {
      const msg = String((e as Error).message || e);
      await db.from("acessos").update({ sinc_em: new Date().toISOString(), sinc_ok: false, sinc_msg: msg.slice(0, 300) }).eq("id", a.id);
      resultados.push({ portal: a.portal, empresa_id: a.empresa_id, erro: msg });
    }
  }
  return { resultados };
}

// ---------- Participações do ano (inclusive processos já finalizados) ----------
// Lê "Suas Propostas" até o começo do ano, cadastra os processos com proposta da empresa
// e busca, item por item, a marca ofertada, o lance final e a colocação. O resultado (quem venceu)
// vem depois, quando o robô de acompanhamento lê o histórico do chat de cada processo.
// Feito em partes: cada chamada continua de onde a anterior parou.
async function historicoAcesso(a: any, ano: number, deadline: number, quem: string, desde = "") {
  const r = { ano, noAno: 0, novos: 0, completos: 0, pendentes: 0, semProposta: 0, naoConferidos: [] as string[], itensLidos: 0 };
  const { data: senha, error: eS } = await db.rpc("senha_acesso", { p_id: a.id });
  if (eS || !senha) throw new Error("A senha desse acesso não está guardada. Cadastre de novo em Ajustes → Empresas.");
  const cnpj = await cnpjDaEmpresa(a.empresa_id);
  const ignorar = new Set<number>((a.hist_ignorar || []).map(Number));
  const s = new Sessao();
  try {
    await s.entrar(a.usuario, String(senha));
    const doAno: ProcPortal[] = [];
    for (let pg = 1; pg <= 40; pg++) {
      const { html } = await s.texto(urlSuasPropostas(pg));
      const linhas = lerSeusProcessos(html);
      for (const x of linhas) if (x.abertura && Number(x.abertura.slice(0, 4)) === ano && (!desde || x.abertura.slice(0, 10) >= desde)) doAno.push(x);
      if (linhas.length < 10) break;
      if (linhas.every((x) => x.abertura && Number(x.abertura.slice(0, 4)) < ano)) break;
    }
    r.noAno = doAno.length;
    const { data: existentes } = doAno.length
      ? await db.from("processos").select("id,pcp_codigo,marcas_ok").eq("conta_id", a.conta_id).in("pcp_codigo", doAno.map((x) => x.codigo))
      : { data: [] as any[] };
    const porCodigo = new Map((existentes || []).map((p: any) => [Number(p.pcp_codigo), p]));
    const novosIgnorar: number[] = [];
    for (const x of doAno) {
      const ja: any = porCodigo.get(x.codigo);
      if (ignorar.has(x.codigo)) { r.semProposta++; continue; }
      if (ja && ja.marcas_ok) { r.completos++; continue; }
      if (Date.now() > deadline - 25000) { r.pendentes++; continue; }
      const nome = `${(x.orgao || "").slice(0, 60)} ${x.numero ? "Nº " + x.numero.split(" ")[0] : ""}`.trim();
      const itens = await itensComProposta(s, x.codigo, deadline);
      if (itens === null) { r.naoConferidos.push(`${nome} [${ultimoDiag}]`); continue; }
      if (!itens.size) { r.semProposta++; novosIgnorar.push(x.codigo); continue; }
      let procId = ja?.id;
      if (!procId) {
        const c = await cadastrarDoPortal(s, x, a, `robô · Participações ${ano} (${quem})`, `Processo de ${ano} puxado de “Suas Propostas” do portal`, itens.size);
        procId = c.proc?.id;
        if (!procId) continue;
        if (c.novo) r.novos++;
      }
      const linhas = [...itens.keys()].map((n) => ({ processo_id: procId, numero: n, participar: true }));
      for (let i = 0; i < linhas.length; i += 300) await db.from("itens").upsert(linhas.slice(i, i + 300), { onConflict: "processo_id,numero" });
      const m = await marcasDoProcesso(s, procId, x.codigo, itens, cnpj, deadline);
      r.itensLidos += m.feitos;
      if (m.completo) { await db.from("processos").update({ marcas_ok: true }).eq("id", procId); r.completos++; }
      else r.pendentes++;
    }
    if (novosIgnorar.length) await db.from("acessos").update({ hist_ignorar: [...ignorar, ...novosIgnorar] }).eq("id", a.id);
  } finally {
    await s.sair();
  }
  return r;
}

async function historico(ano: number, empresaId: string | undefined, deadline: number, quem: string, desde = "", contaId?: string) {
  let q = db.from("acessos").select("id,empresa_id,conta_id,portal,usuario,senha_id,hist_ignorar,contas!inner(ativa)").not("senha_id", "is", null).eq("portal", "pcp").eq("contas.ativa", true);
  if (contaId) q = q.eq("conta_id", contaId);
  if (empresaId) q = q.eq("empresa_id", empresaId);
  const { data: acessos } = await q;
  if (!acessos || !acessos.length) throw new Error("Não há login do Portal de Compras Públicas guardado. Cadastre em Ajustes → Empresas e acessos.");
  const resultados: any[] = [];
  for (const a of acessos) {
    if (Date.now() > deadline - 30000) break;
    const robo = await loginEmUsoPeloRobo(a.id);
    if (robo) { await db.from("acessos").update({ hist_em: new Date().toISOString(), hist_msg: `Fica para depois: o robô (${robo.nome}) está no portal com este login agora.` }).eq("id", a.id); continue; }
    try {
      const r = await historicoAcesso(a, ano, deadline, quem, desde);
      const msg = r.pendentes || r.naoConferidos.length
        ? `${ano}: ${r.completos} de ${r.noAno - r.semProposta} processos com proposta lidos; continuando…`
        : `${ano}: ${r.completos} processos com proposta, todos lidos (marca, lance e colocação).`;
      await db.from("acessos").update({ hist_em: new Date().toISOString(), hist_msg: msg }).eq("id", a.id);
      resultados.push(r);
    } catch (e) {
      const msg = String((e as Error).message || e);
      await db.from("acessos").update({ hist_em: new Date().toISOString(), hist_msg: msg.slice(0, 300) }).eq("id", a.id);
      resultados.push({ erro: msg });
    }
  }
  return { resultados };
}

// Permissão por área, igual ao app (perm/alt em App.jsx): o administrador da conta vê e altera tudo;
// os demais precisam de "<área>" (Ver) e, para mudar dados, também de "<área>_alterar" (painel Auraxis).
const podeVer = (m: any, a: string) => m?.papel === "admin" || m?.permissoes?.[a] === true;
const podeAlterar = (m: any, a: string) => m?.papel === "admin" || (m?.permissoes?.[a] === true && m?.permissoes?.[`${a}_alterar`] === true);
const SEM_PERMISSAO = (o: string) => ({ erro: `Seu usuário não tem permissão para ${o}. Peça ao administrador.` });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const deadline = Date.now() + 110_000;
  try {
    const tarefa = new URL(req.url).searchParams.get("tarefa");
    if (tarefa) {
      const { data: seg } = await db.from("segredos").select("valor").eq("chave", "cron").maybeSingle();
      if (!seg || (req.headers.get("x-cron-key") || "") !== seg.valor) return json({ erro: "não autorizado" }, 401);
      if (tarefa === "sessao_robo") {
        const b = await req.json().catch(() => ({}));
        if (!/^[0-9a-f-]{36}$/i.test(String(b.acesso_id || "")) || !Array.isArray(b.cookies)) return json({ erro: "pedido inválido" }, 400);
        return json(await sincronizarPelaSessao(b.acesso_id, b.cookies.slice(0, 80), deadline));
      }
      if (tarefa === "historico") return json(await historico(Number(new URL(req.url).searchParams.get("ano") || new Date().getFullYear()), undefined, deadline, "automático", new URL(req.url).searchParams.get("desde") || ""));
      return json(await sincronizar(undefined, deadline, "automático"));
    }
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(token);
    const email = (u?.user?.email || "").toLowerCase();
    if (!email) return json({ erro: "Faça login novamente." }, 401);
    const { data: membro } = await db.from("equipe").select("papel,ativo,conta_id,nome,permissoes,contas(ativa)").eq("email", email).maybeSingle();
    if (!membro || !membro.ativo || !(membro as any).contas?.ativa) return json({ erro: "Seu acesso ainda não foi liberado pelo administrador." }, 403);
    const body = await req.json().catch(() => ({}));
    // Ler o portal cadastra/remove processos: precisa alterar o Acompanhamento.
    // "meus" (Arremate) também vale para quem altera os Lances (robô).
    if (body.acao === "meus" ? !podeAlterar(membro, "processos") && !podeAlterar(membro, "robo") : !podeAlterar(membro, "processos"))
      return json(SEM_PERMISSAO("buscar processos no portal"), 403);
    const emp = typeof body.empresa_id === "string" && /^[0-9a-f-]{36}$/i.test(body.empresa_id) ? body.empresa_id : undefined;
    const quem = (membro.nome || email.split("@")[0]).slice(0, 40);
    if (body.acao === "historico") {
      const ano = Number(body.ano) >= 2020 && Number(body.ano) <= 2100 ? Number(body.ano) : new Date().getFullYear();
      return json(await historico(ano, emp, deadline, quem, String(body.desde || ""), membro.conta_id));
    }
    if (body.acao === "meus") return json(await sincronizar(emp, deadline, quem, membro.conta_id, { email, admin: membro.papel === "admin" }));
    return json(await sincronizar(emp, deadline, quem, membro.conta_id));
  } catch (e) {
    return json({ erro: String((e as Error).message || e) }, 500);
  }
});
