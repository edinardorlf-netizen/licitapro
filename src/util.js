import { createClient } from "@supabase/supabase-js";
import { buscar, ligarServico, FORA_DO_AR } from "./servico.js";

const cfg = (typeof window !== "undefined" && window.LICITAPRO_CONFIG) || {};
export const sb = cfg.url && cfg.key
  ? createClient(cfg.url, cfg.key, { global: { fetch: buscar }, auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: typeof window !== "undefined" && window.ARREMATE ? "arremate-auth" : typeof window !== "undefined" && window.PAINEL ? "painel-auth" : "licitapro-auth" } })
  : null;
if (sb) ligarServico(sb);
export const appUrl = () => (typeof location !== "undefined" ? `${location.origin}${location.pathname}` : "");

export const PORTAIS = {
  pcp: { nome: "Portal de Compras Públicas", curto: "Compras Públicas", cor: "#1D4ED8" },
  licitar: { nome: "Licitar Digital", curto: "Licitar Digital", cor: "#7C3AED" },
  comprasgov: { nome: "Compras.gov.br", curto: "Compras.gov", cor: "#0F766E" },
  bll: { nome: "BLL Compras", curto: "BLL", cor: "#B45309" },
  "licitacoes-e": { nome: "Licitações-e (BB)", curto: "Licitações-e", cor: "#A16207" },
  mg: { nome: "Compras MG (Estado)", curto: "Compras MG", cor: "#BE123C" },
  bnc: { nome: "BNC", curto: "BNC", cor: "#475569" },
  licitanet: { nome: "Licitanet", curto: "Licitanet", cor: "#475569" },
  outro: { nome: "Outro sistema", curto: "Outro", cor: "#64748B" },
};
export const portal = (k) => PORTAIS[k] || PORTAIS.outro;

export const ETAPAS = [
  // Antes da sessão
  { id: "analise", nome: "Em análise", cor: "#64748B", grupo: "Antes da sessão" },
  { id: "participar", nome: "Vamos participar", cor: "#0E7490", grupo: "Antes da sessão" },
  { id: "proposta", nome: "Proposta enviada", cor: "#1D4ED8", grupo: "Antes da sessão" },
  { id: "suspenso", nome: "Suspenso / em republicação", cor: "#B45309", grupo: "Antes da sessão" },
  // Sessão pública (Lei 14.133, art. 17: lances, julgamento, habilitação, recurso, homologação)
  { id: "disputa", nome: "Disputa de lances", cor: "#C2410C", grupo: "Sessão" },
  { id: "julgamento", nome: "Julgamento / aceitação", cor: "#9333EA", grupo: "Sessão" },
  { id: "habilitacao", nome: "Habilitação", cor: "#7C3AED", grupo: "Sessão" },
  { id: "recurso", nome: "Recurso", cor: "#BE185D", grupo: "Sessão" },
  { id: "homologacao", nome: "Adjudicação / homologação", cor: "#0F766E", grupo: "Sessão" },
  // Depois da vitória (marcadas pela equipe)
  { id: "ata", nome: "Ata / contrato assinado", cor: "#15803D", grupo: "Depois da vitória" },
  { id: "execucao", nome: "Empenho / entrega", cor: "#166534", grupo: "Depois da vitória" },
  { id: "concluido", nome: "Concluído", cor: "#78716C", grupo: "Fim" },
];
export const etapa = (id) => ETAPAS.find((e) => e.id === id) || ETAPAS[0];
export const RESULTADOS = [
  { id: "ganhamos", nome: "🏆 Ganhamos", cor: "#15803D" },
  { id: "ganhamos_parte", nome: "🏆 Ganhamos parte", cor: "#15803D" },
  { id: "perdemos", nome: "Perdemos", cor: "#B91C1C" },
  { id: "desistimos", nome: "Desistimos", cor: "#94A3B8" },
  { id: "cancelado", nome: "Cancelado / deserto / fracassado", cor: "#78716C" },
];
export const resultado = (id) => RESULTADOS.find((r) => r.id === id) || null;
export const ganhou = (p) => p.resultado === "ganhamos" || p.resultado === "ganhamos_parte";
export const A_LANCAR = ["analise", "participar"]; // ⭐ Vamos participar: proposta ainda não enviada
export const ACOMPANHANDO = ["disputa", "julgamento", "habilitacao", "recurso", "homologacao"]; // sessão já aberta
export const POS_VITORIA = ["ata", "execucao"];
// Processos "vivos" (Início e Agenda)
export const ATIVAS = ["analise", "participar", "proposta", "suspenso", ...ACOMPANHANDO];
// Fim do processo (decisão do dono, 24/11/2026): encaminhado para adjudicação / homologação já é fim:
// tudo o que a empresa tinha a fazer na sessão terminou. Vai direto para "Finalizados" (com ou sem vitória).
export const finalizado = (p) =>
  POS_VITORIA.includes(p.etapa) || p.etapa === "concluido" || p.etapa === "homologacao";
