-- Migração criar_conta_prospeccao_padrao (09/12/2026): conta nova já recebe os segmentos e as cidades
-- padrão da Prospecção. Contas que já existem não são mexidas.
create or replace function public.criar_conta_dados(p_conta uuid)
returns void language plpgsql security definer set search_path = public as $$
declare modelo uuid := (select id from contas where id <> p_conta order by criado_em limit 1);
begin
  insert into config (conta_id, id) values (p_conta, 1) on conflict (conta_id) do nothing;
  insert into radar_categorias (conta_id, id, grupo, nome, ordem, termos, ativa)
  select p_conta, id, grupo, nome, ordem, termos, false from radar_categorias where conta_id = modelo
  on conflict do nothing;
  perform prospeccao_padrao(p_conta);
end $$;
