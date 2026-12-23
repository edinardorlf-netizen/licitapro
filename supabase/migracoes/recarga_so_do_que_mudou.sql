-- 23/12/2026 (Etapa 0 do plano 2027): as telas pesadas passam a buscar só as linhas que mudaram.
-- Coluna mexido_em (posta pelo banco em toda inclusão/alteração) em fin_receber, fin_pagar, fin_extrato_linhas,
-- compras_linhas e produtos. O app (leitorIncremental em src/dados.js) lê tudo na 1ª vez e depois só mexido_em >= última leitura.
create or replace function public.marcar_mexido() returns trigger language plpgsql set search_path to 'public' as $$
begin new.mexido_em := now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['fin_receber', 'fin_pagar', 'fin_extrato_linhas', 'compras_linhas', 'produtos'] loop
    execute format('alter table public.%I add column if not exists mexido_em timestamptz not null default now()', t);
    execute format('drop trigger if exists %I on public.%I', t || '_mexido', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.marcar_mexido()', t || '_mexido', t);
    execute format('create index if not exists %I on public.%I (conta_id, mexido_em)', t || '_mexido_idx', t);
  end loop;
end $$;
notify pgrst, 'reload schema';
