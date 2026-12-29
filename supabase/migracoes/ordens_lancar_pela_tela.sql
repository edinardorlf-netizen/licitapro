-- =====================================================================
-- Migração ordens_lancar_pela_tela (29/12/2026, pedido do dono)
-- Contratos → "Ordens de fornecimento": lançar, alterar, cancelar e anexar o PDF pela tela.
-- A ordem baixa o saldo do contrato (itens_ganhos.quantidade_entregue, pelos gatilhos que já existem).
-- Quem altera Contratos passa a gravar ordens (antes só quem altera Compras).
-- =====================================================================
alter table public.ordens_fornecimento
  add column if not exists empenho text,
  add column if not exists pdf_caminho text,   -- arquivo no Storage privado "contratos-docs"
  add column if not exists pdf_nome text;

  -- cancel_parcial = motivo do cancelamento em parte (ordem entregue parcial)
alter table public.ordens_fornecimento add column if not exists cancel_parcial text;
alter table public.ordem_itens
  add column if not exists quantidade_cancelada numeric(16,4) not null default 0,
  add column if not exists valor_cancelado numeric not null default 0;
alter table public.ordem_itens drop constraint if exists ordem_itens_cancelada_check;
alter table public.ordem_itens add constraint ordem_itens_cancelada_check check (quantidade_cancelada >= 0 and quantidade_cancelada <= quantidade);

-- O saldo do contrato desconta só o que continua valendo: quantidade da ordem menos o que foi cancelado em parte.
create or replace function public.ordem_itens_saldo() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare g uuid;
begin
  for g in select distinct x from unnest(array[case when tg_op <> 'INSERT' then old.ganho_id end, case when tg_op <> 'DELETE' then new.ganho_id end]) x where x is not null loop
    update itens_ganhos set quantidade_entregue = (select coalesce(sum(i.quantidade - i.quantidade_cancelada), 0) from ordem_itens i join ordens_fornecimento o on o.id = i.ordem_id where i.ganho_id = g and o.cancelada is null) where id = g;
  end loop;
  return null;
end $function$;
create or replace function public.ordens_cancelada_saldo() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  update itens_ganhos ig set quantidade_entregue = (select coalesce(sum(i.quantidade - i.quantidade_cancelada), 0) from ordem_itens i join ordens_fornecimento o on o.id = i.ordem_id where i.ganho_id = ig.id and o.cancelada is null)
   where ig.id in (select ganho_id from ordem_itens where ordem_id = new.id and ganho_id is not null);
  return null;
end $function$;
revoke execute on function public.ordem_itens_saldo() from public, anon, authenticated;
revoke execute on function public.ordens_cancelada_saldo() from public, anon, authenticated;

-- Item repassado à empresa (desistência de outra), sem aditivo: entra nos itens do contrato com origem própria.
-- ('relatorio' já era gravado pela leitura do relatório Vencedores, mas faltava na regra.)
alter table public.itens_ganhos drop constraint if exists itens_ganhos_origem_check;
alter table public.itens_ganhos add constraint itens_ganhos_origem_check check (origem = any (array['portal','pncp','manual','relatorio','repassado']));

drop policy if exists "lancar ordens" on public.ordens_fornecimento;
create policy "lancar ordens" on public.ordens_fornecimento for all
  using ((select public.pode_alterar('demandas')) or (select public.pode_alterar('contratos')))
  with check ((select public.pode_alterar('demandas')) or (select public.pode_alterar('contratos')));
drop policy if exists "lancar itens da ordem" on public.ordem_itens;
create policy "lancar itens da ordem" on public.ordem_itens for all
  using ((select public.pode_alterar('demandas')) or (select public.pode_alterar('contratos')))
  with check ((select public.pode_alterar('demandas')) or (select public.pode_alterar('contratos')));

