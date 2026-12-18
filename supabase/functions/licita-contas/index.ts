// =====================================================================
// LicitaPro · contas (empresas clientes) e acessos da equipe — no mesmo jeito do LojaPro
//
// O administrador Auraxis (tabela auraxis_admins) cria a conta de cada cliente (código + nome)
// e cadastra as pessoas com NOME + senha provisória. No primeiro acesso a pessoa cria a própria senha.
// Desde 14/12/2026 o administrador da conta não mexe em pessoas, senhas nem permissões: só o administrador Auraxis.
// Por dentro, o login usa um e-mail interno que ninguém vê e para onde nada é enviado:
//   <nome>.<código>@contas.licitapro.invalid   (o app monta o mesmo e-mail na tela de entrada)
// verify_jwt = true. Cada conta só enxerga os próprios dados (regras do banco por conta_id).
//
// POST { acao, ... }:
//   eu · contas · conta_criar · conta_alterar · pessoas · pessoa_criar · pessoa_senha · pessoa_alterar · pessoa_remover · pessoa_permissoes (só Auraxis) · robo_chave
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
class Erro extends Error { constructor(msg: string, public status = 400) { super(msg); } }

export const DOMINIO = "contas.licitapro.invalid";
const normalizar = (t: string) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const slug = (t: string) => normalizar(t).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const codigoConta = (t: string) => slug(t).replace(/-/g, "");
const emailInterno = (codigo: string, nome: string) => `${slug(nome)}.${codigo}@${DOMINIO}`;
const UUID = /^[0-9a-f-]{36}$/i;
// Perfil: Administrador (vê e altera tudo) ou Usuário ("equipe"). "acompanha" (antigo) vira Usuário.
const PAPEIS = ["admin", "equipe"];
const papelDe = (v: unknown) => (v === "acompanha" ? "equipe" : String(v || ""));
// Permissões por área: ver (<área>) e alterar (<área>_alterar). Só o administrador Auraxis muda (tabela do painel).
// O administrador da conta cadastra pessoas (só vendo Acompanhamento e Contratos), dá senha provisória e bloqueia, mas não libera áreas.
const AREAS = ["radar", "processos", "proposta", "robo", "contratos", "demandas", "reequilibrio", "agenda", "catalogo", "custos", "orcamentos", "financeiro", "robo_lance"];
const SEM_ALTERAR = ["agenda", "robo_lance"];
const PERM_IDS = [...AREAS, ...AREAS.filter((a) => !SEM_ALTERAR.includes(a)).map((a) => `${a}_alterar`)];
const INICIAL: Record<string, boolean> = Object.fromEntries(PERM_IDS.map((k) => [k, k === "processos" || k === "contratos"]));
// Módulos que a Auraxis liga por cliente; o resto é do pacote base (a mesma lista está em src/util.js e em conta_tem, no banco)
const MODULOS = ["demandas", "orcamentos", "prospeccao", "financeiro", "site"];
const PERM: Record<string, Record<string, boolean>> = { admin: {}, equipe: INICIAL };

