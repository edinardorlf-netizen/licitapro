-- =====================================================================
-- Migração ordens_notas_fiscais (29/12/2026, pedido do dono) · Contratos → "Ordens e notas"
-- A ordem baixa o saldo do contrato; a nota fiscal só confirma a entrega da ordem.
-- Nota sem ordem baixa o saldo direto. A nota pode gerar (ou ligar) a conta a receber no Financeiro.
-- Aplicar depois de ordens_lancar_pela_tela.
-- =====================================================================
create table if not exists public.ordem_notas (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  processo_id uuid not null references public.processos(id) on delete cascade,
  ordem_id uuid references public.ordens_fornecimento(id) on delete cascade,  -- nulo = nota sem ordem
  numero text not null check (char_length(trim(numero)) between 1 and 60),
  data date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  valor numeric not null default 0 check (valor >= 0),
  obs text,
  pdf_caminho text,   -- arquivo no Storage privado "contratos-docs"
  pdf_nome text,
  receber_id uuid references public.fin_receber(id) on delete set null,
  receber_criado boolean not null default false,  -- true = a conta a receber nasceu desta nota
  lancado_em timestamptz not null default now(),
  lancado_por text default lower(auth.jwt()->>'email')
);
create index if not exists ordem_notas_proc_idx on public.ordem_notas (processo_id);
create index if not exists ordem_notas_ordem_idx on public.ordem_notas (ordem_id);
create table if not exists public.ordem_nota_itens (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  nota_id uuid not null references public.ordem_notas(id) on delete cascade,
  ordem_item_id uuid references public.ordem_itens(id) on delete cascade,  -- nota de uma ordem
  ganho_id uuid references public.itens_ganhos(id) on delete cascade,      -- nota sem ordem (baixa o saldo)
  quantidade numeric(16,4) not null check (quantidade > 0),
  valor_unitario numeric,
  valor_total numeric,
  check ((ordem_item_id is null) <> (ganho_id is null))
);
create index if not exists ordem_nota_itens_nota_idx on public.ordem_nota_itens (nota_id);
create index if not exists ordem_nota_itens_item_idx on public.ordem_nota_itens (ordem_item_id);
create index if not exists ordem_nota_itens_ganho_idx on public.ordem_nota_itens (ganho_id);
drop trigger if exists a_conta on public.ordem_nota_itens;
create trigger a_conta before insert or update of nota_id on public.ordem_nota_itens
  for each row execute function public.conta_do_pai('ordem_notas', 'nota_id');

-- Situação da entrega de cada ordem: 'nao' (aguardando), 'parte', 'total' (pelas notas) ou 'dada' (marcada como
-- entregue sem nota, para as ordens antigas). Mantida pelos gatilhos; a tela só lê.
alter table public.ordens_fornecimento add column if not exists entrega text not null default 'nao';
alter table public.ordens_fornecimento drop constraint if exists ordens_fornecimento_entrega_check;
alter table public.ordens_fornecimento add constraint ordens_fornecimento_entrega_check check (entrega in ('nao', 'parte', 'total', 'dada'));

alter table public.ordem_notas enable row level security;
alter table public.ordem_nota_itens enable row level security;
grant select, insert, update, delete on public.ordem_notas, public.ordem_nota_itens to authenticated;
drop policy if exists "so a minha conta" on public.ordem_notas;
create policy "so a minha conta" on public.ordem_notas as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.ordem_notas;
create policy "ver" on public.ordem_notas for select to authenticated using ((select public.is_equipe()) and ((select public.tem_perm('contratos')) or (select public.tem_perm('demandas'))));
drop policy if exists "alterar" on public.ordem_notas;
create policy "alterar" on public.ordem_notas for all to authenticated
  using ((select public.pode_alterar('contratos')) or (select public.pode_alterar('demandas')))
  with check ((select public.pode_alterar('contratos')) or (select public.pode_alterar('demandas')));
