-- 23/12/2026 (decisão do dono): relatórios feitos para o sistema de um cliente ficam só na conta dele.
--  • conector 'pdv': PDFs do PDV em Orçamentos → Estoque e em Compras → Enviar relatório. Ligado só na Mirafarma.
--  • tudo o que entra por relatório também pode ser digitado: alterar_produto_venda (custo, saldo e dados do produto).

create or replace function public.ax_conectores_salvar(p_conta uuid, p_lista text[])
returns void language plpgsql security definer set search_path to 'public' as $$
declare v text[] := coalesce((select array_agg(x) from unnest(coalesce(p_lista, '{}')) x where x in ('ouroweb', 'tce', 'anual', 'pdv')), '{}');
begin
  perform public.ax_exigir();
  update contas set conectores = v where id = p_conta;
  perform public.ax_registrar(p_conta, 'conectores', (select nome from contas where id = p_conta), jsonb_build_object('conectores', v));
end $$;

update public.contas set conectores = array_append(conectores, 'pdv')
 where codigo = 'mirafarma' and not ('pdv' = any(conectores));

create or replace function public.alterar_produto_venda(p jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  c uuid := public.minha_conta();
  quem text := lower(coalesce(auth.jwt()->>'email', ''));
  pid uuid := nullif(p->>'id', '')::uuid;
  nm text := upper(left(trim(coalesce(p->>'nome', '')), 200));
  cus numeric := nullif(p->>'custo', '')::numeric;
  sal numeric := nullif(p->>'saldo', '')::numeric;
  mar text := nullif(upper(trim(coalesce(p->>'marca', ''))), '');
  r produtos%rowtype;
begin
  if c is null or not public.pode_alterar('orcamentos') then raise exception 'Seu perfil não pode alterar produtos.'; end if;
  select * into r from produtos where id = pid and conta_id = c and origem in ('planilha', 'pdv');
  if not found then raise exception 'Produto não encontrado.'; end if;
  if length(nm) < 3 then raise exception 'Informe a descrição do produto.'; end if;
  if cus is not null and cus < 0 then raise exception 'Custo inválido.'; end if;
  if sal is not null and sal < 0 then raise exception 'Saldo inválido.'; end if;
  update produtos set nome = nm,
         unidade = nullif(upper(trim(coalesce(p->>'unidade', ''))), ''),
         marca = mar,
         saldo = sal,
         saldo_em = case when sal is distinct from r.saldo then now() else saldo_em end
   where id = pid;
  if cus is not null and cus > 0 and cus is distinct from r.custo_atual then
    insert into produto_custos (conta_id, produto_id, valor, marca, fornecedor, anotado_por)
    values (c, pid, cus, mar, 'Manual', quem);
  end if;
  return jsonb_build_object('id', pid, 'nome', nm);
end $$;
revoke all on function public.alterar_produto_venda(jsonb) from public, anon;
grant execute on function public.alterar_produto_venda(jsonb) to authenticated, service_role;
