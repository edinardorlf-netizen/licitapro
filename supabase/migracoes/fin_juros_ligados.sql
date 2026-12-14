-- fin_juros_ligados (14/12/2026, pedido do dono): conta a pagar paga acima do valor do título (atraso) -> a diferença
-- (juros/multa) vira um lançamento ligado em 4361 JUROS DE MORA (documento 'JUROS:<id do título>'), pago no mesmo dia e banco;
-- o título fica com valor_pago = valor (não conta duas vezes no DRE). Reabrir/cancelar/apagar o título apaga os juros.
-- Os juros herdam o "a confirmar" do título (fin_juros_ligados_conferir). Desconto (pago abaixo) continua no próprio título. O app mostra "+ juros R$ x -> 4361" no título e o quadro
-- "Juros e descontos" nas Métricas; a Conciliação não sugere os lançamentos JUROS:.
create or replace function public.fin_pagar_juros()
 returns trigger language plpgsql set search_path to 'public'
as $function$
declare v_juros numeric; v_cat uuid;
begin
  if tg_op = 'DELETE' then
    if coalesce(old.documento, '') not like 'JUROS:%' then delete from public.fin_pagar where documento = 'JUROS:' || old.id; end if;
    return old;
  end if;
  if coalesce(new.documento, '') like 'JUROS:%' then return new; end if;
  if new.status = 'pago' and new.valor_pago is not null and new.valor_pago > new.valor then
    v_juros := round(new.valor_pago - new.valor, 2);
    new.valor_pago := new.valor;
    select id into v_cat from public.fin_categorias where conta_id = new.conta_id and codigo = '4361' limit 1;
    delete from public.fin_pagar where documento = 'JUROS:' || new.id;
    insert into public.fin_pagar (conta_id, fornecedor_nome, fornecedor_doc, categoria_id, descricao, documento, valor, emissao, competencia,
      vencimento, forma, banco_id, status, pago_em, valor_pago, criado_por, obs, conferir)
    values (new.conta_id, new.fornecedor_nome, new.fornecedor_doc, v_cat, 'Juros/multa por atraso — ' || coalesce(new.descricao, ''),
      'JUROS:' || new.id, v_juros, new.pago_em, new.pago_em, new.pago_em, new.forma, new.banco_id, 'pago', new.pago_em, v_juros,
      coalesce(new.alterado_por, new.criado_por), 'Diferença entre o valor pago e o valor do título', coalesce(new.conferir, false));
  elsif new.status <> 'pago' then
    delete from public.fin_pagar where documento = 'JUROS:' || new.id;
  elsif tg_op = 'UPDATE' and (new.pago_em is distinct from old.pago_em or new.banco_id is distinct from old.banco_id
        or new.conferir is distinct from old.conferir) then
    update public.fin_pagar set pago_em = new.pago_em, vencimento = new.pago_em, emissao = new.pago_em, competencia = new.pago_em,
      banco_id = new.banco_id, conferir = coalesce(new.conferir, false)
      where documento = 'JUROS:' || new.id;
  end if;
  return new;
end $function$;

drop trigger if exists fin_pagar_juros on public.fin_pagar;
create trigger fin_pagar_juros before insert or update on public.fin_pagar for each row execute function public.fin_pagar_juros();
drop trigger if exists fin_pagar_juros_del on public.fin_pagar;
create trigger fin_pagar_juros_del after delete on public.fin_pagar for each row execute function public.fin_pagar_juros();

update public.fin_pagar set valor_pago = valor_pago where status = 'pago' and valor_pago > valor and coalesce(documento, '') not like 'JUROS:%';
