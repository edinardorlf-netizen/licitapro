-- =====================================================================
-- Arremate Auraxis · vários computadores por pessoa (03/12/2026, pedido do dono)
-- "Quero poder deixar em mais de um computador, mas sem o outro parar" (casa e empresa).
-- Cada computador tem a sua chave (baixar em outro computador NÃO desliga o anterior).
-- O processo é da PESSOA (robo_disputas.pessoa). Dos computadores ligados dessa pessoa, só um
-- (o "titular") entra no portal: o mesmo login em dois lugares derruba a sessão do PCP.
-- O preferido manda quando está ligado; se ele cair ou for desligado, outro ligado assume sozinho.
-- Tudo fica na nuvem (banco); o computador só roda o programa e guarda a chave.
-- =====================================================================

alter table public.robo_estacoes drop constraint if exists robo_estacoes_pessoa_unica;
drop index if exists public.robo_estacoes_pessoa_unica;
create index if not exists robo_estacoes_pessoa on public.robo_estacoes (conta_id, pessoa);
alter table public.robo_estacoes add column if not exists titular boolean not null default false;
alter table public.robo_estacoes add column if not exists preferido boolean not null default false;
comment on column public.robo_estacoes.titular is 'Este computador é o que entra no portal pela pessoa agora (a função licita-robo decide)';
comment on column public.robo_estacoes.preferido is 'Computador escolhido pela pessoa: quando ligado, é ele que entra no portal';
update public.robo_estacoes set preferido = true, titular = true where principal;
grant select (titular, preferido) on public.robo_estacoes to authenticated;

-- O processo é de uma pessoa (vazio = do dono da conta, como antes)
alter table public.robo_disputas add column if not exists pessoa text;
comment on column public.robo_disputas.pessoa is 'equipe.email de quem participa deste processo no Arremate; vazio = dono da conta';
update public.robo_disputas d set pessoa = s.pessoa from public.robo_estacoes s where d.estacao_id = s.id and d.pessoa is null;

-- Baixar o robô num computador: cada download cria um computador novo da pessoa (os outros continuam).
drop function if exists public.robo_minha_chave(text);
create or replace function public.robo_minha_chave(p_nome text default null, p_maquina text default null)
returns text language plpgsql security definer set search_path to 'public' as $$
declare v_chave text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_hash text := encode(sha256(convert_to(v_chave, 'UTF8')), 'hex');
  v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_n int;
begin
  if not (public.is_equipe() and public.pode_alterar('robo')) then raise exception 'Sem permissão para usar o robô (peça à Auraxis para liberar "Robô · Altera")'; end if;
  select count(*) into v_n from robo_estacoes where conta_id = public.minha_conta() and pessoa = v_email;
  if v_n >= 5 then raise exception 'Você já tem 5 computadores com o robô. Remova um antes de baixar de novo.'; end if;
  insert into robo_estacoes (nome, pessoa, chave_hash, maquina, preferido, criado_por)
  values (coalesce(nullif(trim(p_nome), ''), 'Computador ' || (v_n + 1)), v_email, v_hash, nullif(trim(p_maquina), ''), v_n = 0, v_email);
  return v_chave;
end $$;

