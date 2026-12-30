-- =====================================================================
-- LicitaPro · banco de dados
-- Equipe, radar de editais (PNCP), processos acompanhados, itens,
-- movimentações e configurações. Cada pessoa só acessa se o e-mail
-- estiver liberado na tabela "equipe".
-- =====================================================================

-- ---------- Equipe e papéis ----------
create table if not exists public.equipe (
  email text primary key check (email = lower(email)),
  nome text not null default '',
  papel text not null default 'equipe' check (papel in ('admin', 'equipe', 'acompanha')),
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.meu_papel()
returns text language sql stable security definer set search_path = public as $$
  select papel from equipe where email = lower(coalesce(auth.jwt()->>'email', '')) and ativo;
$$;
create or replace function public.is_equipe()
returns boolean language sql stable as $$ select public.meu_papel() is not null; $$;
create or replace function public.pode_editar()
returns boolean language sql stable as $$ select coalesce(public.meu_papel() in ('admin', 'equipe'), false); $$;
create or replace function public.is_admin()
returns boolean language sql stable as $$ select coalesce(public.meu_papel() = 'admin', false); $$;

-- ---------- Configuração (uma linha) ----------
create table if not exists public.config (
  id int primary key default 1 check (id = 1),
  empresa_nome text not null default '',
  empresa_cnpj text not null default '',
  uf text not null default 'MG',
  modalidades int[] not null default '{6,8}',
  telegram_chat_id text,
  telegram_ativo boolean not null default false,
  atualizado_em timestamptz not null default now()
);
insert into public.config (id) values (1) on conflict do nothing;

-- Segredos (chave dos robôs, token do Telegram): ninguém lê pelo app.
create table if not exists public.segredos (
  chave text primary key,
  valor text not null
);

-- ---------- Palavras-chave do radar ----------
create table if not exists public.palavras (
  id uuid primary key default gen_random_uuid(),
  termo text not null check (char_length(termo) between 2 and 60),
  tipo text not null default 'incluir' check (tipo in ('incluir', 'excluir')),
  created_at timestamptz not null default now(),
  unique (termo, tipo)
);

-- ---------- Radar: editais encontrados no PNCP ----------
create table if not exists public.editais (
  id uuid primary key default gen_random_uuid(),
  controle_pncp text not null unique,
  cnpj text not null,
  ano int not null,
  seq int not null,
  orgao text,
  unidade text,
  municipio text,
  uf text,
  modalidade_id int,
  modalidade text,
  numero text,
  processo_num text,
  objeto text,
  valor_estimado numeric(16,2),
  srp boolean,
  abertura_propostas timestamptz,
  encerramento_propostas timestamptz,
  publicado_em timestamptz,
  atualizado_pncp text,
  link_origem text,
  sistema text,
  portal text,
  situacao text,
  termos text[] not null default '{}',
  relevante boolean not null default false,
  status text not null default 'novo' check (status in ('novo', 'descartado', 'acompanhando')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists editais_radar_idx on public.editais (relevante, status, encerramento_propostas);
create index if not exists editais_pub_idx on public.editais (publicado_em desc);
create index if not exists editais_link_idx on public.editais (link_origem);

-- ---------- Processos acompanhados ----------
create table if not exists public.processos (
  id uuid primary key default gen_random_uuid(),
  edital_id uuid references public.editais(id) on delete set null,
  controle_pncp text unique,
  cnpj text,
  ano int,
  seq int,
  pcp_codigo int unique,
  pcp_path text,
  portal text not null default 'outro',
  link_origem text,
  orgao text,
  municipio text,
  numero text,
  objeto text,
  modalidade text,
  valor_estimado numeric(16,2),
  valor_homologado numeric(16,2),
  data_sessao timestamptz,
  prazo_impugnacao timestamptz,
  prazo_esclarecimento timestamptz,
  situacao_pncp text,
  situacao_portal text,
  etapa text not null default 'analise' check (etapa in ('analise', 'participar', 'proposta', 'disputa', 'habilitacao', 'ganhamos', 'perdemos', 'desistimos')),
  responsavel text references public.equipe(email) on delete set null on update cascade,
  pncp_atualizacao text,
  pcp_chat_ult text,
  lembrete_24h boolean not null default false,
  lembrete_1h boolean not null default false,
  lembrete_prazo boolean not null default false,
  ativo boolean not null default true,
  ultima_verificacao timestamptz,
  proxima_verificacao timestamptz not null default now(),
  erro text,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists processos_fila_idx on public.processos (ativo, proxima_verificacao);
create index if not exists processos_sessao_idx on public.processos (data_sessao);

-- ---------- Itens de cada processo ----------
create table if not exists public.itens (
  id uuid primary key default gen_random_uuid(),
  processo_id uuid not null references public.processos(id) on delete cascade,
  numero int not null,
  descricao text,
  quantidade numeric(16,4),
  unidade text,
  valor_ref numeric(16,4),
  situacao text,
  situacao_portal text,
  melhor_lance numeric(16,4),
  tem_resultado boolean not null default false,
  resultado_fornecedor text,
  resultado_valor numeric(16,4),
  participar boolean not null default false,
  custo numeric(16,4),
  frete numeric(16,4),
  impostos_pct numeric(6,2),
  margem_pct numeric(6,2),
  valor_minimo numeric(16,4),
  marca text,
  atualizado_em timestamptz not null default now(),
  unique (processo_id, numero)
);

-- ---------- Movimentações (linha do tempo) ----------
create table if not exists public.movimentacoes (
  id uuid primary key default gen_random_uuid(),
  processo_id uuid not null references public.processos(id) on delete cascade,
  fonte text not null check (fonte in ('pncp', 'portal', 'equipe', 'lembrete', 'sistema')),
  tipo text not null default 'info',
  titulo text not null,
  detalhe text,
  link text,
  autor text,
  ocorrido_em timestamptz not null default now(),
  importante boolean not null default false,
  historico boolean not null default false,
  chave text,
  created_at timestamptz not null default now(),
  unique (processo_id, chave)
);
create index if not exists mov_proc_idx on public.movimentacoes (processo_id, ocorrido_em desc);
create index if not exists mov_imp_idx on public.movimentacoes (importante, created_at desc);

-- Até quando cada pessoa já viu as movimentações de cada processo
create table if not exists public.vistos (
  email text not null,
  processo_id uuid not null references public.processos(id) on delete cascade,
  visto_em timestamptz not null default now(),
  primary key (email, processo_id)
);

-- ---------- Segurança por linha ----------
alter table public.equipe enable row level security;
alter table public.config enable row level security;
alter table public.segredos enable row level security;
alter table public.palavras enable row level security;
alter table public.editais enable row level security;
alter table public.processos enable row level security;
alter table public.itens enable row level security;
alter table public.movimentacoes enable row level security;
alter table public.vistos enable row level security;

revoke all on public.segredos from anon, authenticated;

drop policy if exists "ver equipe" on public.equipe;
create policy "ver equipe" on public.equipe for select to authenticated using (public.is_equipe());
drop policy if exists "admin gerencia equipe" on public.equipe;
create policy "admin gerencia equipe" on public.equipe for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "ver config" on public.config;
create policy "ver config" on public.config for select to authenticated using (public.is_equipe());
drop policy if exists "admin edita config" on public.config;
create policy "admin edita config" on public.config for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "ver palavras" on public.palavras;
create policy "ver palavras" on public.palavras for select to authenticated using (public.is_equipe());
drop policy if exists "editar palavras" on public.palavras;
create policy "editar palavras" on public.palavras for all to authenticated using (public.pode_editar()) with check (public.pode_editar());

drop policy if exists "ver editais" on public.editais;
create policy "ver editais" on public.editais for select to authenticated using (public.is_equipe());
drop policy if exists "marcar editais" on public.editais;
create policy "marcar editais" on public.editais for update to authenticated using (public.pode_editar()) with check (public.pode_editar());

drop policy if exists "ver processos" on public.processos;
create policy "ver processos" on public.processos for select to authenticated using (public.is_equipe());
drop policy if exists "editar processos" on public.processos;
create policy "editar processos" on public.processos for update to authenticated using (public.pode_editar()) with check (public.pode_editar());
drop policy if exists "apagar processos" on public.processos;
create policy "apagar processos" on public.processos for delete to authenticated using (public.pode_editar());

drop policy if exists "ver itens" on public.itens;
create policy "ver itens" on public.itens for select to authenticated using (public.is_equipe());
drop policy if exists "editar itens" on public.itens;
create policy "editar itens" on public.itens for update to authenticated using (public.pode_editar()) with check (public.pode_editar());

drop policy if exists "ver movimentacoes" on public.movimentacoes;
create policy "ver movimentacoes" on public.movimentacoes for select to authenticated using (public.is_equipe());
drop policy if exists "anotar" on public.movimentacoes;
create policy "anotar" on public.movimentacoes for insert to authenticated
  with check (public.is_equipe() and fonte = 'equipe' and autor = lower(auth.jwt()->>'email'));
drop policy if exists "apagar anotacao" on public.movimentacoes;
create policy "apagar anotacao" on public.movimentacoes for delete to authenticated
  using (fonte = 'equipe' and (autor = lower(auth.jwt()->>'email') or public.is_admin()));

drop policy if exists "meus vistos" on public.vistos;
create policy "meus vistos" on public.vistos for all to authenticated
  using (email = lower(auth.jwt()->>'email') and public.is_equipe())
  with check (email = lower(auth.jwt()->>'email') and public.is_equipe());

-- ---------- Funções chamadas pelo app ----------

-- Configura o aviso pelo Telegram (só administrador). O token nunca volta para o app.
create or replace function public.definir_telegram(p_token text, p_chat text, p_ativo boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Apenas o administrador pode configurar os avisos'; end if;
  if p_token is not null and length(trim(p_token)) > 0 then
    insert into segredos (chave, valor) values ('telegram_token', trim(p_token))
    on conflict (chave) do update set valor = excluded.valor;
  end if;
  update config set telegram_chat_id = nullif(trim(coalesce(p_chat, '')), ''), telegram_ativo = coalesce(p_ativo, false), atualizado_em = now() where id = 1;
end $$;

create or replace function public.telegram_configurado()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_equipe() and exists (select 1 from segredos where chave = 'telegram_token');
$$;

-- Contagem de movimentações não vistas por processo, para quem está logado.
create or replace function public.nao_vistas()
returns table (processo_id uuid, qtd bigint, importantes bigint)
language sql stable security definer set search_path = public as $$
  select m.processo_id, count(*), count(*) filter (where m.importante)
  from movimentacoes m
  left join vistos v on v.processo_id = m.processo_id and v.email = lower(auth.jwt()->>'email')
  where public.is_equipe() and not m.historico and m.created_at > coalesce(v.visto_em, '-infinity'::timestamptz)
  group by m.processo_id;
$$;

revoke execute on function public.definir_telegram(text, text, boolean) from public, anon;
revoke execute on function public.telegram_configurado() from public, anon;
revoke execute on function public.nao_vistas() from public, anon;
revoke execute on function public.meu_papel() from public, anon;
grant execute on function public.definir_telegram(text, text, boolean) to authenticated;
grant execute on function public.telegram_configurado() to authenticated;
grant execute on function public.nao_vistas() to authenticated;
grant execute on function public.meu_papel() to authenticated;

-- ---------- Tempo real ----------
do $$
begin
  begin alter publication supabase_realtime add table public.movimentacoes; exception when others then null; end;
  begin alter publication supabase_realtime add table public.processos; exception when others then null; end;
end $$;

-- ---------- Palavras-chave iniciais (produtos da empresa) ----------
insert into public.palavras (termo, tipo) values
  ('medicament', 'incluir'), ('farmac', 'incluir'), ('fitoterap', 'incluir'),
  ('odontolog', 'incluir'), ('dentari', 'incluir'), ('dentista', 'incluir'),
  ('hospitalar', 'incluir'), ('hospitalares', 'incluir'), ('medico hospitalar', 'incluir'),
  ('material medico', 'incluir'), ('materiais medicos', 'incluir'), ('insumos medicos', 'incluir'),
  ('equipamento medico', 'incluir'), ('equipamentos medicos', 'incluir'), ('equipamentos hospitalares', 'incluir'),
  ('material de enfermagem', 'incluir'), ('materiais de enfermagem', 'incluir'), ('curativo', 'incluir'),
  ('seringa', 'incluir'), ('agulha', 'incluir'), ('luvas de procedimento', 'incluir'),
  ('soro', 'incluir'), ('insumos de saude', 'incluir'), ('produtos para saude', 'incluir'),
  ('material de laboratorio', 'incluir'), ('reagente', 'incluir'), ('esteriliza', 'incluir'),
  ('fisioterap', 'incluir'), ('ortopedic', 'incluir'),
  ('cosmetic', 'incluir'), ('higiene pessoal', 'incluir'), ('produtos de higiene', 'incluir'),
  ('saneante', 'incluir'), ('material de limpeza', 'incluir'), ('materiais de limpeza', 'incluir'),
  ('produtos de limpeza', 'incluir'), ('descartave', 'incluir'),
  ('servicos de limpeza', 'excluir'), ('servico de limpeza', 'excluir'), ('limpeza urbana', 'excluir'),
  ('coleta de lixo', 'excluir'), ('limpeza de fossa', 'excluir'), ('plano de saude', 'excluir'),
  ('servicos medicos', 'excluir'), ('consultas medicas', 'excluir'), ('obra', 'excluir'),
  ('pavimentacao', 'excluir'), ('transporte escolar', 'excluir')
on conflict do nothing;

-- =====================================================================
-- Empresas (uma por CNPJ) e acessos aos portais
-- A senha de cada portal fica no cofre do Supabase (Vault), criptografada.
-- O app só grava; ninguém lê a senha pelo app.
-- =====================================================================
create table if not exists public.empresas (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(trim(nome)) between 2 and 120),
  cnpj text not null unique check (cnpj ~ '^\d{14}$'),
  apelidos text not null default '',
  ativa boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.acessos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  portal text not null check (portal in ('pcp','licitar','comprasgov','bll','licitacoes-e','mg','bnc','licitanet','outro')),
  usuario text not null check (char_length(trim(usuario)) between 1 and 160),
  senha_id uuid,
  observacao text,
  atualizado_em timestamptz not null default now(),
  atualizado_por text,
  unique (empresa_id, portal)
);
alter table public.processos add column if not exists empresa_id uuid references public.empresas(id) on delete set null;
alter table public.processos add column if not exists pncp_checado_em timestamptz;
create index if not exists processos_empresa_idx on public.processos (empresa_id);

-- ---------- Cotação por item e valor mínimo manual (migração itens_cotacao_piso_manual, 11/11/2026) ----------
-- O valor mínimo (valor_minimo = piso do robô) passa a ser digitado à mão; custo/frete/impostos/margem
-- ficam só como histórico. A planilha de cotação enviada preenche preço, marca, Anvisa e uma sugestão de piso.
alter table public.itens add column if not exists participacao text;
alter table public.itens add column if not exists preco_unit numeric(16,4);
alter table public.itens add column if not exists preco_total numeric(16,4);
alter table public.itens add column if not exists anvisa text;
alter table public.itens add column if not exists obs_exigencia text;
alter table public.itens add column if not exists obs text;
alter table public.itens add column if not exists piso_sugerido numeric(16,4);
alter table public.itens add column if not exists cotacao_em timestamptz;
alter table public.itens add column if not exists piso_por text;
alter table public.itens add column if not exists piso_em timestamptz;

alter table public.empresas enable row level security;
alter table public.acessos enable row level security;
drop policy if exists "ver empresas" on public.empresas;
create policy "ver empresas" on public.empresas for select to authenticated using (public.is_equipe());
drop policy if exists "admin gerencia empresas" on public.empresas;
create policy "admin gerencia empresas" on public.empresas for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.acessos from anon, authenticated;
grant select (id, empresa_id, portal, usuario, observacao, atualizado_em, atualizado_por) on public.acessos to authenticated;
drop policy if exists "ver acessos" on public.acessos;
create policy "ver acessos" on public.acessos for select to authenticated using (public.pode_editar());

create or replace function public.acessos_status()
returns table (id uuid, empresa_id uuid, portal text, usuario text, observacao text, atualizado_em timestamptz, atualizado_por text, tem_senha boolean)
language sql stable security definer set search_path = public as $$
  select a.id, a.empresa_id, a.portal, a.usuario, a.observacao, a.atualizado_em, a.atualizado_por, a.senha_id is not null
  from acessos a where public.pode_editar() order by a.portal;
$$;

create or replace function public.salvar_acesso(p_empresa uuid, p_portal text, p_usuario text, p_senha text, p_obs text)
returns uuid language plpgsql security definer set search_path = public, vault as $$
declare
  v_id uuid; v_senha uuid; v_email text := lower(coalesce(auth.jwt()->>'email', ''));
begin
  if not public.is_admin() then raise exception 'Apenas o administrador pode cadastrar acessos'; end if;
  if not exists (select 1 from empresas where id = p_empresa) then raise exception 'Empresa não encontrada'; end if;
  insert into acessos (empresa_id, portal, usuario, observacao, atualizado_em, atualizado_por)
  values (p_empresa, p_portal, trim(p_usuario), nullif(trim(coalesce(p_obs, '')), ''), now(), v_email)
  on conflict (empresa_id, portal) do update
    set usuario = excluded.usuario, observacao = excluded.observacao, atualizado_em = now(), atualizado_por = v_email
  returning id, senha_id into v_id, v_senha;
  if p_senha is not null and length(p_senha) > 0 then
    if v_senha is null then
      v_senha := vault.create_secret(p_senha, 'licitapro-acesso-' || v_id::text, 'Senha de portal (LicitaPro)');
      update acessos set senha_id = v_senha where id = v_id;
    else
      perform vault.update_secret(v_senha, p_senha);
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.remover_acesso(p_id uuid)
returns void language plpgsql security definer set search_path = public, vault as $$
declare v_senha uuid;
begin
  if not public.is_admin() then raise exception 'Apenas o administrador pode remover acessos'; end if;
  select senha_id into v_senha from acessos where id = p_id;
  delete from acessos where id = p_id;
  if v_senha is not null then delete from vault.secrets where id = v_senha; end if;
end $$;

revoke execute on function public.acessos_status() from public, anon;
revoke execute on function public.salvar_acesso(uuid, text, text, text, text) from public, anon;
revoke execute on function public.remover_acesso(uuid) from public, anon;
grant execute on function public.acessos_status() to authenticated;
grant execute on function public.salvar_acesso(uuid, text, text, text, text) to authenticated;
grant execute on function public.remover_acesso(uuid) to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.empresas; exception when others then null; end;
end $$;

-- =====================================================================
-- Puxar "Seus Processos" do Portal de Compras Públicas com o login da empresa
-- =====================================================================
alter table public.acessos add column if not exists sinc_em timestamptz;
alter table public.acessos add column if not exists sinc_ok boolean;
alter table public.acessos add column if not exists sinc_msg text;
grant select (sinc_em, sinc_ok, sinc_msg) on public.acessos to authenticated;

-- Senha decifrada: só o robô (service_role) consegue chamar.
create or replace function public.senha_acesso(p_id uuid)
returns text language sql stable security definer set search_path = public, vault as $$
  select ds.decrypted_secret from public.acessos a join vault.decrypted_secrets ds on ds.id = a.senha_id where a.id = p_id;
$$;
revoke execute on function public.senha_acesso(uuid) from public, anon, authenticated;
grant execute on function public.senha_acesso(uuid) to service_role;

drop function if exists public.acessos_status();
create function public.acessos_status()
returns table (id uuid, empresa_id uuid, portal text, usuario text, observacao text, atualizado_em timestamptz, atualizado_por text, tem_senha boolean, sinc_em timestamptz, sinc_ok boolean, sinc_msg text)
language sql stable security definer set search_path = public as $$
  select a.id, a.empresa_id, a.portal, a.usuario, a.observacao, a.atualizado_em, a.atualizado_por, a.senha_id is not null, a.sinc_em, a.sinc_ok, a.sinc_msg
  from acessos a where public.pode_editar() order by a.portal;
$$;
revoke execute on function public.acessos_status() from public, anon;
grant execute on function public.acessos_status() to authenticated;

-- Agendamentos (horário UTC): acompanhar a cada 2 min; radar de hora em hora; puxar processos 6h40 e 19h40 (Brasília).
-- select cron.schedule('licita-acompanhar', '*/2 * * * *', ...);
-- select cron.schedule('licita-radar', '7 * * * *', ...);
-- select cron.schedule('licita-sincronizar', '40 9,22 * * *', ...);

-- =====================================================================
-- Etapas automáticas, arrematante/vencedor por item e "Vamos participar"
-- =====================================================================
alter table public.processos add column if not exists etapa_auto boolean not null default true;
alter table public.processos add column if not exists etapa_motivo text;
alter table public.processos add column if not exists itens_checado_em timestamptz;
alter table public.processos add column if not exists chat_historico_ok boolean not null default false;
alter table public.processos add column if not exists favorito boolean not null default false;
alter table public.processos drop constraint if exists processos_etapa_check;
alter table public.processos add constraint processos_etapa_check
  check (etapa in ('analise','participar','proposta','disputa','habilitacao','ganhamos','perdemos','desistimos','encerrado'));
alter table public.itens add column if not exists arrematante text;
alter table public.itens add column if not exists arrematante_lance numeric(16,4);
alter table public.itens add column if not exists arrematante_em timestamptz;
alter table public.itens add column if not exists vencedor_portal text;
alter table public.itens add column if not exists nosso_arremata boolean not null default false;
alter table public.itens add column if not exists nosso_vence boolean not null default false;
-- O agendamento "licita-sincronizar" chama a função licita-sinc (Acesso Rápido do portal).

-- ===================== 2026-10-28: radar por estado/região/DDD, documentos, notificações =====================
-- (aplicado pela migração radar_regioes_docs_vistos; resumo)
-- municipios(ibge, nome, uf, mesorregiao, microrregiao, regiao_intermediaria, ddd, nome_norm) — IBGE + DDD
-- config.ufs text[]                         — estados lidos pelo radar
-- editais: municipio_ibge, ddd, regiao, documentos, itens, info, detalhe_em (+ trigger editais_local)
-- marcar_visto(uuid[])                      — marca notificações como lidas com o relógio do servidor
-- pedidos_sala(uuid, int) / resumo_acompanhando() — "o que estão pedindo" na sala, por processo
-- regioes_uf(text[])                        — regiões e DDDs dos estados do radar
-- limpar_descartados() + cron 'licita-limpar-descartados' (15 * * * *)
-- cron 'licita-radar' → função licita-radar?tarefa=radar ; 'licita-radar-docs' (27,47) → ?tarefa=documentos

-- ===================== 2026-11-04: etapas Lei 14.133 + pós-vitória, resultado, itens ganhos =====================
-- (migração etapas_lei14133_resultado_itens_ganhos; resumo)
-- processos.etapa: analise, participar, proposta, suspenso, disputa, julgamento, habilitacao, recurso,
--                  homologacao, ata, execucao, concluido   (+ etapa_antes, para voltar da suspensão)
-- processos.resultado: ganhamos, ganhamos_parte, perdemos, desistimos, cancelado (+ resultado_auto, resultado_motivo)
-- itens_ganhos: itens vencidos (base do controle de atas/contratos: qtd, preço, marca, ata, contrato,
--               vigência, empenhado, entregue). Trigger registrar_item_ganho em itens quando nosso_vence.
-- A função "licita" ficou só com acompanhar/cadastrar/verificar (radar → licita-radar; login → licita-sinc).

-- =====================================================================
-- Migração catalogo_markup_reequilibrio_permissoes (11/11/2026)
-- Permissões por usuário (só o dono administra), catálogo de produtos com custos,
-- markup mínimo e validade da proposta para o reequilíbrio.
-- O e-mail do dono NÃO fica aqui (repositório público): é gravado direto no banco,
-- em config.dono, com: update config set dono = '<e-mail do dono>' where id = 1;
-- =====================================================================
alter table public.config add column if not exists dono text;
alter table public.config add column if not exists markup_minimo numeric(6,2) not null default 20;
alter table public.equipe add column if not exists permissoes jsonb not null default '{}'::jsonb;
-- equipe.permissoes: { radar, processos, contratos, catalogo, custos, reequilibrio, robo, editar } (true/false).
-- Administrador (somente o dono) vê e altera tudo; os demais só o que estiver marcado.

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from equipe e, config c
    where c.id = 1 and e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo and e.papel = 'admin'
      and (c.dono is null or e.email = lower(c.dono))
  );
$$;

create or replace function public.tem_perm(p text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from equipe e
    where e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo
      and coalesce((e.permissoes->>p)::boolean, false)
  );
$$;

create or replace function public.pode_editar()
returns boolean language sql stable set search_path = public as $$
  select public.is_admin() or (coalesce(public.meu_papel() = 'equipe', false) and public.tem_perm('editar'));
$$;

create or replace function public.equipe_guarda()
returns trigger language plpgsql security definer set search_path = public as $$
declare d text;
begin
  select lower(dono) into d from config where id = 1;
  if new.papel = 'admin' and d is not null and lower(new.email) <> d then
    raise exception 'Somente o dono do sistema pode ser administrador';
  end if;
  if tg_op = 'UPDATE' and d is not null and lower(old.email) = d and (new.papel <> 'admin' or not new.ativo or lower(new.email) <> d) then
    raise exception 'O acesso do dono do sistema não pode ser alterado';
  end if;
  return new;
end $$;
drop trigger if exists equipe_guarda on public.equipe;
create trigger equipe_guarda before insert or update on public.equipe for each row execute function public.equipe_guarda();
revoke execute on function public.tem_perm(text) from public, anon;
grant execute on function public.tem_perm(text) to authenticated;

drop policy if exists "ver editais" on public.editais;
create policy "ver editais" on public.editais for select to authenticated using (public.is_equipe() and public.tem_perm('radar'));
drop policy if exists "ver processos" on public.processos;
create policy "ver processos" on public.processos for select to authenticated
  using (public.is_equipe() and (public.tem_perm('processos') or public.tem_perm('contratos') or public.tem_perm('reequilibrio')));
drop policy if exists "ver itens" on public.itens;
create policy "ver itens" on public.itens for select to authenticated
  using (public.is_equipe() and (public.tem_perm('processos') or public.tem_perm('reequilibrio') or public.tem_perm('catalogo')));
drop policy if exists "ver movimentacoes" on public.movimentacoes;
create policy "ver movimentacoes" on public.movimentacoes for select to authenticated using (public.is_equipe() and public.tem_perm('processos'));
drop policy if exists "ver itens ganhos" on public.itens_ganhos;
create policy "ver itens ganhos" on public.itens_ganhos for select to authenticated
  using (public.is_equipe() and (public.tem_perm('contratos') or public.tem_perm('processos') or public.tem_perm('reequilibrio') or public.tem_perm('catalogo')));
-- pedidos_sala e resumo_acompanhando: o filtro is_equipe() passou a ser (is_equipe() and tem_perm('processos')).

create table if not exists public.produtos (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(trim(nome)) between 1 and 200),
  unidade text,
  chaves text[] not null default '{}',
  custo_atual numeric(16,4), custo_marca text, custo_em timestamptz, custo_por text,
  obs text,
  criado_em timestamptz not null default now()
);
create index if not exists produtos_chaves_idx on public.produtos using gin (chaves);
create table if not exists public.produto_custos (
  id uuid primary key default gen_random_uuid(),
  produto_id uuid not null references public.produtos(id) on delete cascade,
  valor numeric(16,4) not null check (valor > 0),
  marca text, fornecedor text,
  anotado_em timestamptz not null default now(),
  anotado_por text
);
create index if not exists produto_custos_prod_idx on public.produto_custos (produto_id, anotado_em desc);
alter table public.itens add column if not exists produto_id uuid references public.produtos(id) on delete set null;
alter table public.itens_ganhos add column if not exists produto_id uuid references public.produtos(id) on delete set null;
alter table public.itens_ganhos add column if not exists custo_unit numeric(16,4);
create index if not exists itens_produto_idx on public.itens (produto_id);
create index if not exists itens_ganhos_produto_idx on public.itens_ganhos (produto_id);

create or replace function public.produto_custo_atual()
returns trigger language plpgsql security definer set search_path = public as $$
declare pid uuid := coalesce(new.produto_id, old.produto_id); u record;
begin
  select valor, marca, anotado_em, anotado_por into u from produto_custos where produto_id = pid order by anotado_em desc limit 1;
  update produtos set custo_atual = u.valor, custo_marca = u.marca, custo_em = u.anotado_em, custo_por = u.anotado_por where id = pid;
  return null;
end $$;
drop trigger if exists produto_custo_atual on public.produto_custos;
create trigger produto_custo_atual after insert or delete on public.produto_custos for each row execute function public.produto_custo_atual();

alter table public.produtos enable row level security;
alter table public.produto_custos enable row level security;
drop policy if exists "ver produtos" on public.produtos;
create policy "ver produtos" on public.produtos for select to authenticated
  using (public.is_equipe() and (public.tem_perm('catalogo') or public.tem_perm('reequilibrio') or public.tem_perm('custos')));
drop policy if exists "editar produtos" on public.produtos;
create policy "editar produtos" on public.produtos for all to authenticated
  using (public.pode_editar() and public.tem_perm('catalogo')) with check (public.pode_editar() and public.tem_perm('catalogo'));
drop policy if exists "ver custos" on public.produto_custos;
create policy "ver custos" on public.produto_custos for select to authenticated using (public.is_equipe() and public.tem_perm('custos'));
drop policy if exists "anotar custos" on public.produto_custos;
create policy "anotar custos" on public.produto_custos for insert to authenticated
  with check (public.pode_editar() and public.tem_perm('custos') and anotado_por = lower(auth.jwt()->>'email'));
drop policy if exists "apagar custos" on public.produto_custos;
create policy "apagar custos" on public.produto_custos for delete to authenticated using (public.pode_editar() and public.tem_perm('custos'));

-- Grava o agrupamento automático feito no app (não mexe em itens já agrupados).
-- p_grupos = [{ "chave", "nome", "unidade", "itens": [uuid], "ganhos": [uuid] }]
create or replace function public.aplicar_agrupamento(p_grupos jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare g jsonb; pid uuid; n int := 0;
begin
  if not (public.pode_editar() and public.tem_perm('catalogo')) then raise exception 'Sem permissão para o catálogo'; end if;
  for g in select * from jsonb_array_elements(p_grupos) loop
    select id into pid from produtos where chaves @> array[g->>'chave'] limit 1;
    if pid is null then
      insert into produtos (nome, unidade, chaves) values (left(g->>'nome', 200), g->>'unidade', array[g->>'chave']) returning id into pid;
      n := n + 1;
    end if;
    update itens set produto_id = pid where produto_id is null and id in (select (jsonb_array_elements_text(coalesce(g->'itens', '[]'::jsonb)))::uuid);
    update itens_ganhos set produto_id = pid where produto_id is null and id in (select (jsonb_array_elements_text(coalesce(g->'ganhos', '[]'::jsonb)))::uuid);
  end loop;
  return n;
end $$;

-- Junta produtos: itens, custos e chaves passam para p_para.
create or replace function public.juntar_produtos(p_para uuid, p_de uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.pode_editar() and public.tem_perm('catalogo')) then raise exception 'Sem permissão para o catálogo'; end if;
  p_de := array_remove(p_de, p_para);
  update itens set produto_id = p_para where produto_id = any(p_de);
  update itens_ganhos set produto_id = p_para where produto_id = any(p_de);
  update produto_custos set produto_id = p_para where produto_id = any(p_de);
  update produtos set chaves = (select array_agg(distinct c) from (select unnest(chaves) c from produtos where id = p_para or id = any(p_de)) s) where id = p_para;
  delete from produtos where id = any(p_de);
end $$;

-- Tira um item (ou item ganho) do produto e cria um produto só com ele.
create or replace function public.separar_item(p_item uuid, p_ganho uuid, p_nome text)
returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  if not (public.pode_editar() and public.tem_perm('catalogo')) then raise exception 'Sem permissão para o catálogo'; end if;
  insert into produtos (nome) values (left(coalesce(nullif(trim(p_nome), ''), 'Produto'), 200)) returning id into pid;
  if p_item is not null then update itens set produto_id = pid where id = p_item; end if;
  if p_ganho is not null then update itens_ganhos set produto_id = pid where id = p_ganho; end if;
  return pid;
end $$;
revoke execute on function public.aplicar_agrupamento(jsonb) from public, anon;
revoke execute on function public.juntar_produtos(uuid, uuid[]) from public, anon;
revoke execute on function public.separar_item(uuid, uuid, text) from public, anon;
grant execute on function public.aplicar_agrupamento(jsonb) to authenticated;
grant execute on function public.juntar_produtos(uuid, uuid[]) to authenticated;
grant execute on function public.separar_item(uuid, uuid, text) to authenticated;

alter table public.processos add column if not exists validade_dias int check (validade_dias between 1 and 730);
alter table public.processos add column if not exists validade_fonte text; -- 'edital' | 'manual' | 'nao_encontrada'
alter table public.processos add column if not exists validade_trecho text;
alter table public.processos add column if not exists validade_checada_em timestamptz;

-- =====================================================================
-- Migração contratos_manuais (11/11/2026)
-- Contratos, atas de registro de preços, empenhos, aditivos e apostilamentos
-- lançados à mão (fonte 'manual') ou trazidos do PNCP / e-mail.
-- =====================================================================
create table if not exists public.contratos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid references public.empresas(id) on delete set null,
  processo_id uuid references public.processos(id) on delete set null,
  pai_id uuid references public.contratos(id) on delete cascade, -- aditivo → contrato/ata original
  tipo text not null check (tipo in ('ata', 'contrato', 'empenho', 'aditivo', 'apostilamento')),
  aditivo_tipo text check (aditivo_tipo in ('prazo', 'valor', 'quantidade', 'reequilibrio', 'outro')),
  numero text,
  orgao text not null check (char_length(trim(orgao)) between 2 and 200),
  municipio text,
  pregao text,
  objeto text,
  data_assinatura date,
  vigencia_inicio date,
  vigencia_fim date,
  valor numeric(16,2),
  link text,
  fonte text not null default 'manual' check (fonte in ('manual', 'pncp', 'email')),
  pncp_controle text,
  obs text,
  criado_por text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check (tipo <> 'aditivo' or pai_id is not null),
  check (vigencia_fim is null or vigencia_inicio is null or vigencia_fim >= vigencia_inicio)
);
create index if not exists contratos_processo_idx on public.contratos (processo_id);
create index if not exists contratos_pai_idx on public.contratos (pai_id);
create index if not exists contratos_vig_idx on public.contratos (vigencia_fim);
create unique index if not exists contratos_pncp_idx on public.contratos (pncp_controle) where pncp_controle is not null;
alter table public.contratos enable row level security;
drop policy if exists "ver contratos" on public.contratos;
create policy "ver contratos" on public.contratos for select to authenticated
  using (public.is_equipe() and (public.tem_perm('contratos') or public.tem_perm('reequilibrio')));
drop policy if exists "lancar contratos" on public.contratos;
create policy "lancar contratos" on public.contratos for insert to authenticated
  with check (public.pode_editar() and public.tem_perm('contratos'));
drop policy if exists "editar contratos" on public.contratos;
create policy "editar contratos" on public.contratos for update to authenticated
  using (public.pode_editar() and public.tem_perm('contratos')) with check (public.pode_editar() and public.tem_perm('contratos'));
drop policy if exists "apagar contratos" on public.contratos;
create policy "apagar contratos" on public.contratos for delete to authenticated
  using (public.pode_editar() and public.tem_perm('contratos'));
create or replace function public.contratos_tocar() returns trigger language plpgsql as $$
begin new.atualizado_em := now(); return new; end $$;
drop trigger if exists contratos_tocar on public.contratos;
create trigger contratos_tocar before update on public.contratos for each row execute function public.contratos_tocar();

-- =====================================================================
-- Migração robo_lances_observar (13/11/2026)
-- Robô de lances local (pasta robo-lances, roda no computador da empresa).
-- Fase 1: SÓ OBSERVAR. robo_disputas.modo tem check (modo = 'observar'):
-- liberar lance real exige nova migração, com autorização do dono.
-- O robô fala com a função licita-robo (chave própria; no banco fica só o hash
-- em segredos.robo_lances_hash). Senha do portal: cofre → senha_acesso().
-- =====================================================================
-- robo_disputas (processo_id pk, ligado, modo='observar', parado, config jsonb, criado_por, ...)
-- robo_itens    (processo_id, numero, ativo, parado, estrategia cobrir|final|observar, lances_dados)
--               piso = itens.valor_minimo (digitado à mão; sem piso o robô não lança)
-- robo_eventos  (processo_id, numero, tipo decisao|erro|aviso|status|proposta|chat, acao, valor, motivo, dados)
-- robo_estado   ('pcp': versao, sinal_em, status, mensagem, maquina, parado_geral)
-- robo_pedidos  (processo_id, tipo 'proposta', status pendente|andamento|feito|erro, mensagem)
-- robo_arquivos (nome, conteudo, versao)  -- atualização automática do programa; só service_role
-- robo_capturas (processo_id, tipo, url, html) -- cópias de tela para calibrar o leitor; só service_role
-- RLS: ver = is_equipe() and tem_perm('robo'); ligar/criar = pode_editar() and tem_perm('robo');
--      parar (update parado/ativo/estrategia/config, parado_geral) = is_equipe() and tem_perm('robo').
--      authenticated não altera robo_disputas.modo (grant por coluna).


-- =====================================================================
-- Migração proposta_word (14/11/2026): proposta em Word (PROPOSTA / PROPOSTA AJUSTADA)
-- =====================================================================
-- Dados da empresa e do representante usados na proposta (dados pessoais: só quem edita vê; só o administrador altera)
create table if not exists public.empresa_proposta (
  empresa_id uuid primary key references public.empresas(id) on delete cascade,
  dados jsonb not null default '{}'::jsonb,   -- razao, razao_assinatura, cnpj, endereco, cidade, banco, representante, rg, cpf, cargo, email, validade_dias
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);
alter table public.empresa_proposta enable row level security;
create policy "ver dados da proposta" on public.empresa_proposta for select using (pode_editar());
create policy "admin altera dados da proposta" on public.empresa_proposta for all using (is_admin()) with check (is_admin());

-- Modelo Word da proposta (.docx em base64 com marcadores {{...}}); fica no banco, nunca no GitHub
create table if not exists public.modelos_documentos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  tipo text not null default 'proposta',
  nome text,
  arquivo text not null,
  atualizado_em timestamptz not null default now(),
  atualizado_por text,
  unique (empresa_id, tipo)
);
alter table public.modelos_documentos enable row level security;
create policy "ver modelos" on public.modelos_documentos for select using (pode_editar());
create policy "admin altera modelos" on public.modelos_documentos for all using (is_admin()) with check (is_admin());

-- Por processo: nº do processo licitatório (≠ nº do pregão) e opções da proposta ({"colunas": {"anvisa": bool, "obs": bool}})
alter table public.processos add column if not exists numero_processo text;
alter table public.processos add column if not exists proposta_opcoes jsonb not null default '{}'::jsonb;
-- Migração processos_srp_numero_processo (24/11/2026): registro de preços (PNCP/PCP) para a proposta em Word;
-- nº do processo, modalidade e SRP vêm do PNCP, do PCP ou da leitura do edital.
alter table public.processos add column if not exists srp boolean;

-- =====================================================================
-- Migração robo_arquivos_admin_publica (14/11/2026): o administrador publica versões novas do robô de lances
-- (o robô baixa sozinho pelo licita-robo "arquivos" quando versao_publicada > VERSAO dele)
-- =====================================================================
grant select, insert, update, delete on public.robo_arquivos to authenticated;
-- (substituída na migração protecao_dados: só a Auraxis publica)

-- =====================================================================
-- Migração resumo_propostas (14/11/2026): etapas "Proposta" e "Lances" (situação dos itens antes/durante a sessão)
-- =====================================================================
create or replace function public.resumo_propostas()
returns table (processo_id uuid, itens int, marcados int, cotados int, sem_marca int, com_piso int, total numeric)
language sql stable security invoker set search_path = public as $$
  select p.id,
    count(i.id)::int,
    count(i.id) filter (where i.participar)::int,
    count(i.id) filter (where i.participar and i.preco_unit is not null)::int,
    count(i.id) filter (where i.participar and i.preco_unit is not null and coalesce(i.marca, '') = '')::int,
    count(i.id) filter (where i.participar and i.valor_minimo is not null)::int,
    coalesce(sum(coalesce(i.preco_total, i.preco_unit * i.quantidade)) filter (where i.participar and i.preco_unit is not null), 0)
  from processos p
  left join itens i on i.processo_id = p.id
  where p.ativo and p.etapa in ('analise', 'participar', 'proposta', 'suspenso', 'disputa')
  group by p.id;
$$;
grant execute on function public.resumo_propostas() to authenticated;
-- =====================================================================
-- Migração ordens_fornecimento (14/11/2026) · etapa "Demandas"
-- Ordens de fornecimento por ata/contrato (itens vencidos de um processo).
-- itens_ganhos.quantidade_entregue = soma das ordens (trigger ordem_itens_saldo);
-- saldo = quantidade - quantidade_entregue (o Reequilíbrio usa o mesmo saldo).
-- =====================================================================
create table if not exists public.ordens_fornecimento (
  id uuid primary key default gen_random_uuid(),
  processo_id uuid not null references public.processos(id) on delete cascade,
  empresa_id uuid references public.empresas(id) on delete set null,
  numero text not null check (char_length(trim(numero)) between 1 and 60),
  data date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  lancado_em timestamptz not null default now(),
  lancado_por text default lower(auth.jwt()->>'email'),
  obs text
);
create index if not exists ordens_proc_idx on public.ordens_fornecimento (processo_id, lancado_em desc);
create table if not exists public.ordem_itens (
  id uuid primary key default gen_random_uuid(),
  ordem_id uuid not null references public.ordens_fornecimento(id) on delete cascade,
  ganho_id uuid not null references public.itens_ganhos(id) on delete cascade,
  quantidade numeric(16,4) not null check (quantidade > 0),
  unique (ordem_id, ganho_id)
);
create index if not exists ordem_itens_ganho_idx on public.ordem_itens (ganho_id);
-- function ordem_itens_saldo() (security definer): recalcula itens_ganhos.quantidade_entregue do item afetado
-- trigger ordem_itens_saldo after insert or update or delete on ordem_itens
-- RLS: ver = is_equipe() and tem_perm('contratos'); lançar/apagar = pode_editar() and tem_perm('contratos')
-- =====================================================================
-- Migração unificar_produto_palavras (14/11/2026) · Produtos por palavras-chave
-- unificar_produto(p_nome, p_chave, p_unidade, p_itens uuid[], p_ganhos uuid[]) returns uuid
--   p_chave = 'REGRA:PALAVRAS|SEM:…|TAM:M|EMB:EMB-CX' (gravada em produtos.chaves; itens novos que
--   batem com a regra entram sozinhos no produto, pelo agrupamento do app em src/produtos.js).
--   Acha/cria o produto da regra, move os itens escolhidos, leva os custos dos produtos que
--   ficaram vazios e apaga esses produtos vazios. Permissão: pode_editar() and tem_perm('catalogo').
-- =====================================================================
-- =====================================================================
-- Migrações documentos_edital + edital_resumo (14/11/2026) · aba "📑 Edital" do processo
-- Função licita-edital (verify_jwt true): devolve o texto do edital (baixado do PCP/PNCP ou arquivo enviado).
-- O app (src/documentosEdital.js) acha pontos de atenção e documentos exigidos, com trecho de origem;
-- o usuário revisa e grava.
-- =====================================================================
alter table public.processos add column if not exists documentos_edital jsonb;   -- [{nome,categoria,item,validade,status,obs,trecho,confirmar}] → aba Documentos da planilha
alter table public.processos add column if not exists documentos_lidos_em timestamptz;
alter table public.processos add column if not exists edital_resumo jsonb;       -- {arquivo,paginas,parcial,pontos:[{grupo,titulo,valor,item,pagina,trecho}],faltou:[]}
-- =====================================================================
-- CONTAS (14/11/2026): cada empresa cliente isolada, login por NOME + senha (igual ao LojaPro)
-- Migrações: contas_1_tabelas_e_conta_id, contas_2_funcoes, contas_3_regras (texto completo abaixo).
-- - contas (codigo único, nome, logo, ativa, robo_hash) e auraxis_admins (quem cria contas; o dono atual foi
--   copiado de config.dono, sem e-mail neste arquivo).
-- - conta_id em todas as tabelas da conta; dados que já existiam foram para a conta 'mirafarma'.
-- - Regra restritiva "so a minha conta" em todas elas: conta_id = minha_conta().
-- - Filhos herdam a conta do pai (gatilho a_conta / conta_do_pai); processos pela empresa ou edital (processos_conta).
-- - config, robo_estado e radar_categorias passaram a ter uma linha (ou cópia) por conta.
-- - Login por nome: e-mail interno <nome>.<codigo>@contas.licitapro.invalid, criado pela função licita-contas
--   (equipe.login, equipe.trocar_senha, equipe.uid). RPCs: conta_publica, meu_acesso, senha_criada,
--   criar_conta_dados e uid_por_email (só serviço). Telegram: segredos 'telegram_token:<conta_id>'.
-- =====================================================================
-- =====================================================================
-- Contas (empresas clientes) — cada cliente isolado, como as lojas do LojaPro
-- Parte 1: tabelas novas, conta_id em tudo (dados atuais → conta "mirafarma"), chaves únicas por conta
-- =====================================================================
create table if not exists public.contas (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique check (codigo ~ '^[a-z0-9]{3,30}$'),
  nome text not null check (char_length(trim(nome)) between 2 and 120),
  cidade text,
  uf text,
  logo text,
  ativa boolean not null default true,
  robo_hash text,
  criado_em timestamptz not null default now(),
  criado_por text
);
alter table public.contas enable row level security;

-- Administradores Auraxis (quem instala e cria as contas). Só a função licita-contas lê.
create table if not exists public.auraxis_admins (
  email text primary key check (email = lower(email)),
  criado_em timestamptz not null default now()
);
alter table public.auraxis_admins enable row level security;

insert into public.contas (codigo, nome, uf, criado_por) values ('mirafarma', 'Mirafarma', 'MG', 'migração')
on conflict (codigo) do nothing;
-- o dono atual vira administrador Auraxis (e-mail vem do banco, não do código)
insert into public.auraxis_admins (email) select lower(dono) from public.config where dono is not null on conflict do nothing;
-- chave do robô de lances passa para a conta
update public.contas set robo_hash = (select valor from public.segredos where chave = 'robo_lances_hash') where codigo = 'mirafarma';

-- equipe: login por nome dentro da conta
alter table public.equipe add column if not exists login text;
alter table public.equipe add column if not exists trocar_senha boolean not null default false;
alter table public.equipe add column if not exists uid uuid;

do $$
declare
  c uuid := (select id from public.contas where codigo = 'mirafarma');
  t text;
begin
  foreach t in array array[
    'equipe','config','empresas','acessos','empresa_proposta','modelos_documentos','palavras','radar_categorias','editais',
    'processos','itens','movimentacoes','itens_ganhos','contratos','ordens_fornecimento','ordem_itens','produtos','produto_custos',
    'robo_estado','robo_disputas','robo_itens','robo_eventos','robo_pedidos','robo_capturas']
  loop
    execute format('alter table public.%I add column if not exists conta_id uuid references public.contas(id) on delete cascade', t);
    execute format('alter table public.%I disable trigger user', t);
    execute format('update public.%I set conta_id = %L where conta_id is null', t, c);
    execute format('alter table public.%I enable trigger user', t);
    execute format('alter table public.%I alter column conta_id set not null', t);
    execute format('create index if not exists %I on public.%I (conta_id)', t || '_conta_idx', t);
  end loop;
end $$;

-- chaves únicas passam a valer dentro de cada conta
alter table public.config drop constraint if exists config_pkey;
alter table public.config drop constraint if exists config_id_check;
alter table public.config add primary key (conta_id);

alter table public.robo_estado drop constraint if exists robo_estado_pkey;
alter table public.robo_estado add primary key (conta_id, id);

alter table public.radar_categorias drop constraint if exists radar_categorias_pkey;
alter table public.radar_categorias add primary key (conta_id, id);

alter table public.editais drop constraint if exists editais_controle_pncp_key;
alter table public.editais add constraint editais_conta_controle_key unique (conta_id, controle_pncp);

alter table public.processos drop constraint if exists processos_controle_pncp_key;
alter table public.processos drop constraint if exists processos_pcp_codigo_key;
alter table public.processos add constraint processos_conta_controle_key unique (conta_id, controle_pncp);
alter table public.processos add constraint processos_conta_pcp_key unique (conta_id, pcp_codigo);

alter table public.palavras drop constraint if exists palavras_termo_tipo_key;
alter table public.palavras add constraint palavras_conta_termo_tipo_key unique (conta_id, termo, tipo);

alter table public.empresas drop constraint if exists empresas_cnpj_key;
alter table public.empresas add constraint empresas_conta_cnpj_key unique (conta_id, cnpj);

drop index if exists public.contratos_pncp_idx;
create unique index if not exists contratos_pncp_idx on public.contratos (conta_id, pncp_controle) where pncp_controle is not null;

create unique index if not exists equipe_conta_login_idx on public.equipe (conta_id, login) where login is not null;

-- telegram passa a ser por conta (hoje não há token gravado; se houver, vai para a Mirafarma)
update public.segredos set chave = 'telegram_token:' || (select id from public.contas where codigo = 'mirafarma') where chave = 'telegram_token';

-- =====================================================================
-- Contas · Parte 2: quem sou eu (conta), permissões dentro da conta, preenchimento automático da conta
-- =====================================================================
create or replace function public.minha_conta()
returns uuid language sql stable security definer set search_path = public as $$
  select e.conta_id from equipe e join contas c on c.id = e.conta_id and c.ativa
  where e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo;
$$;

create or replace function public.meu_papel()
returns text language sql stable security definer set search_path = public as $$
  select e.papel from equipe e join contas c on c.id = e.conta_id and c.ativa
  where e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo;
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from equipe e join contas k on k.id = e.conta_id and k.ativa
    left join config c on c.conta_id = e.conta_id
    where e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo and e.papel = 'admin'
      and (c.dono is null or e.email = lower(c.dono))
  );