drop policy if exists "so a minha conta" on public.ordem_nota_itens;
create policy "so a minha conta" on public.ordem_nota_itens as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.ordem_nota_itens;
create policy "ver" on public.ordem_nota_itens for select to authenticated using ((select public.is_equipe()) and ((select public.tem_perm('contratos')) or (select public.tem_perm('demandas'))));
drop policy if exists "alterar" on public.ordem_nota_itens;
create policy "alterar" on public.ordem_nota_itens for all to authenticated
  using ((select public.pode_alterar('contratos')) or (select public.pode_alterar('demandas')))
  with check ((select public.pode_alterar('contratos')) or (select public.pode_alterar('demandas')));

-- Saldo do item do contrato: o que as ordens que valem pediram (menos o cancelado em parte) + as notas sem ordem.
create or replace function public.recalcular_saldo_ganho(g uuid) returns void
language sql security definer set search_path to 'public' as $function$
  update itens_ganhos set quantidade_entregue =
      (select coalesce(sum(i.quantidade - i.quantidade_cancelada), 0) from ordem_itens i join ordens_fornecimento o on o.id = i.ordem_id where i.ganho_id = g and o.cancelada is null)
    + (select coalesce(sum(n.quantidade), 0) from ordem_nota_itens n where n.ganho_id = g)
  where id = g;
$function$;
create or replace function public.recalcular_entrega_ordem(o uuid) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare tem boolean; falta boolean; atual text;
begin
  if o is null then return; end if;
  select entrega into atual from ordens_fornecimento where id = o;
  if atual is null then return; end if;
  select exists (select 1 from ordem_nota_itens n join ordem_itens i on i.id = n.ordem_item_id where i.ordem_id = o) into tem;
  select exists (select 1 from ordem_itens i where i.ordem_id = o and (i.quantidade - i.quantidade_cancelada) > 0.00005
    and coalesce((select sum(n.quantidade) from ordem_nota_itens n where n.ordem_item_id = i.id), 0) < (i.quantidade - i.quantidade_cancelada) - 0.00005) into falta;
  update ordens_fornecimento set entrega = case when tem and not falta then 'total' when tem then 'parte' when atual = 'dada' then 'dada' else 'nao' end
    where id = o and entrega is distinct from (case when tem and not falta then 'total' when tem then 'parte' when atual = 'dada' then 'dada' else 'nao' end);
end $function$;
-- Um gatilho só para ordem_itens e ordem_nota_itens: refaz o saldo do item do contrato e a situação da ordem.
create or replace function public.ordem_itens_saldo() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare g uuid; o uuid; v jsonb; a jsonb;
begin
  v := case when tg_op <> 'INSERT' then to_jsonb(old) end; a := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  for g in select distinct x from unnest(array[(v->>'ganho_id')::uuid, (a->>'ganho_id')::uuid]) x where x is not null loop
    perform recalcular_saldo_ganho(g);
  end loop;
  if tg_table_name = 'ordem_itens' then
    for o in select distinct x from unnest(array[(v->>'ordem_id')::uuid, (a->>'ordem_id')::uuid]) x where x is not null loop
      perform recalcular_entrega_ordem(o);
    end loop;
  else
    for o in select distinct i.ordem_id from ordem_itens i where i.id in ((v->>'ordem_item_id')::uuid, (a->>'ordem_item_id')::uuid) loop
      perform recalcular_entrega_ordem(o);
    end loop;
  end if;
  return null;
end $function$;
create or replace function public.ordens_cancelada_saldo() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare g uuid;
begin
  for g in select distinct ganho_id from ordem_itens where ordem_id = new.id and ganho_id is not null loop
    perform recalcular_saldo_ganho(g);
  end loop;
  return null;
end $function$;
drop trigger if exists ordem_nota_itens_saldo on public.ordem_nota_itens;
create trigger ordem_nota_itens_saldo after insert or update or delete on public.ordem_nota_itens
  for each row execute function public.ordem_itens_saldo();
revoke execute on function public.recalcular_saldo_ganho(uuid) from public, anon, authenticated;
revoke execute on function public.recalcular_entrega_ordem(uuid) from public, anon, authenticated;
revoke execute on function public.ordem_itens_saldo() from public, anon, authenticated;
revoke execute on function public.ordens_cancelada_saldo() from public, anon, authenticated;

