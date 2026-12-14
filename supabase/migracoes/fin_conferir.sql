-- Migração fin_conferir (14/12/2026, pedido do dono: "lance tudo e separe para confirmar depois").
-- Títulos importados do Ouro Web entram com conferir = true: o status (em aberto ou pago) é o que o ERP diz,
-- ainda sem comprovação. A Conciliação com o extrato do banco confirma (conferir = false); a baixa à mão também.
-- Título já pago que é ligado ao extrato passa a ter a data e o valor do banco (o comprovante).

alter table public.fin_receber add column if not exists conferir boolean not null default false;
alter table public.fin_pagar add column if not exists conferir boolean not null default false;

create or replace function public.fin_conciliar(p_linha uuid, p_tipo text, p_titulo uuid, p_por text default null)
returns void language plpgsql set search_path = public as $$
declare l public.fin_extrato_linhas; st text; v_baixou boolean := false;
begin
  if not public.pode_alterar('financeiro') then raise exception 'Sem permissão para alterar o Financeiro.'; end if;
  select * into l from public.fin_extrato_linhas where id = p_linha for update;
  if not found then raise exception 'Linha do extrato não encontrada.'; end if;
  if l.status = 'conciliado' then raise exception 'Esta linha já está conciliada.'; end if;
  if p_tipo not in ('pagar','receber') then raise exception 'Tipo inválido.'; end if;
  if (p_tipo = 'pagar') <> (l.valor < 0) then raise exception 'Saída do banco liga com conta a pagar; entrada, com conta a receber.'; end if;
  if exists (select 1 from public.fin_extrato_linhas where vinculo_id = p_titulo and status = 'conciliado') then
    raise exception 'Este título já está ligado a outra linha do extrato.';
  end if;
  if p_tipo = 'pagar' then
    select status into st from public.fin_pagar where id = p_titulo for update;
  else
    select status into st from public.fin_receber where id = p_titulo for update;
  end if;
  if st is null then raise exception 'Título não encontrado.'; end if;
  if st = 'cancelado' then raise exception 'Título cancelado.'; end if;
  if st = 'aberto' then
    v_baixou := true;
    if p_tipo = 'pagar' then
      update public.fin_pagar set status = 'pago', pago_em = l.data, valor_pago = abs(l.valor), banco_id = l.banco_id, conferir = false,
        alterado_em = now(), alterado_por = p_por where id = p_titulo;
    else
      update public.fin_receber set status = 'pago', pago_em = l.data, valor_pago = abs(l.valor), banco_id = l.banco_id, conferir = false,
        alterado_em = now(), alterado_por = p_por where id = p_titulo;
    end if;
  else
    -- já pago: só liga; se vinha "a confirmar" (ERP), fica com a data/valor/banco do extrato
    if p_tipo = 'pagar' then
      update public.fin_pagar set banco_id = coalesce(banco_id, l.banco_id),
        pago_em = case when conferir then l.data else pago_em end, valor_pago = case when conferir then abs(l.valor) else valor_pago end,
        conferir = false where id = p_titulo;
    else
      update public.fin_receber set banco_id = coalesce(banco_id, l.banco_id),
        pago_em = case when conferir then l.data else pago_em end, valor_pago = case when conferir then abs(l.valor) else valor_pago end,
        conferir = false where id = p_titulo;
    end if;
  end if;
  update public.fin_extrato_linhas set status = 'conciliado', vinculo_tipo = p_tipo, vinculo_id = p_titulo, baixou = v_baixou,
    criou = false, conciliado_em = now(), conciliado_por = p_por where id = p_linha;
end $$;
