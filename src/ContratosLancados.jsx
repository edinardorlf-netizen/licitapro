// =====================================================================
// LicitaPro · contratos, atas, empenhos e aditivos lançados à mão
// (aba Contratos → "Contratos e atas"). Muitas prefeituras pequenas não
// publicam no PNCP, então a equipe lança aqui o que recebe por e-mail.
// Aditivos ficam pendurados no contrato/ata original; a vigência atual
// considera o maior prazo entre o original e os aditivos de prazo.
// =====================================================================
import React, { useState, useEffect, useMemo } from "react";
import { sb, brl, fmtData, parseNum, fmtIn, errMsg } from "./util.js";

export const TIPOS_CONTRATO = { ata: "Ata de registro de preços", contrato: "Contrato", empenho: "Nota de empenho", aditivo: "Termo aditivo", apostilamento: "Apostilamento" };
const TIPOS_ADITIVO = { prazo: "Prazo (prorrogação)", valor: "Valor (acréscimo/supressão)", quantidade: "Quantidade", reequilibrio: "Reequilíbrio de preços", outro: "Outro" };
const DIA = 864e5;
const dataBR = (d) => (d ? fmtData(d + "T12:00:00") : "—");
const hoje = () => new Date().toISOString().slice(0, 10);
const BUCKET = "contratos-docs";
const VAZIO = { tipo: "ata", aditivo_tipo: "prazo", numero: "", orgao: "", municipio: "", pregao: "", processo_id: "", pai_id: "", objeto: "", data_assinatura: "", vigencia_inicio: "", vigencia_fim: "", valor: "", link: "", obs: "", aplicar: true };

/** Vigência atual = maior fim entre o original e os aditivos (de prazo ou que trazem nova data). */
function vigenciaAtual(c, aditivos) {
  const fins = [c.vigencia_fim, ...aditivos.map((a) => a.vigencia_fim)].filter(Boolean).sort();
  return fins.length ? fins[fins.length - 1] : null;
}
function situacao(fim) {
  if (!fim) return { k: "sem", txt: "Vigência não informada", cor: "var(--muted)" };
  const dias = Math.ceil((new Date(fim + "T23:59:59").getTime() - Date.now()) / DIA);
  if (dias < 0) return { k: "vencido", txt: `Vencido há ${-dias} dia(s)`, cor: "var(--muted)", dias };
  if (dias <= 60) return { k: "vencendo", txt: `Vence em ${dias} dia(s)`, cor: "var(--red)", dias };
  return { k: "vigente", txt: `Vigente até ${dataBR(fim)}`, cor: "var(--green)", dias };
}

/** Ano do contrato: o da assinatura (sem ela, o do início da vigência; sem os dois, o que vier em "20xx" no número). */
export function anoContrato(c) {
  const d = c.data_assinatura || c.vigencia_inicio;
  if (d) return String(d).slice(0, 4);
  const m = /\b(20\d{2})\b/.exec(`${c.numero || ""} ${c.pregao || ""}`);
  return m ? m[1] : "Sem ano";
}
/** Anos do mais novo para o mais antigo, com "Sem ano" no fim. */
export const ordenarAnos = (l) => [...new Set(l)].sort((a, b) => (a === "Sem ano") - (b === "Sem ano") || b.localeCompare(a));