-- Ordem com nota lançada não pode ser alterada nem ter cancelado o que já foi entregue.
create or replace function public.ordem_com_nota_guarda() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare ent numeric;
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from ordem_nota_itens where ordem_item_id = old.id) and exists (select 1 from ordens_fornecimento where id = old.ordem_id) then
      raise exception 'Esta ordem tem nota fiscal lançada. Apague a nota antes de alterar os itens da ordem.';
    end if;
    return old;
  end if;
  if tg_table_name = 'ordens_fornecimento' then
    if new.cancelada is not null and old.cancelada is null and exists (select 1 from ordem_notas where ordem_id = new.id) then
      raise exception 'Esta ordem tem nota fiscal lançada. Apague a nota antes de cancelar a ordem toda, ou cancele só o que falta entregar.';
    end if;
    return new;
  end if;
  select coalesce(sum(quantidade), 0) into ent from ordem_nota_itens where ordem_item_id = new.id;
  if ent > 0 and (new.quantidade - new.quantidade_cancelada) < ent then
    raise exception 'Não dá para cancelar o que já foi entregue pela nota fiscal (entregue: %).', rtrim(to_char(ent, 'FM999999990D9999'), ',.');
  end if;
  return new;
end $function$;
revoke execute on function public.ordem_com_nota_guarda() from public, anon, authenticated;
drop trigger if exists ordem_com_nota_guarda on public.ordens_fornecimento;
create trigger ordem_com_nota_guarda before update of cancelada on public.ordens_fornecimento
  for each row execute function public.ordem_com_nota_guarda();
drop trigger if exists ordem_item_com_nota_guarda on public.ordem_itens;
create trigger ordem_item_com_nota_guarda before update of quantidade, quantidade_cancelada or delete on public.ordem_itens
  for each row execute function public.ordem_com_nota_guarda();

