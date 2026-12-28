// =====================================================================
// LicitaPro · 🌐 Site (07/12/2026, pedido do dono; seção própria no menu desde 07/12, antes sub-aba de Orçamentos)
// Liga os produtos da loja do site (Wix) aos produtos do PDV e publica preço e estoque.
//   📤 Publicar: o que muda no site (preço = custo × markup do site ou preço fixo; estoque pelo saldo do PDV), conferir e publicar.
//   🔗 Ligar produtos: produtos do site sem par, com sugestões pelo nome; ligar, trocar, "não mexer", preço fixo.
//   ⚙ Ajustes: id do site, markup do site, o que fazer sem estoque, mostrar quantidade; chave da API (passo a passo).
// Regras em siteLoja.js; leitura e publicação pela função licita-site (a chave do Wix fica só no cofre).
// =====================================================================
import React, { useState, useEffect, useMemo } from "react";
import { sb, brl, num, errMsg, fmtDH, chamarRobo } from "./util.js";
import { todas } from "./dados.js";
import { SITE_PADRAO, mudancas, precoAlvo, indicePalavras, sugestoes, nomeSemMarca, palavras } from "./siteLoja.js";

const pct = (a, b) => (a > 0 && b != null ? Math.round(((b - a) / a) * 1000) / 10 : null);
const ESTOQUE_TXT = (sp) => (sp.em_estoque == null ? "—" : sp.em_estoque ? (sp.rastreia && sp.quantidade != null ? `tem ${num(sp.quantidade)}` : "disponível") : "esgotado");

const CAMPOS_PROD = "id,codigo,codigo_planilha,nome,unidade,marca,categoria,saldo,saldo_em,custo_atual,custo_em,chaves,origem";

// Seção "Site" do menu: carrega os produtos do PDV e os ajustes (orcamentos_config) e abre a tela do site
export default function SitePagina({ ctx }) {
  const pode = ctx.alt("orcamentos");
  const [prods, setProds] = useState(null);
  const [cfgOrc, setCfgOrc] = useState(null);
  const [erro, setErro] = useState("");
  const lerCfg = () => sb.from("orcamentos_config").select("dados").maybeSingle().then(({ data, error }) => { if (error) throw error; setCfgOrc((data && data.dados) || {}); });
  useEffect(() => {
    Promise.all([todas(() => sb.from("produtos").select(CAMPOS_PROD).in("origem", ["planilha", "pdv"]).order("nome")).then(setProds), lerCfg()])
      .catch((e) => setErro(errMsg(e)));
  }, []);
  return (
    <div className="stack">
      <div className="top"><div><h1>Site</h1><p>Loja da Mednorte no Wix: produtos ligados ao PDV, conferência, preço e estoque</p></div></div>
      {erro && <div className="alerta-lance ruim" role="alert">{erro}</div>}
      {ctx.celular ? <div className="card empty">O site é controlado pelo computador.</div>
        : !prods || !cfgOrc ? (!erro && <div className="card empty">Carregando…</div>)
        : <SiteLoja ctx={ctx} pode={pode} prods={prods} cfgOrc={cfgOrc} onCfg={() => lerCfg().catch((e) => ctx.notify(errMsg(e)))} />}
    </div>
  );
}