$$;

create or replace function public.tem_perm(p text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from equipe e join contas k on k.id = e.conta_id and k.ativa
    where e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo
      and coalesce((e.permissoes->>p)::boolean, false)
  );
$$;

create or replace function public.is_auraxis()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from auraxis_admins where email = lower(coalesce(auth.jwt()->>'email', '')));
$$;

-- o dono de cada conta (config.dono) é o único administrador dela
create or replace function public.equipe_guarda()
returns trigger language plpgsql security definer set search_path = public as $$
declare d text;
begin
  select lower(dono) into d from config where conta_id = new.conta_id;
  if new.papel = 'admin' and d is not null and lower(new.email) <> d then
    raise exception 'Somente o dono do sistema pode ser administrador';
  end if;
  if tg_op = 'UPDATE' and d is not null and lower(old.email) = d and (new.papel <> 'admin' or not new.ativo or lower(new.email) <> d) then
    raise exception 'O acesso do dono do sistema não pode ser alterado';
  end if;
  if tg_op = 'UPDATE' and new.conta_id is distinct from old.conta_id then
    raise exception 'Não é possível mudar a pessoa de conta';
  end if;
  return new;
end $$;

-- Filhos herdam a conta do pai (processo, empresa, produto, ordem). Assim as funções na nuvem
-- não precisam informar a conta, e ninguém pendura um item no processo de outra conta.
create or replace function public.conta_do_pai()
returns trigger language plpgsql security definer set search_path = public as $$
declare v uuid; pid text := to_jsonb(new)->>tg_argv[1];
begin
  if pid is not null then
    execute format('select conta_id from public.%I where id = $1', tg_argv[0]) into v using pid::uuid;
    if v is not null then new.conta_id := v; end if;
  end if;
  if new.conta_id is null then new.conta_id := public.minha_conta(); end if;
  return new;
end $$;

do $$
declare r record;
begin
  for r in select * from (values
    ('itens','processos','processo_id'), ('movimentacoes','processos','processo_id'), ('itens_ganhos','processos','processo_id'),
    ('contratos','processos','processo_id'), ('ordens_fornecimento','processos','processo_id'),
    ('robo_disputas','processos','processo_id'), ('robo_itens','processos','processo_id'), ('robo_eventos','processos','processo_id'),
    ('robo_pedidos','processos','processo_id'), ('robo_capturas','processos','processo_id'),
    ('ordem_itens','ordens_fornecimento','ordem_id'), ('produto_custos','produtos','produto_id'),
    ('acessos','empresas','empresa_id'), ('empresa_proposta','empresas','empresa_id'), ('modelos_documentos','empresas','empresa_id')
  ) v(t, pai, col) loop
    execute format('drop trigger if exists a_conta on public.%I', r.t);
    execute format('create trigger a_conta before insert or update of %I on public.%I for each row execute function public.conta_do_pai(%L, %L)', r.col, r.t, r.pai, r.col);
  end loop;
end $$;

-- Processo: conta de quem cadastra; pela função na nuvem, a da empresa ou a do edital
create or replace function public.processos_conta()
returns trigger language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if new.conta_id is null and new.empresa_id is not null then select conta_id into new.conta_id from empresas where id = new.empresa_id; end if;
  if new.conta_id is null and new.edital_id is not null then select conta_id into new.conta_id from editais where id = new.edital_id; end if;
  if new.empresa_id is not null then
    select conta_id into v from empresas where id = new.empresa_id;
    if v is distinct from new.conta_id then raise exception 'Empresa de outra conta'; end if;
  end if;
  if new.edital_id is not null then
    select conta_id into v from editais where id = new.edital_id;
    if v is distinct from new.conta_id then raise exception 'Edital de outra conta'; end if;
  end if;
  return new;
end $$;
drop trigger if exists a_conta on public.processos;
create trigger a_conta before insert or update of conta_id, empresa_id, edital_id on public.processos for each row execute function public.processos_conta();

-- Raízes: a conta de quem grava (no app); as funções na nuvem informam a conta
do $$
declare t text;
begin
  foreach t in array array['equipe','config','empresas','palavras','radar_categorias','editais','processos','produtos','robo_estado',
    'itens','movimentacoes','itens_ganhos','contratos','ordens_fornecimento','ordem_itens','produto_custos','robo_disputas','robo_itens',
    'robo_eventos','robo_pedidos','robo_capturas','acessos','empresa_proposta','modelos_documentos']
  loop
    execute format('alter table public.%I alter column conta_id set default public.minha_conta()', t);
  end loop;
end $$;

-- Classificação do radar: categorias e palavras da conta do edital
create or replace function public.editais_classificar()
returns trigger language plpgsql set search_path = public as $$
declare
  o text := lp_norm(new.objeto);
  bate text[];
begin
  select coalesce(array_agg(distinct c.id), '{}'), coalesce(array_agg(distinct t), '{}')
    into new.categorias, bate
    from radar_categorias c, unnest(c.termos) t
   where c.conta_id = new.conta_id and c.ativa and position(' ' || t in o) > 0;
  bate := bate || coalesce(array(select p.termo from palavras p where p.conta_id = new.conta_id and p.tipo = 'incluir' and position(rtrim(lp_norm(p.termo)) in o) > 0), '{}');
  new.termos := array(select distinct x from unnest(bate) x order by 1);
  new.relevante := cardinality(new.termos) > 0 and not exists (
    select 1 from palavras p
     where p.conta_id = new.conta_id and p.tipo = 'excluir' and position(rtrim(lp_norm(p.termo)) in o) > 0
       and not exists (select 1 from unnest(new.categorias) cid, radar_categorias c, unnest(c.termos) t
                        where c.conta_id = new.conta_id and c.id = cid and position(' ' || t in o) > 0
                          and (position(trim(lp_norm(p.termo)) in t) > 0 or position(t in trim(lp_norm(p.termo))) > 0))
  );
  return new;
end $$;

-- ---------- RPCs que passam por cima das regras: agora limitadas à conta ----------
create or replace function public.acessos_status()
returns table(id uuid, empresa_id uuid, portal text, usuario text, observacao text, atualizado_em timestamptz, atualizado_por text, tem_senha boolean, sinc_em timestamptz, sinc_ok boolean, sinc_msg text, hist_em timestamptz, hist_msg text)
language sql stable security definer set search_path = public as $$
  select a.id, a.empresa_id, a.portal, a.usuario, a.observacao, a.atualizado_em, a.atualizado_por, a.senha_id is not null, a.sinc_em, a.sinc_ok, a.sinc_msg, a.hist_em, a.hist_msg
  from acessos a where public.pode_editar() and a.conta_id = public.minha_conta() order by a.portal;
$$;