-- Lança a nota inteira de uma vez (para corrigir, apaga-se e lança-se de novo). p = { processo_id, ordem_id?, numero, data, valor?, obs,
-- itens: [{ ordem_item_id | ganho_id, quantidade, valor_unitario? }] }. Sem valor, fica a soma dos itens.
create or replace function public.salvar_nota(p jsonb) returns uuid
language plpgsql security invoker set search_path to 'public' as $function$
declare
  v_id uuid;
  v_proc uuid := nullif(p->>'processo_id', '')::uuid;
  v_ordem uuid := nullif(p->>'ordem_id', '')::uuid;
  v_num text := trim(coalesce(p->>'numero', ''));
  v_data date := coalesce(nullif(p->>'data', '')::date, (now() at time zone 'America/Sao_Paulo')::date);
  v_valor numeric := nullif(p->>'valor', '')::numeric;
  it jsonb; oi record; g record; q numeric; vu numeric; ja numeric; soma numeric;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para lançar notas fiscais.';
  end if;
  if v_num = '' then raise exception 'Informe o número da nota.'; end if;
  if char_length(v_num) > 60 then raise exception 'Número da nota com mais de 60 letras.'; end if;
  if v_valor is not null and v_valor < 0 then raise exception 'Valor da nota inválido.'; end if;

  if v_ordem is not null then
    select processo_id into v_proc from ordens_fornecimento where id = v_ordem and conta_id = public.minha_conta() and cancelada is null;
    if v_proc is null then raise exception 'Ordem não encontrada ou cancelada.'; end if;
  elsif v_proc is null or not exists (select 1 from processos where id = v_proc and conta_id = public.minha_conta()) then
    raise exception 'Contrato não encontrado.';
  end if;
  if exists (select 1 from ordem_notas where conta_id = public.minha_conta() and lower(trim(numero)) = lower(v_num)) then
    raise exception 'A nota nº % já foi lançada.', v_num;
  end if;

  insert into ordem_notas (processo_id, ordem_id, numero, data, valor, obs)
    values (v_proc, v_ordem, v_num, v_data, 0, nullif(trim(coalesce(p->>'obs', '')), '')) returning id into v_id;

  for it in select * from jsonb_array_elements(coalesce(p->'itens', '[]'::jsonb)) loop
    q := nullif(it->>'quantidade', '')::numeric;
    if q is null or q <= 0 then continue; end if;
    if v_ordem is not null then
      select i.id, i.quantidade - i.quantidade_cancelada as vale, i.valor_unitario, i.descricao into oi
        from ordem_itens i where i.id = (it->>'ordem_item_id')::uuid and i.ordem_id = v_ordem;
      if oi.id is null then raise exception 'Item que não é desta ordem.'; end if;
      select coalesce(sum(quantidade), 0) into ja from ordem_nota_itens where ordem_item_id = oi.id;
      if ja + q > oi.vale + 0.00005 then
        raise exception 'Quantidade acima do que falta entregar em "%": falta %.', left(coalesce(oi.descricao, 'item'), 40), rtrim(to_char(greatest(oi.vale - ja, 0), 'FM999999990D9999'), ',.');
      end if;
      vu := coalesce(nullif(it->>'valor_unitario', '')::numeric, oi.valor_unitario, 0);
      insert into ordem_nota_itens (nota_id, ordem_item_id, quantidade, valor_unitario, valor_total) values (v_id, oi.id, q, vu, round(q * vu, 2));
    else
      select id, valor_unitario into g from itens_ganhos where id = (it->>'ganho_id')::uuid and processo_id = v_proc;
      if g.id is null then raise exception 'Item que não é deste contrato.'; end if;
      vu := coalesce(nullif(it->>'valor_unitario', '')::numeric, g.valor_unitario, 0);
      insert into ordem_nota_itens (nota_id, ganho_id, quantidade, valor_unitario, valor_total) values (v_id, g.id, q, vu, round(q * vu, 2));
    end if;
  end loop;
  select coalesce(sum(valor_total), 0) into soma from ordem_nota_itens where nota_id = v_id;
  if not exists (select 1 from ordem_nota_itens where nota_id = v_id) then
    raise exception 'Informe a quantidade entregue de pelo menos um item.';
  end if;
  update ordem_notas set valor = coalesce(v_valor, soma) where id = v_id;
  return v_id;
end $function$;
revoke execute on function public.salvar_nota(jsonb) from public, anon;
grant execute on function public.salvar_nota(jsonb) to authenticated;

-- Conta a receber da nota (só para a empresa que tem o Financeiro). Se o Financeiro já tem título com o mesmo
-- número de nota (ex.: "123/1A" vindo de outro sistema), só liga; senão cria um título "a confirmar".
-- security definer: quem lança a nota em Contratos pode não alterar o Financeiro.
create or replace function public.nota_conta_a_receber(p_nota uuid, p_vencimento date) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare nt record; pr record; ofn text; rid uuid; achados int; num text;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para lançar notas fiscais.';
  end if;
  select * into nt from ordem_notas where id = p_nota and conta_id = public.minha_conta();
  if nt.id is null then raise exception 'Nota não encontrada.'; end if;
  if not public.conta_tem('financeiro') then return jsonb_build_object('acao', 'sem_financeiro'); end if;
  if nt.receber_id is not null then return jsonb_build_object('acao', 'ja_tinha', 'id', nt.receber_id); end if;
  num := ltrim(regexp_replace(nt.numero, '\D', '', 'g'), '0');
  if num <> '' then
    select count(*), (array_agg(id order by vencimento))[1] into achados, rid from fin_receber
      where conta_id = nt.conta_id and status <> 'cancelado' and nota_fiscal is not null
        and ltrim(regexp_replace(split_part(nota_fiscal, '/', 1), '\D', '', 'g'), '0') = num;
  end if;
  if coalesce(achados, 0) > 0 then
    update ordem_notas set receber_id = rid, receber_criado = false where id = nt.id;
    update fin_receber set processo_id = nt.processo_id where conta_id = nt.conta_id and processo_id is null and status <> 'cancelado'
      and nota_fiscal is not null and ltrim(regexp_replace(split_part(nota_fiscal, '/', 1), '\D', '', 'g'), '0') = num;
    return jsonb_build_object('acao', 'ligada', 'id', rid, 'titulos', achados);
  end if;
  if nt.valor <= 0 then return jsonb_build_object('acao', 'sem_valor'); end if;
  select orgao, numero, municipio into pr from processos where id = nt.processo_id;
  select numero into ofn from ordens_fornecimento where id = nt.ordem_id;
  insert into fin_receber (conta_id, criado_por, cliente_nome, descricao, valor, emissao, vencimento, forma, origem, processo_id, nota_fiscal, categoria_id, competencia, conferir)
    values (nt.conta_id, lower(auth.jwt()->>'email'), left(coalesce(nullif(trim(pr.orgao), ''), 'Órgão'), 200),
      concat_ws(' · ', 'NF ' || nt.numero, 'OF ' || ofn, 'Pregão ' || pr.numero), nt.valor, nt.data,
      coalesce(p_vencimento, nt.data + 30), 'Transferência', 'licitacao', nt.processo_id, nt.numero,
      (select id from fin_categorias where conta_id = nt.conta_id and ativo and tipo in ('receber', 'ambos') order by (codigo in ('101', '1.01')) desc, ordem limit 1),
      nt.data, true)
    returning id into rid;
  update ordem_notas set receber_id = rid, receber_criado = true where id = nt.id;
  return jsonb_build_object('acao', 'criada', 'id', rid);
