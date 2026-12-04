-- Financeiro completo, parte 1 (04/12/2026, pedido do dono): plano de contas, contas a pagar, bancos
-- e contas a receber também das licitações. Área de permissão "financeiro" (Ver/Altera), como fin_receber.
-- Plano de contas = o do sistema de gestão da Mirafarma (relatório "Plano de Contas", 18 grupos, 175 contas),
-- com a linha do DRE de cada conta (dá para mudar na tela). Modelo em fin_plano_modelo; cada conta tem a sua cópia.

create table if not exists public.fin_plano_modelo (
  codigo text primary key, nome text not null, grupo_codigo text not null, grupo_nome text not null,
  dre text not null, tipo text not null, ordem int not null default 0
);
alter table public.fin_plano_modelo enable row level security;
drop policy if exists "ler" on public.fin_plano_modelo;
create policy "ler" on public.fin_plano_modelo for select to authenticated using (true);

create table if not exists public.fin_categorias (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  codigo text not null, nome text not null, grupo_codigo text not null, grupo_nome text not null,
  dre text not null check (dre in ('receita','deducoes','cmv','variaveis','fixas','financeiras','receitas_financeiras','nao_resultado')),
  tipo text not null default 'pagar' check (tipo in ('pagar','receber','ambos')),
  ordem int not null default 0, ativo boolean not null default true,
  unique (conta_id, codigo)
);

create table if not exists public.fin_bancos (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  nome text not null, saldo_inicial numeric not null default 0,
  saldo_em date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  ativo boolean not null default true, criado_em timestamptz not null default now()
);

create table if not exists public.fin_pagar (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null default public.minha_conta() references public.contas(id) on delete cascade,
  criado_em timestamptz not null default now(), criado_por text,
  fornecedor_nome text not null, fornecedor_doc text,
  categoria_id uuid references public.fin_categorias(id) on delete set null,
  descricao text, documento text,
  parcela int not null default 1, parcelas int not null default 1,
  valor numeric not null check (valor > 0),
  emissao date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  competencia date, vencimento date not null,
  forma text not null default 'Boleto', linha_digitavel text, nosso_numero text, banco text,
  banco_id uuid references public.fin_bancos(id) on delete set null,
  compra_pedido_id uuid references public.compras_pedidos(id) on delete set null,
  status text not null default 'aberto' check (status in ('aberto','pago','cancelado')),
  pago_em date, valor_pago numeric, obs text, alterado_em timestamptz, alterado_por text
);
create index if not exists fin_pagar_conta_venc_idx on public.fin_pagar (conta_id, vencimento);
create unique index if not exists fin_pagar_linha_idx on public.fin_pagar (conta_id, linha_digitavel) where linha_digitavel is not null and status <> 'cancelado';

alter table public.fin_receber
  add column if not exists origem text not null default 'privado' check (origem in ('privado','licitacao')),
  add column if not exists processo_id uuid references public.processos(id) on delete set null,
  add column if not exists nota_fiscal text,
  add column if not exists categoria_id uuid references public.fin_categorias(id) on delete set null,
  add column if not exists banco_id uuid references public.fin_bancos(id) on delete set null,
  add column if not exists competencia date;

