// Financeiro → ➕ Lançar → 📊 Ouro Web (Excel) — 14/12/2026, pedidos do dono ("lançar o histórico";
// "deixar a parte antiga sem lançar… lance tudo e separe para confirmar depois").
// Lê os relatórios do Ouro Web exportados em Excel (leitores em erpOuro.js):
//   - Posição do contas a receber / a Pagar → títulos EM ABERTO;
//   - Analítico de contas pagas e a pagar (Contas Pagas / Contas Recebidas) → títulos já PAGOS, com a data do ERP;
//   - Analítico (Contas a Pagar) → só a conta do plano de cada despesa;
//   - Clientes/Fornecedores (Cadastro) → só o CNPJ/CPF de cada nome.
// Tudo entra com conferir = true ("a confirmar"): a situação é a do ERP, sem comprovante. A 🏦 Conciliação com o extrato
// confirma; o que vence/foi pago antes da data de corte (padrão 01/12/2025, início dos extratos) fica de fora.
// Não repete: nome + documento já lançado fica de fora, então dá para mandar a exportação de novo.
import React, { useState, useMemo } from "react";
import { sb, brl, errMsg } from "./util.js";
import { abasExcel } from "./estoque.js";
import { carregarExcel } from "./cotacao.js";
import { lerRelatorioOuro, chaveOuro, ehPublico, ehCompraOuro, nomeChave } from "./erpOuro.js";
import { hojeISO } from "./financeiro.js";
import { dataBR } from "./orcamento.js";
import { Quadro } from "./FinRelatorios.jsx";

const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const semAc = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const ROTULO = { receber: "📥 A receber em aberto", pagar: "📤 A pagar em aberto", recebidas: "📥 Recebidas (pagas no ERP)", pagas: "📤 Pagas (no ERP)", a_pagar: "🗂 Contas do plano das despesas", a_receber: "🗂 Contas do plano das receitas", cadastro: "🪪 CNPJ de clientes e fornecedores" };