end $function$;
revoke execute on function public.nota_conta_a_receber(uuid, date) from public, anon;
grant execute on function public.nota_conta_a_receber(uuid, date) to authenticated;

-- Apaga a nota. A conta a receber que nasceu dela e ainda está em aberto é cancelada; a que já existia fica.
create or replace function public.apagar_nota(p_nota uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare nt record; r text := 'nenhuma';
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para apagar notas fiscais.';
  end if;
  select * into nt from ordem_notas where id = p_nota and conta_id = public.minha_conta();
  if nt.id is null then raise exception 'Nota não encontrada.'; end if;
  if nt.receber_id is not null and nt.receber_criado then
    update fin_receber set status = 'cancelado', obs = concat_ws(' ', obs, 'Nota fiscal apagada em Contratos.'), alterado_em = now(), alterado_por = lower(auth.jwt()->>'email')
      where id = nt.receber_id and conta_id = nt.conta_id and status = 'aberto';
    r := case when found then 'cancelada' else 'mantida' end;
  elsif nt.receber_id is not null then r := 'mantida';
  end if;
  delete from ordem_notas where id = nt.id;
  return jsonb_build_object('receber', r, 'pdf', nt.pdf_caminho);
end $function$;
revoke execute on function public.apagar_nota(uuid) from public, anon;
grant execute on function public.apagar_nota(uuid) to authenticated;

-- Ordens antigas, entregues antes de as notas passarem a ser lançadas: marca como entregues sem nota.
-- p_ordem = uma ordem (p_sim false desfaz); sem ordem, todas as que estão aguardando com data até p_ate.
create or replace function public.marcar_ordens_entregues(p_ordem uuid, p_ate date, p_sim boolean default true) returns integer
language plpgsql security invoker set search_path to 'public' as $function$
declare k integer;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para alterar ordens.';
  end if;
  if p_ordem is not null then
    update ordens_fornecimento set entrega = case when p_sim then 'dada' else 'nao' end
      where id = p_ordem and conta_id = public.minha_conta() and entrega = case when p_sim then 'nao' else 'dada' end;
  elsif p_ate is not null then
    update ordens_fornecimento set entrega = 'dada'
      where conta_id = public.minha_conta() and entrega = 'nao' and cancelada is null and data <= p_ate;
  else
    raise exception 'Informe a ordem ou a data.';
  end if;
  get diagnostics k = row_count;
  return k;
end $function$;
revoke execute on function public.marcar_ordens_entregues(uuid, date, boolean) from public, anon;
grant execute on function public.marcar_ordens_entregues(uuid, date, boolean) to authenticated;
