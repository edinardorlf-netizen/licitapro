-- =====================================================================
-- Arremate Auraxis · robô de lances em vários computadores (03/12/2026, pedido do dono)
-- Cada pessoa da equipe tem o seu robô ("estação"): chave própria e o login do portal dessa pessoa.
-- Cada processo do dia é escolhido por uma estação (robo_disputas.estacao_id); nunca fica em duas.
-- Sem escolha, fica com a estação principal (a chave antiga da conta), como era antes.
-- =====================================================================

-- 1) Login do portal por pessoa (o mesmo login em dois computadores derruba a sessão do portal)
alter table public.acessos add column if not exists pessoa text;
comment on column public.acessos.pessoa is 'E-mail (equipe.email) da pessoa dona deste login; vazio = login da empresa';
alter table public.acessos drop constraint if exists acessos_empresa_id_portal_key;
drop index if exists public.acessos_empresa_id_portal_key;
create unique index if not exists acessos_emp_portal_pessoa on public.acessos (empresa_id, portal, (coalesce(pessoa, '')));

drop function if exists public.acessos_status();
create function public.acessos_status()
returns table(id uuid, empresa_id uuid, portal text, usuario text, observacao text, atualizado_em timestamptz, atualizado_por text, tem_senha boolean,
  sinc_em timestamptz, sinc_ok boolean, sinc_msg text, hist_em timestamptz, hist_msg text, pessoa text)
language sql stable security definer set search_path to 'public' as $$
  select a.id, a.empresa_id, a.portal, a.usuario, a.observacao, a.atualizado_em, a.atualizado_por, a.senha_id is not null, a.sinc_em, a.sinc_ok, a.sinc_msg, a.hist_em, a.hist_msg, a.pessoa
  from acessos a where public.pode_editar() and a.conta_id = public.minha_conta() order by a.portal, a.pessoa nulls first;
$$;
revoke execute on function public.acessos_status() from public, anon;
grant execute on function public.acessos_status() to authenticated;

create or replace function public.salvar_acesso(p_empresa uuid, p_portal text, p_usuario text, p_senha text, p_obs text, p_pessoa text)
returns uuid language plpgsql security definer set search_path to 'public', 'vault' as $$
declare
  v_id uuid; v_senha uuid; v_email text := lower(coalesce(auth.jwt()->>'email', ''));
  v_pessoa text := nullif(lower(trim(coalesce(p_pessoa, ''))), '');
begin
  if not public.is_admin() then raise exception 'Apenas o administrador pode cadastrar acessos'; end if;
  if not exists (select 1 from empresas where id = p_empresa and conta_id = public.minha_conta()) then raise exception 'Empresa não encontrada'; end if;
  if v_pessoa is not null and not exists (select 1 from equipe where email = v_pessoa and conta_id = public.minha_conta()) then raise exception 'Pessoa não encontrada na equipe'; end if;
  insert into acessos (empresa_id, portal, usuario, observacao, atualizado_em, atualizado_por, pessoa)
  values (p_empresa, p_portal, trim(p_usuario), nullif(trim(coalesce(p_obs, '')), ''), now(), v_email, v_pessoa)
  on conflict (empresa_id, portal, (coalesce(pessoa, ''))) do update
    set usuario = excluded.usuario, observacao = excluded.observacao, atualizado_em = now(), atualizado_por = v_email
  returning id, senha_id into v_id, v_senha;
  if p_senha is not null and length(p_senha) > 0 then
    if v_senha is null then
      v_senha := vault.create_secret(p_senha, 'licitapro-acesso-' || v_id::text, 'Senha de portal (LicitaPro)');
      update acessos set senha_id = v_senha where id = v_id;
    else
      perform vault.update_secret(v_senha, p_senha);
    end if;
  end if;
  return v_id;