async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function cnpjValido(c: string) {
  const d = String(c || "").replace(/\D/g, "");
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const calc = (n: number) => { let s = 0, p = n - 7; for (let i = 0; i < n; i++) { s += Number(d[i]) * p--; if (p < 2) p = 9; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

// Quem está chamando: administrador Auraxis e/ou administrador de uma conta
async function quem(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(token);
  const email = (u?.user?.email || "").toLowerCase();
  if (!email) throw new Erro("Faça login novamente.", 401);
  const [{ data: ax }, { data: m }] = await Promise.all([
    db.from("auraxis_admins").select("email,papel,ativo").eq("email", email).maybeSingle(),
    db.from("equipe").select("email,papel,ativo,conta_id").eq("email", email).maybeSingle(),
  ]);
  // Auraxis só vale com a verificação em duas etapas feita nesta sessão (aal2 no token, que o getUser acabou de validar)
  const auraxis = !!ax && ax.ativo && aalDe(token) === "aal2";
  const adminDe = m && m.ativo && m.papel === "admin" ? m.conta_id as string : null;
  return { email, auraxis, auraxisPapel: auraxis ? String(ax!.papel) : "", adminDe, contaId: m && m.ativo ? m.conta_id as string : null };
}
function aalDe(token: string) {
  try { const b = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return String(JSON.parse(atob(b + "===".slice((b.length + 3) % 4))).aal || ""); } catch (_) { return ""; }
}
// Registro de tudo que a Auraxis faz (tabela auraxis_registro, só leitura pelo painel)
async function registrar(q: Quem, contaId: string | null, acao: string, alvo: string | null, detalhe: Record<string, unknown> = {}) {
  await db.from("auraxis_registro").insert({ quem: q.email, papel: q.auraxisPapel || null, conta_id: contaId, acao, alvo, detalhe });
}
const ehDono = (q: Quem) => q.auraxis && q.auraxisPapel === "dono";
type Quem = Awaited<ReturnType<typeof quem>>;
// Desde 14/12/2026 (pedido do dono) só o administrador Auraxis mexe em contas, pessoas, senhas e chave do robô
const podeConta = (q: Quem, _contaId: string) => q.auraxis;
function exigir(cond: boolean, msg = "Sem permissão para isso.") { if (!cond) throw new Erro(msg, 403); }
const SO_DONO = "Só o Dono da Auraxis faz isso.";

async function contaPorId(id: string) {
  if (!UUID.test(String(id || ""))) throw new Erro("Conta inválida.");
  const { data } = await db.from("contas").select("id,codigo,nome,ativa").eq("id", id).maybeSingle();
  if (!data) throw new Erro("Conta não encontrada.", 404);
  return data;
}

// O login é sempre achado pelo e-mail (nunca por um uid guardado), para a senha de uma pessoa não poder ser trocada por outra
async function uidDe(email: string) {
  const { data } = await db.rpc("uid_por_email", { p_email: email });
  if (!data) throw new Erro("Não achei o login dessa pessoa.");
  return data as string;
}

async function contas(q: Quem) {
  exigir(q.auraxis);
  const { data: cs } = await db.from("contas").select("id,codigo,nome,cidade,uf,logo,ativa,criado_em,robo_hash,modulos").order("nome");
  const { data: eq } = await db.from("equipe").select("conta_id,ativo");
  const n = new Map<string, number>();
  for (const e of eq || []) if (e.ativo) n.set(e.conta_id, (n.get(e.conta_id) || 0) + 1);
  return { contas: (cs || []).map((c: any) => ({ id: c.id, codigo: c.codigo, nome: c.nome, cidade: c.cidade, uf: c.uf, logo: c.logo, ativa: c.ativa, criado_em: c.criado_em, modulos: c.modulos, tem_robo: !!c.robo_hash, pessoas: n.get(c.id) || 0 })) };
}

async function contaCriar(q: Quem, b: any) {
  exigir(ehDono(q), SO_DONO);
  const nome = String(b.nome || "").trim();
  const codigo = codigoConta(b.codigo || nome);
  if (nome.length < 2) throw new Erro("Informe o nome do cliente.");
  if (codigo.length < 3 || codigo.length > 30) throw new Erro("O código precisa ter de 3 a 30 letras ou números.");
  const { data: ja } = await db.from("contas").select("id").eq("codigo", codigo).maybeSingle();
  if (ja) throw new Erro(`O código "${codigo}" já é usado por outra conta.`);
  const cnpj = String(b.cnpj || "").replace(/\D/g, "");
  if (cnpj && !cnpjValido(cnpj)) throw new Erro("CNPJ inválido. Confira os números.");
  const { data: c, error } = await db.from("contas").insert({ codigo, nome: nome.slice(0, 120), cidade: String(b.cidade || "").trim().slice(0, 80) || null, uf: String(b.uf || "").trim().toUpperCase().slice(0, 2) || null, criado_por: q.email }).select("id,codigo,nome").single();
  if (error) throw new Erro(`Não deu para criar a conta: ${error.message}`, 500);
  const { error: e2 } = await db.rpc("criar_conta_dados", { p_conta: c.id });
  if (e2) { await db.from("contas").delete().eq("id", c.id); throw new Erro(`Não deu para preparar a conta: ${e2.message}`, 500); }
  if (cnpj) {
    const { data: emp, error: e3 } = await db.from("empresas").insert({ conta_id: c.id, nome: String(b.empresa_nome || nome).trim().slice(0, 120), cnpj }).select("id").single();
    if (e3) { await registrar(q, c.id, "conta_criar", c.nome, { codigo }); return { conta: c, aviso: `Conta criada, mas a empresa não foi cadastrada: ${e3.message}` }; }
    // Dados da Receita (botão "Buscar na Receita" do painel) → dados da empresa na proposta, para o cliente conferir
    const de = b.dados_empresa && typeof b.dados_empresa === "object" ? b.dados_empresa : null;
    if (de && emp) {
      const CAMPOS = ["razao", "razao_assinatura", "cnpj", "endereco", "cidade", "email", "representante", "cargo"];
      const dados = Object.fromEntries(CAMPOS.map((k) => [k, String(de[k] ?? "").trim().slice(0, 300)]).filter(([, v]) => v));
      if (Object.keys(dados).length) await db.from("empresa_proposta").upsert({ empresa_id: emp.id, conta_id: c.id, dados, atualizado_por: q.email });
    }
  }
  await registrar(q, c.id, "conta_criar", c.nome, { codigo, cnpj: cnpj || null });
  return { conta: c };
}

async function contaAlterar(q: Quem, b: any) {
  const c = await contaPorId(b.conta_id);
  exigir(podeConta(q, c.id));
  const patch: Record<string, unknown> = {};
  if (typeof b.nome === "string" && b.nome.trim().length >= 2) patch.nome = b.nome.trim().slice(0, 120);
  if (typeof b.cidade === "string") patch.cidade = b.cidade.trim().slice(0, 80) || null;
  if (typeof b.uf === "string") patch.uf = b.uf.trim().toUpperCase().slice(0, 2) || null;
  if (b.logo === null) patch.logo = null;
  else if (typeof b.logo === "string") {
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(b.logo) || b.logo.length > 300_000) throw new Erro("Logo inválido ou grande demais.");
    patch.logo = b.logo;
  }
  if (typeof b.ativa === "boolean") { exigir(ehDono(q), SO_DONO); patch.ativa = b.ativa; }
  if (Array.isArray(b.modulos)) {
    exigir(ehDono(q), SO_DONO);
    const m = MODULOS.filter((k) => b.modulos.includes(k));
    patch.modulos = m.filter((k) => !["prospeccao", "site"].includes(k) || m.includes("orcamentos"));
  }
  if (!Object.keys(patch).length) return { ok: true };
  const { error } = await db.from("contas").update(patch).eq("id", c.id);
  if (error) throw new Erro(error.message, 500);
  await registrar(q, c.id, "conta_alterar", c.nome, Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, k === "logo" ? (v ? "novo" : "removido") : v])));
  return { ok: true };
}