// Categorias da aba Processos: cada processo fica em uma só (exceto "Todos").
export const CATEGORIAS = [
  { id: "vamos", nome: "⭐ Vamos participar", desc: "Proposta ainda a lançar", teste: (p) => A_LANCAR.includes(p.etapa) },
  { id: "proposta", nome: "📨 Proposta enviada", desc: "Aguardando a abertura da sessão (ou suspenso antes dela)", teste: (p) => p.etapa === "proposta" || (p.etapa === "suspenso" && !ACOMPANHANDO.includes(p.etapa_antes)) },
  { id: "acompanhando", nome: "👁 Em disputa", desc: "Sessão aberta: lances, julgamento, habilitação e recurso", teste: (p) => ["disputa", "julgamento", "habilitacao", "recurso"].includes(p.etapa) || (p.etapa === "suspenso" && ACOMPANHANDO.includes(p.etapa_antes)) },
  { id: "ganhos", nome: "🏆 Finalizados com vitória", desc: "Encaminhados para adjudicação / homologação ou homologados, com itens vencidos: ata, contrato, empenho e entrega", teste: (p) => finalizado(p) && (ganhou(p) || POS_VITORIA.includes(p.etapa)) },
  { id: "perdidos", nome: "Finalizados sem vitória", desc: "Encaminhados para homologação, homologados ou encerrados sem itens para a empresa", teste: (p) => finalizado(p) && !ganhou(p) && !POS_VITORIA.includes(p.etapa) },
  { id: "todos", nome: "Todos", desc: "", teste: () => true },
];

// Áreas que cada pessoa pode ver (equipe.permissoes). Só o administrador Auraxis muda (painel Auraxis);
// o administrador de cada conta vê tudo. "pai": enquanto a permissão nova não foi gravada para a pessoa,
// vale a antiga de onde ela saiu (ninguém perde nem ganha acesso quando surge uma permissão nova).
export const PERMISSOES = [
  { id: "radar", nome: "Busca de Editais" },
  { id: "processos", nome: "Início e Acompanhamento" },
  { id: "proposta", nome: "Proposta", pai: "processos" },
  { id: "robo", nome: "Lances (robô)" },
  { id: "robo_lance", nome: "🔴 Lance real (o robô dá lance valendo nos processos da pessoa)", soVer: true, perigo: true },
  { id: "contratos", nome: "Contratos (itens ganhos)" },
  { id: "demandas", nome: "Compras (relatório de pendentes, cotação e pedidos)", pai: "contratos" },
  { id: "reequilibrio", nome: "Reequilíbrio de preços" },
  { id: "agenda", nome: "Agenda", pai: "processos", soVer: true },
  // A aba Produtos saiu do menu em 29/12/2026 (decisão do dono): a permissão continua valendo para quem já tem, mas não é mais oferecida.
  { id: "catalogo", nome: "Produtos (preço médio de venda)", oculta: true },
  { id: "custos", nome: "Ver e lançar custos e markup" },
  { id: "orcamentos", nome: "Orçamentos de venda e estoque" },
  { id: "financeiro", nome: "Financeiro (contas a receber do privado)" },
];
// Módulos por cliente (contas.modulos, só a Auraxis muda). O que não está aqui é do pacote base: todos têm.
// "precisa": só vale com o outro módulo ligado. A mesma regra está no banco (conta_tem).
export const MODULOS = [
  { id: "demandas", nome: "Compras", desc: "Pedidos, cotação e compras" },
  { id: "orcamentos", nome: "Orçamentos", desc: "Venda para clientes particulares e estoque" },
  { id: "prospeccao", nome: "Prospecção", desc: "Busca de novos clientes", precisa: "orcamentos" },
  { id: "financeiro", nome: "Financeiro", desc: "Contas, fluxo de caixa, DRE e impostos" },
  { id: "site", nome: "Site (loja no Wix)", desc: "Preço e estoque da loja; precisa da chave do Wix da empresa", precisa: "orcamentos", exclusivo: true }, // não é oferecido: só aparece na empresa que já tem (o banco recusa nas outras)
];
// Conectores por cliente (contas.conectores, só a Auraxis liga): funções ligadas a um sistema ou órgão específico.
// Ficam desligados em toda empresa nova; ligar só para quem usa aquele sistema.
export const CONECTORES = [
  { id: "ouroweb", nome: "Importador do Ouro Web", desc: "Financeiro: lê os relatórios em Excel do ERP Ouro Web" },
  { id: "anual", nome: "Análise por ano", desc: "Financeiro: comparação entre anos a partir das notas importadas do ERP" },
  { id: "tce", nome: "Pagamentos dos órgãos (TCE-MG)", desc: "Conciliação: lê o arquivo de despesas do TCE de Minas Gerais" },
  { id: "pdv", nome: "Relatórios em PDF do PDV", desc: "Estoque e Compras: lê os PDFs de custo, listagem de produtos e itens pendentes do PDV" },
];
export const conectorTem = (conta, k) => !!(conta && Array.isArray(conta.conectores) && conta.conectores.includes(k));
export const PACOTE_BASE = "Busca de Editais, Acompanhamento, Proposta, Lances, Contratos, Reequilíbrio, Agenda e Produtos";
export function contaTem(modulos, k) {
  const m = MODULOS.find((x) => x.id === k);
  if (!m || !Array.isArray(modulos)) return true; // pacote base (ou banco ainda sem a lista)
  return modulos.includes(k) && (!m.precisa || modulos.includes(m.precisa));
}