end $$;
-- A versão antiga (sem pessoa) continua: grava o login da empresa
create or replace function public.salvar_acesso(p_empresa uuid, p_portal text, p_usuario text, p_senha text, p_obs text)
returns uuid language sql security definer set search_path to 'public' as $$
  select public.salvar_acesso(p_empresa, p_portal, p_usuario, p_senha, p_obs, null::text);
$$;
revoke execute on function public.salvar_acesso(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.salvar_acesso(uuid, text, text, text, text, text) to authenticated;

-- 2) Estações (computadores com o robô)
create table if not exists public.robo_estacoes (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  nome text not null,
  pessoa text,                 -- equipe.email do dono do computador (o login do portal vem de acessos.pessoa)
  chave_hash text unique,      -- SHA-256 da chave do robô (a chave só aparece uma vez, ao criar)
  principal boolean not null default false, -- a chave antiga da conta (contas.robo_hash); fica com os processos sem escolha
  versao int, sinal_em timestamptz, status text, mensagem text, maquina text,
  parado boolean not null default false,
  atualizado_por text,
  criado_em timestamptz not null default now(), criado_por text
);
create index if not exists robo_estacoes_conta on public.robo_estacoes (conta_id);
alter table public.robo_estacoes enable row level security;
drop policy if exists "so a minha conta" on public.robo_estacoes;
create policy "so a minha conta" on public.robo_estacoes as restrictive for all to authenticated
  using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "robo ver estacoes" on public.robo_estacoes;
create policy "robo ver estacoes" on public.robo_estacoes for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('robo')));
drop policy if exists "robo parar estacao" on public.robo_estacoes;
create policy "robo parar estacao" on public.robo_estacoes for update to authenticated using ((select public.is_equipe()) and (select public.tem_perm('robo')));
-- Pelo app só se lê o que aparece na tela e só se muda o botão Parar; chave, pessoa e nome só pelas funções do dono
revoke all on public.robo_estacoes from authenticated, anon;
grant select (id, conta_id, nome, pessoa, principal, versao, sinal_em, status, mensagem, maquina, parado, atualizado_por, criado_em, criado_por) on public.robo_estacoes to authenticated;
grant update (parado, atualizado_por) on public.robo_estacoes to authenticated;

-- A estação principal = a chave que a conta já tinha (o robô instalado continua igual)
insert into public.robo_estacoes (conta_id, nome, pessoa, chave_hash, principal, versao, sinal_em, status, mensagem, maquina)
select k.id, 'Computador principal', lower(c.dono), k.robo_hash, true, e.versao, e.sinal_em, e.status, e.mensagem, e.maquina
from public.contas k left join public.config c on c.conta_id = k.id left join public.robo_estado e on e.conta_id = k.id and e.id = 'pcp'
where k.robo_hash is not null and not exists (select 1 from public.robo_estacoes s where s.conta_id = k.id and s.principal);

-- 3) Quem participa de cada processo do dia
alter table public.robo_disputas add column if not exists estacao_id uuid references public.robo_estacoes(id) on delete set null;
alter table public.robo_disputas add column if not exists escolhido_por text;
alter table public.robo_disputas add column if not exists escolhido_em timestamptz;

-- 4) Funções do app
-- O robô é de cada PESSOA (login do LicitaPro), não do computador (pedido do dono, 03/12/2026):
-- quem baixa o robô no Arremate recebe uma chave só dele. Baixar de novo (outro computador) troca a chave:
-- o robô anterior para na hora (o mesmo login do portal em dois lugares derruba a sessão).
alter table public.robo_estacoes drop constraint if exists robo_estacoes_pessoa_unica;
create unique index if not exists robo_estacoes_pessoa_unica on public.robo_estacoes (conta_id, pessoa);

create or replace function public.robo_minha_chave(p_maquina text default null)
returns text language plpgsql security definer set search_path to 'public' as $$
declare v_chave text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_hash text := encode(sha256(convert_to(v_chave, 'UTF8')), 'hex');
  v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_nome text; v_id uuid; v_principal boolean;
