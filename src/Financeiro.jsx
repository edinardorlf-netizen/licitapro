// =====================================================================
// LicitaPro · Financeiro — v57 (02/12/2026) contas a receber do privado; completo desde 04/12/2026 (pedido do dono):
// 📊 Métricas · 📅 Por ano (FinAnual.jsx, 14/12) · 💵 Fluxo de caixa · 📈 DRE · 🧮 Impostos (FinImpostos.jsx, 07/12) · 💳 Dívidas (FinDividas.jsx, 09/12) · 🏦 Conciliação (FinConciliacao.jsx, 09/12) · 📥 Contas a receber (privado e licitações) · 📤 Contas a pagar ·
// ➕ Lançar · ⚙ Plano de contas e bancos. Tabelas fin_receber, fin_pagar, fin_categorias (plano de contas do
// sistema de gestão), fin_bancos; área de permissão "financeiro". Regras em financeiro.js; relatórios em FinRelatorios.jsx.
// =====================================================================
import React, { useState, useEffect, useMemo, useRef } from "react";
import { sb, brl, errMsg, conectorTem } from "./util.js";
import { todas, leitorIncremental, porCampos } from "./dados.js";
import { paginasPdf } from "./estoque.js";
import { parcelas as parcelasDaCondicao, dataBR, nOrc } from "./orcamento.js";
import { FORMAS, hojeISO, somaDiasISO, difDias, situacao, SITUACAO, analisar, lerBoleto, soDigitos, nomeCategoria, jurosPorTitulo } from "./financeiro.js";
import { Metricas, Fluxo, DRE, PlanoBancos, Quadro, Cartao } from "./FinRelatorios.jsx";
import Impostos from "./FinImpostos.jsx";
import Dividas from "./FinDividas.jsx";
import Conciliacao from "./FinConciliacao.jsx";
import ImportarOuro from "./FinImportarOuro.jsx";
import PorAno from "./FinAnual.jsx";

const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const pct = (v) => (v == null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);
const parseNum = (s) => { if (typeof s === "number") return s; const t = String(s || "").trim(); if (!t) return null; const v = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? v : null; };
const fmtIn = (v) => (v == null || v === "" ? "" : Number(v).toFixed(2).replace(".", ","));
const normal = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
const numPC = (p) => `PC ${String(p.numero || 0).padStart(4, "0")}`;

// Os dois tipos de conta usam a mesma tela; muda a tabela, quem é a outra parte e as palavras.
const TIPO = {
  receber: { tabela: "fin_receber", nome: (c) => c.cliente_nome, campoNome: "cliente_nome", campoDoc: "cliente_doc", pessoa: "Cliente", feito: "Recebido", fazer: "✅ Recebido", em: "Recebido em", aberto: "A receber" },
  pagar: { tabela: "fin_pagar", nome: (c) => c.fornecedor_nome, campoNome: "fornecedor_nome", campoDoc: "fornecedor_doc", pessoa: "Fornecedor", feito: "Pago", fazer: "✅ Pago", em: "Pago em", aberto: "A pagar" },
};
const Situacao = ({ c, tipo }) => {
  const k = situacao(c), s = SITUACAO[k];
  const nome = k === "pago" ? TIPO[tipo].feito : k === "aberto" ? TIPO[tipo].aberto : s.nome;
  return <span className="tag" style={{ background: "transparent", border: `1px solid ${s.cor}`, color: s.cor }}>{nome}</span>;
};

// Quem altera o Financeiro pode acrescentar subcategoria ao plano no próprio campo: o Financeiro põe aqui a
// função que guarda a conta nova na lista (null = só escolher).
export const PlanoNovo = React.createContext(null);

/** Próximo código livre do grupo: o maior código numérico + 1 (ou o último trecho de "6.01" + 1) */
export function proximoCodigo(contasDoGrupo, todas) {
  const usados = new Set(todas.map((c) => String(c.codigo)));
  const cods = contasDoGrupo.map((c) => String(c.codigo));
  if (!cods.length) return "";
  let prox = null;
  if (cods.every((c) => /^\d+$/.test(c))) { let n = Math.max(...cods.map(Number)) + 1; while (usados.has(String(n))) n++; prox = String(n); }
  else {
    const m = cods.map((c) => /^(.*\D)(\d+)$/.exec(c)).filter(Boolean);
    if (m.length === cods.length && m.every((x) => x[1] === m[0][1])) {
      const larg = Math.max(...m.map((x) => x[2].length)); let n = Math.max(...m.map((x) => Number(x[2]))) + 1;
      while (usados.has(m[0][1] + String(n).padStart(larg, "0"))) n++;
      prox = m[0][1] + String(n).padStart(larg, "0");
    }
  }
  return prox || "";
}

