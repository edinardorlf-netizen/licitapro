// Financeiro → ➕ Lançar → 📊 Ouro Web (Excel) — 14/12/2026, pedido do dono ("lançar o histórico").
// Lê os relatórios "Posição do Contas a Receber" e "Posição do Contas a Pagar" exportados em Excel do Ouro Web
// (leitor em erpOuro.js) e lança os títulos em aberto. Não repete: cliente/fornecedor + documento já lançado fica de fora,
// então dá para exportar de novo e mandar outra vez (só entram os novos). As baixas vêm depois, pela 🏦 Conciliação.
import React, { useState, useMemo } from "react";
import { sb, brl, errMsg } from "./util.js";
import { abasExcel } from "./estoque.js";
import { carregarExcel } from "./cotacao.js";
import { lerPosicaoOuro, chaveOuro, ehPublico, ehCompraOuro } from "./erpOuro.js";
import { hojeISO } from "./financeiro.js";
import { dataBR } from "./orcamento.js";
import { Quadro } from "./FinRelatorios.jsx";

const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;

export default function ImportarOuro({ ctx, rec, pag, catRec, catCompra, depois }) {
  const [lidos, setLidos] = useState([]); // [{ arquivo, tipo, titulos, ignorados, erro }]
  const [busy, setBusy] = useState("");
  const [ver, setVer] = useState(null);

  const ja = useMemo(() => ({
    receber: new Set(rec.filter((c) => c.status !== "cancelado").map((c) => chaveOuro(c.cliente_nome, c.nota_fiscal))),
    pagar: new Set(pag.filter((c) => c.status !== "cancelado").map((c) => chaveOuro(c.fornecedor_nome, c.documento))),
  }), [rec, pag]);

  const ler = async (files) => {
    setBusy("ler");
    const out = [];
    for (const f of files) {
      try {
        const abas = await abasExcel(await f.arrayBuffer(), carregarExcel);
        let r = null, erro = null;
        for (const a of abas) { try { r = lerPosicaoOuro(a.rows, f.name); break; } catch (e) { erro = e; } }
        if (!r) throw erro || new Error("Planilha vazia.");
        out.push({ arquivo: f.name, ...r });
      } catch (e) { out.push({ arquivo: f.name, erro: errMsg(e) }); }
    }
    setLidos(out); setBusy("");
  };

  // Novos = ainda não lançados (e sem repetir dentro do próprio arquivo)
  const comNovos = lidos.map((l) => {
    if (l.erro) return l;
    const vistos = new Set(ja[l.tipo]);
    const novos = [];
    for (const t of l.titulos) { const k = chaveOuro(t.nome, t.documento); if (vistos.has(k)) continue; vistos.add(k); novos.push(t); }
    return { ...l, novos };
  });
  const totalNovos = comNovos.reduce((s, l) => s + (l.novos?.length || 0), 0);
  const hoje = hojeISO();
  const soma = (l) => l.reduce((s, t) => s + t.valor, 0);

  const gravar = async () => {
    setBusy("gravar");
    const por = quem(ctx.email);
    const obs = (t) => `Importado do Ouro Web em ${dataBR(hoje)}${t.cidade ? ` (${t.cidade}${t.uf ? "/" + t.uf : ""})` : ""}`;
    let feitos = 0;
    try {
      for (const l of comNovos) {
        if (l.erro || !l.novos.length) continue;
        const rows = l.novos.map((t) => {
          const base = { valor: t.valor, vencimento: t.vencimento, obs: obs(t), criado_por: por, ...(t.emissao ? { emissao: t.emissao } : {}) };
          if (l.tipo === "receber") {
            const pub = ehPublico(t.nome);
            return { ...base, cliente_nome: t.nome, descricao: t.historico || `Doc. ${t.documento}`, nota_fiscal: t.documento, origem: pub ? "licitacao" : "privado", forma: pub ? "Transferência" : "Boleto", categoria_id: catRec || null };
          }
          const compra = ehCompraOuro(t.documento);
          return { ...base, fornecedor_nome: t.nome, descricao: `${compra ? "Compra - " : ""}Doc. ${t.documento}`, documento: t.documento, categoria_id: compra ? catCompra || null : null };
        });
        const tabela = l.tipo === "receber" ? "fin_receber" : "fin_pagar";
        for (let i = 0; i < rows.length; i += 200) {
          const { error } = await sb.from(tabela).insert(rows.slice(i, i + 200));
          if (error) throw error;
          feitos += Math.min(200, rows.length - i);
        }
      }
      ctx.notify(`${feitos} título(s) do Ouro Web lançado(s). Agora dê as baixas pela 🏦 Conciliação com o extrato do banco.`);
      setLidos([]);
      await depois();
    } catch (e) {
      ctx.notify(`${feitos ? `${feitos} lançado(s); ` : ""}parou com erro: ${errMsg(e)}`);
      await depois();
    }
    setBusy("");
  };

  return (
    <Quadro titulo="📊 Importar do Ouro Web (Excel)">
      <p className="hint">
        No Ouro Web: Relatório → Relatórios Gerais → Financeiros → “Posição do contas a receber” ou “Posição do contas a Pagar”,
        período de vencimento, e o botão do Excel. Salve a planilha e envie aqui (as duas de uma vez, se quiser).
        Entram como <b>em aberto</b>; o que já foi pago ou recebido é baixado depois pela 🏦 Conciliação com o extrato.
        Título já lançado (mesmo nome e documento) não entra de novo.
      </p>
      <input type="file" accept=".xlsx" multiple disabled={!!busy} onChange={(e) => { const f = [...e.target.files]; e.target.value = ""; if (f.length) ler(f); }} />
      {busy === "ler" && <p className="hint"><span className="spin" /> Lendo…</p>}
      {comNovos.map((l, i) => (
        <div key={i} className="card" style={{ padding: 10 }}>
          <b>{l.arquivo}</b>
          {l.erro ? <div className="alerta-lance ruim">{l.erro}</div> : <>
            <div>{l.tipo === "receber" ? "📥 Contas a receber" : "📤 Contas a pagar"}: {l.titulos.length} título(s), {brl(soma(l.titulos))}.</div>
            <div><b>{l.novos.length} novo(s)</b> ({brl(soma(l.novos))}){l.titulos.length - l.novos.length > 0 && <> · {l.titulos.length - l.novos.length} já lançado(s), ficam de fora</>}
              {l.novos.length > 0 && <> · {l.novos.filter((t) => t.vencimento < hoje).length} com vencimento já passado</>}
              {l.tipo === "receber" && l.novos.length > 0 && <> · {l.novos.filter((t) => ehPublico(t.nome)).length} de órgão público (licitação)</>}
              {l.tipo === "pagar" && l.novos.length > 0 && <> · {l.novos.filter((t) => ehCompraOuro(t.documento)).length} compra(s) de mercadoria</>}
            </div>
            {l.ignorados.length > 0 && <div className="hint">{l.ignorados.length} linha(s) de “Previsão” ficaram de fora (não são títulos).</div>}
            {l.novos.length > 0 && <button type="button" className="btn ghost sm" onClick={() => setVer(ver === i ? null : i)}>{ver === i ? "Esconder" : "Ver os novos"}</button>}
            {ver === i && (
              <div style={{ maxHeight: 360, overflow: "auto" }}>
                <table className="itab compacta">
                  <thead><tr><th>{l.tipo === "receber" ? "Cliente" : "Fornecedor"}</th><th>Documento</th><th>Emissão</th><th>Vencimento</th><th className="n">Valor</th></tr></thead>
                  <tbody>{l.novos.map((t, k) => <tr key={k}><td>{t.nome}</td><td>{t.documento}</td><td>{t.emissao ? dataBR(t.emissao) : "—"}</td><td>{dataBR(t.vencimento)}</td><td className="n">{brl(t.valor)}</td></tr>)}</tbody>
                </table>
              </div>
            )}
          </>}
        </div>
      ))}
      {totalNovos > 0 && <div><button type="button" className="btn" disabled={!!busy} onClick={gravar}>{busy === "gravar" ? <span className="spin" /> : null}Lançar {totalNovos} título(s)</button></div>}
    </Quadro>
  );
}
