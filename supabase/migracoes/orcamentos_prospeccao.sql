-- Migração orcamentos_prospeccao (05/12/2026) · Orçamentos → 🎯 Prospecção (clientes do setor privado)
create table if not exists public.prospects (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  nome text not null check (char_length(trim(nome)) between 1 and 200),
  fantasia text, cnpj text, segmento text, cidade text, uf text, endereco text,
  telefone text, whatsapp text, email text, contato_nome text, contato_cargo text,
  origem text, etapa text not null default 'novo'
    check (etapa in ('novo','contatado','interessado','orcamento','cliente','perdido')),
  motivo_perda text, valor_estimado numeric(14,2), proximo_em date, proximo_o_que text,
  responsavel text, obs text,
  historico jsonb not null default '[]'::jsonb, -- [{em, tipo, resumo, por}]
  cliente_id uuid references public.clientes(id) on delete set null,
  criado_em timestamptz not null default now(), criado_por text,
  alterado_em timestamptz not null default now()
);
create index if not exists prospects_conta_idx on public.prospects (conta_id, etapa, proximo_em);
create unique index if not exists prospects_cnpj_idx on public.prospects (conta_id, cnpj) where cnpj is not null;
alter table public.prospects enable row level security;
drop policy if exists "so a minha conta" on public.prospects;
create policy "so a minha conta" on public.prospects as restrictive for all to authenticated
  using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.prospects;
create policy "ver" on public.prospects for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('orcamentos')));
drop policy if exists "alterar" on public.prospects;
create policy "alterar" on public.prospects for all to authenticated using ((select public.pode_alterar('orcamentos'))) with check ((select public.pode_alterar('orcamentos')));
