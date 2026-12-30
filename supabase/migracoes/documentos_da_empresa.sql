-- =====================================================================
-- Migração documentos_da_empresa (29/12/2026, pedido do dono) · seção Documentos
-- Documentos que a empresa usa nas licitações (certidões, alvará, balanço, atestados…), com validade,
-- arquivo, histórico das versões e aviso de vencimento (Início e Telegram). Para todas as empresas.
-- Permissão: a mesma de Início e Acompanhamento ('processos').
-- =====================================================================
create table if not exists public.empresa_documentos (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  empresa_id uuid references public.empresas(id) on delete set null,   -- de qual CNPJ da conta (opcional)
  grupo uuid not null default gen_random_uuid(),   -- o mesmo documento, de versão em versão
  atual boolean not null default true,             -- false = versão antiga (histórico)
  nome text not null check (char_length(trim(nome)) between 1 and 160),
  categoria text not null default 'outros' check (categoria in ('juridica', 'fiscal', 'trabalhista', 'economica', 'tecnica', 'declaracoes', 'outros')),
  numero text,
  emissao date,
  validade date,                                   -- nulo = sem validade
  avisar_dias integer not null default 15 check (avisar_dias between 0 and 365),
  onde_emitir text,                                -- endereço do site que emite
  obs text,
  arquivo_caminho text,                            -- Storage privado "empresa-docs"
  arquivo_nome text,
  criado_em timestamptz not null default now(),
  criado_por text default lower(auth.jwt()->>'email')
);
create index if not exists empresa_documentos_conta_idx on public.empresa_documentos (conta_id, atual, validade);
create index if not exists empresa_documentos_grupo_idx on public.empresa_documentos (grupo);
alter table public.empresa_documentos enable row level security;
grant select, insert, update, delete on public.empresa_documentos to authenticated;
drop policy if exists "so a minha conta" on public.empresa_documentos;
create policy "so a minha conta" on public.empresa_documentos as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.empresa_documentos;
create policy "ver" on public.empresa_documentos for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('processos')));
drop policy if exists "alterar" on public.empresa_documentos;
create policy "alterar" on public.empresa_documentos for all to authenticated using ((select public.pode_alterar('processos'))) with check ((select public.pode_alterar('processos')));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('empresa-docs', 'empresa-docs', false, 52428800, array['application/pdf','image/jpeg','image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "empresa-docs ver" on storage.objects;
create policy "empresa-docs ver" on storage.objects for select to authenticated
  using (bucket_id = 'empresa-docs' and (storage.foldername(name))[1] = (select public.minha_conta())::text
         and (select public.is_equipe()) and (select public.tem_perm('processos')));
drop policy if exists "empresa-docs enviar" on storage.objects;
create policy "empresa-docs enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'empresa-docs' and (storage.foldername(name))[1] = (select public.minha_conta())::text
              and (select public.pode_alterar('processos')));
drop policy if exists "empresa-docs apagar" on storage.objects;
create policy "empresa-docs apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'empresa-docs' and (storage.foldername(name))[1] = (select public.minha_conta())::text
         and (select public.pode_alterar('processos')));

-- Grava um documento novo, altera um que existe ou renova (a versão anterior vai para o histórico).
-- p = { id?, renovar?, empresa_id, nome, categoria, numero, emissao, validade, avisar_dias, onde_emitir, obs,
--       arquivo_caminho, arquivo_nome }. Com "renovar" = id da versão atual, cria a nova no mesmo grupo.
create or replace function public.salvar_documento_empresa(p jsonb) returns uuid
language plpgsql security invoker set search_path to 'public' as $function$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_ren uuid := nullif(p->>'renovar', '')::uuid;
  v_emp uuid := nullif(p->>'empresa_id', '')::uuid;
  v_nome text := trim(coalesce(p->>'nome', ''));
  v_cat text := coalesce(nullif(p->>'categoria', ''), 'outros');
  v_em date := nullif(p->>'emissao', '')::date;
  v_val date := nullif(p->>'validade', '')::date;
  v_dias int := coalesce(nullif(p->>'avisar_dias', '')::int, 15);
  v_grupo uuid;
