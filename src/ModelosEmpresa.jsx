// =====================================================================
// LicitaPro · Ajustes → Modelos da empresa
//
// Um lugar só para os modelos e padrões de cada empresa:
//  • proposta em Word (modelos_documentos; sem modelo próprio vale o inicial da Auraxis)
//  • planilha de cotação (coluna ANVISA e markups) e condições de pagamento do pedido de compra
//    (empresa_modelos.dados = { cotacao: { anvisa, markup: { padrao, minimo } }, compras: { condicoes: [] } })
// O administrador da empresa altera; os demais só veem.
// =====================================================================
import React, { useState, useEffect, useRef } from "react";
import { sb, errMsg, fmtData } from "./util.js";
import { carregarModelo, conferirModelo, bytesParaB64, baixarDocx, MARCADORES_OBRIGATORIOS } from "./propostaWord.js";
import { condicoesDaConta } from "./compras.js";

const pct = (v) => (v === null || v === undefined || v === "" ? "" : String(Math.round(Number(v) * 10000) / 100).replace(".", ","));
const dePct = (t) => { const s = String(t || "").replace("%", "").replace(",", ".").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) && n >= 0 && n < 10000 ? Math.round(n * 100) / 10000 : undefined; };

export default function ModelosEmpresa({ ctx }) {
  const { notify, modelos = {}, setModelos, empresas = [] } = ctx;
  const admin = ctx.papel === "admin" && !ctx.celular;
  const temCompras = ctx.modulo ? ctx.modulo("demandas") : true;
  const temOrc = ctx.modulo ? ctx.modulo("orcamentos") : true;
  const cot = modelos.cotacao || {};
  const inicial = () => ({ anvisa: !!cot.anvisa, padrao: pct(cot.markup && cot.markup.padrao), minimo: pct(cot.markup && cot.markup.minimo), condicoes: condicoesDaConta(modelos).join("\n") });
  const [f, setF] = useState(inicial);
  const [mudou, setMudou] = useState(false);
  const [busy, setBusy] = useState("");
  const [erro, setErro] = useState("");
  const [docs, setDocs] = useState(null); // modelos de proposta por empresa
  const inp = useRef(null), alvo = useRef(null);
  useEffect(() => { if (!mudou) setF(inicial()); }, [modelos]);

  const lerDocs = async () => {
    const { data, error } = await sb.from("modelos_documentos").select("empresa_id,nome,atualizado_em").eq("tipo", "proposta");
    setDocs(error ? [] : data || []);
  };
  useEffect(() => { lerDocs(); }, []);
  const muda = (k, v) => { setF((x) => ({ ...x, [k]: v })); setMudou(true); };

  const salvar = async () => {
    setErro("");
    const padrao = dePct(f.padrao), minimo = dePct(f.minimo);
    if (padrao === undefined || minimo === undefined) return setErro("Markup: digite só o número da porcentagem (ex.: 30) ou deixe vazio.");
    const dados = {
      ...modelos,
      cotacao: { ...cot, anvisa: !!f.anvisa, markup: { padrao, minimo } },
      compras: { ...(modelos.compras || {}), condicoes: f.condicoes.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 30) },
    };
    setBusy("salvar");
    const { error } = await sb.from("empresa_modelos").upsert({ dados, atualizado_em: new Date().toISOString(), atualizado_por: ctx.email }, { onConflict: "conta_id" });
    setBusy("");
    if (error) return setErro(errMsg(error));
    setModelos(dados); setMudou(false); notify("Modelos da empresa gravados");
  };

  const baixar = async (e) => { setErro(""); try { baixarDocx(await carregarModelo(e.id), "Modelo_proposta_LicitaPro.docx"); } catch (x) { setErro(errMsg(x)); } };
  const escolher = (e) => { alvo.current = e; if (inp.current) inp.current.click(); };
  const enviar = async (ev) => {
    const arq = ev.target.files && ev.target.files[0];
    ev.target.value = "";
    const e = alvo.current;
    if (!arq || !e) return;
    setErro(""); setBusy("modelo");
    try {
      const u8 = new Uint8Array(await arq.arrayBuffer());
      const c = conferirModelo(u8);
      if (!c.ok) throw new Error(`Este arquivo não serve como modelo: faltam os marcadores ${c.faltam.join(", ")}. Baixe o modelo atual e só ajuste o texto fixo.`);
      const { error } = await sb.from("modelos_documentos").upsert({ empresa_id: e.id, tipo: "proposta", nome: arq.name, arquivo: bytesParaB64(u8), atualizado_em: new Date().toISOString(), atualizado_por: ctx.email }, { onConflict: "empresa_id,tipo" });
      if (error) throw error;
      notify("Modelo da proposta atualizado"); await lerDocs();
    } catch (x) { setErro(errMsg(x)); }
    setBusy("");
  };
  const voltarAoInicial = async (e) => {
    if (!window.confirm(`Voltar a usar o modelo inicial da Auraxis em ${e.nome}? O Word enviado pela empresa será apagado do sistema.`)) return;
    setErro(""); setBusy("modelo");
    const { error } = await sb.from("modelos_documentos").delete().eq("empresa_id", e.id).eq("tipo", "proposta");
    setBusy("");
    if (error) return setErro(errMsg(error));
    notify("Voltou ao modelo inicial"); lerDocs();
  };

  return (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Modelos da empresa</h2><small>{admin ? "os documentos saem do jeito da sua empresa" : "só o administrador altera"}</small></div>

      <div className="stack" style={{ gap: 6 }}>
        <b>📄 Proposta em Word</b>
        {!empresas.length && <p className="hint" style={{ margin: 0 }}>Nenhuma empresa (CNPJ) cadastrada ainda. Sem modelo próprio, a proposta sai no modelo inicial da Auraxis.</p>}
        {empresas.map((e) => {
          const d = docs && docs.find((x) => x.empresa_id === e.id);
          return (
            <div key={e.id} className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ minWidth: 220 }}><b>{e.nome}</b><br /><span className="hint">{docs === null ? "…" : d ? `Modelo da empresa: ${d.nome || "proposta"} · ${fmtData(d.atualizado_em)}` : "Modelo inicial da Auraxis"}</span></span>
              <button type="button" className="btn ghost sm" onClick={() => baixar(e)}>📥 Baixar modelo atual</button>
              {admin && <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => escolher(e)}>📤 {d ? "Trocar" : "Enviar o da empresa"} (.docx)</button>}
              {admin && d && <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => voltarAoInicial(e)}>↺ Voltar ao inicial</button>}
            </div>
          );
        })}
        <input ref={inp} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" style={{ display: "none" }} onChange={enviar} />
        <p className="hint" style={{ margin: 0 }}>Para usar o Word da empresa: baixe o modelo atual, ajuste o texto fixo e o cabeçalho no Word <b>sem apagar os marcadores</b> ({MARCADORES_OBRIGATORIOS.slice(0, 4).join(", ")}…) e envie de volta. Os dados da empresa e do representante se preenchem na aba 📝 Proposta de qualquer processo.</p>
      </div>

      <div className="stack" style={{ gap: 6 }}>
        <b>📊 Planilha de cotação</b>
        <label className="toggle"><input type="checkbox" disabled={!admin} checked={f.anvisa} onChange={(e) => muda("anvisa", e.target.checked)} /><span>Mostrar a coluna <b>Registro na ANVISA</b> <span className="hint">(para quem vende produtos para saúde)</span></span></label>
        <div className="row-inline" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="field" style={{ margin: 0 }}><label htmlFor="me-mk">Markup do preço (%)</label><input id="me-mk" className="input" style={{ width: 120 }} inputMode="decimal" disabled={!admin} value={f.padrao} onChange={(e) => muda("padrao", e.target.value)} placeholder="vazio" /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="me-mkm">Markup do lance mínimo (%)</label><input id="me-mkm" className="input" style={{ width: 120 }} inputMode="decimal" disabled={!admin} value={f.minimo} onChange={(e) => muda("minimo", e.target.value)} placeholder="vazio" /></div>
        </div>
        <p className="hint" style={{ margin: 0 }}>Com markup, a planilha já calcula o valor unitário (custo + markup) e sugere o lance mínimo; dá para digitar por cima. Vazio = a planilha sai sem cálculo e os valores são digitados. O valor mínimo do robô é sempre confirmado no LicitaPro.</p>
      </div>

      {temCompras && (
        <div className="stack" style={{ gap: 6 }}>
          <b>🧾 Pedido de compra: condições de pagamento</b>
          <textarea className="input" rows={3} disabled={!admin} value={f.condicoes} onChange={(e) => muda("condicoes", e.target.value)} aria-label="Condições de pagamento, uma por linha" />
          <p className="hint" style={{ margin: 0 }}>Uma por linha. Aparecem como sugestão ao montar o pedido de compra. O cabeçalho do pedido usa a logo e os dados da empresa.</p>
        </div>
      )}
      {temOrc && <p className="hint" style={{ margin: 0 }}><b>📎 Documentos pedidos no cadastro de cliente</b> e o cabeçalho dos orçamentos ficam em <b>Orçamentos → Ajustes</b>.</p>}

      {erro && <div className="alerta-lance ruim" role="alert">{erro}</div>}
      {admin && <button type="button" className="btn" style={{ alignSelf: "flex-start" }} disabled={!!busy || !mudou} onClick={salvar}>{busy === "salvar" ? <span className="spin" /> : null}Salvar modelos</button>}
    </div>
  );
}