do $$ declare t text; begin
  foreach t in array array['fin_categorias','fin_bancos','fin_pagar'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "so a minha conta" on public.%I', t);
    execute format('create policy "so a minha conta" on public.%I as restrictive for all to authenticated using (conta_id = (select public.minha_conta())) with check (conta_id = (select public.minha_conta()))', t);
    execute format('drop policy if exists "ver" on public.%I', t);
    execute format('create policy "ver" on public.%I for select to authenticated using ((select public.is_equipe()) and (select public.tem_perm(''financeiro'')))', t);
    execute format('drop policy if exists "alterar" on public.%I', t);
    execute format('create policy "alterar" on public.%I for all to authenticated using ((select public.pode_alterar(''financeiro''))) with check ((select public.pode_alterar(''financeiro'')))', t);
  end loop;
end $$;

insert into public.fin_plano_modelo (codigo, nome, grupo_codigo, grupo_nome, dre, tipo, ordem) values
    ('4150','ENERGIA ELETRICA','10','UTILIDADES','fixas','pagar',1),
    ('4151','AGUA E ESGOTO','10','UTILIDADES','fixas','pagar',2),
    ('4152','TELEFONE FIXO','10','UTILIDADES','fixas','pagar',3),
    ('4153','TELEFONE MOVEL','10','UTILIDADES','fixas','pagar',4),
    ('4154','CORREIOS E TELEGRAFOS','10','UTILIDADES','fixas','pagar',5),
    ('4155','INTERNET','10','UTILIDADES','fixas','pagar',6),
    ('101','Vendas','100','RECEITA','receita','receber',7),
    ('102','Outras Saidas de Mercadoria','100','RECEITA','receita','receber',8),
    ('103','Receita de Transporte','100','RECEITA','receita','receber',9),
    ('104','Receita de Armazenagem','100','RECEITA','receita','receber',10),
    ('105','Receita de Aluguel','100','RECEITA','receitas_financeiras','receber',11),
    ('106','Juros','100','RECEITA','receitas_financeiras','receber',12),
    ('107','Receita Financeira','100','RECEITA','receitas_financeiras','receber',13),
    ('108','Emprestimo','100','RECEITA','nao_resultado','receber',14),
    ('998','Importação Contas a Receber','100','RECEITA','receita','receber',15),
    ('4201','SEGURO DE INCENDIO','11','SEGUROS','fixas','pagar',16),
    ('4202','SEGURO DE RISCOS DIVERSOS','11','SEGUROS','fixas','pagar',17),
    ('4203','SEGURO DE VEICULO','11','SEGUROS','fixas','pagar',18),
    ('4204','SEGURO DE TRANSPORTE','11','SEGUROS','fixas','pagar',19),
    ('4205','SEGURO DE RESPONSABILIDADE CIVIL','11','SEGUROS','fixas','pagar',20),
    ('4250','PUBLICIDADE E PROPAGANDA','12','PROPAGANDA','fixas','pagar',21),
    ('4251','BRINDES','12','PROPAGANDA','fixas','pagar',22),
    ('4252','ANUNCIOS','12','PROPAGANDA','fixas','pagar',23),
    ('4253','FEIRAS CONGRESSOS E SIMPOSIOS','12','PROPAGANDA','fixas','pagar',24),
    ('4301','AUDITORIA','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',25),
    ('4302','CONSULTORIA','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',26),
    ('4303','RECRUTAMENTO E SELEÇÃO','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',27),
    ('4304','SEGURANÇA E VIGILANCIA','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',28),
    ('4305','SERVIÇO DE LIMPEZA','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',29),
    ('4306','ASSISTENCIA JURIDICA','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',30),
    ('4307','ADMINISTRATIVO','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',31),
    ('4308','SERVIÇOS PROFISSIONAIS','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',32),
    ('4309','MÃO DE OBRA TERCEIRIZADAS','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',33),
    ('4310','CONTABILIDADE TERCEIRIZADA','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',34),
    ('4311','ASSESSORIA','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',35),
    ('4312','TUZI','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',36),
    ('4313','OUTROS PAGAMENTOS S.R','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',37),
    ('4314','CONTABILIDADE INTERNA','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',38),
    ('4315','CENTRAL DE NEGOCIOS MHP','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',39),
    ('4316','SERVIÇO DE INFORMATICA INTERNA','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',40),
    ('4317','PROGRAMAMA LICITAÇÃO','13','SERVIÇOS PROFISSIONAIS','fixas','pagar',41),
    ('4350','IPTU','14','IMPOSTOS E TAXAS','fixas','pagar',42),
    ('4351','IPVA','14','IMPOSTOS E TAXAS','fixas','pagar',43),
    ('4352','IOF','14','IMPOSTOS E TAXAS','financeiras','pagar',44),
    ('4353','ISS','14','IMPOSTOS E TAXAS','deducoes','pagar',45),
    ('4354','PIS','14','IMPOSTOS E TAXAS','deducoes','pagar',46),
    ('4355','COFINS','14','IMPOSTOS E TAXAS','deducoes','pagar',47),
    ('4356','IMPOSTOS FEDERAIS','14','IMPOSTOS E TAXAS','deducoes','pagar',48),
    ('4357','IMPOSTOS MUNICIPAIS','14','IMPOSTOS E TAXAS','deducoes','pagar',49),
    ('4358','TARIFAS BANCARIAS','14','IMPOSTOS E TAXAS','financeiras','pagar',50),
    ('4359','JUROS E COMISSÕES BANCARIAS','14','IMPOSTOS E TAXAS','financeiras','pagar',51),
    ('4360','JUROS S/ EMPRESTIMOS E FINANCIAMENTO','14','IMPOSTOS E TAXAS','financeiras','pagar',52),
    ('4361','JUROS DE MORA','14','IMPOSTOS E TAXAS','financeiras','pagar',53),
    ('4362','MULTA DE MORA','14','IMPOSTOS E TAXAS','financeiras','pagar',54),
    ('4363','I.R. S/ EMPRESTIMO','14','IMPOSTOS E TAXAS','financeiras','pagar',55),
    ('4364','PROVISÕES DE IRPJ E CSLL','14','IMPOSTOS E TAXAS','deducoes','pagar',56),
    ('4365','IRPJ TRIMESTRAL','14','IMPOSTOS E TAXAS','deducoes','pagar',57),
    ('4366','CSLL MENSAL','14','IMPOSTOS E TAXAS','deducoes','pagar',58),
    ('4367','DESCONTOS CONCEDIDOS','14','IMPOSTOS E TAXAS','deducoes','pagar',59),
    ('4368','IMPOSTOS ESTADUAIS','14','IMPOSTOS E TAXAS','deducoes','pagar',60),
    ('4369','IRPJ S/ PRESTAÇÃO DE SERVIÇOS','14','IMPOSTOS E TAXAS','deducoes','pagar',61),
    ('4370','PIS / COFINS/CSLL RET NA FONTE','14','IMPOSTOS E TAXAS','deducoes','pagar',62),
    ('4371','ICMS ST','14','IMPOSTOS E TAXAS','deducoes','pagar',63),
    ('4372','ICMS','14','IMPOSTOS E TAXAS','deducoes','pagar',64),
    ('4373','EMPRESTIMO','14','IMPOSTOS E TAXAS','nao_resultado','pagar',65),
    ('4374','RECOMPRA DE TITULOS','14','IMPOSTOS E TAXAS','nao_resultado','pagar',66),
    ('4375','CREDITO FOMENTO','14','IMPOSTOS E TAXAS','nao_resultado','pagar',67),
    ('4376','CREDITO DESCONTO DE DUPLICATA','14','IMPOSTOS E TAXAS','nao_resultado','pagar',68),
    ('4377','PAGAMENTO FOMENTO','14','IMPOSTOS E TAXAS','nao_resultado','pagar',69),
    ('4401','MATERIAL DE ESCRITORIO','15','MATERIAIS','fixas','pagar',70),
    ('4402','ABRASIVOS','15','MATERIAIS','fixas','pagar',71),
    ('4403','COMBUSTIVEIS','15','MATERIAIS','fixas','pagar',72),
    ('4404','EMBALAGENS SECUNDARIAS','15','MATERIAIS','fixas','pagar',73),
    ('4405','FERRAMENTAS','15','MATERIAIS','fixas','pagar',74),
    ('4406','GASES','15','MATERIAIS','fixas','pagar',75),
    ('4407','HIGIENE E LIMPEZA','15','MATERIAIS','fixas','pagar',76),
    ('4408','MATERIAL DE CONSTRUÇÃO','15','MATERIAIS','fixas','pagar',77),
    ('4409','MATERIAL ELETRO/ELETRONICO','15','MATERIAIS','fixas','pagar',78),
    ('4410','MATERIAL MECANICO','15','MATERIAIS','fixas','pagar',79),
    ('4411','PRODUTOS QUIMICOS','15','MATERIAIS','fixas','pagar',80),
    ('4412','MATERIAL DE SEGURANÇA','15','MATERIAIS','fixas','pagar',81),
    ('4413','MATERIAL DE CONSUMO GERAL','15','MATERIAIS','fixas','pagar',82),
    ('4414','MATERIAL DE INFORMATICA','15','MATERIAIS','fixas','pagar',83),
    ('4501','VIAGENS','16','VIAGENS E REPRESENTAÇÕES','fixas','pagar',84),
    ('4502','DIARIAS','16','VIAGENS E REPRESENTAÇÕES','fixas','pagar',85),
    ('4503','COMISSÕES','16','VIAGENS E REPRESENTAÇÕES','variaveis','pagar',86),
    ('4504','REPRESENTAÇÃO COMERCIAL','16','VIAGENS E REPRESENTAÇÕES','variaveis','pagar',87),
    ('4505','VERBAS','16','VIAGENS E REPRESENTAÇÕES','fixas','pagar',88),
    ('4601','SERVIÇOS DE ARMAZENAMENTO','17','DESPESAS GERAIS','fixas','pagar',89),
    ('4602','RESIDUOS INDUSTRIAIS','17','DESPESAS GERAIS','fixas','pagar',90),
    ('4604','SISTEMA DE INFORMATICA','17','DESPESAS GERAIS','fixas','pagar',91),
    ('4605','LIVROS JORNAIS E REVISTa','17','DESPESAS GERAIS','fixas','pagar',92),
    ('4606','PUBLICAÇÕES LEGAIS','17','DESPESAS GERAIS','fixas','pagar',93),
    ('4607','PUBLICAÇÕES INTERNAS','17','DESPESAS GERAIS','fixas','pagar',94),
    ('4608','DOAÇÕES','17','DESPESAS GERAIS','fixas','pagar',95),
    ('4609','CERTIFICADO DIGITAL','17','DESPESAS GERAIS','fixas','pagar',96),
    ('4610','CONTRIBUIÇÃO SINDICAL','17','DESPESAS GERAIS','fixas','pagar',97),
    ('4611','ALVARAS','17','DESPESAS GERAIS','fixas','pagar',98),
    ('4612','LICENCIAMENTO DE VEICULOS','17','DESPESAS GERAIS','fixas','pagar',99),
    ('4613','MULTAS FISCAIS','17','DESPESAS GERAIS','financeiras','pagar',100),
    ('4614','MULTAS DE TRANSITO','17','DESPESAS GERAIS','fixas','pagar',101),
    ('4615','MULTA LEGAIS E JUDICIAIS','17','DESPESAS GERAIS','financeiras','pagar',102),
    ('4616','MULTA CONTRATUAL','17','DESPESAS GERAIS','financeiras','pagar',103),
    ('4617','ALUGUEL DE BENS MOVEIS','17','DESPESAS GERAIS','fixas','pagar',104),
    ('4618','ALUGUEL DE IMOVEIS','17','DESPESAS GERAIS','fixas','pagar',105),
    ('4619','ARRENDAMENTO MERCANTIL','17','DESPESAS GERAIS','fixas','pagar',106),
    ('4620','LICENCA DE USO DE PROGRAMA COMPUTAÇÃO','17','DESPESAS GERAIS','fixas','pagar',107),
    ('4621','FOTOCOPIAS E MICROFILMAGENS','17','DESPESAS GERAIS','fixas','pagar',108),
    ('4622','UNIFORMES','17','DESPESAS GERAIS','fixas','pagar',109),
    ('4623','LAVAGEM DE ROUPA','17','DESPESAS GERAIS','fixas','pagar',110),
    ('4624','PEDAGIO SEM PARAR','17','DESPESAS GERAIS','fixas','pagar',111),
    ('4625','MONITORAMENTO','17','DESPESAS GERAIS','fixas','pagar',112),
    ('4626','DESPESAS COM CARTÃO CORPORATIVO','17','DESPESAS GERAIS','fixas','pagar',113),
    ('4627','DESPESAS COM ALIMENTAÇÃO E REFEIÇOES','17','DESPESAS GERAIS','fixas','pagar',114),
    ('4628','COMPRA DE MERCADORIA - ESTOQUE','17','DESPESAS GERAIS','cmv','pagar',115),
    ('4629','OUTRAS ENTRADAS DE MERCADORIAS','17','DESPESAS GERAIS','cmv','pagar',116),
    ('4630','DESPESAS GERAIS','17','DESPESAS GERAIS','fixas','pagar',117),
    ('4631','TAXAS DIVERSAS','17','DESPESAS GERAIS','fixas','pagar',118),
    ('4640','GLOBALVET - INVESTIMENTOS','17','DESPESAS GERAIS','nao_resultado','pagar',119),
    ('4641','MULTA DE TRÂNSITO','17','DESPESAS GERAIS','fixas','pagar',120),
    ('4642','MIRAFARMA','17','DESPESAS GERAIS','fixas','pagar',121),
    ('4701','MANUTENÇÃO E CONSERVAÇÃO DE PREDIO','18','MANUTENÇÃO E MELHORIA','fixas','pagar',122),
    ('4702','MANUTENÇÃO DE MAQUINAS / EQUIPAMENTOS','18','MANUTENÇÃO E MELHORIA','fixas','pagar',123),
    ('4703','MANUTENÇÃO DE VEICULOS','18','MANUTENÇÃO E MELHORIA','fixas','pagar',124),
    ('4704','MANUTENÇÃO DE COMPUTADOR','18','MANUTENÇÃO E MELHORIA','fixas','pagar',125),
    ('4705','MANUTENÇÃO PROGRAMA DE COMPUTADOR','18','MANUTENÇÃO E MELHORIA','fixas','pagar',126),
    ('4706','MANUTENÇÃO DE MOVEIS E UTENSILIOS','18','MANUTENÇÃO E MELHORIA','fixas','pagar',127),
    ('4750','FRETES E CARRETOS','19','GASTOS VARIAVEIS DE VENDAS','variaveis','pagar',128),
    ('4751','FRETES LOGDIS','19','GASTOS VARIAVEIS DE VENDAS','variaveis','pagar',129),
    ('4752','FRETE DE VENDA - COMPARTILHADO','19','GASTOS VARIAVEIS DE VENDAS','variaveis','pagar',130),
    ('4753','FRETE DE VENDA - DEDICADO','19','GASTOS VARIAVEIS DE VENDAS','variaveis','pagar',131),
    ('4754','FRETE DE COMPRAS - COLETA','19','GASTOS VARIAVEIS DE VENDAS','cmv','pagar',132),
    ('4755','FRETE DE COMPRAS - TRANSFERENCIA','19','GASTOS VARIAVEIS DE VENDAS','cmv','pagar',133),
    ('4801','BENFEITORIA EM BENS DE TERCEIRO','20','INVESTIMENTO','nao_resultado','pagar',134),
    ('4802','MAQUINAS E EQUIPAMENTO','20','INVESTIMENTO','nao_resultado','pagar',135),
    ('4803','MOVEIS E UTENSILIOS','20','INVESTIMENTO','nao_resultado','pagar',136),
    ('4804','COMPUTADOR','20','INVESTIMENTO','nao_resultado','pagar',137),
    ('4805','VEICULOS','20','INVESTIMENTO','nao_resultado','pagar',138),
    ('4806','CONSORCIO','20','INVESTIMENTO','nao_resultado','pagar',139),
    ('41','SALDO INICIAL','4','SALDO INICIAL','nao_resultado','ambos',140),
    ('59','DIVERSOS- PHARMA','5','INVESTIMENTOS','nao_resultado','ambos',141),
    ('61','TRANSFERENCIA','6','BANCO','nao_resultado','ambos',142),
    ('4001','SALARIO E ORDENADOS','7','PESSOAL','fixas','pagar',143),
    ('4002','PROLABORE','7','PESSOAL','fixas','pagar',144),
    ('4003','PREMIAÇÕES','7','PESSOAL','fixas','pagar',145),
    ('4004','INSS, SESI, SENAI','7','PESSOAL','fixas','pagar',146),
    ('4005','FGTS','7','PESSOAL','fixas','pagar',147),
    ('4006','13o SALARIO','7','PESSOAL','fixas','pagar',148),
    ('4007','FERIAS','7','PESSOAL','fixas','pagar',149),
    ('4008','HORAS EXTRAS','7','PESSOAL','fixas','pagar',150),
    ('4009','AJUDA DE CUSTO','7','PESSOAL','fixas','pagar',151),
    ('4010','ABONO SALARIAL','7','PESSOAL','fixas','pagar',152),
    ('4011','AVISO PREVIO/INDENIZAÇÃO','7','PESSOAL','fixas','pagar',153),
    ('4012','RESCISÕES TRABALHISTAS','7','PESSOAL','fixas','pagar',154),
    ('4013','IRPF SOBRE SALARIO','7','PESSOAL','fixas','pagar',155),
    ('4014','RETIRADAS','7','PESSOAL','nao_resultado','pagar',156),
    ('4015','PRO LABORE ANDREIA','7','PESSOAL','fixas','pagar',157),
    ('4050','ASSISTENCIA MEDICA E SOCIAL','8','BENEFICIOS','fixas','pagar',158),
    ('4051','REEMBOLSO DE ASSISTENCIA MEDICA','8','BENEFICIOS','fixas','pagar',159),
    ('4052','TRANSPORTE DE PESSOAL','8','BENEFICIOS','fixas','pagar',160),
    ('4053','REEMBOLSO DE TRANSPORTE','8','BENEFICIOS','fixas','pagar',161),
    ('4054','ALIMENTAÇÃO','8','BENEFICIOS','fixas','pagar',162),
    ('4055','REEMBOLSO DE ALIMENTAÇÃO','8','BENEFICIOS','fixas','pagar',163),
    ('4056','VALE ALIMENTAÇÃO','8','BENEFICIOS','fixas','pagar',164),
    ('4057','VALE TRANSPORTE','8','BENEFICIOS','fixas','pagar',165),
    ('4058','CONVENIO FARMACEUTICO','8','BENEFICIOS','fixas','pagar',166),
    ('4059','TREINAMENTOS E CURSOS','8','BENEFICIOS','fixas','pagar',167),
    ('4060','SEGURO DE VIDA','8','BENEFICIOS','fixas','pagar',168),
    ('4061','CONFRATERNIZAÇÃO','8','BENEFICIOS','fixas','pagar',169),
    ('4062','BOLSA DE ESTUDO','8','BENEFICIOS','fixas','pagar',170),
    ('4063','OUTROS CONVENIOS','8','BENEFICIOS','fixas','pagar',171),
    ('4064','EXMED ADIMISSIONAIS / DEMISSIONAIS','8','BENEFICIOS','fixas','pagar',172),
    ('4103','MAQUINAS E EQUIPAMNTOS','9','DEPRECIAÇÃO','fixas','pagar',173),
    ('4104','VEICULOS','9','DEPRECIAÇÃO','fixas','pagar',174),
    ('4105','COMPUTADOR E SIMILARES','9','DEPRECIAÇÃO','fixas','pagar',175)
on conflict (codigo) do update set nome = excluded.nome, grupo_codigo = excluded.grupo_codigo, grupo_nome = excluded.grupo_nome, dre = excluded.dre, tipo = excluded.tipo, ordem = excluded.ordem;

-- Copia o plano modelo para uma conta (não mexe no que a conta já tem)
create or replace function public.fin_criar_plano(p_conta uuid default null) returns int
language plpgsql security definer set search_path to 'public' as $$
declare c uuid := coalesce(p_conta, public.minha_conta()); n int;
begin
  if current_user not in ('postgres','service_role','supabase_admin') and (c is distinct from public.minha_conta() or not public.pode_alterar('financeiro')) then
    raise exception 'Sem permissão para criar o plano de contas.';
  end if;
  insert into fin_categorias (conta_id, codigo, nome, grupo_codigo, grupo_nome, dre, tipo, ordem)
  select c, codigo, nome, grupo_codigo, grupo_nome, dre, tipo, ordem from fin_plano_modelo
  on conflict (conta_id, codigo) do nothing;
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function public.fin_criar_plano(uuid) from public, anon;
grant execute on function public.fin_criar_plano(uuid) to authenticated;

select public.fin_criar_plano(id) from public.contas;