create or replace function public.aplicar_agrupamento(p_grupos jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare g jsonb; pid uuid; n int := 0; c uuid := public.minha_conta();
begin
  if not (public.pode_editar() and public.tem_perm('catalogo')) then raise exception 'Sem permissão para o catálogo'; end if;
  for g in select * from jsonb_array_elements(p_grupos) loop
    select id into pid from produtos where conta_id = c and chaves @> array[g->>'chave'] limit 1;
    if pid is null then
      insert into produtos (conta_id, nome, unidade, chaves) values (c, left(g->>'nome', 200), g->>'unidade', array[g->>'chave']) returning id into pid;
      n := n + 1;
    end if;
    update itens set produto_id = pid where conta_id = c and produto_id is null and id in (select (jsonb_array_elements_text(coalesce(g->'itens', '[]'::jsonb)))::uuid);
    update itens_ganhos set produto_id = pid where conta_id = c and produto_id is null and id in (select (jsonb_array_elements_text(coalesce(g->'ganhos', '[]'::jsonb)))::uuid);
  end loop;
  return n;
end $$;

create or replace function public.definir_telegram(p_token text, p_chat text, p_ativo boolean)
returns void language plpgsql security definer set search_path = public as $$
declare c uuid := public.minha_conta();
begin
  if not public.is_admin() or c is null then raise exception 'Apenas o administrador pode configurar os avisos'; end if;
  if p_token is not null and length(trim(p_token)) > 0 then
    insert into segredos (chave, valor) values ('telegram_token:' || c, trim(p_token))
    on conflict (chave) do update set valor = excluded.valor;
  end if;
  update config set telegram_chat_id = nullif(trim(coalesce(p_chat, '')), ''), telegram_ativo = coalesce(p_ativo, false), atualizado_em = now() where conta_id = c;
end $$;

create or replace function public.telegram_configurado()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_equipe() and exists (select 1 from segredos where chave = 'telegram_token:' || public.minha_conta());
$$;

create or replace function public.juntar_produtos(p_para uuid, p_de uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare c uuid := public.minha_conta();
begin
  if not (public.pode_editar() and public.tem_perm('catalogo')) then raise exception 'Sem permissão para o catálogo'; end if;
  p_de := array_remove(p_de, p_para);
  if exists (select 1 from produtos where (id = p_para or id = any(p_de)) and conta_id is distinct from c) then raise exception 'Produto de outra conta'; end if;
  update itens set produto_id = p_para where conta_id = c and produto_id = any(p_de);
  update itens_ganhos set produto_id = p_para where conta_id = c and produto_id = any(p_de);
  update produto_custos set produto_id = p_para where conta_id = c and produto_id = any(p_de);
  update produtos set chaves = (select array_agg(distinct x) from (select unnest(chaves) x from produtos where conta_id = c and (id = p_para or id = any(p_de))) s) where id = p_para and conta_id = c;
  delete from produtos where conta_id = c and id = any(p_de);
end $$;

create or replace function public.marcar_visto(p_ids uuid[] default null)
returns void language sql security definer set search_path = public as $$
  insert into vistos (email, processo_id, visto_em)
  select lower(auth.jwt()->>'email'), p.id, now()
  from processos p
  where public.is_equipe() and p.conta_id = public.minha_conta() and (p_ids is null or p.id = any(p_ids))
  on conflict (email, processo_id) do update set visto_em = now();
$$;

create or replace function public.nao_vistas()
returns table(processo_id uuid, qtd bigint, importantes bigint)
language sql stable security definer set search_path = public as $$
  select m.processo_id, count(*), count(*) filter (where m.importante)
  from movimentacoes m
  left join vistos v on v.processo_id = m.processo_id and v.email = lower(auth.jwt()->>'email')
  where public.is_equipe() and m.conta_id = public.minha_conta() and not m.historico and m.created_at > coalesce(v.visto_em, '-infinity'::timestamptz)
  group by m.processo_id;
$$;

create or replace function public.pedidos_sala(p_id uuid default null, p_dias integer default 30)
returns table(processo_id uuid, mov_id uuid, ocorrido_em timestamptz, autor text, texto text, para_nos boolean, itens_citados integer[])
language sql stable security definer set search_path = public as $$
  with nossos as (
    select pr.id, coalesce(array_agg(i.numero) filter (where i.participar or i.nosso_arremata or i.nosso_vence), '{}') nums,
      array_remove(array[upper(unaccent(e.nome))] || coalesce(string_to_array(upper(unaccent(e.apelidos)), ','), '{}')
        || (select coalesce(array_agg(upper(unaccent(x.nome))), '{}') from empresas x where pr.empresa_id is null and x.conta_id = pr.conta_id), null) nomes
    from processos pr left join itens i on i.processo_id = pr.id left join empresas e on e.id = pr.empresa_id
    where (public.is_equipe() and public.tem_perm('processos')) and pr.conta_id = public.minha_conta() and (p_id is null or pr.id = p_id)
    group by pr.id, pr.conta_id, pr.empresa_id, e.nome, e.apelidos
  ), msgs as (
    select m.processo_id, m.id, m.ocorrido_em, m.autor, m.detalhe,
      array(select distinct (x[1])::int from regexp_matches(m.detalhe, 'ite(?:m|ns)\s*(?:n[º°o.]*\s*)?0*(\d{1,4})', 'gi') x) cit
    from movimentacoes m
    where m.tipo = 'chat' and m.conta_id = public.minha_conta() and m.ocorrido_em > now() - make_interval(days => p_dias)
      and (p_id is null or m.processo_id = p_id)
      and coalesce(m.autor,'') !~* '^F\.'
      and m.detalhe !~* '(tem como novo arrematante|foi habilitado e declarado vencedor|foi aberto para lances|foi encerrado|proposta readequada do item .* foi anexada)'
      and m.detalhe ~* '(solicit|envi[ae]|anex|convoc|dilig|apresent|readequ|prazo|regulariz|esclarec|amostra|cat[aá]logo|ficha t[eé]cnica|laudo|registro|declara|habilita|inabilit|desclassific|recus|documenta|negocia|contraproposta|melhor oferta|valor de refer)'
  )
  select ms.processo_id, ms.id, ms.ocorrido_em, ms.autor, ms.detalhe,
    (ms.cit && n.nums) or exists (select 1 from unnest(n.nomes) nm where length(trim(nm)) > 3 and upper(unaccent(ms.detalhe)) like '%' || trim(nm) || '%'),
    ms.cit
  from msgs ms join nossos n on n.id = ms.processo_id
  order by ms.ocorrido_em desc;
$$;

create or replace function public.reclassificar_editais()
returns integer language plpgsql security definer set search_path = public as $$
declare n int; c uuid := public.minha_conta();
begin
  update editais set objeto = objeto where (c is null or conta_id = c) and (encerramento_propostas is null or encerramento_propostas >= now() - interval '1 day');
  select count(*) into n from editais where (c is null or conta_id = c) and relevante and status = 'novo' and encerramento_propostas >= now();
  return n;
end $$;

create or replace function public.remover_acesso(p_id uuid)
returns void language plpgsql security definer set search_path = public, vault as $$
declare v_senha uuid;
begin
  if not public.is_admin() then raise exception 'Apenas o administrador pode remover acessos'; end if;
  select senha_id into v_senha from acessos where id = p_id and conta_id = public.minha_conta();
  if not found then raise exception 'Acesso não encontrado'; end if;
  delete from acessos where id = p_id;
  if v_senha is not null then delete from vault.secrets where id = v_senha; end if;
end $$;

create or replace function public.resumo_acompanhando()
returns table(processo_id uuid, itens_nossos integer, arrematando integer, vencendo integer, pedidos_nossos integer, ultimo_pedido text, ultimo_pedido_em timestamptz)
language sql stable security definer set search_path = public as $$
  with it as (
    select i.processo_id,
      count(*) filter (where i.participar or i.nosso_arremata or i.nosso_vence)::int a,
      count(*) filter (where i.nosso_arremata)::int b,
      count(*) filter (where i.nosso_vence)::int c
    from itens i where (public.is_equipe() and public.tem_perm('processos')) and i.conta_id = public.minha_conta() group by 1
  ), pd as (
    select distinct on (s.processo_id) s.processo_id, s.texto, s.ocorrido_em,
      count(*) over (partition by s.processo_id)::int n
    from public.pedidos_sala(null, 30) s where s.para_nos
    order by s.processo_id, s.ocorrido_em desc
  )
  select p.id, coalesce(it.a,0), coalesce(it.b,0), coalesce(it.c,0), coalesce(pd.n,0), pd.texto, pd.ocorrido_em
  from processos p left join it on it.processo_id = p.id left join pd on pd.processo_id = p.id
  where (public.is_equipe() and public.tem_perm('processos')) and p.conta_id = public.minha_conta();
$$;

create or replace function public.salvar_acesso(p_empresa uuid, p_portal text, p_usuario text, p_senha text, p_obs text)
returns uuid language plpgsql security definer set search_path = public, vault as $$
declare
  v_id uuid; v_senha uuid; v_email text := lower(coalesce(auth.jwt()->>'email', ''));
begin
  if not public.is_admin() then raise exception 'Apenas o administrador pode cadastrar acessos'; end if;
  if not exists (select 1 from empresas where id = p_empresa and conta_id = public.minha_conta()) then raise exception 'Empresa não encontrada'; end if;
  insert into acessos (empresa_id, portal, usuario, observacao, atualizado_em, atualizado_por)
  values (p_empresa, p_portal, trim(p_usuario), nullif(trim(coalesce(p_obs, '')), ''), now(), v_email)
  on conflict (empresa_id, portal) do update
    set usuario = excluded.usuario, observacao = excluded.observacao, atualizado_em = now(), atualizado_por = v_email
  returning id, senha_id into v_id, v_senha;
  if p_senha is not null and length(p_senha) > 0 then
    if v_senha is null then
      v_senha := vault.create_secret(p_senha, 'licitapro-acesso-' || v_id::text, 'Senha de portal (LicitaPro)');
      update acessos set senha_id = v_senha where id = v_id;
    else
      perform vault.update_secret(v_senha, p_senha);
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.salvar_categorias(p_ids text[])
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not pode_editar() then raise exception 'Seu perfil não pode mudar as categorias.'; end if;
  update radar_categorias set ativa = (id = any(p_ids)) where conta_id = public.minha_conta();
  return reclassificar_editais();
end $$;

create or replace function public.separar_item(p_item uuid, p_ganho uuid, p_nome text)
returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; c uuid := public.minha_conta();
begin
  if not (public.pode_editar() and public.tem_perm('catalogo')) then raise exception 'Sem permissão para o catálogo'; end if;
  insert into produtos (conta_id, nome) values (c, left(coalesce(nullif(trim(p_nome), ''), 'Produto'), 200)) returning id into pid;
  if p_item is not null then update itens set produto_id = pid where id = p_item and conta_id = c; end if;
  if p_ganho is not null then update itens_ganhos set produto_id = pid where id = p_ganho and conta_id = c; end if;
  return pid;
end $$;

create or replace function public.unificar_produto(p_nome text, p_chave text, p_unidade text, p_itens uuid[], p_ganhos uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; velhos uuid[]; u record; c uuid := public.minha_conta();
begin
  if not (public.pode_editar() and public.tem_perm('catalogo')) then raise exception 'Sem permissão para o catálogo'; end if;
  if p_chave is null or p_chave not like 'REGRA:%' then raise exception 'Regra inválida'; end if;
  p_itens := coalesce(p_itens, '{}'); p_ganhos := coalesce(p_ganhos, '{}');
  if cardinality(p_itens) + cardinality(p_ganhos) = 0 then raise exception 'Nenhum item escolhido'; end if;
  select id into pid from produtos where conta_id = c and chaves @> array[p_chave] limit 1;
  if pid is null then
    insert into produtos (conta_id, nome, unidade, chaves) values (c, left(coalesce(nullif(trim(p_nome), ''), 'Produto'), 200), p_unidade, array[p_chave]) returning id into pid;
  else
    update produtos set nome = left(coalesce(nullif(trim(p_nome), ''), nome), 200) where id = pid;
  end if;
  select array_agg(distinct x) into velhos from (
    select produto_id x from itens where conta_id = c and id = any(p_itens) and produto_id is not null and produto_id <> pid
    union select produto_id from itens_ganhos where conta_id = c and id = any(p_ganhos) and produto_id is not null and produto_id <> pid) s;
  update itens set produto_id = pid where conta_id = c and id = any(p_itens);
  update itens_ganhos set produto_id = pid where conta_id = c and id = any(p_ganhos);
  if velhos is not null then
    update produto_custos set produto_id = pid where conta_id = c and produto_id = any(velhos)
      and not exists (select 1 from itens where produto_id = produto_custos.produto_id)
      and not exists (select 1 from itens_ganhos where produto_id = produto_custos.produto_id);
    delete from produtos p where p.conta_id = c and p.id = any(velhos)
      and not exists (select 1 from itens where produto_id = p.id)
      and not exists (select 1 from itens_ganhos where produto_id = p.id)
      and not exists (select 1 from produtos q where q.id = p.id and exists (select 1 from unnest(q.chaves) x where x like 'REGRA:%'));
  end if;
  select valor, marca, anotado_em, anotado_por into u from produto_custos where produto_id = pid order by anotado_em desc limit 1;
  if found then update produtos set custo_atual = u.valor, custo_marca = u.marca, custo_em = u.anotado_em, custo_por = u.anotado_por where id = pid; end if;
  return pid;
end $$;

-- ---------- Novas: entrada por nome, primeiro acesso e criação de conta ----------
-- Tela de entrada: nome e logo da conta pelo código (sem login)
create or replace function public.conta_publica(p_codigo text)
returns table(codigo text, nome text, logo text)
language sql stable security definer set search_path = public as $$
  select c.codigo, c.nome, c.logo from contas c where c.codigo = lower(trim(p_codigo)) and c.ativa;
$$;

-- Quem sou eu: perfil, conta, se precisa criar a senha, se é administrador Auraxis
create or replace function public.meu_acesso()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'papel', public.meu_papel(),
    'auraxis', public.is_auraxis(),
    'trocar_senha', coalesce((select e.trocar_senha from equipe e where e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo), false),
    'nome', (select e.nome from equipe e where e.email = lower(coalesce(auth.jwt()->>'email', ''))),
    'conta', (select jsonb_build_object('id', c.id, 'codigo', c.codigo, 'nome', c.nome, 'logo', c.logo) from contas c where c.id = public.minha_conta())
  );
$$;

-- A pessoa criou a própria senha (primeiro acesso ou depois de senha provisória)
create or replace function public.senha_criada()
returns void language sql security definer set search_path = public as $$
  update equipe set trocar_senha = false where email = lower(coalesce(auth.jwt()->>'email', ''));
$$;

-- Conta nova: configuração e categorias do radar (todas desmarcadas), copiadas da primeira conta
-- + segmentos e cidades padrão da Prospecção (prospeccao_padrao, definida mais abaixo; plpgsql resolve na hora da chamada)
create or replace function public.criar_conta_dados(p_conta uuid)
returns void language plpgsql security definer set search_path = public as $$
declare modelo uuid := (select id from contas where id <> p_conta order by criado_em limit 1);
begin
  insert into config (conta_id, id) values (p_conta, 1) on conflict (conta_id) do nothing;
  insert into radar_categorias (conta_id, id, grupo, nome, ordem, termos, ativa)
  select p_conta, id, grupo, nome, ordem, termos, false from radar_categorias where conta_id = modelo
  on conflict do nothing;
  perform prospeccao_padrao(p_conta);  -- migração criar_conta_prospeccao_padrao (09/12/2026): segmentos e cidades da Prospecção
end $$;

create or replace function public.uid_por_email(p_email text)
returns uuid language sql stable security definer set search_path = public, auth as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1;
$$;

-- Quem pode chamar cada função
revoke execute on function public.conta_do_pai() from public, anon, authenticated;
revoke execute on function public.processos_conta() from public, anon, authenticated;
revoke execute on function public.criar_conta_dados(uuid) from public, anon, authenticated;
revoke execute on function public.uid_por_email(text) from public, anon, authenticated;
grant execute on function public.criar_conta_dados(uuid) to service_role;
grant execute on function public.uid_por_email(text) to service_role;
revoke execute on function public.minha_conta() from public, anon;
grant execute on function public.minha_conta() to authenticated;
revoke execute on function public.is_auraxis() from public, anon;
grant execute on function public.is_auraxis() to authenticated;
revoke execute on function public.meu_acesso() from public, anon;
grant execute on function public.meu_acesso() to authenticated;
revoke execute on function public.senha_criada() from public, anon;
grant execute on function public.senha_criada() to authenticated;
grant execute on function public.conta_publica(text) to anon, authenticated;
grant execute on function public.minha_conta() to service_role;

-- =====================================================================
-- Contas · Parte 3: regra de isolamento (restritiva) em todas as tabelas da conta
-- As regras antigas continuam dizendo QUEM pode o quê; esta acrescenta "só na sua conta".
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['equipe','config','empresas','acessos','empresa_proposta','modelos_documentos','palavras','radar_categorias','editais',
    'processos','itens','movimentacoes','itens_ganhos','contratos','ordens_fornecimento','ordem_itens','produtos','produto_custos',
    'robo_estado','robo_disputas','robo_itens','robo_eventos','robo_pedidos','robo_capturas']
  loop
    execute format('drop policy if exists "so a minha conta" on public.%I', t);
    execute format('create policy "so a minha conta" on public.%I as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()))', t);
  end loop;
end $$;

-- contas: cada um vê só a sua (o robo_hash nunca sai do banco)
drop policy if exists "ver minha conta" on public.contas;
create policy "ver minha conta" on public.contas for select to authenticated using (id = (select public.minha_conta()));
revoke all on public.contas from anon, authenticated;
grant select (id, codigo, nome, cidade, uf, logo, ativa, criado_em) on public.contas to authenticated;
revoke all on public.auraxis_admins from anon, authenticated;

-- vistos e notificações: só de processos da própria conta
drop policy if exists "meus vistos" on public.vistos;
create policy "meus vistos" on public.vistos for all to authenticated
  using (email = lower(auth.jwt()->>'email') and public.is_equipe())
  with check (email = lower(auth.jwt()->>'email') and public.is_equipe() and exists (select 1 from public.processos p where p.id = processo_id));

-- =====================================================================
-- Permissões só pela Auraxis (15/11/2026): perfil e permissões das pessoas só o administrador Auraxis muda
-- (painel Auraxis → tabela de permissões, ação pessoa_permissoes da licita-contas). O administrador da conta
-- cadastra pessoas (sempre "acompanha"), dá senha provisória e bloqueia. Novas chaves: proposta, demandas,
-- agenda (sem valor gravado valem as de processos/contratos, ver temPerm em src/util.js).
-- =====================================================================
create or replace function public.equipe_guarda()
returns trigger language plpgsql security definer set search_path = public as $$
declare d text;
begin
  select lower(dono) into d from config where conta_id = new.conta_id;
  if new.papel = 'admin' and d is not null and lower(new.email) <> d then
    raise exception 'Somente o dono do sistema pode ser administrador';
  end if;
  if tg_op = 'UPDATE' and d is not null and lower(old.email) = d and (new.papel <> 'admin' or not new.ativo or lower(new.email) <> d) then
    raise exception 'O acesso do dono do sistema não pode ser alterado';
  end if;
  if tg_op = 'UPDATE' and new.conta_id is distinct from old.conta_id then
    raise exception 'Não é possível mudar a pessoa de conta';
  end if;
  if coalesce(auth.jwt()->>'role', '') = 'authenticated' and not public.is_auraxis()
     and (tg_op = 'INSERT' or new.papel is distinct from old.papel or new.permissoes is distinct from old.permissoes) then
    raise exception 'Só o administrador Auraxis muda perfil e permissões';
  end if;
  return new;
end $$;

-- =====================================================================
-- Velocidade das regras de acesso (15/11/2026, autorizado pelo dono): as funções de permissão não dependem
-- da linha; embrulhadas em (select …) o Postgres calcula uma vez por consulta (antes: 1,3 s por mil linhas,
-- e a aba Produtos passava do tempo limite). Quem vê o quê não mudou. Migração "regras_rapidas_initplan":
-- =====================================================================
do $$
declare r record; q text; w text; re1 text := '\m(is_equipe|pode_editar|is_admin|meu_papel|is_auraxis)\(\)'; re2 text := '\mtem_perm\((''[a-z_]+''::text)\)';
begin
  for r in select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public'
    and coalesce(qual,'') || ' ' || coalesce(with_check,'') ~ '\m(is_equipe|tem_perm|pode_editar|is_admin|meu_papel|is_auraxis)\('
  loop
    q := r.qual; w := r.with_check;
    if q is not null then q := regexp_replace(regexp_replace(q, re1, '(select public.\1())', 'g'), re2, '(select public.tem_perm(\1))', 'g'); end if;
    if w is not null then w := regexp_replace(regexp_replace(w, re1, '(select public.\1())', 'g'), re2, '(select public.tem_perm(\1))', 'g'); end if;
    if q is not null and w is not null then
      execute format('alter policy %I on public.%I using (%s) with check (%s)', r.policyname, r.tablename, q, w);
    elsif q is not null then
      execute format('alter policy %I on public.%I using (%s)', r.policyname, r.tablename, q);
    else
      execute format('alter policy %I on public.%I with check (%s)', r.policyname, r.tablename, w);
    end if;
  end loop;
end $$;
-- Regra nova de acesso: use sempre (select public.tem_perm('x')) / (select public.is_equipe()), nunca a função solta.
-- =====================================================================
-- Conferir juntados (15/11/2026): depois de juntar, o produto fica "a conferir" até alguém ler todas as
-- descrições (Produtos → Unificar produtos → 🔍 Conferir juntados) e clicar "Está certo".
-- juntar_produtos e unificar_produto marcam juntado_em = now() e limpam conferido_em (migração produtos_conferir_juntados).
-- =====================================================================
alter table public.produtos add column if not exists juntado_em timestamptz, add column if not exists conferido_em timestamptz, add column if not exists conferido_por text;
-- (corpo completo de juntar_produtos e unificar_produto: iguais aos acima + "update produtos set juntado_em = now(), conferido_em = null, conferido_por = null where id = <produto final>")
-- Migração separar_grupo_produto (15/11/2026): separa um grupo de descrições (itens/itens ganhos) de um produto misturado em um produto novo.
create or replace function public.separar_grupo(p_itens uuid[], p_ganhos uuid[], p_nome text)
returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; c uuid := public.minha_conta();
begin
  if not (public.pode_editar() and public.tem_perm('catalogo')) then raise exception 'Sem permissão para o catálogo'; end if;
  p_itens := coalesce(p_itens, '{}'); p_ganhos := coalesce(p_ganhos, '{}');
  if cardinality(p_itens) + cardinality(p_ganhos) = 0 then raise exception 'Nenhum item escolhido'; end if;
  insert into produtos (conta_id, nome) values (c, left(coalesce(nullif(trim(p_nome), ''), 'Produto'), 200)) returning id into pid;
  update itens set produto_id = pid where conta_id = c and id = any(p_itens);
  update itens_ganhos set produto_id = pid where conta_id = c and id = any(p_ganhos);
  return pid;
end $$;
revoke execute on function public.separar_grupo(uuid[], uuid[], text) from public, anon;
grant execute on function public.separar_grupo(uuid[], uuid[], text) to authenticated;

-- Migração permissoes_ver_alterar (17/11/2026)
-- Perfil passa a ser só Administrador ou Usuário (papel 'equipe'); "acompanha" deixa de existir.
-- Cada área tem duas permissões: ver (<area>) e alterar (<area>_alterar). A antiga "editar" (geral) sai.

-- 1) Converte quem já existe: alterar = (perfil equipe e "editar" marcado) e área visível; herança pai explícita
with base as (
  select e.email,
         e.permissoes p,
         (e.papel = 'equipe' and coalesce((e.permissoes->>'editar')::boolean, false)) ed
  from equipe e where e.papel <> 'admin'
), v as (
  select email, ed,
    coalesce((p->>'radar')::boolean, false) radar,
    coalesce((p->>'processos')::boolean, false) processos,
    coalesce((p->>'proposta')::boolean, coalesce((p->>'processos')::boolean, false)) proposta,
    coalesce((p->>'robo')::boolean, false) robo,
    coalesce((p->>'contratos')::boolean, false) contratos,
    coalesce((p->>'demandas')::boolean, coalesce((p->>'contratos')::boolean, false)) demandas,
    coalesce((p->>'reequilibrio')::boolean, false) reequilibrio,
    coalesce((p->>'agenda')::boolean, coalesce((p->>'processos')::boolean, false)) agenda,
    coalesce((p->>'catalogo')::boolean, false) catalogo,
    coalesce((p->>'custos')::boolean, false) custos
  from base
)
update equipe e set papel = 'equipe', permissoes = jsonb_build_object(
  'radar', v.radar, 'radar_alterar', v.radar and v.ed,
  'processos', v.processos, 'processos_alterar', v.processos and v.ed,
  'proposta', v.proposta, 'proposta_alterar', v.proposta and v.ed,
  'robo', v.robo, 'robo_alterar', v.robo and v.ed,
  'contratos', v.contratos, 'contratos_alterar', v.contratos and v.ed,
  'demandas', v.demandas, 'demandas_alterar', v.demandas and v.ed,
  'reequilibrio', v.reequilibrio, 'reequilibrio_alterar', v.reequilibrio and v.ed,
  'agenda', v.agenda,
  'catalogo', v.catalogo, 'catalogo_alterar', v.catalogo and v.ed,
  'custos', v.custos, 'custos_alterar', v.custos and v.ed)
from v where v.email = e.email;

alter table public.equipe drop constraint if exists equipe_papel_check;
alter table public.equipe add constraint equipe_papel_check check (papel = any (array['admin','equipe']));
alter table public.equipe alter column papel set default 'equipe';

-- 2) Funções
create or replace function public.pode_alterar(a text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or (public.is_equipe() and public.tem_perm(a) and public.tem_perm(a || '_alterar'));
$$;
grant execute on function public.pode_alterar(text) to authenticated;

-- pode_editar() = altera alguma área (usado em acessos e telas gerais)
create or replace function public.pode_editar() returns boolean
language sql stable set search_path to 'public' as $$
  select public.is_admin() or exists (
    select 1 from equipe e join contas k on k.id = e.conta_id and k.ativa, jsonb_each_text(e.permissoes) x
    where e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo
      and x.key like '%\_alterar' and x.value = 'true');
$$;

-- 3) Regras das tabelas: cada uma pela sua área
drop policy if exists "apagar contratos" on contratos;
create policy "apagar contratos" on contratos for delete using ((select public.pode_alterar('contratos')));
drop policy if exists "lancar contratos" on contratos;
create policy "lancar contratos" on contratos for insert with check ((select public.pode_alterar('contratos')));
drop policy if exists "editar contratos" on contratos;
create policy "editar contratos" on contratos for update using ((select public.pode_alterar('contratos'))) with check ((select public.pode_alterar('contratos')));

drop policy if exists "marcar editais" on editais;
create policy "marcar editais" on editais for update using ((select public.pode_alterar('radar'))) with check ((select public.pode_alterar('radar')));

drop policy if exists "ver dados da proposta" on empresa_proposta;
create policy "ver dados da proposta" on empresa_proposta for select using ((select public.pode_alterar('proposta')) or (select public.pode_alterar('processos')));
drop policy if exists "ver modelos" on modelos_documentos;
create policy "ver modelos" on modelos_documentos for select using ((select public.pode_alterar('proposta')) or (select public.pode_alterar('processos')));

drop policy if exists "editar itens" on itens;
create policy "editar itens" on itens for update
  using ((select public.pode_alterar('processos')) or (select public.pode_alterar('proposta')) or (select public.pode_alterar('robo')) or (select public.pode_alterar('catalogo')))
  with check ((select public.pode_alterar('processos')) or (select public.pode_alterar('proposta')) or (select public.pode_alterar('robo')) or (select public.pode_alterar('catalogo')));

drop policy if exists "apagar itens ganhos" on itens_ganhos;
create policy "apagar itens ganhos" on itens_ganhos for delete using ((select public.pode_alterar('processos')) or (select public.pode_alterar('contratos')));
drop policy if exists "incluir itens ganhos" on itens_ganhos;
create policy "incluir itens ganhos" on itens_ganhos for insert with check ((select public.pode_alterar('processos')) or (select public.pode_alterar('contratos')));
drop policy if exists "editar itens ganhos" on itens_ganhos;
create policy "editar itens ganhos" on itens_ganhos for update
  using ((select public.pode_alterar('processos')) or (select public.pode_alterar('contratos')) or (select public.pode_alterar('demandas')) or (select public.pode_alterar('reequilibrio')) or (select public.pode_alterar('catalogo')))
  with check ((select public.pode_alterar('processos')) or (select public.pode_alterar('contratos')) or (select public.pode_alterar('demandas')) or (select public.pode_alterar('reequilibrio')) or (select public.pode_alterar('catalogo')));

drop policy if exists "lancar itens da ordem" on ordem_itens;
create policy "lancar itens da ordem" on ordem_itens for all using ((select public.pode_alterar('demandas'))) with check ((select public.pode_alterar('demandas')));
drop policy if exists "lancar ordens" on ordens_fornecimento;
create policy "lancar ordens" on ordens_fornecimento for all using ((select public.pode_alterar('demandas'))) with check ((select public.pode_alterar('demandas')));
-- ver ordens: também quem tem Compras sem Contratos
drop policy if exists "ver ordens" on ordens_fornecimento;
create policy "ver ordens" on ordens_fornecimento for select using ((select public.is_equipe()) and ((select public.tem_perm('contratos')) or (select public.tem_perm('demandas'))));
drop policy if exists "ver itens da ordem" on ordem_itens;
create policy "ver itens da ordem" on ordem_itens for select using ((select public.is_equipe()) and ((select public.tem_perm('contratos')) or (select public.tem_perm('demandas'))));

drop policy if exists "editar palavras" on palavras;
create policy "editar palavras" on palavras for all using ((select public.pode_alterar('radar'))) with check ((select public.pode_alterar('radar')));

drop policy if exists "apagar processos" on processos;
create policy "apagar processos" on processos for delete using ((select public.pode_alterar('processos')));
drop policy if exists "editar processos" on processos;
create policy "editar processos" on processos for update
  using ((select public.pode_alterar('processos')) or (select public.pode_alterar('proposta')) or (select public.pode_alterar('contratos')) or (select public.pode_alterar('reequilibrio')) or (select public.pode_alterar('robo')))
  with check ((select public.pode_alterar('processos')) or (select public.pode_alterar('proposta')) or (select public.pode_alterar('contratos')) or (select public.pode_alterar('reequilibrio')) or (select public.pode_alterar('robo')));

drop policy if exists "apagar custos" on produto_custos;
create policy "apagar custos" on produto_custos for delete using ((select public.pode_alterar('custos')));
drop policy if exists "anotar custos" on produto_custos;
create policy "anotar custos" on produto_custos for insert with check ((select public.pode_alterar('custos')) and anotado_por = lower(auth.jwt()->>'email'));

drop policy if exists "editar produtos" on produtos;
create policy "editar produtos" on produtos for all using ((select public.pode_alterar('catalogo')) or (select public.pode_alterar('custos'))) with check ((select public.pode_alterar('catalogo')) or (select public.pode_alterar('custos')));

drop policy if exists "robo tirar disputas" on robo_disputas;
create policy "robo tirar disputas" on robo_disputas for delete using ((select public.pode_alterar('robo')));
drop policy if exists "robo ligar disputas" on robo_disputas;
create policy "robo ligar disputas" on robo_disputas for insert with check ((select public.pode_alterar('robo')));
drop policy if exists "robo criar itens" on robo_itens;
create policy "robo criar itens" on robo_itens for insert with check ((select public.pode_alterar('robo')));
drop policy if exists "robo criar pedidos" on robo_pedidos;
create policy "robo criar pedidos" on robo_pedidos for insert with check ((select public.pode_alterar('robo')));

-- 4) Funções que conferiam "editar" geral passam a conferir a área
do $$
declare f record; d text;
begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('aplicar_agrupamento','separar_item','juntar_produtos','unificar_produto','separar_grupo') loop
    d := replace(pg_get_functiondef(f.oid), '(public.pode_editar() and public.tem_perm(''catalogo''))', 'public.pode_alterar(''catalogo'')');
    if position('pode_alterar(''catalogo'')' in d) = 0 then raise exception 'função % sem o trecho esperado', f.oid::regproc; end if;
    execute d;
  end loop;
  d := replace(pg_get_functiondef('public.salvar_categorias'::regproc), 'if not pode_editar() then', 'if not public.pode_alterar(''radar'') then');
  if position('pode_alterar(''radar'')' in d) = 0 then raise exception 'salvar_categorias sem o trecho esperado'; end if;
  execute d;
end $$;

-- =====================================================================
-- Migração orcamentos_estoque (17/11/2026) · Orçamentos de venda (clientes particulares)
-- e saldo de estoque vindo do PDV.
-- - produtos ganha código do sistema (PDV), código planilha (P0000, fixo), marca, categoria e saldo.
--   origem: 'licitacao' (agrupamento das licitações, como antes), 'planilha' (Sistema_Orcamentos.xlsm), 'pdv' (importação).
-- - Custo continua só em produto_custos (histórico); produto_custo_atual mantém produtos.custo_atual.
-- - Números (P0000 e nº do orçamento) saem de uma sequência por conta, travada no banco.
-- - Área de permissão nova: orcamentos (Ver) e orcamentos_alterar (Altera).
-- =====================================================================

-- 1) Sequências por conta
create table if not exists public.sequencias (
  conta_id uuid not null references public.contas(id) on delete cascade,
  nome text not null,
  ultimo bigint not null default 0,
  primary key (conta_id, nome)
);
alter table public.sequencias enable row level security; -- sem regras: só as funções do banco mexem

create or replace function public.proximo_numero(c uuid, n text)
returns bigint language sql volatile security definer set search_path = public as $$
  insert into sequencias (conta_id, nome, ultimo) values (c, n, 1)
  on conflict (conta_id, nome) do update set ultimo = sequencias.ultimo + 1
  returning ultimo;
$$;
revoke execute on function public.proximo_numero(uuid, text) from public, anon, authenticated;

-- 2) Produtos: campos do PDV / planilha
alter table public.produtos
  add column if not exists codigo text,
  add column if not exists codigo_planilha text,
  add column if not exists marca text,
  add column if not exists categoria text,
  add column if not exists saldo numeric(16,3),
  add column if not exists saldo_em timestamptz,
  add column if not exists origem text not null default 'licitacao',
  add column if not exists importacao_id uuid,
  add column if not exists importado_em timestamptz;
alter table public.produtos drop constraint if exists produtos_origem_check;
alter table public.produtos add constraint produtos_origem_check check (origem in ('licitacao','planilha','pdv'));
create unique index if not exists produtos_conta_codigo_idx on public.produtos (conta_id, codigo) where codigo is not null;
create unique index if not exists produtos_conta_cp_idx on public.produtos (conta_id, codigo_planilha) where codigo_planilha is not null;
create index if not exists produtos_origem_idx on public.produtos (conta_id, origem);