/** Conta do plano (só as ativas do tipo): clica na lista ou digita código/nome para procurar; "➕ Subcategoria" cria uma conta nova no grupo */
export function CampoCategoria({ cats, tipo, value, onChange, mini, rotulo = "Conta do plano" }) {
  const guardarNova = React.useContext(PlanoNovo);
  const [aberto, setAberto] = useState(false);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState(null);
  const [marc, setMarc] = useState(0);
  const [nova, setNova] = useState(null);
  const [gravando, setGravando] = useState(false);
  const inp = useRef(null);
  const lista = cats.filter((c) => (c.ativo || c.id === value) && (c.tipo === tipo || c.tipo === "ambos"));
  const grupos = [];
  for (const c of lista) { let g = grupos.find((x) => x.codigo === c.grupo_codigo); if (!g) grupos.push((g = { codigo: c.grupo_codigo, nome: c.grupo_nome, contas: [] })); g.contas.push(c); }
  useEffect(() => {
    if (!aberto) return;
    const fechar = (e) => { if (e.type === "scroll" && e.target && e.target.closest && e.target.closest(".plano-lista")) return; setAberto(false); };
    window.addEventListener("scroll", fechar, true); window.addEventListener("resize", fechar);
    return () => { window.removeEventListener("scroll", fechar, true); window.removeEventListener("resize", fechar); };
  }, [aberto]);
  if (mini) return <select className="input mini" value={value || ""} onChange={(e) => onChange(e.target.value || null)} aria-label={rotulo}>
    <option value="">— escolha a conta —</option>
    {grupos.map((g) => <optgroup key={g.codigo} label={`${g.codigo} · ${g.nome}`}>{g.contas.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nome}</option>)}</optgroup>)}
  </select>;

  const atual = value ? cats.find((c) => c.id === value) : null;
  const texto = (c) => `${c.codigo} · ${c.nome}`;
  const palavras = normal(q).split(" ").filter(Boolean);
  const bate = (c, g) => { const t = normal(`${c.codigo} ${c.nome} ${g.nome}`); return palavras.every((p) => t.includes(p)); };
  const vis = grupos.map((g) => ({ ...g, contas: g.contas.filter((c) => bate(c, g)) })).filter((g) => g.contas.length);
  const plana = vis.flatMap((g) => g.contas);
  const abrir = () => { const r = inp.current.getBoundingClientRect(); const abaixo = window.innerHeight - r.bottom; setPos({ left: r.left, width: Math.max(r.width, 300), ...(abaixo < 240 && r.top > abaixo ? { bottom: window.innerHeight - r.top + 2, maxHeight: Math.min(320, r.top - 12) } : { top: r.bottom + 2, maxHeight: Math.min(320, abaixo - 12) }) }); setQ(""); setMarc(0); setAberto(true); };
  const escolher = (c) => { onChange(c ? c.id : null); setAberto(false); setQ(""); if (inp.current) inp.current.blur(); };
  const tecla = (e) => {
    if (!aberto) { if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); abrir(); } return; }
    if (e.key === "Escape") { setAberto(false); inp.current.blur(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setMarc((m) => Math.min(m + 1, plana.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setMarc((m) => Math.max(m - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (plana[marc]) escolher(plana[marc]); }
  };
  const abrirNova = () => {
    const g = (atual && grupos.find((x) => x.codigo === atual.grupo_codigo)) || vis[0] || grupos[0];
    if (!g) return;
    setNova({ grupo: g.codigo, nome: q.trim().toUpperCase(), codigo: proximoCodigo(cats.filter((c) => c.grupo_codigo === g.codigo), cats) });
    setAberto(false);
  };
  const trocarGrupo = (cod) => setNova((n) => ({ ...n, grupo: cod, codigo: proximoCodigo(cats.filter((c) => c.grupo_codigo === cod), cats) }));
  const criar = async () => {
    const doGrupo = cats.filter((c) => c.grupo_codigo === nova.grupo), ref = doGrupo.find((c) => c.tipo === tipo) || doGrupo[0];
    const nome = nova.nome.trim().toUpperCase(), codigo = nova.codigo.trim();
    if (!ref || !nome || !codigo) return alert("Informe o grupo, o código e o nome da subcategoria.");
    if (cats.some((c) => String(c.codigo) === codigo)) return alert("Já existe uma conta com esse código.");
    if (doGrupo.some((c) => normal(c.nome) === normal(nome))) return alert("Esse grupo já tem uma conta com esse nome.");
    setGravando(true);
    const { data, error } = await sb.from("fin_categorias").insert({ codigo, nome, grupo_codigo: ref.grupo_codigo, grupo_nome: ref.grupo_nome, dre: ref.dre, tipo: ref.tipo, ordem: Math.max(...doGrupo.map((c) => Number(c.ordem || 0))) }).select().single();
    setGravando(false);
    if (error) return alert(/duplicate|unique/i.test(error.message || "") ? "Já existe uma conta com esse código." : errMsg(error));
    guardarNova(data); onChange(data.id); setNova(null);
  };
  let i = -1;
  return (
    <div className="stack" style={{ gap: 2, flex: "1 1 260px", minWidth: 0 }}>
      <span className="hint">{rotulo}</span>
      <div className="row-inline" style={{ gap: 6, flexWrap: "nowrap" }}>
        <input ref={inp} className="input" style={{ flex: 1, minWidth: 0 }} role="combobox" aria-expanded={aberto} aria-label={rotulo} autoComplete="off"
          placeholder="Digite o código ou o nome da conta" value={aberto ? q : atual ? texto(atual) : ""}
          onFocus={abrir} onClick={() => !aberto && abrir()} onChange={(e) => { setQ(e.target.value); setMarc(0); if (!aberto) abrir(); }} onKeyDown={tecla} onBlur={() => setTimeout(() => setAberto(false), 150)} />
        {guardarNova && <button type="button" className="btn ghost sm" style={{ whiteSpace: "nowrap" }} onClick={abrirNova} title="Acrescentar uma subcategoria ao plano de contas">➕ Subcategoria</button>}
      </div>
      {aberto && pos && <div className="plano-lista" style={{ position: "fixed", zIndex: 60, overflowY: "auto", background: "var(--surface)", border: "1px solid var(--line, #d7dde3)", borderRadius: 10, boxShadow: "0 8px 24px rgba(0,0,0,.18)", padding: 4, ...pos }}>
        {atual && !palavras.length && <div className="plano-op" onMouseDown={(e) => { e.preventDefault(); escolher(null); }} style={{ padding: "6px 8px", cursor: "pointer", color: "var(--muted, #6b7280)" }}>— tirar a conta —</div>}
        {vis.map((g) => <div key={g.codigo}>
          <div className="hint" style={{ padding: "6px 8px 2px", fontWeight: 700 }}>{g.codigo} · {g.nome}</div>
          {g.contas.map((c) => { i++; const k = i; return <div key={c.id} onMouseDown={(e) => { e.preventDefault(); escolher(c); }} onMouseEnter={() => setMarc(k)}
            style={{ padding: "6px 8px 6px 16px", cursor: "pointer", borderRadius: 6, fontSize: 13.5, background: k === marc ? "rgba(13,94,107,.12)" : c.id === value ? "rgba(13,94,107,.05)" : "transparent", fontWeight: c.id === value ? 700 : 400 }}>{texto(c)}</div>; })}
        </div>)}
        {!plana.length && <div className="hint" style={{ padding: 8 }}>Nenhuma conta com “{q.trim()}”.{guardarNova ? " Use ➕ Subcategoria para criar." : ""}</div>}
      </div>}
      {nova && <div className="stack" style={{ gap: 6, padding: 10, border: "1px dashed var(--line, #d7dde3)", borderRadius: 10 }}>
        <b style={{ fontSize: 13 }}>Nova subcategoria no plano de contas</b>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="stack" style={{ gap: 2, flex: "1 1 200px" }}><span className="hint">Categoria (grupo)</span><select className="input mini" value={nova.grupo} onChange={(e) => trocarGrupo(e.target.value)}>{grupos.map((g) => <option key={g.codigo} value={g.codigo}>{g.codigo} · {g.nome}</option>)}</select></label>
          <label className="stack" style={{ gap: 2 }}><span className="hint">Código</span><input className="input mini" style={{ width: 90 }} value={nova.codigo} onChange={(e) => setNova({ ...nova, codigo: e.target.value })} /></label>
          <label className="stack" style={{ gap: 2, flex: "2 1 220px" }}><span className="hint">Nome da subcategoria</span><input className="input mini" autoFocus value={nova.nome} onChange={(e) => setNova({ ...nova, nome: e.target.value })} onKeyDown={(e) => e.key === "Enter" && criar()} /></label>
          <button type="button" className="btn sm" disabled={gravando} onClick={criar}>{gravando ? "Criando…" : "Criar e usar"}</button>
          <button type="button" className="btn ghost sm" onClick={() => setNova(null)}>Cancelar</button>
        </div>
        <span className="hint">Entra no DRE na mesma linha das outras contas do grupo; dá para mudar em ⚙ Plano de contas e bancos.</span>
      </div>}
    </div>
  );
}

export default function Financeiro({ ctx }) {
  const { notify } = ctx;
  const pode = ctx.pode;
  const [sub, setSub] = useState("metricas");
  const [rec, setRec] = useState(null);
  const [pag, setPag] = useState([]);
  const [catsL, setCats] = useState([]);
  const [bancos, setBancos] = useState([]);
  const [orcs, setOrcs] = useState([]);
  const [clientes, setClientes] = useState([]);
  const [pcs, setPcs] = useState([]);
  const [procs, setProcs] = useState([]);
  const [filtroR, setFiltroR] = useState("abertas");
  const [filtroP, setFiltroP] = useState("abertas");
  const [verRec, setVerRec] = useState("lista");
  const [erro, setErro] = useState("");

  // Títulos: a 1ª leitura traz tudo; depois de cada ação só vem o que mudou (antes eram ~3 MB a cada baixa).
  // O resto (plano de contas, bancos, clientes…) só é lido de novo quando pedido com carregar(true).
  const lerRec = useRef(null), lerPag = useRef(null), leuResto = useRef(false);
  if (!lerRec.current) { lerRec.current = leitorIncremental("fin_receber", { ordenar: porCampos("vencimento", "id") }); lerPag.current = leitorIncremental("fin_pagar", { ordenar: porCampos("vencimento", "id") }); }
  const carregar = async (tudo) => {
    try {
      const opc = async (f) => { try { return await f(); } catch { return []; } };
      if (tudo !== true && leuResto.current) {
        const [r, p] = await Promise.all([lerRec.current(), lerPag.current()]);
        setRec(r); setPag(p); setErro("");
        return;
      }
      const [r, p, c, b, o, cl, pc, pr] = await Promise.all([
        lerRec.current(),
        lerPag.current(),
        todas(() => sb.from("fin_categorias").select("*").order("ordem")),
        todas(() => sb.from("fin_bancos").select("*").order("nome")),
        opc(() => todas(() => sb.from("orcamentos").select("id,numero,data,data_resposta,cliente_id,cliente_nome,cliente_doc,condicao,status,total").order("numero", { ascending: false }))),
        opc(() => todas(() => sb.from("clientes").select("id,codigo,nome,cnpj_cpf").order("nome"))),
        opc(() => todas(() => sb.from("compras_pedidos").select("id,numero,fornecedor,status,total,condicao,aprovado_em").eq("status", "aprovado").order("numero", { ascending: false }))),
        opc(() => todas(() => sb.from("processos").select("id,orgao,numero,etapa,municipio,cnpj").order("data_sessao", { ascending: false }), 3000)),
      ]);
      setRec(r); setPag(p); setCats(c); setBancos(b); setOrcs(o); setClientes(cl); setPcs(pc); setProcs(pr); setErro(""); leuResto.current = true;
    } catch (e) { setErro(errMsg(e)); setRec((x) => x || []); }
  };
  useEffect(() => { carregar(); }, []);

  const cats = useMemo(() => new Map(catsL.map((c) => [c.id, c])), [catsL]);
  const a = useMemo(() => (rec ? analisar(rec, orcs) : null), [rec, orcs]);
  const hoje = hojeISO();
  const pagVenc = useMemo(() => pag.filter((c) => c.status === "aberto" && c.vencimento < hoje), [pag, hoje]);
  const pagSemana = useMemo(() => pag.filter((c) => c.status === "aberto" && c.vencimento >= hoje && difDias(c.vencimento, hoje) <= 7), [pag, hoje]);
  const cab = <div className="top"><div><h1>Financeiro</h1><p>Contas a pagar e a receber, fluxo de caixa, DRE e métricas</p></div></div>;
  if (!rec) return <div className="stack">{cab}<div className="card empty">Carregando…</div></div>;

  const abrirReceber = (f) => { setFiltroR(f); setVerRec("lista"); setSub("receber"); };
  const abrirPagar = (f) => { setFiltroP(f); setSub("pagar"); };
  const soma = (l) => l.reduce((s, c) => s + Number(c.valor || 0), 0);
  const SUBS = [["metricas", "📊 Métricas"], ...(conectorTem(ctx.conta, "anual") ? [["anos", "📅 Por ano"]] : []), ["fluxo", "💵 Fluxo de caixa"], ["dre", "📈 DRE"], ["impostos", "🧮 Impostos"], ["dividas", "💳 Dívidas"], ["receber", "📥 A receber", a.qtdVencidas], ["pagar", "📤 A pagar", pagVenc.length], ["conciliacao", "🏦 Conciliação"], ...(pode ? [["lancar", "➕ Lançar"]] : []), ["plano", "⚙ Plano de contas e bancos"]];
  const guardarConta = (c) => setCats((cs) => [...cs, c].sort((a, b) => Number(a.ordem || 0) - Number(b.ordem || 0)));
  return (
    <PlanoNovo.Provider value={pode ? guardarConta : null}><div className="stack">
      {cab}
      {erro && <div className="alerta-lance ruim">{erro}</div>}
      {(pagVenc.length > 0 || pagSemana.length > 0) && (
        <div className="alerta-lance ruim" role="alert" style={{ cursor: "pointer" }} onClick={() => abrirPagar(pagVenc.length ? "vencidas" : "semana")}>
          {pagVenc.length > 0 && <>⚠ {pagVenc.length} conta(s) a pagar vencida(s): {brl(soma(pagVenc))}. </>}
          {pagSemana.length > 0 && <>{pagSemana.length} a pagar nos próximos 7 dias: {brl(soma(pagSemana))}. </>}Clique para ver.
        </div>
      )}
      {(a.qtdVencidas > 0 || a.qtdEm7 > 0) && (
        <div className="alerta-lance" role="alert" style={{ cursor: "pointer", background: "var(--amber-soft)", color: "var(--amber)" }} onClick={() => abrirReceber(a.qtdVencidas ? "vencidas" : "semana")}>
          {a.qtdVencidas > 0 && <>{a.qtdVencidas} conta(s) a receber vencida(s): {brl(a.vencido)}. </>}
          {a.qtdEm7 > 0 && <>{a.qtdEm7} a receber nos próximos 7 dias: {brl(a.em7)}. </>}Clique para ver.
        </div>
      )}
      <div className="seg cats" role="tablist">
        {SUBS.map(([id, nome, c]) => <button key={id} type="button" role="tab" aria-selected={sub === id} className={sub === id ? "on" : ""} onClick={() => setSub(id)}>{nome}{c ? <span className="cnt">{c}</span> : null}</button>)}
      </div>
      {sub === "metricas" && <Metricas rec={rec} pag={pag} cats={cats} />}
      {sub === "anos" && conectorTem(ctx.conta, "anual") && <PorAno rec={rec} pag={pag} cats={cats} />}
      {sub === "fluxo" && <Fluxo rec={rec} pag={pag} bancos={bancos} irPlano={() => setSub("plano")} />}
      {sub === "dre" && <DRE rec={rec} pag={pag} cats={cats} />}
      {sub === "impostos" && <Impostos ctx={ctx} pode={pode} rec={rec} pag={pag} cats={cats} />}
      {sub === "dividas" && <Dividas ctx={ctx} pode={pode} />}
      {sub === "receber" && <>
        <div className="seg">{[["lista", "📋 Lista"], ["analise", "📊 Análise do a receber"]].map(([k, t]) => <button key={k} type="button" className={verRec === k ? "on" : ""} onClick={() => setVerRec(k)}>{t}</button>)}</div>
        {verRec === "analise" ? <Analises a={a} abrirLista={abrirReceber} irLancar={pode ? () => setSub("lancar") : null} />
          : <Contas ctx={ctx} pode={pode} tipo="receber" contas={rec} setContas={setRec} filtro={filtroR} setFiltro={setFiltroR} orcs={orcs} cats={cats} catsL={catsL} bancos={bancos} procs={procs} pcs={pcs} />}
      </>}
      {sub === "pagar" && <Contas ctx={ctx} pode={pode} tipo="pagar" contas={pag} setContas={setPag} filtro={filtroP} setFiltro={setFiltroP} orcs={orcs} cats={cats} catsL={catsL} bancos={bancos} procs={procs} pcs={pcs} />}
      {sub === "conciliacao" && <Conciliacao ctx={ctx} pode={pode} bancos={bancos} rec={rec} pag={pag} procs={procs} catsL={catsL} recarregar={carregar} irPlano={() => setSub("plano")} />}
      {sub === "lancar" && pode && <Lancar ctx={ctx} clientes={clientes} orcs={orcs} semConta={a.semConta} catsL={catsL} procs={procs} pcs={pcs} pag={pag} rec={rec} depois={carregar} />}
      {sub === "plano" && <PlanoBancos ctx={ctx} pode={pode} cats={catsL} setCats={setCats} bancos={bancos} recarregar={() => carregar(true)} />}
      {!pode && <p className="hint">Seu perfil (ou este aparelho) só consulta o financeiro. Lançar e dar baixa é no computador, por quem tem “Altera” em Financeiro.</p>}
    </div></PlanoNovo.Provider>
  );
}

// ---------------------------------------------------------------------
// 📊 Análises
// ---------------------------------------------------------------------
function Barras({ dados }) {
  const max = Math.max(1, ...dados.map((d) => Math.max(d.recebido + d.previsto + d.vencido, d.vendas)));
  const h = 150;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: h + 22, overflowX: "auto", paddingBottom: 2 }}>
        {dados.map((d) => (
          <div key={d.ym} style={{ flex: "1 0 34px", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }} title={`${d.nome}\nRecebido: ${brl(d.recebido)}\nA receber: ${brl(d.previsto)}\nVencido: ${brl(d.vencido)}\nVendas aprovadas: ${brl(d.vendas)}`}>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: h }}>
              <div style={{ width: 12, display: "flex", flexDirection: "column-reverse", height: h }}>
                <div style={{ height: (d.recebido / max) * h, background: "var(--green)", borderRadius: "3px 3px 0 0" }} />
                <div style={{ height: (d.vencido / max) * h, background: "var(--red)" }} />
                <div style={{ height: (d.previsto / max) * h, background: "#93C5FD" }} />
              </div>
              <div style={{ width: 8, height: (d.vendas / max) * h, background: "#CBD5E1", borderRadius: "3px 3px 0 0" }} />
            </div>
            <span className="hint" style={{ fontSize: 10.5 }}>{d.nome}</span>
          </div>
        ))}
      </div>
      <div className="row-inline hint" style={{ gap: 12, flexWrap: "wrap", fontSize: 11.5 }}>
        <span><i style={{ display: "inline-block", width: 10, height: 10, background: "var(--green)", borderRadius: 2 }} /> Recebido</span>
        <span><i style={{ display: "inline-block", width: 10, height: 10, background: "var(--red)", borderRadius: 2 }} /> Vencido</span>
        <span><i style={{ display: "inline-block", width: 10, height: 10, background: "#93C5FD", borderRadius: 2 }} /> A receber</span>
        <span><i style={{ display: "inline-block", width: 10, height: 10, background: "#CBD5E1", borderRadius: 2 }} /> Vendas aprovadas (orçamentos)</span>
      </div>
    </div>
  );
}