begin
  if not (public.is_equipe() and public.pode_alterar('robo')) then raise exception 'Sem permissão para usar o robô (peça à Auraxis para liberar "Robô · Altera")'; end if;
  select nome into v_nome from equipe where email = v_email and conta_id = public.minha_conta();
  update robo_estacoes set chave_hash = v_hash, maquina = coalesce(nullif(trim(p_maquina), ''), maquina), parado = false, atualizado_por = v_email
    where conta_id = public.minha_conta() and pessoa = v_email returning id, principal into v_id, v_principal;
  if v_id is null then
    insert into robo_estacoes (nome, pessoa, chave_hash, maquina, criado_por) values (coalesce(v_nome, v_email), v_email, v_hash, nullif(trim(p_maquina), ''), v_email);
  elsif v_principal then
    update contas set robo_hash = v_hash where id = public.minha_conta(); -- a principal também é a chave antiga da conta
  end if;
  return v_chave;
end $$;

-- O dono desliga o robô de uma pessoa (a chave dela para de funcionar)
create or replace function public.robo_remover_estacao(p_estacao uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then raise exception 'Só o dono da conta desliga o robô de outra pessoa'; end if;
  if exists (select 1 from robo_estacoes where id = p_estacao and principal) then raise exception 'O robô principal não pode ser removido'; end if;
  update robo_disputas set estacao_id = null where estacao_id = p_estacao and coalesce(modo, 'observar') <> 'lance';
  delete from robo_estacoes where id = p_estacao and conta_id = public.minha_conta();
end $$;

-- Escolher (ou soltar) o processo. Livre: qualquer um da equipe com o robô pega para o seu robô.
-- Já escolhido por outra pessoa: só ela ou o dono troca. Com lance real ligado não troca.
create or replace function public.robo_escolher(p_processo uuid, p_estacao uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_atual uuid; v_modo text; v_dono_atual text; v_dono_novo text;
begin
  if not (public.is_equipe() and public.pode_alterar('robo')) then raise exception 'Sem permissão para o robô'; end if;
  if not exists (select 1 from processos where id = p_processo and conta_id = public.minha_conta()) then raise exception 'Processo não encontrado'; end if;
  if p_estacao is not null then
    select pessoa into v_dono_novo from robo_estacoes where id = p_estacao and conta_id = public.minha_conta();
    if not found then raise exception 'Robô não encontrado'; end if;
    if v_dono_novo is distinct from v_email and not public.is_admin() then raise exception 'Você só escolhe processos para o seu robô'; end if;
  end if;
  select estacao_id, modo into v_atual, v_modo from robo_disputas where processo_id = p_processo;
  if v_modo = 'lance' and v_atual is distinct from p_estacao then raise exception 'Lance real ligado neste processo: desligue antes de trocar de robô'; end if;
  if v_atual is not null and v_atual is distinct from p_estacao and not public.is_admin() then
    select pessoa into v_dono_atual from robo_estacoes where id = v_atual;
    if v_dono_atual is distinct from v_email then raise exception 'Este processo já foi escolhido por outra pessoa'; end if;
  end if;
  insert into robo_disputas (processo_id, ligado, criado_por, estacao_id, escolhido_por, escolhido_em)
  values (p_processo, true, v_email, p_estacao, v_email, now())
  on conflict (processo_id) do update set ligado = true, estacao_id = excluded.estacao_id, escolhido_por = excluded.escolhido_por, escolhido_em = now(), atualizado_em = now();
end $$;

revoke execute on function public.robo_minha_chave(text) from public, anon;
revoke execute on function public.robo_remover_estacao(uuid) from public, anon;
revoke execute on function public.robo_escolher(uuid, uuid) from public, anon;
grant execute on function public.robo_minha_chave(text) to authenticated;
grant execute on function public.robo_remover_estacao(uuid) to authenticated;
grant execute on function public.robo_escolher(uuid, uuid) to authenticated;
