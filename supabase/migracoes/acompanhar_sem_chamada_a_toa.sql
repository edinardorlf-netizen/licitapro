-- 23/12/2026 (Etapa 0 do plano 2027): menos chamadas à função principal.
--  • fontes_pausa: quando uma fonte (PNCP) responde 429, a função `licita` grava até quando esperar.
--  • o agendador (a cada 2 min) só chama a função se há processo na hora de conferir e a fonte não está em pausa.
--    Antes eram 720 chamadas por dia mesmo sem nada para fazer.
create table if not exists public.fontes_pausa (
  fonte text primary key,
  ate timestamptz not null,
  motivo text,
  atualizado_em timestamptz not null default now()
);
alter table public.fontes_pausa enable row level security;  -- sem regra: só a função (service role) lê e grava
revoke all on public.fontes_pausa from public, anon, authenticated;

select cron.alter_job(
  (select jobid from cron.job where jobname = 'licita-acompanhar'),
  command := $cmd$
  select net.http_post(
    url := 'https://ginvqrnyvtpmorgvtcun.supabase.co/functions/v1/licita?tarefa=acompanhar',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select valor from public.segredos where chave='cron')),
    body := '{}'::jsonb, timeout_milliseconds := 150000)
  where exists (select 1 from public.processos where ativo and proxima_verificacao <= now())
    and not exists (select 1 from public.fontes_pausa where fonte = 'pncp' and ate > now())
$cmd$);
