-- Migração fin_origens (14/12/2026, pedido do dono: "quando conseguir identificar… faça um cadastro dentro do sistema
-- com o número da conta e agência que foi pagamento para podermos identificar mais rápido").
-- Cada linha do extrato confirmada na Conciliação ensina ao sistema quem está por trás da ORIGEM do dinheiro:
-- CNPJ/CPF do texto do banco, banco+agência, código IBGE do município ("MG 316110") ou o próprio texto sem datas.
-- Na próxima vez, a sugestão já sabe o nome. Origem que já levou a dois nomes diferentes fica "ambígua" (não sugere).
create table if not exists public.fin_origens (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  tipo text not null check (tipo in ('pagar','receber')),
  chave text not null,             -- ex.: cnpj:11458511000178 · cpf:***437426** · ag:104-2779 · ibge:316110 · txt:fundacao m a s fumasa
  nome text not null,              -- cliente/fornecedor do título confirmado
  doc text,                        -- CNPJ/CPF do título, se tiver
  categoria_id uuid references public.fin_categorias(id) on delete set null,
  ambiguo boolean not null default false,
  outros_nomes text[] not null default '{}',
  vezes int not null default 1,
  exemplo text,                    -- uma descrição do banco
  criado_em timestamptz not null default now(), criado_por text,
  alterado_em timestamptz not null default now()
);
create unique index if not exists fin_origens_chave on public.fin_origens (conta_id, tipo, chave);

alter table public.fin_origens enable row level security;
drop policy if exists "so a minha conta" on public.fin_origens;
create policy "so a minha conta" on public.fin_origens as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.fin_origens;
create policy "ver" on public.fin_origens for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('financeiro')));
drop policy if exists "alterar" on public.fin_origens;
create policy "alterar" on public.fin_origens for all to authenticated using ((select public.pode_alterar('financeiro'))) with check ((select public.pode_alterar('financeiro')));

-- Aprende (ou marca ambígua) as origens de uma linha confirmada. Chaves calculadas no app (conciliacao.js → origensDe).
create or replace function public.fin_aprender_origem(p_tipo text, p_chaves text[], p_nome text, p_doc text, p_categoria uuid, p_exemplo text, p_por text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c text; v_conta uuid := public.minha_conta(); o public.fin_origens;
begin
  if not public.pode_alterar('financeiro') then raise exception 'Sem permissão para alterar o Financeiro.'; end if;
  if p_tipo not in ('pagar','receber') then raise exception 'Tipo inválido.'; end if;
  if coalesce(trim(p_nome), '') = '' then return; end if;
  foreach c in array coalesce(p_chaves, '{}') loop
    select * into o from public.fin_origens where conta_id = v_conta and tipo = p_tipo and chave = c for update;
    if not found then
      insert into public.fin_origens (conta_id, tipo, chave, nome, doc, categoria_id, exemplo, criado_por)
      values (v_conta, p_tipo, c, trim(p_nome), nullif(p_doc, ''), p_categoria, left(p_exemplo, 200), p_por);
    elsif upper(o.nome) = upper(trim(p_nome)) then
      update public.fin_origens set vezes = vezes + 1, doc = coalesce(doc, nullif(p_doc, '')), categoria_id = coalesce(p_categoria, categoria_id), alterado_em = now() where id = o.id;
    else
      update public.fin_origens set ambiguo = true, outros_nomes = (select array_agg(distinct x) from unnest(outros_nomes || trim(p_nome)) x), alterado_em = now() where id = o.id;
    end if;
  end loop;
end $$;
revoke all on function public.fin_aprender_origem(text, text[], text, text, uuid, text, text) from public, anon;
grant execute on function public.fin_aprender_origem(text, text[], text, text, uuid, text, text) to authenticated;