function Analises({ a, abrirLista, irLancar }) {
  return (
    <div className="stack">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
        <Cartao t="A receber (em aberto)" v={brl(a.aReceber)} sub={`${a.qtdAbertas} conta(s)`} onClick={() => abrirLista("abertas")} />
        <Cartao t="Vencido" v={brl(a.vencido)} sub={`${a.qtdVencidas} conta(s) · ${pct(a.inadimplencia)} do em aberto`} cor={a.vencido > 0 ? "var(--red)" : undefined} onClick={() => abrirLista("vencidas")} />
        <Cartao t="Vence nos próximos 7 dias" v={brl(a.em7)} sub={`${a.qtdEm7} conta(s)`} cor={a.em7 > 0 ? "var(--amber)" : undefined} onClick={() => abrirLista("semana")} />
        <Cartao t="Recebido neste mês" v={brl(a.recebidoMes)} cor="var(--green)" onClick={() => abrirLista("pagas")} />
        <Cartao t="Prazo médio de recebimento" v={a.prazoMedio == null ? "—" : `${a.prazoMedio} dias`} sub={a.pontualidade == null ? "da emissão ao recebimento" : `${pct(a.pontualidade)} pagas em dia`} />
      </div>
      {a.semConta.length > 0 && (
        <div className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>
          {a.semConta.length} orçamento(s) aprovado(s) ainda sem conta a receber ({brl(a.semConta.reduce((s, o) => s + Number(o.total || 0), 0))}).
          {irLancar && <> <button type="button" className="btn ghost sm" style={{ marginLeft: 6 }} onClick={irLancar}>Lançar agora</button></>}
        </div>
      )}
      <Quadro titulo="Mês a mês (12 meses para trás e 6 à frente)"><Barras dados={a.porMes} /></Quadro>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 12 }}>
        <Quadro titulo="Vencidas por tempo de atraso">
          <table className="itab"><thead><tr><th>Atraso</th><th className="n">Contas</th><th className="n">Valor</th></tr></thead>
            <tbody>{a.faixas.map((f) => <tr key={f.nome}><td>{f.nome}</td><td className="n">{f.qtd}</td><td className="n" style={{ color: f.valor ? "var(--red)" : undefined }}>{brl(f.valor)}</td></tr>)}</tbody>
          </table>
        </Quadro>
        <Quadro titulo="Previsão de recebimento">
          <table className="itab"><thead><tr><th>Mês</th><th className="n">A receber</th></tr></thead>
            <tbody>{a.porMes.filter((m) => m.previsto > 0).map((m) => <tr key={m.ym}><td>{m.nome}</td><td className="n">{brl(m.previsto)}</td></tr>)}</tbody>
          </table>
          {!a.porMes.some((m) => m.previsto > 0) && <div className="empty">Nada a receber nos próximos meses.</div>}
        </Quadro>
      </div>
      <Quadro titulo="Por cliente">
        {!a.porCliente.length ? <div className="empty">Nenhuma conta lançada ainda.</div> : (
          <div style={{ overflowX: "auto" }}>
            <table className="itab"><thead><tr><th>Cliente</th><th className="n">Em aberto</th><th className="n">Vencido</th><th className="n">Mais antigo vencido</th><th className="n">Recebido</th><th className="n">Atraso médio ao pagar</th></tr></thead>
              <tbody>{a.porCliente.map((x) => (
                <tr key={x.cliente} style={x.vencido > 0 ? { background: "#FEF2F2" } : undefined}>
                  <td>{x.cliente}</td><td className="n">{brl(x.aberto)}</td><td className="n" style={{ color: x.vencido ? "var(--red)" : undefined, fontWeight: x.vencido ? 700 : 400 }}>{brl(x.vencido)}</td>
                  <td className="n">{x.diasVencido ? `${x.diasVencido} dias` : "—"}</td><td className="n">{brl(x.recebido)}</td>
                  <td className="n">{x.atrasoMedio == null ? "—" : x.atrasoMedio > 0 ? `${x.atrasoMedio} dias` : "em dia"}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Quadro>
    </div>
  );
}

// ---------------------------------------------------------------------
// 📥 Contas a receber · 📤 Contas a pagar (mesma tela)
// ---------------------------------------------------------------------
const FILTROS = [["abertas", "Em aberto"], ["vencidas", "Vencidas"], ["semana", "Vencem em 7 dias"], ["pagas", "Baixadas"], ["conferir", "A confirmar"], ["canceladas", "Canceladas"], ["todas", "Todas"]];

function Contas({ ctx, pode, tipo, contas, setContas, filtro, setFiltro, orcs, cats, catsL, bancos, procs, pcs }) {
  const { notify } = ctx;
  const T = TIPO[tipo];
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [baixa, setBaixa] = useState(null); // { id, data, valor, banco }
  const hoje = hojeISO();
  const orcPorId = useMemo(() => new Map(orcs.map((o) => [o.id, o])), [orcs]);
  const procPorId = useMemo(() => new Map(procs.map((p) => [p.id, p])), [procs]);
  const pcPorId = useMemo(() => new Map(pcs.map((p) => [p.id, p])), [pcs]);
  const jurosDe = useMemo(() => (tipo === "pagar" ? jurosPorTitulo(contas) : new Map()), [contas, tipo]);
  const tituloDeJuros = (c) => String(c.documento || "").startsWith("JUROS:") && contas.find((t) => t.id === c.documento.slice(6));
  const bancosAt = bancos.filter((b) => b.ativo !== false);
  const vis = contas.filter((c) => {
    const s = situacao(c, hoje);
    if (filtro === "abertas" && c.status !== "aberto") return false;
    if (filtro === "vencidas" && s !== "vencido") return false;
    if (filtro === "semana" && !(s === "hoje" || s === "semana")) return false;
    if (filtro === "pagas" && c.status !== "pago") return false;
    if (filtro === "canceladas" && c.status !== "cancelado") return false;
    if (filtro === "conferir" && !(c.conferir && c.status !== "cancelado")) return false;
    if (cat === "sem" ? c.categoria_id : cat && c.categoria_id !== cat) return false;
    if (q) {
      const p = c.processo_id && procPorId.get(c.processo_id);
      const t = normal(q);
      if (!normal([T.nome(c), c.descricao, c.documento, c.nota_fiscal, c.nosso_numero, c.linha_digitavel, c.obs, p && `${p.orgao} ${p.numero}`].join(" ")).includes(t)) return false;
    }
    return true;
  });
  if (filtro === "pagas") vis.sort((x, y) => String(y.pago_em || "").localeCompare(String(x.pago_em || "")));
  const total = vis.reduce((s, c) => s + Number(c.status === "pago" ? c.valor_pago ?? c.valor : c.valor), 0);
  const semCat = contas.filter((c) => c.status !== "cancelado" && !c.categoria_id).length;
  const aConferir = contas.filter((c) => c.conferir && c.status !== "cancelado").length;

  const salvar = async (id, patch) => {
    const { data, error } = await sb.from(T.tabela).update({ ...patch, alterado_em: new Date().toISOString(), alterado_por: quem(ctx.email) }).eq("id", id).select().single();
    if (error) { notify(errMsg(error)); return false; }
    setContas((cs) => cs.map((c) => (c.id === id ? data : c)));
    return true;
  };
  const darBaixa = async () => {
    const v = parseNum(baixa.valor);
    if (!baixa.data) return notify("Informe a data.");
    if (!(v > 0)) return notify("Informe o valor.");
    if (await salvar(baixa.id, { status: "pago", pago_em: baixa.data, valor_pago: v, banco_id: baixa.banco || null, conferir: false })) { notify(`${T.feito}: registrado.`); setBaixa(null); }
  };
  const apagar = async (c) => {
    if (!window.confirm(`Apagar de vez a conta de ${T.nome(c)} (${brl(c.valor)}, vencimento ${dataBR(c.vencimento)})? Prefira “Cancelar” se ela só não vale mais.`)) return;
    const { error } = await sb.from(T.tabela).delete().eq("id", c.id);
    if (error) return notify(errMsg(error));
    setContas((cs) => cs.filter((x) => x.id !== c.id));
  };
  const copiar = async (t) => { try { await navigator.clipboard.writeText(soDigitos(t)); notify("Linha digitável copiada."); } catch { window.prompt("Copie a linha digitável:", soDigitos(t)); } };
  const usadas = useMemo(() => { const ids = new Set(contas.map((c) => c.categoria_id).filter(Boolean)); return catsL.filter((c) => ids.has(c.id)); }, [contas, catsL]);
  const cols = pode ? 9 : 8;

  return (
    <div className="stack">
      {semCat > 0 && <div className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)", cursor: "pointer" }} onClick={() => { setCat("sem"); setFiltro("todas"); }}>{semCat} conta(s) sem conta do plano: escolha a conta na coluna “Conta do plano” para entrarem certo no DRE. Clique para ver.</div>}
      {aConferir > 0 && filtro !== "conferir" && <div className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)", cursor: "pointer" }} onClick={() => setFiltro("conferir")}>{aConferir} conta(s) importadas do sistema de gestão <b>a confirmar</b>: a situação (em aberto ou {T.feito.toLowerCase()}) é a do ERP, sem comprovante. A 🏦 Conciliação com o extrato confirma sozinha; ou confira e clique ✓ Confirmar. Clique para ver.</div>}
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select className="input" style={{ width: "auto" }} value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtro">{FILTROS.map(([k, t]) => <option key={k} value={k}>{k === "pagas" ? `${T.feito}s` : t}</option>)}</select>
        <select className="input" style={{ width: "auto", maxWidth: 280 }} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Conta do plano">
          <option value="">Todas as contas do plano</option><option value="sem">Sem conta do plano</option>
          {usadas.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nome}</option>)}
        </select>
        <input className="input" style={{ flex: "1 1 240px", maxWidth: 360 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Buscar ${T.pessoa.toLowerCase()}, descrição, NF, documento…`} aria-label="Buscar" />
        <span className="hint">{vis.length} conta(s) · <b>{brl(total)}</b></span>
      </div>
      {!vis.length ? <div className="card empty">Nada com esse filtro.</div> : (
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          <table className="itab">
            <thead><tr><th>Vencimento</th><th>{T.pessoa}</th><th>Descrição</th><th>Conta do plano</th><th className="n">Parcela</th><th className="n">Valor</th><th>Forma</th><th>Situação</th>{pode && <th>Ações</th>}</tr></thead>
            <tbody>{vis.map((c) => {
              const o = c.orcamento_id && orcPorId.get(c.orcamento_id);
              const p = c.processo_id && procPorId.get(c.processo_id);
              const pc = c.compra_pedido_id && pcPorId.get(c.compra_pedido_id);
              const s = situacao(c, hoje);
              const k = c.categoria_id && cats.get(c.categoria_id);
              return (
                <React.Fragment key={c.id}>
                  <tr style={s === "vencido" ? { background: "#FEF2F2" } : undefined}>
                    <td style={{ whiteSpace: "nowrap" }}>{dataBR(c.vencimento)}{s === "vencido" && <div className="hint" style={{ color: "var(--red)" }}>{difDias(hoje, c.vencimento)} dias</div>}</td>
                    <td style={{ minWidth: 160 }}>{T.nome(c)}{c[T.campoDoc] && <div className="hint">{c[T.campoDoc]}</div>}{tipo === "receber" && c.origem === "licitacao" && <div className="hint">🏛 licitação</div>}</td>
                    <td style={{ minWidth: 160 }}>{c.descricao || "—"}
                      {c.nota_fiscal && <div className="hint">NF {c.nota_fiscal}</div>}
                      {c.documento && !c.documento.startsWith("JUROS:") && <div className="hint">Doc. {c.documento}</div>}
                      {p && <div className="hint">{p.orgao} · {p.numero}</div>}
                      {o && <div className="hint">Orçamento nº {nOrc(o.numero)}</div>}
                      {pc && <div className="hint">{numPC(pc)} · {pc.fornecedor}</div>}
                      {c.nosso_numero && <div className="hint">Nosso nº {c.nosso_numero}</div>}
                    </td>
                    <td style={{ minWidth: 190 }}>{pode
                      ? <CampoCategoria mini cats={catsL} tipo={tipo} value={c.categoria_id} onChange={(v) => salvar(c.id, { categoria_id: v })} />
                      : <span className="hint">{nomeCategoria(k)}</span>}</td>
                    <td className="n">{c.parcelas > 1 ? `${c.parcela}/${c.parcelas}` : "única"}</td>
                    <td className="n">{brl(c.valor)}{c.status === "pago" && c.valor_pago != null && Number(c.valor_pago) !== Number(c.valor) && <div className="hint">{T.feito.toLowerCase()} {brl(c.valor_pago)}{Number(c.valor_pago) < Number(c.valor) && <> · desconto {brl(Number(c.valor) - Number(c.valor_pago))}</>}</div>}
                      {jurosDe.get(c.id) && <div className="hint" style={{ color: "var(--red)", cursor: "pointer" }} title="Juros/multa lançados à parte na conta 4361 (clique para ver)" onClick={() => { setFiltro("todas"); setCat(""); setQ(jurosDe.get(c.id).documento); }}>+ juros {brl(jurosDe.get(c.id).valor)} → 4361</div>}
                      {tituloDeJuros(c) && <div className="hint" style={{ cursor: "pointer" }} title="Clique para ver o título" onClick={() => { const t = tituloDeJuros(c); setFiltro("todas"); setCat(""); setQ(t.documento || t.descricao || ""); }}>juros do título {brl(tituloDeJuros(c).valor)}</div>}</td>
                    <td>{c.forma}{c.linha_digitavel && <div><button type="button" className="linklike hint" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textDecoration: "underline" }} onClick={() => copiar(c.linha_digitavel)} title={c.linha_digitavel}>copiar linha</button></div>}</td>
                    <td style={{ whiteSpace: "nowrap" }}><Situacao c={c} tipo={tipo} />{c.conferir && c.status !== "cancelado" && <div className="hint" style={{ color: "var(--amber)" }} title="Situação vinda do sistema de gestão, ainda sem comprovante (extrato)">⚠ a confirmar</div>}{c.status === "pago" && c.pago_em && <div className="hint">em {dataBR(c.pago_em)}{c.banco_id && bancos.find((b) => b.id === c.banco_id) ? ` · ${bancos.find((b) => b.id === c.banco_id).nome}` : ""}</div>}</td>
                    {pode && <td style={{ whiteSpace: "nowrap" }}>
                      {c.conferir && c.status !== "cancelado" && <button type="button" className="btn ghost sm" title="Conferi: a situação está certa" onClick={() => salvar(c.id, { conferir: false })}>✓ Confirmar</button>}
                      {c.status === "aberto" && <button type="button" className="btn sm" onClick={() => setBaixa({ id: c.id, data: hoje, valor: fmtIn(c.valor), banco: bancosAt.length === 1 ? bancosAt[0].id : "" })}>{T.fazer}</button>}
                      {c.status !== "aberto" && <button type="button" className="btn ghost sm" onClick={() => salvar(c.id, { status: "aberto", pago_em: null, valor_pago: null, conferir: false })}>Reabrir</button>}
                      {c.status === "aberto" && <button type="button" className="btn ghost sm" onClick={() => window.confirm("Cancelar esta conta? Ela sai do em aberto e das análises (dá para reabrir).") && salvar(c.id, { status: "cancelado" })}>Cancelar</button>}
                      {ctx.admin && <button type="button" className="btn ghost sm" onClick={() => apagar(c)} title="Apagar de vez">🗑</button>}
                    </td>}
                  </tr>
                  {baixa && baixa.id === c.id && (
                    <tr><td colSpan={cols} style={{ background: "var(--green-soft)" }}>
                      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                        <label className="stack" style={{ gap: 2 }}><span className="hint">{T.em}</span><input className="input mini" type="date" value={baixa.data} onChange={(e) => setBaixa({ ...baixa, data: e.target.value })} /></label>
                        <label className="stack" style={{ gap: 2 }}><span className="hint">Valor (R$)</span><input className="input mini" style={{ width: 110 }} inputMode="decimal" value={baixa.valor} onChange={(e) => setBaixa({ ...baixa, valor: e.target.value })} /></label>
                        <label className="stack" style={{ gap: 2 }}><span className="hint">Banco</span><select className="input mini" value={baixa.banco} onChange={(e) => setBaixa({ ...baixa, banco: e.target.value })}><option value="">— sem banco —</option>{bancosAt.map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}</select></label>
                        <button type="button" className="btn sm" onClick={darBaixa}>Gravar</button>
                        <button type="button" className="btn ghost sm" onClick={() => setBaixa(null)}>Voltar</button>
                        <span className="hint">Valor diferente = juros, multa ou desconto (entra no DRE).</span>
                      </div>
                    </td></tr>
                  )}
                </React.Fragment>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// ➕ Lançar
//   a receber: de orçamento aprovado · à mão (privado ou licitação) · PDF do boleto · Ouro Web (Excel)
//   a pagar:   à mão · PDF do boleto · de pedido de compra aprovado · Ouro Web (Excel)
// ---------------------------------------------------------------------
function Lancar({ ctx, clientes, orcs, semConta, catsL, procs, pcs, pag, rec, depois }) {
  const [tipo, setTipo] = useState("pagar");
  const pcsSemConta = pcs.filter((p) => !pag.some((c) => c.compra_pedido_id === p.id && c.status !== "cancelado"));
  const [modo, setModo] = useState("mao");
  const ouro = conectorTem(ctx.conta, "ouroweb") ? [["ouro", "📊 Ouro Web (Excel)"]] : [];
  const modos = tipo === "receber"
    ? [["orcamento", `🧾 De orçamento aprovado${semConta.length ? ` (${semConta.length})` : ""}`], ["boleto", "📄 PDF do boleto"], ["mao", "✍ Novo lançamento (privado ou licitação)"], ...ouro]
    : [["mao", "✍ Novo lançamento"], ["boleto", "📄 PDF do boleto"], ["pedido", `🛒 De pedido de compra${pcsSemConta.length ? ` (${pcsSemConta.length})` : ""}`], ...ouro];
  const fornecedores = useMemo(() => [...new Set(pag.map((c) => c.fornecedor_nome).concat(pcs.map((p) => p.fornecedor)).filter(Boolean))].sort(), [pag, pcs]);
  return (
    <div className="stack">
      <div className="seg">{[["pagar", "📤 Conta a pagar"], ["receber", "📥 Conta a receber"]].map(([k, t]) => <button key={k} type="button" className={tipo === k ? "on" : ""} onClick={() => { setTipo(k); setModo("mao"); }}>{t}</button>)}</div>
      <div className="seg" role="tablist">{modos.map(([k, t]) => <button key={k} type="button" className={modo === k ? "on" : ""} onClick={() => setModo(k)}>{t}</button>)}</div>
      {tipo === "receber" && modo === "orcamento" && <DeOrcamento ctx={ctx} semConta={semConta} catsL={catsL} depois={depois} />}
      {tipo === "receber" && modo === "mao" && <AMaoReceber ctx={ctx} clientes={clientes} catsL={catsL} procs={procs} depois={depois} />}
      {modo === "boleto" && <DeBoleto ctx={ctx} tipo={tipo} clientes={clientes} fornecedores={fornecedores} orcs={orcs} catsL={catsL} depois={depois} />}
      {tipo === "pagar" && modo === "mao" && <AMaoPagar ctx={ctx} fornecedores={fornecedores} catsL={catsL} depois={depois} />}
      {modo === "ouro" && ouro.length > 0 && <ImportarOuro ctx={ctx} rec={rec} pag={pag} catsL={catsL} catRec={catPorCodigo(catsL, "101")} catCompra={catPorCodigo(catsL, "4628")} depois={depois} />}
      {tipo === "pagar" && modo === "pedido" && <DePedidoCompra ctx={ctx} pcs={pcsSemConta} catsL={catsL} depois={depois} />}
    </div>
  );
}

// Conta sugerida: a do código do plano completo; em outro plano, a primeira ativa daquela linha do DRE
const DRE_DO_CODIGO = { "101": "receita", "4628": "cmv" };
const catPorCodigo = (catsL, cod) => (catsL.find((c) => c.codigo === cod) || catsL.find((c) => c.ativo && c.dre === DRE_DO_CODIGO[cod]) || {}).id || null;

/** Grade de parcelas editável + gravação (usada por "à mão", "de orçamento" e "de pedido de compra") */
function Parcelas({ ctx, tipo = "receber", base, linhas, setLinhas, depois, limpar }) {
  const T = TIPO[tipo];
  const [busy, setBusy] = useState(false);
  const total = linhas.reduce((s, l) => s + (parseNum(l.valor) || 0), 0);
  const gravar = async () => {
    if (!String(base[T.campoNome] || "").trim()) return ctx.notify(`Informe o ${T.pessoa.toLowerCase()}.`);
    if (!base.categoria_id) return ctx.notify("Escolha a conta do plano de contas.");
    const ok = linhas.every((l) => l.vencimento && parseNum(l.valor) > 0);
    if (!linhas.length || !ok) return ctx.notify("Cada parcela precisa de vencimento e valor.");
    setBusy(true);
    const rows = linhas.map((l, i) => ({ ...base, [T.campoNome]: String(base[T.campoNome]).trim(), parcela: i + 1, parcelas: linhas.length, vencimento: l.vencimento, valor: parseNum(l.valor), criado_por: quem(ctx.email) }));
    const { error } = await sb.from(T.tabela).insert(rows);
    setBusy(false);
    if (error) return ctx.notify(errMsg(error));
    ctx.notify(`${rows.length} conta(s) ${tipo === "pagar" ? "a pagar" : "a receber"} lançada(s): ${brl(total)}.`);
    limpar(); await depois();
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <table className="itab" style={{ maxWidth: 520 }}>
        <thead><tr><th>Parcela</th><th>Vencimento</th><th className="n">Valor (R$)</th><th /></tr></thead>
        <tbody>{linhas.map((l, i) => (
          <tr key={i}>
            <td>{i + 1}/{linhas.length}</td>
            <td><input className="input mini" type="date" value={l.vencimento} onChange={(e) => setLinhas(linhas.map((x, k) => (k === i ? { ...x, vencimento: e.target.value } : x)))} /></td>
            <td className="n"><input className="input mini" style={{ width: 110, textAlign: "right" }} inputMode="decimal" value={l.valor} onChange={(e) => setLinhas(linhas.map((x, k) => (k === i ? { ...x, valor: e.target.value } : x)))} /></td>
            <td>{linhas.length > 1 && <button type="button" className="btn ghost sm" onClick={() => setLinhas(linhas.filter((_, k) => k !== i))} aria-label="Tirar parcela">✕</button>}</td>
          </tr>
        ))}</tbody>
      </table>
      <div className="row-inline" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn ghost sm" onClick={() => setLinhas([...linhas, { vencimento: somaDiasISO(linhas.length ? linhas[linhas.length - 1].vencimento : hojeISO(), 30), valor: "" }])}>➕ Parcela</button>
        <span>Total: <b>{brl(total)}</b></span>
        <button type="button" className="btn" disabled={busy} onClick={gravar}>{busy ? <span className="spin" /> : null}Lançar {linhas.length} conta(s)</button>
      </div>
    </div>
  );
}

const dividir = (total, n, primeiro, intervalo) => {
  const t = Number(total) || 0, q = Math.max(1, Number(n) || 1);
  const p = Math.round((t / q) * 100) / 100;
  return Array.from({ length: q }, (_, i) => ({ vencimento: somaDiasISO(primeiro, i * (Number(intervalo) || 30)), valor: fmtIn(i === q - 1 ? Math.round((t - p * (q - 1)) * 100) / 100 : p) }));
};

function SeletorForma({ forma, setForma }) {
  return <label className="stack" style={{ gap: 2 }}><span className="hint">Forma</span><select className="input mini" value={forma} onChange={(e) => setForma(e.target.value)}>{FORMAS.map((f) => <option key={f}>{f}</option>)}</select></label>;
}

function DeOrcamento({ ctx, semConta, catsL, depois }) {
  const [id, setId] = useState("");
  const [forma, setForma] = useState("Boleto");
  const [cat, setCat] = useState(() => catPorCodigo(catsL, "101"));
  const [linhas, setLinhas] = useState([]);
  const o = semConta.find((x) => x.id === id);
  useEffect(() => {
    if (!o) return setLinhas([]);
    const base = o.data_resposta || o.data || hojeISO();
    const p = parcelasDaCondicao(o.condicao, o.total, base);
    setLinhas(p.length ? p.map((x) => ({ vencimento: x.data, valor: fmtIn(x.valor) })) : dividir(o.total, 1, somaDiasISO(base, 30), 30));
  }, [id]);
  if (!semConta.length) return <div className="card empty">Todos os orçamentos aprovados já têm conta a receber. Quando um orçamento for aprovado na aba Orçamentos, ele aparece aqui.</div>;
  return (
    <Quadro titulo="🧾 Lançar a partir de orçamento aprovado">
      <select className="input" value={id} onChange={(e) => setId(e.target.value)} aria-label="Orçamento">
        <option value="">Escolha o orçamento aprovado…</option>
        {semConta.map((x) => <option key={x.id} value={x.id}>{`Nº ${nOrc(x.numero)} · ${x.cliente_nome} · ${brl(x.total)} · ${dataBR(x.data_resposta || x.data)}${x.condicao ? ` · ${x.condicao}` : ""}`}</option>)}
      </select>
      {o && <>
        <p className="hint" style={{ margin: 0 }}>Parcelas sugeridas pela condição “{o.condicao || "—"}”, contando da aprovação. Ajuste se precisar.</p>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}><SeletorForma forma={forma} setForma={setForma} /><CampoCategoria cats={catsL} tipo="receber" value={cat} onChange={setCat} /></div>
        <Parcelas ctx={ctx} linhas={linhas} setLinhas={setLinhas} depois={depois} limpar={() => setId("")}
          base={{ cliente_id: o.cliente_id, cliente_nome: o.cliente_nome, cliente_doc: o.cliente_doc || null, orcamento_id: o.id, descricao: `Orçamento nº ${nOrc(o.numero)}`, forma, origem: "privado", categoria_id: cat, emissao: o.data_resposta || o.data || hojeISO() }} />
      </>}
    </Quadro>
  );
}

function CampoNome({ lista, rotulo, nome, setNome, id }) {
  return (
    <label className="stack" style={{ gap: 2, flex: "1 1 260px" }}><span className="hint">{rotulo}</span>
      <input className="input" list={id} value={nome} onChange={(e) => setNome(e.target.value)} placeholder={rotulo} />
      <datalist id={id}>{lista.map((n) => <option key={n} value={n} />)}</datalist>
    </label>
  );
}

/** Campos comuns de "à mão": valor total, parcelas, 1º vencimento, intervalo, forma */
function useParcelamento() {
  const [total, setTotal] = useState("");
  const [qtd, setQtd] = useState("1");
  const [primeiro, setPrimeiro] = useState(somaDiasISO(hojeISO(), 30));
  const [intervalo, setIntervalo] = useState("30");
  const [forma, setForma] = useState("Boleto");
  const [linhas, setLinhas] = useState([]);
  const campos = (ctx) => (
    <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
      <label className="stack" style={{ gap: 2 }}><span className="hint">Valor total (R$)</span><input className="input mini" style={{ width: 120 }} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} /></label>
      <label className="stack" style={{ gap: 2 }}><span className="hint">Nº de parcelas</span><input className="input mini" style={{ width: 70 }} inputMode="numeric" value={qtd} onChange={(e) => setQtd(e.target.value.replace(/\D/g, ""))} /></label>
      <label className="stack" style={{ gap: 2 }}><span className="hint">1º vencimento</span><input className="input mini" type="date" value={primeiro} onChange={(e) => setPrimeiro(e.target.value)} /></label>
      <label className="stack" style={{ gap: 2 }}><span className="hint">A cada (dias)</span><input className="input mini" style={{ width: 70 }} inputMode="numeric" value={intervalo} onChange={(e) => setIntervalo(e.target.value.replace(/\D/g, ""))} /></label>
      <SeletorForma forma={forma} setForma={setForma} />
      <button type="button" className="btn ghost sm" onClick={() => { const t = parseNum(total); if (!(t > 0)) return ctx.notify("Informe o valor total."); setLinhas(dividir(t, qtd, primeiro, intervalo)); }}>Montar parcelas</button>
    </div>
  );
  const zerar = () => { setTotal(""); setQtd("1"); setLinhas([]); };
  return { forma, linhas, setLinhas, campos, zerar };
}

function AMaoReceber({ ctx, clientes, catsL, procs, depois }) {
  const [origem, setOrigem] = useState("licitacao");
  const [nome, setNome] = useState("");
  const [proc, setProc] = useState("");
  const [qProc, setQProc] = useState("");
  const [nf, setNf] = useState("");
  const [emissao, setEmissao] = useState(hojeISO());
  const [desc, setDesc] = useState("");
  const [cat, setCat] = useState(() => catPorCodigo(catsL, "101"));
  const P = useParcelamento();
  const cli = clientes.find((x) => normal(x.nome) === normal(nome));
  const p = procs.find((x) => x.id === proc);
  const achados = qProc.trim().length >= 2 ? procs.filter((x) => normal(`${x.orgao} ${x.numero}`).includes(normal(qProc))).slice(0, 30) : [];
  return (
    <Quadro titulo="✍ Lançar conta a receber">
      <div className="seg">{[["licitacao", "🏛 Venda em licitação (órgão público)"], ["privado", "🏪 Venda privada"]].map(([k, t]) => <button key={k} type="button" className={origem === k ? "on" : ""} onClick={() => setOrigem(k)}>{t}</button>)}</div>
      {origem === "licitacao" && <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="stack" style={{ gap: 2, flex: "1 1 260px" }}><span className="hint">Processo (busque pelo órgão ou nº)</span>
          {p ? <div className="row-inline" style={{ gap: 6 }}><b>{p.orgao} · {p.numero}</b><button type="button" className="btn ghost sm" onClick={() => setProc("")}>trocar</button></div>
            : <input className="input" value={qProc} onChange={(e) => setQProc(e.target.value)} placeholder="Ex.: Várzea da Palma 039" />}
        </label>
      </div>}
      {origem === "licitacao" && !p && achados.length > 0 && <div className="card" style={{ padding: 6, maxHeight: 200, overflowY: "auto" }}>{achados.map((x) => <div key={x.id}><button type="button" className="btn ghost sm" style={{ textAlign: "left" }} onClick={() => { setProc(x.id); setQProc(""); if (!nome) setNome(x.orgao); }}>{x.orgao} · {x.numero}</button></div>)}</div>}
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <CampoNome lista={clientes.map((c) => c.nome)} rotulo={origem === "licitacao" ? "Órgão / cliente (quem paga)" : "Cliente"} nome={nome} setNome={setNome} id="fin-rec-cli" />
        <label className="stack" style={{ gap: 2 }}><span className="hint">Nº da NF</span><input className="input mini" style={{ width: 110 }} value={nf} onChange={(e) => setNf(e.target.value)} /></label>
        <label className="stack" style={{ gap: 2 }}><span className="hint">Emissão da NF</span><input className="input mini" type="date" value={emissao} onChange={(e) => setEmissao(e.target.value)} /></label>
      </div>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="stack" style={{ gap: 2, flex: "1 1 220px" }}><span className="hint">Descrição</span><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Ex.: empenho 123, ordem de fornecimento 45" /></label>
        <CampoCategoria cats={catsL} tipo="receber" value={cat} onChange={setCat} />
      </div>
      {P.campos(ctx)}
      {P.linhas.length > 0 && <Parcelas ctx={ctx} linhas={P.linhas} setLinhas={P.setLinhas} depois={depois}
        limpar={() => { setNome(""); setProc(""); setNf(""); setDesc(""); P.zerar(); }}
        base={{ cliente_id: cli ? cli.id : null, cliente_nome: nome, cliente_doc: cli ? cli.cnpj_cpf || null : null, descricao: desc.trim() || null, forma: P.forma, origem, processo_id: origem === "licitacao" ? proc || null : null, nota_fiscal: nf.trim() || null, emissao, categoria_id: cat }} />}
    </Quadro>
  );
}

function AMaoPagar({ ctx, fornecedores, catsL, depois }) {
  const [nome, setNome] = useState("");
  const [doc, setDoc] = useState("");
  const [cat, setCat] = useState(null);
  const [desc, setDesc] = useState("");
  const [documento, setDocumento] = useState("");
  const [emissao, setEmissao] = useState(hojeISO());
  const [comp, setComp] = useState("");
  const P = useParcelamento();
  return (
    <Quadro titulo="✍ Lançar conta a pagar">
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <CampoNome lista={fornecedores} rotulo="Fornecedor (a quem pagar)" nome={nome} setNome={setNome} id="fin-pag-forn" />
        <label className="stack" style={{ gap: 2 }}><span className="hint">CNPJ/CPF</span><input className="input mini" style={{ width: 160 }} value={doc} onChange={(e) => setDoc(e.target.value)} /></label>
        <CampoCategoria cats={catsL} tipo="pagar" value={cat} onChange={setCat} />
      </div>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="stack" style={{ gap: 2, flex: "1 1 220px" }}><span className="hint">Descrição</span><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Ex.: conta de energia de novembro" /></label>
        <label className="stack" style={{ gap: 2 }}><span className="hint">Documento / NF</span><input className="input mini" style={{ width: 130 }} value={documento} onChange={(e) => setDocumento(e.target.value)} /></label>
        <label className="stack" style={{ gap: 2 }}><span className="hint">Emissão</span><input className="input mini" type="date" value={emissao} onChange={(e) => setEmissao(e.target.value)} /></label>
        <label className="stack" style={{ gap: 2 }}><span className="hint">Mês de referência (DRE)</span><input className="input mini" type="month" value={comp} onChange={(e) => setComp(e.target.value)} title="Vazio = mês do vencimento" /></label>
      </div>
      {P.campos(ctx)}
      {P.linhas.length > 0 && <Parcelas ctx={ctx} tipo="pagar" linhas={P.linhas} setLinhas={P.setLinhas} depois={depois}
        limpar={() => { setNome(""); setDoc(""); setDesc(""); setDocumento(""); setComp(""); P.zerar(); }}
        base={{ fornecedor_nome: nome, fornecedor_doc: doc.trim() || null, categoria_id: cat, descricao: desc.trim() || null, documento: documento.trim() || null, emissao, competencia: comp ? `${comp}-01` : null, forma: P.forma }} />}
    </Quadro>
  );
}

function DePedidoCompra({ ctx, pcs, catsL, depois }) {
  const [id, setId] = useState("");
  const [cat, setCat] = useState(() => catPorCodigo(catsL, "4628"));
  const [forma, setForma] = useState("Boleto");
  const [linhas, setLinhas] = useState([]);
  const p = pcs.find((x) => x.id === id);
  useEffect(() => {
    if (!p) return setLinhas([]);
    const base = String(p.aprovado_em || hojeISO()).slice(0, 10);
    const ps = parcelasDaCondicao(p.condicao, p.total, base);
    setLinhas(ps.length ? ps.map((x) => ({ vencimento: x.data, valor: fmtIn(x.valor) })) : dividir(p.total, 1, somaDiasISO(base, 30), 30));
  }, [id]);
  if (!pcs.length) return <div className="card empty">Nenhum pedido de compra aprovado sem conta a pagar. Os pedidos aprovados em Compras → 🧾 Pedido de compra aparecem aqui.</div>;
  return (
    <Quadro titulo="🛒 Lançar a partir de pedido de compra aprovado">
      <select className="input" value={id} onChange={(e) => setId(e.target.value)} aria-label="Pedido de compra">
        <option value="">Escolha o pedido…</option>
        {pcs.map((x) => <option key={x.id} value={x.id}>{`${numPC(x)} · ${x.fornecedor} · ${brl(x.total)}${x.condicao ? ` · ${x.condicao}` : ""}`}</option>)}
      </select>
      {p && <>
        <p className="hint" style={{ margin: 0 }}>Parcelas pela condição “{p.condicao || "—"}”, contando da aprovação do pedido. Ajuste pelos boletos que chegarem.</p>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}><SeletorForma forma={forma} setForma={setForma} /><CampoCategoria cats={catsL} tipo="pagar" value={cat} onChange={setCat} /></div>
        <Parcelas ctx={ctx} tipo="pagar" linhas={linhas} setLinhas={setLinhas} depois={depois} limpar={() => setId("")}
          base={{ fornecedor_nome: p.fornecedor, compra_pedido_id: p.id, categoria_id: cat, descricao: `Pedido de compra ${numPC(p)}`, forma, emissao: String(p.aprovado_em || hojeISO()).slice(0, 10) }} />
      </>}
    </Quadro>
  );
}

function DeBoleto({ ctx, tipo, clientes, fornecedores, orcs, catsL, depois }) {
  const T = TIPO[tipo];
  const inp = useRef(null);
  const [lidos, setLidos] = useState([]);
  const [busy, setBusy] = useState("");
  const [cat, setCat] = useState(() => (tipo === "receber" ? catPorCodigo(catsL, "101") : null));
  const aprovados = orcs.filter((o) => o.status === "Aprovado");
  const acharCliente = (b) => {
    const d = soDigitos(b.doc);
    return (d && clientes.find((c) => soDigitos(c.cnpj_cpf) === d)) || clientes.find((c) => b.pagador && normal(c.nome) === normal(b.pagador)) || null;
  };
  const ler = async (files) => {
    if (!files || !files.length) return;
    setBusy("ler");
    const out = [];
    for (const f of files) {
      try {
        const b = lerBoleto(await paginasPdf(await f.arrayBuffer()));
        if (tipo === "receber") { const cli = acharCliente(b); out.push({ arquivo: f.name, ...b, nome: cli ? cli.nome : b.pagador, cli, doc: b.doc, orcamento_id: "", valorTxt: fmtIn(b.valor), venc: b.vencimento || "", desc: "", cat }); }
        else { const forn = fornecedores.find((n) => b.beneficiario && normal(n) === normal(b.beneficiario)); out.push({ arquivo: f.name, ...b, nome: forn || b.beneficiario, doc: b.beneficiario_doc, valorTxt: fmtIn(b.valor), venc: b.vencimento || "", desc: "", cat }); }
      } catch (e) { out.push({ arquivo: f.name, erro: errMsg(e) }); }
    }
    setLidos((x) => [...x, ...out]);
    setBusy("");
    if (inp.current) inp.current.value = "";
  };
  const muda = (i, patch) => setLidos((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const gravar = async () => {
    const ok = lidos.filter((l) => !l.erro);
    for (const l of ok) {
      if (!String(l.nome || "").trim()) return ctx.notify(`${l.arquivo}: informe o ${T.pessoa.toLowerCase()}.`);
      if (!l.venc || !(parseNum(l.valorTxt) > 0)) return ctx.notify(`${l.arquivo}: confira vencimento e valor.`);
      if (!l.cat) return ctx.notify(`${l.arquivo}: escolha a conta do plano.`);
    }
    setBusy("gravar");
    const rows = ok.map((l) => ({
      ...(tipo === "receber"
        ? { cliente_id: l.cli ? l.cli.id : null, cliente_nome: l.nome.trim(), cliente_doc: l.doc || (l.cli && l.cli.cnpj_cpf) || null, orcamento_id: l.orcamento_id || null, origem: "privado" }
        : { fornecedor_nome: l.nome.trim(), fornecedor_doc: l.doc || null }),
      descricao: l.desc.trim() || null, valor: parseNum(l.valorTxt), vencimento: l.venc, forma: "Boleto", categoria_id: l.cat,
      linha_digitavel: l.linha_digitavel, nosso_numero: l.nosso_numero, banco: l.banco, criado_por: quem(ctx.email),
    }));
    const { error } = await sb.from(T.tabela).insert(rows);
    setBusy("");
    if (error) return ctx.notify(/_linha_idx|duplicate/i.test(errMsg(error)) ? "Um desses boletos já está lançado (mesma linha digitável). Nada foi gravado." : errMsg(error));
    ctx.notify(`${rows.length} boleto(s) lançado(s).`);
    setLidos([]); await depois();
  };
  return (
    <Quadro titulo={tipo === "receber" ? "📄 Ler PDF do boleto (emitido para o cliente)" : "📄 Ler PDF do boleto (recebido do fornecedor)"}>
      <p className="hint" style={{ margin: 0 }}>Escolha um ou mais PDFs de boleto. O sistema tira valor e vencimento da linha digitável, o banco, o nosso número e {tipo === "receber" ? "o pagador" : "o beneficiário (fornecedor)"}; confira antes de lançar. O mesmo boleto não entra duas vezes.</p>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <CampoCategoria cats={catsL} tipo={tipo} value={cat} onChange={(v) => { setCat(v); setLidos((ls) => ls.map((l) => ({ ...l, cat: l.cat || v }))); }} rotulo="Conta do plano (padrão dos boletos)" />
        <input ref={inp} type="file" accept=".pdf,application/pdf" multiple style={{ display: "none" }} onChange={(e) => ler([...e.target.files])} />
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => inp.current && inp.current.click()}>{busy === "ler" ? <span className="spin" /> : null}Escolher PDF(s)</button>
        {lidos.length > 0 && <button type="button" className="btn ghost sm" onClick={() => setLidos([])}>Limpar</button>}
      </div>
      {lidos.map((l, i) => (
        <div key={i} className="card stack" style={{ gap: 6, padding: 12 }}>
          <div className="row-inline" style={{ justifyContent: "space-between", gap: 8 }}><b>{l.arquivo}</b><button type="button" className="btn ghost sm" onClick={() => setLidos(lidos.filter((_, k) => k !== i))}>✕</button></div>
          {l.erro ? <div className="alerta-lance ruim">{l.erro}</div> : <>
            {l.avisos.map((a) => <div key={a} className="alerta-lance" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>{a}</div>)}
            <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label className="stack" style={{ gap: 2, flex: "1 1 240px" }}><span className="hint">{tipo === "receber" ? `Cliente (pagador)${l.cli ? " · cadastrado" : ""}` : "Fornecedor (beneficiário)"}</span>
                <input className="input" list={tipo === "receber" ? "fin-clientes-b" : "fin-forn-b"} value={l.nome} onChange={(e) => { const c = tipo === "receber" ? clientes.find((x) => normal(x.nome) === normal(e.target.value)) : null; muda(i, { nome: e.target.value, cli: c || null }); }} />
              </label>
              <label className="stack" style={{ gap: 2 }}><span className="hint">CNPJ/CPF</span><input className="input mini" style={{ width: 160 }} value={l.doc || ""} onChange={(e) => muda(i, { doc: e.target.value })} /></label>
              <label className="stack" style={{ gap: 2 }}><span className="hint">Vencimento</span><input className="input mini" type="date" value={l.venc} onChange={(e) => muda(i, { venc: e.target.value })} /></label>
              <label className="stack" style={{ gap: 2 }}><span className="hint">Valor (R$)</span><input className="input mini" style={{ width: 110 }} inputMode="decimal" value={l.valorTxt} onChange={(e) => muda(i, { valorTxt: e.target.value })} /></label>
            </div>
            <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <CampoCategoria cats={catsL} tipo={tipo} value={l.cat} onChange={(v) => muda(i, { cat: v })} />
              {tipo === "receber" && <label className="stack" style={{ gap: 2, flex: "1 1 240px" }}><span className="hint">Orçamento (opcional)</span>
                <select className="input mini" value={l.orcamento_id} onChange={(e) => muda(i, { orcamento_id: e.target.value })}>
                  <option value="">—</option>
                  {aprovados.map((o) => <option key={o.id} value={o.id}>{`Nº ${nOrc(o.numero)} · ${o.cliente_nome} · ${brl(o.total)}`}</option>)}
                </select>
              </label>}
              <label className="stack" style={{ gap: 2, flex: "1 1 200px" }}><span className="hint">Descrição</span><input className="input mini" value={l.desc} onChange={(e) => muda(i, { desc: e.target.value })} placeholder="Ex.: NF 123" /></label>
            </div>
            <div className="hint">{l.banco || "banco ?"} · nosso nº {l.nosso_numero || "—"} · {l.linha_digitavel || "sem linha digitável"}</div>
          </>}
        </div>
      ))}
      <datalist id="fin-clientes-b">{clientes.map((c) => <option key={c.id} value={c.nome} />)}</datalist>
      <datalist id="fin-forn-b">{fornecedores.map((n) => <option key={n} value={n} />)}</datalist>
      {lidos.some((l) => !l.erro) && <div><button type="button" className="btn" disabled={!!busy} onClick={gravar}>{busy === "gravar" ? <span className="spin" /> : null}Lançar {lidos.filter((l) => !l.erro).length} boleto(s)</button></div>}
    </Quadro>
  );
}