async function pessoas(q: Quem, b: any) {
  const c = await contaPorId(b.conta_id);
  exigir(podeConta(q, c.id));
  const { data } = await db.from("equipe").select("email,nome,papel,ativo,login,trocar_senha,permissoes,created_at").eq("conta_id", c.id).order("nome");
  return { pessoas: (data || []).map((p: any) => ({ ...p, interno: p.email.endsWith("@" + DOMINIO) })) };
}

async function pessoaCriar(q: Quem, b: any) {
  const c = await contaPorId(b.conta_id);
  exigir(podeConta(q, c.id));
  if (!c.ativa) throw new Erro("Essa conta está desligada.");
  const nome = String(b.nome || "").trim().replace(/\s+/g, " ").slice(0, 60);
  const login = slug(nome);
  if (!login) throw new Erro("Informe o nome.");
  // Só a Auraxis escolhe o perfil; quem o dono da conta cadastra começa como Usuário, só vendo Acompanhamento e Contratos
  const papel = q.auraxis && PAPEIS.includes(papelDe(b.papel)) ? papelDe(b.papel) : "equipe";
  const senha = String(b.senha || "");
  if (senha.length < 6) throw new Erro("A senha provisória precisa ter pelo menos 6 caracteres.");
  const { data: ja } = await db.from("equipe").select("email").eq("conta_id", c.id).eq("login", login).maybeSingle();
  if (ja) throw new Erro(`Já existe "${nome}" nesta conta. Use um nome diferente (ex.: "${nome} S").`);
  const email = emailInterno(c.codigo, nome);
  const { data: cri, error } = await db.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { name: nome, conta: c.codigo } });
  if (error || !cri?.user) {
    if (/already|registered|exists/i.test(error?.message || "")) throw new Erro(`Já existe um acesso igual a "${nome}". Use um nome diferente.`);
    throw new Erro(`Não deu para criar o acesso: ${error?.message || "erro"}`, 500);
  }
  const { error: e2 } = await db.from("equipe").insert({ email, nome, papel, ativo: true, conta_id: c.id, login, trocar_senha: true, uid: cri.user.id, permissoes: PERM[papel] });
  if (e2) {
    await db.auth.admin.deleteUser(cri.user.id).catch(() => {});
    throw new Erro(`Não deu para cadastrar: ${e2.message}`, 400);
  }
  // Primeiro administrador da conta vira o dono dela
  if (papel === "admin") await db.from("config").update({ dono: email }).eq("conta_id", c.id).is("dono", null);
  await registrar(q, c.id, "pessoa_criar", nome, { papel });
  return { ok: true, nome, login };
}

