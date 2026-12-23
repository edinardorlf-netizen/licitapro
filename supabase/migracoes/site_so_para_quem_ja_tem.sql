-- 23/12/2026 (decisão do dono): a função Site (loja no Wix) não é oferecida às demais empresas.
-- O módulo 'site' só continua na conta que já o tem; nenhuma outra conta (nem conta nova) pode recebê-lo.
-- Atenção: se for tirado da conta que tem, só volta por SQL com o trigger desligado.
create or replace function public.contas_site_exclusivo() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if jsonb_typeof(new.modulos) = 'array' and new.modulos ? 'site'
     and (tg_op = 'INSERT' or not (jsonb_typeof(old.modulos) = 'array' and old.modulos ? 'site')) then
    new.modulos := new.modulos - 'site';
  end if;
  return new;
end $$;
drop trigger if exists contas_site_exclusivo on public.contas;
create trigger contas_site_exclusivo before insert or update of modulos on public.contas
  for each row execute function public.contas_site_exclusivo();
