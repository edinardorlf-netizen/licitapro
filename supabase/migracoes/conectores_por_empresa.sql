-- 23/12/2026 (decisão do dono): o que foi feito para a Mirafarma sai do padrão geral.
-- "Conectores": funções ligadas a um sistema ou órgão específico, que a Auraxis liga por empresa
-- (ouroweb = importador do ERP Ouro Web; tce = pagamentos dos órgãos pelo TCE-MG; anual = análise Por ano).
alter table public.contas add column if not exists conectores text[] not null default '{}';
update public.contas set conectores = array['ouroweb','tce','anual'] where codigo = 'mirafarma';

create or replace function public.meu_acesso()
 returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  select jsonb_build_object(
    'papel', public.meu_papel(),
    'auraxis', public.auraxis_listado(),
    'auraxis_ok', public.is_auraxis(),
    'auraxis_papel', public.auraxis_papel(),
    'trocar_senha', coalesce((select e.trocar_senha from equipe e where e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo), false)
       or coalesce((select a.trocar_senha from auraxis_admins a where a.email = lower(coalesce(auth.jwt()->>'email', '')) and a.ativo), false),
    'nome', coalesce((select e.nome from equipe e where e.email = lower(coalesce(auth.jwt()->>'email', ''))), (select a.nome from auraxis_admins a where a.email = lower(coalesce(auth.jwt()->>'email', '')))),
    'conta', (select jsonb_build_object('id', c.id, 'codigo', c.codigo, 'nome', c.nome, 'logo', c.logo, 'modulos', c.modulos, 'celular', c.celular_abas, 'conectores', c.conectores,
                'convite', case when public.meu_papel() = 'admin' then c.convite end) from contas c where c.id = public.minha_conta())
  );
$function$;

create or replace function public.ax_conectores(p_conta uuid)
 returns text[] language plpgsql stable security definer set search_path to 'public'
as $function$
begin perform public.ax_exigir(); return (select conectores from contas where id = p_conta); end $function$;

create or replace function public.ax_conectores_salvar(p_conta uuid, p_lista text[])
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare v text[] := coalesce((select array_agg(x) from unnest(coalesce(p_lista, '{}')) x where x in ('ouroweb', 'tce', 'anual')), '{}');
begin
  perform public.ax_exigir();
  update contas set conectores = v where id = p_conta;
  perform public.ax_registrar(p_conta, 'conectores', (select nome from contas where id = p_conta), jsonb_build_object('conectores', v));
end $function$;

revoke all on function public.ax_conectores(uuid) from public, anon;
revoke all on function public.ax_conectores_salvar(uuid, text[]) from public, anon;
grant execute on function public.ax_conectores(uuid) to authenticated, service_role;
grant execute on function public.ax_conectores_salvar(uuid, text[]) to authenticated, service_role;

-- Plano de contas modelo: sem o nome da Mirafarma (na conta dela continua como está).
update public.fin_plano_modelo set nome = 'DESPESAS DA PRÓPRIA EMPRESA' where codigo = '4642' and nome = 'MIRAFARMA';
update public.fin_categorias set nome = 'DESPESAS DA PRÓPRIA EMPRESA'
 where codigo = '4642' and nome = 'MIRAFARMA' and conta_id <> (select id from public.contas where codigo = 'mirafarma');

-- Contas que já existem: tira o padrão da Mirafarma (cidades do Norte de MG e segmentos da saúde na conta de teste
-- da Auraxis, sem nenhum prospect) e o estado "MG" que ficou de padrão antigo na configuração.
delete from public.prospeccao_cidades where conta_id = (select id from public.contas where codigo = 'auraxis');
delete from public.prospeccao_segmentos where conta_id = (select id from public.contas where codigo = 'auraxis');
update public.config g set uf = c.uf from public.contas c
 where c.id = g.conta_id and c.codigo <> 'mirafarma' and nullif(trim(c.uf), '') is not null and g.uf is distinct from c.uf;
