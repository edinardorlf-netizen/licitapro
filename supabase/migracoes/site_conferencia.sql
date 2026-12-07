-- Migração site_conferencia (07/12/2026) · o dono quer conferir cada produto do site (ligação com o PDV) antes de publicar.
-- Só produto conferido pode ter preço/estoque publicado (o modo "tudo esgotado" continua valendo para todos).
alter table public.site_produtos
  add column if not exists conferido_por text,
  add column if not exists conferido_em timestamptz;
