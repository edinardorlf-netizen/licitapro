// =====================================================================
// LicitaPro · Orçamentos → 🎯 Prospecção (05/12/2026, pedido do dono): clientes do setor privado.
// Funil (Novo → Contatado → Interessado → Orçamento → Cliente / Perdido), histórico de contatos,
// próximo retorno com data, dados pelo CNPJ (BrasilAPI, dados públicos da Receita), WhatsApp,
// "Virar cliente" (cria em clientes) e "Fazer orçamento". Tabela prospects (área orcamentos).
// =====================================================================
import React, { useState, useEffect, useMemo } from "react";
import { sb, brl, errMsg, fmtData, parseNum, fmtIn } from "./util.js";
import { todas } from "./dados.js";

export const ETAPAS_P = [
  { id: "novo", nome: "Novo", cor: "var(--muted)" },
  { id: "contatado", nome: "Contatado", cor: "var(--accent)" },
  { id: "interessado", nome: "Interessado", cor: "var(--amber)" },
  { id: "orcamento", nome: "Orçamento enviado", cor: "#7C3AED" },
  { id: "cliente", nome: "Virou cliente", cor: "var(--green)" },
  { id: "perdido", nome: "Perdido", cor: "var(--red)" },
];
const ATIVAS_P = ["novo", "contatado", "interessado", "orcamento"];
const etapaP = (id) => ETAPAS_P.find((e) => e.id === id) || ETAPAS_P[0];
export const SEGMENTOS = ["Clínica médica", "Clínica odontológica", "Hospital", "Farmácia / drogaria", "Laboratório", "Clínica veterinária", "Casa de repouso (ILPI)", "Home care", "Estética / beleza", "Empresa (saúde ocupacional)", "Distribuidora / revenda", "Outro"];
const TIPOS_CONTATO = ["📞 Ligação", "💬 WhatsApp", "✉ E-mail", "🚗 Visita", "📝 Anotação"];
const ORIGENS = ["Indicação", "Google / internet", "Instagram", "Visita na rua", "Cliente antigo", "Lista comprada", "Outro"];

const hoje = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const soDig = (s) => String(s || "").replace(/\D/g, "");
const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const fmtCnpj = (s) => { const d = soDig(s); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : s || ""; };
const linkZap = (n) => { let d = soDig(n); if (!d) return null; if (d.length <= 11) d = "55" + d; return `https://wa.me/${d}`; };
const normal = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

/** Segmento provável pelo CNAE principal */
export function segmentoPorCnae(cnae) {
  const c = soDig(cnae);
  if (c.startsWith("8630504")) return "Clínica odontológica";
  if (c.startsWith("8610")) return "Hospital";
  if (c.startsWith("4771")) return "Farmácia / drogaria";
  if (c.startsWith("8640")) return "Laboratório";
  if (c.startsWith("7500")) return "Clínica veterinária";
  if (c.startsWith("8711") || c.startsWith("8730")) return "Casa de repouso (ILPI)";
  if (c.startsWith("8712")) return "Home care";
  if (c.startsWith("9602")) return "Estética / beleza";
  if (c.startsWith("4644") || c.startsWith("4645") || c.startsWith("4646")) return "Distribuidora / revenda";
  if (c.startsWith("863") || c.startsWith("865") || c.startsWith("866")) return "Clínica médica";
  return "";
}

