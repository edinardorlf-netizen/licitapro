-- 27/12/2026 (aprovado pelo dono): Busca de Editais entregue em boletins.
-- Cada edital entra no boletim do dia em que chegou ao sistema (horário de Brasília).
-- Os que já existiam ficam sem dia (boletim "Anteriores").
-- "Lido" vale para a empresa toda: lido_em / lido_por. Edital lido continua em "Todos abertos".
alter table public.editais add column if not exists boletim date;
alter table public.editais alter column boletim set default ((now() at time zone 'America/Sao_Paulo')::date);
alter table public.editais add column if not exists lido_em timestamptz;
alter table public.editais add column if not exists lido_por text;
create index if not exists editais_boletim_idx on public.editais (conta_id, boletim) where relevante and status = 'novo';

-- Lista dos boletins da empresa: só o que ainda está aberto e sem decisão (status 'novo').
create or replace function public.boletins_resumo()
returns table (dia date, total int, por_ler int, urgentes int, lido_em timestamptz, lido_por text)
language sql stable security definer set search_path = public as $$
  select e.boletim,
         count(*)::int,
         count(*) filter (where e.lido_em is null)::int,
         count(*) filter (where e.lido_em is null and e.encerramento_propostas < now() + interval '2 days')::int,
         max(e.lido_em),
         (array_agg(e.lido_por order by e.lido_em desc nulls last))[1]
    from public.editais e
   where e.conta_id = public.minha_conta()
     and public.is_equipe() and public.tem_perm('radar')
     and e.relevante and e.status = 'novo' and e.encerramento_propostas >= now()
   group by e.boletim;
$$;

-- Concluir: marca como lidas as publicações do boletim que ainda estão sem decisão.
create or replace function public.boletim_concluir(p_dia date)
returns int language plpgsql security definer set search_path = public as $$
declare v_conta uuid := public.minha_conta(); v_n int;
begin
  if v_conta is null or not public.pode_alterar('radar') then raise exception 'Sem permissão para concluir boletins.'; end if;
  update public.editais e
     set lido_em = now(), lido_por = lower(coalesce(auth.jwt()->>'email', ''))
   where e.conta_id = v_conta and e.boletim is not distinct from p_dia
     and e.relevante and e.status = 'novo' and e.lido_em is null
     and e.encerramento_propostas >= now();
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Reabrir: o boletim volta para os pendentes.
create or replace function public.boletim_reabrir(p_dia date)
returns int language plpgsql security definer set search_path = public as $$
declare v_conta uuid := public.minha_conta(); v_n int;
begin
  if v_conta is null or not public.pode_alterar('radar') then raise exception 'Sem permissão para reabrir boletins.'; end if;
  update public.editais e
     set lido_em = null, lido_por = null
   where e.conta_id = v_conta and e.boletim is not distinct from p_dia
     and e.relevante and e.status = 'novo' and e.lido_em is not null
     and e.encerramento_propostas >= now();
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function public.boletins_resumo() from public, anon;
revoke all on function public.boletim_concluir(date) from public, anon;
revoke all on function public.boletim_reabrir(date) from public, anon;
grant execute on function public.boletins_resumo() to authenticated;
grant execute on function public.boletim_concluir(date) to authenticated;
grant execute on function public.boletim_reabrir(date) to authenticated;