-- Código planilha automático: item sem código do sistema, ou criado pela importação do PDV
create or replace function public.produtos_codigo_planilha()
returns trigger language plpgsql security definer set search_path = public as $$
declare n bigint;
begin
  if new.codigo is not null then new.codigo := nullif(trim(new.codigo), ''); end if;
  if new.codigo_planilha is not null then new.codigo_planilha := upper(nullif(trim(new.codigo_planilha), '')); end if;
  if new.conta_id is null then new.conta_id := public.minha_conta(); end if;
  if new.codigo_planilha ~ '^P\d{1,9}$' then
    -- código planilha que já veio pronto (planilha antiga): a sequência passa a contar depois dele
    n := substr(new.codigo_planilha, 2)::bigint;
    insert into sequencias (conta_id, nome, ultimo) values (new.conta_id, 'codigo_planilha', n)
    on conflict (conta_id, nome) do update set ultimo = greatest(sequencias.ultimo, excluded.ultimo);
  elsif new.origem in ('planilha','pdv') and new.codigo_planilha is null and (new.codigo is null or new.origem = 'pdv') then
    new.codigo_planilha := 'P' || lpad(public.proximo_numero(new.conta_id, 'codigo_planilha')::text, 4, '0');
  end if;
  return new;
end $$;
drop trigger if exists b_codigo_planilha on public.produtos;
create trigger b_codigo_planilha before insert on public.produtos for each row execute function public.produtos_codigo_planilha();

-- 3) Configuração dos orçamentos (markup, vendedores, condições, cabeçalho da Via do Cliente)
create table if not exists public.orcamentos_config (
  conta_id uuid primary key default public.minha_conta() references public.contas(id) on delete cascade,
  dados jsonb not null default '{}'::jsonb,
  alterado_em timestamptz not null default now(),
  alterado_por text
);

-- 4) Clientes
create table if not exists public.clientes (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  codigo integer,
  nome text not null check (char_length(trim(nome)) between 1 and 200),
  cnpj_cpf text, endereco text, telefone text, email text, obs text,
  criado_em timestamptz not null default now()
);
create unique index if not exists clientes_conta_codigo_idx on public.clientes (conta_id, codigo);
create or replace function public.clientes_codigo()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.conta_id is null then new.conta_id := public.minha_conta(); end if;
  if new.codigo is null then new.codigo := public.proximo_numero(new.conta_id, 'cliente'); end if;
  return new;
end $$;
drop trigger if exists b_codigo on public.clientes;
create trigger b_codigo before insert on public.clientes for each row execute function public.clientes_codigo();

-- 5) Orçamentos e itens (itens guardam os valores do momento)
create table if not exists public.orcamentos (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  numero integer not null,
  data date not null default (now() at time zone 'America/Sao_Paulo')::date,
  cliente_id uuid references public.clientes(id) on delete set null,
  cliente_nome text not null,
  cliente_doc text,
  vendedor text not null,
  condicao text,
  validade_dias integer not null default 7 check (validade_dias between 0 and 365),
  status text not null default 'Em Aberto' check (status in ('Em Aberto','Aprovado','Recusado')),
  data_resposta date,
  obs text,
  total numeric(14,2) not null default 0,
  markup numeric(8,4),
  criado_por text, criado_em timestamptz not null default now(),
  alterado_por text, alterado_em timestamptz,
  unique (conta_id, numero)
);
create index if not exists orcamentos_conta_data_idx on public.orcamentos (conta_id, numero desc);

create table if not exists public.orcamento_itens (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  orcamento_id uuid not null references public.orcamentos(id) on delete cascade,
  ordem integer not null,
  produto_id uuid references public.produtos(id) on delete set null,
  codigo text, descricao text not null, unidade text, marca text,
  qtd numeric(14,3) not null check (qtd > 0),
  custo numeric(16,4),
  valor_unit numeric(14,2) not null,
  preco_manual boolean not null default false,
  total numeric(14,2) not null
);
create index if not exists orcamento_itens_orc_idx on public.orcamento_itens (orcamento_id, ordem);
create index if not exists orcamento_itens_prod_idx on public.orcamento_itens (produto_id);

-- 6) Histórico das importações de estoque (com o que estava antes, para desfazer)
create table if not exists public.estoque_importacoes (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  em timestamptz not null default now(),
  por text,
  arquivo text,
  tipo text,
  lidas integer not null default 0,
  alteradas integer not null default 0,
  criadas integer not null default 0,
  ignoradas integer not null default 0,
  zeradas integer not null default 0,
  resumo jsonb not null default '{}'::jsonb,
  anteriores jsonb not null default '[]'::jsonb,
  custos_ids uuid[] not null default '{}',
  desfeita_em timestamptz, desfeita_por text
);
create index if not exists estoque_imp_conta_idx on public.estoque_importacoes (conta_id, em desc);

-- 7) Isolamento por conta + regras por área
do $$
declare t text;
begin
  foreach t in array array['orcamentos_config','clientes','orcamentos','orcamento_itens','estoque_importacoes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "so a minha conta" on public.%I', t);
    execute format('create policy "so a minha conta" on public.%I as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()))', t);
    execute format('drop policy if exists "ver" on public.%I', t);
    execute format('create policy "ver" on public.%I for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm(''orcamentos'')))', t);
  end loop;
end $$;
drop trigger if exists a_conta on public.orcamento_itens;
create trigger a_conta before insert or update of orcamento_id on public.orcamento_itens for each row execute function public.conta_do_pai('orcamentos', 'orcamento_id');

drop policy if exists "alterar config" on public.orcamentos_config;
create policy "alterar config" on public.orcamentos_config for all to authenticated using ((select public.pode_alterar('orcamentos'))) with check ((select public.pode_alterar('orcamentos')));
drop policy if exists "alterar clientes" on public.clientes;
create policy "alterar clientes" on public.clientes for all to authenticated using ((select public.pode_alterar('orcamentos'))) with check ((select public.pode_alterar('orcamentos')));
-- orçamento: status, resposta e observação mudam direto; criar/alterar itens só pela função salvar_orcamento
drop policy if exists "status orcamento" on public.orcamentos;
create policy "status orcamento" on public.orcamentos for update to authenticated using ((select public.pode_alterar('orcamentos'))) with check ((select public.pode_alterar('orcamentos')));
drop policy if exists "apagar orcamento" on public.orcamentos;
create policy "apagar orcamento" on public.orcamentos for delete to authenticated using ((select public.is_admin()));

-- produtos e custos: quem vê orçamentos vê o produto (código, marca, saldo, custo)
drop policy if exists "ver produtos" on public.produtos;
create policy "ver produtos" on public.produtos for select to authenticated
  using ((select public.is_equipe()) and ((select public.tem_perm('catalogo')) or (select public.tem_perm('reequilibrio')) or (select public.tem_perm('custos')) or (select public.tem_perm('orcamentos'))));
drop policy if exists "editar produtos" on public.produtos;
create policy "editar produtos" on public.produtos for all
  using ((select public.pode_alterar('catalogo')) or (select public.pode_alterar('custos')) or (select public.pode_alterar('orcamentos')))
  with check ((select public.pode_alterar('catalogo')) or (select public.pode_alterar('custos')) or (select public.pode_alterar('orcamentos')));
drop policy if exists "ver custos" on public.produto_custos;
create policy "ver custos" on public.produto_custos for select to authenticated using ((select public.is_equipe()) and ((select public.tem_perm('custos')) or (select public.tem_perm('orcamentos'))));

-- 8) Achar produto pelo código digitado: código do sistema → código planilha → apelido de produto juntado ("PDV:x"/"P:x" em chaves) → "P" + número
create or replace function public.produto_por_codigo(c uuid, cod text)
returns public.produtos language sql stable security definer set search_path = public as $$
  select p from (
    select p, 1 o from produtos p where p.conta_id = c and p.codigo = trim(cod)
    union all select p, 2 from produtos p where p.conta_id = c and p.codigo_planilha = upper(trim(cod))
    union all select p, 3 from produtos p where p.conta_id = c and p.chaves @> array['PDV:' || trim(cod)]
    union all select p, 4 from produtos p where p.conta_id = c and p.chaves @> array['P:' || upper(trim(cod))]
    union all select p, 5 from produtos p where p.conta_id = c and trim(cod) ~ '^\d+$'
      and p.codigo_planilha in ('P' || trim(cod), 'P' || lpad(trim(cod), 4, '0'))
  ) x order by o limit 1;
$$;
revoke execute on function public.produto_por_codigo(uuid, text) from public, anon, authenticated;

-- 9) Salvar (novo ou alterar) orçamento: tudo ou nada, com as validações da planilha
create or replace function public.salvar_orcamento(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.minha_conta();
  quem text := lower(coalesce(auth.jwt()->>'email', ''));
  cfg jsonb; mk numeric; cli clientes; vend text; oid uuid; num integer;
  it jsonb; i integer := 0; cod text; q numeric; man numeric; pr produtos; unit numeric; tot numeric; soma numeric := 0;
  linhas jsonb := '[]'::jsonb;
begin
  if c is null or not public.pode_alterar('orcamentos') then raise exception 'Seu perfil não pode salvar orçamentos.'; end if;
  select dados into cfg from orcamentos_config where conta_id = c;
  mk := coalesce((cfg->>'markup')::numeric, 0.54);
  select * into cli from clientes where id = nullif(p->>'cliente_id', '')::uuid and conta_id = c;
  if cli.id is null then raise exception 'Selecione o cliente antes de salvar.'; end if;
  vend := nullif(trim(coalesce(p->>'vendedor', '')), '');
  if vend is null then raise exception 'Selecione o vendedor antes de salvar.'; end if;

  for it in select * from jsonb_array_elements(coalesce(p->'itens', '[]'::jsonb)) loop
    cod := nullif(trim(coalesce(it->>'codigo', '')), '');
    if cod is null and nullif(trim(coalesce(it->>'qtd', '')), '') is null then continue; end if;
    if cod is null then raise exception 'Há uma quantidade sem código de produto.'; end if;
    pr := public.produto_por_codigo(c, cod);
    if pr.id is null then raise exception 'Código % não encontrado nos produtos.', cod; end if;
    begin q := (it->>'qtd')::numeric; exception when others then q := null; end;
    if q is null then raise exception 'Informe a quantidade do item: %', pr.nome; end if;
    if q <= 0 then raise exception 'Quantidade inválida no item: %', pr.nome; end if;
    if pr.custo_atual is null or pr.custo_atual <= 0 then raise exception 'O item abaixo está sem preço de custo cadastrado: % (código %)', pr.nome, cod; end if;
    begin man := nullif(trim(coalesce(it->>'preco_manual', '')), '')::numeric; exception when others then raise exception 'Preço manual inválido no item: %', pr.nome; end;
    if man is not null and man <= 0 then raise exception 'Preço manual inválido no item: %', pr.nome; end if;
    unit := coalesce(round(man, 2), round(pr.custo_atual * (1 + mk), 2));
    tot := round(q * unit, 2);
    i := i + 1; soma := soma + tot;
    linhas := linhas || jsonb_build_object('ordem', i, 'produto_id', pr.id, 'codigo', cod, 'descricao', pr.nome, 'unidade', pr.unidade,
      'marca', coalesce(pr.marca, pr.custo_marca), 'qtd', q, 'custo', pr.custo_atual, 'valor_unit', unit, 'preco_manual', man is not null, 'total', tot);
  end loop;
  if i = 0 then raise exception 'Inclua ao menos um item com quantidade.'; end if;

  if nullif(p->>'id', '') is null then
    num := public.proximo_numero(c, 'orcamento');
    if exists (select 1 from orcamentos where conta_id = c and numero = num) then raise exception 'O orçamento Nº % já existe no histórico.', lpad(num::text, 4, '0'); end if;
    insert into orcamentos (conta_id, numero, cliente_id, cliente_nome, cliente_doc, vendedor, condicao, validade_dias, obs, total, markup, criado_por)
    values (c, num, cli.id, cli.nome, cli.cnpj_cpf, vend, nullif(p->>'condicao', ''), coalesce(nullif(p->>'validade_dias', '')::integer, 7), nullif(p->>'obs', ''), soma, mk, quem)
    returning id into oid;
  else
    select id, numero into oid, num from orcamentos where id = (p->>'id')::uuid and conta_id = c for update;
    if oid is null then raise exception 'Orçamento não encontrado.'; end if;
    update orcamentos set cliente_id = cli.id, cliente_nome = cli.nome, cliente_doc = cli.cnpj_cpf, vendedor = vend,
      condicao = nullif(p->>'condicao', ''), validade_dias = coalesce(nullif(p->>'validade_dias', '')::integer, validade_dias),
      obs = case when p ? 'obs' then nullif(p->>'obs', '') else obs end, total = soma, markup = mk, alterado_por = quem, alterado_em = now()
    where id = oid;
    delete from orcamento_itens where orcamento_id = oid;
  end if;
  insert into orcamento_itens (conta_id, orcamento_id, ordem, produto_id, codigo, descricao, unidade, marca, qtd, custo, valor_unit, preco_manual, total)
  select c, oid, (x->>'ordem')::int, (x->>'produto_id')::uuid, x->>'codigo', x->>'descricao', x->>'unidade', x->>'marca', (x->>'qtd')::numeric,
         (x->>'custo')::numeric, (x->>'valor_unit')::numeric, (x->>'preco_manual')::boolean, (x->>'total')::numeric
  from jsonb_array_elements(linhas) x;
  return jsonb_build_object('id', oid, 'numero', num, 'total', soma, 'itens', i);
end $$;
revoke execute on function public.salvar_orcamento(jsonb) from public, anon;
grant execute on function public.salvar_orcamento(jsonb) to authenticated;

-- 10) Importar estoque: o app lê o arquivo e casa os produtos; aqui grava tudo de uma vez (ou nada)
-- p = { arquivo, tipo, lidas, ignoradas, resumo,
--       atualizar: [{id, saldo?, custo?, marca?, unidade?, categoria?, nome?, codigo?}],
--       criar: [{codigo?, codigo_planilha?, origem?, nome, unidade?, marca?, categoria?, saldo?, custo?}], zerar: [id], fonte? }
create or replace function public.importar_estoque(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.minha_conta();
  quem text := lower(coalesce(auth.jwt()->>'email', ''));
  imp uuid; x jsonb; pr produtos; ant jsonb[] := '{}'; cus uuid[] := '{}'; cid uuid;
  alt integer := 0; zer integer := 0; novos jsonb[] := '{}'; nid uuid; ncp text; v numeric; agora timestamptz := now();
begin
  if c is null or not public.pode_alterar('orcamentos') then raise exception 'Seu perfil não pode importar estoque.'; end if;
  insert into estoque_importacoes (conta_id, por, arquivo, tipo, lidas, ignoradas, resumo)
  values (c, quem, left(p->>'arquivo', 200), p->>'tipo', coalesce((p->>'lidas')::int, 0), coalesce((p->>'ignoradas')::int, 0), coalesce(p->'resumo', '{}'::jsonb))
  returning id into imp;

  for x in select * from jsonb_array_elements(coalesce(p->'atualizar', '[]'::jsonb)) loop
    select * into pr from produtos where id = (x->>'id')::uuid and conta_id = c for update;
    if pr.id is null then raise exception 'Produto da importação não encontrado (já foi apagado?). Envie o arquivo de novo.'; end if;
    ant := array_append(ant, jsonb_build_object('id', pr.id, 'saldo', pr.saldo, 'saldo_em', pr.saldo_em, 'marca', pr.marca, 'unidade', pr.unidade,
                                     'categoria', pr.categoria, 'nome', pr.nome, 'codigo', pr.codigo));
    if x ? 'saldo' and pr.saldo is distinct from (x->>'saldo')::numeric then alt := alt + 1; end if;
    update produtos set
      saldo = case when x ? 'saldo' then (x->>'saldo')::numeric else saldo end,
      saldo_em = case when x ? 'saldo' then agora else saldo_em end,
      marca = coalesce(nullif(x->>'marca', ''), marca),
      unidade = coalesce(nullif(x->>'unidade', ''), unidade),
      categoria = coalesce(nullif(x->>'categoria', ''), categoria),
      nome = coalesce(nullif(x->>'nome', ''), nome),
      codigo = coalesce(codigo, nullif(x->>'codigo', ''))
    where id = pr.id;
    v := nullif(x->>'custo', '')::numeric;
    if v is not null and v > 0 and (pr.custo_atual is null or abs(pr.custo_atual - v) >= 0.005) then
      insert into produto_custos (conta_id, produto_id, valor, marca, fornecedor, anotado_por)
      values (c, pr.id, v, coalesce(nullif(x->>'marca', ''), pr.marca), coalesce(p->>'fonte', 'PDV'), quem) returning id into cid;
      cus := cus || cid;
    end if;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p->'zerar', '[]'::jsonb)) loop
    select * into pr from produtos where id = (x#>>'{}')::uuid and conta_id = c for update;
    if pr.id is null then continue; end if;
    ant := array_append(ant, jsonb_build_object('id', pr.id, 'saldo', pr.saldo, 'saldo_em', pr.saldo_em, 'marca', pr.marca, 'unidade', pr.unidade,
                                     'categoria', pr.categoria, 'nome', pr.nome, 'codigo', pr.codigo));
    update produtos set saldo = 0, saldo_em = agora where id = pr.id;
    zer := zer + 1;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p->'criar', '[]'::jsonb)) loop
    insert into produtos (conta_id, nome, unidade, marca, categoria, codigo, codigo_planilha, saldo, saldo_em, origem, importacao_id, importado_em)
    values (c, left(trim(x->>'nome'), 200), nullif(x->>'unidade', ''), nullif(x->>'marca', ''), nullif(x->>'categoria', ''), nullif(x->>'codigo', ''),
            nullif(x->>'codigo_planilha', ''), (x->>'saldo')::numeric, case when x ? 'saldo' then agora end,
            case when x->>'origem' = 'planilha' then 'planilha' else 'pdv' end, imp, agora)
    returning id, codigo_planilha into nid, ncp;
    v := nullif(x->>'custo', '')::numeric;
    if v is not null and v > 0 then
      insert into produto_custos (conta_id, produto_id, valor, marca, fornecedor, anotado_por)
      values (c, nid, v, nullif(x->>'marca', ''), coalesce(p->>'fonte', 'PDV'), quem) returning id into cid;
      cus := cus || cid;
    end if;
    novos := array_append(novos, jsonb_build_object('id', nid, 'codigo_planilha', ncp, 'codigo', nullif(x->>'codigo', ''), 'nome', x->>'nome', 'sem_custo', v is null or v <= 0));
  end loop;

  update estoque_importacoes set alteradas = alt, criadas = coalesce(array_length(novos, 1), 0), zeradas = zer, anteriores = to_jsonb(ant), custos_ids = cus,
    resumo = resumo || jsonb_build_object('criados', to_jsonb(novos))
  where id = imp;
  return jsonb_build_object('id', imp, 'alteradas', alt, 'zeradas', zer, 'custos', coalesce(array_length(cus, 1), 0), 'criados', to_jsonb(novos));
end $$;
revoke execute on function public.importar_estoque(jsonb) from public, anon;
grant execute on function public.importar_estoque(jsonb) to authenticated;

