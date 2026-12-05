-- Documentos do cadastro que o cliente não precisa entregar (isento / dispensado), com quem marcou e quando.
-- { "<nome do documento>": { "motivo": "Isento" | "Dispensado" | texto, "por": "edinardo", "em": "2026-12-05T..." } }
alter table clientes add column if not exists docs_dispensados jsonb not null default '{}'::jsonb;
