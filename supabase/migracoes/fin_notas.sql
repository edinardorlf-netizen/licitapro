-- Migração fin_notas (14/12/2026) · Financeiro → 📅 Por ano.
-- Notas fiscais de venda (com CMV e margem, do "Movimento diário de faturamento" do sistema de gestão) e de compra,
-- para a análise ano a ano (vendas, custo, margem, compras). Chave: conta + tipo + número + nome (reenviar não repete).
create table if not exists public.fin_notas (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  tipo text not null check (tipo in ('venda', 'compra')),
  data date not null,
  numero text not null,
  nome text not null,
  cidade text,
  uf text,
  vendedor text,
  prazo int,
  cfop text,
  valor numeric(14,2) not null default 0,   -- valor dos produtos
  desconto numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,   -- total da nota (0 = bonificação/remessa sem valor)
  cmv numeric(14,2),                        -- custo das mercadorias vendidas (só venda)
  margem numeric(14,2),                     -- margem de contribuição (só venda)
  origem text not null default 'ouro',
  criado_em timestamptz not null default now(),
  unique (conta_id, tipo, numero, nome)
);
create index if not exists fin_notas_conta_data on public.fin_notas(conta_id, tipo, data);
alter table public.fin_notas enable row level security;
drop policy if exists "so a minha conta" on public.fin_notas;
create policy "so a minha conta" on public.fin_notas as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.fin_notas;
create policy "ver" on public.fin_notas for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('financeiro')));
drop policy if exists "alterar" on public.fin_notas;
create policy "alterar" on public.fin_notas for all to authenticated using ((select public.pode_alterar('financeiro'))) with check ((select public.pode_alterar('financeiro')));
