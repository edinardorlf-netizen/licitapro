-- Arremate (03/12/2026, decisão do dono): o robô fica ligado no computador da empresa (liga com o Windows).
-- "▶ Iniciar a disputa" no app só avisa a nuvem: o processo fica no nome de quem clicou e com a disputa iniciada;
-- o robô dessa pessoa que já está ligado entra na sala no próximo sinal. Nada precisa ser instalado onde se clica.
create or replace function public.robo_iniciar_disputa(p_processo uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', ''));
begin
  perform public.robo_escolher(p_processo, v_email);
  update robo_disputas set iniciada_em = now(), parado = false, atualizado_em = now() where processo_id = p_processo;
end $$;
revoke execute on function public.robo_iniciar_disputa(uuid) from public, anon;
grant execute on function public.robo_iniciar_disputa(uuid) to authenticated;