export default function ImportarOuro({ ctx, rec, pag, catsL = [], catRec, catCompra, depois }) {
  const [lidos, setLidos] = useState([]);
  const [busy, setBusy] = useState("");
  const [ver, setVer] = useState(null);
  const [corte, setCorte] = useState("2025-12-01");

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
        for (const a of abas) { try { r = lerRelatorioOuro(a.rows, f.name); break; } catch (e) { erro = e; } }
        if (!r) throw erro || new Error("Planilha vazia.");
        out.push({ arquivo: f.name, ...r });
      } catch (e) { out.push({ arquivo: f.name, erro: errMsg(e) }); }
    }
    setLidos((ls) => [...ls.filter((l) => !out.some((o) => o.arquivo === l.arquivo)), ...out]); setBusy("");
  };

  // Ajudas: CNPJ por nome e conta do plano (do analítico) por nome+documento ou pela mais usada do nome
  const docs = useMemo(() => { const m = new Map(); for (const l of lidos) if (l.docs) for (const [k, v] of l.docs) m.set(k, v); return m; }, [lidos]);
  const catPorNome = useMemo(() => new Map(catsL.map((c) => [semAc(c.nome), c.id])), [catsL]);
  const contaDe = useMemo(() => {
    const porDoc = new Map(), porNome = new Map();
    for (const l of lidos) for (const t of l.linhas || []) {
      const id = catPorNome.get(semAc(t.conta)); if (!id) continue;
      porDoc.set(chaveOuro(t.nome, t.documento), id);
      const k = nomeChave(t.nome), c = porNome.get(k) || new Map(); c.set(id, (c.get(id) || 0) + 1); porNome.set(k, c);
    }
    return (nome, documento) => porDoc.get(chaveOuro(nome, documento)) || [...(porNome.get(nomeChave(nome)) || new Map())].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }, [lidos, catPorNome]);

  // Títulos a lançar: Posição (em aberto) + Analítico pagas/recebidas (pagos); a partir do corte; sem repetir
  const grupos = useMemo(() => {
    const vistos = { receber: new Set(ja.receber), pagar: new Set(ja.pagar) };
    return lidos.map((l) => {
      if (l.erro) return l;
      let lista = null, tabela = null, pago = false;
      if (l.formato === "posicao") { lista = l.titulos; tabela = l.tipo; }
      else if (l.tipo === "pagas" || l.tipo === "recebidas") { lista = l.linhas.map((t) => ({ ...t, vencimento: t.pago_em })); tabela = l.tipo === "pagas" ? "pagar" : "receber"; pago = true; }
      if (!lista) return l;
      const novos = [], antigos = [], repetidos = [];
      for (const t of lista) {
        const data = pago ? t.pago_em : t.vencimento;
        if (!data || data < corte) { antigos.push(t); continue; }
        const k = chaveOuro(t.nome, t.documento);
        if (vistos[tabela].has(k)) { repetidos.push(t); continue; }
        vistos[tabela].add(k); novos.push(t);
      }
      return { ...l, tabela, pago, novos, antigos, repetidos };
    });
  }, [lidos, ja, corte]);
  const totalNovos = grupos.reduce((s, l) => s + (l.novos?.length || 0), 0);
  const hoje = hojeISO();
  const soma = (l) => l.reduce((s, t) => s + t.valor, 0);

  const gravar = async () => {
    setBusy("gravar");
    const por = quem(ctx.email);
    const obs = (t, pago) => `Importado do Ouro Web em ${dataBR(hoje)}${pago ? " (pago no ERP; confirmar pelo extrato)" : ""}${t.cidade ? ` · ${t.cidade}${t.uf ? "/" + t.uf : ""}` : ""}`;
    let feitos = 0;
    try {
      for (const l of grupos) {
        if (!l.novos?.length) continue;
        const rows = l.novos.map((t) => {
          const doc = docs.get(nomeChave(t.nome)) || null;
          const base = { valor: t.valor, vencimento: t.vencimento, obs: obs(t, l.pago), criado_por: por, conferir: true, emissao: t.emissao || (l.pago ? t.pago_em : t.vencimento),
            status: l.pago ? "pago" : "aberto", pago_em: l.pago ? t.pago_em : null, valor_pago: l.pago ? t.valor : null };
          if (l.tabela === "receber") {
            const pub = ehPublico(t.nome);
            return { ...base, cliente_nome: t.nome, cliente_doc: doc, descricao: t.historico || `Doc. ${t.documento}`, nota_fiscal: t.documento || null, origem: pub ? "licitacao" : "privado", forma: pub ? "Transferência" : "Boleto", categoria_id: catRec || null };
          }
          const compra = ehCompraOuro(t.documento);
          return { ...base, fornecedor_nome: t.nome, fornecedor_doc: doc, descricao: t.historico || `${compra ? "Compra - " : t.conta ? `${t.conta} - ` : ""}Doc. ${t.documento}`, documento: t.documento || null,
            categoria_id: contaDe(t.nome, t.documento) || (compra ? catCompra : null) || null };
        });
        const tabela = l.tabela === "receber" ? "fin_receber" : "fin_pagar";
        for (let i = 0; i < rows.length; i += 200) {
          const { error } = await sb.from(tabela).insert(rows.slice(i, i + 200));
          if (error) throw error;
          feitos += Math.min(200, rows.length - i);
        }
      }
      ctx.notify(`${feitos} título(s) do Ouro Web lançado(s) como “a confirmar”. A 🏦 Conciliação com o extrato confirma.`);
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
        No Ouro Web: Relatório → Relatórios Gerais → <b>Financeiros</b> → “Posição do contas a receber”, “Posição do contas a Pagar”
        e “Analítico de contas pagas e a pagar” (Contas Pagas, Contas Recebidas e Contas a Pagar); e <b>Cadastro</b> → “Agrupado por Estado”
        (traz o CNPJ). Botão do Excel, salve e envie tudo aqui de uma vez.
        Tudo entra <b>“a confirmar”</b>: a situação é a do ERP; a 🏦 Conciliação com o extrato confirma. Título já lançado (mesmo nome e documento) não entra de novo.
      </p>
      <label className="row-inline" style={{ gap: 8, alignItems: "center" }}>
        <span>Lançar só o que vence (ou foi pago) a partir de</span>
        <input type="date" className="input" style={{ width: "auto" }} value={corte} onChange={(e) => setCorte(e.target.value || "2025-12-01")} />
        <span className="hint">antes disso fica de fora (sem extrato para comprovar)</span>
      </label>
      <input type="file" accept=".xlsx" multiple disabled={!!busy} onChange={(e) => { const f = [...e.target.files]; e.target.value = ""; if (f.length) ler(f); }} />
      {busy === "ler" && <p className="hint"><span className="spin" /> Lendo…</p>}
      {grupos.map((l, i) => (
        <div key={i} className="card" style={{ padding: 10 }}>
          <b>{l.arquivo}</b>
          {l.erro ? <div className="alerta-lance ruim">{l.erro}</div> : <>
            <div>{ROTULO[l.tipo] || l.tipo}{l.formato === "cadastro" ? `: ${l.docs.size} nome(s) com CNPJ/CPF — usado nos títulos lançados agora.` : (l.tipo === "a_pagar" || l.tipo === "a_receber") ? `: ${l.linhas.length} linha(s) — dá a conta do plano a cada despesa lançada agora.` : `: ${(l.titulos || l.linhas).length} título(s), ${brl(soma(l.titulos || l.linhas))}.`}</div>
            {l.novos && <div><b>{l.novos.length} a lançar</b> ({brl(soma(l.novos))})
              {l.antigos.length > 0 && <> · {l.antigos.length} antes de {dataBR(corte)} ficam de fora ({brl(soma(l.antigos))})</>}
              {l.repetidos.length > 0 && <> · {l.repetidos.length} já lançado(s)</>}
              {l.tabela === "pagar" && l.novos.length > 0 && <> · {l.novos.filter((t) => contaDe(t.nome, t.documento) || ehCompraOuro(t.documento)).length} com conta do plano</>}
              {l.novos.length > 0 && <> · {l.novos.filter((t) => docs.has(nomeChave(t.nome))).length} com CNPJ</>}
            </div>}
            {l.ignorados?.length > 0 && <div className="hint">{l.ignorados.length} linha(s) de “Previsão” ficaram de fora (não são títulos).</div>}
            {l.novos?.length > 0 && <button type="button" className="btn ghost sm" onClick={() => setVer(ver === i ? null : i)}>{ver === i ? "Esconder" : "Ver os que entram"}</button>}
            {ver === i && (
              <div style={{ maxHeight: 360, overflow: "auto" }}>
                <table className="itab compacta">
                  <thead><tr><th>{l.tabela === "receber" ? "Cliente" : "Fornecedor"}</th><th>Documento</th><th>{l.pago ? "Pago em (ERP)" : "Vencimento"}</th><th className="n">Valor</th></tr></thead>
                  <tbody>{l.novos.map((t, k) => <tr key={k}><td>{t.nome}</td><td>{t.documento}</td><td>{dataBR(l.pago ? t.pago_em : t.vencimento)}</td><td className="n">{brl(t.valor)}</td></tr>)}</tbody>
                </table>
              </div>
            )}
          </>}
        </div>
      ))}
      {lidos.length > 0 && <div className="row-inline" style={{ gap: 8 }}>
        {totalNovos > 0 && <button type="button" className="btn" disabled={!!busy} onClick={gravar}>{busy === "gravar" ? <span className="spin" /> : null}Lançar {totalNovos} título(s) “a confirmar”</button>}
        <button type="button" className="btn ghost" disabled={!!busy} onClick={() => setLidos([])}>Limpar</button>
      </div>}
    </Quadro>
  );
}