-- Grava a ordem inteira de uma vez (tudo ou nada). p = { id?, processo_id, numero, data, empenho, obs,
-- itens: [{ ganho_id, quantidade, valor_unitario }] }. Ao alterar, troca só os itens ligados ao contrato;
-- os itens "a conferir" (sem ligação) ficam como estão. Roda com as regras de quem chama (RLS).
create or replace function public.salvar_ordem(p jsonb) returns uuid
language plpgsql security invoker set search_path to 'public' as $function$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_proc uuid := nullif(p->>'processo_id', '')::uuid;
  v_num text := trim(coalesce(p->>'numero', ''));
  v_data date := coalesce(nullif(p->>'data', '')::date, (now() at time zone 'America/Sao_Paulo')::date);
  it jsonb; g record; q numeric; vu numeric; n int := 0;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para lançar ordens de fornecimento.';
  end if;
  if v_num = '' then raise exception 'Informe o número da ordem.'; end if;
  if char_length(v_num) > 60 then raise exception 'Número da ordem com mais de 60 letras.'; end if;

  if v_id is null then
    if v_proc is null or not exists (select 1 from processos where id = v_proc and conta_id = public.minha_conta()) then
      raise exception 'Contrato não encontrado.';
    end if;
    if exists (select 1 from ordens_fornecimento where processo_id = v_proc and cancelada is null and lower(trim(numero)) = lower(v_num)) then
      raise exception 'Este contrato já tem a ordem nº %.', v_num;
    end if;
    insert into ordens_fornecimento (processo_id, numero, data, empenho, obs, origem)
      values (v_proc, v_num, v_data, nullif(trim(coalesce(p->>'empenho', '')), ''), nullif(trim(coalesce(p->>'obs', '')), ''), 'manual')
      returning id into v_id;
  else
    select processo_id into v_proc from ordens_fornecimento where id = v_id and conta_id = public.minha_conta();
    if v_proc is null then raise exception 'Ordem não encontrada.'; end if;
    if exists (select 1 from ordens_fornecimento where processo_id = v_proc and id <> v_id and cancelada is null and lower(trim(numero)) = lower(v_num)) then
      raise exception 'Este contrato já tem outra ordem nº %.', v_num;
    end if;
    update ordens_fornecimento set numero = v_num, data = v_data,
      empenho = nullif(trim(coalesce(p->>'empenho', '')), ''), obs = nullif(trim(coalesce(p->>'obs', '')), '')
      where id = v_id;
    if exists (select 1 from ordem_itens where ordem_id = v_id and quantidade_cancelada > 0) then
      raise exception 'Esta ordem tem cancelamento em parte. Desfaça o cancelamento antes de alterar.';
    end if;
    delete from ordem_itens where ordem_id = v_id and ganho_id is not null;
  end if;

  for it in select * from jsonb_array_elements(coalesce(p->'itens', '[]'::jsonb)) loop
    q := nullif(it->>'quantidade', '')::numeric;
    if q is null or q <= 0 then continue; end if;
    select id, descricao, unidade, valor_unitario into g from itens_ganhos
      where id = (it->>'ganho_id')::uuid and processo_id = v_proc;
    if g.id is null then raise exception 'Item que não é deste contrato.'; end if;
    vu := coalesce(nullif(it->>'valor_unitario', '')::numeric, g.valor_unitario, 0);
    insert into ordem_itens (ordem_id, ganho_id, quantidade, descricao, unidade, valor_unitario, valor_total)
      values (v_id, g.id, q, g.descricao, g.unidade, vu, round(q * vu, 2));
    n := n + 1;
  end loop;
  if not exists (select 1 from ordem_itens where ordem_id = v_id) then
    raise exception 'Informe a quantidade de pelo menos um item.';
  end if;
  update ordens_fornecimento set valor_total = (select coalesce(sum(valor_total), 0) from ordem_itens where ordem_id = v_id) where id = v_id;
  return v_id;
end $function$;
revoke execute on function public.salvar_ordem(jsonb) from public, anon;
grant execute on function public.salvar_ordem(jsonb) to authenticated;

-- Liga um item "a conferir" da ordem ao item certo do contrato (passa a baixar o saldo); p_ganho nulo desfaz.
create or replace function public.ligar_item_ordem(p_item uuid, p_ganho uuid) returns void
language plpgsql security invoker set search_path to 'public' as $function$
declare v_proc uuid;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para alterar ordens de fornecimento.';
  end if;
  select o.processo_id into v_proc from ordem_itens i join ordens_fornecimento o on o.id = i.ordem_id
    where i.id = p_item and i.conta_id = public.minha_conta();
  if v_proc is null then raise exception 'Item da ordem não encontrado.'; end if;
  if p_ganho is not null and not exists (select 1 from itens_ganhos where id = p_ganho and processo_id = v_proc) then
    raise exception 'Item que não é deste contrato.';
  end if;
  update ordem_itens set ganho_id = p_ganho where id = p_item;
end $function$;
revoke execute on function public.ligar_item_ordem(uuid, uuid) from public, anon;
grant execute on function public.ligar_item_ordem(uuid, uuid) to authenticated;

