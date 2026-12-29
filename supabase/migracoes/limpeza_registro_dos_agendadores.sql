-- 29/12/2026 (aprovada pelo dono): a limpeza diária (limpar_antigos, 04:30) também apaga o registro de
-- rodadas dos agendadores (cron.job_run_details) com mais de 7 dias. Ele tinha 26 MB e nunca era limpo.
create or replace function public.limpar_antigos()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare n_chat bigint; n_edit bigint; n_rod bigint;
begin
  delete from movimentacoes m using processos p
   where p.id = m.processo_id and m.tipo = 'chat' and m.fonte = 'portal' and not coalesce(m.importante, false)
     and p.etapa in ('homologacao', 'ata', 'concluido') and p.data_sessao < now() - interval '90 days';
  get diagnostics n_chat = row_count;
  delete from editais e
   where e.status = 'novo'
     and coalesce(e.encerramento_propostas, e.abertura_propostas) < now() - (case when e.relevante then interval '30 days' else interval '7 days' end)
     and not exists (select 1 from processos p where p.edital_id = e.id);
  get diagnostics n_edit = row_count;
  delete from cron.job_run_details where start_time < now() - interval '7 days';
  get diagnostics n_rod = row_count;
  return jsonb_build_object('chat', n_chat, 'editais', n_edit, 'rodadas', n_rod);
end $function$;