async function pessoaDe(q: Quem, email: string) {
  const em = String(email || "").toLowerCase();
  const { data: p } = await db.from("equipe").select("email,nome,papel,ativo,conta_id,uid").eq("email", em).maybeSingle();
  if (!p) throw new Erro("Pessoa não encontrada.", 404);
  exigir(podeConta(q, p.conta_id));
  return p;
}

async function pessoaSenha(q: Quem, b: any) {
  const p = await pessoaDe(q, b.email);
  const senha = String(b.senha || "");
  if (senha.length < 6) throw new Erro("A senha provisória precisa ter pelo menos 6 caracteres.");
  if (p.email === q.email) throw new Erro("Para trocar a sua própria senha use “Trocar minha senha”.");
  // Só logins internos (nome + código desta empresa); login da Auraxis ou de outra empresa nunca
  const c = await contaPorId(p.conta_id);
  const { data: ax } = await db.from("auraxis_admins").select("email").eq("email", p.email).maybeSingle();
  if (ax || !p.email.endsWith(`.${c.codigo}@${DOMINIO}`)) throw new Erro("A senha desse login não pode ser trocada por aqui.", 403);
  const uid = await uidDe(p.email);
  const { error } = await db.auth.admin.updateUserById(uid, { password: senha });
  if (error) throw new Erro(`Não deu para trocar a senha: ${error.message}`, 500);
  await db.from("equipe").update({ trocar_senha: true, uid }).eq("email", p.email);
  await registrar(q, p.conta_id, "pessoa_senha", p.nome || p.email);
  return { ok: true };
}

async function pessoaAlterar(q: Quem, b: any) {
  const p = await pessoaDe(q, b.email);
  const patch: Record<string, unknown> = {};
  if (typeof b.ativo === "boolean") patch.ativo = b.ativo;
  const novoPapel = papelDe(b.papel);
  if (typeof b.papel === "string" && PAPEIS.includes(novoPapel) && novoPapel !== p.papel) {
    exigir(q.auraxis, "Só o administrador Auraxis muda o perfil das pessoas.");
    patch.papel = novoPapel;
    if (novoPapel !== "admin") patch.permissoes = PERM[novoPapel];
  }
  if (typeof b.nome === "string" && b.nome.trim().length >= 2) patch.nome = b.nome.trim().slice(0, 60);
  if (p.email === q.email && (patch.ativo === false || (patch.papel && patch.papel !== p.papel))) throw new Erro("Você não pode desligar nem mudar o seu próprio acesso.");
  if (!Object.keys(patch).length) return { ok: true };
  const { error } = await db.from("equipe").update(patch).eq("email", p.email);
  if (error) throw new Erro(/dono do sistema/i.test(error.message) ? error.message : `Não deu para alterar: ${error.message}`, 400);
  // Desligado perde o acesso na hora: minha_conta() só vale para quem está ativo (o app mostra a entrada de novo)
  await registrar(q, p.conta_id, "pessoa_alterar", p.nome || p.email, patch);
  return { ok: true };
}

