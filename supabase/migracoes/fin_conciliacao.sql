-- Migração fin_conciliacao (09/12/2026) · Financeiro → 🏦 Conciliação bancária.
-- O extrato do banco (OFX/CSV) é lido no navegador (src/conciliacao.js). Cada lançamento vira uma linha de
-- fin_extrato_linhas (chave única por conta+banco: FITID do OFX ou data|valor|descrição#n), então reenviar
-- o mesmo extrato não duplica. A pessoa confirma o par em fin_pagar/fin_receber e o título é baixado com
-- aquele banco e a data do extrato (fin_conciliar), ou cria um título novo já pago (fin_conciliar_novo).
-- Desfazer (fin_desconciliar) reabre o título só se foi a conciliação que o baixou.

create table if not exists public.fin_extrato_importacoes (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  banco_id uuid not null references public.fin_bancos(id) on delete cascade,
  arquivo text, formato text, inicio date, fim date,
  linhas int not null default 0, novas int not null default 0,
  criado_em timestamptz not null default now(), criado_por text
);

create table if not exists public.fin_extrato_linhas (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  banco_id uuid not null references public.fin_bancos(id) on delete cascade,
  importacao_id uuid references public.fin_extrato_importacoes(id) on delete set null,
  chave text not null,
  data date not null,
  valor numeric(14,2) not null check (valor <> 0),
  descricao text,
  fitid text,
  status text not null default 'pendente' check (status in ('pendente','conciliado','ignorado')),
  vinculo_tipo text check (vinculo_tipo in ('pagar','receber')),
  vinculo_id uuid,
  baixou boolean not null default false,   -- true = a conciliação deu a baixa no título (desfazer reabre)
  criou boolean not null default false,    -- true = o título foi criado a partir desta linha
  conciliado_em timestamptz, conciliado_por text,
  criado_em timestamptz not null default now()
);
create unique index if not exists fin_extrato_linhas_chave on public.fin_extrato_linhas (conta_id, banco_id, chave);
create index if not exists fin_extrato_linhas_data on public.fin_extrato_linhas (conta_id, banco_id, data);
create index if not exists fin_extrato_linhas_vinc on public.fin_extrato_linhas (vinculo_id) where vinculo_id is not null;

do $$ declare t text; begin
  foreach t in array array['fin_extrato_importacoes','fin_extrato_linhas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "so a minha conta" on public.%I', t);
    execute format('create policy "so a minha conta" on public.%I as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()))', t);
    execute format('drop policy if exists "ver" on public.%I', t);
    execute format('create policy "ver" on public.%I for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm(''financeiro'')))', t);
    execute format('drop policy if exists "alterar" on public.%I', t);
    execute format('create policy "alterar" on public.%I for all to authenticated using ((select public.pode_alterar(''financeiro''))) with check ((select public.pode_alterar(''financeiro'')))', t);
  end loop;
end $$;

-- Liga a linha a um título. Título em aberto → baixa (pago, data e valor do extrato, banco da linha).
-- Título já pago → só liga (e preenche o banco se estava vazio). Valor diferente fica como valor_pago.
create or replace function public.fin_conciliar(p_linha uuid, p_tipo text, p_titulo uuid, p_por text default null)
returns void language plpgsql security invoker set search_path = public as $$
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
      update public.fin_pagar set status = 'pago', pago_em = l.data, valor_pago = abs(l.valor), banco_id = l.banco_id,
        alterado_em = now(), alterado_por = p_por where id = p_titulo;
    else
      update public.fin_receber set status = 'pago', pago_em = l.data, valor_pago = abs(l.valor), banco_id = l.banco_id,
        alterado_em = now(), alterado_por = p_por where id = p_titulo;
    end if;
  else
    if p_tipo = 'pagar' then
      update public.fin_pagar set banco_id = coalesce(banco_id, l.banco_id) where id = p_titulo;
    else
      update public.fin_receber set banco_id = coalesce(banco_id, l.banco_id) where id = p_titulo;
    end if;
  end if;
  update public.fin_extrato_linhas set status = 'conciliado', vinculo_tipo = p_tipo, vinculo_id = p_titulo, baixou = v_baixou,
    criou = false, conciliado_em = now(), conciliado_por = p_por where id = p_linha;
end $$;

-- Lançamento sem par vira título novo, já pago, com a conta do plano escolhida.
create or replace function public.fin_conciliar_novo(p_linha uuid, p_categoria uuid, p_nome text, p_descricao text default null, p_por text default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare l public.fin_extrato_linhas; novo uuid;
begin
  if not public.pode_alterar('financeiro') then raise exception 'Sem permissão para alterar o Financeiro.'; end if;
  select * into l from public.fin_extrato_linhas where id = p_linha for update;
  if not found then raise exception 'Linha do extrato não encontrada.'; end if;
  if l.status = 'conciliado' then raise exception 'Esta linha já está conciliada.'; end if;
  if coalesce(trim(p_nome), '') = '' then raise exception 'Informe o nome (fornecedor ou cliente).'; end if;
  if l.valor < 0 then
    insert into public.fin_pagar (fornecedor_nome, categoria_id, descricao, valor, emissao, competencia, vencimento, forma,
      banco_id, status, pago_em, valor_pago, criado_por, obs)
    values (left(trim(p_nome), 200), p_categoria, coalesce(nullif(trim(p_descricao), ''), l.descricao), abs(l.valor), l.data, l.data, l.data,
      'Transferência', l.banco_id, 'pago', l.data, abs(l.valor), p_por, 'Lançado pela conciliação bancária')
    returning id into novo;
  else
    insert into public.fin_receber (cliente_nome, categoria_id, descricao, valor, emissao, competencia, vencimento, forma,
      banco_id, status, pago_em, valor_pago, criado_por, obs)
    values (left(trim(p_nome), 200), p_categoria, coalesce(nullif(trim(p_descricao), ''), l.descricao), abs(l.valor), l.data, l.data, l.data,
      'Transferência', l.banco_id, 'pago', l.data, abs(l.valor), p_por, 'Lançado pela conciliação bancária')
    returning id into novo;
  end if;
  update public.fin_extrato_linhas set status = 'conciliado', vinculo_tipo = case when l.valor < 0 then 'pagar' else 'receber' end,
    vinculo_id = novo, baixou = false, criou = true, conciliado_em = now(), conciliado_por = p_por where id = p_linha;
  return novo;
end $$;

-- Desfaz: título baixado pela conciliação volta a aberto; título criado por ela é apagado; ignorado volta a pendente.
create or replace function public.fin_desconciliar(p_linha uuid)
returns void language plpgsql security invoker set search_path = public as $$
declare l public.fin_extrato_linhas;
begin
  if not public.pode_alterar('financeiro') then raise exception 'Sem permissão para alterar o Financeiro.'; end if;
  select * into l from public.fin_extrato_linhas where id = p_linha for update;
  if not found then raise exception 'Linha do extrato não encontrada.'; end if;
  if l.vinculo_id is not null then
    if l.criou then
      if l.vinculo_tipo = 'pagar' then delete from public.fin_pagar where id = l.vinculo_id;
      else delete from public.fin_receber where id = l.vinculo_id; end if;
    elsif l.baixou then
      if l.vinculo_tipo = 'pagar' then
        update public.fin_pagar set status = 'aberto', pago_em = null, valor_pago = null, alterado_em = now() where id = l.vinculo_id;
      else
        update public.fin_receber set status = 'aberto', pago_em = null, valor_pago = null, alterado_em = now() where id = l.vinculo_id;
      end if;
    end if;
  end if;
  update public.fin_extrato_linhas set status = 'pendente', vinculo_tipo = null, vinculo_id = null, baixou = false, criou = false,
    conciliado_em = null, conciliado_por = null where id = p_linha;
end $$;

grant execute on function public.fin_conciliar(uuid, text, uuid, text) to authenticated;
grant execute on function public.fin_conciliar_novo(uuid, uuid, text, text, text) to authenticated;
grant execute on function public.fin_desconciliar(uuid) to authenticated;
