-- 23/12/2026 (aprovado pelo dono): Modelos da empresa.
-- empresa_modelos.dados = { cotacao: { anvisa, markup: { padrao, minimo } }, compras: { condicoes: [] } }
-- Todos da equipe leem; só o administrador da empresa altera. Empresa sem linha usa o padrão neutro do app.
create table if not exists public.empresa_modelos (
  conta_id uuid primary key default public.minha_conta() references public.contas(id) on delete cascade,
  dados jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);
alter table public.empresa_modelos enable row level security;
drop policy if exists "so a minha conta" on public.empresa_modelos;
create policy "so a minha conta" on public.empresa_modelos as restrictive for all to authenticated
  using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver modelos da empresa" on public.empresa_modelos;
create policy "ver modelos da empresa" on public.empresa_modelos for select to authenticated using ((select public.is_equipe()));
drop policy if exists "admin altera modelos da empresa" on public.empresa_modelos;
create policy "admin altera modelos da empresa" on public.empresa_modelos for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.empresa_modelos from anon;
grant select, insert, update on public.empresa_modelos to authenticated;

-- A empresa que já tinha modelo próprio de proposta continua com o formato antigo
-- (ANVISA na cotação, markup 100% / 25% e as condições de compra dela).
insert into public.empresa_modelos (conta_id, dados, atualizado_por)
select c.id, '{"cotacao":{"anvisa":true,"markup":{"padrao":1,"minimo":0.25}},"compras":{"condicoes":["A VISTA","FATURA","GU"]}}'::jsonb, 'migração'
  from public.contas c
 where exists (select 1 from public.modelos_documentos m where m.conta_id = c.id)
on conflict (conta_id) do nothing;
