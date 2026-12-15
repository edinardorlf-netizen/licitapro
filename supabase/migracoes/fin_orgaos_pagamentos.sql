-- Migração fin_orgaos_pagamentos (14/12/2026) · Financeiro → 🏦 Conciliação → 🏛 Pagamentos dos órgãos (TCE-MG).
-- Pagamentos feitos pelos órgãos públicos à empresa, lidos do arquivo "Despesas" do Portal de Dados Abertos do TCE-MG
-- (baixado à mão e enviado no app; leitor em src/tce.js). Um por pagamento do SICOM: chave = IBGE|seq_pagamento,
-- então reenviar o arquivo do mês seguinte só acrescenta/atualiza. Servem para ligar cada crédito do extrato às notas pagas.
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