// "vencidos": sub-aba só com os que já venceram; sem ela, a lista geral mostra só os que não venceram.
export default function ContratosLancados({ ctx, processoId, processo, vencidos }) {
  const { pode, notify, abrir, procs, empresas, email } = ctx;
  const [lista, setLista] = useState(null);
  const [form, setForm] = useState(null); // null | { ...campos, id? }
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [filtro, setFiltro] = useState("todos");
  const [ano, setAno] = useState("todos");
  const [aberto, setAberto] = useState(null);

  // PDFs guardados no LicitaPro (Storage privado "contratos-docs", lista em contrato_documentos)
  const [docs, setDocs] = useState([]);
  const carregarDocs = async () => {
    const todos = [];
    for (let de = 0; de < 10000; de += 1000) {
      const { data, error } = await sb.from("contrato_documentos").select("*").order("enviado_em", { ascending: true }).order("id").range(de, de + 999);
      if (error) { notify(errMsg(error)); break; }
      todos.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    setDocs(todos);
  };
  useEffect(() => { carregarDocs(); }, []);
  const docsDe = (c) => docs.filter((d) => (c.virtual ? !d.contrato_id && d.processo_id === c.processo_id : d.contrato_id === c.id));
  const docsSoltos = processoId ? docs.filter((d) => !d.contrato_id && d.processo_id === processoId) : docs.filter((d) => !d.contrato_id && !d.processo_id);
  const acoesDocs = { ctx, recarregar: carregarDocs };

  // Itens vencidos de cada processo (quantidade de itens e valor), para todas as linhas seguirem o mesmo padrão
  const [itensProc, setItensProc] = useState({});
  useEffect(() => {
    (async () => {
      const m = {};
      for (let de = 0; de < 30000; de += 1000) {
        let qb = sb.from("itens_ganhos").select("processo_id,quantidade,valor_unitario,vigencia_inicio,vigencia_fim").range(de, de + 999);
        if (processoId) qb = qb.eq("processo_id", processoId);
        const { data, error } = await qb;
        if (error || !data) break;
        data.forEach((g) => { const x = (m[g.processo_id] = m[g.processo_id] || { n: 0, total: 0, ini: null, fim: null }); x.n++; x.total += (Number(g.quantidade) || 0) * (Number(g.valor_unitario) || 0); if (g.vigencia_inicio && (!x.ini || g.vigencia_inicio < x.ini)) x.ini = g.vigencia_inicio; if (g.vigencia_fim && (!x.fim || g.vigencia_fim > x.fim)) x.fim = g.vigencia_fim; });
        if (data.length < 1000) break;
      }
      setItensProc(m);
    })();
  }, [processoId, lista && lista.length]);

  const carregar = async () => {
    let qb = sb.from("contratos").select("*").order("data_assinatura", { ascending: false, nullsFirst: false }).limit(3000);
    if (processoId) qb = qb.eq("processo_id", processoId);
    const { data, error } = await qb;
    if (error) { notify(errMsg(error)); setLista([]); return; }
    let l = data || [];
    // dentro de um processo: traz também os aditivos dos contratos dele
    if (processoId && l.length) {
      const ids = l.map((c) => c.id);
      const { data: ad } = await sb.from("contratos").select("*").in("pai_id", ids);
      l = [...l, ...(ad || []).filter((a) => !ids.includes(a.id))];
    }
    setLista(l);
  };
  useEffect(() => { carregar(); }, [processoId]);

  const principais = useMemo(() => {
    if (!lista) return [];
    const ad = {};
    lista.filter((c) => c.pai_id).forEach((a) => (ad[a.pai_id] = ad[a.pai_id] || []).push(a));
    const linhas = lista.filter((c) => !c.pai_id).map((c) => {
      const aditivos = (ad[c.id] || []).sort((a, b) => (a.data_assinatura || "").localeCompare(b.data_assinatura || ""));
      const fim = vigenciaAtual(c, aditivos);
      const valorAd = aditivos.reduce((a, x) => a + (Number(x.valor) || 0), 0);
      const ip = c.processo_id ? itensProc[c.processo_id] : null;
      // sem valor no contrato/ata: usa a soma dos itens vencidos do processo
      const base = c.valor != null ? Number(c.valor) : ip ? ip.total : 0;
      return { c, aditivos, fim, sit: situacao(fim), valorTotal: base + valorAd, itens: ip ? ip.n : null, valorDosItens: c.valor == null && !!ip };
    });
    // Processos ganhos que ainda não têm ata/contrato lançado também aparecem (mesmo padrão)
    const comContrato = new Set(lista.filter((c) => c.processo_id).map((c) => c.processo_id));
    const procsGanhos = processoId ? [] : (procs || []).filter((p) => itensProc[p.id] && !comContrato.has(p.id));
    procsGanhos.forEach((p) => {
      const ip = itensProc[p.id];
      const c = { id: "proc-" + p.id, virtual: true, tipo: null, numero: null, orgao: p.orgao, municipio: p.municipio, pregao: p.numero, processo_id: p.id, vigencia_inicio: ip.ini, vigencia_fim: ip.fim, fonte: "processo" };
      linhas.push({ c, aditivos: [], fim: ip.fim, sit: ip.fim ? situacao(ip.fim) : { k: "pendente", txt: "Ata/contrato a lançar", cor: "var(--amber)" }, valorTotal: ip.total, itens: ip.n, valorDosItens: true });
    });
    return linhas;
  }, [lista, itensProc, procs]);

  const daAba = processoId ? principais : principais.filter((x) => (x.sit.k === "vencido") === !!vencidos);
  const anos = ordenarAnos(daAba.map((x) => anoContrato(x.c)));
  const anoSel = anos.includes(ano) ? ano : "todos";
  const filtrados = daAba.filter((x) => {
    if (!processoId && anoSel !== "todos" && anoContrato(x.c) !== anoSel) return false;
    if (!vencidos && filtro !== "todos" && x.sit.k !== filtro) return false;
    if (!q) return true;
    return `${x.c.numero} ${x.c.orgao} ${x.c.municipio} ${x.c.pregao} ${x.c.objeto} ${x.aditivos.map((a) => a.numero).join(" ")}`.toLowerCase().includes(q.toLowerCase());
  }).sort((a, b) => (a.sit.k === "vencendo" ? -1 : 0) - (b.sit.k === "vencendo" ? -1 : 0) || (b.c.data_assinatura || "").localeCompare(a.c.data_assinatura || ""));
  // Separados por ano (dentro de um processo, uma lista só)
  const grupos = processoId ? [{ ano: null, linhas: filtrados }] : ordenarAnos(filtrados.map((x) => anoContrato(x.c))).map((a) => ({ ano: a, linhas: filtrados.filter((x) => anoContrato(x.c) === a) }));

  const procDe = (id) => (procs || []).find((p) => p.id === id);
  const novo = (extra = {}) => {
    const p = processo || (processoId && procDe(processoId));
    setForm({ ...VAZIO, ...(p ? { processo_id: p.id, orgao: p.orgao || "", municipio: p.municipio || "", pregao: p.numero || "", objeto: p.objeto || "" } : {}), ...extra });
  };
  const editar = (c) => setForm({ ...VAZIO, ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v == null ? "" : v])), valor: fmtIn(c.valor), aplicar: false });
  const aditivoDe = (x) => setForm({ ...VAZIO, tipo: "aditivo", pai_id: x.c.id, orgao: x.c.orgao, municipio: x.c.municipio || "", pregao: x.c.pregao || "", processo_id: x.c.processo_id || "", objeto: "", aplicar: false });

  const escolherProcesso = (id) => {
    const p = procDe(id);
    setForm((f) => ({ ...f, processo_id: id, ...(p ? { orgao: f.orgao || p.orgao || "", municipio: f.municipio || p.municipio || "", pregao: f.pregao || p.numero || "", objeto: f.objeto || p.objeto || "" } : {}) }));
  };

  const salvar = async (e) => {
    e.preventDefault();
    const f = form;
    if (f.tipo === "aditivo" && !f.pai_id) return notify("Escolha o contrato ou ata a que o aditivo pertence.");
    if (!f.orgao.trim()) return notify("Informe o órgão.");
    if (f.vigencia_inicio && f.vigencia_fim && f.vigencia_fim < f.vigencia_inicio) return notify("A vigência termina antes de começar.");
    const valor = f.valor.trim() ? parseNum(f.valor) : null;
    if (f.valor.trim() && valor == null) return notify("Valor inválido.");
    const p = f.processo_id ? procDe(f.processo_id) : null;
    const reg = {
      tipo: f.tipo, aditivo_tipo: f.tipo === "aditivo" ? f.aditivo_tipo : null, numero: f.numero.trim() || null,
      orgao: f.orgao.trim(), municipio: f.municipio.trim() || null, pregao: f.pregao.trim() || null,
      processo_id: f.processo_id || null, pai_id: f.tipo === "aditivo" ? f.pai_id : null, empresa_id: p ? p.empresa_id || null : (empresas && empresas.length === 1 ? empresas[0].id : null),
      objeto: f.objeto.trim() || null, data_assinatura: f.data_assinatura || null, vigencia_inicio: f.vigencia_inicio || null, vigencia_fim: f.vigencia_fim || null,
      valor, link: f.link.trim() || null, obs: f.obs.trim() || null,
    };
    if (reg.link && !/^https?:\/\//i.test(reg.link)) return notify("O link do documento precisa começar com http:// ou https://");
    setBusy(true);
    const r = f.id ? await sb.from("contratos").update(reg).eq("id", f.id) : await sb.from("contratos").insert({ ...reg, fonte: "manual", criado_por: email });
    if (r.error) { setBusy(false); return notify(errMsg(r.error)); }
    // Leva número e vigência para os itens ganhos do processo (base de Contratos e do Reequilíbrio)
    if (f.aplicar && reg.processo_id && ["ata", "contrato"].includes(reg.tipo)) {
      const patch = { [reg.tipo === "ata" ? "ata_numero" : "contrato_numero"]: reg.numero };
      if (reg.vigencia_inicio) patch.vigencia_inicio = reg.vigencia_inicio;
      if (reg.vigencia_fim) patch.vigencia_fim = reg.vigencia_fim;
      const { error } = await sb.from("itens_ganhos").update(patch).eq("processo_id", reg.processo_id);
      if (error) notify(`Contrato salvo, mas não atualizou os itens ganhos: ${errMsg(error)}`);
    }
    // Aditivo de prazo prorroga a vigência dos itens ganhos do processo
    if (reg.tipo === "aditivo" && reg.vigencia_fim && reg.processo_id && ["prazo", "outro", "reequilibrio"].includes(reg.aditivo_tipo)) {
      await sb.from("itens_ganhos").update({ vigencia_fim: reg.vigencia_fim }).eq("processo_id", reg.processo_id).lt("vigencia_fim", reg.vigencia_fim);
    }
    setBusy(false);
    notify(f.id ? "Lançamento atualizado" : `${TIPOS_CONTRATO[reg.tipo]} lançado(a)`);
    setForm(null); carregar();
  };
  const apagar = async (c) => {
    // os PDFs não se perdem: voltam para a lista de documentos soltos
    const { error } = await sb.from("contratos").delete().eq("id", c.id);
    if (error) return notify(errMsg(error));
    notify("Lançamento apagado"); carregar();
  };

  const contratosPai = principais.filter((x) => !x.c.virtual).map((x) => x.c);
  const pendentes = principais.filter((x) => x.c.virtual && x.sit.k !== "vencido").length;
  const vig = principais.filter((x) => x.sit.k === "vigente" || x.sit.k === "vencendo");
  const valorVig = vig.reduce((a, x) => a + x.valorTotal, 0);

  return (
    <div className="stack" style={{ gap: 12 }}>
      {!processoId && vencidos && (
        <div className="grid3">
          <div className="card kpi"><small>Contratos vencidos</small><b className="num">{daAba.length}</b><small>Guardados para consulta</small></div>
          <div className="card kpi"><small>Valor que já venceu</small><b className="num">{brl(daAba.reduce((a, x) => a + x.valorTotal, 0))}</b><small>Não entra na soma dos contratos</small></div>
          <div className="card kpi"><small>Vencidos nos últimos 90 dias</small><b className="num">{daAba.filter((x) => x.sit.dias >= -90).length}</b><small>Confira se houve prorrogação</small></div>
        </div>
      )}
      {!processoId && !vencidos && (
        <div className="grid3">
          <div className="card kpi"><small>Contratos e atas</small><b className="num">{daAba.filter((x) => !x.c.virtual).length}</b><small>{daAba.reduce((a, x) => a + x.aditivos.length, 0)} aditivo(s) · sem contar os vencidos{pendentes ? ` · ${pendentes} processo(s) com ata a lançar` : ""}</small></div>
          <div className="card kpi"><small>Vigentes</small><b className="num">{vig.length}</b><small style={{ color: principais.some((x) => x.sit.k === "vencendo") ? "var(--red)" : undefined }}>{principais.filter((x) => x.sit.k === "vencendo").length} vencendo em até 60 dias</small></div>
          <div className="card kpi"><small>Valor dos vigentes</small><b className="num">{brl(valorVig)}</b><small>Valor original + aditivos</small></div>
        </div>
      )}
      <div className="row-inline" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        {!processoId ? (vencidos ? <span className="hint">O contrato vem para cá sozinho quando a vigência acaba. Se foi prorrogado, use “+ Aditivo” com a nova data e ele volta para os em vigor.</span> :
          <div className="chips">
            {[["todos", "Todos"], ["vencendo", "Vencendo (60 dias)"], ["vigente", "Vigentes"], ["sem", "Sem vigência"], ["pendente", "Ata/contrato a lançar"]].map(([k, l]) => <button key={k} className={`chip${filtro === k ? " on" : ""}`} onClick={() => setFiltro(k)}>{l}</button>)}
          </div>
        ) : <b>📄 Contratos, atas e aditivos deste processo</b>}
        <div className="row-inline">
          {!processoId && <input className="input" style={{ maxWidth: 260 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar número, órgão ou objeto" aria-label="Buscar contratos" />}
          {pode && !vencidos && <button className="btn" onClick={() => novo()}>+ Lançar contrato / ata</button>}
        </div>
      </div>

      {!processoId && anos.length > 0 && (
        <div className="chips" role="group" aria-label="Ano">
          {["todos", ...anos].map((a) => <button key={a} className={`chip${anoSel === a ? " on" : ""}`} aria-pressed={anoSel === a} onClick={() => setAno(a)}>{a === "todos" ? "Todos os anos" : a} <span className="cnt">{a === "todos" ? daAba.length : daAba.filter((x) => anoContrato(x.c) === a).length}</span></button>)}
        </div>
      )}

      {form && pode && (
        <form className="card form" onSubmit={salvar} noValidate>
          <div className="card-h" style={{ marginBottom: 0 }}><h2>{form.id ? "Editar lançamento" : form.tipo === "aditivo" ? "Lançar aditivo" : "Lançar contrato / ata"}</h2><button type="button" className="btn ghost sm" onClick={() => setForm(null)}>Cancelar</button></div>
          <div className="fgrid">
            <div className="field"><label htmlFor="ct-tipo">Tipo</label>
              <select id="ct-tipo" className="input" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
                {Object.entries(TIPOS_CONTRATO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></div>
            {form.tipo === "aditivo" && <>
              <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="ct-pai">Contrato / ata original</label>
                <select id="ct-pai" className="input" value={form.pai_id} onChange={(e) => { const c = contratosPai.find((x) => x.id === e.target.value); setForm({ ...form, pai_id: e.target.value, ...(c ? { orgao: c.orgao, municipio: c.municipio || "", pregao: c.pregao || "", processo_id: c.processo_id || "" } : {}) }); }}>
                  <option value="">Escolha…</option>
                  {contratosPai.map((c) => <option key={c.id} value={c.id}>{TIPOS_CONTRATO[c.tipo]} {c.numero || "s/ nº"} · {c.orgao}</option>)}
                </select></div>
              <div className="field"><label htmlFor="ct-adt">O que o aditivo muda</label>
                <select id="ct-adt" className="input" value={form.aditivo_tipo} onChange={(e) => setForm({ ...form, aditivo_tipo: e.target.value })}>
                  {Object.entries(TIPOS_ADITIVO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select></div>
            </>}
            <div className="field"><label htmlFor="ct-num">Número</label><input id="ct-num" className="input" value={form.numero} onChange={(e) => setForm({ ...form, numero: e.target.value })} placeholder={form.tipo === "aditivo" ? "Ex.: 1º Termo Aditivo" : "Ex.: 045/2026"} /></div>
            {form.tipo !== "aditivo" && (
              <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="ct-proc">Processo no LicitaPro (opcional)</label>
                <select id="ct-proc" className="input" value={form.processo_id} onChange={(e) => escolherProcesso(e.target.value)}>
                  <option value="">Sem vínculo</option>
                  {(procs || []).slice().sort((a, b) => `${a.orgao}`.localeCompare(`${b.orgao}`)).map((p) => <option key={p.id} value={p.id}>{p.orgao}{p.numero ? ` · ${p.numero}` : ""}{p.municipio ? ` (${p.municipio})` : ""}</option>)}
                </select></div>
            )}
            <div className="field"><label htmlFor="ct-org">Órgão</label><input id="ct-org" className="input" value={form.orgao} onChange={(e) => setForm({ ...form, orgao: e.target.value })} placeholder="Ex.: Prefeitura de Januária" list="ct-orgaos" />
              <datalist id="ct-orgaos">{[...new Set((procs || []).map((p) => p.orgao).filter(Boolean))].map((o) => <option key={o} value={o} />)}</datalist></div>
            <div className="field"><label htmlFor="ct-mun">Município</label><input id="ct-mun" className="input" value={form.municipio} onChange={(e) => setForm({ ...form, municipio: e.target.value })} /></div>
            <div className="field"><label htmlFor="ct-preg">Pregão / processo nº</label><input id="ct-preg" className="input" value={form.pregao} onChange={(e) => setForm({ ...form, pregao: e.target.value })} placeholder="Ex.: PE 039/2026" /></div>
            <div className="field"><label htmlFor="ct-ass">Data de assinatura</label><input id="ct-ass" type="date" className="input" value={form.data_assinatura} onChange={(e) => setForm({ ...form, data_assinatura: e.target.value, vigencia_inicio: form.vigencia_inicio || e.target.value })} /></div>
            <div className="field"><label htmlFor="ct-vi">Vigência: início</label><input id="ct-vi" type="date" className="input" value={form.vigencia_inicio} onChange={(e) => setForm({ ...form, vigencia_inicio: e.target.value })} /></div>
            <div className="field"><label htmlFor="ct-vf">{form.tipo === "aditivo" ? "Nova vigência: fim" : "Vigência: fim"}</label><input id="ct-vf" type="date" className="input" value={form.vigencia_fim} onChange={(e) => setForm({ ...form, vigencia_fim: e.target.value })} /></div>
            <div className="field"><label htmlFor="ct-val">{form.tipo === "aditivo" ? "Valor acrescido (negativo se supressão)" : "Valor total"}</label><input id="ct-val" className="input num" inputMode="decimal" value={form.valor} onChange={(e) => setForm({ ...form, valor: e.target.value })} placeholder="0,00" /></div>
            <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="ct-obj">Objeto / resumo</label><input id="ct-obj" className="input" value={form.objeto} onChange={(e) => setForm({ ...form, objeto: e.target.value })} /></div>
            <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="ct-link">Link do documento (Drive, e-mail, portal)</label><input id="ct-link" className="input" value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} placeholder="https://…" /></div>
            <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="ct-obs">Observação</label><input id="ct-obs" className="input" value={form.obs} onChange={(e) => setForm({ ...form, obs: e.target.value })} /></div>
          </div>
          {form.processo_id && ["ata", "contrato"].includes(form.tipo) && (
            <label className="toggle"><input type="checkbox" checked={form.aplicar} onChange={(e) => setForm({ ...form, aplicar: e.target.checked })} />Levar o número e a vigência para os itens ganhos deste processo</label>
          )}
          <button className="btn" style={{ alignSelf: "flex-start" }} disabled={busy}>{busy ? <span className="spin" /> : null}{form.id ? "Salvar alterações" : "Lançar"}</button>
        </form>
      )}

      {!!docsSoltos.length && (
        <details className="card">
          <summary style={{ cursor: "pointer" }}><b>📁 {processoId ? "Outros documentos deste processo" : "Documentos sem processo no LicitaPro"} ({docsSoltos.length})</b>{!processoId && <span className="hint"> · cadastre o processo e o contrato, depois ligue o documento</span>}</summary>
          <div className="stack" style={{ gap: 8, marginTop: 10 }}>
            {docsSoltos.map((d) => (
              <div key={d.id} className="row-inline" style={{ flexWrap: "wrap", gap: 8 }}>
                <LinhaDoc d={d} {...acoesDocs} />
                {pode && contratosPai.length > 0 && (
                  <select className="input" style={{ maxWidth: 320 }} value="" aria-label={`Ligar ${d.nome_arquivo} a um contrato`} onChange={async (e) => {
                    const c = contratosPai.find((k) => k.id === e.target.value);
                    if (!c) return;
                    const { error } = await sb.from("contrato_documentos").update({ contrato_id: c.id, processo_id: c.processo_id || null }).eq("id", d.id);
                    if (error) return notify(errMsg(error));
                    notify("Documento ligado ao contrato"); carregarDocs();
                  }}>
                    <option value="">Ligar a um contrato ou ata…</option>
                    {contratosPai.map((c) => <option key={c.id} value={c.id}>{c.orgao} · {TIPOS_CONTRATO[c.tipo]} {c.numero || "s/ nº"}</option>)}
                  </select>
                )}
              </div>
            ))}
          </div>
        </details>
      )}

      {lista === null ? <div className="card empty">Carregando…</div> : !filtrados.length ? (
        <div className="card empty"><b>{vencidos && !daAba.length ? "Nenhum contrato vencido" : principais.length ? "Nada neste filtro" : "Nenhum contrato ou ata lançado ainda"}</b>{pode && !principais.length ? "Clique em “+ Lançar contrato / ata” para lançar o que chegou por e-mail ou foi publicado no diário oficial." : ""}</div>
      ) : (
        grupos.map((gr) => (
        <React.Fragment key={gr.ano || "unico"}>
        {gr.ano && <div className="row-inline" style={{ gap: 10, alignItems: "baseline" }}><h2 style={{ margin: 0 }}>{gr.ano}</h2><span className="hint">{gr.linhas.length} contrato(s) · {brl(gr.linhas.reduce((a, x) => a + x.valorTotal, 0))}</span></div>}
        <div className="card" style={{ padding: 0 }}>
          <div style={{ overflowX: "auto" }}>
            <table className="itab">
              <thead><tr><th>Tipo / número</th>{!processoId && <th>Órgão</th>}<th>Pregão</th><th>Assinatura</th><th>Vigência atual</th><th className="n">Itens</th><th className="n">Valor</th><th>Aditivos</th><th /></tr></thead>
              <tbody>
                {gr.linhas.map((x) => (
                  <React.Fragment key={x.c.id}>
                    <tr>
                      <td style={{ minWidth: 150 }}>{x.c.virtual ? <><b>Itens vencidos</b><div className="hint" style={{ color: "var(--amber)" }}>ata/contrato a lançar</div></> : <><b>{TIPOS_CONTRATO[x.c.tipo]}</b><div>{x.c.numero || "s/ nº"}</div>{x.c.fonte !== "manual" && <span className="tag">{x.c.fonte === "pncp" ? "PNCP" : "e-mail"}</span>}</>}</td>
                      {!processoId && <td style={{ minWidth: 180 }}>{x.c.orgao}{x.c.municipio ? <div className="hint">{x.c.municipio}</div> : null}{x.c.processo_id && <button type="button" className="linkbtn" style={{ fontSize: 12 }} onClick={() => abrir(x.c.processo_id)}>Abrir processo</button>}</td>}
                      <td>{x.c.pregao || "—"}</td>
                      <td>{dataBR(x.c.data_assinatura)}</td>
                      <td style={{ color: x.sit.cor, fontWeight: 600, whiteSpace: "nowrap" }}>{x.sit.txt}{x.fim !== x.c.vigencia_fim && x.fim && <div className="hint">prorrogada por aditivo</div>}</td>
                      <td className="n">{x.itens != null ? (processoId ? x.itens : <button type="button" className="linkbtn" onClick={() => abrir(x.c.processo_id)} title="Abrir o processo com os itens">{x.itens}</button>) : <span className="hint">—</span>}</td>
                      <td className="n">{x.valorTotal ? brl(x.valorTotal) : "—"}{x.valorDosItens && x.valorTotal ? <div className="hint">soma dos itens</div> : null}{x.aditivos.some((a) => a.valor) && <div className="hint">original {brl(x.c.valor)}</div>}</td>
                      <td>{x.aditivos.length ? <button type="button" className="linkbtn" onClick={() => setAberto(aberto === x.c.id ? null : x.c.id)}>{aberto === x.c.id ? "▾" : "▸"} {x.aditivos.length} aditivo(s)</button> : <span className="hint">—</span>}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <DocsContrato c={x.c} docs={docsDe(x.c)} {...acoesDocs} />
                        {x.c.link && <a href={x.c.link} target="_blank" rel="noopener noreferrer" className="linkbtn" style={{ fontSize: 12, marginRight: 8 }}>Link</a>}
                        {pode && x.c.virtual && <button type="button" className="linkbtn" style={{ fontSize: 12 }} onClick={() => { const p = procDe(x.c.processo_id); setForm({ ...VAZIO, processo_id: x.c.processo_id, orgao: x.c.orgao || "", municipio: x.c.municipio || "", pregao: x.c.pregao || "", objeto: (p && p.objeto) || "", vigencia_inicio: x.c.vigencia_inicio || "", vigencia_fim: x.c.vigencia_fim || "" }); try { window.scrollTo(0, 0); } catch (e) {} }}>+ Informar ata/contrato</button>}
                        {pode && !x.c.virtual && <>
                          <button type="button" className="linkbtn" style={{ fontSize: 12, marginRight: 8 }} onClick={() => aditivoDe(x)}>+ Aditivo</button>
                          <button type="button" className="linkbtn" style={{ fontSize: 12, marginRight: 8 }} onClick={() => editar(x.c)}>Editar</button>
                          <ConfirmarApagar onConfirm={() => apagar(x.c)} />
                        </>}
                      </td>
                    </tr>
                    {(aberto === x.c.id || processoId) && x.aditivos.map((a) => (
                      <tr key={a.id} style={{ background: "var(--surface-2, #f6f8fa)" }}>
                        <td style={{ paddingLeft: 24 }}>↳ {a.numero || "Aditivo"}<div className="hint">{TIPOS_ADITIVO[a.aditivo_tipo] || "Aditivo"}</div></td>
                        {!processoId && <td className="hint">{a.objeto || a.obs || ""}</td>}
                        <td />
                        <td>{dataBR(a.data_assinatura)}</td>
                        <td>{a.vigencia_fim ? `até ${dataBR(a.vigencia_fim)}` : "—"}</td>
                        <td className="n">{a.valor != null ? brl(a.valor) : "—"}</td>
                        <td />
                        <td style={{ whiteSpace: "nowrap" }}>
                          <DocsContrato c={a} docs={docsDe(a)} {...acoesDocs} />
                          {a.link && <a href={a.link} target="_blank" rel="noopener noreferrer" className="linkbtn" style={{ fontSize: 12, marginRight: 8 }}>Link</a>}
                          {pode && <><button type="button" className="linkbtn" style={{ fontSize: 12, marginRight: 8 }} onClick={() => editar(a)}>Editar</button><ConfirmarApagar onConfirm={() => apagar(a)} /></>}
                        </td>
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        </React.Fragment>
        ))
      )}
    </div>
  );
}

function ConfirmarApagar({ onConfirm }) {
  const [c, setC] = useState(false);
  useEffect(() => { if (!c) return; const t = setTimeout(() => setC(false), 4000); return () => clearTimeout(t); }, [c]);
  return c ? <button type="button" className="linkbtn" style={{ fontSize: 12, color: "var(--red)" }} onClick={() => { setC(false); onConfirm(); }}>Apagar mesmo?</button>
    : <button type="button" className="linkbtn" style={{ fontSize: 12, color: "var(--red)" }} onClick={() => setC(true)}>Apagar</button>;
}

/** Abre o PDF por um link que vale 10 minutos (o arquivo é privado). */
async function verDoc(d, notify) {
  const j = window.open("", "_blank");
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(d.caminho, 600);
  if (error || !data) { if (j) j.close(); return notify(`Não consegui abrir o documento: ${errMsg(error)}`); }
  if (j) { j.opener = null; j.location = data.signedUrl; } else window.location.href = data.signedUrl;
}

/** Um PDF guardado: abrir e apagar. */
function LinhaDoc({ d, ctx, recarregar }) {
  const apagar = async () => {
    const { error } = await sb.storage.from(BUCKET).remove([d.caminho]);
    if (error) return ctx.notify(errMsg(error));
    const r = await sb.from("contrato_documentos").delete().eq("id", d.id);
    if (r.error) return ctx.notify(errMsg(r.error));
    ctx.notify("Documento apagado"); recarregar();
  };
  return (
    <span style={{ whiteSpace: "normal" }}>
      <button type="button" className="linkbtn" onClick={() => verDoc(d, ctx.notify)} title={d.obs || "Abrir o documento"}>📄 {d.nome_arquivo}</button>
      {d.obs ? <span className="hint"> {d.obs}</span> : null}{" "}
      {ctx.pode && <ConfirmarApagar onConfirm={apagar} />}
    </span>
  );
}

/** Documentos de um contrato/ata/aditivo: "📄 2 PDFs" abre a lista; 📎 anexa PDF, foto ou Word. */
function DocsContrato({ c, docs, ctx, recarregar }) {
  const [abre, setAbre] = useState(false);
  const [busy, setBusy] = useState(false);
  const { pode, notify, email, conta } = ctx;
  const anexar = async (arquivos) => {
    const lista = [...arquivos];
    if (!lista.length) return;
    setBusy(true);
    let ok = 0;
    try {
      const { data: contaId, error: e0 } = conta && conta.id ? { data: conta.id } : await sb.rpc("minha_conta");
      if (e0 || !contaId) { notify(errMsg(e0) || "Não consegui identificar a empresa."); return; }
      for (const f of lista) {
        if (!/\.(pdf|jpe?g|png|docx?)$/i.test(f.name)) { notify(`${f.name}: envie PDF, foto ou Word.`); continue; }
        if (f.size > 50 * 1024 * 1024) { notify(`${f.name}: maior que 50 MB.`); continue; }
        const limpo = f.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]/g, "_").slice(-90);
        const caminho = `${contaId}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${limpo}`;
        const up = await sb.storage.from(BUCKET).upload(caminho, f, { contentType: f.type || undefined, upsert: false });
        if (up.error) { notify(`${f.name}: ${errMsg(up.error)}`); continue; }
        const { error } = await sb.from("contrato_documentos").insert({ contrato_id: c.virtual ? null : c.id, processo_id: c.processo_id || null, caminho, nome_arquivo: f.name, bytes: f.size, enviado_por: email });
        if (error) { await sb.storage.from(BUCKET).remove([caminho]); notify(errMsg(error)); continue; }
        ok++;
      }
    } finally {
      setBusy(false);
      if (ok) { notify(`${ok} documento(s) guardado(s)`); recarregar(); }
    }
  };
  return (
    <div style={{ marginBottom: 4 }}>
      {docs.length === 1 && !abre ? <button type="button" className="linkbtn" style={{ fontSize: 12, marginRight: 8 }} title={docs[0].nome_arquivo} onClick={() => verDoc(docs[0], notify)}>📄 Ver PDF</button> : null}
      {docs.length > 1 || (docs.length === 1 && pode) ? <button type="button" className="linkbtn" style={{ fontSize: 12, marginRight: 8 }} aria-expanded={abre} onClick={() => setAbre(!abre)}>{abre ? "▾" : "▸"} {docs.length === 1 ? "" : `${docs.length} documentos`}</button> : null}
      {pode && <label className="linkbtn" style={{ fontSize: 12, cursor: "pointer" }}>{busy ? "Enviando…" : "📎 Anexar"}<input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" disabled={busy} style={{ display: "none" }} onChange={(e) => { const fs = [...e.target.files]; e.target.value = ""; anexar(fs); }} /></label>}
      {abre && <div className="stack" style={{ gap: 4, maxWidth: 320, margin: "4px 0" }}>{docs.map((d) => <LinhaDoc key={d.id} d={d} ctx={ctx} recarregar={recarregar} />)}</div>}
    </div>
  );
}
