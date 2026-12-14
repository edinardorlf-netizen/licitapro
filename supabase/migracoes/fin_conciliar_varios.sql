-- fin_conciliar_varios (14/12/2026): uma linha do extrato paga vários títulos (órgão deposita várias notas juntas).
-- fin_extrato_linhas.extras = [{id, baixou}] (o 1º título continua em vinculo_id). fin_desconciliar reabre também os extras
-- que a conciliação baixou. fin_titulo_ja_ligado(id) olha vinculo_id e extras; fin_conciliar passa a usá-la
-- (migração fin_conciliar_checa_extras). Texto completo das funções: ver o banco (pg_get_functiondef).
alter table public.fin_extrato_linhas add column if not exists extras jsonb not null default '[]'::jsonb;
-- fin_conciliar_varios(p_linha uuid, p_tipo text, p_titulos uuid[], p_por text): soma dos títulos tem de bater com o extrato (até 1 centavo);
-- cada título vira pago na data do extrato pelo próprio valor (o "a confirmar" do Ouro Web também).