export function temPerm(permissoes, k) {
  const p = permissoes || {};
  if (p[k] !== undefined) return !!p[k];
  const d = PERMISSOES.find((x) => x.id === k);
  return !!(d && d.pai && p[d.pai]);
}

// Alterar por área: "<área>_alterar" (só vale com o ver). Sem gravar, herda do "pai" e, nas contas antigas, de "editar".
export function podeAlterar(permissoes, k) {
  const p = permissoes || {};
  const d = PERMISSOES.find((x) => x.id === k);
  if (!d || d.soVer || !temPerm(p, k)) return false;
  const ka = `${k}_alterar`;
  if (p[ka] !== undefined) return !!p[ka];
  if (d.pai) return podeAlterar(p, d.pai);
  return !!p.editar;
}
export const algumaAlteracao = (permissoes) => PERMISSOES.some((x) => podeAlterar(permissoes, x.id));

export const PAPEIS = {
  admin: "Administrador",
  equipe: "Usuário",
  acompanha: "Usuário",
};

const TZ = "America/Sao_Paulo";
export const fmtData = (iso) => (iso ? new Date(iso).toLocaleDateString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" }) : "—");
export const fmtDataCurta = (iso) => (iso ? new Date(iso).toLocaleDateString("pt-BR", { timeZone: TZ, day: "2-digit", month: "short" }).replace(".", "") : "—");
export const fmtHora = (iso) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }) : "");
export const fmtDH = (iso) => (iso ? `${fmtData(iso)} às ${fmtHora(iso)}` : "—");
export const diaChave = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
export const hojeChave = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
export const diaLongo = (chave) => {
  const hoje = hojeChave();
  const amanha = new Date(Date.now() + 864e5).toLocaleDateString("en-CA", { timeZone: TZ });
  const ontem = new Date(Date.now() - 864e5).toLocaleDateString("en-CA", { timeZone: TZ });
  if (chave === hoje) return "Hoje";
  if (chave === amanha) return "Amanhã";
  if (chave === ontem) return "Ontem";
  const [y, m, d] = chave.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
};
export const falta = (iso) => {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - Date.now();
  const abs = Math.abs(ms);
  const min = Math.round(abs / 6e4);
  const h = Math.round(abs / 36e5);
  const d = Math.round(abs / 864e5);
  const txt = min < 60 ? `${min} min` : h < 36 ? `${h} h` : `${d} dias`;
  return ms >= 0 ? `em ${txt}` : `há ${txt}`;
};
export const brl = (v, casas = 2) =>
  v == null || v === "" || isNaN(Number(v)) ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: casas, maximumFractionDigits: Math.max(casas, 4) });
export const num = (v) => (v == null ? "—" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 4 }));

