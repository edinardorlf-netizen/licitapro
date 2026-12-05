-- Migração prospeccao_busca (05/12/2026) · Orçamentos → 🎯 Prospecção com busca na Receita (minhareceita.org) e no CNES.
-- Substitui a tabela prospects de orcamentos_prospeccao (estava vazia).
drop table if exists public.prospects cascade;
create table public.prospects (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  chave text not null,                       -- CNPJ (14 números) ou 'CNES:<código>' (profissional com CPF)
  cnpj text, cnpj_raiz text, matriz_filial text,
  razao_social text not null, nome_fantasia text,
  situacao text, situacao_data date,
  cnae_principal integer, cnae_descricao text, cnaes_secundarios integer[] not null default '{}',
  segmento text,
  cidade text, uf text, ibge integer, logradouro text, numero text, complemento text, bairro text, cep text,
  telefones_receita text[] not null default '{}', email_receita text,
  cnes_codigo text, cnes_tipo integer, telefones_cnes text[] not null default '{}', email_cnes text,
  telefones_manuais text[] not null default '{}', email_manual text,
  fontes text[] not null default '{}',       -- 'receita', 'cnes', 'manual'
  status text not null default 'novo'
    check (status in ('novo','contatado','visita_agendada','visitado','cadastrado','sem_interesse')),
  visita_em date, contato_nome text, contato_cargo text, obs text,
  historico jsonb not null default '[]'::jsonb, -- [{em, tipo, resumo, por}]
  cliente_id uuid references public.clientes(id) on delete set null,
  fonte_em timestamptz,                       -- última vez que a Receita/CNES atualizou os dados
  criado_em timestamptz not null default now(), alterado_em timestamptz not null default now(), alterado_por text,
  unique (conta_id, chave)
);
create index prospects_conta_idx on public.prospects (conta_id, ibge, segmento, status);
create index prospects_raiz_idx on public.prospects (conta_id, cnpj_raiz);

create table if not exists public.prospeccao_segmentos (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  nome text not null, cnaes integer[] not null default '{}',
  palavras text[] not null default '{}',     -- para classificar quem só está no CNES (sem CNAE)
  ativo boolean not null default true, ordem integer not null default 0,
  unique (conta_id, nome)
);
create table if not exists public.prospeccao_cidades (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  nome text not null, uf text not null default 'MG', ibge integer not null,
  ativo boolean not null default true,
  unique (conta_id, ibge)
);
-- respostas das fontes públicas (iguais para todas as contas): validade 30 dias, só a função escreve
create table if not exists public.prospeccao_cache (
  chave text primary key, dados jsonb not null, buscado_em timestamptz not null default now()
);
alter table public.prospeccao_cache enable row level security;

