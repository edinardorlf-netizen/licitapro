// =====================================================================
// LicitaPro · Orçamentos → 🎯 Prospecção de clientes do setor privado (05/12/2026, pedido do dono)
// 🔎 Buscar (Receita via minhareceita.org + CNES, por cidade × segmento, função licita-prospeccao)
// 📋 Lista (filtros, Excel, roteiro de visita) · Ficha (contatos, status, histórico, Criar orçamento)
// ⚙ Segmentos e cidades (CNAEs e municípios editáveis; código IBGE vem do IBGE).
// Tabelas prospects, prospeccao_segmentos, prospeccao_cidades; regras em prospeccao.js.
// =====================================================================
import React, { useState, useEffect, useMemo, useRef } from "react";
import { sb, errMsg, fmtData, chamarRobo } from "./util.js";
import { todas } from "./dados.js";
import { carregarExcel, baixar } from "./cotacao.js";

const UFS = "AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO".split(" ");
const titulo = (s) => { const t = String(s || "").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
import { STATUS_P, statusP, soDig, normal, fmtCnpj, fmtCnae, normalizarTelefone, telefonesDe, emailDe, zapDe, nomeDe, enderecoDe, indexarCnes, montarLinhas, marcas, roteiro } from "./prospeccao.js";

const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const FUNCAO = "licita-prospeccao";
const ativa = (p) => normal(p.situacao) === "ATIVA" || p.situacao === "CNES";
const TIPOS_CONTATO = ["📞 Ligação", "💬 WhatsApp", "✉ E-mail", "🚗 Visita", "📝 Anotação"];

export default function Prospeccao({ ctx, pode, clientes, onClientes, onOrcamento, onCadastrar }) {
  const [sub, setSub] = useState("lista");
  const [lista, setLista] = useState(null);
  const [segs, setSegs] = useState([]);
  const [cids, setCids] = useState([]);
  const [erro, setErro] = useState("");
  const [aberto, setAberto] = useState(null);

  const carregar = async () => {
    try {
      const [p, s, c] = await Promise.all([
        todas(() => sb.from("prospects").select("*").order("razao_social")),
        todas(() => sb.from("prospeccao_segmentos").select("*").order("ordem")),
        todas(() => sb.from("prospeccao_cidades").select("*").order("nome")),
      ]);
      setLista(p); setSegs(s); setCids(c); setErro("");
    } catch (e) { setErro(errMsg(e)); setLista((x) => x || []); }
  };
  useEffect(() => { carregar(); }, []);
  const salvar = async (patch, id) => {
    const { data, error } = await sb.from("prospects").update({ ...patch, alterado_em: new Date().toISOString(), alterado_por: quem(ctx.email) }).eq("id", id).select().single();
    if (error) { ctx.notify(errMsg(error)); return null; }
    setLista((l) => l.map((x) => (x.id === id ? data : x)));
    return data;
  };
  if (!lista) return <div className="card empty">Carregando…</div>;
  const p = aberto && lista.find((x) => x.id === aberto);

  return (
    <div className="stack" style={{ gap: 12 }}>
      {erro && <div className="alerta-lance ruim">{erro}</div>}
      <div className="seg">
        {[["lista", `📋 Prospects (${lista.length})`], ...(pode ? [["buscar", "🔎 Buscar empresas"]] : []), ["ajustes", "⚙ Segmentos e cidades"]].map(([k, t]) =>
          <button key={k} type="button" className={sub === k ? "on" : ""} onClick={() => { setSub(k); setAberto(null); }}>{t}</button>)}
      </div>
      {p ? <Ficha key={p.id} ctx={ctx} pode={pode} p={p} lista={lista} clientes={clientes} salvar={salvar} onFechar={() => setAberto(null)}
          onClientes={onClientes} onOrcamento={onOrcamento} onCadastrar={onCadastrar} />
        : sub === "lista" ? <Lista lista={lista} segs={segs} onAbrir={setAberto} irBuscar={pode ? () => setSub("buscar") : null} />
        : sub === "buscar" ? <Buscar ctx={ctx} segs={segs} cids={cids} onFim={carregar} irLista={() => setSub("lista")} />
        : <Ajustes ctx={ctx} pode={pode} segs={segs} cids={cids} recarregar={carregar} />}
    </div>
  );
}

/* ---------------- 🔎 Buscar ---------------- */
function Buscar({ ctx, segs, cids, onFim, irLista }) {
  const ativasC = cids.filter((c) => c.ativo), ativosS = segs.filter((s) => s.ativo);
  const [selC, setSelC] = useState(() => new Set());
  const [selS, setSelS] = useState(() => new Set());
  const [secundarios, setSecundarios] = useState(true);
  const [usarCnes, setUsarCnes] = useState(() => segs.some((s) => (s.cnaes || []).some((c) => /^(86|87)/.test(String(c))))); // CNES só interessa a quem vende para a saúde
  const [prog, setProg] = useState(null); // { feito, total, etapa }
  const [res, setRes] = useState(null);
  const parar = useRef(false);
  const alterna = (set, setF, id) => { const n = new Set(set); n.has(id) ? n.delete(id) : n.add(id); setF(n); };

  const buscar = async () => {
    const cidades = ativasC.filter((c) => selC.has(c.id)), segmentos = ativosS.filter((s) => selS.has(s.id));
    if (!cidades.length || !segmentos.length) return ctx.notify("Escolha pelo menos uma cidade e um segmento.");
    parar.current = false; setRes(null);
    const total = cidades.length * ((usarCnes ? 1 : 0) + segmentos.reduce((a, s) => a + s.cnaes.length, 0));
    let feito = 0;
    const linhasRes = [], erros = [];
    for (const c of cidades) {
      let cnesIdx = null;
      if (usarCnes) {
        setProg({ feito, total, etapa: `${c.nome}: CNES (Ministério da Saúde)` });
        try { const r = await chamarRobo({ acao: "cnes", ibge: c.ibge }, FUNCAO); cnesIdx = indexarCnes(r.estabelecimentos); }
        catch (e) { erros.push(`${c.nome} · CNES: ${errMsg(e)} (seguiu só com a Receita)`); }
        feito++;
      }
      for (const s of segmentos) {
        const empresas = [];
        let falhou = false;
        for (const cnae of s.cnaes) {
          if (parar.current) break;
          setProg({ feito, total, etapa: `${c.nome}: ${s.nome} (CNAE ${fmtCnae(cnae)})` });
          try { const r = await chamarRobo({ acao: "receita", ibge: c.ibge, cnae, secundarios }, FUNCAO); empresas.push(...(r.empresas || [])); }
          catch (e) { falhou = true; erros.push(`${c.nome} · ${s.nome} · CNAE ${fmtCnae(cnae)}: ${errMsg(e)}`); }
          feito++;
        }
        if (parar.current) break;
        const { linhas, resumo } = montarLinhas({ empresas, cnesIdx, seg: s, segmentos: ativosS, cidade: c.nome, uf: c.uf, ibge: c.ibge, incluirCnes: usarCnes });
        let novos = 0, atualizados = 0;
        try {
          for (let i = 0; i < linhas.length; i += 150) {
            const { data, error } = await sb.rpc("prospeccao_gravar", { p: linhas.slice(i, i + 150) });
            if (error) throw error;
            novos += data.novos; atualizados += data.atualizados;
          }
        } catch (e) { erros.push(`${c.nome} · ${s.nome}: não gravou (${errMsg(e)})`); }
        linhasRes.push({ cidade: c.nome, segmento: s.nome, ...resumo, novos, atualizados, falhou });
      }
      if (parar.current) break;
    }
    setProg(null);
    const tot = linhasRes.reduce((a, r) => { for (const k of ["encontradas", "ativas", "comTelefone", "soCnes", "cruzadasCnes", "novos", "atualizados"]) a[k] = (a[k] || 0) + r[k]; return a; }, {});
    setRes({ linhas: linhasRes, tot, erros, parou: parar.current });
    await onFim();
  };

  const chip = (on) => ({ cursor: "pointer", fontSize: 13, padding: "4px 10px", background: on ? "var(--accent-soft)" : undefined });
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="card stack" style={{ gap: 10 }}>
        <b>Cidades</b>
        <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
          {ativasC.map((c) => <label key={c.id} className="tag" style={chip(selC.has(c.id))}><input type="checkbox" checked={selC.has(c.id)} onChange={() => alterna(selC, setSelC, c.id)} /> {c.nome}</label>)}
          <button type="button" className="btn ghost sm" onClick={() => setSelC(new Set(selC.size === ativasC.length ? [] : ativasC.map((c) => c.id)))}>{selC.size === ativasC.length ? "Nenhuma" : "Todas"}</button>
        </div>
        <b>Segmentos</b>
        <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
          {ativosS.map((s) => <label key={s.id} className="tag" style={chip(selS.has(s.id))} title={s.cnaes.map(fmtCnae).join(", ")}><input type="checkbox" checked={selS.has(s.id)} onChange={() => alterna(selS, setSelS, s.id)} /> {s.nome}</label>)}
          <button type="button" className="btn ghost sm" onClick={() => setSelS(new Set(selS.size === ativosS.length ? [] : ativosS.map((s) => s.id)))}>{selS.size === ativosS.length ? "Nenhum" : "Todos"}</button>
        </div>
        <label className="row-inline" style={{ gap: 6 }}><input type="checkbox" checked={secundarios} onChange={(e) => setSecundarios(e.target.checked)} /> Incluir empresas que têm o CNAE como atividade secundária</label>
        <label className="row-inline" style={{ gap: 6 }}><input type="checkbox" checked={usarCnes} onChange={(e) => setUsarCnes(e.target.checked)} /> Cruzar com o CNES (telefone e e-mail do Ministério da Saúde; inclui profissionais só com CPF)</label>
        <div className="row-inline" style={{ gap: 8 }}>
          <button className="btn" onClick={buscar} disabled={!!prog}>🔎 Buscar</button>
          {prog && <button className="btn ghost sm" onClick={() => { parar.current = true; }}>Parar</button>}
        </div>
        {prog && <div className="stack" style={{ gap: 4 }}>
          <div style={{ height: 10, background: "var(--line)", borderRadius: 99, overflow: "hidden" }}><div style={{ width: `${Math.round((prog.feito / Math.max(prog.total, 1)) * 100)}%`, height: "100%", background: "var(--accent)", transition: "width .3s" }} /></div>
          <span className="hint">{prog.feito} de {prog.total} consultas · {prog.etapa}… (a 1ª busca de cada cidade/CNAE demora; depois fica guardada por 30 dias)</span>
        </div>}
        <p className="hint">Fontes públicas: Receita Federal (minhareceita.org, atualizada todo mês) e CNES (Ministério da Saúde). Buscar de novo só atualiza os dados e acrescenta empresas novas: status, contatos digitados e anotações ficam.</p>
      </div>
      {res && <div className="card stack" style={{ gap: 8 }}>
        <b>Resumo da busca{res.parou ? " (parada antes do fim)" : ""}</b>
        <div style={{ overflowX: "auto" }}><table className="itab">
          <thead><tr><th>Cidade</th><th>Segmento</th><th className="n">Encontradas</th><th className="n">Ativas</th><th className="n">Ativas c/ telefone</th><th className="n">Achadas no CNES</th><th className="n">Só no CNES (CPF)</th><th className="n">Novas</th></tr></thead>
          <tbody>
            {res.linhas.map((r, i) => <tr key={i}><td>{r.cidade}</td><td>{r.segmento}{r.falhou ? " ⚠" : ""}</td><td className="n">{r.encontradas}</td><td className="n">{r.ativas}</td><td className="n">{r.comTelefone}</td><td className="n">{r.cruzadasCnes}</td><td className="n">{r.soCnes}</td><td className="n">{r.novos}</td></tr>)}
            <tr style={{ fontWeight: 800 }}><td colSpan={2}>Total</td><td className="n">{res.tot.encontradas || 0}</td><td className="n">{res.tot.ativas || 0}</td><td className="n">{res.tot.comTelefone || 0}</td><td className="n">{res.tot.cruzadasCnes || 0}</td><td className="n">{res.tot.soCnes || 0}</td><td className="n">{res.tot.novos || 0}</td></tr>
          </tbody>
        </table></div>
        {res.erros.map((e, i) => <div key={i} style={{ color: "var(--red)" }}>⚠ {e}</div>)}
        <button className="btn sm" style={{ alignSelf: "flex-start" }} onClick={irLista}>Ver a lista</button>
      </div>}
    </div>
  );
}

