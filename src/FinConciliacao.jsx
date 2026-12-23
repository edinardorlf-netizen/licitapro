// =====================================================================
// LicitaPro · Financeiro → 🏦 Conciliação bancária (09/12/2026, pedido do dono).
// Envia o extrato do banco (OFX ou CSV) → as linhas ficam em fin_extrato_linhas (chave única: reenviar não duplica) →
// o app sugere o par em A pagar (saídas) / A receber (entradas) → a pessoa confirma e o título é baixado com aquele
// banco e a data do extrato (RPC fin_conciliar). Sem par: vira conta nova já paga com a conta do plano
// (fin_conciliar_novo) ou "Ignorar" (transferência entre contas da empresa etc.). Desfazer: fin_desconciliar.
// Regras puras em conciliacao.js.
// =====================================================================
import React, { useState, useEffect, useMemo, useRef } from "react";
import { sb, brl, errMsg, conectorTem } from "./util.js";
import { todas, leitorIncremental, porCampos } from "./dados.js";
import PagamentosOrgaos from "./FinOrgaosTCE.jsx";
import { dataBR } from "./orcamento.js";
import { saldosBancos } from "./financeiro.js";
import { decodificar, lerExtrato, chavesDasLinhas, sugerirTodas, adivinharCategoria, nomeDoBanco, resumoExtrato, cnpjsNoTexto, textoReceita, comReceita, origensDe, origemConhecida, comOrigens, ibgeNoTexto } from "./conciliacao.js";
import { Quadro, Cartao } from "./FinRelatorios.jsx";
import { CampoCategoria } from "./Financeiro.jsx";
import { ehPublico } from "./erpOuro.js";
import { NATUREZAS_PUBLICAS, clientesPorCidade, linhasPreCadastro, tipoOrgao } from "./orgaosOrigens.js";

const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const COR = { alta: "var(--green)", media: "var(--amber)", baixa: "var(--muted, #6B7280)" };
const FILTROS = [["pendente", "Falta conciliar"], ["conciliado", "Conciliadas"], ["ignorado", "Ignoradas"], ["todas", "Todas"]];