do $$
declare t text;
begin
  foreach t in array array['prospects','prospeccao_segmentos','prospeccao_cidades'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "so a minha conta" on public.%I', t);
    execute format('create policy "so a minha conta" on public.%I as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()))', t);
    execute format('drop policy if exists "ver" on public.%I', t);
    execute format('create policy "ver" on public.%I for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm(''orcamentos'')))', t);
    execute format('drop policy if exists "alterar" on public.%I', t);
    execute format('create policy "alterar" on public.%I for all to authenticated using ((select public.pode_alterar(''orcamentos''))) with check ((select public.pode_alterar(''orcamentos'')))', t);
  end loop;
end $$;

-- Segmentos e cidades iniciais (pedido do dono, 05/12/2026; CNAEs conferidos na tabela do IBGE)
create or replace function public.prospeccao_padrao(p_conta uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into prospeccao_segmentos (conta_id, nome, cnaes, palavras, ordem) values
    (p_conta, 'Odontologia', '{8630504}', '{ODONTO,DENT,SORRI,ORTODON,IMPLANT}', 1),
    (p_conta, 'Clínicas e consultórios médicos', '{8630501,8630502,8630503}', '{CLINICA MEDICA,CONSULTORIO MEDICO,MEDICINA,DR ,DRA }', 2),
    (p_conta, 'Hospitais', '{8610101,8610102}', '{HOSPITAL,PRONTO SOCORRO}', 3),
    (p_conta, 'Laboratórios e diagnóstico', '{8640201,8640202,8640203,8640204,8640205,8640206,8640207,8640208,8640209,8640210,8640211,8640212,8640213,8640214,8640299}', '{LABORAT,DIAGNOST,IMAGEM,RADIOLOG,ULTRASS}', 4),
    (p_conta, 'Farmácias e drogarias', '{4771701,4771702}', '{FARMACIA,DROGARIA}', 5),
    (p_conta, 'Veterinárias', '{7500100}', '{VETERIN}', 6),
    (p_conta, 'Estética', '{9602502}', '{ESTETIC}', 7),
    (p_conta, 'Fisioterapia', '{8650004}', '{FISIO}', 8),
    (p_conta, 'Podologia', '{8690904}', '{PODOLOG}', 9),
    (p_conta, 'Tatuagem e piercing', '{9609206}', '{TATTOO,TATUAG,PIERCING}', 10),
    (p_conta, 'Lar de idosos', '{8711502}', '{LAR ,ASILO,ILPI,IDOSO}', 11)
  on conflict (conta_id, nome) do nothing;
  insert into prospeccao_cidades (conta_id, nome, uf, ibge) values
    (p_conta, 'Brasília de Minas', 'MG', 3108602), (p_conta, 'São Francisco', 'MG', 3161106),
    (p_conta, 'Japonvar', 'MG', 3135357), (p_conta, 'Lontra', 'MG', 3138658), (p_conta, 'Januária', 'MG', 3135209),
    (p_conta, 'Capitão Enéas', 'MG', 3112703), (p_conta, 'Janaúba', 'MG', 3135100), (p_conta, 'Bocaiúva', 'MG', 3107307),
    (p_conta, 'Francisco Sá', 'MG', 3126703)
  on conflict (conta_id, ibge) do nothing;
end $$;
select public.prospeccao_padrao(id) from public.contas;

-- Grava o resultado de uma busca: CNPJ (ou CNES) é a chave; só atualiza os dados das fontes,
-- nunca status, contatos digitados, anotações nem histórico. Devolve {novos, atualizados}.
create or replace function public.prospeccao_gravar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c uuid := minha_conta(); r jsonb; novos int := 0; atual int := 0; ins boolean;
begin
  if c is null or not pode_alterar('orcamentos') then raise exception 'Sem permissão para alterar Orçamentos.'; end if;
  for r in select * from jsonb_array_elements(p) loop
    insert into prospects as x (conta_id, chave, cnpj, cnpj_raiz, matriz_filial, razao_social, nome_fantasia, situacao, situacao_data,
      cnae_principal, cnae_descricao, cnaes_secundarios, segmento, cidade, uf, ibge, logradouro, numero, complemento, bairro, cep,
      telefones_receita, email_receita, cnes_codigo, cnes_tipo, telefones_cnes, email_cnes, fontes, fonte_em)
    values (c, r->>'chave', r->>'cnpj', r->>'cnpj_raiz', r->>'matriz_filial', coalesce(nullif(r->>'razao_social',''), '(sem nome)'), nullif(r->>'nome_fantasia',''),
      r->>'situacao', nullif(r->>'situacao_data','')::date, nullif(r->>'cnae_principal','')::int, r->>'cnae_descricao',
      coalesce((select array_agg(v::int) from jsonb_array_elements_text(r->'cnaes_secundarios') v), '{}'),
      r->>'segmento', r->>'cidade', r->>'uf', nullif(r->>'ibge','')::int, r->>'logradouro', r->>'numero', r->>'complemento', r->>'bairro', r->>'cep',
      coalesce((select array_agg(v) from jsonb_array_elements_text(r->'telefones_receita') v), '{}'), nullif(r->>'email_receita',''),
      nullif(r->>'cnes_codigo',''), nullif(r->>'cnes_tipo','')::int,
      coalesce((select array_agg(v) from jsonb_array_elements_text(r->'telefones_cnes') v), '{}'), nullif(r->>'email_cnes',''),
      coalesce((select array_agg(v) from jsonb_array_elements_text(r->'fontes') v), '{}'), now())
    on conflict (conta_id, chave) do update set
      cnpj = excluded.cnpj, cnpj_raiz = excluded.cnpj_raiz, matriz_filial = excluded.matriz_filial,
      razao_social = excluded.razao_social, nome_fantasia = coalesce(excluded.nome_fantasia, x.nome_fantasia),
      situacao = coalesce(excluded.situacao, x.situacao), situacao_data = coalesce(excluded.situacao_data, x.situacao_data),
      cnae_principal = coalesce(excluded.cnae_principal, x.cnae_principal), cnae_descricao = coalesce(excluded.cnae_descricao, x.cnae_descricao),
      cnaes_secundarios = excluded.cnaes_secundarios, segmento = coalesce(x.segmento, excluded.segmento),
      cidade = excluded.cidade, uf = excluded.uf, ibge = excluded.ibge, logradouro = excluded.logradouro, numero = excluded.numero,
      complemento = excluded.complemento, bairro = excluded.bairro, cep = excluded.cep,
      telefones_receita = excluded.telefones_receita, email_receita = excluded.email_receita,
      cnes_codigo = coalesce(excluded.cnes_codigo, x.cnes_codigo), cnes_tipo = coalesce(excluded.cnes_tipo, x.cnes_tipo),
      telefones_cnes = case when excluded.cnes_codigo is not null then excluded.telefones_cnes else x.telefones_cnes end,
      email_cnes = case when excluded.cnes_codigo is not null then excluded.email_cnes else x.email_cnes end,
      fontes = (select array(select distinct unnest(x.fontes || excluded.fontes))), fonte_em = now()
    returning (xmax = 0) into ins;
    if ins then novos := novos + 1; else atual := atual + 1; end if;
  end loop;
  return jsonb_build_object('novos', novos, 'atualizados', atual);
end $$;
grant execute on function public.prospeccao_gravar(jsonb) to authenticated;
revoke execute on function public.prospeccao_padrao(uuid) from public, anon, authenticated;
