// Botão "🔎 Buscar na Receita" + quadro com o que a Receita tem do CNPJ (painel Auraxis).
import React, { useState } from "react";
import { consultarCnpj } from "./receita.js";

export default function BuscarReceita({ cnpj, aoAchar, notify }) {
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState(null);
  const [err, setErr] = useState("");
  const buscar = async () => {
    setBusy(true); setErr("");
    try {
      const x = await consultarCnpj(cnpj);
      setR(x); aoAchar(x);
      if (!x.ativa && notify) notify(`Atenção: na Receita a situação deste CNPJ é "${x.situacao || "desconhecida"}".`);
    } catch (e) { setR(null); setErr(e.message); }
    setBusy(false);
  };
  const linha = (rot, v) => (v ? <div><span className="hint">{rot}:</span> {v}</div> : null);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <button type="button" className="btn ghost sm" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={buscar}>
        {busy ? <span className="spin" /> : null}🔎 Buscar na Receita
      </button>
      {err && <p className="err" style={{ margin: 0 }}>{err}</p>}
      {r && (
        <div className="card" style={{ margin: 0, padding: 10, fontSize: 13, borderColor: r.ativa ? "var(--line)" : "#d97706" }}>
          <b>{r.razao}</b>{r.fantasia ? <span className="hint"> · {r.fantasia}</span> : null}
          <div style={{ color: r.ativa ? "#15803d" : "#b45309", fontWeight: 600 }}>{r.ativa ? "✓ ATIVA" : `⚠ ${r.situacao || "situação desconhecida"}`}</div>
          {linha("Atividade", r.atividade)}
          {linha("Endereço", r.endereco)}
          {linha("Telefone", r.telefone)}
          {linha("E-mail", r.email)}
          {linha("Abertura", r.abertura)}
          {linha("Porte", r.porte)}
          {linha("Simples Nacional", r.simples)}
          {r.socios.length ? linha("Sócios", r.socios.map((s) => `${s.nome}${s.cargo ? ` (${s.cargo})` : ""}`).join("; ")) : null}
          <div className="hint" style={{ marginTop: 4 }}>Os campos foram preenchidos. Confira antes de salvar.</div>
        </div>
      )}
    </div>
  );
}