export function parseNum(s) {
  if (s == null || s === "") return null;
  if (typeof s === "number") return s;
  let t = String(s).replace(/[^\d.,-]/g, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  return t !== "" && isFinite(n) ? n : null;
}
export const fmtIn = (v) => (v == null ? "" : String(Number(v)).replace(".", ","));

/* Preço mínimo para o lance: cobre custo + frete e garante impostos e margem sobre o preço. */
export function valorMinimo({ custo, frete, impostos_pct, margem_pct }) {
  const c = (Number(custo) || 0) + (Number(frete) || 0);
  if (!c) return null;
  const p = ((Number(impostos_pct) || 0) + (Number(margem_pct) || 0)) / 100;
  if (p >= 0.95) return null;
  return Math.round((c / (1 - p)) * 10000) / 10000;
}

const ERROS_PT = [
  [/JWT expired|token is expired|Auth session missing|session_not_found|refresh_token_not_found|Invalid Refresh Token|Invalid JWT/i, "Sua sessão venceu. Saia e entre de novo."],
  [/violates foreign key/i, "Este registro está em uso em outro lugar e não pode ser apagado ou alterado assim."],
  [/violates not-null|null value in column/i, "Falta preencher um campo obrigatório."],
  [/violates check constraint/i, "Um dos valores informados não é aceito."],
  [/violates unique constraint/i, "Já existe um registro igual a este."],
  [/invalid input (syntax|value)/i, "Um dos valores foi digitado num formato inválido."],
  [/value too long/i, "Um dos textos é grande demais para o campo."],
  [/out of range/i, "Um dos números é grande demais."],
  [/statement timeout|canceling statement|timed out|\btimeout\b/i, "A operação demorou demais. Tente de novo em instantes."],
  [/non-2xx status code|FunctionsHttpError|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time/i, "O servidor não conseguiu concluir o pedido. Tente de novo em instantes."],
  [/Could not find the (function|table|column|relation)|schema cache|does not exist/i, "Esta parte ainda não está disponível no servidor. Avise a Auraxis."],
  [/multiple \(or no\) rows|PGRST116|\bno rows\b/i, "Registro não encontrado."],
  [/should be different from the old/i, "A senha nova precisa ser diferente da atual."],
  [/weak password|Password is known|pwned/i, "Senha fraca demais. Escolha outra."],
  [/Invalid TOTP|\bmfa\b|challenge (has )?expired|factor/i, "Código de verificação inválido ou vencido."],
  [/User not found|user_not_found/i, "Usuário não encontrado."],
  [/not authorized|not allowed|unauthorized|forbidden/i, "Sem autorização para isso. Saia e entre de novo."],
  [/payload too large|exceeded the maximum|too large|maximum allowed size/i, "O arquivo é grande demais."],
  [/aborted|AbortError/i, "A operação foi interrompida. Tente de novo."],
  [/bucket not found|object not found|\bnot found\b/i, "Não encontrado."],
];
export function errMsg(e) {
  const m = (e && (e.message || e.error_description || e.erro)) || String(e || "");
  if (/Service for this project is restricted|exceed_\w+_quota|Payment Required/i.test(m)) return FORA_DO_AR;
  if (/Invalid login/i.test(m)) return "E-mail ou senha incorretos.";
  if (/Email not confirmed/i.test(m)) return "Confirme seu e-mail pelo link que enviamos antes de entrar.";
  if (/duplicate key value/i.test(m)) return "Já existe um registro igual a este.";
  if (/already registered|already exists/i.test(m)) return "Este e-mail já tem conta. Use “Entrar”.";
  if (/Password should be|at least 6/i.test(m)) return "A senha precisa ter pelo menos 6 caracteres.";
  if (/Failed to fetch|NetworkError|Load failed|Failed to send a request to the Edge Function|FunctionsFetchError|FunctionsRelayError/i.test(m)) return "Sem conexão com o servidor. Confira a internet e tente de novo.";
  if (/rate limit|too many/i.test(m)) return "Muitas tentativas seguidas. Aguarde alguns minutos.";
  if (/row-level security|permission denied/i.test(m)) return "Seu perfil não tem permissão para isso.";
  for (const [re, pt] of ERROS_PT) if (re.test(m)) return pt;
  // sobrou mensagem técnica em inglês: o detalhe vai para o console (suporte), a pessoa lê em português
  if (m && !/[áàâãéêíóôõúç]/i.test(m) && /\b(the|is not|error|failed|invalid|unexpected|cannot|could not|undefined|null|not found|missing|unable|denied|exceeded|required)\b/i.test(m)) {
    try { console.warn("[LicitaPro] erro técnico:", m); } catch (x) { /* ignora */ }
    return "Algo deu errado. Tente de novo; se continuar, avise a Auraxis.";
  }
  return m || "Algo deu errado. Tente de novo.";
}

export async function chamarRobo(body, funcao = "licita") {
  const { data, error } = await sb.functions.invoke(funcao, { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); if (j && j.erro) msg = j.erro; } catch (e) { /* ignora */ }
    throw new Error(msg);
  }
  if (data && data.erro) throw new Error(data.erro);
  return data;
}

export const iniciais = (s) => (s || "?").trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase();

// Robô de lances em pausa (23/12/2026, decisão do dono): está sendo refeito como projeto separado. Com isto ligado,
// as telas do Arremate não ficam consultando o banco sozinhas (só ao abrir) e mostram o aviso.
export const ROBO_PAUSADO = true;