-- Escolher o computador preferido (ex.: hoje estou em casa)
create or replace function public.robo_usar_computador(p_estacao uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_pessoa text;
begin
  select pessoa into v_pessoa from robo_estacoes where id = p_estacao and conta_id = public.minha_conta();
  if not found then raise exception 'Computador não encontrado'; end if;
  if v_pessoa is distinct from v_email and not public.is_admin() then raise exception 'Você só escolhe os seus computadores'; end if;
  update robo_estacoes set preferido = (id = p_estacao), atualizado_por = v_email where conta_id = public.minha_conta() and pessoa is not distinct from v_pessoa;
end $$;

-- Renomear (ex.: "Casa", "Empresa")
create or replace function public.robo_renomear_computador(p_estacao uuid, p_nome text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_pessoa text;
begin
  select pessoa into v_pessoa from robo_estacoes where id = p_estacao and conta_id = public.minha_conta();
  if not found then raise exception 'Computador não encontrado'; end if;
  if v_pessoa is distinct from v_email and not public.is_admin() then raise exception 'Você só muda os seus computadores'; end if;
  if nullif(trim(p_nome), '') is null then raise exception 'Digite um nome'; end if;
  update robo_estacoes set nome = left(trim(p_nome), 40) where id = p_estacao;
end $$;

-- Remover um computador (a chave dele para de funcionar). A pessoa remove os seus; o dono, qualquer um.
create or replace function public.robo_remover_estacao(p_estacao uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_pessoa text; v_principal boolean;
begin
  select pessoa, principal into v_pessoa, v_principal from robo_estacoes where id = p_estacao and conta_id = public.minha_conta();
  if not found then raise exception 'Computador não encontrado'; end if;
  if v_principal then raise exception 'O computador principal não pode ser removido'; end if;
  if v_pessoa is distinct from v_email and not public.is_admin() then raise exception 'Você só remove os seus computadores'; end if;
  delete from robo_estacoes where id = p_estacao;
end $$;

-- Participar (ou soltar) um processo: o processo vai para os computadores da pessoa.
-- Livre: qualquer um com o robô pega para si. De outra pessoa: só ela ou o dono troca. Com lance real ligado não troca.
drop function if exists public.robo_escolher(uuid, uuid);
create or replace function public.robo_escolher(p_processo uuid, p_pessoa text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_novo text := nullif(lower(trim(coalesce(p_pessoa, ''))), '');
  v_atual text; v_modo text; v_tem boolean;
begin
  if not (public.is_equipe() and public.pode_alterar('robo')) then raise exception 'Sem permissão para o robô'; end if;
  if not exists (select 1 from processos where id = p_processo and conta_id = public.minha_conta()) then raise exception 'Processo não encontrado'; end if;
  if v_novo is not null then
    if not exists (select 1 from equipe where email = v_novo and conta_id = public.minha_conta()) then raise exception 'Pessoa não encontrada na equipe'; end if;
    if v_novo is distinct from v_email and not public.is_admin() then raise exception 'Você só escolhe processos para você'; end if;
  end if;
  select pessoa, modo, true into v_atual, v_modo, v_tem from robo_disputas where processo_id = p_processo;
  if v_modo = 'lance' and v_atual is distinct from v_novo then raise exception 'Lance real ligado neste processo: desligue antes de trocar de pessoa'; end if;
  if v_atual is not null and v_atual is distinct from v_novo and v_atual is distinct from v_email and not public.is_admin() then
    raise exception 'Este processo já foi escolhido por outra pessoa';
  end if;
  insert into robo_disputas (processo_id, ligado, criado_por, pessoa, escolhido_por, escolhido_em)
  values (p_processo, true, v_email, v_novo, v_email, now())
  on conflict (processo_id) do update set ligado = true, pessoa = excluded.pessoa, escolhido_por = excluded.escolhido_por, escolhido_em = now(), atualizado_em = now();
end $$;

revoke execute on function public.robo_minha_chave(text, text) from public, anon;
revoke execute on function public.robo_usar_computador(uuid) from public, anon;
revoke execute on function public.robo_renomear_computador(uuid, text) from public, anon;
revoke execute on function public.robo_remover_estacao(uuid) from public, anon;
revoke execute on function public.robo_escolher(uuid, text) from public, anon;
grant execute on function public.robo_minha_chave(text, text) to authenticated;
grant execute on function public.robo_usar_computador(uuid) to authenticated;
grant execute on function public.robo_renomear_computador(uuid, text) to authenticated;
grant execute on function public.robo_remover_estacao(uuid) to authenticated;
grant execute on function public.robo_escolher(uuid, text) to authenticated;