-- Cancela em parte uma ordem entregue parcial. p_itens = [{ item_id, quantidade }] com o TOTAL cancelado de cada
-- item (0 desfaz). O que foi cancelado volta para o saldo do contrato e sai do valor da ordem.
create or replace function public.cancelar_parte_ordem(p_ordem uuid, p_itens jsonb, p_motivo text) returns void
language plpgsql security invoker set search_path to 'public' as $function$
declare it jsonb; i record; qc numeric; antes numeric; depois numeric;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para alterar ordens de fornecimento.';
  end if;
  if not exists (select 1 from ordens_fornecimento where id = p_ordem and conta_id = public.minha_conta() and cancelada is null) then
    raise exception 'Ordem não encontrada ou já cancelada.';
  end if;
  select coalesce(sum(valor_cancelado), 0) into antes from ordem_itens where ordem_id = p_ordem;
  for it in select * from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) loop
    select id, quantidade, valor_unitario, valor_total into i from ordem_itens where id = (it->>'item_id')::uuid and ordem_id = p_ordem;
    if i.id is null then raise exception 'Item que não é desta ordem.'; end if;
    qc := coalesce(nullif(it->>'quantidade', '')::numeric, 0);
    if qc < 0 or qc > i.quantidade then raise exception 'A quantidade cancelada não pode passar da quantidade da ordem.'; end if;
    update ordem_itens set quantidade_cancelada = qc,
      valor_cancelado = round(coalesce(i.valor_total, i.quantidade * i.valor_unitario, 0) * qc / i.quantidade, 2)
      where id = i.id;
  end loop;
  if not exists (select 1 from ordem_itens where ordem_id = p_ordem and quantidade_cancelada < quantidade) then
    raise exception 'Todas as quantidades foram canceladas: use "Cancelar a ordem".';
  end if;
  select coalesce(sum(valor_cancelado), 0) into depois from ordem_itens where ordem_id = p_ordem;
  update ordens_fornecimento set valor_total = coalesce(valor_total, 0) + antes - depois,
    cancel_parcial = case when exists (select 1 from ordem_itens where ordem_id = p_ordem and quantidade_cancelada > 0)
      then coalesce(nullif(trim(coalesce(p_motivo, '')), ''), 'Cancelada em parte') end
    where id = p_ordem;
end $function$;
revoke execute on function public.cancelar_parte_ordem(uuid, jsonb, text) from public, anon;
grant execute on function public.cancelar_parte_ordem(uuid, jsonb, text) to authenticated;

-- Inclui no contrato um item repassado à empresa sem aditivo. p = { processo_id, item_id?, numero, descricao, unidade,
-- quantidade, valor_unitario, marca, obs }. Recebe a mesma ata/contrato/vigência dos outros itens do processo.
create or replace function public.incluir_item_repassado(p jsonb) returns uuid
language plpgsql security invoker set search_path to 'public' as $function$
declare
  v_proc uuid := nullif(p->>'processo_id', '')::uuid;
  v_num int := nullif(p->>'numero', '')::int;
  v_q numeric := nullif(p->>'quantidade', '')::numeric;
  v_vu numeric := nullif(p->>'valor_unitario', '')::numeric;
  pr record; m record; v_id uuid;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('processos')) then
    raise exception 'Sem permissão para incluir itens no contrato.';
  end if;
  select id, empresa_id into pr from processos where id = v_proc and conta_id = public.minha_conta();
  if pr.id is null then raise exception 'Contrato não encontrado.'; end if;
  if v_num is null or v_num <= 0 then raise exception 'Informe o número do item.'; end if;
  if trim(coalesce(p->>'descricao', '')) = '' then raise exception 'Informe a descrição do item.'; end if;
  if v_q is null or v_q <= 0 then raise exception 'Informe a quantidade.'; end if;
  if v_vu is null or v_vu <= 0 then raise exception 'Informe o valor unitário.'; end if;
  if exists (select 1 from itens_ganhos where processo_id = v_proc and numero = v_num) then
    raise exception 'O item nº % já está neste contrato.', v_num;
  end if;
  select ata_numero, contrato_numero, vigencia_inicio, vigencia_fim into m from itens_ganhos
    where processo_id = v_proc order by (ata_numero is null and contrato_numero is null), numero limit 1;
  insert into itens_ganhos (processo_id, item_id, empresa_id, numero, descricao, unidade, quantidade, valor_unitario, marca, origem, obs,
      ata_numero, contrato_numero, vigencia_inicio, vigencia_fim)
    values (v_proc, (select id from itens where id = nullif(p->>'item_id', '')::uuid and processo_id = v_proc), pr.empresa_id, v_num,
      trim(p->>'descricao'), nullif(trim(coalesce(p->>'unidade', '')), ''), v_q, v_vu, nullif(trim(coalesce(p->>'marca', '')), ''), 'repassado',
      nullif(trim(coalesce(p->>'obs', '')), ''), m.ata_numero, m.contrato_numero, m.vigencia_inicio, m.vigencia_fim)
    returning id into v_id;
  return v_id;
end $function$;
revoke execute on function public.incluir_item_repassado(jsonb) from public, anon;
grant execute on function public.incluir_item_repassado(jsonb) to authenticated;
