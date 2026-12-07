-- Migração site_preco_calculado (07/12/2026) · guarda o preço calculado pelo LicitaPro (custo × 1,55) de cada produto
-- do site, junto com o preço que o site tinha, para o estudo de preços com outros sites (pedido do dono).
alter table public.site_produtos
  add column if not exists preco_calculado numeric(12,2),   -- custo × (1 + markup) no momento do cálculo
  add column if not exists custo_calculo numeric(12,4),     -- custo do PDV usado
  add column if not exists markup_calculo numeric(8,4),
  add column if not exists preco_site_calculo numeric(12,2),-- preço que o site tinha no momento
  add column if not exists calculado_em timestamptz;
