// =====================================================================
// LicitaPro · calculadora da margem de preferência ME/EPP (pedido do dono, 09/12/2026)
//
// Para os portais em que o robô não dá lance (Licitar Digital, BLL, Compras.gov…): mostra se o nosso
// lance já está dentro da margem e se dá para parar de baixar o preço à toa.
//  - Prioridade regional (LC 123/2006 art. 48 §3º; Decreto 8.538/2015 art. 9º, II): só se o edital prever,
//    até 10% acima do melhor preço; no fim, a ME/EPP local/regional é chamada para cobrir o vencedor.
//  - Empate ficto ME/EPP (LC 123 arts. 44 e 45): pregão 5% acima de vencedor que não é ME/EPP.
// Em qualquer caso, quando chamada, a empresa tem de oferecer preço MENOR que o do vencedor.
// =====================================================================
import React, { useState } from "react";
import { brl, parseNum } from "./util.js";
import { tetoMargem } from "./robo.js";

const cent = (v) => Math.round(v * 100) / 100;

/** Conta da margem: { teto, dentro, sai, sugerido, semEspaco, desempate } (valores em R$). */
export function contaMargem({ melhor, nosso, pct, minimo, dif }) {
  if (!(melhor > 0) || !(pct > 0)) return null;
  const d = dif > 0 ? dif : 0.01;
  const teto = tetoMargem(melhor, pct);
  const r = { teto, dentro: null, sai: null, sugerido: null, semEspaco: minimo > 0 && teto < minimo - 1e-9, desempate: null };
  if (nosso > 0) {
    r.dentro = nosso <= teto + 1e-9;
    if (r.dentro) r.sai = cent(Math.ceil((nosso / (1 + pct / 100)) * 100 - 1e-6) / 100); // melhor abaixo disto = saímos
    else if (!r.semEspaco) {
      let alvo = cent(Math.floor((teto - Math.max(d, melhor * 0.01)) * 100 + 1e-6) / 100);
      if (alvo <= melhor) alvo = teto;
      if (minimo > 0 && alvo < minimo) alvo = cent(Math.ceil(minimo * 100 - 1e-6) / 100);
      r.sugerido = alvo;
    }
  }
  const cobre = cent(Math.floor((melhor - d) * 100 + 1e-6) / 100);
  r.desempate = minimo > 0 && cobre < minimo - 1e-9 ? null : cobre;
  return r;
}

export default function MargemPreferencia() {
  const [aberto, setAberto] = useState(false);
  const [f, setF] = useState({ melhor: "", nosso: "", pct: "10", minimo: "", dif: "" });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const c = contaMargem({ melhor: parseNum(f.melhor), nosso: parseNum(f.nosso), pct: parseNum(f.pct), minimo: parseNum(f.minimo), dif: parseNum(f.dif) });
  return (
    <div className="card">
      <div className="card-h" style={{ cursor: "pointer", marginBottom: aberto ? undefined : 0 }} onClick={() => setAberto(!aberto)}>
        <h2 style={{ margin: 0 }}>{aberto ? "▾" : "▸"} 🧮 Margem de preferência ME/EPP</h2>
        <small>Para os portais sem robô: saber quando não precisa dar lance</small>
      </div>
      {aberto && <div className="stack" style={{ gap: 8 }}>
        <div className="hint">Só vale se o <b>edital prever</b> a prioridade regional (até 10%) ou no <b>empate de ME/EPP</b> (pregão 5%, contra quem não é ME/EPP; não vale em item exclusivo). Quem fica dentro da margem é chamado no fim para <b>cobrir o vencedor com preço menor que o dele</b>. Se quem está na frente também tiver o benefício, não há desempate.</div>
        <div className="fgrid">
          <div className="field"><label>Melhor lance agora (R$)</label><input className="input num" inputMode="decimal" value={f.melhor} onChange={set("melhor")} placeholder="0,00" /></div>
          <div className="field"><label>Nosso lance (R$)</label><input className="input num" inputMode="decimal" value={f.nosso} onChange={set("nosso")} placeholder="0,00" /></div>
          <div className="field"><label>Margem</label>
            <select className="input" value={f.pct} onChange={set("pct")}>
              <option value="10">10% · prioridade regional</option><option value="5">5% · empate ME/EPP (pregão)</option>
              {[2, 3, 4, 6, 7, 8, 9].map((n) => <option key={n} value={String(n)}>{n}% · conforme edital</option>)}
            </select></div>
          <div className="field"><label>Nosso mínimo (R$, opcional)</label><input className="input num" inputMode="decimal" value={f.minimo} onChange={set("minimo")} placeholder="0,00" /></div>
          <div className="field"><label>Intervalo mínimo de lances (R$)</label><input className="input num" inputMode="decimal" value={f.dif} onChange={set("dif")} placeholder="0,01" /></div>
        </div>
        {c && <div className="stack" style={{ gap: 4 }}>
          <div>Teto da margem: <b>{brl(c.teto)}</b> (melhor + {f.pct}%).</div>
          {c.semEspaco && <div style={{ color: "#B91C1C" }}>✗ Nem no nosso mínimo ficamos dentro da margem: aqui a margem não ajuda.</div>}
          {c.dentro === true && <div style={{ color: "#15803D" }}><b>✓ Dentro da margem: não precisa dar lance agora.</b> Só saímos se o melhor lance cair abaixo de <b>{brl(c.sai)}</b>.</div>}
          {c.dentro === false && c.sugerido != null && <div style={{ color: "#B45309" }}><b>✗ Fora da margem.</b> Para voltar sem brigar pelo 1º lugar: lance de <b>{brl(c.sugerido)}</b>.</div>}
          <div>No desempate, quando o portal chamar: cobrir o vencedor com <b>{c.desempate != null ? brl(c.desempate) : "— (passaria do mínimo)"}</b>.</div>
        </div>}
      </div>}
    </div>
  );
}