-- 11) Desfazer a última importação: volta saldos/marcas/unidades, apaga os custos lançados por ela
--     e os produtos criados por ela que ainda não foram usados em orçamento
create or replace function public.desfazer_importacao(imp_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.minha_conta(); quem text := lower(coalesce(auth.jwt()->>'email', ''));
  imp estoque_importacoes; x jsonb; apagados integer := 0; mantidos integer := 0;
begin
  if c is null or not public.pode_alterar('orcamentos') then raise exception 'Seu perfil não pode desfazer importações.'; end if;
  select * into imp from estoque_importacoes where id = imp_id and conta_id = c for update;
  if imp.id is null then raise exception 'Importação não encontrada.'; end if;
  if imp.desfeita_em is not null then raise exception 'Esta importação já foi desfeita.'; end if;
  if exists (select 1 from estoque_importacoes where conta_id = c and em > imp.em and desfeita_em is null) then
    raise exception 'Só dá para desfazer a última importação. Desfaça as mais novas primeiro.';
  end if;
  for x in select * from jsonb_array_elements(imp.anteriores) loop
    update produtos set saldo = (x->>'saldo')::numeric, saldo_em = (x->>'saldo_em')::timestamptz, marca = x->>'marca', unidade = x->>'unidade',
      categoria = x->>'categoria', nome = coalesce(x->>'nome', nome), codigo = x->>'codigo'
    where id = (x->>'id')::uuid and conta_id = c;
  end loop;
  delete from produto_custos where conta_id = c and id = any (imp.custos_ids);
  select count(*) into mantidos from produtos p where p.conta_id = c and p.importacao_id = imp.id
    and exists (select 1 from orcamento_itens oi where oi.produto_id = p.id);
  delete from produtos p where p.conta_id = c and p.importacao_id = imp.id
    and not exists (select 1 from orcamento_itens oi where oi.produto_id = p.id);
  get diagnostics apagados = row_count;
  update estoque_importacoes set desfeita_em = now(), desfeita_por = quem where id = imp.id;
  return jsonb_build_object('restaurados', jsonb_array_length(imp.anteriores), 'apagados', apagados, 'mantidos', mantidos);
end $$;
revoke execute on function public.desfazer_importacao(uuid) from public, anon;
grant execute on function public.desfazer_importacao(uuid) to authenticated;

-- 12) Juntar um possível duplicado (criado pela importação) com o produto que já existia.
--     O código do que some vira apelido ("PDV:x"/"P:x" em chaves) e continua valendo; os saldos somam.
create or replace function public.juntar_produto_estoque(manter uuid, apagar uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c uuid := public.minha_conta(); a produtos; m produtos; ap text[];
begin
  if c is null or not public.pode_alterar('orcamentos') then raise exception 'Seu perfil não pode juntar produtos.'; end if;
  select * into m from produtos where id = manter and conta_id = c for update;
  select * into a from produtos where id = apagar and conta_id = c for update;
  if m.id is null or a.id is null or m.id = a.id then raise exception 'Produtos inválidos para juntar.'; end if;
  ap := array_remove(array[case when a.codigo is not null and m.codigo is not null then 'PDV:' || a.codigo end,
                           case when a.codigo_planilha is not null then 'P:' || a.codigo_planilha end], null)
        || coalesce(array(select k from unnest(a.chaves) k where k like 'PDV:%' or k like 'P:%'), '{}');
  update orcamento_itens set produto_id = m.id where produto_id = a.id;
  update produto_custos set produto_id = m.id where produto_id = a.id;
  update itens set produto_id = m.id where produto_id = a.id;
  update itens_ganhos set produto_id = m.id where produto_id = a.id;
  delete from produtos where id = a.id;
  update produtos set codigo = coalesce(m.codigo, a.codigo), marca = coalesce(m.marca, a.marca), unidade = coalesce(m.unidade, a.unidade),
    categoria = coalesce(m.categoria, a.categoria),
    saldo = coalesce(m.saldo, 0) + coalesce(a.saldo, 0),
    saldo_em = greatest(m.saldo_em, a.saldo_em),
    chaves = (select coalesce(array_agg(distinct k), '{}') from unnest(m.chaves || ap) k)
  where id = m.id;
  update produtos set (custo_atual, custo_marca, custo_em, custo_por) = (
    select valor, marca, anotado_em, anotado_por from produto_custos where produto_id = m.id order by anotado_em desc limit 1)
  where id = m.id;
end $$;
revoke execute on function public.juntar_produto_estoque(uuid, uuid) from public, anon;
grant execute on function public.juntar_produto_estoque(uuid, uuid) to authenticated;

-- Migração produtos_estoque_id (24/11/2026): produto de licitação (itens vencidos) ligado ao produto
-- equivalente do estoque (planilha/PDV), de onde vem o custo do markup em Contratos (quadro "Custo pelo estoque").
alter table public.produtos add column if not exists estoque_id uuid references public.produtos(id) on delete set null;
alter table public.produtos add column if not exists estoque_ligado_em timestamptz;
alter table public.produtos add column if not exists estoque_ligado_por text;
create index if not exists produtos_estoque_id_idx on public.produtos(estoque_id);

-- ---------- Licitar Digital: API de parceiros (26/11/2026, migração licitar_api_acompanhamento) ----------
-- Só consulta (chat, avisos, pedidos, documentos, situação). Credenciais nos Secrets das Edge Functions
-- (LICITAR_CLIENT_ID, LICITAR_CLIENT_SECRET, LICITAR_API_BASE). O Licitar não permite robô de lances.
alter table public.processos add column if not exists licitar_chat_n int;
alter table public.processos add column if not exists licitar_extra_em timestamptz;

-- ---------------------------------------------------------------------
-- Varredura no Licitar Digital (30/11/2026, migração licitar_varredura)
-- Processos em que o CNPJ da empresa mandou proposta (a API só mostra depois que a sessão abre).
-- Uso interno da função licita-licitar (?auto=1, chamada pelo cron "licitar-varredura"); sem acesso pelo app.
create table if not exists public.licitar_varredura (
  org text primary key, nome text, de date not null, ate date not null, cnpj text not null,
  proximo int not null default 0, total int, feito boolean not null default false,
  achados jsonb not null default '[]'::jsonb, atualizado_em timestamptz default now()
);
alter table public.licitar_varredura enable row level security;

-- ---------------------------------------------------------------
-- Cadastro manual de produto de venda (Orçamentos → Estoque), 02/12/2026
-- Produto que ainda não veio do PDV: fica gravado com código planilha (P0000) para os próximos orçamentos.
create or replace function public.cadastrar_produto_venda(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.minha_conta();
  quem text := lower(coalesce(auth.jwt()->>'email', ''));
  nm text := upper(left(trim(coalesce(p->>'nome', '')), 200));
  cod text := nullif(trim(coalesce(p->>'codigo', '')), '');
  cus numeric := nullif(p->>'custo', '')::numeric;
  sal numeric := nullif(p->>'saldo', '')::numeric;
  nid uuid; ncp text;
begin
  if c is null or not public.pode_alterar('orcamentos') then raise exception 'Seu perfil não pode cadastrar produtos.'; end if;
  if length(nm) < 3 then raise exception 'Informe a descrição do produto.'; end if;
  if cus is not null and cus < 0 then raise exception 'Custo inválido.'; end if;
  if sal is not null and sal < 0 then raise exception 'Saldo inválido.'; end if;
  if cod is not null and exists (select 1 from produtos where conta_id = c and codigo = cod) then
    raise exception 'Já existe um produto com o código %.', cod;
  end if;
  insert into produtos (conta_id, nome, unidade, marca, categoria, codigo, saldo, saldo_em, origem, chaves)
  values (c, nm, nullif(upper(trim(coalesce(p->>'unidade', ''))), ''), nullif(upper(trim(coalesce(p->>'marca', ''))), ''),
          nullif(trim(coalesce(p->>'categoria', '')), ''), cod, sal, case when sal is not null then now() end,
          case when cod is null then 'planilha' else 'pdv' end, array['MANUAL'])
  returning id, codigo_planilha into nid, ncp;
  if cus is not null and cus > 0 then
    insert into produto_custos (conta_id, produto_id, valor, marca, fornecedor, anotado_por)
    values (c, nid, cus, nullif(upper(trim(coalesce(p->>'marca', ''))), ''), 'Manual', quem);
  end if;
  return jsonb_build_object('id', nid, 'codigo_planilha', ncp, 'codigo', cod, 'nome', nm);
end $$;
revoke execute on function public.cadastrar_produto_venda(jsonb) from public, anon;
grant execute on function public.cadastrar_produto_venda(jsonb) to authenticated;

-- Aviso de estoque desatualizado: 3 dias (pedido do dono, 02/12/2026)
update public.orcamentos_config set dados = jsonb_set(dados, '{dias_estoque}', '3') where coalesce((dados->>'dias_estoque')::int, 2) = 2;

-- =====================================================================
-- Compras v40 (02/12/2026, pedido do dono): relatório "Itens Pendentes de Saldo" do PDV → tabela de compras
-- (igual à aba Mirafarma da planilha de OFs), cotação com fornecedores e comparativo de preços.
-- Área de permissão: demandas (Ver/Altera).
-- =====================================================================
create table if not exists public.compras_relatorios (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  em timestamptz not null default now(),
  por text,
  arquivo text,
  categoria text,
  periodo text,
  lidas integer not null default 0,
  novas integer not null default 0,
  atualizadas integer not null default 0
);
create index if not exists compras_rel_conta_idx on public.compras_relatorios (conta_id, em desc);

create table if not exists public.compras_linhas (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  origem text not null default 'relatorio' check (origem in ('relatorio','contrato','manual')),
  relatorio_id uuid references public.compras_relatorios(id) on delete set null,
  chave text,                       -- relatório: pedido|código|of|cliente|un (não duplica ao reenviar)
  data date,                        -- data do movimento (PDV) ou da inclusão
  numero_of text,                         -- nº da OF / NAF / OC / AF tirado da observação
  pedido text,                      -- nº do pedido de venda (Orçamento Pedido)
  municipio text,                   -- cliente / órgão
  processo text,                    -- PREG/PROC citado na observação
  empenho text,
  codigo text,                      -- código do produto no PDV
  produto_id uuid references public.produtos(id) on delete set null,
  item_ganho_id uuid references public.itens_ganhos(id) on delete set null,
  descritivo text not null,
  und text,
  unidades_item text,               -- "Unidades do Item" do relatório
  und_aviso text,
  qtde numeric not null default 0,
  venda numeric,
  custo numeric,
  marca text,
  categoria text,
  fornecedor text,
  observacao text,                  -- condição de pagamento / anotação (A VISTA, FATURA, GU…)
  status text not null default '' check (status in ('','PEDIDO','CANCELADO')),
  pedido_em date,
  saiu_do_relatorio boolean not null default false
);
create unique index if not exists compras_linhas_chave on public.compras_linhas (conta_id, chave);
create index if not exists compras_linhas_conta_idx on public.compras_linhas (conta_id, status);

create table if not exists public.compras_cotacoes (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  criado_em timestamptz not null default now(),
  por text,
  nome text,
  itens jsonb not null default '[]'::jsonb,   -- [{n, chave, descritivo, und, qtd, linhas:[uuid]}]
  fechada boolean not null default false
);

create table if not exists public.compras_precos (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  cotacao_id uuid not null references public.compras_cotacoes(id) on delete cascade,
  fornecedor text not null,
  item_n integer not null,
  marca text,
  preco numeric,
  obs text,
  em timestamptz not null default now(),
  unique (cotacao_id, fornecedor, item_n)
);

do $$
declare t text;
begin
  foreach t in array array['compras_relatorios','compras_linhas','compras_cotacoes','compras_precos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "so a minha conta" on public.%I', t);
    execute format('create policy "so a minha conta" on public.%I as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()))', t);
    execute format('drop policy if exists "ver" on public.%I', t);
    execute format('create policy "ver" on public.%I for select to authenticated using ((select public.is_equipe()) and ((select public.tem_perm(''demandas'')) or (select public.tem_perm(''contratos''))))', t);
    execute format('drop policy if exists "alterar" on public.%I', t);
    execute format('create policy "alterar" on public.%I for all to authenticated using ((select public.pode_alterar(''demandas''))) with check ((select public.pode_alterar(''demandas'')))', t);
  end loop;
end $$;

-- Importa o relatório: linha nova entra; linha que já existe só tem os dados do PDV atualizados
-- (o que a equipe digitou — custo, fornecedor, status, observação — fica). Linhas pendentes da mesma
-- categoria que não vieram neste relatório ficam marcadas "saiu do relatório" (faturadas/atendidas no PDV).
create or replace function public.importar_compras(rel jsonb, linhas jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c uuid := public.minha_conta(); rid uuid; l jsonb; n_novas int := 0; n_atual int := 0; n_saiu int := 0; chaves text[] := '{}';
begin
  if not public.pode_alterar('demandas') then raise exception 'Sem permissão para alterar Compras.'; end if;
  insert into compras_relatorios (conta_id, por, arquivo, categoria, periodo, lidas)
  values (c, rel->>'por', rel->>'arquivo', nullif(rel->>'categoria',''), rel->>'periodo', jsonb_array_length(linhas)) returning id into rid;
  for l in select * from jsonb_array_elements(linhas) loop
    chaves := chaves || (l->>'chave');
    update compras_linhas set
      relatorio_id = rid, atualizado_em = now(), data = nullif(l->>'data','')::date, numero_of = coalesce(nullif(l->>'of',''), numero_of),
      municipio = l->>'municipio', processo = nullif(l->>'processo',''), empenho = nullif(l->>'empenho',''),
      produto_id = coalesce(nullif(l->>'produto_id','')::uuid, produto_id), descritivo = l->>'descritivo', und = l->>'und',
      unidades_item = l->>'unidades_item', und_aviso = nullif(l->>'und_aviso',''), qtde = (l->>'qtde')::numeric,
      venda = nullif(l->>'venda','')::numeric, marca = coalesce(marca, nullif(l->>'marca','')),
      categoria = coalesce(nullif(l->>'categoria',''), categoria), saiu_do_relatorio = false
    where conta_id = c and chave = l->>'chave';
    if found then n_atual := n_atual + 1;
    else
      insert into compras_linhas (conta_id, origem, relatorio_id, chave, data, numero_of, pedido, municipio, processo, empenho, codigo, produto_id,
        descritivo, und, unidades_item, und_aviso, qtde, venda, custo, marca, categoria)
      values (c, 'relatorio', rid, l->>'chave', nullif(l->>'data','')::date, nullif(l->>'of',''), nullif(l->>'pedido',''), l->>'municipio',
        nullif(l->>'processo',''), nullif(l->>'empenho',''), nullif(l->>'codigo',''), nullif(l->>'produto_id','')::uuid,
        l->>'descritivo', l->>'und', l->>'unidades_item', nullif(l->>'und_aviso',''), (l->>'qtde')::numeric, nullif(l->>'venda','')::numeric,
        nullif(l->>'custo','')::numeric, nullif(l->>'marca',''), nullif(l->>'categoria',''));
      n_novas := n_novas + 1;
    end if;
  end loop;
  if coalesce(rel->>'categoria','') <> '' then
    update compras_linhas set saiu_do_relatorio = true, atualizado_em = now()
    where conta_id = c and origem = 'relatorio' and status = '' and not saiu_do_relatorio
      and categoria = rel->>'categoria' and not (chave = any(chaves));
    get diagnostics n_saiu = row_count;
  end if;
  update compras_relatorios set novas = n_novas, atualizadas = n_atual where id = rid;
  return jsonb_build_object('relatorio', rid, 'novas', n_novas, 'atualizadas', n_atual, 'sairam', n_saiu);
end $$;
grant execute on function public.importar_compras(jsonb, jsonb) to authenticated;

-- =====================================================================
-- Pedido de compra ao fornecedor (02/12/2026, pedido do dono; migração compras_pedidos_de_compra):
-- escolhe o fornecedor, os itens em que ele venceu, salva (rascunho) e aprova; aprovado marca as linhas
-- como PEDIDO. Cancelar devolve as linhas para pendente. Número sequencial por conta (sequencias 'pedido_compra').
-- =====================================================================
create table if not exists public.compras_pedidos (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  numero bigint,
  criado_em timestamptz not null default now(),
  por text,
  fornecedor text not null,
  contato text,
  status text not null default 'rascunho' check (status in ('rascunho','aprovado','cancelado')),
  itens jsonb not null default '[]'::jsonb,   -- [{codigo, descritivo, und, qtd, marca, preco, total, linhas:[uuid]}]
  total numeric not null default 0,
  condicao text, prazo_entrega text, local_entrega text, obs text,
  aprovado_em timestamptz, aprovado_por text
);
create unique index if not exists compras_pedidos_numero on public.compras_pedidos (conta_id, numero);
alter table public.compras_linhas add column if not exists compra_pedido_id uuid references public.compras_pedidos(id) on delete set null;

create or replace function public.compras_pedido_numero() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.numero is null then new.numero := public.proximo_numero(new.conta_id, 'pedido_compra'); end if;
  return new;
end $$;
drop trigger if exists numero on public.compras_pedidos;
create trigger numero before insert on public.compras_pedidos for each row execute function public.compras_pedido_numero();

alter table public.compras_pedidos enable row level security;
drop policy if exists "so a minha conta" on public.compras_pedidos;
create policy "so a minha conta" on public.compras_pedidos as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.compras_pedidos;
create policy "ver" on public.compras_pedidos for select to authenticated using ((select public.is_equipe()) and ((select public.tem_perm('demandas')) or (select public.tem_perm('contratos'))));
drop policy if exists "alterar" on public.compras_pedidos;
create policy "alterar" on public.compras_pedidos for all to authenticated using ((select public.pode_alterar('demandas'))) with check ((select public.pode_alterar('demandas')));

-- =====================================================================
-- Compras: custo do cadastro (02/12/2026, pedido do dono). O custo do cadastro do estoque é por unidade;
-- no relatório ele entra convertido para a UN pedida (custo × fator das "Unidades do Item").
-- custo_origem guarda de onde veio (ex.: "cadastro R$ 0,05 × 100 (CX1)"). Linha que já tem custo não muda.
-- =====================================================================
alter table public.compras_linhas add column if not exists custo_origem text;
create or replace function public.importar_compras(rel jsonb, linhas jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c uuid := public.minha_conta(); rid uuid; l jsonb; n_novas int := 0; n_atual int := 0; n_saiu int := 0; chaves text[] := '{}';
begin
  if not public.pode_alterar('demandas') then raise exception 'Sem permissão para alterar Compras.'; end if;
  insert into compras_relatorios (conta_id, por, arquivo, categoria, periodo, lidas)
  values (c, rel->>'por', rel->>'arquivo', nullif(rel->>'categoria',''), rel->>'periodo', jsonb_array_length(linhas)) returning id into rid;
  for l in select * from jsonb_array_elements(linhas) loop
    chaves := chaves || (l->>'chave');
    update compras_linhas set
      relatorio_id = rid, atualizado_em = now(), data = nullif(l->>'data','')::date, numero_of = coalesce(nullif(l->>'of',''), numero_of),
      municipio = l->>'municipio', processo = nullif(l->>'processo',''), empenho = nullif(l->>'empenho',''),
      produto_id = coalesce(nullif(l->>'produto_id','')::uuid, produto_id), descritivo = l->>'descritivo', und = l->>'und',
      unidades_item = l->>'unidades_item', und_aviso = nullif(l->>'und_aviso',''), qtde = (l->>'qtde')::numeric,
      venda = nullif(l->>'venda','')::numeric, marca = coalesce(marca, nullif(l->>'marca','')),
      categoria = coalesce(nullif(l->>'categoria',''), categoria), saiu_do_relatorio = false,
      custo_origem = case when custo is null and nullif(l->>'custo','') is not null then nullif(l->>'custo_origem','') else custo_origem end,
      custo = coalesce(custo, nullif(l->>'custo','')::numeric)
    where conta_id = c and chave = l->>'chave';
    if found then n_atual := n_atual + 1;
    else
      insert into compras_linhas (conta_id, origem, relatorio_id, chave, data, numero_of, pedido, municipio, processo, empenho, codigo, produto_id,
        descritivo, und, unidades_item, und_aviso, qtde, venda, custo, custo_origem, marca, categoria)
      values (c, 'relatorio', rid, l->>'chave', nullif(l->>'data','')::date, nullif(l->>'of',''), nullif(l->>'pedido',''), l->>'municipio',
        nullif(l->>'processo',''), nullif(l->>'empenho',''), nullif(l->>'codigo',''), nullif(l->>'produto_id','')::uuid,
        l->>'descritivo', l->>'und', l->>'unidades_item', nullif(l->>'und_aviso',''), (l->>'qtde')::numeric, nullif(l->>'venda','')::numeric,
        nullif(l->>'custo','')::numeric, nullif(l->>'custo_origem',''), nullif(l->>'marca',''), nullif(l->>'categoria',''));
      n_novas := n_novas + 1;
    end if;
  end loop;
  if coalesce(rel->>'categoria','') <> '' then
    update compras_linhas set saiu_do_relatorio = true, atualizado_em = now()
    where conta_id = c and origem = 'relatorio' and status = '' and not saiu_do_relatorio
      and categoria = rel->>'categoria' and not (chave = any(chaves));
    get diagnostics n_saiu = row_count;
  end if;
  update compras_relatorios set novas = n_novas, atualizadas = n_atual where id = rid;
  return jsonb_build_object('relatorio', rid, 'novas', n_novas, 'atualizadas', n_atual, 'sairam', n_saiu);
end $$;
grant execute on function public.importar_compras(jsonb, jsonb) to authenticated;

-- =====================================================================
-- Último preço praticado (02/12/2026, pedido do dono): o PDF "Relação de Custo dos Itens" (Orçamentos → Estoque)
-- traz custo médio e custo da ÚLTIMA COMPRA. O cadastro só guardava o médio (custo_atual). Agora guarda também
-- a última compra de TODOS os itens do relatório (mesmo os que não mudaram), e a aba Compras usa esse preço
-- como base nas linhas do relatório de pendentes (convertido para a UN pedida).
-- =====================================================================
alter table public.produtos add column if not exists custo_ultima numeric;
alter table public.produtos add column if not exists custo_ultima_em timestamptz;

create or replace function public.gravar_ultimas_compras(itens jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare c uuid := public.minha_conta(); k integer;
begin
  if c is null or not (public.pode_alterar('orcamentos') or public.pode_alterar('demandas')) then
    raise exception 'Seu perfil não pode gravar custos.';
  end if;
  update produtos p set custo_ultima = (x->>'valor')::numeric, custo_ultima_em = now()
  from jsonb_array_elements(coalesce(itens, '[]'::jsonb)) x
  where p.conta_id = c and p.origem in ('pdv', 'planilha') and p.codigo = x->>'codigo'
    and nullif(x->>'valor', '')::numeric > 0;
  get diagnostics k = row_count;
  return k;
end $$;
revoke execute on function public.gravar_ultimas_compras(jsonb) from public, anon;
grant execute on function public.gravar_ultimas_compras(jsonb) to authenticated;

-- =====================================================================
-- Última compra (02/12/2026, correção do dono): referência para ver se estamos comprando acima do de costume.
--  • Base: "custo da última compra" do PDF "Relação de Custo dos Itens" (Orçamentos → Estoque), por unidade,
--    SEM data e SEM fornecedor. Reenviar o relatório só mexe nos itens que ainda não foram comprados pelo sistema.
--  • Pedido de compra aprovado: grava valor (por unidade), data e fornecedor — passa a mandar.
--  • O custo das linhas de compra NÃO é preenchido com isso (o relatório de pendentes traz o preço de venda).
-- =====================================================================
alter table public.produtos add column if not exists custo_ultima_fornecedor text;

create or replace function public.gravar_ultimas_compras(itens jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare c uuid := public.minha_conta(); k integer;
begin
  if c is null or not (public.pode_alterar('orcamentos') or public.pode_alterar('demandas')) then
    raise exception 'Seu perfil não pode gravar custos.';
  end if;
  update produtos p set custo_ultima = (x->>'valor')::numeric, custo_ultima_em = null
  from jsonb_array_elements(coalesce(itens, '[]'::jsonb)) x
  where p.conta_id = c and p.origem in ('pdv', 'planilha') and p.codigo = x->>'codigo'
    and p.custo_ultima_fornecedor is null
    and nullif(x->>'valor', '')::numeric > 0;
  get diagnostics k = row_count;
  return k;
end $$;
revoke execute on function public.gravar_ultimas_compras(jsonb) from public, anon;
grant execute on function public.gravar_ultimas_compras(jsonb) to authenticated;

-- itens: [{produto_id?, codigo?, valor (por unidade), fornecedor}]
create or replace function public.registrar_ultima_compra(itens jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare c uuid := public.minha_conta(); k integer;
begin
  if c is null or not public.pode_alterar('demandas') then raise exception 'Sem permissão para alterar Compras.'; end if;
  update produtos p set custo_ultima = (x->>'valor')::numeric, custo_ultima_em = now(),
    custo_ultima_fornecedor = nullif(upper(trim(x->>'fornecedor')), '')
  from jsonb_array_elements(coalesce(itens, '[]'::jsonb)) x
  where p.conta_id = c and p.origem in ('pdv', 'planilha')
    and (p.id = nullif(x->>'produto_id', '')::uuid or (nullif(x->>'produto_id', '') is null and p.codigo = x->>'codigo'))
    and nullif(x->>'valor', '')::numeric > 0;
  get diagnostics k = row_count;
  return k;
end $$;
revoke execute on function public.registrar_ultima_compra(jsonb) from public, anon;
grant execute on function public.registrar_ultima_compra(jsonb) to authenticated;

-- =====================================================================
-- Compras: trava contra relatório repetido (02/12/2026, pedido do dono). O app manda a "assinatura" do relatório
-- (SHA-256 dos pedidos: chave|qtde|venda). Mesma assinatura = mesmo relatório → não grava e avisa quando foi enviado.
-- Relatórios antigos (sem assinatura): mesmo período, mesmo nº de pedidos e todos os pedidos já gravados com a
-- mesma qtde e o mesmo valor = repetido.
-- =====================================================================
alter table public.compras_relatorios add column if not exists assinatura text;
create index if not exists compras_rel_assin_idx on public.compras_relatorios (conta_id, assinatura);

create or replace function public.relatorio_compras_repetido(p_assinatura text, p_periodo text, linhas jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c uuid := public.minha_conta(); r compras_relatorios; n int := jsonb_array_length(coalesce(linhas, '[]'::jsonb)); iguais int;
begin
  if c is null or not public.is_equipe() then return null; end if;
  if coalesce(p_assinatura, '') <> '' then
    select * into r from compras_relatorios where conta_id = c and assinatura = p_assinatura order by em limit 1;
    if found then return jsonb_build_object('em', r.em, 'por', r.por, 'arquivo', r.arquivo, 'categoria', r.categoria, 'motivo', 'igual'); end if;
  end if;
  if coalesce(p_periodo, '') <> '' and n > 0 then
    for r in select * from compras_relatorios where conta_id = c and periodo = p_periodo and lidas = n and assinatura is null order by em loop
      select count(*) into iguais from jsonb_array_elements(linhas) x
        join compras_linhas l on l.conta_id = c and l.chave = x->>'chave' and l.qtde = (x->>'qtde')::numeric
         and l.venda is not distinct from nullif(x->>'venda', '')::numeric;
      if iguais = n then return jsonb_build_object('em', r.em, 'por', r.por, 'arquivo', r.arquivo, 'categoria', r.categoria, 'motivo', 'mesmos pedidos'); end if;
    end loop;
  end if;
  return null;
end $$;
grant execute on function public.relatorio_compras_repetido(text, text, jsonb) to authenticated;

create or replace function public.importar_compras(rel jsonb, linhas jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c uuid := public.minha_conta(); rid uuid; l jsonb; n_novas int := 0; n_atual int := 0; n_saiu int := 0; chaves text[] := '{}'; rep jsonb;
begin
  if not public.pode_alterar('demandas') then raise exception 'Sem permissão para alterar Compras.'; end if;
  rep := public.relatorio_compras_repetido(rel->>'assinatura', rel->>'periodo', linhas);
  if rep is not null then
    raise exception 'Este relatório já foi enviado em % (%, arquivo "%"%). Nada foi gravado.',
      to_char(((rep->>'em')::timestamptz) at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'), coalesce(rep->>'categoria', 'sem categoria'),
      coalesce(rep->>'arquivo', '—'), case when rep->>'por' is not null then ', por ' || (rep->>'por') else '' end;
  end if;
  insert into compras_relatorios (conta_id, por, arquivo, categoria, periodo, lidas, assinatura)
  values (c, rel->>'por', rel->>'arquivo', nullif(rel->>'categoria',''), rel->>'periodo', jsonb_array_length(linhas), nullif(rel->>'assinatura','')) returning id into rid;
  for l in select * from jsonb_array_elements(linhas) loop
    chaves := chaves || (l->>'chave');
    update compras_linhas set
      relatorio_id = rid, atualizado_em = now(), data = nullif(l->>'data','')::date, numero_of = coalesce(nullif(l->>'of',''), numero_of),
      municipio = l->>'municipio', processo = nullif(l->>'processo',''), empenho = nullif(l->>'empenho',''),
      produto_id = coalesce(nullif(l->>'produto_id','')::uuid, produto_id), descritivo = l->>'descritivo', und = l->>'und',
      unidades_item = l->>'unidades_item', und_aviso = nullif(l->>'und_aviso',''), qtde = (l->>'qtde')::numeric,
      venda = nullif(l->>'venda','')::numeric, marca = coalesce(marca, nullif(l->>'marca','')),
      categoria = coalesce(nullif(l->>'categoria',''), categoria), saiu_do_relatorio = false,
      custo_origem = case when custo is null and nullif(l->>'custo','') is not null then nullif(l->>'custo_origem','') else custo_origem end,
      custo = coalesce(custo, nullif(l->>'custo','')::numeric)
    where conta_id = c and chave = l->>'chave';
    if found then n_atual := n_atual + 1;
    else
      insert into compras_linhas (conta_id, origem, relatorio_id, chave, data, numero_of, pedido, municipio, processo, empenho, codigo, produto_id,
        descritivo, und, unidades_item, und_aviso, qtde, venda, custo, custo_origem, marca, categoria)
      values (c, 'relatorio', rid, l->>'chave', nullif(l->>'data','')::date, nullif(l->>'of',''), nullif(l->>'pedido',''), l->>'municipio',
        nullif(l->>'processo',''), nullif(l->>'empenho',''), nullif(l->>'codigo',''), nullif(l->>'produto_id','')::uuid,
        l->>'descritivo', l->>'und', l->>'unidades_item', nullif(l->>'und_aviso',''), (l->>'qtde')::numeric, nullif(l->>'venda','')::numeric,
        nullif(l->>'custo','')::numeric, nullif(l->>'custo_origem',''), nullif(l->>'marca',''), nullif(l->>'categoria',''));
      n_novas := n_novas + 1;
    end if;
  end loop;
  if coalesce(rel->>'categoria','') <> '' then
    update compras_linhas set saiu_do_relatorio = true, atualizado_em = now()
    where conta_id = c and origem = 'relatorio' and status = '' and not saiu_do_relatorio
      and categoria = rel->>'categoria' and not (chave = any(chaves));
    get diagnostics n_saiu = row_count;
  end if;
  update compras_relatorios set novas = n_novas, atualizadas = n_atual where id = rid;
  return jsonb_build_object('relatorio', rid, 'novas', n_novas, 'atualizadas', n_atual, 'sairam', n_saiu);
end $$;
grant execute on function public.importar_compras(jsonb, jsonb) to authenticated;

-- Compras: coluna de fornecedor da cotação (preço por telefone) gravada mesmo sem preço (02/12/2026)
alter table public.compras_cotacoes add column if not exists fornecedores_extras text[] not null default '{}';

-- Compras: "Ordem de compra" na observação vira nº de OF; reenviar relatório antigo completa o nº nas linhas que estavam sem (02/12/2026)
create or replace function public.importar_compras(rel jsonb, linhas jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c uuid := public.minha_conta(); rid uuid; l jsonb; n_novas int := 0; n_atual int := 0; n_saiu int := 0; chaves text[] := '{}'; rep jsonb;
begin
  if not public.pode_alterar('demandas') then raise exception 'Sem permissão para alterar Compras.'; end if;
  rep := public.relatorio_compras_repetido(rel->>'assinatura', rel->>'periodo', linhas);
  if rep is not null then
    raise exception 'Este relatório já foi enviado em % (%, arquivo "%"%). Nada foi gravado.',
      to_char(((rep->>'em')::timestamptz) at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'), coalesce(rep->>'categoria', 'sem categoria'),
      coalesce(rep->>'arquivo', '—'), case when rep->>'por' is not null then ', por ' || (rep->>'por') else '' end;
  end if;
  insert into compras_relatorios (conta_id, por, arquivo, categoria, periodo, lidas, assinatura)
  values (c, rel->>'por', rel->>'arquivo', nullif(rel->>'categoria',''), rel->>'periodo', jsonb_array_length(linhas), nullif(rel->>'assinatura','')) returning id into rid;
  for l in select * from jsonb_array_elements(linhas) loop
    chaves := chaves || (l->>'chave');
    update compras_linhas set
      relatorio_id = rid, atualizado_em = now(), data = nullif(l->>'data','')::date, numero_of = coalesce(nullif(l->>'of',''), numero_of),
      municipio = l->>'municipio', processo = nullif(l->>'processo',''), empenho = nullif(l->>'empenho',''),
      produto_id = coalesce(nullif(l->>'produto_id','')::uuid, produto_id), descritivo = l->>'descritivo', und = l->>'und',
      unidades_item = l->>'unidades_item', und_aviso = nullif(l->>'und_aviso',''), qtde = (l->>'qtde')::numeric,
      venda = nullif(l->>'venda','')::numeric, marca = coalesce(marca, nullif(l->>'marca','')),
      categoria = coalesce(nullif(l->>'categoria',''), categoria), saiu_do_relatorio = false,
      custo_origem = case when custo is null and nullif(l->>'custo','') is not null then nullif(l->>'custo_origem','') else custo_origem end,
      custo = coalesce(custo, nullif(l->>'custo','')::numeric)
    where conta_id = c and chave = l->>'chave';
    if not found and nullif(l->>'of','') is not null and nullif(l->>'chave_sem_of','') is not null then
      -- linha gravada antes sem nº de OF (o leitor ainda não achava "Ordem de compra"): completa o nº e a chave, sem duplicar
      -- (OF digitada à mão antes fica como está)
      update compras_linhas set chave = l->>'chave', numero_of = coalesce(nullif(numero_of,''), l->>'of'), relatorio_id = rid, atualizado_em = now(),
        qtde = (l->>'qtde')::numeric, venda = nullif(l->>'venda','')::numeric, saiu_do_relatorio = false,
        processo = coalesce(nullif(l->>'processo',''), processo), empenho = coalesce(nullif(l->>'empenho',''), empenho)
      where conta_id = c and chave = l->>'chave_sem_of';
    end if;
    if found then n_atual := n_atual + 1;
    else
      insert into compras_linhas (conta_id, origem, relatorio_id, chave, data, numero_of, pedido, municipio, processo, empenho, codigo, produto_id,
        descritivo, und, unidades_item, und_aviso, qtde, venda, custo, custo_origem, marca, categoria)
      values (c, 'relatorio', rid, l->>'chave', nullif(l->>'data','')::date, nullif(l->>'of',''), nullif(l->>'pedido',''), l->>'municipio',
        nullif(l->>'processo',''), nullif(l->>'empenho',''), nullif(l->>'codigo',''), nullif(l->>'produto_id','')::uuid,
        l->>'descritivo', l->>'und', l->>'unidades_item', nullif(l->>'und_aviso',''), (l->>'qtde')::numeric, nullif(l->>'venda','')::numeric,
        nullif(l->>'custo','')::numeric, nullif(l->>'custo_origem',''), nullif(l->>'marca',''), nullif(l->>'categoria',''));
      n_novas := n_novas + 1;
    end if;
  end loop;
  if coalesce(rel->>'categoria','') <> '' then
    update compras_linhas set saiu_do_relatorio = true, atualizado_em = now()
    where conta_id = c and origem = 'relatorio' and status = '' and not saiu_do_relatorio
      and categoria = rel->>'categoria' and not (chave = any(chaves));
    get diagnostics n_saiu = row_count;
  end if;
  update compras_relatorios set novas = n_novas, atualizadas = n_atual where id = rid;
  return jsonb_build_object('relatorio', rid, 'novas', n_novas, 'atualizadas', n_atual, 'sairam', n_saiu);
end $$;
grant execute on function public.importar_compras(jsonb, jsonb) to authenticated;

-- =====================================================================
-- Financeiro (02/12/2026, pedido do dono): contas a receber das vendas PRIVADAS (fora das licitações).
-- Entram à mão, de orçamento aprovado (parcelas pela condição) ou pela leitura do PDF do boleto.
-- Área de permissão "financeiro" (Ver / Altera).
-- =====================================================================
create table if not exists public.fin_receber (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  criado_em timestamptz not null default now(),
  criado_por text,
  cliente_id uuid references public.clientes(id) on delete set null,
  cliente_nome text not null check (char_length(trim(cliente_nome)) between 1 and 200),
  cliente_doc text,
  orcamento_id uuid references public.orcamentos(id) on delete set null,
  descricao text,
  parcela integer not null default 1 check (parcela >= 1),
  parcelas integer not null default 1 check (parcelas >= 1),
  valor numeric(14,2) not null check (valor > 0),
  emissao date not null default (now() at time zone 'America/Sao_Paulo')::date,
  vencimento date not null,
  forma text not null default 'Boleto' check (forma in ('Boleto','Pix','Cartão','Dinheiro','Transferência','Cheque','Outro')),
  linha_digitavel text,
  nosso_numero text,
  banco text,
  status text not null default 'aberto' check (status in ('aberto','pago','cancelado')),
  pago_em date,
  valor_pago numeric(14,2),
  obs text,
  alterado_em timestamptz,
  alterado_por text
);
create index if not exists fin_receber_conta_venc_idx on public.fin_receber (conta_id, vencimento);
create index if not exists fin_receber_orc_idx on public.fin_receber (orcamento_id);
-- mesmo boleto não entra duas vezes
create unique index if not exists fin_receber_linha_idx on public.fin_receber (conta_id, linha_digitavel) where linha_digitavel is not null and status <> 'cancelado';

alter table public.fin_receber enable row level security;
drop policy if exists "so a minha conta" on public.fin_receber;
create policy "so a minha conta" on public.fin_receber as restrictive for all to authenticated
  using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.fin_receber;
create policy "ver" on public.fin_receber for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('financeiro')));
drop policy if exists "alterar" on public.fin_receber;
create policy "alterar" on public.fin_receber for all to authenticated using ((select public.pode_alterar('financeiro'))) with check ((select public.pode_alterar('financeiro')));

-- quem vê o Financeiro precisa ler clientes e orçamentos aprovados (para lançar as contas), mesmo sem a área Orçamentos
drop policy if exists "ver financeiro" on public.clientes;
create policy "ver financeiro" on public.clientes for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('financeiro')));
drop policy if exists "ver financeiro" on public.orcamentos;
create policy "ver financeiro" on public.orcamentos for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('financeiro')));


-- =====================================================================
-- Migração robo_lance_real (03/12/2026, autorização do dono no chat):
-- o robô pode dar lance real no Portal de Compras Públicas, só onde o DONO ligar:
--   robo_disputas.modo = 'lance' (por processo) + robo_itens.lance_liberado (item a item, com piso).
-- Só o dono (is_admin) liga, pelas funções robo_lance_real / robo_liberar_item; um gatilho
-- recusa qualquer outro caminho (insert/update direto pelo app).
-- =====================================================================
alter table public.robo_disputas drop constraint if exists robo_disputas_modo_check;
alter table public.robo_disputas add constraint robo_disputas_modo_check check (modo in ('observar', 'lance'));
alter table public.robo_disputas add column if not exists lance_por text, add column if not exists lance_em timestamptz;
alter table public.robo_itens add column if not exists lance_liberado boolean not null default false;

create or replace function public.robo_guarda_lance() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('licitapro.lance_ok', true), '') = 'sim' or current_user in ('service_role', 'postgres', 'supabase_admin') then
    return new;
  end if;
  if tg_table_name = 'robo_disputas' then
    if new.modo = 'lance' and (tg_op = 'INSERT' or old.modo is distinct from 'lance') then
      raise exception 'Lance real só pode ser ligado pelo dono da conta, no painel do robô.';
    end if;
  else
    if new.lance_liberado and (tg_op = 'INSERT' or not coalesce(old.lance_liberado, false)) then
      raise exception 'Lance real do item só pode ser liberado pelo dono da conta, no painel do robô.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists robo_guarda_lance on public.robo_disputas;
create trigger robo_guarda_lance before insert or update on public.robo_disputas for each row execute function public.robo_guarda_lance();
drop trigger if exists robo_guarda_lance on public.robo_itens;
create trigger robo_guarda_lance before insert or update on public.robo_itens for each row execute function public.robo_guarda_lance();

-- Liga/desliga o lance real de um processo. Ligar exige digitar LANCE REAL.
create or replace function public.robo_lance_real(p_processo uuid, p_ligar boolean, p_confirmacao text default '')
returns text language plpgsql security definer set search_path = public as $$
declare c uuid; quem text := lower(coalesce(auth.jwt()->>'email', ''));
begin
  if not public.is_admin() then raise exception 'Só o dono da conta liga o lance real.'; end if;
  select conta_id into c from processos where id = p_processo and conta_id = public.minha_conta();
  if c is null then raise exception 'Processo não encontrado.'; end if;
  if p_ligar and upper(trim(coalesce(p_confirmacao, ''))) <> 'LANCE REAL' then raise exception 'Para ligar, digite LANCE REAL.'; end if;
  perform set_config('licitapro.lance_ok', 'sim', true);
  insert into robo_disputas (processo_id, conta_id, ligado, modo, criado_por, lance_por, lance_em)
    values (p_processo, c, true, case when p_ligar then 'lance' else 'observar' end, 'manual', quem, now())
  on conflict (processo_id) do update set modo = excluded.modo, ligado = case when p_ligar then true else robo_disputas.ligado end,
    lance_por = quem, lance_em = now(), atualizado_em = now();
  if not p_ligar then update robo_itens set lance_liberado = false where processo_id = p_processo; end if;
  insert into robo_eventos (conta_id, processo_id, tipo, acao, motivo)
    values (c, p_processo, 'status', case when p_ligar then 'lance_real' else 'observar' end,
      case when p_ligar then 'LANCE REAL LIGADO pelo dono (' || quem || '). O robô só lança nos itens liberados, nunca abaixo do valor mínimo.'
           else 'Lance real desligado (' || quem || '): o robô volta a só observar.' end);
  return case when p_ligar then 'lance' else 'observar' end;
end $$;

-- Libera/bloqueia o lance real de um item. Liberar exige valor mínimo.
create or replace function public.robo_liberar_item(p_processo uuid, p_numero int, p_liberar boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare c uuid; piso numeric; quem text := lower(coalesce(auth.jwt()->>'email', ''));
begin
  if not public.is_admin() then raise exception 'Só o dono da conta libera o lance real do item.'; end if;
  select conta_id into c from processos where id = p_processo and conta_id = public.minha_conta();
  if c is null then raise exception 'Processo não encontrado.'; end if;
  if p_liberar then
    select valor_minimo into piso from itens where processo_id = p_processo and numero = p_numero;
    if piso is null or piso <= 0 then raise exception 'Item % sem valor mínimo: defina o valor mínimo antes de liberar o lance.', p_numero; end if;
  end if;
  perform set_config('licitapro.lance_ok', 'sim', true);
  insert into robo_itens (processo_id, conta_id, numero, lance_liberado) values (p_processo, c, p_numero, p_liberar)
  on conflict (processo_id, numero) do update set lance_liberado = excluded.lance_liberado, atualizado_em = now();
  insert into robo_eventos (conta_id, processo_id, numero, tipo, acao, motivo)
    values (c, p_processo, p_numero, 'status', case when p_liberar then 'item_liberado' else 'item_bloqueado' end,
      case when p_liberar then 'Lance real LIBERADO no item ' || p_numero || ' (valor mínimo R$ ' || to_char(piso, 'FM999G999G990D00') || ') por ' || quem || '.'
           else 'Lance real bloqueado no item ' || p_numero || ' por ' || quem || '.' end);
  return p_liberar;
end $$;
revoke all on function public.robo_lance_real(uuid, boolean, text) from public, anon;
revoke all on function public.robo_liberar_item(uuid, int, boolean) from public, anon;
grant execute on function public.robo_lance_real(uuid, boolean, text) to authenticated;
grant execute on function public.robo_liberar_item(uuid, int, boolean) to authenticated;

-- Migração robo_eventos_tipo_lance (03/12/2026): eventos de lance enviado/não enviado
alter table public.robo_eventos drop constraint if exists robo_eventos_tipo_check;
alter table public.robo_eventos add constraint robo_eventos_tipo_check check (tipo = any (array['decisao','erro','aviso','status','proposta','chat','lance']));

-- Migração arremate_estacoes (03/12/2026)
-- =====================================================================
-- Arremate Auraxis · robô de lances em vários computadores (03/12/2026, pedido do dono)
-- Cada pessoa da equipe tem o seu robô ("estação"): chave própria e o login do portal dessa pessoa.
-- Cada processo do dia é escolhido por uma estação (robo_disputas.estacao_id); nunca fica em duas.
-- Sem escolha, fica com a estação principal (a chave antiga da conta), como era antes.
-- =====================================================================

-- 1) Login do portal por pessoa (o mesmo login em dois computadores derruba a sessão do portal)
alter table public.acessos add column if not exists pessoa text;
comment on column public.acessos.pessoa is 'E-mail (equipe.email) da pessoa dona deste login; vazio = login da empresa';
alter table public.acessos drop constraint if exists acessos_empresa_id_portal_key;
drop index if exists public.acessos_empresa_id_portal_key;
create unique index if not exists acessos_emp_portal_pessoa on public.acessos (empresa_id, portal, (coalesce(pessoa, '')));

drop function if exists public.acessos_status();
create function public.acessos_status()
returns table(id uuid, empresa_id uuid, portal text, usuario text, observacao text, atualizado_em timestamptz, atualizado_por text, tem_senha boolean,
  sinc_em timestamptz, sinc_ok boolean, sinc_msg text, hist_em timestamptz, hist_msg text, pessoa text)
language sql stable security definer set search_path to 'public' as $$
  select a.id, a.empresa_id, a.portal, a.usuario, a.observacao, a.atualizado_em, a.atualizado_por, a.senha_id is not null, a.sinc_em, a.sinc_ok, a.sinc_msg, a.hist_em, a.hist_msg, a.pessoa
  from acessos a where public.pode_editar() and a.conta_id = public.minha_conta() order by a.portal, a.pessoa nulls first;
$$;
revoke execute on function public.acessos_status() from public, anon;
grant execute on function public.acessos_status() to authenticated;

create or replace function public.salvar_acesso(p_empresa uuid, p_portal text, p_usuario text, p_senha text, p_obs text, p_pessoa text)
returns uuid language plpgsql security definer set search_path to 'public', 'vault' as $$
declare
  v_id uuid; v_senha uuid; v_email text := lower(coalesce(auth.jwt()->>'email', ''));
  v_pessoa text := nullif(lower(trim(coalesce(p_pessoa, ''))), '');
begin
  if not public.is_admin() then raise exception 'Apenas o administrador pode cadastrar acessos'; end if;
  if not exists (select 1 from empresas where id = p_empresa and conta_id = public.minha_conta()) then raise exception 'Empresa não encontrada'; end if;
  if v_pessoa is not null and not exists (select 1 from equipe where email = v_pessoa and conta_id = public.minha_conta()) then raise exception 'Pessoa não encontrada na equipe'; end if;
  insert into acessos (empresa_id, portal, usuario, observacao, atualizado_em, atualizado_por, pessoa)
  values (p_empresa, p_portal, trim(p_usuario), nullif(trim(coalesce(p_obs, '')), ''), now(), v_email, v_pessoa)
  on conflict (empresa_id, portal, (coalesce(pessoa, ''))) do update
    set usuario = excluded.usuario, observacao = excluded.observacao, atualizado_em = now(), atualizado_por = v_email
  returning id, senha_id into v_id, v_senha;
  if p_senha is not null and length(p_senha) > 0 then
    if v_senha is null then
      v_senha := vault.create_secret(p_senha, 'licitapro-acesso-' || v_id::text, 'Senha de portal (LicitaPro)');
      update acessos set senha_id = v_senha where id = v_id;
    else
      perform vault.update_secret(v_senha, p_senha);
    end if;
  end if;
  return v_id;
end $$;
-- A versão antiga (sem pessoa) continua: grava o login da empresa
create or replace function public.salvar_acesso(p_empresa uuid, p_portal text, p_usuario text, p_senha text, p_obs text)
returns uuid language sql security definer set search_path to 'public' as $$
  select public.salvar_acesso(p_empresa, p_portal, p_usuario, p_senha, p_obs, null::text);
$$;
revoke execute on function public.salvar_acesso(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.salvar_acesso(uuid, text, text, text, text, text) to authenticated;

-- 2) Estações (computadores com o robô)
create table if not exists public.robo_estacoes (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  nome text not null,
  pessoa text,                 -- equipe.email do dono do computador (o login do portal vem de acessos.pessoa)
  chave_hash text unique,      -- SHA-256 da chave do robô (a chave só aparece uma vez, ao criar)
  principal boolean not null default false, -- a chave antiga da conta (contas.robo_hash); fica com os processos sem escolha
  versao int, sinal_em timestamptz, status text, mensagem text, maquina text,
  parado boolean not null default false,
  atualizado_por text,
  criado_em timestamptz not null default now(), criado_por text
);
create index if not exists robo_estacoes_conta on public.robo_estacoes (conta_id);
alter table public.robo_estacoes enable row level security;
drop policy if exists "so a minha conta" on public.robo_estacoes;
create policy "so a minha conta" on public.robo_estacoes as restrictive for all to authenticated
  using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "robo ver estacoes" on public.robo_estacoes;
create policy "robo ver estacoes" on public.robo_estacoes for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('robo')));
drop policy if exists "robo parar estacao" on public.robo_estacoes;
create policy "robo parar estacao" on public.robo_estacoes for update to authenticated using ((select public.is_equipe()) and (select public.tem_perm('robo')));
-- Pelo app só se lê o que aparece na tela e só se muda o botão Parar; chave, pessoa e nome só pelas funções do dono
revoke all on public.robo_estacoes from authenticated, anon;
grant select (id, conta_id, nome, pessoa, principal, versao, sinal_em, status, mensagem, maquina, parado, atualizado_por, criado_em, criado_por) on public.robo_estacoes to authenticated;
grant update (parado, atualizado_por) on public.robo_estacoes to authenticated;

-- A estação principal = a chave que a conta já tinha (o robô instalado continua igual)
insert into public.robo_estacoes (conta_id, nome, pessoa, chave_hash, principal, versao, sinal_em, status, mensagem, maquina)
select k.id, 'Computador principal', lower(c.dono), k.robo_hash, true, e.versao, e.sinal_em, e.status, e.mensagem, e.maquina
from public.contas k left join public.config c on c.conta_id = k.id left join public.robo_estado e on e.conta_id = k.id and e.id = 'pcp'
where k.robo_hash is not null and not exists (select 1 from public.robo_estacoes s where s.conta_id = k.id and s.principal);

-- 3) Quem participa de cada processo do dia
alter table public.robo_disputas add column if not exists estacao_id uuid references public.robo_estacoes(id) on delete set null;
alter table public.robo_disputas add column if not exists escolhido_por text;
alter table public.robo_disputas add column if not exists escolhido_em timestamptz;

-- 4) Funções do app
-- O robô é de cada PESSOA (login do LicitaPro), não do computador (pedido do dono, 03/12/2026):
-- quem baixa o robô no Arremate recebe uma chave só dele. Baixar de novo (outro computador) troca a chave:
-- o robô anterior para na hora (o mesmo login do portal em dois lugares derruba a sessão).
alter table public.robo_estacoes drop constraint if exists robo_estacoes_pessoa_unica;
create unique index if not exists robo_estacoes_pessoa_unica on public.robo_estacoes (conta_id, pessoa);

create or replace function public.robo_minha_chave(p_maquina text default null)
returns text language plpgsql security definer set search_path to 'public' as $$
declare v_chave text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_hash text := encode(sha256(convert_to(v_chave, 'UTF8')), 'hex');
  v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_nome text; v_id uuid; v_principal boolean;
begin
  if not (public.is_equipe() and public.pode_alterar('robo')) then raise exception 'Sem permissão para usar o robô (peça à Auraxis para liberar "Robô · Altera")'; end if;
  select nome into v_nome from equipe where email = v_email and conta_id = public.minha_conta();
  update robo_estacoes set chave_hash = v_hash, maquina = coalesce(nullif(trim(p_maquina), ''), maquina), parado = false, atualizado_por = v_email
    where conta_id = public.minha_conta() and pessoa = v_email returning id, principal into v_id, v_principal;
  if v_id is null then
    insert into robo_estacoes (nome, pessoa, chave_hash, maquina, criado_por) values (coalesce(v_nome, v_email), v_email, v_hash, nullif(trim(p_maquina), ''), v_email);
  elsif v_principal then
    update contas set robo_hash = v_hash where id = public.minha_conta(); -- a principal também é a chave antiga da conta
  end if;
  return v_chave;
end $$;

-- O dono desliga o robô de uma pessoa (a chave dela para de funcionar)
create or replace function public.robo_remover_estacao(p_estacao uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then raise exception 'Só o dono da conta desliga o robô de outra pessoa'; end if;
  if exists (select 1 from robo_estacoes where id = p_estacao and principal) then raise exception 'O robô principal não pode ser removido'; end if;
  update robo_disputas set estacao_id = null where estacao_id = p_estacao and coalesce(modo, 'observar') <> 'lance';
  delete from robo_estacoes where id = p_estacao and conta_id = public.minha_conta();
end $$;

-- Escolher (ou soltar) o processo. Livre: qualquer um da equipe com o robô pega para o seu robô.
-- Já escolhido por outra pessoa: só ela ou o dono troca. Com lance real ligado não troca.
create or replace function public.robo_escolher(p_processo uuid, p_estacao uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_atual uuid; v_modo text; v_dono_atual text; v_dono_novo text;
begin
  if not (public.is_equipe() and public.pode_alterar('robo')) then raise exception 'Sem permissão para o robô'; end if;
  if not exists (select 1 from processos where id = p_processo and conta_id = public.minha_conta()) then raise exception 'Processo não encontrado'; end if;
  if p_estacao is not null then
    select pessoa into v_dono_novo from robo_estacoes where id = p_estacao and conta_id = public.minha_conta();
    if not found then raise exception 'Robô não encontrado'; end if;
    if v_dono_novo is distinct from v_email and not public.is_admin() then raise exception 'Você só escolhe processos para o seu robô'; end if;
  end if;
  select estacao_id, modo into v_atual, v_modo from robo_disputas where processo_id = p_processo;
  if v_modo = 'lance' and v_atual is distinct from p_estacao then raise exception 'Lance real ligado neste processo: desligue antes de trocar de robô'; end if;
  if v_atual is not null and v_atual is distinct from p_estacao and not public.is_admin() then
    select pessoa into v_dono_atual from robo_estacoes where id = v_atual;
    if v_dono_atual is distinct from v_email then raise exception 'Este processo já foi escolhido por outra pessoa'; end if;
  end if;
  insert into robo_disputas (processo_id, ligado, criado_por, estacao_id, escolhido_por, escolhido_em)
  values (p_processo, true, v_email, p_estacao, v_email, now())
  on conflict (processo_id) do update set ligado = true, estacao_id = excluded.estacao_id, escolhido_por = excluded.escolhido_por, escolhido_em = now(), atualizado_em = now();
end $$;

revoke execute on function public.robo_minha_chave(text) from public, anon;
revoke execute on function public.robo_remover_estacao(uuid) from public, anon;
revoke execute on function public.robo_escolher(uuid, uuid) from public, anon;
grant execute on function public.robo_minha_chave(text) to authenticated;
grant execute on function public.robo_remover_estacao(uuid) to authenticated;
grant execute on function public.robo_escolher(uuid, uuid) to authenticated;

-- Migração arremate_varios_computadores (03/12/2026)
-- =====================================================================
-- Arremate Auraxis · vários computadores por pessoa (03/12/2026, pedido do dono)
-- "Quero poder deixar em mais de um computador, mas sem o outro parar" (casa e empresa).
-- Cada computador tem a sua chave (baixar em outro computador NÃO desliga o anterior).
-- O processo é da PESSOA (robo_disputas.pessoa). Dos computadores ligados dessa pessoa, só um
-- (o "titular") entra no portal: o mesmo login em dois lugares derruba a sessão do PCP.
-- O preferido manda quando está ligado; se ele cair ou for desligado, outro ligado assume sozinho.
-- Tudo fica na nuvem (banco); o computador só roda o programa e guarda a chave.
-- =====================================================================

alter table public.robo_estacoes drop constraint if exists robo_estacoes_pessoa_unica;
drop index if exists public.robo_estacoes_pessoa_unica;
create index if not exists robo_estacoes_pessoa on public.robo_estacoes (conta_id, pessoa);
alter table public.robo_estacoes add column if not exists titular boolean not null default false;
alter table public.robo_estacoes add column if not exists preferido boolean not null default false;
comment on column public.robo_estacoes.titular is 'Este computador é o que entra no portal pela pessoa agora (a função licita-robo decide)';
comment on column public.robo_estacoes.preferido is 'Computador escolhido pela pessoa: quando ligado, é ele que entra no portal';
update public.robo_estacoes set preferido = true, titular = true where principal;
grant select (titular, preferido) on public.robo_estacoes to authenticated;

-- O processo é de uma pessoa (vazio = do dono da conta, como antes)
alter table public.robo_disputas add column if not exists pessoa text;
comment on column public.robo_disputas.pessoa is 'equipe.email de quem participa deste processo no Arremate; vazio = dono da conta';
update public.robo_disputas d set pessoa = s.pessoa from public.robo_estacoes s where d.estacao_id = s.id and d.pessoa is null;

-- Baixar o robô num computador: cada download cria um computador novo da pessoa (os outros continuam).
drop function if exists public.robo_minha_chave(text);
create or replace function public.robo_minha_chave(p_nome text default null, p_maquina text default null)
returns text language plpgsql security definer set search_path to 'public' as $$
declare v_chave text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_hash text := encode(sha256(convert_to(v_chave, 'UTF8')), 'hex');
  v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_n int;
begin
  if not (public.is_equipe() and public.pode_alterar('robo')) then raise exception 'Sem permissão para usar o robô (peça à Auraxis para liberar "Robô · Altera")'; end if;
  select count(*) into v_n from robo_estacoes where conta_id = public.minha_conta() and pessoa = v_email;
  if v_n >= 5 then raise exception 'Você já tem 5 computadores com o robô. Remova um antes de baixar de novo.'; end if;
  insert into robo_estacoes (nome, pessoa, chave_hash, maquina, preferido, criado_por)
  values (coalesce(nullif(trim(p_nome), ''), 'Computador ' || (v_n + 1)), v_email, v_hash, nullif(trim(p_maquina), ''), v_n = 0, v_email);
  return v_chave;
end $$;

-- Escolher o computador preferido (ex.: hoje estou em casa)
create or replace function public.robo_usar_computador(p_estacao uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_pessoa text;
begin
  select pessoa into v_pessoa from robo_estacoes where id = p_estacao and conta_id = public.minha_conta();
  if not found then raise exception 'Computador não encontrado'; end if;
  if v_pessoa is distinct from v_email and not public.is_admin() then raise exception 'Você só escolhe os seus computadores'; end if;
  update robo_estacoes set preferido = (id = p_estacao), atualizado_por = v_email where conta_id = public.minha_conta() and pessoa is not distinct from v_pessoa;
end $$;

-- Renomear (ex.: "Casa", "Empresa")
create or replace function public.robo_renomear_computador(p_estacao uuid, p_nome text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_pessoa text;
begin
  select pessoa into v_pessoa from robo_estacoes where id = p_estacao and conta_id = public.minha_conta();
  if not found then raise exception 'Computador não encontrado'; end if;
  if v_pessoa is distinct from v_email and not public.is_admin() then raise exception 'Você só muda os seus computadores'; end if;
  if nullif(trim(p_nome), '') is null then raise exception 'Digite um nome'; end if;
  update robo_estacoes set nome = left(trim(p_nome), 40) where id = p_estacao;
end $$;

-- Remover um computador (a chave dele para de funcionar). A pessoa remove os seus; o dono, qualquer um.
create or replace function public.robo_remover_estacao(p_estacao uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_pessoa text; v_principal boolean;
begin
  select pessoa, principal into v_pessoa, v_principal from robo_estacoes where id = p_estacao and conta_id = public.minha_conta();
  if not found then raise exception 'Computador não encontrado'; end if;
  if v_principal then raise exception 'O computador principal não pode ser removido'; end if;
  if v_pessoa is distinct from v_email and not public.is_admin() then raise exception 'Você só remove os seus computadores'; end if;
  delete from robo_estacoes where id = p_estacao;
end $$;

-- Participar (ou soltar) um processo: o processo vai para os computadores da pessoa.
-- Livre: qualquer um com o robô pega para si. De outra pessoa: só ela ou o dono troca. Com lance real ligado não troca.
drop function if exists public.robo_escolher(uuid, uuid);
create or replace function public.robo_escolher(p_processo uuid, p_pessoa text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_novo text := nullif(lower(trim(coalesce(p_pessoa, ''))), '');
  v_atual text; v_modo text; v_tem boolean;
begin
  if not (public.is_equipe() and public.pode_alterar('robo')) then raise exception 'Sem permissão para o robô'; end if;
  if not exists (select 1 from processos where id = p_processo and conta_id = public.minha_conta()) then raise exception 'Processo não encontrado'; end if;
  if v_novo is not null then
    if not exists (select 1 from equipe where email = v_novo and conta_id = public.minha_conta()) then raise exception 'Pessoa não encontrada na equipe'; end if;
    if v_novo is distinct from v_email and not public.is_admin() then raise exception 'Você só escolhe processos para você'; end if;
  end if;
  select pessoa, modo, true into v_atual, v_modo, v_tem from robo_disputas where processo_id = p_processo;
  if v_modo = 'lance' and v_atual is distinct from v_novo then raise exception 'Lance real ligado neste processo: desligue antes de trocar de pessoa'; end if;
  if v_atual is not null and v_atual is distinct from v_novo and v_atual is distinct from v_email and not public.is_admin() then
    raise exception 'Este processo já foi escolhido por outra pessoa';
  end if;
  insert into robo_disputas (processo_id, ligado, criado_por, pessoa, escolhido_por, escolhido_em)
  values (p_processo, true, v_email, v_novo, v_email, now())
  on conflict (processo_id) do update set ligado = true, pessoa = excluded.pessoa, escolhido_por = excluded.escolhido_por, escolhido_em = now(), atualizado_em = now();
end $$;

revoke execute on function public.robo_minha_chave(text, text) from public, anon;
revoke execute on function public.robo_usar_computador(uuid) from public, anon;
revoke execute on function public.robo_renomear_computador(uuid, text) from public, anon;
revoke execute on function public.robo_remover_estacao(uuid) from public, anon;
revoke execute on function public.robo_escolher(uuid, text) from public, anon;
grant execute on function public.robo_minha_chave(text, text) to authenticated;
grant execute on function public.robo_usar_computador(uuid) to authenticated;
grant execute on function public.robo_renomear_computador(uuid, text) to authenticated;
grant execute on function public.robo_remover_estacao(uuid) to authenticated;
grant execute on function public.robo_escolher(uuid, text) to authenticated;

-- Migração arremate_participar_daqui (03/12/2026)
-- Arremate (03/12/2026, pedido do dono): sem "preferido". A pessoa participa do processo de qualquer computador:
-- "Participar deste computador" põe o processo no nome dela e faz desse computador o que entra no portal (titular).
-- O robô só entra no portal (login) nos processos com alguém participando e na hora da sessão; os outros ficam só
-- acompanhados pelos dados públicos. robo_estacoes.no_portal/acesso_id: o robô avisa quando está logado e com qual
-- login, para a leitura automática (licita-sinc) não entrar com o mesmo login e derrubar a sessão.
alter table public.robo_estacoes drop column if exists preferido;
alter table public.robo_estacoes add column if not exists no_portal boolean not null default false;
alter table public.robo_estacoes add column if not exists acesso_id uuid references public.acessos(id) on delete set null;
grant select (no_portal) on public.robo_estacoes to authenticated;
drop function if exists public.robo_usar_computador(uuid);
-- robo_minha_chave: o 1º computador da pessoa já nasce titular (sem preferido)
-- robo_participar(p_processo, p_estacao): processo no nome de quem clicou + este computador vira o titular da pessoa
-- (o texto completo das funções está na migração aplicada no Supabase: arremate_participar_daqui)

-- Migração arremate_sinc_pela_sessao (03/12/2026)
alter table public.robo_estacoes add column if not exists sinc_pedido_em timestamptz;

-- Migração arremate_ligou_aqui (03/12/2026)
alter table public.robo_estacoes add column if not exists ligado_em timestamptz;
grant select (ligado_em) on public.robo_estacoes to authenticated;
drop function if exists public.robo_participar(uuid, uuid);

-- Migração arremate_iniciar_disputa + arremate_escolher_limpa_inicio (03/12/2026)
alter table public.robo_disputas add column if not exists iniciada_em timestamptz;
comment on column public.robo_disputas.iniciada_em is 'Quando alguém clicou "Iniciar a disputa" (o robô abre a sala já); limpa ao parar';

create or replace function public.robo_escolher(p_processo uuid, p_pessoa text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', '')); v_novo text := nullif(lower(trim(coalesce(p_pessoa, ''))), '');
  v_atual text; v_modo text;
begin
  if not (public.is_equipe() and public.pode_alterar('robo')) then raise exception 'Sem permissão para o robô'; end if;
  if not exists (select 1 from processos where id = p_processo and conta_id = public.minha_conta()) then raise exception 'Processo não encontrado'; end if;
  if v_novo is not null then
    if not exists (select 1 from equipe where email = v_novo and conta_id = public.minha_conta()) then raise exception 'Pessoa não encontrada na equipe'; end if;
    if v_novo is distinct from v_email and not public.is_admin() then raise exception 'Você só escolhe processos para você'; end if;
  end if;
  select pessoa, modo into v_atual, v_modo from robo_disputas where processo_id = p_processo;
  if v_modo = 'lance' and v_atual is distinct from v_novo then raise exception 'Lance real ligado neste processo: desligue antes de trocar de pessoa'; end if;
  if v_atual is not null and v_atual is distinct from v_novo and v_atual is distinct from v_email and not public.is_admin() then
    raise exception 'Este processo já está com outra pessoa';
  end if;
  insert into robo_disputas (processo_id, ligado, criado_por, pessoa, escolhido_por, escolhido_em)
  values (p_processo, true, v_email, v_novo, v_email, now())
  on conflict (processo_id) do update set ligado = true, pessoa = excluded.pessoa, escolhido_por = excluded.escolhido_por, escolhido_em = now(), atualizado_em = now(),
    iniciada_em = case when excluded.pessoa is null then null else robo_disputas.iniciada_em end;
end $$;

-- Migração arremate_iniciar_pelo_app (03/12/2026)
-- Arremate (03/12/2026, decisão do dono): o robô fica ligado no computador da empresa (liga com o Windows).
-- "▶ Iniciar a disputa" no app só avisa a nuvem: o processo fica no nome de quem clicou e com a disputa iniciada;
-- o robô dessa pessoa que já está ligado entra na sala no próximo sinal. Nada precisa ser instalado onde se clica.
create or replace function public.robo_iniciar_disputa(p_processo uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt()->>'email', ''));
begin
  perform public.robo_escolher(p_processo, v_email);
  update robo_disputas set iniciada_em = now(), parado = false, atualizado_em = now() where processo_id = p_processo;
end $$;
revoke execute on function public.robo_iniciar_disputa(uuid) from public, anon;
grant execute on function public.robo_iniciar_disputa(uuid) to authenticated;

-- Migração arremate_metricas + robo_eventos_tipo_leitura (03/12/2026)
alter table public.robo_eventos drop constraint if exists robo_eventos_tipo_check;
alter table public.robo_eventos add constraint robo_eventos_tipo_check check (tipo = any (array['decisao','erro','aviso','status','proposta','chat','lance','leitura']));
-- robo_metricas(p_desde timestamptz) returns jsonb: métricas e alertas do robô (texto completo na migração aplicada no Supabase)

-- ===== Lance real por pessoa (migração robo_lance_real_por_pessoa, 03/12/2026) =====
-- Dono ou quem tem a permissão "robo_lance" (Auraxis libera), só nos processos no nome da pessoa e com o login PCP dela.
create or replace function public.pode_lance_real(p_processo uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or (
    public.pode_alterar('robo') and public.tem_perm('robo_lance')
    and exists (select 1 from robo_disputas d where d.processo_id = p_processo and d.conta_id = public.minha_conta()
                and d.pessoa = lower(coalesce(auth.jwt()->>'email', '')))
  );
$$;
-- robo_lance_real: troca "if not is_admin()" por "if not pode_lance_real(p_processo)" e, ao ligar sem ser o dono,
--   exige acessos (portal 'pcp', pessoa = quem, senha_id não nulo).
-- robo_liberar_item: troca "if not is_admin()" por "if not pode_lance_real(p_processo)".
-- robo_guarda_lance: só muda a mensagem (painel do robô, dono ou permissão Lance real).

-- ===== Financeiro completo (migrações financeiro_completo e financeiro_plano_de_contas, 04/12/2026) =====
-- Texto completo em supabase/migracoes/financeiro_completo.sql. Resumo:
-- fin_plano_modelo: plano de contas do sistema de gestão (175 contas; código, grupo, linha do DRE, tipo pagar/receber/ambos).
-- fin_categorias (conta_id, codigo, nome, grupo_codigo, grupo_nome, dre, tipo, ordem, ativo; unique conta_id+codigo):
--   cópia do modelo por conta (fin_criar_plano(p_conta)). dre: receita, deducoes, cmv, variaveis, fixas, financeiras,
--   receitas_financeiras, nao_resultado.
-- fin_bancos (nome, saldo_inicial, saldo_em, ativo): ponto de partida do fluxo de caixa.
-- fin_pagar: igual a fin_receber, com fornecedor_nome/doc, categoria_id, competencia, compra_pedido_id, banco_id;
--   índice único pela linha digitável.
-- fin_receber ganhou origem ('privado'|'licitacao'), processo_id, nota_fiscal, categoria_id, banco_id, competencia.
-- RLS: minha conta + tem_perm('financeiro') para ver, pode_alterar('financeiro') para mudar.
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

-- clientes_docs_dispensados (05/12/2026)
alter table clientes add column if not exists docs_dispensados jsonb not null default '{}'::jsonb;

-- Migração site_loja_wix (07/12/2026) · Orçamentos → 🌐 Site: liga a loja do site (Wix Stores) aos produtos do PDV
-- para o LicitaPro publicar preço e estoque no site (pedido do dono). A chave da API do Wix fica só nos Secrets
-- das Edge Functions (WIX_API_KEY_<CODIGO>); o id do site (não é segredo) fica em orcamentos_config.dados.site.
create table if not exists public.site_produtos (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  plataforma text not null default 'wix',
  ext_id text not null,                       -- id do produto na loja
  variante_id text not null default '',       -- '' = produto sem opções; senão o id da variação
  nome text not null, sku text, marca text, url text,
  preco numeric(12,2),                        -- preço atual no site
  visivel boolean, rastreia boolean, quantidade integer, em_estoque boolean,
  tem_opcoes boolean not null default false,  -- produto com tamanhos/cores: por ora não é atualizado sozinho
  inventario_id text, revisao text,           -- usados na publicação (Catálogo V3 do Wix)
  produto_id uuid references public.produtos(id) on delete set null, -- produto do PDV ligado
  ligado_como text check (ligado_como in ('codigo','nome','manual')),
  ligado_por text, ligado_em timestamptz,
  preco_manual numeric(12,2),                 -- preço fixo do site (manda sobre custo × markup)
  nao_mexer boolean not null default false,   -- o LicitaPro nunca muda este produto
  lido_em timestamptz not null default now(),
  unique (conta_id, plataforma, ext_id, variante_id)
);
create index if not exists site_produtos_prod_idx on public.site_produtos (conta_id, produto_id);

create table if not exists public.site_publicacoes (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  em timestamptz not null default now(), por text,
  mudancas jsonb not null default '[]'::jsonb,  -- [{site_produto_id, nome, de:{}, para:{}}]
  ok integer not null default 0, falhas jsonb not null default '[]'::jsonb
);

do $$
declare t text;
begin
  foreach t in array array['site_produtos','site_publicacoes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "so a minha conta" on public.%I', t);
    execute format('create policy "so a minha conta" on public.%I as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()))', t);
    execute format('drop policy if exists "ver" on public.%I', t);
    execute format('create policy "ver" on public.%I for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm(''orcamentos'')))', t);
    execute format('drop policy if exists "alterar" on public.%I', t);
    execute format('create policy "alterar" on public.%I for all to authenticated using ((select public.pode_alterar(''orcamentos''))) with check ((select public.pode_alterar(''orcamentos'')))', t);
  end loop;
end $$;
-- Migração site_preco_calculado (07/12/2026) · guarda o preço calculado pelo LicitaPro (custo × 1,55) de cada produto
-- do site, junto com o preço que o site tinha, para o estudo de preços com outros sites (pedido do dono).
alter table public.site_produtos
  add column if not exists preco_calculado numeric(12,2),   -- custo × (1 + markup) no momento do cálculo
  add column if not exists custo_calculo numeric(12,4),     -- custo do PDV usado
  add column if not exists markup_calculo numeric(8,4),
  add column if not exists preco_site_calculo numeric(12,2),-- preço que o site tinha no momento
  add column if not exists calculado_em timestamptz;

-- Migração site_conferencia (07/12/2026) · o dono quer conferir cada produto do site (ligação com o PDV) antes de publicar.
-- Só produto conferido pode ter preço/estoque publicado (o modo "tudo esgotado" continua valendo para todos).
alter table public.site_produtos
  add column if not exists conferido_por text,
  add column if not exists conferido_em timestamptz;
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
-- Migração fin_dividas (09/12/2026) · Financeiro → 💳 Dívidas: cadastro de empréstimos/parcelamentos e plano de pagamento.
create table if not exists public.fin_dividas (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  credor text not null,
  tipo text not null default 'banco' check (tipo in ('banco','pessoa','imposto','financiamento','fornecedor','outro')),
  saldo numeric not null default 0,
  juros_mes numeric not null default 0,
  parcela numeric,
  parcelas_restantes integer,
  so_juros boolean not null default false,
  dia_vencimento integer check (dia_vencimento between 1 and 31),
  garantia text,
  negociavel boolean not null default true,
  prioridade integer,
  ativo boolean not null default true,
  obs text,
  criado_em timestamptz not null default now(),
  criado_por text,
  alterado_em timestamptz,
  alterado_por text
);
create index if not exists fin_dividas_conta on public.fin_dividas(conta_id);
alter table public.fin_dividas enable row level security;
drop policy if exists "so a minha conta" on public.fin_dividas;
create policy "so a minha conta" on public.fin_dividas as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.fin_dividas;
create policy "ver" on public.fin_dividas for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('financeiro')));
drop policy if exists "alterar" on public.fin_dividas;
create policy "alterar" on public.fin_dividas for all to authenticated using ((select public.pode_alterar('financeiro'))) with check ((select public.pode_alterar('financeiro')));

-- Ajustes do plano (quanto dá para pagar por mês, estratégia, ordem manual): um por conta.
create table if not exists public.fin_dividas_plano (
  conta_id uuid primary key default public.minha_conta() references public.contas(id) on delete cascade,
  dados jsonb not null default '{}'::jsonb,
  alterado_por text,
  alterado_em timestamptz not null default now()
);
alter table public.fin_dividas_plano enable row level security;
drop policy if exists "so a minha conta" on public.fin_dividas_plano;
create policy "so a minha conta" on public.fin_dividas_plano as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.fin_dividas_plano;
create policy "ver" on public.fin_dividas_plano for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('financeiro')));
drop policy if exists "alterar" on public.fin_dividas_plano;
create policy "alterar" on public.fin_dividas_plano for all to authenticated using ((select public.pode_alterar('financeiro'))) with check ((select public.pode_alterar('financeiro')));
-- Migração fin_conciliacao (09/12/2026) · Financeiro → 🏦 Conciliação bancária. Texto completo em supabase/migracoes/fin_conciliacao.sql.
-- fin_extrato_importacoes (banco_id, arquivo, formato, inicio, fim, linhas, novas, criado_por): cada extrato enviado.
-- fin_extrato_linhas (banco_id, importacao_id, chave, data, valor (+ entrada / − saída), descricao, fitid,
--   status pendente/conciliado/ignorado, vinculo_tipo pagar/receber, vinculo_id, baixou, criou, conciliado_em/por);
--   unique (conta_id, banco_id, chave): chave = FITID do OFX ou data|valor|descrição#n → reenviar não duplica.
-- RPCs (security invoker, exigem pode_alterar('financeiro')): fin_conciliar(linha, tipo, título, por) baixa o título
--   em aberto com a data/valor/banco do extrato (ou só liga o já pago); fin_conciliar_novo(linha, categoria, nome, descricao, por)
--   cria o título já pago; fin_desconciliar(linha) reabre o que a conciliação baixou e apaga o que ela criou.
-- RLS igual às outras fin_*.

-- Migração robo_estacoes_navegador (09/12/2026): navegador do robô escolhido pela nuvem (robô v17 obedece antes do config.env)
alter table public.robo_estacoes add column if not exists navegador text check (navegador in ('chrome','msedge'));

-- =====================================================================
-- Migração processos_checklist (11/12/2026): passos feitos pela equipe em cada processo.
-- Compras.gov.br: { minimo: valor final mínimo cadastrado, app: notificações do aplicativo ligadas }
-- =====================================================================
alter table public.processos add column if not exists checklist jsonb not null default '{}'::jsonb;

-- =====================================================================
-- Migração contas_modulos (11/12/2026): módulos por cliente. contas.modulos = lista do que a conta tem além do pacote base
-- ('demandas','orcamentos','prospeccao','financeiro','site'); conta nova começa só com o base. Só a Auraxis muda (licita-contas).
-- =====================================================================
alter table public.contas add column if not exists modulos jsonb not null default '[]'::jsonb check (jsonb_typeof(modulos) = 'array');
create or replace function public.conta_tem(p text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select p not in ('demandas','orcamentos','prospeccao','financeiro','site')
    or exists (select 1 from contas c where c.id = public.minha_conta()
      and c.modulos ? p and (p not in ('prospeccao','site') or c.modulos ? 'orcamentos'));
$$;
revoke execute on function public.conta_tem(text) from public, anon;
grant execute on function public.conta_tem(text) to authenticated, service_role;
-- tem_perm(p) e pode_alterar(a) passaram a exigir conta_tem(área) antes da permissão (vale também para o administrador da conta):
create or replace function public.tem_perm(p text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.conta_tem(regexp_replace(p, '_alterar$', '')) and (public.is_admin() or exists (
    select 1 from equipe e join contas k on k.id = e.conta_id and k.ativa
    where e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo
      and coalesce((e.permissoes->>p)::boolean, false)
  ));
$$;
create or replace function public.pode_alterar(a text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.conta_tem(a) and (public.is_admin() or (public.is_equipe() and public.tem_perm(a) and public.tem_perm(a || '_alterar')));
$$;
-- meu_acesso(): conta também devolve 'modulos'. Regras restritivas "modulo site" (site_produtos, site_publicacoes) e
-- "modulo prospeccao" (prospects, prospeccao_segmentos, prospeccao_cidades) com conta_tem(...).

-- Migração produto_para_todos (11/12/2026): funções para qualquer cliente.
-- criar_conta_dados(conta): radar já na UF da empresa (contas.uf) e SEM segmentos/cidades da Prospecção (não chama mais prospeccao_padrao).
-- prospeccao_segmentos_saude(): inclui os 11 segmentos da saúde só para quem pedir (pode_alterar orcamentos + módulo prospeccao).
-- fin_criar_plano_simples(): plano de contas de 43 contas para qualquer empresa (só se a conta ainda não tem plano).

-- Migração contratos_documentos (10/12/2026, pedido do dono): guarda dentro do LicitaPro os PDFs dos contratos, atas e aditivos.
-- Storage privado "contratos-docs", caminho <conta_id>/<arquivo>; só a própria conta lê (contratos) e grava (contratos_alterar).
create table if not exists public.contrato_documentos (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  contrato_id uuid references public.contratos(id) on delete set null,
  processo_id uuid references public.processos(id) on delete set null,
  caminho text not null unique, nome_arquivo text not null, bytes integer,
  origem text not null default 'manual' check (origem in ('manual','email','drive')),
  origem_ref text,                             -- id do e-mail ou caminho no Drive
  obs text, enviado_em timestamptz not null default now(), enviado_por text
);
create index if not exists contrato_documentos_contrato_idx on public.contrato_documentos (contrato_id);
create index if not exists contrato_documentos_processo_idx on public.contrato_documentos (processo_id);
alter table public.contrato_documentos enable row level security;
drop policy if exists "so a minha conta" on public.contrato_documentos;
create policy "so a minha conta" on public.contrato_documentos as restrictive for all to authenticated
  using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.contrato_documentos;
create policy "ver" on public.contrato_documentos for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('contratos')));
drop policy if exists "alterar" on public.contrato_documentos;
create policy "alterar" on public.contrato_documentos for all to authenticated using ((select public.pode_alterar('contratos'))) with check ((select public.pode_alterar('contratos')));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contratos-docs', 'contratos-docs', false, 52428800, array['application/pdf','image/jpeg','image/png','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;
drop policy if exists "contratos-docs ver" on storage.objects;
create policy "contratos-docs ver" on storage.objects for select to authenticated
  using (bucket_id = 'contratos-docs' and (storage.foldername(name))[1] = (select public.minha_conta())::text
         and (select public.is_equipe()) and (select public.tem_perm('contratos')));
drop policy if exists "contratos-docs enviar" on storage.objects;
create policy "contratos-docs enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'contratos-docs' and (storage.foldername(name))[1] = (select public.minha_conta())::text
              and (select public.pode_alterar('contratos')));
drop policy if exists "contratos-docs apagar" on storage.objects;
create policy "contratos-docs apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'contratos-docs' and (storage.foldername(name))[1] = (select public.minha_conta())::text
         and (select public.pode_alterar('contratos')));
-- =====================================================================
-- Migração ordens_por_contrato (11/12/2026) · Contratos → "OFs por contrato"
-- OFs lidas do e-mail (origem 'email', origem_id = id do arquivo lido). Item da OF sem item
-- ganho correspondente fica com ganho_id nulo ("a conferir"). OF com `cancelada` preenchida
-- (o motivo) não entra no saldo. A mesma OF pode trazer o mesmo item duas vezes.
-- =====================================================================
alter table public.ordens_fornecimento
  add column if not exists valor_total numeric,
  add column if not exists origem text not null default 'manual',
  add column if not exists origem_id text,
  add column if not exists arquivo text,
  add column if not exists referencia text,
  add column if not exists cancelada text;
create unique index if not exists ordens_origem_idx on public.ordens_fornecimento (conta_id, origem, origem_id) where origem_id is not null;
alter table public.ordem_itens
  alter column ganho_id drop not null,
  add column if not exists descricao text,
  add column if not exists unidade text,
  add column if not exists valor_unitario numeric,
  add column if not exists valor_total numeric;
alter table public.ordem_itens drop constraint if exists ordem_itens_ordem_id_ganho_id_key;
create index if not exists ordem_itens_ordem_idx on public.ordem_itens (ordem_id);
create or replace function public.ordem_itens_saldo() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare g uuid;
begin
  for g in select distinct x from unnest(array[case when tg_op <> 'INSERT' then old.ganho_id end, case when tg_op <> 'DELETE' then new.ganho_id end]) x where x is not null loop
    update itens_ganhos set quantidade_entregue = (select coalesce(sum(i.quantidade), 0) from ordem_itens i join ordens_fornecimento o on o.id = i.ordem_id where i.ganho_id = g and o.cancelada is null) where id = g;
  end loop;
  return null;
end $function$;
create or replace function public.ordens_cancelada_saldo() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  update itens_ganhos ig set quantidade_entregue = (select coalesce(sum(i.quantidade), 0) from ordem_itens i join ordens_fornecimento o on o.id = i.ordem_id where i.ganho_id = ig.id and o.cancelada is null)
   where ig.id in (select ganho_id from ordem_itens where ordem_id = new.id and ganho_id is not null);
  return null;
end $function$;
revoke execute on function public.ordens_cancelada_saldo() from public, anon, authenticated;
drop trigger if exists ordens_cancelada_saldo on public.ordens_fornecimento;
create trigger ordens_cancelada_saldo after update of cancelada on public.ordens_fornecimento
  for each row when (old.cancelada is distinct from new.cancelada) execute function public.ordens_cancelada_saldo();

-- Migração radar_pelo_objeto (11/12/2026, pedido do dono): a Busca de Editais lê todos os tipos de licitação e
-- seleciona só pelo objeto. radar_leituras = até onde foi cada leitura do PNCP (estado × tipo × dia); só a função usa.
create table if not exists public.radar_leituras (
  uf text not null, modalidade int not null, dia date not null,
  pagina int not null default 1,          -- próxima página a ler
  iniciada_em timestamptz, concluida_em timestamptz,
  fechada boolean not null default false, -- dia já encerrado e lido até o fim
  falhou_em timestamptz,
  primary key (uf, modalidade, dia)
);
alter table public.radar_leituras enable row level security;
revoke all on public.radar_leituras from anon, authenticated;
-- Empresa ou estado novo recebe os editais abertos que outra empresa do mesmo estado já tem (só dados públicos do PNCP).
create or replace function public.radar_igualar() returns integer
language plpgsql security definer set search_path to 'public' as $function$
declare n int;
begin
  insert into editais (conta_id, controle_pncp, cnpj, ano, seq, orgao, unidade, municipio, uf, modalidade_id, modalidade, numero, processo_num, objeto, valor_estimado, srp, abertura_propostas, encerramento_propostas, publicado_em, atualizado_pncp, link_origem, sistema, portal, situacao, municipio_ibge)
  select x.conta, e.controle_pncp, e.cnpj, e.ano, e.seq, e.orgao, e.unidade, e.municipio, e.uf, e.modalidade_id, e.modalidade, e.numero, e.processo_num, e.objeto, e.valor_estimado, e.srp, e.abertura_propostas, e.encerramento_propostas, e.publicado_em, e.atualizado_pncp, e.link_origem, e.sistema, e.portal, e.situacao, e.municipio_ibge
    from (select distinct on (controle_pncp) * from editais where encerramento_propostas >= now() order by controle_pncp, updated_at desc) e
    join (select c.id conta, u.uf from contas c left join config f on f.conta_id = c.id
           cross join lateral unnest(case when cardinality(f.ufs) > 0 then f.ufs else array[coalesce(f.uf, c.uf, 'MG')] end) u(uf) where c.ativa) x on x.uf = e.uf
   where not exists (select 1 from editais k where k.conta_id = x.conta and k.controle_pncp = e.controle_pncp)
   limit 2000
  on conflict (conta_id, controle_pncp) do nothing;
  get diagnostics n = row_count;
  return n;
end $function$;
revoke execute on function public.radar_igualar() from public, anon, authenticated;
-- Agendador: licita-radar passa a rodar a cada 10 min ('3-59/10 * * * *').

-- =====================================================================
-- Migração protecao_dados (12/12/2026, pedido do dono: proteger os dados dos clientes)
-- =====================================================================
create policy "auraxis publica versao do robo" on public.robo_arquivos for all to authenticated using (public.is_auraxis()) with check (public.is_auraxis());
-- Equipe: pelo app só bloquear/liberar; cadastro, nome, perfil, permissões e senhas só pela função licita-contas
revoke insert, update, delete on public.equipe from authenticated;
grant update (ativo) on public.equipe to authenticated;
-- Sem login não se alcança tabela nem função (exceto conta_publica, usada na tela de entrada)
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from anon;
alter default privileges for role postgres revoke execute on functions from public;
-- (todas as funções do public: revoke execute from public, anon; grant authenticated/service_role onde já tinham)
-- Tabelas internas/rascunho sem acesso pelo app
-- (as 6 tabelas de rascunho do Site, _bkp_site_produtos_0712/0912, _cand_site, _lab, _map_site e _par_site, foram apagadas em 29/12/2026: migração apagar_rascunhos_do_site)
revoke all on public.licitar_varredura, public.prospeccao_cache, public.sequencias from authenticated;
alter function public.itens_ganhos_tocar() set search_path = public;
alter function public.contratos_tocar() set search_path = public;
alter function public.robo_guarda_lance() set search_path = public;
-- reclassificar_editais: login sem empresa é recusado; fin_criar_plano: pelo app só na própria conta

-- ==============================================================-- Migrações controle_so_auraxis e auraxis_dono_suporte (14/12/2026, pedido do dono: Fase 1)
-- Só o administrador Auraxis mexe em pessoas, senhas, empresas (CNPJ), logins dos portais e Telegram.
-- O texto completo de cada função está em supabase_migrations.schema_migrations (nome da migração).
-- =====================================================================
drop policy if exists "admin gerencia equipe" on public.equipe;
revoke insert, update, delete on public.equipe from authenticated;
drop policy if exists "admin gerencia empresas" on public.empresas;
revoke insert, update, delete on public.empresas from authenticated;
revoke insert, update, delete on public.acessos from authenticated;
revoke update on public.config from authenticated;
grant update (uf, ufs, modalidades, markup_minimo, atualizado_em) on public.config to authenticated;
revoke execute on function public.salvar_acesso(uuid, text, text, text, text), public.salvar_acesso(uuid, text, text, text, text, text),
  public.remover_acesso(uuid), public.definir_telegram(text, text, boolean) from authenticated;
-- Administradores Auraxis: Dono (tudo) e Suporte (atende clientes); verificação em duas etapas obrigatória
alter table public.auraxis_admins add column if not exists nome text,
  add column if not exists papel text not null default 'dono' check (papel in ('dono','suporte')),
  add column if not exists ativo boolean not null default true,
  add column if not exists trocar_senha boolean not null default false,
  add column if not exists criado_por text;
revoke all on public.auraxis_admins from anon, authenticated;
-- Registro de tudo que a Auraxis faz (só a função licita-contas e as ax_* escrevem; o painel lê por ax_registro)
create table if not exists public.auraxis_registro (
  id bigserial primary key, em timestamptz not null default now(), quem text not null, papel text, conta_id uuid,
  acao text not null, alvo text, detalhe jsonb not null default '{}'::jsonb);
alter table public.auraxis_registro enable row level security;
revoke all on public.auraxis_registro from anon, authenticated;
-- auraxis_listado() = está na lista e ativo; is_auraxis() = listado E aal2 (fez a verificação em duas etapas nesta sessão);
-- auraxis_papel(); ax_exigir(); ax_registrar() (só service/definer); ax_registro(conta, limite);
-- ax_empresas, ax_salvar_empresa, ax_acessos, ax_salvar_acesso, ax_remover_acesso, ax_telegram, ax_definir_telegram (todas com ax_exigir e registro);
-- meu_acesso() devolve auraxis, auraxis_ok e auraxis_papel; senha_criada() também vale para auraxis_admins.
-- Migração fin_conferir (14/12/2026) · fin_receber.conferir e fin_pagar.conferir (boolean, padrão false): título importado do
-- Ouro Web com status ainda sem comprovação ("A confirmar"). fin_conciliar limpa a marca; título já pago ligado ao extrato
-- fica com a data/valor/banco do extrato. Texto completo em supabase/migracoes/fin_conferir.sql.

-- Migração fin_origens (14/12/2026) · fin_origens (conta_id, tipo pagar|receber, chave, nome, doc, categoria_id, ambiguo,
-- outros_nomes, vezes, exemplo): o que a Conciliação aprendeu sobre a origem do dinheiro (cnpj:/cpf:/ag:/ibge:/txt:).
-- RPC fin_aprender_origem(p_tipo, p_chaves, p_nome, p_doc, p_categoria, p_exemplo, p_por). Texto completo em supabase/migracoes/fin_origens.sql.

-- Migração fin_emissao_padrao (14/12/2026) · trigger: emissão vazia em fin_pagar/fin_receber vira pago_em, senão vencimento. Texto em supabase/migracoes/fin_emissao_padrao.sql.
-- Migração fin_juros_ligados (14/12/2026) · trigger fin_pagar_juros: conta a pagar paga acima do valor → juros em lançamento ligado (4361, documento JUROS:<id>); título fica com valor_pago = valor. Texto em supabase/migracoes/fin_juros_ligados.sql.
-- Migração fin_conciliar_varios (14/12/2026) · fin_extrato_linhas.extras (jsonb [{id, baixou}]): uma linha do extrato liga vários títulos; RPC fin_conciliar_varios; fin_desconciliar reabre os extras; fin_titulo_ja_ligado.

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

-- =====================================================================
-- Migração fin_orgaos_pagamentos (14/12/2026) · Financeiro → 🏦 Conciliação → 🏛 Pagamentos dos órgãos (TCE-MG).
-- Pagamentos feitos pelos órgãos públicos à empresa, lidos do arquivo "Despesas" do Portal de Dados Abertos do TCE-MG
-- (baixado à mão e enviado no app; leitor em src/tce.js). Um por pagamento do SICOM: chave = IBGE|seq_pagamento,
-- então reenviar o arquivo do mês seguinte só acrescenta/atualiza. Servem para ligar cada crédito do extrato às notas pagas.
-- =====================================================================
create table if not exists public.fin_orgaos_pagamentos (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  fonte text not null default 'tce-mg',
  chave text not null,                       -- IBGE7|seq_pagamento
  ibge text not null,
  municipio text,
  orgao text,                                -- seq_orgao do SICOM (prefeitura, fundo, câmara… do município)
  cod_orgao text,
  cnpj text,                                 -- credor (CNPJ da empresa da conta)
  data date,                                 -- data do pagamento
  valor numeric(14,2) not null default 0,    -- valor pago
  retido numeric(14,2) not null default 0,   -- retenção (IR, ISS…)
  anulado numeric(14,2) not null default 0,
  liquido numeric(14,2) not null default 0,  -- o que deve cair no banco
  ordem text, empenho text, liquidacao text,
  banco text, agencia text, conta_bancaria text, data_ob date, -- de onde saiu (conta do órgão)
  nfs jsonb not null default '[]'::jsonb,    -- [{ numero, serie, emissao, valor, chave }]
  arquivo text,
  lido_em timestamptz not null default now(),
  lido_por text,
  unique (conta_id, fonte, chave)
);
create index if not exists fin_orgaos_pagamentos_data on public.fin_orgaos_pagamentos(conta_id, data);
alter table public.fin_orgaos_pagamentos enable row level security;
drop policy if exists "so a minha conta" on public.fin_orgaos_pagamentos;
create policy "so a minha conta" on public.fin_orgaos_pagamentos as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.fin_orgaos_pagamentos;
create policy "ver" on public.fin_orgaos_pagamentos for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm('financeiro')));
drop policy if exists "alterar" on public.fin_orgaos_pagamentos;
create policy "alterar" on public.fin_orgaos_pagamentos for all to authenticated using ((select public.pode_alterar('financeiro'))) with check ((select public.pode_alterar('financeiro')));

-- Migração contas_convite (17/12/2026, pedido do dono: o código de cada cliente fica só com a Auraxis)
-- contas.convite (12 caracteres aleatórios, único; padrão novo_convite()): o link da empresa é ...#entrar/<convite>.
-- conta_convite(p_convite) (anon) devolve codigo/nome/logo para prender o aparelho; conta_publica (pelo código) fechada.
-- ax_convite(p_conta, p_novo) = Auraxis vê/gera convite novo (registro 'convite_novo').
-- meu_acesso.conta.convite só para o administrador da conta. Os logins continuam <nome>.<codigo>@contas.licitapro.invalid.

-- Migração contas_celular_abas (17/12/2026, pedido do dono: a Auraxis escolhe o que cada cliente vê no celular)
-- contas.celular_abas text[] (ordem = ordem da barra; null = todas as seções que funcionam no celular; Ajustes sempre).
-- ax_celular(p_conta) / ax_celular_salvar(p_conta, p_abas) (Auraxis, com registro 'celular_abas'); meu_acesso.conta.celular.
-- Mirafarma: radar, financeiro, contratos, processos, orcamentos.

-- ---------------------------------------------------------------------
-- 18/12/2026 (pedido do dono): vários administradores por empresa (ex.: sócios) e a Auraxis desliga/remove qualquer pessoa.
-- Migrações equipe_guarda_auraxis_desliga_dono + varios_administradores_por_conta.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from equipe e join contas k on k.id = e.conta_id and k.ativa
    where e.email = lower(coalesce(auth.jwt()->>'email', '')) and e.ativo and e.papel = 'admin'
  );
