-- Arremate (03/12/2026, pedido do dono): "Meus processos" → janela da disputa → "▶ Iniciar a disputa".
-- O botão abre o link arremate:// (registrado pelo INSTALAR.bat), que liga o robô deste computador; ele avisa a nuvem
-- (ação iniciar da licita-robo): processo no nome da pessoa, este computador titular (ligado_em), sala aberta já (iniciada_em).
-- O robô só para no "⏹ Parar a disputa" (robo_escolher com pessoa vazia limpa iniciada_em): nada para por tempo.
alter table public.robo_disputas add column if not exists iniciada_em timestamptz;
comment on column public.robo_disputas.iniciada_em is 'Quando alguém clicou "Iniciar a disputa" (o robô abre a sala já); limpa ao parar';

create or replace function public.robo_escolher(p_processo uuid, p_pessoa text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_novo text := nullif(lower(trim(coalesce(p_pessoa, ''))), '');
  v_atual text; v_modo text;
begin
  if not (public.is_equipe() and public.pode_alterar('robo')) then raise exception 'Sem permissão para o robô'; end if;
  if not exists (select 1 from processos where id = p_processo and conta_id = public.minha_conta()) then raise exception 'Processo não encontrado'; end if;
  if v_novo is not null then
    if not exists (select 1 from equipe where email = v_novo and conta_id = public.minha_conta()) then raise exception 'Pessoa não encontrada na equipe'; end if;
    if v_novo is distinct from v_email and not public.is_admin() then raise exception 'Você só escolhe processos para você'; end if;
  end if;
  select pessoa, modo into v_atual, v_modo from robo_disputas where processo_id = p_processo;
  if v_modo = 'lance' and v_atual is distinct from v_novo then raise exception 'Lance real ligado neste processo: desligue antes de trocar de pessoa'; end if;
  if v_atual is not null and v_atual is distinct from v_novo and v_atual is distinct from v_email and not public.is_admin() then
    raise exception 'Este processo já está com outra pessoa';
  end if;
  insert into robo_disputas (processo_id, ligado, criado_por, pessoa, escolhido_por, escolhido_em)
  values (p_processo, true, v_email, v_novo, v_email, now())
  on conflict (processo_id) do update set ligado = true, pessoa = excluded.pessoa, escolhido_por = excluded.escolhido_por, escolhido_em = now(), atualizado_em = now(),
    iniciada_em = case when excluded.pessoa is null then null else robo_disputas.iniciada_em end;
end $$;
