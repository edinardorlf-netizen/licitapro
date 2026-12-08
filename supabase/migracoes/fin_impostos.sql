-- Migração fin_impostos (07/12/2026) · Financeiro → 🧮 Impostos: projeção e comparação Simples × Lucro Presumido × Lucro Real.
-- Um registro por conta com o que a equipe digita (faturamento por mês, % monofásico/ST, folha, compras, despesas, alíquotas).
create table if not exists public.fin_impostos (
  conta_id uuid primary key default public.minha_conta() references public.contas(id) on delete cascade,
  dados jsonb not null default '{}'::jsonb,
  alterado_por text,
  alterado_em timestamptz not null default now()
);
alter table public.fin_impostos enable row level security;
drop policy if exists "so a minha conta" on public.fin_impostos;
create policy "so a minha conta" on public.fin_impostos as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.fin_impostos;
create policy "ver" on public.fin_impostos for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('financeiro')));
drop policy if exists "alterar" on public.fin_impostos;
create policy "alterar" on public.fin_impostos for all to authenticated using ((select public.pode_alterar('financeiro'))) with check ((select public.pode_alterar('financeiro')));