$$;

create or replace function public.equipe_guarda()
returns trigger language plpgsql security definer set search_path = public as $$
declare d text;
begin
  select lower(dono) into d from config where conta_id = new.conta_id;
  -- O dono (1º administrador) só é desligado ou rebaixado pela Auraxis (função licita-contas, chave de serviço)
  if tg_op = 'UPDATE' and d is not null and lower(old.email) = d
     and coalesce(auth.jwt()->>'role', '') <> 'service_role'
     and (new.papel <> 'admin' or not new.ativo or lower(new.email) <> d) then
    raise exception 'O acesso do dono do sistema não pode ser alterado';
  end if;
  if tg_op = 'UPDATE' and new.conta_id is distinct from old.conta_id then
    raise exception 'Não é possível mudar a pessoa de conta';
  end if;
  if coalesce(auth.jwt()->>'role', '') = 'authenticated' and not public.is_auraxis()
     and (tg_op = 'INSERT' or new.papel is distinct from old.papel or new.permissoes is distinct from old.permissoes) then
    raise exception 'Só o administrador Auraxis muda perfil e permissões';
  end if;
  return new;
end $$;

-- Migração conectores_por_empresa (23/12/2026): contas.conectores text[] not null default '{}' (ouroweb, anual, tce; só a Auraxis liga);
-- ax_conectores(p_conta) / ax_conectores_salvar(p_conta, p_lista) (Auraxis, com registro); meu_acesso.conta.conectores.
-- Texto completo em supabase/migracoes/conectores_por_empresa.sql.