function SiteLoja({ ctx, pode, prods, cfgOrc, onCfg }) {
  const bruto = { ...SITE_PADRAO, ...((cfgOrc && cfgOrc.site) || {}) };
  // padrão (decisão do dono, 07/12/2026): o site usa o mesmo cálculo dos orçamentos (custo × markup dos orçamentos)
  const cfg = { ...bruto, markup: bruto.markup_orcamentos !== false ? Number((cfgOrc && cfgOrc.markup) ?? 0.55) : bruto.markup };
  const [aba, setAba] = useState("publicar");
  const [sps, setSps] = useState(null);
  const [pubs, setPubs] = useState([]);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState("");
  const [erro, setErro] = useState("");

  const carregar = async () => {
    try {
      const [a, b] = await Promise.all([
        todas(() => sb.from("site_produtos").select("*").order("nome")),
        sb.from("site_publicacoes").select("*").order("em", { ascending: false }).limit(10),
      ]);
      setSps(a); setPubs(b.data || []); setErro("");
    } catch (e) { setErro(errMsg(e)); }
  };
  useEffect(() => { carregar(); chamarRobo({ acao: "status" }, "licita-site").then(setStatus).catch((e) => setStatus({ erro: e.message })); }, []);

  const porId = useMemo(() => new Map((prods || []).map((p) => [p.id, p])), [prods]);
  const ligados = (sps || []).filter((s) => s.produto_id && porId.has(s.produto_id));
  const semPar = (sps || []).filter((s) => !s.produto_id || !porId.has(s.produto_id));
  const lista = useMemo(() => (cfg.tudo_esgotado ? sps || [] : ligados).map((s) => ({ s, p: porId.get(s.produto_id), m: mudancas(s, porId.get(s.produto_id), cfg) })), [sps, prods, cfgOrc]);
  // só produto conferido publica (pedido do dono, 07/12/2026); o modo "tudo esgotado" vale para todos
  const comMud = lista.filter((x) => Object.keys(x.m).length).map((x) => ({ ...x, falta: !cfg.tudo_esgotado && !x.s.conferido_em }));
  const faltaConferir = ligados.filter((s) => !s.conferido_em && !s.nao_mexer).length;

  const salvarSp = async (id, campos) => {
    const { error } = await sb.from("site_produtos").update(campos).eq("id", id);
    if (error) return ctx.notify(errMsg(error));
    setSps((l) => l.map((x) => (x.id === id ? { ...x, ...campos } : x)));
  };
  const quem = async () => { const { data: u } = await sb.auth.getUser(); return u && u.user ? u.user.email : null; };
  // quem liga à mão já conferiu; desligar apaga a conferência
  const ligar = async (sp, prod, como = "manual") => {
    const eu = await quem(), agora = new Date().toISOString();
    await salvarSp(sp.id, { produto_id: prod ? prod.id : null, ligado_como: prod ? como : null, ligado_por: prod ? eu : null, ligado_em: prod ? agora : null, conferido_por: prod ? eu : null, conferido_em: prod ? agora : null });
  };
  const conferir = async (ids, sim = true) => {
    const eu = await quem(), campos = sim ? { conferido_por: eu, conferido_em: new Date().toISOString() } : { conferido_por: null, conferido_em: null };
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await sb.from("site_produtos").update(campos).in("id", ids.slice(i, i + 100));
      if (error) return ctx.notify(errMsg(error));
    }
    const set = new Set(ids);
    setSps((l) => l.map((x) => (set.has(x.id) ? { ...x, ...campos } : x)));
  };
  const lerSite = async () => {
    setBusy("ler");
    try {
      const r = await chamarRobo({ acao: "ler" }, "licita-site");
      ctx.notify(`Site lido: ${r.lidos} produto(s)${r.novos ? `, ${r.novos} novo(s)` : ""}${r.ligados_pelo_codigo ? `, ${r.ligados_pelo_codigo} ligado(s) pelo código` : ""}${r.sairam ? `, ${r.sairam} saíram do site` : ""}.`);
      await carregar();
    } catch (e) { ctx.notify(e.message); }
    setBusy("");
  };

  if (erro) return <div className="card" style={{ color: "var(--red)" }}>{erro}</div>;
  if (!sps) return <div className="card"><span className="hint">Carregando a loja do site…</span></div>;

  const SUBS = [["publicar", `📤 Publicar${comMud.length ? ` (${comMud.length})` : ""}`], ["ligar", `🔗 Ligar produtos${semPar.length ? ` (${semPar.length})` : ""}`], ["ligados", `✅ Ligados (${ligados.length}${faltaConferir ? ` · ${faltaConferir} a conferir` : ""})`], ["ajustes", "⚙ Ajustes"]];
  return (
    <div className="stack">
      <div className="card stack" style={{ gap: 6 }}>
        <div className="row-inline" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <b style={{ flex: "1 1 auto" }}>🌐 Loja do site</b>
          <span className="hint">{sps.length} produto(s) do site · {ligados.length} ligado(s) ao PDV · {semPar.length} sem par</span>
          {pode && <button className="btn sm" disabled={!!busy || !(status && status.configurado)} onClick={lerSite}>{busy === "ler" ? "Lendo o site…" : "🔄 Ler produtos do site"}</button>}
        </div>
        <StatusChave status={status} cfg={cfg} />
        {(cfg.tudo_esgotado || cfg.precos_pausados) && <span className="hint" style={{ color: "var(--amber)" }}>⏸ {[cfg.tudo_esgotado && "todos os produtos do site ficam ESGOTADOS", cfg.precos_pausados && "preços não são publicados (o calculado fica guardado em ✅ Ligados → Guardado)"].filter(Boolean).join("; ")}. Mude em ⚙ Ajustes.</span>}
      </div>
      <div className="seg cats" role="tablist" style={{ alignSelf: "flex-start" }}>
        {SUBS.filter(([k]) => pode || k !== "ajustes").map(([k, n]) => <button key={k} role="tab" aria-selected={aba === k} className={aba === k ? "on" : ""} onClick={() => setAba(k)}>{n}</button>)}
      </div>
      {aba === "publicar" && <Publicar ctx={ctx} pode={pode} cfg={cfg} comMud={comMud} status={status} pubs={pubs} onFeito={carregar} />}
      {aba === "ligar" && <Ligar pode={pode} semPar={semPar} prods={prods} ligar={ligar} salvarSp={salvarSp} />}
      {aba === "ligados" && <Ligados pode={pode} lista={lista.filter((x) => x.p)} cfg={cfg} ligar={ligar} salvarSp={salvarSp} conferir={conferir} />}
      {aba === "ajustes" && pode && <Ajustes ctx={ctx} cfgOrc={cfgOrc} cfg={bruto} onCfg={onCfg} />}
    </div>
  );
}