/* ---------------- 📋 Lista ---------------- */
function Lista({ lista, segs, onAbrir, irBuscar }) {
  const [q, setQ] = useState("");
  const [fC, setFC] = useState("");
  const [fS, setFS] = useState("");
  const [fSt, setFSt] = useState("");
  const [comTel, setComTel] = useState(false);
  const [inativas, setInativas] = useState(false);
  const [rede, setRede] = useState(false);
  const mk = useMemo(() => marcas(lista), [lista]);
  const cidades = useMemo(() => [...new Set(lista.map((p) => p.cidade).filter(Boolean))].sort(), [lista]);
  const fil = useMemo(() => lista.filter((p) => (inativas || ativa(p)) && (!fC || p.cidade === fC) && (!fS || p.segmento === fS) && (!fSt || p.status === fSt)
    && (!comTel || telefonesDe(p).length > 0) && (!rede || mk.get(p.id).rede)
    && (!q || normal(`${p.nome_fantasia} ${p.razao_social} ${p.cnpj} ${p.bairro}`).includes(normal(q)))), [lista, inativas, fC, fS, fSt, comTel, rede, q, mk]);

  const exportar = async (modo) => {
    const ExcelJS = await carregarExcel();
    const wb = new ExcelJS.Workbook();
    if (modo === "lista") {
      const ws = wb.addWorksheet("Prospects");
      ws.addRow(["Nome fantasia", "Razão social", "CNPJ", "Segmento", "Cidade", "Bairro", "Endereço", "CEP", "Telefones", "WhatsApp", "E-mail", "Responsável", "Status", "Situação", "Rede", "Provável contador", "Observações"]).font = { bold: true };
      for (const p of fil) {
        const m = mk.get(p.id);
        ws.addRow([p.nome_fantasia || "", p.razao_social, p.cnpj ? fmtCnpj(p.cnpj) : p.cnes_codigo ? `CNES ${p.cnes_codigo}` : "", p.segmento || "", p.cidade || "", p.bairro || "",
          [p.logradouro, p.numero, p.complemento].filter(Boolean).join(", "), p.cep || "", telefonesDe(p).map((t) => t.tel).join(" / "), zapDe(p) || "", emailDe(p) || "",
          p.contato_nome || "", statusP(p.status).nome, p.situacao || "", m.rede ? `rede (${m.rede})` : "", m.contador ? "sim" : "", p.obs || ""]);
      }
      ws.columns.forEach((c, i) => { c.width = [28, 34, 20, 22, 16, 18, 36, 10, 30, 30, 28, 18, 14, 10, 10, 10, 30][i]; });
      ws.views = [{ state: "frozen", ySplit: 1 }]; ws.autoFilter = { from: "A1", to: "Q1" };
    } else {
      const ws = wb.addWorksheet("Roteiro de visita");
      ws.addRow(["ROTEIRO DE VISITA"]).font = { bold: true, size: 14 };
      for (const c of roteiro(fil)) {
        ws.addRow([]); ws.addRow([c.cidade.toUpperCase()]).font = { bold: true, size: 13 };
        for (const b of c.bairros) {
          ws.addRow([`Bairro: ${b.bairro}`]).font = { bold: true };
          ws.addRow(["", "Empresa", "Endereço", "Telefone", "Segmento", "Status", "Visitado? / anotações"]).font = { bold: true, color: { argb: "FF64748B" } };
          for (const p of b.prospects) ws.addRow(["☐", nomeDe(p), [p.logradouro, p.numero, p.complemento].filter(Boolean).join(", "), (telefonesDe(p)[0] || {}).tel || "", p.segmento || "", statusP(p.status).nome, ""]);
        }
      }
      ws.columns.forEach((c, i) => { c.width = [4, 34, 40, 18, 22, 14, 30][i]; });
    }
    baixar(new Blob([await wb.xlsx.writeBuffer()]), modo === "lista" ? "Prospects.xlsx" : "Roteiro_de_visita.xlsx");
  };

  if (!lista.length) return <div className="card stack" style={{ gap: 8 }}><b>Nenhuma empresa ainda.</b><span className="hint">Use “🔎 Buscar empresas”: escolha as cidades e os segmentos e o LicitaPro traz as empresas da Receita e do CNES.</span>{irBuscar && <button className="btn sm" style={{ alignSelf: "flex-start" }} onClick={irBuscar}>🔎 Buscar empresas</button>}</div>;
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        <input className="input" style={{ flex: "1 1 200px" }} placeholder="Procurar nome, CNPJ ou bairro" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" style={{ flex: "0 1 170px" }} value={fC} onChange={(e) => setFC(e.target.value)} aria-label="Cidade"><option value="">Todas as cidades</option>{cidades.map((c) => <option key={c}>{c}</option>)}</select>
        <select className="input" style={{ flex: "0 1 200px" }} value={fS} onChange={(e) => setFS(e.target.value)} aria-label="Segmento"><option value="">Todos os segmentos</option>{segs.map((s) => <option key={s.id}>{s.nome}</option>)}</select>
        <select className="input" style={{ flex: "0 1 160px" }} value={fSt} onChange={(e) => setFSt(e.target.value)} aria-label="Status"><option value="">Todos os status</option>{STATUS_P.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}</select>
      </div>
      <div className="row-inline" style={{ gap: 14, flexWrap: "wrap", alignItems: "center" }}>
        <label className="row-inline" style={{ gap: 4 }}><input type="checkbox" checked={comTel} onChange={(e) => setComTel(e.target.checked)} /> Tem telefone</label>
        <label className="row-inline" style={{ gap: 4 }}><input type="checkbox" checked={rede} onChange={(e) => setRede(e.target.checked)} /> Só redes</label>
        <label className="row-inline" style={{ gap: 4 }}><input type="checkbox" checked={inativas} onChange={(e) => setInativas(e.target.checked)} /> Mostrar baixadas/inaptas/suspensas</label>
        <span className="hint" style={{ flex: 1 }}>{fil.length} empresa(s)</span>
        <button className="btn ghost sm" onClick={() => exportar("lista")} disabled={!fil.length}>⬇ Excel</button>
        <button className="btn ghost sm" onClick={() => exportar("roteiro")} disabled={!fil.length}>🗺 Roteiro de visita</button>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table className="itab">
          <thead><tr><th>Nome fantasia / razão social</th><th>Cidade</th><th>Segmento</th><th>Telefone</th><th>WhatsApp</th><th>Status</th></tr></thead>
          <tbody>{fil.slice(0, 500).map((p) => {
            const m = mk.get(p.id), tel = telefonesDe(p), zap = zapDe(p);
            return (
              <tr key={p.id} style={{ cursor: "pointer", opacity: ativa(p) ? 1 : 0.55 }} onClick={() => onAbrir(p.id)}>
                <td><b>{nomeDe(p)}</b>{p.nome_fantasia && <div className="hint">{p.razao_social}</div>}
                  <div className="row-inline" style={{ gap: 4, flexWrap: "wrap" }}>
                    {m.rede > 0 && <span className="tag warn">rede ({m.rede})</span>}
                    {m.contador && <span className="tag" title="Mesmo telefone/e-mail em várias empresas">provável contador</span>}
                    {!ativa(p) && <span className="tag" style={{ color: "var(--red)" }}>{p.situacao}</span>}
                    {p.situacao === "CNES" && <span className="tag">só no CNES</span>}
                  </div></td>
                <td>{p.cidade}{p.bairro ? <div className="hint">{p.bairro}</div> : null}</td>
                <td>{p.segmento || "—"}</td>
                <td style={{ whiteSpace: "nowrap" }}>{tel.length ? tel.slice(0, 2).map((t) => <div key={t.tel}>{t.tel}</div>) : <span className="hint">—</span>}</td>
                <td>{zap ? <a href={zap} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>💬 abrir</a> : <span className="hint">—</span>}</td>
                <td><span className="tag" style={{ color: statusP(p.status).cor, border: `1px solid ${statusP(p.status).cor}`, background: "transparent" }}>{statusP(p.status).nome}</span>{p.visita_em && p.status === "visita_agendada" ? <div className="hint">{fmtData(p.visita_em + "T12:00:00")}</div> : null}</td>
              </tr>
            );
          })}</tbody>
        </table>
        {fil.length > 500 && <p className="hint">Mostrando 500 de {fil.length}. Use os filtros (o Excel leva todas).</p>}
      </div>
    </div>
  );
}