// Remover uma pessoa de uma empresa (só Auraxis, 18/12/2026): sai da equipe e o login interno é apagado.
// Processos no nome dela ficam sem responsável; se era o dono da conta, a conta fica sem dono até a Auraxis cadastrar outro administrador.
async function pessoaRemover(q: Quem, b: any) {
  exigir(q.auraxis, "Só o administrador Auraxis remove pessoas.");
  const p = await pessoaDe(q, b.email);
  if (p.email === q.email) throw new Erro("Você não pode remover o seu próprio acesso.");
  const c = await contaPorId(p.conta_id);
  const { data: ax } = await db.from("auraxis_admins").select("email").eq("email", p.email).maybeSingle();
  const uid = await db.rpc("uid_por_email", { p_email: p.email }).then((r) => r.data as string | null);
  await db.from("config").update({ dono: null }).eq("conta_id", c.id).eq("dono", p.email);
  const { error } = await db.from("equipe").delete().eq("email", p.email);
  if (error) throw new Erro(`Não deu para remover: ${error.message}`, 400);
  if (uid) {
    // Só apaga o login interno desta empresa; login da Auraxis ou e-mail de fora fica (sem acesso a nada)
    if (!ax && p.email.endsWith(`.${c.codigo}@${DOMINIO}`)) await db.auth.admin.deleteUser(uid).catch(() => {});
  }
  await registrar(q, c.id, "pessoa_remover", p.nome || p.email, { papel: p.papel });
  return { ok: true };
}

// Permissões de uma pessoa (só o administrador Auraxis): ver e alterar por área. Alterar só vale com o ver.
async function pessoaPermissoes(q: Quem, b: any) {
  exigir(q.auraxis, "Só o administrador Auraxis muda permissões.");
  const p = await pessoaDe(q, b.email);
  if (p.papel === "admin") throw new Erro("O administrador da empresa vê tudo; não tem permissões para marcar.");
  const ent = b.permissoes && typeof b.permissoes === "object" ? b.permissoes : {};
  const permissoes = Object.fromEntries(PERM_IDS.map((k) => [k, ent[k] === true]));
  AREAS.forEach((a) => { if (!permissoes[a] && `${a}_alterar` in permissoes) permissoes[`${a}_alterar`] = false; });
  const { error } = await db.from("equipe").update({ permissoes, papel: "equipe" }).eq("email", p.email);
  if (error) throw new Erro(`Não deu para salvar: ${error.message}`, 400);
  await registrar(q, p.conta_id, "pessoa_permissoes", p.nome || p.email, { liberadas: Object.keys(permissoes).filter((k) => permissoes[k]) });
  return { ok: true };
}

