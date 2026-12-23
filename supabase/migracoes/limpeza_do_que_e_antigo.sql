-- 23/12/2026 (aprovado pelo dono): limpeza diária do que é antigo e não aparece mais nas telas.
-- O banco estava com 285 MB de 500 MB; 128 MB eram o chat público das salas (229 mil mensagens).
--  1) Chat: mensagens comuns (não importantes) de processos encerrados (homologação, ata ou concluído) com sessão
--     há mais de 90 dias. Ficam as importantes e tudo o que não é chat. O chat não volta: a função `licita` lê a
--     partir da última mensagem (pcp_chat_ult / licitar_chat_n).
--  2) Editais da busca que ninguém marcou (status 'novo', sem processo): fora das categorias da empresa e
--     encerrados há mais de 7 dias; dentro das categorias e encerrados há mais de 30 dias.
-- Roda todo dia às 04:30 (cron 'licita-limpar-antigos').
create or replace function public.limpar_antigos()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare n_chat bigint; n_edit bigint;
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
  return jsonb_build_object('chat', n_chat, 'editais', n_edit);
end $$;
revoke all on function public.limpar_antigos() from public, anon, authenticated;

select cron.schedule('licita-limpar-antigos', '30 7 * * *', 'select public.limpar_antigos()');