export default function Conciliacao({ ctx, pode, bancos, rec, pag, procs = [], catsL, recarregar, irPlano }) {
  const { notify } = ctx;
  const ativos = bancos.filter((b) => b.ativo !== false);
  const [bancoId, setBancoId] = useState(ativos[0]?.id || "");
  // Extrato de todos os bancos num leitor só: a 1ª vez traz tudo, depois só o que mudou (antes ~2 MB a cada conciliação)
  const [todasL, setTodasL] = useState(null);
  const lerExtrato = useRef(null);
  if (!lerExtrato.current) lerExtrato.current = leitorIncremental("fin_extrato_linhas", { ordenar: porCampos("-data", "valor") });
  const [filtro, setFiltro] = useState("pendente");
  const [lido, setLido] = useState(null); // { arquivo, formato, linhas, chaves, conta, existentes:Set }
  const [ocupado, setOcupado] = useState(false);
  const [novo, setNovo] = useState(null); // { linhaId, nome, cat, descricao }
  const [escolha, setEscolha] = useState({}); // linhaId → "tipo:id" escolhido à mão
  const [buscaOutro, setBuscaOutro] = useState(null); // linhaId com busca aberta
  const [q, setQ] = useState("");
  const banco = bancos.find((b) => b.id === bancoId);

  useEffect(() => { if (!bancoId && ativos[0]) setBancoId(ativos[0].id); }, [bancos]);
  const linhas = useMemo(() => (todasL === null ? null : bancoId ? todasL.filter((l) => l.banco_id === bancoId) : []), [todasL, bancoId]);
  const carregar = async () => {
    try { setTodasL(await lerExtrato.current()); }
    catch (e) { notify(errMsg(e)); setTodasL((x) => x || []); }
  };
  useEffect(() => { carregar(); }, []);
  useEffect(() => { setLido(null); }, [bancoId]);

  // títulos já ligados (em qualquer banco) não são sugeridos de novo
  const usadosTodos = useMemo(() => new Set((todasL || []).filter((x) => x.status === "conciliado").flatMap((x) => [x.vinculo_id, ...(x.extras || []).map((e) => e.id)])), [todasL]);

  const titulos = useMemo(() => ({ pagar: pag, receber: rec }), [pag, rec]);
  // CNPJ no texto do banco (fundo municipal etc.) → razão social e cidade pela Receita; guardado neste aparelho
  const [receita, setReceita] = useState(() => { try { return new Map(Object.entries(JSON.parse(localStorage.getItem("licitapro.fin.receita2") || "{}"))); } catch { return new Map(); } });
  useEffect(() => {
    if (!linhas) return;
    const falta = [...new Set(linhas.filter((l) => l.status === "pendente").flatMap((l) => cnpjsNoTexto(l.descricao)))].filter((c) => !receita.has(c));
    if (!falta.length) return;
    let parar = false;
    (async () => {
      const novos = new Map(receita);
      for (const c of falta.slice(0, 40)) {
        if (parar) return;
        try {
          const r = await fetch(`https://minhareceita.org/${c}`);
          if (r.status === 404) novos.set(c, null);
          else if (r.ok) { const j = await r.json(); novos.set(c, { nome: j.razao_social || "", fantasia: j.nome_fantasia || "", cidade: j.municipio || "", uf: j.uf || "", publico: String(j.codigo_natureza_juridica || "").startsWith("1") }); }
          else break; // Receita fora do ar: tenta de novo na próxima vez
        } catch { break; }
        await new Promise((ok) => setTimeout(ok, 400));
      }
      if (parar || novos.size === receita.size) return; // nada novo (Receita fora do ar): não insiste
      try { localStorage.setItem("licitapro.fin.receita2", JSON.stringify(Object.fromEntries(novos))); } catch { /* cheio */ }
      setReceita(novos);
    })();
    return () => { parar = true; };
  }, [linhas, receita]);
  // Origens já conhecidas (fin_origens): CNPJ/CPF/agência/código IBGE/texto do banco → quem paga ou recebe
  const [origensL, setOrigensL] = useState([]);
  const carregarOrigens = async () => { try { setOrigensL(await todas(() => sb.from("fin_origens").select("*"))); } catch { /* sem tabela ainda */ } };
  useEffect(() => { carregarOrigens(); }, []);
  const origens = useMemo(() => new Map(origensL.map((o) => [`${o.tipo}|${o.chave}`, o])), [origensL]);
  // Código IBGE no texto ("MG 316110 FMS EMENDA") → nome da cidade (lista do IBGE por estado, guardada no aparelho)
  const [ibge, setIbge] = useState(() => { try { return new Map(JSON.parse(localStorage.getItem("licitapro.fin.ibge") || "[]")); } catch { return new Map(); } });
  useEffect(() => {
    if (!linhas) return;
    const ufs = [...new Set(linhas.flatMap((l) => ibgeNoTexto(l.descricao)).filter((x) => !ibge.has(x.cod)).map((x) => x.uf))].filter((uf) => !ibge.has(`UF:${uf}`));
    if (!ufs.length) return;
    let parar = false;
    (async () => {
      const novo = new Map(ibge);
      for (const uf of ufs.slice(0, 5)) {
        try {
          const r = await fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios`);
          if (!r.ok) continue;
          for (const m of await r.json()) novo.set(String(m.id).slice(0, 6), m.nome);
          novo.set(`UF:${uf}`, true);
        } catch { /* IBGE fora do ar */ }
      }
      if (parar || novo.size === ibge.size) return;
      try { localStorage.setItem("licitapro.fin.ibge", JSON.stringify([...novo])); } catch { /* cheio */ }
      setIbge(novo);
    })();
    return () => { parar = true; };
  }, [linhas, ibge]);
  const sug = useMemo(() => (linhas ? sugerirTodas(comOrigens(comReceita(linhas, receita), origens, ibge), titulos, bancoId, usadosTodos) : { melhor: new Map(), todas: new Map() }), [linhas, receita, origens, ibge, titulos, bancoId, usadosTodos]);
  // Ao confirmar, ensina a origem da linha (as chaves vêm do texto original do banco)
  const aprender = async (l, tipo, nome, doc, categoria) => {
    const chaves = origensDe(l.descricao);
    if (!chaves.length || !nome) return;
    await sb.rpc("fin_aprender_origem", { p_tipo: tipo, p_chaves: chaves, p_nome: nome, p_doc: doc || null, p_categoria: categoria || null, p_exemplo: l.descricao || "", p_por: quem(ctx.email) });
  };
  const porId = useMemo(() => new Map([...pag.map((t) => [t.id, { tipo: "pagar", t }]), ...rec.map((t) => [t.id, { tipo: "receber", t }])]), [pag, rec]);
  const resumo = useMemo(() => resumoExtrato(linhas || []), [linhas]);
  const saldoApp = useMemo(() => saldosBancos(bancos, rec, pag).bancos.find((b) => b.id === bancoId), [bancos, rec, pag, bancoId]);

  if (!ativos.length) return <Quadro titulo="🏦 Conciliação bancária"><p className="hint" style={{ margin: 0 }}>Cadastre primeiro a conta bancária (nome e saldo) em ⚙ Plano de contas e bancos. O extrato é ligado a ela.</p>{irPlano && <button type="button" className="btn sm" style={{ alignSelf: "flex-start" }} onClick={irPlano}>Ir para bancos</button>}</Quadro>;

  // ---------- enviar extrato ----------
  const lerArquivo = async (f) => {
    if (!f) return;
    try {
      const texto = decodificar(await f.arrayBuffer());
      const r = lerExtrato(f.name, texto);
      if (!r.linhas.length) return notify("Não achei lançamentos neste arquivo.");
      const chaves = chavesDasLinhas(r.linhas);
      const existentes = new Set();
      for (let i = 0; i < chaves.length; i += 150) {
        const { data, error } = await sb.from("fin_extrato_linhas").select("chave").eq("banco_id", bancoId).in("chave", chaves.slice(i, i + 150));
        if (error) throw error;
        for (const x of data || []) existentes.add(x.chave);
      }
      const datas = r.linhas.map((l) => l.data).sort();
      setLido({ arquivo: f.name, formato: r.formato, linhas: r.linhas, chaves, conta: r.conta, existentes, inicio: datas[0], fim: datas[datas.length - 1] });
    } catch (e) { notify(errMsg(e)); }
  };
  const gravar = async () => {
    const novas = lido.linhas.map((l, i) => ({ ...l, chave: lido.chaves[i] })).filter((l) => !lido.existentes.has(l.chave));
    if (!novas.length) return notify("Este extrato já foi enviado: nenhum lançamento novo.");
    setOcupado(true);
    try {
      const { data: imp, error: e1 } = await sb.from("fin_extrato_importacoes").insert({ banco_id: bancoId, arquivo: lido.arquivo, formato: lido.formato, inicio: lido.inicio, fim: lido.fim, linhas: lido.linhas.length, criado_por: quem(ctx.email) }).select().single();
      if (e1) throw e1;
      let n = 0;
      for (let i = 0; i < novas.length; i += 500) {
        const lote = novas.slice(i, i + 500).map((l) => ({ banco_id: bancoId, importacao_id: imp.id, chave: l.chave, data: l.data, valor: l.valor, descricao: l.descricao, fitid: l.fitid || null }));
        const { data, error } = await sb.from("fin_extrato_linhas").upsert(lote, { onConflict: "conta_id,banco_id,chave", ignoreDuplicates: true }).select("id");
        if (error) throw error;
        n += (data || []).length;
      }
      await sb.from("fin_extrato_importacoes").update({ novas: n }).eq("id", imp.id);
      notify(`${n} lançamento(s) novo(s) gravado(s)${lido.linhas.length - n ? `; ${lido.linhas.length - n} já estavam no sistema` : ""}.`);
      setLido(null); setFiltro("pendente"); carregar();
    } catch (e) { notify(errMsg(e)); }
    setOcupado(false);
  };

  // ---------- conciliar ----------
  const depois = async () => { await Promise.all([carregar(), recarregar(), carregarOrigens()]); };
  const conciliar = async (l, tipo, id, silencioso) => {
    const { error } = await sb.rpc("fin_conciliar", { p_linha: l.id, p_tipo: tipo, p_titulo: id, p_por: quem(ctx.email) });
    if (error) { notify(errMsg(error)); return false; }
    const v = porId.get(id);
    if (v) await aprender(l, tipo, tipo === "pagar" ? v.t.fornecedor_nome : v.t.cliente_nome, tipo === "pagar" ? v.t.fornecedor_doc : v.t.cliente_doc, v.t.categoria_id);
    if (!silencioso) { notify("Conciliado: título baixado com este banco e a data do extrato."); await depois(); }
    return true;
  };
  const confirmarAltas = async () => {
    const lista = (linhas || []).filter((l) => l.status === "pendente" && sug.melhor.get(l.id)?.certeza === "alta");
    if (!lista.length) return;
    if (!window.confirm(`Confirmar ${lista.length} par(es) de certeza alta? Cada título em aberto será baixado com a data e o valor do extrato.`)) return;
    setOcupado(true);
    let ok = 0;
    for (const l of lista) { const s = sug.melhor.get(l.id); if (await conciliar(l, s.tipo, s.titulo.id, true)) ok++; }
    setOcupado(false);
    notify(`${ok} de ${lista.length} conciliado(s).`); depois();
  };
  const ignorar = async (l, sim) => {
    const { error } = sim ? await sb.from("fin_extrato_linhas").update({ status: "ignorado", conciliado_em: new Date().toISOString(), conciliado_por: quem(ctx.email) }).eq("id", l.id)
      : await sb.rpc("fin_desconciliar", { p_linha: l.id });
    if (error) return notify(errMsg(error));
    carregar();
  };
  const desfazer = async (l) => {
    const v = porId.get(l.vinculo_id);
    const aviso = l.criou ? "A conta criada por esta linha será apagada." : l.baixou ? "O título volta a ficar em aberto." : "O título continua como estava (já estava pago antes).";
    const extras = (l.extras || []).length ? ` Os outros ${l.extras.length} título(s) do mesmo depósito também são soltos.` : "";
    if (!window.confirm(`Desfazer a conciliação de ${brl(Math.abs(l.valor))} em ${dataBR(l.data)}${v ? ` (${nomeT(v)})` : ""}? ${aviso}${extras}`)) return;
    const { error } = await sb.rpc("fin_desconciliar", { p_linha: l.id });
    if (error) return notify(errMsg(error));
    depois();
  };
  const abrirNovo = (l) => { const o = origemConhecida(l, origens); setNovo({ linhaId: l.id, nome: o?.nome || nomeDoBanco(l.descricao), cat: o?.categoria_id || adivinharCategoria(l.descricao, l.valor, catsL) || "", descricao: l.descricao }); };
  const criarNovo = async (l) => {
    if (!novo.nome.trim()) return notify("Informe o nome.");
    if (!novo.cat && !window.confirm("Lançar sem conta do plano? (não entra certo no DRE)")) return;
    const { error } = await sb.rpc("fin_conciliar_novo", { p_linha: l.id, p_categoria: novo.cat || null, p_nome: novo.nome.trim(), p_descricao: novo.descricao, p_por: quem(ctx.email) });
    if (error) return notify(errMsg(error));
    await aprender(l, l.valor < 0 ? "pagar" : "receber", novo.nome.trim(), null, novo.cat || null);
    notify(`Lançado em ${l.valor < 0 ? "A pagar" : "A receber"} como pago.`); setNovo(null); depois();
  };

  const nomeT = (v) => (v.tipo === "pagar" ? v.t.fornecedor_nome : v.t.cliente_nome);
  const vis = (linhas || []).filter((l) => filtro === "todas" || l.status === filtro);
  const altas = (linhas || []).filter((l) => l.status === "pendente" && sug.melhor.get(l.id)?.certeza === "alta").length;
  const outros = (l) => {
    const t = q.trim().toLowerCase();
    const lista = (l.valor < 0 ? pag : rec).filter((x) => x.status === "aberto" && !usadosTodos.has(x.id));
    return lista.filter((x) => !t || [x.fornecedor_nome, x.cliente_nome, x.descricao, x.documento, String(x.valor)].join(" ").toLowerCase().includes(t))
      .sort((a, b) => Math.abs(Number(a.valor) - Math.abs(l.valor)) - Math.abs(Number(b.valor) - Math.abs(l.valor))).slice(0, 8);
  };

  return (
    <div className="stack">
      <Quadro titulo="🏦 Conciliação bancária" acao={
        <select className="input" style={{ width: "auto" }} value={bancoId} onChange={(e) => setBancoId(e.target.value)} aria-label="Conta bancária">
          {ativos.map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}
        </select>}>
        <p className="hint" style={{ margin: 0 }}>Baixe o extrato no site/app do banco em <b>OFX</b> (o melhor; às vezes “Money” ou “Quicken”) ou <b>CSV</b> e envie aqui. Enviar de novo o mesmo período não duplica. O app sugere o par em A pagar (saídas) e A receber (entradas); ao confirmar, a conta é baixada com este banco e a data do extrato.</p>
        {pode && <label className="btn sm" style={{ alignSelf: "flex-start", cursor: "pointer" }}>📎 Enviar extrato (OFX ou CSV)
          <input type="file" accept=".ofx,.csv,.txt,application/x-ofx,text/csv" style={{ display: "none" }} onChange={(e) => { lerArquivo(e.target.files[0]); e.target.value = ""; }} /></label>}
        {lido && (() => {
          const nNovas = lido.chaves.filter((c) => !lido.existentes.has(c)).length;
          const ent = lido.linhas.filter((l) => l.valor > 0).reduce((s, l) => s + l.valor, 0), sai = lido.linhas.filter((l) => l.valor < 0).reduce((s, l) => s - l.valor, 0);
          return (
            <div className="card stack" style={{ gap: 6, background: "var(--bg2, #F9FAFB)" }}>
              <b>{lido.arquivo} · {lido.formato}</b>
              <span>{lido.linhas.length} lançamento(s) de {dataBR(lido.inicio)} a {dataBR(lido.fim)} · entradas {brl(ent)} · saídas {brl(sai)}</span>
              {lido.conta?.numero && <span className="hint">Conta no arquivo: banco {lido.conta.banco || "?"} · agência {lido.conta.agencia || "?"} · conta {lido.conta.numero}{Number.isFinite(lido.conta.saldo) ? ` · saldo no extrato ${brl(lido.conta.saldo)}` : ""}. Confira se é a conta “{banco?.nome}”.</span>}
              {nNovas === 0 ? <div className="alerta-lance ruim">⛔ Este extrato já foi enviado: todos os {lido.linhas.length} lançamentos já estão no sistema.</div>
                : <span>{nNovas} novo(s){lido.existentes.size ? `; ${lido.existentes.size} já estavam no sistema (ficam como estão)` : ""}.</span>}
              <div className="row-inline" style={{ gap: 8 }}>
                <button type="button" className="btn sm" disabled={ocupado || nNovas === 0} onClick={gravar}>{ocupado ? "Gravando…" : `Gravar ${nNovas} lançamento(s)`}</button>
                <button type="button" className="btn ghost sm" onClick={() => setLido(null)}>Cancelar</button>
              </div>
            </div>
          );
        })()}
      </Quadro>

      {linhas && linhas.length > 0 && (
        <div className="grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 8 }}>
          <Cartao t="Falta conciliar" v={resumo.pendentes} sub={brl(resumo.valorPendente)} cor={resumo.pendentes ? "var(--amber)" : "var(--green)"} onClick={() => setFiltro("pendente")} />
          <Cartao t="Conciliadas" v={resumo.conciliadas} sub={resumo.ignoradas ? `${resumo.ignoradas} ignorada(s)` : null} onClick={() => setFiltro("conciliado")} />
          <Cartao t="Entradas no extrato" v={brl(resumo.entradas)} />
          <Cartao t="Saídas no extrato" v={brl(resumo.saidas)} />
          {saldoApp && <Cartao t="Saldo no LicitaPro" v={brl(saldoApp.saldo)} sub="saldo inicial + baixas com este banco" />}
        </div>
      )}

      {linhas === null ? <div className="card empty">Carregando…</div> : !linhas.length ? <div className="card empty">Nenhum extrato enviado para {banco?.nome} ainda.</div> : (
        <>
          <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <div className="seg">{FILTROS.map(([k, t]) => <button key={k} type="button" className={filtro === k ? "on" : ""} onClick={() => setFiltro(k)}>{t}</button>)}</div>
            {pode && altas > 0 && filtro === "pendente" && <button type="button" className="btn sm" disabled={ocupado} onClick={confirmarAltas}>✓ Confirmar os {altas} de certeza alta</button>}
            <span className="hint">{vis.length} linha(s)</span>
          </div>
          {!vis.length ? <div className="card empty">{filtro === "pendente" ? "Tudo conciliado neste banco. 🎉" : "Nada com esse filtro."}</div> : (
            <div className="card" style={{ padding: 0, overflowX: "auto" }}>
              <table className="itab">
                <thead><tr><th>Data</th><th>No extrato</th><th className="n">Valor</th><th>Par no LicitaPro</th>{pode && <th>Ações</th>}</tr></thead>
                <tbody>{vis.map((l) => {
                  const v = Number(l.valor);
                  const s = sug.melhor.get(l.id);
                  const cands = sug.todas.get(l.id) || [];
                  const esc = escolha[l.id] ? cands.find((c) => c.titulo.id === escolha[l.id]) || (porId.get(escolha[l.id]) && { tipo: porId.get(escolha[l.id]).tipo, titulo: porId.get(escolha[l.id]).t, nome: nomeT(porId.get(escolha[l.id])), motivo: "escolhido à mão" }) : s;
                  const vinc = l.vinculo_id && porId.get(l.vinculo_id);
                  return (
                    <React.Fragment key={l.id}>
                      <tr>
                        <td style={{ whiteSpace: "nowrap" }}>{dataBR(l.data)}</td>
                        <td style={{ minWidth: 200 }}>{l.descricao || "—"}{textoReceita(l.descricao, receita) && <div className="hint" title="Consulta do CNPJ na Receita">🔎 {cnpjsNoTexto(l.descricao).map((c) => receita.get(c)).filter(Boolean).map((x) => `${x.fantasia || x.nome}${x.cidade ? ` (${x.cidade}/${x.uf})` : ""}`).join(" · ")}</div>}
                          {ibgeNoTexto(l.descricao).some((x) => ibge.get(x.cod)) && <div className="hint" title="Código IBGE do município no texto do banco">📍 {ibgeNoTexto(l.descricao).map((x) => ibge.get(x.cod)).filter(Boolean).join(" · ")}</div>}
                          {(() => { const o = origemConhecida(l, origens); return o && <div className="hint" style={{ color: "var(--green, #15803d)" }} title={`Aprendido em conciliações anteriores (${o.chave})`}>🔑 já conhecido: {o.nome}</div>; })()}</td>
                        <td className="n" style={{ color: v < 0 ? "var(--red)" : "var(--green)", whiteSpace: "nowrap" }}>{v < 0 ? "−" : "+"} {brl(Math.abs(v))}</td>
                        <td style={{ minWidth: 240 }}>
                          {l.status === "conciliado" && (vinc ? <><b>✓ {nomeT(vinc)}</b><div className="hint">{vinc.tipo === "pagar" ? "A pagar" : "A receber"} · venc. {dataBR(vinc.t.vencimento)} · {brl(vinc.t.valor)}{l.criou ? " · criada pela conciliação" : l.baixou ? " · baixada pela conciliação" : " · já estava paga"}</div>{(l.extras || []).length > 0 && <div className="hint">+ {l.extras.length} título(s) no mesmo depósito: {l.extras.map((e) => porId.get(e.id)).filter(Boolean).map((x) => `${brl(x.t.valor)}${x.t.nota_fiscal ? ` (NF ${x.t.nota_fiscal})` : ""}`).join(" · ")}</div>}</> : <span className="hint">✓ conciliado</span>)}
                          {l.status === "ignorado" && <span className="hint">Ignorada (não é conta a pagar/receber)</span>}
                          {l.status === "pendente" && (esc ? <>
                            <span className="tag" style={{ background: "transparent", border: `1px solid ${COR[esc.certeza] || COR.baixa}`, color: COR[esc.certeza] || COR.baixa }}>{esc.certeza ? `certeza ${esc.certeza === "media" ? "média" : esc.certeza}` : "escolhido"}</span>{" "}
                            <b>{esc.nome}</b><div className="hint">{esc.tipo === "pagar" ? "A pagar" : "A receber"} · venc. {dataBR(esc.titulo.vencimento)} · {brl(esc.titulo.valor)}{esc.titulo.descricao ? ` · ${esc.titulo.descricao}` : ""}</div><div className="hint">{esc.motivo}</div>
                            {cands.length > 1 && pode && <select className="input mini" style={{ marginTop: 4, maxWidth: 300 }} value={esc.titulo.id} onChange={(e) => setEscolha((x) => ({ ...x, [l.id]: e.target.value }))} aria-label="Outras sugestões">
                              {cands.map((c) => <option key={c.titulo.id} value={c.titulo.id}>{c.nome} · {brl(c.titulo.valor)} · venc. {dataBR(c.titulo.vencimento)}</option>)}
                            </select>}
                          </> : <span className="hint">Sem par encontrado</span>)}
                        </td>
                        {pode && <td style={{ whiteSpace: "nowrap" }}>
                          {l.status === "pendente" && <div className="row-inline" style={{ gap: 4, flexWrap: "wrap" }}>
                            {esc && <button type="button" className="btn sm" disabled={ocupado} onClick={() => conciliar(l, esc.tipo, esc.titulo.id)}>✓ Confirmar</button>}
                            <button type="button" className="btn ghost sm" onClick={() => { setBuscaOutro(buscaOutro === l.id ? null : l.id); setQ(""); setNovo(null); }}>🔎 Outro título</button>
                            <button type="button" className="btn ghost sm" onClick={() => { novo?.linhaId === l.id ? setNovo(null) : abrirNovo(l); setBuscaOutro(null); }}>➕ Conta nova</button>
                            <button type="button" className="btn ghost sm" title="Transferência entre contas da empresa, aplicação etc." onClick={() => ignorar(l, true)}>Ignorar</button>
                          </div>}
                          {l.status === "conciliado" && <button type="button" className="btn ghost sm" onClick={() => desfazer(l)}>↺ Desfazer</button>}
                          {l.status === "ignorado" && <button type="button" className="btn ghost sm" onClick={() => ignorar(l, false)}>↺ Voltar</button>}
                        </td>}
                      </tr>
                      {buscaOutro === l.id && <tr><td colSpan={5} style={{ background: "var(--bg2, #F9FAFB)" }}>
                        <div className="stack" style={{ gap: 6 }}>
                          <input className="input" style={{ maxWidth: 360 }} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Buscar em ${v < 0 ? "A pagar" : "A receber"} em aberto (nome, descrição, valor)…`} aria-label="Buscar título" />
                          {outros(l).map((x) => <div key={x.id} className="row-inline" style={{ gap: 8, alignItems: "center" }}>
                            <button type="button" className="btn sm" onClick={() => { setEscolha((e) => ({ ...e, [l.id]: x.id })); setBuscaOutro(null); }}>Usar</button>
                            <span>{x.fornecedor_nome || x.cliente_nome} · {brl(x.valor)} · venc. {dataBR(x.vencimento)}{x.descricao ? ` · ${x.descricao}` : ""}</span>
                          </div>)}
                          {!outros(l).length && <span className="hint">Nenhum título em aberto com isso.</span>}
                        </div>
                      </td></tr>}
                      {novo?.linhaId === l.id && <tr><td colSpan={5} style={{ background: "var(--bg2, #F9FAFB)" }}>
                        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                          <label className="stack" style={{ gap: 2, flex: "1 1 200px" }}><span className="hint">{v < 0 ? "Fornecedor" : "Cliente"}</span><input className="input" value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} /></label>
                          <CampoCategoria cats={catsL} tipo={v < 0 ? "pagar" : "receber"} value={novo.cat} onChange={(c) => setNovo({ ...novo, cat: c || "" })} />
                          <label className="stack" style={{ gap: 2, flex: "1 1 200px" }}><span className="hint">Descrição</span><input className="input" value={novo.descricao} onChange={(e) => setNovo({ ...novo, descricao: e.target.value })} /></label>
                          <button type="button" className="btn sm" onClick={() => criarNovo(l)}>Lançar como {v < 0 ? "pago" : "recebido"} em {dataBR(l.data)}</button>
                        </div>
                      </td></tr>}
                    </React.Fragment>
                  );
                })}</tbody>
              </table>
            </div>
          )}
        </>
      )}
      {/* TCE-MG: conector que a Auraxis liga por empresa (contas.conectores) */}
      {conectorTem(ctx.conta, "tce") && <PagamentosOrgaos ctx={ctx} pode={pode} rec={rec} bancos={bancos} recarregar={() => { recarregar(); carregar(); }} />}
      <OrigensConhecidas ctx={ctx} pode={pode} origensL={origensL} recarregar={carregarOrigens} rec={rec} procs={procs} />
    </div>
  );
}