/* ---------------- Ficha ---------------- */
function Ficha({ ctx, pode, p, lista, clientes, salvar, onFechar, onClientes, onOrcamento, onCadastrar }) {
  const [f, setF] = useState({ contato_nome: p.contato_nome || "", contato_cargo: p.contato_cargo || "", email_manual: p.email_manual || "", obs: p.obs || "", visita_em: p.visita_em || "" });
  const [novoTel, setNovoTel] = useState("");
  const [tipo, setTipo] = useState(TIPOS_CONTATO[0]);
  const [resumo, setResumo] = useState("");
  const [busy, setBusy] = useState(false);
  const m = useMemo(() => marcas(lista).get(p.id), [lista, p.id]);
  const tels = telefonesDe(p);
  const cliente = p.cliente_id && clientes.find((c) => c.id === p.cliente_id);
  const filiais = p.cnpj_raiz ? lista.filter((x) => x.cnpj_raiz === p.cnpj_raiz && x.id !== p.id) : [];
  const evento = (t, r) => ({ em: new Date().toISOString(), tipo: t, resumo: r, por: quem(ctx.email) });

  const guardar = async () => {
    setBusy(true);
    const d = await salvar(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v || "").trim() || null])), p.id);
    setBusy(false); if (d) ctx.notify("Ficha salva");
  };
  const addTel = async () => {
    const t = normalizarTelefone(novoTel);
    if (!t) return ctx.notify("Telefone inválido. Use DDD + número.");
    if (tels.some((x) => x.chave === t.chave)) return ctx.notify("Esse telefone já está na ficha.");
    const d = await salvar({ telefones_manuais: [...(p.telefones_manuais || []), t.tel], fontes: [...new Set([...(p.fontes || []), "manual"])] }, p.id);
    if (d) setNovoTel("");
  };
  const tirarTel = (tel) => salvar({ telefones_manuais: (p.telefones_manuais || []).filter((x) => normalizarTelefone(x)?.tel !== tel) }, p.id);
  const mudarStatus = async (st) => {
    if (st === p.status) return;
    if (st === "visita_agendada" && !f.visita_em) ctx.notify("Escolha a data em “Visita em” e clique em Salvar ficha.");
    await salvar({ status: st, historico: [...(p.historico || []), evento("🔀 Status", `${statusP(p.status).nome} → ${statusP(st).nome}`)] }, p.id);
  };
  const registrar = async () => {
    if (!resumo.trim()) return ctx.notify("Escreva o que foi conversado.");
    const patch = { historico: [...(p.historico || []), evento(tipo, resumo.trim())] };
    if (p.status === "novo") patch.status = "contatado";
    if (tipo === "🚗 Visita" && ["novo", "contatado", "visita_agendada"].includes(p.status)) patch.status = "visitado";
    const d = await salvar(patch, p.id);
    if (d) setResumo("");
  };
  const criarOrcamento = async () => {
    setBusy(true);
    let cli = cliente || (p.cnpj && clientes.find((c) => soDig(c.cnpj_cpf) === p.cnpj));
    if (!cli) {
      const { data, error } = await sb.from("clientes").insert({
        nome: p.razao_social, cnpj_cpf: p.cnpj ? fmtCnpj(p.cnpj) : null,
        endereco: [enderecoDe(p), [p.cidade, p.uf].filter(Boolean).join("/"), p.cep && `CEP ${p.cep}`].filter(Boolean).join(" · ") || null,
        telefone: tels.map((t) => t.tel).slice(0, 2).join(" / ") || null, email: f.email_manual || emailDe(p) || null,
        obs: [p.nome_fantasia && `Fantasia: ${p.nome_fantasia}`, f.contato_nome && `Contato: ${f.contato_nome}${f.contato_cargo ? ` (${f.contato_cargo})` : ""}`].filter(Boolean).join(" · ") || null,
      }).select().single();
      if (error) { setBusy(false); return ctx.notify(errMsg(error)); }
      cli = data;
    }
    await salvar({ cliente_id: cli.id, status: "cadastrado", historico: [...(p.historico || []), evento("🧾 Orçamento", `Cliente ${cli.codigo} · orçamento aberto`)] }, p.id);
    await onClientes();
    setBusy(false);
    onOrcamento(cli.id);
  };
  const campo = (k, rot, flex = "1 1 200px", tp = "text") => (
    <label className="stack" style={{ gap: 2, flex }}><span className="hint">{rot}</span><input type={tp} className="input" value={f[k]} disabled={!pode} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  );
  const hist = [...(p.historico || [])].reverse();

  return (
    <div className="card stack" style={{ gap: 12, border: `2px solid ${statusP(p.status).cor}` }}>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ flex: "1 1 320px" }}>
          <h3 style={{ margin: 0 }}>{nomeDe(p)}</h3>
          {p.nome_fantasia && <div>{p.razao_social}</div>}
          <div className="hint">{[p.cnpj && fmtCnpj(p.cnpj), p.matriz_filial, p.cnes_codigo && `CNES ${p.cnes_codigo}`].filter(Boolean).join(" · ")}</div>
          <div className="row-inline" style={{ gap: 4, flexWrap: "wrap", marginTop: 4 }}>
            <span className="tag" style={{ color: ativa(p) ? "var(--green)" : "var(--red)" }}>{p.situacao === "CNES" ? "Só no CNES (profissional com CPF)" : `Receita: ${p.situacao || "—"}`}</span>
            {m.rede > 0 && <span className="tag warn">rede: {m.rede} CNPJs com a mesma raiz</span>}
            {m.contador && <span className="tag">⚠ provável contador: {[...m.contadorTel, m.contadorEmail].filter(Boolean).join(", ")}</span>}
          </div>
        </div>
        <button className="btn ghost sm" onClick={onFechar}>← Voltar à lista</button>
      </div>

      <div className="row-inline" style={{ gap: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div className="stack" style={{ gap: 4, flex: "1 1 300px" }}>
          <b style={{ fontSize: 13 }}>Dados cadastrais</b>
          <span>📍 {enderecoDe(p) || "—"}<br /><span className="hint">{[p.cidade, p.uf].filter(Boolean).join("/")}{p.cep ? ` · CEP ${p.cep}` : ""}</span></span>
          <span>🏷 {p.segmento || "—"}{p.cnae_principal ? <span className="hint"> · CNAE principal {fmtCnae(p.cnae_principal)}{p.cnae_descricao ? ` — ${p.cnae_descricao}` : ""}</span> : null}</span>
          {p.cnaes_secundarios && p.cnaes_secundarios.length > 0 && <span className="hint">Secundários: {p.cnaes_secundarios.slice(0, 8).map(fmtCnae).join(", ")}{p.cnaes_secundarios.length > 8 ? "…" : ""}</span>}
          {filiais.length > 0 && <span className="hint">Mesma rede: {filiais.map((x) => `${nomeDe(x)} (${x.cidade})`).join("; ")}</span>}
          <span className="hint">Fontes: {(p.fontes || []).join(", ")} · atualizado em {fmtData(p.fonte_em)}</span>
          {cliente && <span style={{ color: "var(--green)" }}>✓ Em Clientes: {cliente.codigo} · {cliente.nome}</span>}
        </div>
        <div className="stack" style={{ gap: 4, flex: "1 1 300px" }}>
          <b style={{ fontSize: 13 }}>Contatos</b>
          {tels.length === 0 && <span className="hint">Nenhum telefone nas fontes. Acrescente um (ex.: do Google Maps).</span>}
          {tels.map((t) => (
            <div key={t.chave} className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
              <a href={`tel:${t.chave}`}>📞 {t.tel}</a>
              {t.zap && <a className="btn ghost sm" href={t.zap} target="_blank" rel="noopener noreferrer">💬 WhatsApp</a>}
              <span className="hint">{t.fonte}{m.contadorTel.includes(t.tel) ? " · repetido em outras empresas (contador?)" : ""}</span>
              {pode && t.fonte === "manual" && <button className="btn ghost sm" onClick={() => tirarTel(t.tel)}>tirar</button>}
            </div>
          ))}
          {pode && <div className="row-inline" style={{ gap: 6 }}><input className="input" style={{ flex: "0 1 180px" }} placeholder="(38) 99999-0000" value={novoTel} onChange={(e) => setNovoTel(e.target.value)} /><button className="btn ghost sm" onClick={addTel}>+ telefone</button></div>}
          {[["CNES", p.email_cnes], ["Receita", p.email_receita]].filter(([, e]) => e).map(([fo, e]) => <span key={fo}>✉ <a href={`mailto:${e}`}>{e}</a> <span className="hint">{fo}</span></span>)}
        </div>
      </div>

      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        {campo("contato_nome", "Responsável (com quem falar)")}{campo("contato_cargo", "Cargo", "1 1 150px")}{campo("email_manual", "E-mail de contato", "1 1 200px")}
        {campo("visita_em", "Visita em", "0 1 160px", "date")}
      </div>
      <label className="stack" style={{ gap: 2 }}><span className="hint">Observações (o que compram, de quem compram hoje, volume…)</span>
        <textarea className="input" rows={3} value={f.obs} disabled={!pode} onChange={(e) => setF({ ...f, obs: e.target.value })} /></label>
      {pode && <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn sm" onClick={guardar} disabled={busy}>Salvar ficha</button>
        <button className="btn sm" style={{ background: "var(--green)", borderColor: "var(--green)" }} onClick={criarOrcamento} disabled={busy}>🧾 Criar orçamento</button>
        {onCadastrar && <button className="btn ghost sm" onClick={() => onCadastrar({ ...p, ...f })} disabled={busy}>📝 Cadastro e documentos</button>}
      </div>}

      <div className="row-inline" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <span className="hint">Status:</span>
        {STATUS_P.map((s) => <button key={s.id} type="button" disabled={!pode} className={`btn sm${p.status === s.id ? "" : " ghost"}`} style={p.status === s.id ? { background: s.cor, borderColor: s.cor } : { color: s.cor }} onClick={() => mudarStatus(s.id)}>{s.nome}</button>)}
      </div>

      {pode && <div className="stack" style={{ gap: 8, padding: 10, background: "var(--line-2)", borderRadius: 8 }}>
        <b style={{ fontSize: 13 }}>Registrar contato</b>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          <select className="input" style={{ flex: "0 1 150px" }} value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Tipo de contato">{TIPOS_CONTATO.map((t) => <option key={t}>{t}</option>)}</select>
          <input className="input" style={{ flex: "1 1 300px" }} placeholder="O que foi conversado" value={resumo} onChange={(e) => setResumo(e.target.value)} />
          <button className="btn sm" onClick={registrar}>Registrar</button>
        </div>
      </div>}

      <div className="stack" style={{ gap: 4 }}>
        <b style={{ fontSize: 13 }}>Histórico ({hist.length})</b>
        {hist.length === 0 && <span className="hint">Nenhum contato registrado ainda.</span>}
        {hist.map((x, i) => (
          <div key={i} style={{ padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
            <span className="hint">{new Date(x.em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })} · {x.tipo}{x.por ? ` · ${x.por}` : ""}</span>
            <div>{x.resumo}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- ⚙ Segmentos e cidades ---------------- */
function Ajustes({ ctx, pode, segs, cids, recarregar }) {
  const [munis, setMunis] = useState(null);
  const [nova, setNova] = useState("");
  const [novoSeg, setNovoSeg] = useState({ nome: "", cnaes: "", palavras: "" });
  const lerCnaes = (s) => String(s || "").split(/[,;]+/).map(soDig).filter((d) => d.length === 7).map(Number);
  const lerPalavras = (s) => String(s || "").split(",").map((w) => w.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/^\s+/, "")).filter((w) => w.trim());
  const upd = async (tab, id, patch) => { const { error } = await sb.from(tab).update(patch).eq("id", id); if (error) return ctx.notify(errMsg(error)); recarregar(); };

  const [uf, setUf] = useState(() => (cids[0] && cids[0].uf) || (ctx.config && ((ctx.config.ufs || [])[0] || ctx.config.uf)) || "MG");
  const [cnaesIbge, setCnaesIbge] = useState(null); // lista oficial do IBGE, para procurar o CNAE pelo nome
  const [qCnae, setQCnae] = useState("");
  const [busy, setBusy] = useState(false);
  const abrirMunis = async (u = uf) => {
    setUf(u); setMunis([]); setNova("");
    try { const r = await chamarRobo({ acao: "municipios", uf: u }, FUNCAO); setMunis(r.municipios); } catch (e) { setMunis(null); ctx.notify(errMsg(e)); }
  };
  const segsSaude = async () => {
    setBusy(true);
    const { error } = await sb.rpc("prospeccao_segmentos_saude");
    setBusy(false);
    if (error) return ctx.notify(errMsg(error));
    ctx.notify("Segmentos da área da saúde incluídos."); recarregar();
  };
  const abrirCnaes = async () => {
    setBusy(true);
    try {
      const r = await fetch("https://servicodados.ibge.gov.br/api/v2/cnae/subclasses");
      if (!r.ok) throw new Error("O IBGE não respondeu agora. Tente de novo.");
      setCnaesIbge((await r.json()).map((x) => ({ id: x.id, nome: x.descricao, busca: normal([x.descricao, ...(x.atividades || [])].join(" ")) })));
    } catch (e) { ctx.notify(errMsg(e)); }
    setBusy(false);
  };
  const palavrasCnae = normal(qCnae).split(/\s+/).filter((w) => w.length > 2);
  const achadosCnae = cnaesIbge && palavrasCnae.length ? cnaesIbge.filter((x) => palavrasCnae.every((w) => x.busca.includes(w))).sort((p, q) => palavrasCnae.filter((w) => normal(q.nome).includes(w)).length - palavrasCnae.filter((w) => normal(p.nome).includes(w)).length).slice(0, 15) : [];
  const usarCnae = (x) => setNovoSeg((s) => { const c = lerCnaes(s.cnaes); if (!c.includes(Number(x.id))) c.push(Number(x.id)); return { ...s, nome: s.nome || titulo(x.nome).slice(0, 60), cnaes: c.map(fmtCnae).join(", ") }; });
  const addCidade = async () => {
    const m = (munis || []).find((x) => normal(x.nome) === normal(nova));
    if (!m) return ctx.notify("Escolha a cidade da lista do IBGE.");
    const { error } = await sb.from("prospeccao_cidades").insert({ nome: m.nome, uf, ibge: m.ibge });
    if (error) return ctx.notify(/duplicate/.test(error.message) ? "Essa cidade já está na lista." : errMsg(error));
    setNova(""); recarregar();
  };
  const addSeg = async () => {
    const cnaes = lerCnaes(novoSeg.cnaes);
    if (!novoSeg.nome.trim() || !cnaes.length) return ctx.notify("Informe o nome e pelo menos um CNAE com 7 números (ex.: 8630-5/04).");
    const { error } = await sb.from("prospeccao_segmentos").insert({ nome: novoSeg.nome.trim(), cnaes, palavras: lerPalavras(novoSeg.palavras), ordem: segs.length + 1 });
    if (error) return ctx.notify(errMsg(error));
    setNovoSeg({ nome: "", cnaes: "", palavras: "" }); recarregar();
  };

  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="card stack" style={{ gap: 8 }}>
        <b>Segmentos e CNAEs</b>
        {!segs.length && pode && <div className="alerta-lance"><b>Comece escolhendo quem são os seus clientes.</b> Procure o CNAE pelo nome da atividade, logo abaixo, e crie os segmentos. Se você vende para a área da saúde, <button type="button" className="btn ghost sm" disabled={busy} onClick={segsSaude}>use os segmentos prontos da saúde</button></div>}
        <span className="hint">CNAE com 7 números (8630-5/04 ou 8630504), separados por vírgula. “Palavras do nome” classificam quem só está no CNES (sem CNAE); espaço no fim = palavra inteira.</span>
        <div style={{ overflowX: "auto" }}><table className="itab"><thead><tr><th>Ativo</th><th>Segmento</th><th>CNAEs</th><th>Palavras do nome (CNES)</th></tr></thead>
          <tbody>{segs.map((s) => (
            <tr key={s.id}>
              <td><input type="checkbox" checked={s.ativo} disabled={!pode} onChange={(e) => upd("prospeccao_segmentos", s.id, { ativo: e.target.checked })} aria-label={`Ativar ${s.nome}`} /></td>
              <td>{s.nome}</td>
              <td><input className="input mini" style={{ width: "100%", minWidth: 220 }} disabled={!pode} defaultValue={s.cnaes.map(fmtCnae).join(", ")} onBlur={(e) => { const c = lerCnaes(e.target.value); if (c.length && c.join() !== s.cnaes.join()) upd("prospeccao_segmentos", s.id, { cnaes: c }); }} /></td>
              <td><input className="input mini" style={{ width: "100%", minWidth: 200 }} disabled={!pode} defaultValue={s.palavras.join(",")} onBlur={(e) => { const w = lerPalavras(e.target.value); if (w.join() !== s.palavras.join()) upd("prospeccao_segmentos", s.id, { palavras: w }); }} /></td>
            </tr>
          ))}</tbody></table></div>
        {pode && <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
          <input className="input" style={{ flex: "1 1 180px" }} placeholder="Novo segmento" value={novoSeg.nome} onChange={(e) => setNovoSeg({ ...novoSeg, nome: e.target.value })} />
          <input className="input" style={{ flex: "1 1 200px" }} placeholder="CNAEs" value={novoSeg.cnaes} onChange={(e) => setNovoSeg({ ...novoSeg, cnaes: e.target.value })} />
          <input className="input" style={{ flex: "1 1 200px" }} placeholder="Palavras (opcional)" value={novoSeg.palavras} onChange={(e) => setNovoSeg({ ...novoSeg, palavras: e.target.value })} />
          <button className="btn sm" onClick={addSeg}>+ Segmento</button>
        </div>}
        {pode && (cnaesIbge ? <div className="stack" style={{ gap: 4 }}>
          <input className="input" style={{ maxWidth: 420 }} placeholder="Procurar CNAE: ex. construção, escola, odontologia" value={qCnae} onChange={(e) => setQCnae(e.target.value)} aria-label="Procurar CNAE" />
          {achadosCnae.map((x) => <div key={x.id} className="row-inline" style={{ gap: 8 }}><button type="button" className="btn ghost sm" onClick={() => usarCnae(x)}>usar</button><span>{fmtCnae(x.id)} · {titulo(x.nome)}</span></div>)}
          {palavrasCnae.length > 0 && !achadosCnae.length && <span className="hint">Nenhuma atividade com essas palavras.</span>}
        </div> : <button type="button" className="btn ghost sm" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={abrirCnaes}>{busy ? <span className="spin" /> : null}🔎 Procurar CNAE pelo nome da atividade</button>)}
      </div>
      <div className="card stack" style={{ gap: 8 }}>
        <b>Cidades</b>
        <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
          {cids.map((c) => <label key={c.id} className="tag" style={{ fontSize: 13, padding: "4px 10px" }} title={`IBGE ${c.ibge}`}><input type="checkbox" checked={c.ativo} disabled={!pode} onChange={(e) => upd("prospeccao_cidades", c.id, { ativo: e.target.checked })} /> {c.nome}/{c.uf}</label>)}
        </div>
        {!cids.length && <span className="hint">Nenhuma cidade ainda: acrescente as da sua região.</span>}
        {pode && (munis ? <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
          <select className="input" style={{ width: "auto" }} value={uf} onChange={(e) => abrirMunis(e.target.value)} aria-label="Estado">{UFS.map((u) => <option key={u}>{u}</option>)}</select>
          <input className="input" style={{ flex: "0 1 260px" }} list="munis-uf" placeholder={munis.length ? `Cidade de ${uf}` : "Carregando…"} value={nova} onChange={(e) => setNova(e.target.value)} />
          <datalist id="munis-uf">{munis.map((m) => <option key={m.ibge} value={m.nome} />)}</datalist>
          <button className="btn sm" onClick={addCidade}>+ Cidade</button>
        </div> : <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => abrirMunis()}>+ Acrescentar cidade (lista do IBGE)</button>)}
        <span className="hint">Desmarcar tira a cidade da busca; as empresas já trazidas continuam na lista.</span>
      </div>
    </div>
  );
}
