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