/** 🔑 Quem está por trás de cada origem do dinheiro, aprendido nas conciliações (fin_origens). */
function OrigensConhecidas({ ctx, pode, origensL, recarregar, rec, procs }) {
  const [aberto, setAberto] = useState(false);
  const [q, setQ] = useState("");
  const ROT = { cnpj: "CNPJ", cpf: "CPF", ag: "Banco/agência", ibge: "Município (IBGE)", txt: "Texto do banco" };
  const vis = origensL.filter((o) => !q || `${o.nome} ${o.chave} ${o.exemplo || ""}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.tipo.localeCompare(b.tipo) || a.nome.localeCompare(b.nome));
  const apagar = async (o) => {
    if (!window.confirm(`Esquecer que ${o.chave} é ${o.nome}?`)) return;
    const { error } = await sb.from("fin_origens").delete().eq("id", o.id);
    if (error) return ctx.notify(errMsg(error));
    recarregar();
  };
  return (
    <Quadro titulo={`🔑 Origens conhecidas (${origensL.length})`} acao={<button type="button" className="btn ghost sm" onClick={() => setAberto(!aberto)}>{aberto ? "Esconder" : "Ver"}</button>}>
      <p className="hint" style={{ margin: 0 }}>
        Cada conciliação confirmada ensina ao sistema quem está por trás do dinheiro: CNPJ ou CPF que o banco mostra, banco e agência,
        código do município (IBGE) ou, sem nada disso, o texto do banco. Na próxima linha igual a sugestão já sabe o nome (🔑 já conhecido).
        Se a mesma origem já levou a nomes diferentes, fica “ambígua” e não é usada.
      </p>
      {pode && <PreCadastro ctx={ctx} rec={rec} procs={procs} depois={() => { recarregar(); setAberto(true); }} />}
      {aberto && <>
        <input className="input" style={{ maxWidth: 320 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nome, CNPJ, texto…" aria-label="Buscar origem" />
        {!vis.length ? <div className="hint">Nada ainda: confirme conciliações para o sistema aprender.</div> : (
          <div style={{ maxHeight: 420, overflow: "auto" }}>
            <table className="itab compacta">
              <thead><tr><th>Tipo</th><th>Origem</th><th>Quem é</th><th className="n">Vezes</th><th>Exemplo no banco</th>{pode && <th />}</tr></thead>
              <tbody>{vis.map((o) => {
                const [k, ...v] = o.chave.split(":");
                return (
                  <tr key={o.id}>
                    <td>{o.tipo === "pagar" ? "📤 Pagamento" : "📥 Recebimento"}</td>
                    <td><span className="hint">{ROT[k] || k}</span><div>{v.join(":")}</div></td>
                    <td>{o.ambiguo ? <span style={{ color: "var(--amber)" }}>⚠ ambígua: {[o.nome, ...(o.outros_nomes || [])].join(" / ")}</span> : o.nome}{o.doc && <div className="hint">{o.doc}</div>}</td>
                    <td className="n">{o.vezes}</td>
                    <td className="hint" style={{ maxWidth: 280 }}>{o.exemplo}</td>
                    {pode && <td><button type="button" className="btn ghost sm" title="Esquecer" onClick={() => apagar(o)}>🗑</button></td>}
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
      </>}
    </Quadro>
  );
}

/**
 * 🏛 Pré-cadastrar órgãos: para cada município dos clientes públicos (Financeiro) e dos processos, busca na Receita
 * todos os CNPJs públicos da cidade e grava nas Origens conhecidas, ligados ao cliente daquela cidade.
 */
function PreCadastro({ ctx, rec, procs, depois }) {
  const [uf, setUf] = useState("MG");
  const [prog, setProg] = useState(null); // { feito, total }
  const [res, setRes] = useState(null);   // { grupos, semCidade, achados, linhas, falhas }
  const [gravando, setGravando] = useState(false);
  const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

  const buscar = async () => {
    setRes(null);
    try {
      const r = await fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios`);
      if (!r.ok) throw new Error("O IBGE não respondeu agora. Tente de novo.");
      const cidades = (await r.json()).map((m) => ({ cod7: String(m.id), nome: m.nome }));
      const clientes = [
        ...rec.filter((t) => t.status !== "cancelado" && (t.origem === "licitacao" || ehPublico(t.cliente_nome))).map((t) => ({ nome: t.cliente_nome, erp: true, municipio: (String(t.obs || "").match(/· ([^·/]+)\/[A-Z]{2}\b/) || [])[1] })),
        ...procs.filter((p) => p.orgao).map((p) => ({ nome: p.orgao, municipio: p.municipio })),
      ];
      const { grupos, semCidade } = clientesPorCidade(clientes, cidades);
      if (!grupos.length) throw new Error(`Nenhum cliente público de ${uf} encontrado. Lance os títulos a receber ou cadastre os processos antes.`);
      const achados = new Map(), falhas = [];
      setProg({ feito: 0, total: grupos.length });
      for (let i = 0; i < grupos.length; i++) {
        const g = grupos[i], lista = [];
        let cursor = null, ok = false;
        // a Receita (minhareceita.org) recusa busca pesada por 1 minuto: espera e tenta de novo
        for (let tent = 0; tent < 4 && !ok; tent++) {
          try {
            do {
              const q = await fetch(`https://minhareceita.org/?municipio=${g.cidade.cod7}&natureza_juridica=${NATUREZAS_PUBLICAS}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
              const j = await q.json().catch(() => ({}));
              if (!q.ok || !Array.isArray(j.data)) throw new Error(j.message || String(q.status));
              for (const x of j.data) lista.push({ cnpj: String(x.cnpj).padStart(14, "0"), razao_social: x.razao_social, natureza: x.codigo_natureza_juridica, situacao: x.descricao_situacao_cadastral });
              cursor = j.cursor || null;
              if (cursor) await espera(1500);
            } while (cursor);
            ok = true;
          } catch { lista.length = 0; cursor = null; setProg({ feito: i, total: grupos.length, esperando: true }); await espera(65000); }
        }
        if (ok) achados.set(g.cidade.cod7, lista); else falhas.push(g.cidade.nome);
        setProg({ feito: i + 1, total: grupos.length });
        await espera(2000);
      }
      setRes({ grupos, semCidade, achados, falhas, linhas: linhasPreCadastro(grupos, achados, quem(ctx.email)) });
    } catch (e) { ctx.notify(errMsg(e)); }
    setProg(null);
  };

  const gravar = async () => {
    setGravando(true);
    try {
      // refaz o pré-cadastro anterior (o que foi aprendido em conciliações fica)
      const { error: e1 } = await sb.from("fin_origens").delete().like("exemplo", "Pré-cadastro:%").eq("vezes", 1);
      if (e1) throw e1;
      let n = 0;
      for (let i = 0; i < res.linhas.length; i += 300) {
        const { data, error } = await sb.from("fin_origens").upsert(res.linhas.slice(i, i + 300), { onConflict: "conta_id,tipo,chave", ignoreDuplicates: true }).select("id");
        if (error) throw error;
        n += (data || []).length;
      }
      ctx.notify(`${n} origem(ns) pré-cadastrada(s).`);
      setRes(null); depois();
    } catch (e) { ctx.notify(errMsg(e)); }
    setGravando(false);
  };

  const nCnpj = res ? res.linhas.filter((l) => l.chave.startsWith("cnpj:")).length : 0;
  return (
    <div className="card" style={{ padding: 10 }}>
      <div className="row-inline" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <b>🏛 Pré-cadastrar órgãos</b>
        <select className="input" style={{ width: "auto" }} value={uf} onChange={(e) => setUf(e.target.value)} aria-label="Estado">
          {"AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO".split(" ").map((u) => <option key={u}>{u}</option>)}
        </select>
        <button type="button" className="btn sm" disabled={!!prog || gravando} onClick={buscar}>{prog ? <><span className="spin" /> {prog.feito}/{prog.total} cidades{prog.esperando ? " (a Receita pediu 1 minuto…)" : ""}</> : "Buscar na Receita"}</button>
      </div>
      <p className="hint" style={{ margin: "6px 0 0" }}>
        Para cada cidade dos clientes públicos (títulos do Financeiro) e dos processos, busca na Receita todos os CNPJs públicos
        da cidade (município, câmara, fundos de saúde, assistência e educação, SAAE, fundações, hospitais, órgãos do estado…)
        e liga cada um ao cliente daquela cidade. Lance antes os títulos a receber, para usar os nomes dos clientes.
      </p>
      {res && <div className="stack" style={{ gap: 6, marginTop: 6 }}>
        <div><b>{res.grupos.length} cidade(s)</b> · <b>{nCnpj} CNPJ(s)</b> públicos achados{res.falhas.length > 0 && <> · <span style={{ color: "var(--red)" }}>sem resposta: {res.falhas.join(", ")}</span></>}</div>
        {res.semCidade.length > 0 && <div className="hint">Sem cidade reconhecida (ficam de fora): {res.semCidade.slice(0, 15).join(" · ")}{res.semCidade.length > 15 ? ` e mais ${res.semCidade.length - 15}` : ""}</div>}
        <div style={{ maxHeight: 320, overflow: "auto" }}>
          <table className="itab compacta">
            <thead><tr><th>Cidade</th><th>Cliente(s)</th><th>Órgãos achados → cliente</th></tr></thead>
            <tbody>{res.grupos.map((g) => (
              <tr key={g.cidade.cod7}>
                <td>{g.cidade.nome}</td>
                <td>{[...g.clientes].join(" · ")}</td>
                <td className="hint">{res.linhas.filter((l) => l.chave.startsWith("cnpj:") && l.exemplo.endsWith(`(${g.cidade.nome})`)).map((l) => `${l.exemplo.replace(/^Pré-cadastro: /, "").replace(/ \([^)]*\)$/, "")} [${tipoOrgao(l.exemplo)}] → ${l.nome}`).join(" · ") || "—"}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="row-inline" style={{ gap: 8 }}>
          <button type="button" className="btn" disabled={gravando} onClick={gravar}>{gravando ? <span className="spin" /> : null}Gravar {res.linhas.length} origem(ns)</button>
          <button type="button" className="btn ghost" disabled={gravando} onClick={() => setRes(null)}>Descartar</button>
        </div>
      </div>}
    </div>
  );
}
