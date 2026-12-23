-- 23/12/2026 (Etapa 0 do plano 2027): medidor de uso, para avisar a Auraxis aos 50% e 80% da cota do mês.
-- O sistema foi bloqueado em 21/12/2026 por duas cotas: chamadas às funções na nuvem e saída de dados.
--  • uso_mensal: o que cada app aberto mediu (chamadas a funções e bytes recebidos), somado por mês e empresa.
--  • ax_uso(): junta isso com as chamadas agendadas (cron), o tamanho do banco e o dos arquivos. Só Auraxis.
-- É estimativa (não conta chamadas de uma função a outra nem o que os robôs consomem): o número oficial é o do provedor.

create table if not exists public.uso_mensal (
  mes date not null,
  conta text not null,
  chamadas bigint not null default 0,
  bytes bigint not null default 0,
  atualizado_em timestamptz not null default now(),
  primary key (mes, conta)
);
alter table public.uso_mensal enable row level security;  -- sem regra: só as funções abaixo leem e gravam
revoke all on public.uso_mensal from public, anon, authenticated;

create or replace function public.uso_registrar(p_chamadas integer, p_bytes bigint)
returns void language plpgsql security definer set search_path to 'public' as $$
declare c text; ch integer := least(greatest(coalesce(p_chamadas, 0), 0), 5000); b bigint := least(greatest(coalesce(p_bytes, 0), 0), 2147483648);
begin
  if auth.uid() is null or (ch = 0 and b = 0) then return; end if;
  select coalesce((select codigo from contas where id = public.minha_conta()), 'auraxis') into c;
  insert into uso_mensal (mes, conta, chamadas, bytes) values (date_trunc('month', now())::date, c, ch, b)
  on conflict (mes, conta) do update set chamadas = uso_mensal.chamadas + excluded.chamadas, bytes = uso_mensal.bytes + excluded.bytes, atualizado_em = now();
end $$;
revoke all on function public.uso_registrar(integer, bigint) from public, anon;
grant execute on function public.uso_registrar(integer, bigint) to authenticated, service_role;

create or replace function public.ax_uso()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare ini timestamptz := date_trunc('month', now()); fim timestamptz := date_trunc('month', now()) + interval '1 month'; cron_n bigint := 0; arq bigint := 0;
begin
  perform public.ax_exigir();
  begin
    select count(*) into cron_n from cron.job_run_details d join cron.job j on j.jobid = d.jobid
     where d.start_time >= ini and j.command ilike '%/functions/v1/%';
  exception when others then cron_n := 0; end;
  begin
    select coalesce(sum((metadata->>'size')::bigint), 0) into arq from storage.objects;
  exception when others then arq := 0; end;
  return jsonb_build_object(
    'mes', ini::date,
    'fracao', extract(epoch from (now() - ini)) / extract(epoch from (fim - ini)),
    'banco', pg_database_size(current_database()),
    'arquivos', arq,
    'agendadas', cron_n,
    'app_chamadas', (select coalesce(sum(chamadas), 0) from uso_mensal where mes = ini::date),
    'app_bytes', (select coalesce(sum(bytes), 0) from uso_mensal where mes = ini::date),
    'medido_desde', (select min(atualizado_em) from uso_mensal),
    'por_conta', coalesce((select jsonb_agg(jsonb_build_object('conta', conta, 'chamadas', chamadas, 'bytes', bytes) order by bytes desc) from uso_mensal where mes = ini::date), '[]'::jsonb),
    'limites', jsonb_build_object('chamadas', 500000, 'saida', 5368709120, 'banco', 524288000, 'arquivos', 1073741824)
  );
end $$;
revoke all on function public.ax_uso() from public, anon;
grant execute on function public.ax_uso() to authenticated, service_role;
