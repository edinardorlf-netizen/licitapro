-- Arremate (03/12/2026, pedido do dono): sem "preferido". A pessoa participa do processo de qualquer computador:
-- "Participar deste computador" põe o processo no nome dela e faz desse computador o que entra no portal (titular).
-- O robô só entra no portal (login) nos processos com alguém participando e na hora da sessão; os outros ficam só
-- acompanhados pelos dados públicos. robo_estacoes.no_portal/acesso_id: o robô avisa quando está logado e com qual
-- login, para a leitura automática (licita-sinc) não entrar com o mesmo login e derrubar a sessão.
alter table public.robo_estacoes drop column if exists preferido;
alter table public.robo_estacoes add column if not exists no_portal boolean not null default false;
alter table public.robo_estacoes add column if not exists acesso_id uuid references public.acessos(id) on delete set null;
grant select (no_portal) on public.robo_estacoes to authenticated;
drop function if exists public.robo_usar_computador(uuid);
-- robo_minha_chave: o 1º computador da pessoa já nasce titular (sem preferido)
-- robo_participar(p_processo, p_estacao): processo no nome de quem clicou + este computador vira o titular da pessoa
-- (o texto completo das funções está na migração aplicada no Supabase: arremate_participar_daqui)