/** Dados públicos do CNPJ (Receita Federal, via BrasilAPI) */
export async function buscarCnpj(cnpj) {
  const d = soDig(cnpj);
  if (d.length !== 14) throw new Error("CNPJ precisa ter 14 números.");
  const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${d}`);
  if (r.status === 404) throw new Error("CNPJ não encontrado na Receita.");
  if (!r.ok) throw new Error("Não consegui consultar o CNPJ agora. Tente de novo em instantes.");
  const j = await r.json();
  const tel = soDig(j.ddd_telefone_1);
  return {
    cnpj: fmtCnpj(d),
    nome: j.razao_social || "",
    fantasia: j.nome_fantasia || "",
    cidade: j.municipio || "",
    uf: j.uf || "",
    endereco: [j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(" ") + (j.numero ? `, ${j.numero}` : "") + (j.bairro ? ` - ${j.bairro}` : "") + (j.cep ? ` · CEP ${j.cep}` : ""),
    telefone: tel ? `(${tel.slice(0, 2)}) ${tel.slice(2)}` : "",
    email: (j.email || "").toLowerCase(),
    segmento: segmentoPorCnae(j.cnae_fiscal),
    atividade: j.cnae_fiscal_descricao || "",
    situacao: j.descricao_situacao_cadastral || "",
  };
}

const VAZIO = { nome: "", fantasia: "", cnpj: "", segmento: "", cidade: "", uf: "MG", endereco: "", telefone: "", whatsapp: "", email: "", contato_nome: "", contato_cargo: "", origem: "", valor_estimado: "", proximo_em: "", proximo_o_que: "", responsavel: "", obs: "" };
const CAMPOS = Object.keys(VAZIO);

export default function Prospeccao({ ctx, pode, clientes, onClientes, onOrcamento }) {
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState("");
  const [ver, setVer] = useState("funil");
  const [q, setQ] = useState("");
  const [fSeg, setFSeg] = useState("");
  const [fCid, setFCid] = useState("");
  const [fEtapa, setFEtapa] = useState("ativos");
  const [form, setForm] = useState(null);
  const [aberto, setAberto] = useState(null);

  const carregar = async () => {
    try { setLista(await todas(() => sb.from("prospects").select("*").order("alterado_em", { ascending: false }))); setErro(""); }
    catch (e) { setErro(errMsg(e)); setLista((x) => x || []); }
  };
  useEffect(() => { carregar(); }, []);

  const h = hoje();
  const cidades = useMemo(() => [...new Set((lista || []).map((p) => p.cidade).filter(Boolean))].sort(), [lista]);
  const bate = (p) => (!fSeg || p.segmento === fSeg) && (!fCid || p.cidade === fCid)
    && (!q || normal(`${p.nome} ${p.fantasia} ${p.cnpj} ${p.contato_nome} ${p.cidade} ${p.telefone}`).includes(normal(q)));
  const doFunil = (lista || []).filter(bate);
  const filtrada = useMemo(() => (lista || []).filter((p) => {
    if (fEtapa === "ativos" && !ATIVAS_P.includes(p.etapa)) return false;
    if (fEtapa === "retorno" && !(ATIVAS_P.includes(p.etapa) && p.proximo_em && p.proximo_em <= h)) return false;
    if (!["ativos", "retorno", ""].includes(fEtapa) && p.etapa !== fEtapa) return false;
    if (fSeg && p.segmento !== fSeg) return false;
    if (fCid && p.cidade !== fCid) return false;
    if (q && !normal(`${p.nome} ${p.fantasia} ${p.cnpj} ${p.contato_nome} ${p.cidade} ${p.telefone}`).includes(normal(q))) return false;
    return true;
  }), [lista, fEtapa, fSeg, fCid, q, h]);

  const salvar = async (patch, id) => {
    const { data, error } = await sb.from("prospects").update({ ...patch, alterado_em: new Date().toISOString() }).eq("id", id).select().single();
    if (error) { ctx.notify(errMsg(error)); return null; }
    setLista((l) => l.map((x) => (x.id === id ? data : x)));
    return data;
  };

  if (!lista) return <div className="card empty">Carregando…</div>;
  const ativos = lista.filter((p) => ATIVAS_P.includes(p.etapa));
  const atrasados = ativos.filter((p) => p.proximo_em && p.proximo_em < h);
  const paraHoje = ativos.filter((p) => p.proximo_em === h);
  const fechados = lista.filter((p) => p.etapa === "cliente").length;
  const perdidos = lista.filter((p) => p.etapa === "perdido").length;
  const conv = fechados + perdidos ? fechados / (fechados + perdidos) : null;
  const potencial = ativos.reduce((s, p) => s + Number(p.valor_estimado || 0), 0);
  const p = aberto && lista.find((x) => x.id === aberto);

  return (
    <div className="stack" style={{ gap: 12 }}>
      {erro && <div className="alerta-lance ruim">{erro}</div>}
      <div className="grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 10 }}>
        <div className="card kpi"><small>Em prospecção</small><b>{ativos.length}</b><small>{brl(potencial)} de potencial/mês</small></div>
        <div className="card kpi" style={{ cursor: "pointer" }} onClick={() => { setFEtapa("retorno"); setVer("lista"); }}><small>Retornos para hoje</small><b style={{ color: paraHoje.length ? "var(--amber)" : undefined }}>{paraHoje.length}</b><small>clique para ver</small></div>
        <div className="card kpi" style={{ cursor: "pointer" }} onClick={() => { setFEtapa("retorno"); setVer("lista"); }}><small>Retornos atrasados</small><b style={{ color: atrasados.length ? "var(--red)" : undefined }}>{atrasados.length}</b><small>{atrasados.length ? "ligue hoje" : "tudo em dia"}</small></div>
        <div className="card kpi"><small>Viraram clientes</small><b style={{ color: "var(--green)" }}>{fechados}</b><small>{conv == null ? "—" : `${Math.round(conv * 100)}% dos que fecharam ou perderam`}</small></div>
      </div>

      <div className="card stack" style={{ gap: 10 }}>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          <div className="seg">{[["funil", "🗂 Funil"], ["lista", "📋 Lista"]].map(([k, t]) => <button key={k} type="button" className={ver === k ? "on" : ""} onClick={() => setVer(k)}>{t}</button>)}</div>
          <input className="input" style={{ flex: "1 1 200px" }} placeholder="Procurar nome, CNPJ, contato, cidade" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input" style={{ flex: "0 1 190px" }} value={fSeg} onChange={(e) => setFSeg(e.target.value)} aria-label="Segmento"><option value="">Todos os segmentos</option>{SEGMENTOS.map((s) => <option key={s}>{s}</option>)}</select>
          <select className="input" style={{ flex: "0 1 170px" }} value={fCid} onChange={(e) => setFCid(e.target.value)} aria-label="Cidade"><option value="">Todas as cidades</option>{cidades.map((s) => <option key={s}>{s}</option>)}</select>
          {ver === "lista" && <select className="input" style={{ flex: "0 1 170px" }} value={fEtapa} onChange={(e) => setFEtapa(e.target.value)} aria-label="Etapa">
            <option value="ativos">Em prospecção</option><option value="retorno">Retorno hoje/atrasado</option><option value="">Todos</option>{ETAPAS_P.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
          </select>}
          {pode && <button className="btn sm" onClick={() => setForm({ ...VAZIO, responsavel: quem(ctx.email) || "" })}>+ Nova empresa</button>}
        </div>
        {lista.length === 0 && <p className="hint">Nenhuma empresa ainda. Clique em “+ Nova empresa”, digite o CNPJ e use “Buscar pelo CNPJ” para preencher os dados da Receita. Bons alvos: clínicas, consultórios odontológicos, casas de repouso, home care, laboratórios, veterinárias e empresas com ambulatório.</p>}
      </div>

      {form && <FormProspect ctx={ctx} f={form} setF={setForm} lista={lista} onSalvo={(d) => { setForm(null); carregar(); if (d) setAberto(d.id); }} />}

      {p && <Detalhe key={p.id} ctx={ctx} pode={pode} p={p} h={h} clientes={clientes} salvar={salvar} onFechar={() => setAberto(null)}
        onEditar={() => { setForm({ ...VAZIO, ...Object.fromEntries(CAMPOS.map((k) => [k, p[k] == null ? "" : k === "valor_estimado" ? fmtIn(p[k]) : p[k]])), id: p.id }); setAberto(null); }}
        onApagar={async () => { if (!confirm(`Apagar ${p.fantasia || p.nome} da prospecção?`)) return; const { error } = await sb.from("prospects").delete().eq("id", p.id); if (error) return ctx.notify(errMsg(error)); setAberto(null); carregar(); }}
        onClientes={onClientes} onOrcamento={onOrcamento} />}

      {ver === "funil" ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 10, alignItems: "start" }}>
          {ETAPAS_P.map((e) => {
            const itens = doFunil.filter((x) => x.etapa === e.id)
              .sort((a, b) => (a.proximo_em || "9999").localeCompare(b.proximo_em || "9999"));
            return (
              <div key={e.id} className="card stack" style={{ gap: 6, padding: 10, borderTop: `3px solid ${e.cor}` }}>
                <b style={{ fontSize: 13 }}>{e.nome} <span className="hint">({itens.length})</span></b>
                {itens.slice(0, 40).map((x) => <Cartao key={x.id} p={x} h={h} onClick={() => setAberto(x.id)} />)}
                {itens.length > 40 && <span className="hint">+{itens.length - 40} — use a Lista</span>}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card" style={{ overflowX: "auto" }}>
          <table className="itab">
            <thead><tr><th>Empresa</th><th>Segmento</th><th>Cidade</th><th>Contato</th><th>Etapa</th><th>Próximo retorno</th><th>Potencial/mês</th></tr></thead>
            <tbody>{filtrada.map((x) => (
              <tr key={x.id} style={{ cursor: "pointer" }} onClick={() => setAberto(x.id)}>
                <td><b>{x.fantasia || x.nome}</b>{x.fantasia && <div className="hint">{x.nome}</div>}</td>
                <td>{x.segmento || "—"}</td><td>{[x.cidade, x.uf].filter(Boolean).join("/") || "—"}</td>
                <td>{x.contato_nome || "—"}<div className="hint">{x.whatsapp || x.telefone || ""}</div></td>
                <td><span className="tag" style={{ color: etapaP(x.etapa).cor, border: `1px solid ${etapaP(x.etapa).cor}`, background: "transparent" }}>{etapaP(x.etapa).nome}</span></td>
                <td><Retorno p={x} h={h} /></td>
                <td>{x.valor_estimado ? brl(x.valor_estimado) : "—"}</td>
              </tr>
            ))}{filtrada.length === 0 && <tr><td colSpan={7} className="hint">Nada com esses filtros.</td></tr>}</tbody>
          </table>
        </div>
      )}

    </div>
  );
}

function Retorno({ p, h }) {
  if (!p.proximo_em || !ATIVAS_P.includes(p.etapa)) return <span className="hint">—</span>;
  const cor = p.proximo_em < h ? "var(--red)" : p.proximo_em === h ? "var(--amber)" : "var(--ink-2)";
  return <span style={{ color: cor, fontWeight: p.proximo_em <= h ? 700 : 400 }}>{p.proximo_em < h ? "⚠ " : ""}{fmtData(p.proximo_em + "T12:00:00")}{p.proximo_o_que ? <div className="hint">{p.proximo_o_que}</div> : null}</span>;
}

function Cartao({ p, h, onClick }) {
  return (
    <button type="button" onClick={onClick} className="stack" style={{ gap: 2, textAlign: "left", padding: 8, border: "1px solid var(--line-2)", borderRadius: 8, background: "var(--card, #fff)", cursor: "pointer" }}>
      <b style={{ fontSize: 13 }}>{p.fantasia || p.nome}</b>
      <span className="hint">{[p.segmento, p.cidade].filter(Boolean).join(" · ") || "—"}</span>
      {p.valor_estimado ? <span className="hint">{brl(p.valor_estimado)}/mês</span> : null}
      <Retorno p={p} h={h} />
    </button>
  );
}

function FormProspect({ ctx, f, setF, lista, onSalvo }) {
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState("");
  const set = (k, v) => setF({ ...f, [k]: v });
  const dup = soDig(f.cnpj).length === 14 && lista.find((x) => x.id !== f.id && soDig(x.cnpj) === soDig(f.cnpj));
  const buscar = async () => {
    setBusy(true); setInfo("");
    try {
      const d = await buscarCnpj(f.cnpj);
      setF({ ...f, ...Object.fromEntries(Object.entries(d).filter(([k, v]) => v && k in VAZIO && (["cnpj", "nome", "fantasia", "cidade", "uf", "endereco"].includes(k) || !f[k]))) });
      setInfo([d.atividade && `Atividade: ${d.atividade}`, d.situacao && `Situação na Receita: ${d.situacao}`].filter(Boolean).join(" · "));
    } catch (e) { setInfo("⚠ " + errMsg(e)); }
    setBusy(false);
  };
  const salvar = async () => {
    if (!String(f.nome).trim()) return ctx.notify("Informe o nome da empresa.");
    if (dup) return ctx.notify(`Esse CNPJ já está na prospecção: ${dup.fantasia || dup.nome}.`);
    setBusy(true);
    const dados = Object.fromEntries(CAMPOS.map((k) => [k, String(f[k] ?? "").trim() || null]));
    dados.valor_estimado = parseNum(f.valor_estimado);
    if (dados.cnpj) dados.cnpj = fmtCnpj(dados.cnpj);
    const r = f.id
      ? await sb.from("prospects").update({ ...dados, alterado_em: new Date().toISOString() }).eq("id", f.id).select().single()
      : await sb.from("prospects").insert({ ...dados, criado_por: quem(ctx.email), historico: [] }).select().single();
    setBusy(false);
    if (r.error) return ctx.notify(errMsg(r.error));
    ctx.notify(f.id ? "Empresa atualizada" : "Empresa cadastrada na prospecção");
    onSalvo(r.data);
  };
  const campo = (k, rot, flex = "1 1 200px", el) => (
    <label key={k} className="stack" style={{ gap: 2, flex }}><span className="hint">{rot}</span>{el || <input className="input" value={f[k] || ""} onChange={(e) => set(k, e.target.value)} />}</label>
  );
  return (
    <div className="card stack" style={{ gap: 10, border: "2px solid var(--accent)" }}>
      <b>{f.id ? "Editar empresa" : "Nova empresa para prospectar"}</b>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        {campo("cnpj", "CNPJ", "1 1 200px")}
        <button className="btn ghost sm" onClick={buscar} disabled={busy || soDig(f.cnpj).length !== 14}>🔎 Buscar pelo CNPJ</button>
        {info && <span className="hint" style={{ flex: "1 1 100%" }}>{info}</span>}
        {dup && <span style={{ color: "var(--red)", flex: "1 1 100%" }}>Esse CNPJ já está cadastrado: {dup.fantasia || dup.nome} ({etapaP(dup.etapa).nome}).</span>}
      </div>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        {campo("nome", "Razão social / nome *", "2 1 280px")}
        {campo("fantasia", "Nome fantasia", "1 1 200px")}
        {campo("segmento", "Segmento", "1 1 200px", <select className="input" value={f.segmento || ""} onChange={(e) => set("segmento", e.target.value)}><option value="">—</option>{SEGMENTOS.map((s) => <option key={s}>{s}</option>)}</select>)}
      </div>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        {campo("cidade", "Cidade", "1 1 160px")}{campo("uf", "UF", "0 1 70px")}{campo("endereco", "Endereço", "3 1 300px")}
      </div>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        {campo("contato_nome", "Com quem falar", "1 1 180px")}{campo("contato_cargo", "Cargo (compras, dono, dentista…)", "1 1 180px")}
        {campo("telefone", "Telefone", "1 1 140px")}{campo("whatsapp", "WhatsApp", "1 1 140px")}{campo("email", "E-mail", "1 1 200px")}
      </div>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        {campo("origem", "Como achamos", "1 1 160px", <select className="input" value={f.origem || ""} onChange={(e) => set("origem", e.target.value)}><option value="">—</option>{ORIGENS.map((s) => <option key={s}>{s}</option>)}</select>)}
        {campo("valor_estimado", "Potencial de compra por mês (R$)", "1 1 170px")}
        {campo("responsavel", "Responsável", "1 1 140px")}
        {campo("proximo_em", "Próximo retorno", "1 1 150px", <input type="date" className="input" value={f.proximo_em || ""} onChange={(e) => set("proximo_em", e.target.value)} />)}
        {campo("proximo_o_que", "O que fazer no retorno", "2 1 220px")}
      </div>
      {campo("obs", "Observações (o que compram, de quem compram hoje, volume…)", "1 1 100%")}
      <div className="row-inline" style={{ gap: 8 }}><button className="btn sm" onClick={salvar} disabled={busy}>Salvar</button><button className="btn ghost sm" onClick={() => setF(null)}>Cancelar</button></div>
    </div>
  );
}

function Detalhe({ ctx, pode, p, h, clientes, salvar, onFechar, onEditar, onApagar, onClientes, onOrcamento }) {
  const [tipo, setTipo] = useState(TIPOS_CONTATO[0]);
  const [resumo, setResumo] = useState("");
  const [prox, setProx] = useState("");
  const [proxQue, setProxQue] = useState("");
  const [busy, setBusy] = useState(false);
  const zap = linkZap(p.whatsapp || p.telefone);
  const cliente = p.cliente_id && clientes.find((c) => c.id === p.cliente_id);
  const hist = [...(p.historico || [])].reverse();
  const caixa = React.useRef(null);
  useEffect(() => { if (caixa.current) caixa.current.scrollIntoView({ behavior: "smooth", block: "start" }); }, []);

  const registrar = async () => {
    if (!resumo.trim()) return ctx.notify("Escreva o que foi conversado.");
    setBusy(true);
    const novo = { em: new Date().toISOString(), tipo, resumo: resumo.trim(), por: quem(ctx.email) };
    const patch = { historico: [...(p.historico || []), novo], proximo_em: prox || null, proximo_o_que: proxQue.trim() || null };
    if (p.etapa === "novo") patch.etapa = "contatado";
    const d = await salvar(patch, p.id);
    setBusy(false);
    if (d) { setResumo(""); setProx(""); setProxQue(""); ctx.notify("Contato registrado"); }
  };
  const mudarEtapa = async (etapa) => {
    const patch = { etapa };
    if (etapa === "perdido") { const m = prompt("Por que perdemos? (preço, já tem fornecedor, sem interesse…)"); if (m === null) return; patch.motivo_perda = m || null; patch.proximo_em = null; }
    patch.historico = [...(p.historico || []), { em: new Date().toISOString(), tipo: "🔀 Etapa", resumo: `Etapa: ${etapaP(p.etapa).nome} → ${etapaP(etapa).nome}${patch.motivo_perda ? ` (${patch.motivo_perda})` : ""}`, por: quem(ctx.email) }];
    await salvar(patch, p.id);
  };
  const virarCliente = async () => {
    setBusy(true);
    let cli = clientes.find((c) => p.cnpj && soDig(c.cnpj_cpf) === soDig(p.cnpj));
    if (!cli) {
      const { data, error } = await sb.from("clientes").insert({
        nome: p.nome, cnpj_cpf: p.cnpj || null, endereco: [p.endereco, [p.cidade, p.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ") || null,
        telefone: p.whatsapp || p.telefone || null, email: p.email || null, obs: p.contato_nome ? `Contato: ${p.contato_nome}${p.contato_cargo ? ` (${p.contato_cargo})` : ""}` : null,
      }).select().single();
      if (error) { setBusy(false); return ctx.notify(errMsg(error)); }
      cli = data;
    }
    await salvar({ cliente_id: cli.id, etapa: p.etapa === "cliente" ? "cliente" : p.etapa === "orcamento" ? "orcamento" : "interessado", historico: [...(p.historico || []), { em: new Date().toISOString(), tipo: "👤 Cadastro", resumo: `Cadastrado em Clientes (código ${cli.codigo})`, por: quem(ctx.email) }] }, p.id);
    setBusy(false);
    await onClientes();
    ctx.notify(`Cadastrado em Clientes (código ${cli.codigo}).`);
    return cli;
  };
  const fazerOrcamento = async () => {
    const cli = cliente || (await virarCliente());
    if (!cli) return;
    if (p.etapa !== "cliente" && p.etapa !== "orcamento") await salvar({ etapa: "orcamento" }, p.id);
    onOrcamento(cli.id);
  };

  return (
    <div ref={caixa} className="card stack" style={{ gap: 12, border: `2px solid ${etapaP(p.etapa).cor}`, scrollMarginTop: 12 }}>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ flex: "1 1 300px" }}>
          <h3 style={{ margin: 0 }}>{p.fantasia || p.nome}</h3>
          <div className="hint">{[p.fantasia && p.nome, p.cnpj, p.segmento, [p.cidade, p.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ")}</div>
          {p.endereco && <div className="hint">{p.endereco}</div>}
          <div style={{ marginTop: 6 }}>{[p.contato_nome && `👤 ${p.contato_nome}${p.contato_cargo ? ` (${p.contato_cargo})` : ""}`, p.telefone && `📞 ${p.telefone}`, p.whatsapp && `💬 ${p.whatsapp}`, p.email && `✉ ${p.email}`].filter(Boolean).join(" · ") || <span className="hint">Sem contato cadastrado</span>}</div>
          {p.valor_estimado ? <div className="hint">Potencial: {brl(p.valor_estimado)}/mês · Origem: {p.origem || "—"} · Responsável: {p.responsavel || "—"}</div> : null}
          {p.obs && <div className="hint" style={{ whiteSpace: "pre-wrap" }}>📝 {p.obs}</div>}
          {p.motivo_perda && <div style={{ color: "var(--red)" }}>Perdido: {p.motivo_perda}</div>}
          {cliente && <div style={{ color: "var(--green)" }}>✓ Em Clientes: {cliente.codigo} · {cliente.nome}</div>}
        </div>
        <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
          {zap && <a className="btn ghost sm" href={zap} target="_blank" rel="noopener noreferrer">💬 WhatsApp</a>}
          {p.telefone && <a className="btn ghost sm" href={`tel:${soDig(p.telefone)}`}>📞 Ligar</a>}
          {p.email && <a className="btn ghost sm" href={`mailto:${p.email}`}>✉ E-mail</a>}
          {pode && <button className="btn ghost sm" onClick={onEditar}>Editar</button>}
          {pode && ctx.admin && <button className="btn ghost sm" onClick={onApagar}>Apagar</button>}
          <button className="btn ghost sm" onClick={onFechar}>Fechar ✕</button>
        </div>
      </div>

      {pode && <div className="row-inline" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <span className="hint">Etapa:</span>
        {ETAPAS_P.map((e) => <button key={e.id} type="button" className={`btn sm${p.etapa === e.id ? "" : " ghost"}`} style={p.etapa === e.id ? { background: e.cor, borderColor: e.cor } : { color: e.cor }} onClick={() => p.etapa !== e.id && mudarEtapa(e.id)}>{e.nome}</button>)}
        <span style={{ flex: 1 }} />
        {!cliente && <button className="btn ghost sm" onClick={virarCliente} disabled={busy}>👤 Cadastrar em Clientes</button>}
        <button className="btn sm" onClick={fazerOrcamento} disabled={busy}>🧾 Fazer orçamento</button>
      </div>}

      {pode && ATIVAS_P.includes(p.etapa) && (
        <div className="stack" style={{ gap: 8, padding: 10, background: "var(--line)", borderRadius: 8 }}>
          <b style={{ fontSize: 13 }}>Registrar contato</b>
          <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
            <select className="input" style={{ flex: "0 1 150px" }} value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Tipo de contato">{TIPOS_CONTATO.map((t) => <option key={t}>{t}</option>)}</select>
            <input className="input" style={{ flex: "1 1 300px" }} placeholder="O que foi conversado" value={resumo} onChange={(e) => setResumo(e.target.value)} />
          </div>
          <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span className="hint">Próximo retorno</span>
            <input type="date" className="input" style={{ flex: "0 1 160px" }} value={prox} onChange={(e) => setProx(e.target.value)} aria-label="Próximo retorno" />
            {[["+2 dias", 2], ["+1 semana", 7], ["+15 dias", 15], ["+1 mês", 30]].map(([t, d]) => <button key={t} type="button" className="btn ghost sm" onClick={() => { const x = new Date(h + "T12:00:00"); x.setDate(x.getDate() + d); setProx(x.toISOString().slice(0, 10)); }}>{t}</button>)}
            <input className="input" style={{ flex: "1 1 200px" }} placeholder="O que fazer (mandar tabela, visitar…)" value={proxQue} onChange={(e) => setProxQue(e.target.value)} />
            <button className="btn sm" onClick={registrar} disabled={busy}>Registrar</button>
          </div>
          {p.proximo_em && <span className="hint">Retorno marcado: <Retorno p={p} h={h} /> (registrar um contato sem data apaga o retorno)</span>}
        </div>
      )}

      <div className="stack" style={{ gap: 4 }}>
        <b style={{ fontSize: 13 }}>Histórico ({hist.length})</b>
        {hist.length === 0 && <span className="hint">Nenhum contato registrado ainda.</span>}
        {hist.map((x, i) => (
          <div key={i} style={{ padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
            <span className="hint">{new Date(x.em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })} · {x.tipo}{x.por ? ` · ${x.por}` : ""}</span>
            <div>{x.resumo}</div>
          </div>
        ))}
        <span className="hint">Cadastrado em {fmtData(p.criado_em)}{p.criado_por ? ` por ${p.criado_por}` : ""}.</span>
      </div>
    </div>
  );
}