-- 23/12/2026: migração relatorios_pdv_e_preenchimento_a_mao (supabase/migracoes/): conector 'pdv' (PDFs do PDV em Estoque e Compras, só na Mirafarma) aceito em ax_conectores_salvar; RPC alterar_produto_venda(p jsonb) altera descrição, unidade, marca, saldo e custo (produto_custos fornecedor 'Manual') de produto de venda da própria conta.

-- 23/12/2026: migração uso_cota (supabase/migracoes/): tabela uso_mensal (mes, conta, chamadas, bytes; sem regra, só funções), uso_registrar(p_chamadas, p_bytes) (app manda o que mediu; teto por chamada) e ax_uso() (Auraxis: chamadas agendadas do cron + app, saída de dados do app, tamanho do banco e dos arquivos, limites do plano).

-- 23/12/2026: migrações acompanhar_sem_chamada_a_toa (tabela fontes_pausa; o cron licita-acompanhar só chama a função se há processo na hora e o PNCP não está em pausa) e recarga_so_do_que_mudou (coluna mexido_em + trigger marcar_mexido em fin_receber, fin_pagar, fin_extrato_linhas, compras_linhas e produtos). Arquivos em supabase/migracoes/.

-- 23/12/2026: migração limpeza_do_que_e_antigo: função limpar_antigos() + cron 'licita-limpar-antigos' (30 7 * * * UTC = 04:30 de Brasília). Apaga o chat comum de processos encerrados com sessão há mais de 90 dias e os editais 'novo' sem processo encerrados há mais de 7 dias (fora das categorias) ou 30 dias (dentro). Arquivo em supabase/migracoes/.

-- 23/12/2026: migração site_so_para_quem_ja_tem: trigger contas_site_exclusivo (o módulo 'site' não entra em conta que ainda não o tem).

-- 23/12/2026: migração gatilhos_sem_chamada_direta (revoke execute das funções de gatilho para public/anon/authenticated). Função de gatilho nova: fazer o mesmo revoke.

-- 23/12/2026: migração modelos_da_empresa: tabela empresa_modelos (conta_id pk, dados jsonb; equipe lê, administrador altera). Arquivo em supabase/migracoes/.

-- 27/12/2026: migração boletins_editais: editais.boletim (dia de entrada, horário de Brasília; nulo = anteriores), lido_em, lido_por; funções boletins_resumo(), boletim_concluir(dia), boletim_reabrir(dia). Arquivo em supabase/migracoes/.
-- 29/12/2026: migração limpeza_registro_dos_agendadores: limpar_antigos() também apaga o registro de rodadas dos agendadores (cron.job_run_details) com mais de 7 dias. Arquivo em supabase/migracoes/.

-- =====================================================================
-- Migração ordens_lancar_pela_tela (29/12/2026, pedido do dono)
-- Contratos → "Ordens de fornecimento": lançar, alterar, cancelar e anexar o PDF pela tela.
-- A ordem baixa o saldo do contrato (itens_ganhos.quantidade_entregue, pelos gatilhos que já existem).
-- Quem altera Contratos passa a gravar ordens (antes só quem altera Compras).
-- =====================================================================
alter table public.ordens_fornecimento
  add column if not exists empenho text,
  add column if not exists pdf_caminho text,   -- arquivo no Storage privado "contratos-docs"
  add column if not exists pdf_nome text;

  -- cancel_parcial = motivo do cancelamento em parte (ordem entregue parcial)
alter table public.ordens_fornecimento add column if not exists cancel_parcial text;
alter table public.ordem_itens
  add column if not exists quantidade_cancelada numeric(16,4) not null default 0,
  add column if not exists valor_cancelado numeric not null default 0;
alter table public.ordem_itens drop constraint if exists ordem_itens_cancelada_check;
alter table public.ordem_itens add constraint ordem_itens_cancelada_check check (quantidade_cancelada >= 0 and quantidade_cancelada <= quantidade);

-- O saldo do contrato desconta só o que continua valendo: quantidade da ordem menos o que foi cancelado em parte.
create or replace function public.ordem_itens_saldo() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare g uuid;
begin
  for g in select distinct x from unnest(array[case when tg_op <> 'INSERT' then old.ganho_id end, case when tg_op <> 'DELETE' then new.ganho_id end]) x where x is not null loop
    update itens_ganhos set quantidade_entregue = (select coalesce(sum(i.quantidade - i.quantidade_cancelada), 0) from ordem_itens i join ordens_fornecimento o on o.id = i.ordem_id where i.ganho_id = g and o.cancelada is null) where id = g;
  end loop;
  return null;
end $function$;
create or replace function public.ordens_cancelada_saldo() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  update itens_ganhos ig set quantidade_entregue = (select coalesce(sum(i.quantidade - i.quantidade_cancelada), 0) from ordem_itens i join ordens_fornecimento o on o.id = i.ordem_id where i.ganho_id = ig.id and o.cancelada is null)
   where ig.id in (select ganho_id from ordem_itens where ordem_id = new.id and ganho_id is not null);
  return null;
end $function$;
revoke execute on function public.ordem_itens_saldo() from public, anon, authenticated;
revoke execute on function public.ordens_cancelada_saldo() from public, anon, authenticated;