begin
  if not public.pode_alterar('processos') then raise exception 'Sem permissão para alterar os documentos da empresa.'; end if;
  if v_nome = '' then raise exception 'Informe o nome do documento.'; end if;
  if char_length(v_nome) > 160 then raise exception 'Nome do documento com mais de 160 letras.'; end if;
  if v_em is not null and v_val is not null and v_val < v_em then raise exception 'A validade não pode ser antes da emissão.'; end if;
  if v_dias < 0 or v_dias > 365 then raise exception 'O aviso deve ficar entre 0 e 365 dias.'; end if;
  if v_emp is not null and not exists (select 1 from empresas where id = v_emp and conta_id = public.minha_conta()) then
    raise exception 'Empresa não encontrada.';
  end if;
  if v_id is not null then
    update empresa_documentos set empresa_id = v_emp, nome = v_nome, categoria = v_cat, numero = nullif(trim(coalesce(p->>'numero', '')), ''),
      emissao = v_em, validade = v_val, avisar_dias = v_dias, onde_emitir = nullif(trim(coalesce(p->>'onde_emitir', '')), ''),
      obs = nullif(trim(coalesce(p->>'obs', '')), ''),
      arquivo_caminho = case when p ? 'arquivo_caminho' then nullif(p->>'arquivo_caminho', '') else arquivo_caminho end,
      arquivo_nome = case when p ? 'arquivo_caminho' then nullif(p->>'arquivo_nome', '') else arquivo_nome end
      where id = v_id and conta_id = public.minha_conta();
    if not found then raise exception 'Documento não encontrado.'; end if;
    return v_id;
  end if;
  if v_ren is not null then
    select grupo into v_grupo from empresa_documentos where id = v_ren and conta_id = public.minha_conta() and atual;
    if v_grupo is null then raise exception 'Documento não encontrado.'; end if;
    update empresa_documentos set atual = false where grupo = v_grupo and atual;
  end if;
  insert into empresa_documentos (empresa_id, grupo, nome, categoria, numero, emissao, validade, avisar_dias, onde_emitir, obs, arquivo_caminho, arquivo_nome)
    values (v_emp, coalesce(v_grupo, gen_random_uuid()), v_nome, v_cat, nullif(trim(coalesce(p->>'numero', '')), ''), v_em, v_val, v_dias,
      nullif(trim(coalesce(p->>'onde_emitir', '')), ''), nullif(trim(coalesce(p->>'obs', '')), ''), nullif(p->>'arquivo_caminho', ''), nullif(p->>'arquivo_nome', ''))
    returning id into v_id;
  return v_id;
end $function$;
revoke execute on function public.salvar_documento_empresa(jsonb) from public, anon;
grant execute on function public.salvar_documento_empresa(jsonb) to authenticated;

-- Aviso diário pelo Telegram (só nas empresas com o Telegram ligado pela Auraxis): documentos que vencem em
-- "avisar_dias", em 7 dias, amanhã, hoje, e os que venceram ontem. O token não sai do banco.
create or replace function public.avisar_documentos() returns integer
language plpgsql security definer set search_path to 'public' as $function$
declare c record; tok text; msg text; k integer := 0; hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  for c in select conta_id, telegram_chat_id from config where telegram_ativo and coalesce(telegram_chat_id, '') <> '' loop
    select valor into tok from segredos where chave = 'telegram_token:' || c.conta_id;
    if tok is null then continue; end if;
    select string_agg(case when d.validade < hoje then '🔴 ' || d.nome || ': venceu em ' || to_char(d.validade, 'DD/MM/YYYY')
        when d.validade = hoje then '🔴 ' || d.nome || ': vence hoje'
        else '🟡 ' || d.nome || ': vence em ' || (d.validade - hoje) || ' dia(s), ' || to_char(d.validade, 'DD/MM/YYYY') end, E'\n' order by d.validade, d.nome)
      into msg from empresa_documentos d
      where d.conta_id = c.conta_id and d.atual and d.validade is not null
        and (d.validade - hoje) in (d.avisar_dias, 7, 1, 0, -1) and (d.validade - hoje) <= greatest(d.avisar_dias, 1);
    if msg is null then continue; end if;
    perform net.http_post(url := 'https://api.telegram.org/bot' || tok || '/sendMessage',
      body := jsonb_build_object('chat_id', c.telegram_chat_id, 'text', E'📄 LicitaPro · documentos da empresa\n' || msg || E'\nRenove e envie o arquivo novo em Documentos.'),
      headers := '{"Content-Type": "application/json"}'::jsonb);
    k := k + 1;
  end loop;
  return k;
end $function$;
revoke execute on function public.avisar_documentos() from public, anon, authenticated;
select cron.unschedule(jobid) from cron.job where jobname = 'licita-documentos-aviso';
select cron.schedule('licita-documentos-aviso', '30 10 * * *', 'select public.avisar_documentos()');