// Chave nova do robô de lances desta conta (aparece uma vez; no banco fica só o hash)
async function roboChave(q: Quem, b: any) {
  const c = await contaPorId(b.conta_id);
  exigir(ehDono(q), SO_DONO);
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const chave = [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("");
  const { error } = await db.from("contas").update({ robo_hash: await sha256(chave) }).eq("id", c.id);
  if (error) throw new Erro(error.message, 500);
  await registrar(q, c.id, "robo_chave", c.nome);
  return { chave };
}

// ---- Administradores da Auraxis (Dono e Suporte). Só o Dono cadastra, muda e remove; ninguém mexe no próprio acesso.
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
async function admins(q: Quem) {
  exigir(q.auraxis);
  const { data } = await db.from("auraxis_admins").select("email,nome,papel,ativo,trocar_senha,criado_em,criado_por").order("criado_em");
  const lista = await Promise.all((data || []).map(async (a: any) => {
    const uid = await db.rpc("uid_por_email", { p_email: a.email }).then((r) => r.data as string | null);
    let duasEtapas = false;
    if (uid) { const { data: f } = await db.auth.admin.mfa.listFactors({ userId: uid }); duasEtapas = !!(f?.factors || []).some((x: any) => x.status === "verified"); }
    return { ...a, duas_etapas: duasEtapas };
  }));
  return { admins: lista, eu: q.email, papel: q.auraxisPapel };
}
async function adminDe(email: string) {
  const em = String(email || "").trim().toLowerCase();
  const { data } = await db.from("auraxis_admins").select("email,nome,papel,ativo").eq("email", em).maybeSingle();
  if (!data) throw new Erro("Administrador não encontrado.", 404);
  return data;
}
async function donosAtivos() {
  const { count } = await db.from("auraxis_admins").select("email", { count: "exact", head: true }).eq("papel", "dono").eq("ativo", true);
  return count || 0;
}
async function adminCriar(q: Quem, b: any) {
  exigir(ehDono(q), SO_DONO);
  const email = String(b.email || "").trim().toLowerCase();
  const nome = String(b.nome || "").trim().slice(0, 60);
  const papel = b.papel === "dono" ? "dono" : "suporte";
  const senha = String(b.senha || "");
  if (!EMAIL_OK.test(email) || email.endsWith("@" + DOMINIO)) throw new Erro("Digite um e-mail válido.");
  if (nome.length < 2) throw new Erro("Digite o nome.");
  if (senha.length < 10) throw new Erro("A senha provisória precisa ter pelo menos 10 caracteres.");
  const { data: eq } = await db.from("equipe").select("email").eq("email", email).maybeSingle();
  if (eq) throw new Erro("Esse e-mail já é login de uma empresa cliente. Use outro e-mail para a Auraxis.");
  const { data: ja } = await db.from("auraxis_admins").select("email").eq("email", email).maybeSingle();
  if (ja) throw new Erro("Esse e-mail já é administrador.");
  let uid = await db.rpc("uid_por_email", { p_email: email }).then((r) => r.data as string | null);
  if (uid) {
    const { error } = await db.auth.admin.updateUserById(uid, { password: senha });
    if (error) throw new Erro(`Não deu para preparar o login: ${error.message}`, 500);
  } else {
    const { data: cri, error } = await db.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { name: nome, auraxis: true } });
    if (error || !cri?.user) throw new Erro(`Não deu para criar o login: ${error?.message || "erro"}`, 500);
    uid = cri.user.id;
  }
  const { error: e2 } = await db.from("auraxis_admins").insert({ email, nome, papel, ativo: true, trocar_senha: true, criado_por: q.email });
  if (e2) throw new Erro(`Não deu para cadastrar: ${e2.message}`, 500);
  await registrar(q, null, "admin_criar", email, { nome, papel });
  return { ok: true };
}
async function adminAlterar(q: Quem, b: any) {
  exigir(ehDono(q), SO_DONO);
  const a = await adminDe(b.email);
  if (a.email === q.email) throw new Erro("Você não pode mudar o seu próprio acesso. Peça a outro Dono.");
  const patch: Record<string, unknown> = {};
  if (b.papel === "dono" || b.papel === "suporte") patch.papel = b.papel;
  if (typeof b.ativo === "boolean") patch.ativo = b.ativo;
  if (typeof b.nome === "string" && b.nome.trim().length >= 2) patch.nome = b.nome.trim().slice(0, 60);
  if (a.papel === "dono" && a.ativo && (patch.papel === "suporte" || patch.ativo === false) && (await donosAtivos()) <= 1) throw new Erro("Precisa ficar pelo menos um Dono ativo.");
  if (!Object.keys(patch).length) return { ok: true };
  const { error } = await db.from("auraxis_admins").update(patch).eq("email", a.email);
  if (error) throw new Erro(error.message, 500);
  await registrar(q, null, "admin_alterar", a.email, patch);
  return { ok: true };
}
async function adminSenha(q: Quem, b: any) {
  exigir(ehDono(q), SO_DONO);
  const a = await adminDe(b.email);
  if (a.email === q.email) throw new Erro("Para trocar a sua própria senha use “Trocar minha senha”.");
  const senha = String(b.senha || "");
  if (senha.length < 10) throw new Erro("A senha provisória precisa ter pelo menos 10 caracteres.");
  const uid = await uidDe(a.email);
  const { error } = await db.auth.admin.updateUserById(uid, { password: senha });
  if (error) throw new Erro(`Não deu para trocar a senha: ${error.message}`, 500);
  await db.from("auraxis_admins").update({ trocar_senha: true }).eq("email", a.email);
  await registrar(q, null, "admin_senha", a.email);
  return { ok: true };
}
// Celular perdido: apaga a verificação em duas etapas; no próximo acesso a pessoa cadastra o celular de novo
async function adminZerarDuasEtapas(q: Quem, b: any) {
  exigir(ehDono(q), SO_DONO);
  const a = await adminDe(b.email);
  if (a.email === q.email) throw new Erro("Peça a outro Dono para zerar a sua verificação.");
  const uid = await uidDe(a.email);
  const { data } = await db.auth.admin.mfa.listFactors({ userId: uid });
  for (const f of data?.factors || []) await db.auth.admin.mfa.deleteFactor({ userId: uid, id: f.id });
  await db.auth.admin.signOut(uid, "global").catch(() => {});
  await registrar(q, null, "admin_zerar_duas_etapas", a.email);
  return { ok: true };
}
async function adminRemover(q: Quem, b: any) {
  exigir(ehDono(q), SO_DONO);
  const a = await adminDe(b.email);
  if (a.email === q.email) throw new Erro("Você não pode remover a si mesmo. Peça a outro Dono.");
  if (a.papel === "dono" && a.ativo && (await donosAtivos()) <= 1) throw new Erro("Precisa ficar pelo menos um Dono ativo.");
  const { error } = await db.from("auraxis_admins").delete().eq("email", a.email);
  if (error) throw new Erro(error.message, 500);
  // O login some do painel; a pessoa é desconectada (o login em si fica, sem acesso a nada)
  const uid = await db.rpc("uid_por_email", { p_email: a.email }).then((r) => r.data as string | null);
  if (uid) await db.auth.admin.signOut(uid, "global").catch(() => {});
  await registrar(q, null, "admin_remover", a.email, { papel: a.papel });
  return { ok: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Use POST." }, 405);
  try {
    const q = await quem(req);
    const b = await req.json().catch(() => ({}));
    switch (b.acao) {
      case "eu": return json({ auraxis: q.auraxis, auraxis_papel: q.auraxisPapel, conta_id: q.contaId, admin_de: q.adminDe });
      case "contas": return json(await contas(q));
      case "conta_criar": return json(await contaCriar(q, b));
      case "conta_alterar": return json(await contaAlterar(q, b));
      case "pessoas": return json(await pessoas(q, b));
      case "pessoa_criar": return json(await pessoaCriar(q, b));
      case "pessoa_senha": return json(await pessoaSenha(q, b));
      case "pessoa_alterar": return json(await pessoaAlterar(q, b));
      case "pessoa_remover": return json(await pessoaRemover(q, b));
      case "pessoa_permissoes": return json(await pessoaPermissoes(q, b));
      case "robo_chave": return json(await roboChave(q, b));
      case "admins": return json(await admins(q));
      case "admin_criar": return json(await adminCriar(q, b));
      case "admin_alterar": return json(await adminAlterar(q, b));
      case "admin_senha": return json(await adminSenha(q, b));
      case "admin_zerar_duas_etapas": return json(await adminZerarDuasEtapas(q, b));
      case "admin_remover": return json(await adminRemover(q, b));
      default: return json({ erro: "Ação desconhecida." }, 400);
    }
  } catch (e) {
    const st = e instanceof Erro ? e.status : 500;
    return json({ erro: String((e as Error).message || e) }, st);
  }
});
