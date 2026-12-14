-- Migração fin_emissao_padrao (14/12/2026): título sem data de emissão (ex.: pagos importados do Ouro Web, que só trazem
-- a data do pagamento) ganha a data do pagamento, senão o vencimento — antes o insert explícito com null falhava (emissao not null).
create or replace function public.fin_emissao_padrao() returns trigger language plpgsql set search_path = public as $$
begin
  if new.emissao is null then new.emissao := coalesce(new.pago_em, new.vencimento, (now() at time zone 'America/Sao_Paulo')::date); end if;
  return new;
end $$;
drop trigger if exists fin_pagar_emissao on public.fin_pagar;
create trigger fin_pagar_emissao before insert or update of emissao on public.fin_pagar for each row execute function public.fin_emissao_padrao();
drop trigger if exists fin_receber_emissao on public.fin_receber;
create trigger fin_receber_emissao before insert or update of emissao on public.fin_receber for each row execute function public.fin_emissao_padrao();