function StatusChave({ status, cfg }) {
  if (!status) return <span className="hint">Conferindo a ligação com o Wix…</span>;
  if (status.erro) return <span className="hint" style={{ color: "var(--red)" }}>Ligação com o Wix: {status.erro}</span>;
  if (status.configurado) return <span className="hint" style={{ color: "var(--green)" }}>✓ Ligado ao Wix (catálogo {String(status.catalogo || "").replace("_CATALOG", "")}). Preço do site = custo + {Math.round(cfg.markup * 1000) / 10}%{cfg.markup_orcamentos !== false ? " (mesmo markup dos orçamentos)" : ""}; sem estoque = {cfg.sem_estoque === "esconder" ? "some do site" : "esgotado"}.</span>;
  return (
    <span className="hint" style={{ color: "var(--amber)" }}>
      ⚠ Ainda não dá para ler nem publicar no site: falta {[!status.tem_chave && "a chave da API do Wix no cofre", !status.tem_site && "o id do site (⚙ Ajustes)"].filter(Boolean).join(" e ")}. Os produtos abaixo vieram das páginas públicas do site e já podem ser ligados.
    </span>
  );
}

function Publicar({ ctx, pode, cfg, comMud, status, pubs, onFeito }) {
  const [marc, setMarc] = useState(() => new Set());
  const [filtro, setFiltro] = useState("todos");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  useEffect(() => { setMarc(new Set(comMud.filter((x) => !x.falta).map((x) => x.s.id))); }, [comMud.length]);
  const nFalta = comMud.filter((x) => x.falta).length;
  const tipo = (m) => [m.preco != null && "preco", (m.em_estoque != null || m.quantidade != null || m.visivel != null) && "estoque"].filter(Boolean);
  const vis = comMud.filter((x) => filtro === "todos" || tipo(x.m).includes(filtro));
  const nPreco = comMud.filter((x) => x.m.preco != null).length;
  const nEst = comMud.filter((x) => tipo(x.m).includes("estoque")).length;
  const publicar = async () => {
    const itens = comMud.filter((x) => marc.has(x.s.id) && !x.falta).map((x) => ({ id: x.s.id, ...x.m }));
    if (!itens.length) return;
    if (!confirm(`Publicar ${itens.length} mudança(s) no site agora? Os clientes passam a ver os preços e o estoque novos.`)) return;
    setBusy(true); setRes(null);
    try { const r = await chamarRobo({ acao: "publicar", itens }, "licita-site"); setRes(r); ctx.notify(`${r.ok} produto(s) atualizado(s) no site${r.falhas.length ? `; ${r.falhas.length} com erro` : ""}.`); await onFeito(); }
    catch (e) { ctx.notify(e.message); }
    setBusy(false);
  };
  return (
    <div className="stack">
      <div className="card stack" style={{ gap: 8 }}>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <b style={{ flex: "1 1 auto" }}>{comMud.length ? `${comMud.length} produto(s) com mudança para o site` : "Nada para mudar no site"}</b>
          <select className="input" style={{ width: "auto" }} value={filtro} onChange={(e) => setFiltro(e.target.value)}>
            <option value="todos">Tudo</option><option value="preco">Só preço ({nPreco})</option><option value="estoque">Só estoque ({nEst})</option>
          </select>
          {pode && <button className="btn" disabled={busy || !marc.size || !(status && status.configurado)} onClick={publicar}>{busy ? "Publicando…" : `🌐 Publicar ${marc.size} no site`}</button>}
        </div>
        <span className="hint">Compara o site com o PDV (custo e saldo do último relatório enviado em Estoque). Desmarque o que não quiser mudar agora.</span>
        {nFalta > 0 && <span className="hint" style={{ color: "var(--amber)" }}>🔒 {nFalta} produto(s) ainda não foram conferidos e não vão para o site. Confira em ✅ Ligados.</span>}
        {res && res.falhas.length > 0 && (
          <div className="stack" style={{ gap: 4, color: "var(--red)" }}>
            <b>Não deu certo em {res.falhas.length}:</b>
            {res.falhas.slice(0, 20).map((f, i) => <span key={i} className="hint" style={{ color: "var(--red)" }}>{f.nome || f.id}: {f.erro}</span>)}
          </div>
        )}
      </div>
      {vis.length > 0 && (
        <div className="card" style={{ overflowX: "auto" }}>
          <table className="itab compacta">
            <thead><tr>
              <th><input type="checkbox" checked={vis.filter((x) => !x.falta).every((x) => marc.has(x.s.id))} onChange={(e) => setMarc((m) => { const n = new Set(m); vis.filter((x) => !x.falta).forEach((x) => (e.target.checked ? n.add(x.s.id) : n.delete(x.s.id))); return n; })} aria-label="Marcar todos" /></th>
              <th>Produto no site</th><th>PDV</th><th>Preço no site</th><th>Novo preço</th><th>Estoque no site</th><th>Novo estoque</th>
            </tr></thead>
            <tbody>
              {vis.map(({ s, p, m, falta }) => {
                const d = m.preco != null ? pct(Number(s.preco), m.preco) : null;
                return (
                  <tr key={s.id}>
                    <td><input type="checkbox" disabled={falta} checked={!falta && marc.has(s.id)} onChange={(e) => setMarc((x) => { const n = new Set(x); e.target.checked ? n.add(s.id) : n.delete(s.id); return n; })} aria-label="Publicar este" /></td>
                    <td>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.nome}</a> : s.nome}{falta && <span className="tag" style={{ marginLeft: 4 }}>🔒 falta conferir</span>}</td>
                    <td><span className="hint">{p ? `${p.codigo} · custo ${p.custo_atual != null ? brl(p.custo_atual) : "—"} · saldo ${p.saldo != null ? num(p.saldo) : "—"}` : "sem par no PDV"}</span></td>
                    <td>{s.preco != null ? brl(s.preco) : "—"}</td>
                    <td>{m.preco != null ? <b style={{ color: d > 0 ? "var(--amber)" : "var(--green)" }}>{brl(m.preco)} {d != null && <span className="hint">({d > 0 ? "+" : ""}{String(d).replace(".", ",")}%)</span>}</b> : <span className="hint">igual</span>}{s.preco_manual != null && <span className="tag" style={{ marginLeft: 4 }}>fixo</span>}</td>
                    <td>{ESTOQUE_TXT(s)}{s.visivel === false && <span className="tag" style={{ marginLeft: 4 }}>escondido</span>}</td>
                    <td>{m.quantidade != null ? (m.quantidade > 0 ? `tem ${num(m.quantidade)}` : <b style={{ color: "var(--red)" }}>esgotado</b>) : m.em_estoque != null ? (m.em_estoque ? <b style={{ color: "var(--green)" }}>disponível</b> : <b style={{ color: "var(--red)" }}>esgotado</b>) : <span className="hint">igual</span>}
                      {m.visivel != null && <span className="tag" style={{ marginLeft: 4 }}>{m.visivel ? "volta ao site" : "sai do site"}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {pubs.length > 0 && (
        <div className="card stack" style={{ gap: 6 }}>
          <b>Últimas publicações</b>
          {pubs.map((p) => (
            <details key={p.id}>
              <summary className="hint">{fmtDH(p.em)} · {String(p.por || "").split("@")[0].split(".")[0]} · {p.ok} atualizado(s){(p.falhas || []).length ? ` · ${(p.falhas || []).length} com erro` : ""}</summary>
              <div className="stack" style={{ gap: 2, paddingLeft: 12 }}>
                {(p.mudancas || []).slice(0, 200).map((m, i) => (
                  <span key={i} className="hint">{m.nome}: {m.para.preco != null && `preço ${m.de.preco != null ? brl(m.de.preco) : "—"} → ${brl(m.para.preco)} `}{m.para.em_estoque != null && (m.para.em_estoque ? "disponível " : "esgotado ")}{m.para.quantidade != null && `qtd ${m.para.quantidade} `}{m.para.visivel != null && (m.para.visivel ? "voltou ao site" : "saiu do site")}</span>
                ))}
              </div>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

function BuscaProduto({ prods, onEscolher }) {
  const [q, setQ] = useState("");
  const achados = useMemo(() => {
    const t = q.trim();
    if (t.length < 2) return [];
    if (/^\d+$/.test(t)) return prods.filter((p) => String(p.codigo || "") === t || String(p.codigo || "").startsWith(t)).slice(0, 8);
    const ps = palavras(t);
    return prods.filter((p) => { const n = palavras(p.nome).join(" "); return ps.every((w) => n.includes(w)); }).slice(0, 8);
  }, [q, prods]);
  return (
    <div className="stack" style={{ gap: 4 }}>
      <input className="input" placeholder="Procurar no PDV por nome ou código" value={q} onChange={(e) => setQ(e.target.value)} />
      {achados.map((p) => (
        <button key={p.id} className="btn ghost sm" style={{ justifyContent: "flex-start", textAlign: "left" }} onClick={() => { onEscolher(p); setQ(""); }}>
          {p.codigo} · {p.nome}{p.marca ? ` · ${p.marca}` : ""} · {p.custo_atual != null ? brl(p.custo_atual) : "sem custo"} · saldo {p.saldo != null ? num(p.saldo) : "—"}
        </button>
      ))}
    </div>
  );
}

function Ligar({ pode, semPar, prods, ligar, salvarSp }) {
  const ind = useMemo(() => indicePalavras(prods || []), [prods]);
  const [mostrar, setMostrar] = useState(30);
  const [abrir, setAbrir] = useState(null);
  const vis = semPar.filter((s) => !s.nao_mexer);
  const ignorados = semPar.filter((s) => s.nao_mexer);
  const comSug = useMemo(() => vis.slice(0, mostrar).map((s) => ({ s, sug: sugestoes(s, ind, 3) })), [semPar, ind, mostrar]);
  if (!semPar.length) return <div className="card"><span className="hint">✓ Todos os produtos do site estão ligados a um produto do PDV.</span></div>;
  return (
    <div className="stack">
      <div className="card"><span className="hint">Produtos do site sem código do PDV (SKU). Confira a sugestão e clique em <b>Ligar</b>, ou procure o produto certo. Quando o site tiver o código do PDV no SKU, ele liga sozinho na próxima leitura. "Não mexer" deixa o produto do site como está.</span></div>
      {comSug.map(({ s, sug }) => (
        <div key={s.id} className="card stack" style={{ gap: 6 }}>
          <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <b style={{ flex: "1 1 260px" }}>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.nome}</a> : s.nome}</b>
            <span className="hint">{s.preco != null ? brl(s.preco) : ""}{s.sku ? ` · SKU ${s.sku} (não existe no PDV)` : ""}{s.tem_opcoes ? " · tem opções (tamanho/cor)" : ""}</span>
            {pode && <button className="btn ghost sm" onClick={() => salvarSp(s.id, { nao_mexer: true })}>Não mexer</button>}
          </div>
          {sug.length ? sug.map(({ p, nota }) => (
            <div key={p.id} className="row-inline" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className="tag" style={{ background: nota >= 0.7 ? "var(--green-soft)" : "var(--amber-soft, #fff4e0)", color: nota >= 0.7 ? "var(--green)" : "var(--amber)" }}>{Math.round(nota * 100)}%</span>
              <span style={{ flex: "1 1 240px" }}>{p.codigo} · {p.nome}{p.marca ? ` · ${p.marca}` : ""}</span>
              <span className="hint">custo {p.custo_atual != null ? brl(p.custo_atual) : "—"} · saldo {p.saldo != null ? num(p.saldo) : "—"}</span>
              {pode && <button className="btn sm" onClick={() => ligar(s, p, "nome")}>Ligar</button>}
            </div>
          )) : <span className="hint">Sem sugestão pelo nome.</span>}
          {pode && (abrir === s.id ? <BuscaProduto prods={prods} onEscolher={(p) => { ligar(s, p, "manual"); setAbrir(null); }} />
            : <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => setAbrir(s.id)}>🔎 Procurar outro produto</button>)}
        </div>
      ))}
      {vis.length > mostrar && <button className="btn ghost" onClick={() => setMostrar((n) => n + 30)}>Mostrar mais ({vis.length - mostrar})</button>}
      {ignorados.length > 0 && (
        <details className="card">
          <summary className="hint">{ignorados.length} produto(s) marcados "não mexer"</summary>
          {ignorados.map((s) => (
            <div key={s.id} className="row-inline" style={{ gap: 8, alignItems: "center" }}>
              <span style={{ flex: 1 }}>{s.nome}</span>
              {pode && <button className="btn ghost sm" onClick={() => salvarSp(s.id, { nao_mexer: false })}>Voltar a ligar</button>}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

function Ligados({ pode, lista, cfg, ligar, salvarSp, conferir }) {
  const [q, setQ] = useState("");
  const [ver, setVer] = useState("falta");
  const [edit, setEdit] = useState({});
  const nFalta = lista.filter(({ s }) => !s.conferido_em).length;
  const vis = lista.filter(({ s, p }) => (ver === "todos" || (ver === "falta" ? !s.conferido_em : !!s.conferido_em)) && (!q.trim() || palavras(`${s.nome} ${p.nome} ${p.codigo} ${p.marca || ""}`).join(" ").includes(palavras(q).join(" "))));
  const conferirVisiveis = () => {
    const ids = vis.filter(({ s }) => !s.conferido_em).map(({ s }) => s.id);
    if (ids.length && confirm(`Marcar ${ids.length} produto(s) da lista como conferidos? Confira antes se o produto do PDV de cada linha é o mesmo do site.`)) conferir(ids);
  };
  const COMO = { codigo: "pelo código", nome: "pelo nome", manual: "manual" };
  const salvarFixo = (s) => {
    const t = String(edit[s.id] ?? "").trim();
    const v = t === "" ? null : Number(t.replace(/\./g, "").replace(",", "."));
    if (v != null && !(v > 0)) return;
    salvarSp(s.id, { preco_manual: v });
    setEdit((e) => { const n = { ...e }; delete n[s.id]; return n; });
  };
  return (
    <div className="stack">
      <div className="card stack" style={{ gap: 6 }}>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input className="input" style={{ flex: "1 1 240px" }} placeholder="Procurar por nome, código ou marca" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input" style={{ width: "auto" }} value={ver} onChange={(e) => setVer(e.target.value)}>
            <option value="falta">Falta conferir ({nFalta})</option><option value="ok">Conferidos ({lista.length - nFalta})</option><option value="todos">Todos ({lista.length})</option>
          </select>
          {pode && ver !== "ok" && vis.some(({ s }) => !s.conferido_em) && <button className="btn ghost sm" onClick={conferirVisiveis}>✓ Conferir os {vis.filter(({ s }) => !s.conferido_em).length} da lista</button>}
        </div>
        <span className="hint">Confira se o produto do PDV é o mesmo do site (nome, tamanho/numeração, marca e embalagem). Só produto conferido vai para o site. Se estiver errado, clique em Desligar e ligue o certo em 🔗 Ligar produtos.</span>
      </div>
      <div className="card" style={{ overflowX: "auto" }}>
        <table className="itab compacta">
          <thead><tr><th>Conferido</th><th>Produto no site</th><th>Produto do PDV</th><th>Ligado</th><th>Preço site</th><th>Preço calculado</th><th>Guardado (estudo)</th><th>Preço fixo</th><th></th></tr></thead>
          <tbody>
            {vis.map(({ s, p }) => (
              <tr key={s.id} style={s.nao_mexer ? { opacity: 0.5 } : null}>
                <td style={{ whiteSpace: "nowrap" }}>{s.conferido_em
                  ? <span title={`${s.conferido_por || ""} · ${fmtDH(s.conferido_em)}`} style={{ color: "var(--green)" }}>✓ {String(s.conferido_por || "").split("@")[0].split(".")[0]}{pode && <button className="btn ghost sm" onClick={() => conferir([s.id], false)} title="Desfazer a conferência">↺</button>}</span>
                  : pode ? <button className="btn sm" onClick={() => conferir([s.id])}>✓ Conferir</button> : <span className="hint">falta</span>}</td>
                <td>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.nome}</a> : s.nome}{s.sku ? <span className="hint"> · SKU {s.sku}</span> : null}</td>
                <td>{p.codigo} · {p.nome}{p.marca ? <span className="hint"> · {p.marca}</span> : null}{p.unidade ? <span className="hint"> · {p.unidade}</span> : null}<br /><span className="hint">custo {p.custo_atual != null ? brl(p.custo_atual) : "—"} · saldo {p.saldo != null ? num(p.saldo) : "—"}</span></td>
                <td><span className="hint" title={s.ligado_por || ""}>{COMO[s.ligado_como] || ""}{String(s.ligado_por || "").startsWith("Claude") ? " (sugestão)" : ""}</span></td>
                <td>{s.preco != null ? brl(s.preco) : "—"}</td>
                <td>{(() => { const v = precoAlvo({ ...s, preco_manual: null }, p, cfg); return v != null ? brl(v) : <span className="hint">sem custo</span>; })()}</td>
                <td>{s.preco_calculado != null ? <span title={`Custo ${brl(s.custo_calculo)} × ${Math.round(Number(s.markup_calculo) * 100) + 100}% · site tinha ${s.preco_site_calculo != null ? brl(s.preco_site_calculo) : "—"} · ${fmtDH(s.calculado_em)}`}>{brl(s.preco_calculado)}</span> : <span className="hint">—</span>}</td>
                <td>{pode ? (
                  <input className="input" style={{ width: 90 }} inputMode="decimal" placeholder="—" value={edit[s.id] ?? (s.preco_manual != null ? String(s.preco_manual).replace(".", ",") : "")}
                    onChange={(e) => setEdit((x) => ({ ...x, [s.id]: e.target.value }))} onBlur={() => edit[s.id] !== undefined && salvarFixo(s)} />
                ) : (s.preco_manual != null ? brl(s.preco_manual) : "—")}</td>
                <td style={{ whiteSpace: "nowrap" }}>{pode && <>
                  <button className="btn ghost sm" onClick={() => salvarSp(s.id, { nao_mexer: !s.nao_mexer })}>{s.nao_mexer ? "Voltar a mexer" : "Não mexer"}</button>
                  <button className="btn ghost sm" onClick={() => ligar(s, null)}>Desligar</button>
                </>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <span className="hint">Preço fixo: o site fica sempre com esse valor, sem olhar o custo. Deixe vazio para usar o cálculo do LicitaPro (custo × markup).</span>
    </div>
  );
}

function Ajustes({ ctx, cfgOrc, cfg, onCfg }) {
  const [f, setF] = useState(() => ({ wix_site_id: cfg.wix_site_id || "", markup: String(Math.round(cfg.markup * 10000) / 100).replace(".", ","), sem_estoque: cfg.sem_estoque, quantidade: !!cfg.quantidade, orc: cfg.markup_orcamentos !== false, tudo: !!cfg.tudo_esgotado, pausa: !!cfg.precos_pausados }));
  const [busy, setBusy] = useState(false);
  const salvar = async () => {
    const mk = Number(String(f.markup).replace(/\./g, "").replace(",", "."));
    if (!(mk >= 0 && mk < 1000)) return ctx.notify("Markup inválido.");
    const id = f.wix_site_id.trim();
    if (id && !/^[0-9a-f-]{36}$/i.test(id)) return ctx.notify("O id do site do Wix tem 36 caracteres (ex.: ee1542b8-bce4-…).");
    setBusy(true);
    const { data: u } = await sb.auth.getUser();
    const dados = { ...(cfgOrc || {}), site: { ...cfg, wix_site_id: id, markup: Math.round(mk * 100) / 10000, sem_estoque: f.sem_estoque, quantidade: f.quantidade, markup_orcamentos: f.orc, tudo_esgotado: f.tudo, precos_pausados: f.pausa } };
    const { error } = await sb.from("orcamentos_config").upsert({ dados, alterado_em: new Date().toISOString(), alterado_por: u && u.user ? u.user.email : null });
    setBusy(false);
    if (error) return ctx.notify(errMsg(error));
    ctx.notify("Ajustes do site salvos"); onCfg();
  };
  return (
    <div className="stack">
      <div className="card stack" style={{ gap: 10 }}>
        <b>Preço e estoque no site</b>
        <div className="row-inline" style={{ gap: 10, flexWrap: "wrap" }}>
          <label className="stack" style={{ gap: 4, flex: "1 1 200px" }}><span className="hint">Markup do site (%) · preço = custo × (1 + markup)</span>
            <input className="input" inputMode="decimal" disabled={f.orc} value={f.orc ? String(Math.round(Number((cfgOrc && cfgOrc.markup) ?? 0.55) * 10000) / 100).replace(".", ",") : f.markup} onChange={(e) => setF({ ...f, markup: e.target.value })} />
            <label className="row-inline" style={{ gap: 6 }}><input type="checkbox" checked={f.orc} onChange={(e) => setF({ ...f, orc: e.target.checked })} /><span className="hint">Usar o mesmo markup dos orçamentos (muda junto em Orçamentos → Ajustes)</span></label></label>
          <label className="stack" style={{ gap: 4, flex: "1 1 220px" }}><span className="hint">Produto sem estoque no PDV</span>
            <select className="input" value={f.sem_estoque} onChange={(e) => setF({ ...f, sem_estoque: e.target.value })}>
              <option value="esgotado">Aparece como esgotado</option><option value="esconder">Some do site (volta quando tiver)</option>
            </select></label>
        </div>
        <label className="row-inline" style={{ gap: 8 }}><input type="checkbox" checked={f.quantidade} onChange={(e) => setF({ ...f, quantidade: e.target.checked })} />
          <span>Mandar a quantidade do PDV para o site (o Wix não deixa comprar mais do que tem). Desmarcado: só "disponível" ou "esgotado".</span></label>
        <label className="row-inline" style={{ gap: 8 }}><input type="checkbox" checked={f.tudo} onChange={(e) => setF({ ...f, tudo: e.target.checked })} />
          <span><b>Deixar todos os produtos do site esgotados</b> (ligados ou não, com ou sem saldo). Desmarque quando quiser voltar a seguir o estoque do PDV.</span></label>
        <label className="row-inline" style={{ gap: 8 }}><input type="checkbox" checked={f.pausa} onChange={(e) => setF({ ...f, pausa: e.target.checked })} />
          <span><b>Não publicar preços por enquanto</b> (o preço calculado fica guardado para o estudo; o site mantém o preço atual).</span></label>
      </div>
      <div className="card stack" style={{ gap: 8 }}>
        <b>Ligação com o Wix</b>
        <label className="stack" style={{ gap: 4 }}><span className="hint">Id do site no Wix (aparece no endereço do painel: manage.wix.com/dashboard/<b>este-número</b>/…)</span>
          <input className="input" value={f.wix_site_id} onChange={(e) => setF({ ...f, wix_site_id: e.target.value })} placeholder="ee1542b8-bce4-4055-8822-46171ab506d5" /></label>
        <details>
          <summary><b>Como criar a chave da API do Wix</b> (feito uma vez, pelo dono do site)</summary>
          <ol className="hint" style={{ lineHeight: 1.6 }}>
            <li>Entre no Wix com a conta dona do site e abra <b>manage.wix.com/account/api-keys</b> (Configurações da conta → Chaves de API).</li>
            <li>Clique em <b>Gerar chave de API</b>, dê o nome "LicitaPro".</li>
            <li>Em permissões, marque <b>Wix Stores</b> (produtos, estoque e catálogo: ler e gerenciar) e escolha só o site da Mednorte.</li>
            <li>Copie a chave (ela aparece uma vez só).</li>
            <li>No Supabase, projeto "licitacoes" → Edge Functions → <b>Secrets</b> → Add secret: nome <code>WIX_API_KEY_{String(ctx.conta && ctx.conta.codigo || "MIRAFARMA").toUpperCase()}</code>, valor = a chave. Não mande a chave por mensagem.</li>
          </ol>
        </details>
      </div>
      <button className="btn" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={salvar}>{busy ? "Salvando…" : "Salvar ajustes do site"}</button>
    </div>
  );
}
