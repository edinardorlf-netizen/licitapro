-- Migração clientes_cadastro_documentos (05/12/2026, pedido do dono): cadastro do cliente feito na visita
-- (celular) + documentos escaneados. Arquivos no Storage, bucket privado "clientes-docs",
-- caminho <conta_id>/<cliente_id>/<arquivo>.pdf; só a própria conta lê (orcamentos) e grava (orcamentos_alterar).
alter table public.clientes
  add column if not exists fantasia text, add column if not exists inscricao_estadual text,
  add column if not exists bairro text, add column if not exists cidade text, add column if not exists uf text, add column if not exists cep text,
  add column if not exists whatsapp text, add column if not exists contato_nome text, add column if not exists contato_cargo text,
  add column if not exists segmento text, add column if not exists prospect_id uuid references public.prospects(id) on delete set null,
  add column if not exists cadastro_status text not null default 'completo' check (cadastro_status in ('em_andamento','completo')),
  add column if not exists cadastrado_por text, add column if not exists alterado_em timestamptz;

create table if not exists public.cliente_documentos (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  tipo text not null, caminho text not null, nome_arquivo text, paginas integer, bytes integer,
  validade date, obs text, enviado_em timestamptz not null default now(), enviado_por text
);
create index if not exists cliente_documentos_cli_idx on public.cliente_documentos (cliente_id);
alter table public.cliente_documentos enable row level security;
drop policy if exists "so a minha conta" on public.cliente_documentos;
create policy "so a minha conta" on public.cliente_documentos as restrictive for all to authenticated
  using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.cliente_documentos;
create policy "ver" on public.cliente_documentos for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('orcamentos')));
drop policy if exists "alterar" on public.cliente_documentos;
create policy "alterar" on public.cliente_documentos for all to authenticated using ((select public.pode_alterar('orcamentos'))) with check ((select public.pode_alterar('orcamentos')));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clientes-docs', 'clientes-docs', false, 20971520, array['application/pdf','image/jpeg','image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "clientes-docs ver" on storage.objects;
create policy "clientes-docs ver" on storage.objects for select to authenticated
  using (bucket_id = 'clientes-docs' and (storage.foldername(name))[1] = (select public.minha_conta())::text
         and (select public.is_equipe()) and (select public.tem_perm('orcamentos')));
drop policy if exists "clientes-docs enviar" on storage.objects;
create policy "clientes-docs enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'clientes-docs' and (storage.foldername(name))[1] = (select public.minha_conta())::text
              and (select public.pode_alterar('orcamentos')));
drop policy if exists "clientes-docs apagar" on storage.objects;
create policy "clientes-docs apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'clientes-docs' and (storage.foldername(name))[1] = (select public.minha_conta())::text
         and (select public.pode_alterar('orcamentos')));