-- Item repassado à empresa (desistência de outra), sem aditivo: entra nos itens do contrato com origem própria.
-- ('relatorio' já era gravado pela leitura do relatório Vencedores, mas faltava na regra.)
alter table public.itens_ganhos drop constraint if exists itens_ganhos_origem_check;
alter table public.itens_ganhos add constraint itens_ganhos_origem_check check (origem = any (array['portal','pncp','manual','relatorio','repassado']));

drop policy if exists "lancar ordens" on public.ordens_fornecimento;
create policy "lancar ordens" on public.ordens_fornecimento for all
  using ((select public.pode_alterar('demandas')) or (select public.pode_alterar('contratos')))
  with check ((select public.pode_alterar('demandas')) or (select public.pode_alterar('contratos')));
drop policy if exists "lancar itens da ordem" on public.ordem_itens;
create policy "lancar itens da ordem" on public.ordem_itens for all
  using ((select public.pode_alterar('demandas')) or (select public.pode_alterar('contratos')))
  with check ((select public.pode_alterar('demandas')) or (select public.pode_alterar('contratos')));

-- Grava a ordem inteira de uma vez (tudo ou nada). p = { id?, processo_id, numero, data, empenho, obs,
-- itens: [{ ganho_id, quantidade, valor_unitario }] }. Ao alterar, troca só os itens ligados ao contrato;
-- os itens "a conferir" (sem ligação) ficam como estão. Roda com as regras de quem chama (RLS).
create or replace function public.salvar_ordem(p jsonb) returns uuid
language plpgsql security invoker set search_path to 'public' as $function$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_proc uuid := nullif(p->>'processo_id', '')::uuid;
  v_num text := trim(coalesce(p->>'numero', ''));
  v_data date := coalesce(nullif(p->>'data', '')::date, (now() at time zone 'America/Sao_Paulo')::date);
  it jsonb; g record; q numeric; vu numeric; n int := 0;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para lançar ordens de fornecimento.';
  end if;
  if v_num = '' then raise exception 'Informe o número da ordem.'; end if;
  if char_length(v_num) > 60 then raise exception 'Número da ordem com mais de 60 letras.'; end if;

  if v_id is null then
    if v_proc is null or not exists (select 1 from processos where id = v_proc and conta_id = public.minha_conta()) then
      raise exception 'Contrato não encontrado.';
    end if;
    if exists (select 1 from ordens_fornecimento where processo_id = v_proc and cancelada is null and lower(trim(numero)) = lower(v_num)) then
      raise exception 'Este contrato já tem a ordem nº %.', v_num;
    end if;
    insert into ordens_fornecimento (processo_id, numero, data, empenho, obs, origem)
      values (v_proc, v_num, v_data, nullif(trim(coalesce(p->>'empenho', '')), ''), nullif(trim(coalesce(p->>'obs', '')), ''), 'manual')
      returning id into v_id;
  else
    select processo_id into v_proc from ordens_fornecimento where id = v_id and conta_id = public.minha_conta();
    if v_proc is null then raise exception 'Ordem não encontrada.'; end if;
    if exists (select 1 from ordens_fornecimento where processo_id = v_proc and id <> v_id and cancelada is null and lower(trim(numero)) = lower(v_num)) then
      raise exception 'Este contrato já tem outra ordem nº %.', v_num;
    end if;
    update ordens_fornecimento set numero = v_num, data = v_data,
      empenho = nullif(trim(coalesce(p->>'empenho', '')), ''), obs = nullif(trim(coalesce(p->>'obs', '')), '')
      where id = v_id;
    if exists (select 1 from ordem_itens where ordem_id = v_id and quantidade_cancelada > 0) then
      raise exception 'Esta ordem tem cancelamento em parte. Desfaça o cancelamento antes de alterar.';
    end if;
    delete from ordem_itens where ordem_id = v_id and ganho_id is not null;
  end if;

  for it in select * from jsonb_array_elements(coalesce(p->'itens', '[]'::jsonb)) loop
    q := nullif(it->>'quantidade', '')::numeric;
    if q is null or q <= 0 then continue; end if;
    select id, descricao, unidade, valor_unitario into g from itens_ganhos
      where id = (it->>'ganho_id')::uuid and processo_id = v_proc;
    if g.id is null then raise exception 'Item que não é deste contrato.'; end if;
    vu := coalesce(nullif(it->>'valor_unitario', '')::numeric, g.valor_unitario, 0);
    insert into ordem_itens (ordem_id, ganho_id, quantidade, descricao, unidade, valor_unitario, valor_total)
      values (v_id, g.id, q, g.descricao, g.unidade, vu, round(q * vu, 2));
    n := n + 1;
  end loop;
  if not exists (select 1 from ordem_itens where ordem_id = v_id) then
    raise exception 'Informe a quantidade de pelo menos um item.';
  end if;
  update ordens_fornecimento set valor_total = (select coalesce(sum(valor_total), 0) from ordem_itens where ordem_id = v_id) where id = v_id;
  return v_id;
end $function$;
revoke execute on function public.salvar_ordem(jsonb) from public, anon;
grant execute on function public.salvar_ordem(jsonb) to authenticated;

-- Liga um item "a conferir" da ordem ao item certo do contrato (passa a baixar o saldo); p_ganho nulo desfaz.
create or replace function public.ligar_item_ordem(p_item uuid, p_ganho uuid) returns void
language plpgsql security invoker set search_path to 'public' as $function$
declare v_proc uuid;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para alterar ordens de fornecimento.';
  end if;
  select o.processo_id into v_proc from ordem_itens i join ordens_fornecimento o on o.id = i.ordem_id
    where i.id = p_item and i.conta_id = public.minha_conta();
  if v_proc is null then raise exception 'Item da ordem não encontrado.'; end if;
  if p_ganho is not null and not exists (select 1 from itens_ganhos where id = p_ganho and processo_id = v_proc) then
    raise exception 'Item que não é deste contrato.';
  end if;
  update ordem_itens set ganho_id = p_ganho where id = p_item;
end $function$;
revoke execute on function public.ligar_item_ordem(uuid, uuid) from public, anon;
grant execute on function public.ligar_item_ordem(uuid, uuid) to authenticated;

-- Cancela em parte uma ordem entregue parcial. p_itens = [{ item_id, quantidade }] com o TOTAL cancelado de cada
-- item (0 desfaz). O que foi cancelado volta para o saldo do contrato e sai do valor da ordem.
create or replace function public.cancelar_parte_ordem(p_ordem uuid, p_itens jsonb, p_motivo text) returns void
language plpgsql security invoker set search_path to 'public' as $function$
declare it jsonb; i record; qc numeric; antes numeric; depois numeric;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para alterar ordens de fornecimento.';
  end if;
  if not exists (select 1 from ordens_fornecimento where id = p_ordem and conta_id = public.minha_conta() and cancelada is null) then
    raise exception 'Ordem não encontrada ou já cancelada.';
  end if;
  select coalesce(sum(valor_cancelado), 0) into antes from ordem_itens where ordem_id = p_ordem;
  for it in select * from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) loop
    select id, quantidade, valor_unitario, valor_total into i from ordem_itens where id = (it->>'item_id')::uuid and ordem_id = p_ordem;
    if i.id is null then raise exception 'Item que não é desta ordem.'; end if;
    qc := coalesce(nullif(it->>'quantidade', '')::numeric, 0);
    if qc < 0 or qc > i.quantidade then raise exception 'A quantidade cancelada não pode passar da quantidade da ordem.'; end if;
    update ordem_itens set quantidade_cancelada = qc,
      valor_cancelado = round(coalesce(i.valor_total, i.quantidade * i.valor_unitario, 0) * qc / i.quantidade, 2)
      where id = i.id;
  end loop;
  if not exists (select 1 from ordem_itens where ordem_id = p_ordem and quantidade_cancelada < quantidade) then
    raise exception 'Todas as quantidades foram canceladas: use "Cancelar a ordem".';
  end if;
  select coalesce(sum(valor_cancelado), 0) into depois from ordem_itens where ordem_id = p_ordem;
  update ordens_fornecimento set valor_total = coalesce(valor_total, 0) + antes - depois,
    cancel_parcial = case when exists (select 1 from ordem_itens where ordem_id = p_ordem and quantidade_cancelada > 0)
      then coalesce(nullif(trim(coalesce(p_motivo, '')), ''), 'Cancelada em parte') end
    where id = p_ordem;
end $function$;
revoke execute on function public.cancelar_parte_ordem(uuid, jsonb, text) from public, anon;
grant execute on function public.cancelar_parte_ordem(uuid, jsonb, text) to authenticated;

-- Inclui no contrato um item repassado à empresa sem aditivo. p = { processo_id, item_id?, numero, descricao, unidade,
-- quantidade, valor_unitario, marca, obs }. Recebe a mesma ata/contrato/vigência dos outros itens do processo.
create or replace function public.incluir_item_repassado(p jsonb) returns uuid
language plpgsql security invoker set search_path to 'public' as $function$
declare
  v_proc uuid := nullif(p->>'processo_id', '')::uuid;
  v_num int := nullif(p->>'numero', '')::int;
  v_q numeric := nullif(p->>'quantidade', '')::numeric;
  v_vu numeric := nullif(p->>'valor_unitario', '')::numeric;
  pr record; m record; v_id uuid;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('processos')) then
    raise exception 'Sem permissão para incluir itens no contrato.';
  end if;
  select id, empresa_id into pr from processos where id = v_proc and conta_id = public.minha_conta();
  if pr.id is null then raise exception 'Contrato não encontrado.'; end if;
  if v_num is null or v_num <= 0 then raise exception 'Informe o número do item.'; end if;
  if trim(coalesce(p->>'descricao', '')) = '' then raise exception 'Informe a descrição do item.'; end if;
  if v_q is null or v_q <= 0 then raise exception 'Informe a quantidade.'; end if;
  if v_vu is null or v_vu <= 0 then raise exception 'Informe o valor unitário.'; end if;
  if exists (select 1 from itens_ganhos where processo_id = v_proc and numero = v_num) then
    raise exception 'O item nº % já está neste contrato.', v_num;
  end if;
  select ata_numero, contrato_numero, vigencia_inicio, vigencia_fim into m from itens_ganhos
    where processo_id = v_proc order by (ata_numero is null and contrato_numero is null), numero limit 1;
  insert into itens_ganhos (processo_id, item_id, empresa_id, numero, descricao, unidade, quantidade, valor_unitario, marca, origem, obs,
      ata_numero, contrato_numero, vigencia_inicio, vigencia_fim)
    values (v_proc, (select id from itens where id = nullif(p->>'item_id', '')::uuid and processo_id = v_proc), pr.empresa_id, v_num,
      trim(p->>'descricao'), nullif(trim(coalesce(p->>'unidade', '')), ''), v_q, v_vu, nullif(trim(coalesce(p->>'marca', '')), ''), 'repassado',
      nullif(trim(coalesce(p->>'obs', '')), ''), m.ata_numero, m.contrato_numero, m.vigencia_inicio, m.vigencia_fim)
    returning id into v_id;
  return v_id;
end $function$;
revoke execute on function public.incluir_item_repassado(jsonb) from public, anon;
grant execute on function public.incluir_item_repassado(jsonb) to authenticated;

-- =====================================================================
-- Migração ordens_notas_fiscais (29/12/2026, pedido do dono) · Contratos → "Ordens e notas"
-- A ordem baixa o saldo do contrato; a nota fiscal só confirma a entrega da ordem.
-- Nota sem ordem baixa o saldo direto. A nota pode gerar (ou ligar) a conta a receber no Financeiro.
-- Aplicar depois de ordens_lancar_pela_tela.
-- =====================================================================
create table if not exists public.ordem_notas (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  processo_id uuid not null references public.processos(id) on delete cascade,
  ordem_id uuid references public.ordens_fornecimento(id) on delete cascade,  -- nulo = nota sem ordem
  numero text not null check (char_length(trim(numero)) between 1 and 60),
  data date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  valor numeric not null default 0 check (valor >= 0),
  obs text,
  pdf_caminho text,   -- arquivo no Storage privado "contratos-docs"
  pdf_nome text,
  receber_id uuid references public.fin_receber(id) on delete set null,
  receber_criado boolean not null default false,  -- true = a conta a receber nasceu desta nota
  lancado_em timestamptz not null default now(),
  lancado_por text default lower(auth.jwt()->>'email')
);
create index if not exists ordem_notas_proc_idx on public.ordem_notas (processo_id);
create index if not exists ordem_notas_ordem_idx on public.ordem_notas (ordem_id);
create table if not exists public.ordem_nota_itens (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  nota_id uuid not null references public.ordem_notas(id) on delete cascade,
  ordem_item_id uuid references public.ordem_itens(id) on delete cascade,  -- nota de uma ordem
  ganho_id uuid references public.itens_ganhos(id) on delete cascade,      -- nota sem ordem (baixa o saldo)
  quantidade numeric(16,4) not null check (quantidade > 0),
  valor_unitario numeric,
  valor_total numeric,
  check ((ordem_item_id is null) <> (ganho_id is null))
);
create index if not exists ordem_nota_itens_nota_idx on public.ordem_nota_itens (nota_id);
create index if not exists ordem_nota_itens_item_idx on public.ordem_nota_itens (ordem_item_id);
create index if not exists ordem_nota_itens_ganho_idx on public.ordem_nota_itens (ganho_id);
drop trigger if exists a_conta on public.ordem_nota_itens;
create trigger a_conta before insert or update of nota_id on public.ordem_nota_itens
  for each row execute function public.conta_do_pai('ordem_notas', 'nota_id');

-- Situação da entrega de cada ordem: 'nao' (aguardando), 'parte', 'total' (pelas notas) ou 'dada' (marcada como
-- entregue sem nota, para as ordens antigas). Mantida pelos gatilhos; a tela só lê.
alter table public.ordens_fornecimento add column if not exists entrega text not null default 'nao';
alter table public.ordens_fornecimento drop constraint if exists ordens_fornecimento_entrega_check;
alter table public.ordens_fornecimento add constraint ordens_fornecimento_entrega_check check (entrega in ('nao', 'parte', 'total', 'dada'));

alter table public.ordem_notas enable row level security;
alter table public.ordem_nota_itens enable row level security;
grant select, insert, update, delete on public.ordem_notas, public.ordem_nota_itens to authenticated;
drop policy if exists "so a minha conta" on public.ordem_notas;
create policy "so a minha conta" on public.ordem_notas as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.ordem_notas;
create policy "ver" on public.ordem_notas for select to authenticated using ((select public.is_equipe()) and ((select public.tem_perm('contratos')) or (select public.tem_perm('demandas'))));
drop policy if exists "alterar" on public.ordem_notas;
create policy "alterar" on public.ordem_notas for all to authenticated
  using ((select public.pode_alterar('contratos')) or (select public.pode_alterar('demandas')))
  with check ((select public.pode_alterar('contratos')) or (select public.pode_alterar('demandas')));
drop policy if exists "so a minha conta" on public.ordem_nota_itens;
create policy "so a minha conta" on public.ordem_nota_itens as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()));
drop policy if exists "ver" on public.ordem_nota_itens;
create policy "ver" on public.ordem_nota_itens for select to authenticated using ((select public.is_equipe()) and ((select public.tem_perm('contratos')) or (select public.tem_perm('demandas'))));
drop policy if exists "alterar" on public.ordem_nota_itens;
create policy "alterar" on public.ordem_nota_itens for all to authenticated
  using ((select public.pode_alterar('contratos')) or (select public.pode_alterar('demandas')))
  with check ((select public.pode_alterar('contratos')) or (select public.pode_alterar('demandas')));

-- Saldo do item do contrato: o que as ordens que valem pediram (menos o cancelado em parte) + as notas sem ordem.
create or replace function public.recalcular_saldo_ganho(g uuid) returns void
language sql security definer set search_path to 'public' as $function$
  update itens_ganhos set quantidade_entregue =
      (select coalesce(sum(i.quantidade - i.quantidade_cancelada), 0) from ordem_itens i join ordens_fornecimento o on o.id = i.ordem_id where i.ganho_id = g and o.cancelada is null)
    + (select coalesce(sum(n.quantidade), 0) from ordem_nota_itens n where n.ganho_id = g)
  where id = g;
$function$;
create or replace function public.recalcular_entrega_ordem(o uuid) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare tem boolean; falta boolean; atual text;
begin
  if o is null then return; end if;
  select entrega into atual from ordens_fornecimento where id = o;
  if atual is null then return; end if;
  select exists (select 1 from ordem_nota_itens n join ordem_itens i on i.id = n.ordem_item_id where i.ordem_id = o) into tem;
  select exists (select 1 from ordem_itens i where i.ordem_id = o and (i.quantidade - i.quantidade_cancelada) > 0.00005
    and coalesce((select sum(n.quantidade) from ordem_nota_itens n where n.ordem_item_id = i.id), 0) < (i.quantidade - i.quantidade_cancelada) - 0.00005) into falta;
  update ordens_fornecimento set entrega = case when tem and not falta then 'total' when tem then 'parte' when atual = 'dada' then 'dada' else 'nao' end
    where id = o and entrega is distinct from (case when tem and not falta then 'total' when tem then 'parte' when atual = 'dada' then 'dada' else 'nao' end);
end $function$;
-- Um gatilho só para ordem_itens e ordem_nota_itens: refaz o saldo do item do contrato e a situação da ordem.
create or replace function public.ordem_itens_saldo() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare g uuid; o uuid; v jsonb; a jsonb;
begin
  v := case when tg_op <> 'INSERT' then to_jsonb(old) end; a := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  for g in select distinct x from unnest(array[(v->>'ganho_id')::uuid, (a->>'ganho_id')::uuid]) x where x is not null loop
    perform recalcular_saldo_ganho(g);
  end loop;
  if tg_table_name = 'ordem_itens' then
    for o in select distinct x from unnest(array[(v->>'ordem_id')::uuid, (a->>'ordem_id')::uuid]) x where x is not null loop
      perform recalcular_entrega_ordem(o);
    end loop;
  else
    for o in select distinct i.ordem_id from ordem_itens i where i.id in ((v->>'ordem_item_id')::uuid, (a->>'ordem_item_id')::uuid) loop
      perform recalcular_entrega_ordem(o);
    end loop;
  end if;
  return null;
end $function$;
create or replace function public.ordens_cancelada_saldo() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare g uuid;
begin
  for g in select distinct ganho_id from ordem_itens where ordem_id = new.id and ganho_id is not null loop
    perform recalcular_saldo_ganho(g);
  end loop;
  return null;
end $function$;
drop trigger if exists ordem_nota_itens_saldo on public.ordem_nota_itens;
create trigger ordem_nota_itens_saldo after insert or update or delete on public.ordem_nota_itens
  for each row execute function public.ordem_itens_saldo();
revoke execute on function public.recalcular_saldo_ganho(uuid) from public, anon, authenticated;
revoke execute on function public.recalcular_entrega_ordem(uuid) from public, anon, authenticated;
revoke execute on function public.ordem_itens_saldo() from public, anon, authenticated;
revoke execute on function public.ordens_cancelada_saldo() from public, anon, authenticated;

-- Ordem com nota lançada não pode ser alterada nem ter cancelado o que já foi entregue.
create or replace function public.ordem_com_nota_guarda() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare ent numeric;
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from ordem_nota_itens where ordem_item_id = old.id) and exists (select 1 from ordens_fornecimento where id = old.ordem_id) then
      raise exception 'Esta ordem tem nota fiscal lançada. Apague a nota antes de alterar os itens da ordem.';
    end if;
    return old;
  end if;
  if tg_table_name = 'ordens_fornecimento' then
    if new.cancelada is not null and old.cancelada is null and exists (select 1 from ordem_notas where ordem_id = new.id) then
      raise exception 'Esta ordem tem nota fiscal lançada. Apague a nota antes de cancelar a ordem toda, ou cancele só o que falta entregar.';
    end if;
    return new;
  end if;
  select coalesce(sum(quantidade), 0) into ent from ordem_nota_itens where ordem_item_id = new.id;
  if ent > 0 and (new.quantidade - new.quantidade_cancelada) < ent then
    raise exception 'Não dá para cancelar o que já foi entregue pela nota fiscal (entregue: %).', rtrim(to_char(ent, 'FM999999990D9999'), ',.');
  end if;
  return new;
end $function$;
revoke execute on function public.ordem_com_nota_guarda() from public, anon, authenticated;
drop trigger if exists ordem_com_nota_guarda on public.ordens_fornecimento;
create trigger ordem_com_nota_guarda before update of cancelada on public.ordens_fornecimento
  for each row execute function public.ordem_com_nota_guarda();
drop trigger if exists ordem_item_com_nota_guarda on public.ordem_itens;
create trigger ordem_item_com_nota_guarda before update of quantidade, quantidade_cancelada or delete on public.ordem_itens
  for each row execute function public.ordem_com_nota_guarda();

-- Lança a nota inteira de uma vez (para corrigir, apaga-se e lança-se de novo). p = { processo_id, ordem_id?, numero, data, valor?, obs,
-- itens: [{ ordem_item_id | ganho_id, quantidade, valor_unitario? }] }. Sem valor, fica a soma dos itens.
create or replace function public.salvar_nota(p jsonb) returns uuid
language plpgsql security invoker set search_path to 'public' as $function$
declare
  v_id uuid;
  v_proc uuid := nullif(p->>'processo_id', '')::uuid;
  v_ordem uuid := nullif(p->>'ordem_id', '')::uuid;
  v_num text := trim(coalesce(p->>'numero', ''));
  v_data date := coalesce(nullif(p->>'data', '')::date, (now() at time zone 'America/Sao_Paulo')::date);
  v_valor numeric := nullif(p->>'valor', '')::numeric;
  it jsonb; oi record; g record; q numeric; vu numeric; ja numeric; soma numeric;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para lançar notas fiscais.';
  end if;
  if v_num = '' then raise exception 'Informe o número da nota.'; end if;
  if char_length(v_num) > 60 then raise exception 'Número da nota com mais de 60 letras.'; end if;
  if v_valor is not null and v_valor < 0 then raise exception 'Valor da nota inválido.'; end if;

  if v_ordem is not null then
    select processo_id into v_proc from ordens_fornecimento where id = v_ordem and conta_id = public.minha_conta() and cancelada is null;
    if v_proc is null then raise exception 'Ordem não encontrada ou cancelada.'; end if;
  elsif v_proc is null or not exists (select 1 from processos where id = v_proc and conta_id = public.minha_conta()) then
    raise exception 'Contrato não encontrado.';
  end if;
  if exists (select 1 from ordem_notas where conta_id = public.minha_conta() and lower(trim(numero)) = lower(v_num)) then
    raise exception 'A nota nº % já foi lançada.', v_num;
  end if;

  insert into ordem_notas (processo_id, ordem_id, numero, data, valor, obs)
    values (v_proc, v_ordem, v_num, v_data, 0, nullif(trim(coalesce(p->>'obs', '')), '')) returning id into v_id;

  for it in select * from jsonb_array_elements(coalesce(p->'itens', '[]'::jsonb)) loop
    q := nullif(it->>'quantidade', '')::numeric;
    if q is null or q <= 0 then continue; end if;
    if v_ordem is not null then
      select i.id, i.quantidade - i.quantidade_cancelada as vale, i.valor_unitario, i.descricao into oi
        from ordem_itens i where i.id = (it->>'ordem_item_id')::uuid and i.ordem_id = v_ordem;
      if oi.id is null then raise exception 'Item que não é desta ordem.'; end if;
      select coalesce(sum(quantidade), 0) into ja from ordem_nota_itens where ordem_item_id = oi.id;
      if ja + q > oi.vale + 0.00005 then
        raise exception 'Quantidade acima do que falta entregar em "%": falta %.', left(coalesce(oi.descricao, 'item'), 40), rtrim(to_char(greatest(oi.vale - ja, 0), 'FM999999990D9999'), ',.');
      end if;
      vu := coalesce(nullif(it->>'valor_unitario', '')::numeric, oi.valor_unitario, 0);
      insert into ordem_nota_itens (nota_id, ordem_item_id, quantidade, valor_unitario, valor_total) values (v_id, oi.id, q, vu, round(q * vu, 2));
    else
      select id, valor_unitario into g from itens_ganhos where id = (it->>'ganho_id')::uuid and processo_id = v_proc;
      if g.id is null then raise exception 'Item que não é deste contrato.'; end if;
      vu := coalesce(nullif(it->>'valor_unitario', '')::numeric, g.valor_unitario, 0);
      insert into ordem_nota_itens (nota_id, ganho_id, quantidade, valor_unitario, valor_total) values (v_id, g.id, q, vu, round(q * vu, 2));
    end if;
  end loop;
  select coalesce(sum(valor_total), 0) into soma from ordem_nota_itens where nota_id = v_id;
  if not exists (select 1 from ordem_nota_itens where nota_id = v_id) then
    raise exception 'Informe a quantidade entregue de pelo menos um item.';
  end if;
  update ordem_notas set valor = coalesce(v_valor, soma) where id = v_id;
  return v_id;
end $function$;
revoke execute on function public.salvar_nota(jsonb) from public, anon;
grant execute on function public.salvar_nota(jsonb) to authenticated;

-- Conta a receber da nota (só para a empresa que tem o Financeiro). Se o Financeiro já tem título com o mesmo
-- número de nota (ex.: "123/1A" vindo de outro sistema), só liga; senão cria um título "a confirmar".
-- security definer: quem lança a nota em Contratos pode não alterar o Financeiro.
create or replace function public.nota_conta_a_receber(p_nota uuid, p_vencimento date) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare nt record; pr record; ofn text; rid uuid; achados int; num text;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para lançar notas fiscais.';
  end if;
  select * into nt from ordem_notas where id = p_nota and conta_id = public.minha_conta();
  if nt.id is null then raise exception 'Nota não encontrada.'; end if;
  if not public.conta_tem('financeiro') then return jsonb_build_object('acao', 'sem_financeiro'); end if;
  if nt.receber_id is not null then return jsonb_build_object('acao', 'ja_tinha', 'id', nt.receber_id); end if;
  num := ltrim(regexp_replace(nt.numero, '\D', '', 'g'), '0');
  if num <> '' then
    select count(*), (array_agg(id order by vencimento))[1] into achados, rid from fin_receber
      where conta_id = nt.conta_id and status <> 'cancelado' and nota_fiscal is not null
        and ltrim(regexp_replace(split_part(nota_fiscal, '/', 1), '\D', '', 'g'), '0') = num;
  end if;
  if coalesce(achados, 0) > 0 then
    update ordem_notas set receber_id = rid, receber_criado = false where id = nt.id;
    update fin_receber set processo_id = nt.processo_id where conta_id = nt.conta_id and processo_id is null and status <> 'cancelado'
      and nota_fiscal is not null and ltrim(regexp_replace(split_part(nota_fiscal, '/', 1), '\D', '', 'g'), '0') = num;
    return jsonb_build_object('acao', 'ligada', 'id', rid, 'titulos', achados);
  end if;
  if nt.valor <= 0 then return jsonb_build_object('acao', 'sem_valor'); end if;
  select orgao, numero, municipio into pr from processos where id = nt.processo_id;
  select numero into ofn from ordens_fornecimento where id = nt.ordem_id;
  insert into fin_receber (conta_id, criado_por, cliente_nome, descricao, valor, emissao, vencimento, forma, origem, processo_id, nota_fiscal, categoria_id, competencia, conferir)
    values (nt.conta_id, lower(auth.jwt()->>'email'), left(coalesce(nullif(trim(pr.orgao), ''), 'Órgão'), 200),
      concat_ws(' · ', 'NF ' || nt.numero, 'OF ' || ofn, 'Pregão ' || pr.numero), nt.valor, nt.data,
      coalesce(p_vencimento, nt.data + 30), 'Transferência', 'licitacao', nt.processo_id, nt.numero,
      (select id from fin_categorias where conta_id = nt.conta_id and ativo and tipo in ('receber', 'ambos') order by (codigo in ('101', '1.01')) desc, ordem limit 1),
      nt.data, true)
    returning id into rid;
  update ordem_notas set receber_id = rid, receber_criado = true where id = nt.id;
  return jsonb_build_object('acao', 'criada', 'id', rid);
end $function$;
revoke execute on function public.nota_conta_a_receber(uuid, date) from public, anon;
grant execute on function public.nota_conta_a_receber(uuid, date) to authenticated;

-- Apaga a nota. A conta a receber que nasceu dela e ainda está em aberto é cancelada; a que já existia fica.
create or replace function public.apagar_nota(p_nota uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare nt record; r text := 'nenhuma';
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para apagar notas fiscais.';
  end if;
  select * into nt from ordem_notas where id = p_nota and conta_id = public.minha_conta();
  if nt.id is null then raise exception 'Nota não encontrada.'; end if;
  if nt.receber_id is not null and nt.receber_criado then
    update fin_receber set status = 'cancelado', obs = concat_ws(' ', obs, 'Nota fiscal apagada em Contratos.'), alterado_em = now(), alterado_por = lower(auth.jwt()->>'email')
      where id = nt.receber_id and conta_id = nt.conta_id and status = 'aberto';
    r := case when found then 'cancelada' else 'mantida' end;
  elsif nt.receber_id is not null then r := 'mantida';
  end if;
  delete from ordem_notas where id = nt.id;
  return jsonb_build_object('receber', r, 'pdf', nt.pdf_caminho);
end $function$;
revoke execute on function public.apagar_nota(uuid) from public, anon;
grant execute on function public.apagar_nota(uuid) to authenticated;

-- Ordens antigas, entregues antes de as notas passarem a ser lançadas: marca como entregues sem nota.
-- p_ordem = uma ordem (p_sim false desfaz); sem ordem, todas as que estão aguardando com data até p_ate.
create or replace function public.marcar_ordens_entregues(p_ordem uuid, p_ate date, p_sim boolean default true) returns integer
language plpgsql security invoker set search_path to 'public' as $function$
declare k integer;
begin
  if not (public.pode_alterar('contratos') or public.pode_alterar('demandas')) then
    raise exception 'Sem permissão para alterar ordens.';
  end if;
  if p_ordem is not null then
    update ordens_fornecimento set entrega = case when p_sim then 'dada' else 'nao' end
      where id = p_ordem and conta_id = public.minha_conta() and entrega = case when p_sim then 'nao' else 'dada' end;
  elsif p_ate is not null then
    update ordens_fornecimento set entrega = 'dada'
      where conta_id = public.minha_conta() and entrega = 'nao' and cancelada is null and data <= p_ate;
  else
    raise exception 'Informe a ordem ou a data.';
  end if;
  get diagnostics k = row_count;
  return k;
end $function$;
revoke execute on function public.marcar_ordens_entregues(uuid, date, boolean) from public, anon;
grant execute on function public.marcar_ordens_entregues(uuid, date, boolean) to authenticated;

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
