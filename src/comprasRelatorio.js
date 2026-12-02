// =====================================================================
// LicitaPro · leitor do PDF "Relatório de Itens Pendentes de Saldo" do PDV (aba Compras)
// Recebe as páginas de paginasPdf() (textos com posição) e devolve uma linha por pedido:
// marca (grupo), código, descrição, unidades do item, data, cliente, observação do produto,
// UN, qtde pedido de compra, valor unitário de venda, nº do pedido e os números da observação
// (OF/NAF/OC/AF, processo, empenho). Os dados bancários da observação NÃO são guardados.
// =====================================================================
import { numBR, normalizar } from "./estoque.js";

const RE_DATA = /^\d{2}\/\d{2}\/\d{4}$/;

/** Junta os textos da página em linhas (de cima para baixo), cada uma com as colunas em ordem de x */
function linhasDaPagina(itens, tol = 2.5) {
  const L = [];
  for (const it of [...itens].sort((p, q) => q.y - p.y)) {
    let l = L.find((z) => Math.abs(z.y - it.y) < tol);
    if (!l) { l = { y: it.y, c: [] }; L.push(l); }
    l.c.push({ x: it.x, s: it.s, w: it.w });
  }
  L.forEach((l) => { l.c.sort((p, q) => p.x - q.x); l.txt = l.c.map((c) => c.s).join(" ").replace(/\s+/g, " ").trim(); });
  return L.sort((p, q) => q.y - p.y);
}

/** Um texto do PDF que começa na coluna do cliente e invade a "Observação do Produto" (o PDV às vezes grava os dois
 *  colados, ex.: "PREFEITURA MUNICIPAL DE MONTALVANIA FIO DENTAL 50 METROS") é cortado no espaço mais perto da coluna. */
function cortarNaColuna(c, limite) {
  if (!(c.w > 0) || !(c.x < limite) || c.x + c.w <= limite + 3 || c.s.length < 2) return [c];
  const cw = c.w / c.s.length;
  const alvo = Math.round((limite - c.x) / cw);
  let i = -1, melhor = Infinity;
  for (let k = 1; k < c.s.length; k++) if (c.s[k] === " " && Math.abs(k - alvo) < melhor) { melhor = Math.abs(k - alvo); i = k; }
  if (i < 0 || melhor > 4) return [c];
  const esq = c.s.slice(0, i).trim(), dir = c.s.slice(i).trim();
  if (!esq || !dir) return [c];
  return [{ x: c.x, s: esq, w: i * cw }, { x: c.x + (i + 1) * cw, s: dir, w: (c.s.length - i - 1) * cw }];
}

/** Números que interessam na observação do pedido (sem os dados bancários) */
export function lerObservacao(obs) {
  const t = String(obs || "").toUpperCase().replace(/\s+/g, " ");
  const pega = (res) => { for (const re of res) { const m = t.match(re); if (m) return m[1].replace(/[.,;]+$/, ""); } return ""; };
  const N = "(\\d[\\d./-]*)";
  const of = pega([
    new RegExp(`N[º°O]?\\.?\\s*NAF\\s*[:.]?\\s*${N}`), new RegExp(`\\bNAF\\s*[:.]?\\s*${N}`),
    new RegExp(`ORDEM\\s+DE\\s+FORNECIMENTO\\s*(?:N[º°O]?\\.?)?\\s*[:.]?\\s*${N}`),
    new RegExp(`ORD(?:EM|\\.)?\\s*(?:DE\\s+)?COMPRAS?\\s*(?:N[º°O]?\\.?)?\\s*[:.]?\\s*${N}`),
    new RegExp(`(?:^|[^A-Z])O\\.\\s*C\\.?\\s*(?:N[º°O]?\\.?)?\\s*[:.]?\\s*${N}`),
    new RegExp(`AUTORIZA[ÇC][ÃA]O\\s+DE\\s+FORNECIMENTO\\s*(?:N[º°O]?\\.?)?\\s*[:.]?\\s*${N}`),
    new RegExp(`(?:^|[^A-Z])OF\\s*(?:N[º°O]?\\.?)?\\s*[:.]?\\s*${N}`), new RegExp(`(?:^|[^A-Z])OC\\s*(?:N[º°O]?\\.?)?\\s*[:.]?\\s*${N}`),
    new RegExp(`(?:^|[^A-Z])AF\\s*(?:N[º°O]?\\.?)?\\s*[:.]?\\s*${N}`),
  ]);
  const processo = (() => {
    const m = t.match(/\b(PREG(?:[ÃA]O)?\s*ELE(?:T(?:R[ÔO]NICO)?)?\.?|PROC(?:ESSO)?\.?|PE|DISPENSA)\s*[:.]?\s*(?:N[º°O]?\.?\s*)?(\d[\d./-]*)/);
    if (!m) return "";
    const tipo = /^PREG/.test(m[1]) || m[1] === "PE" ? "PE" : /^DISP/.test(m[1]) ? "Dispensa" : "Proc.";
    return `${tipo} ${m[2].replace(/[.,;]+$/, "")}`;
  })();
  const empenho = pega([new RegExp(`EMPENHO\\s*(?:N[º°O]?\\.?)?\\s*[:.]?\\s*${N}`)]);
  return { of, processo, empenho };
}

/** Códigos de unidade aceitos pelo produto: "CX - 1 / CX1 - 100 / UN - 1" → { CX: 1, CX1: 100, UN: 1 } */
export function unidadesDoItem(txt) {
  const m = {};
  String(txt || "").split("/").forEach((p) => {
    const r = p.trim().match(/^(\S+)\s*-\s*([\d.,]+)$/);
    if (r) m[r[1].toUpperCase()] = numBR(r[2]);
  });
  return m;
}

export function lerRelatorioPendentes(paginas) {
  if (!paginas.length) throw new Error("PDF vazio.");
  const texto1 = paginas.slice(0, 1).map((p) => p.itens.map((i) => i.s).join(" ")).join(" ");
  if (texto1.replace(/\s/g, "").length < 50) throw new Error("Este PDF não tem texto (parece escaneado). Gere o relatório de novo pelo sistema.");
  if (!/Itens Pendentes de Saldo/i.test(texto1)) throw new Error("Não reconheci este PDF. Envie o \"Relatório de Itens Pendentes de Saldo\" do sistema.");
  const periodo = (texto1.match(/maior ou igual a (\d{2}\/\d{2}\/\d{4}).*?menor ou igual a (\d{2}\/\d{2}\/\d{4})/i) || []).slice(1).join(" a ");

  // colunas (posição x do cabeçalho; os números ficam alinhados à direita embaixo de cada título)
  let col = null;
  const out = [], naoEntendidas = [];
  let marca = "", prod = null, atual = null;
  const fechar = () => {
    if (!atual) return;
    const o = lerObservacao(atual.obs.join(" "));
    out.push({ ...atual, ...o, cliente: atual.cliente.join(" ").replace(/\s+/g, " ").trim(), obs_produto: atual.obs_produto.join(" ").trim(), obs: undefined, temObs: atual.obs.length > 0 });
    atual = null;
  };

  paginas.forEach((pg, ip) => {
    const L = linhasDaPagina(pg.itens);
    if (!col) {
      const cab = L.filter((l) => /Cliente|Observa|UN|Qtde|Vlr|Valor/.test(l.txt)).flatMap((l) => l.c);
      const x = (re, k = 0) => (cab.filter((c) => re.test(c.s)).map((c) => c.x).sort((a, b) => a - b)[k]);
      const cli = x(/^Cliente$/), obs = x(/^Observa/), un = x(/^UN$/), vlr = x(/^Vlr/), val = x(/^Valor$/);
      const qt = cab.filter((c) => /^Qtde/.test(c.s)).map((c) => c.x).sort((a, b) => a - b); // solicitada, faturada, bloqueada, pedido de compra
      if (cli != null && obs != null && un != null && vlr != null && val != null && qt.length >= 4) {
        const meio = (a, b) => (a + b) / 2;
        col = {
          cli: cli - 5, obs: obs - 5, sol: Math.min(obs + 120, qt[0] - 25),
          un: [meio(qt[0], un), meio(un, qt[1])], fat: [meio(un, qt[1]), meio(qt[1], qt[2])], bloq: [meio(qt[1], qt[2]), meio(qt[2], qt[3])],
          ped: [meio(qt[2], qt[3]), meio(qt[3], vlr)], vlr: [meio(qt[3], vlr), meio(vlr, val)], tot: meio(vlr, val),
        };
      }
    }
    if (!col) return;
    // cliente só começa no início da coluna; texto que invade a "Observação do Produto" é cortado
    const ehCliente = (c) => c.x >= col.cli && c.x < col.obs && c.x < col.cli + 25;
    for (const l of L) {
      l.c = l.c.flatMap((c) => cortarNaColuna(c, col.obs + 5));
      const t = l.txt;
      if (/Relat[óo]rio de Itens Pendentes|A sele[çc][ãa]o inclui|P[áa]gina \d+ de \d+|Rel_ItensPendentesSaldo|feira,|s[áa]bado,|domingo,/i.test(t)) continue;
      if (!/\d/.test(t) && l.c.some((c) => /^(Qtde|UN|Or[çc]amento|Cliente|Observa[çc][ãa]o do Produto|Solicitada na|Faturada|Bloqueda|Vlr\. Uni\.|Ped\. Venda|Movimento|Pedido|Venda|Compra|Total|Valor|Data|de|Qtde Pedido)$/.test(c.s))) continue;
      // linha de dados: "0  27/11/2026  CLIENTE … números"
      const iData = l.c.findIndex((c) => RE_DATA.test(c.s) && c.x < col.cli);
      if (iData >= 0) {
        fechar();
        if (!prod) { naoEntendidas.push({ pagina: ip + 1, texto: t, motivo: "pedido sem produto antes" }); continue; }
        const em = (a, b) => l.c.filter((c) => c.x >= a && c.x < b).map((c) => c.s).join(" ").trim();
        const cliente = l.c.filter(ehCliente).map((c) => c.s).join(" ").trim();
        const obsProd = l.c.filter((c) => c.x >= col.cli && c.x < col.sol && !ehCliente(c)).map((c) => c.s).join(" ").trim();
        const v = (r) => numBR(em(r[0], r[1]));
        const un = em(col.un[0], col.un[1]).toUpperCase();
        const qtde = v(col.ped), vlr = v(col.vlr);
        const orc = l.c[iData - 1] && l.c[iData - 1].x < col.cli ? l.c[iData - 1].s : "";
        if (!un || qtde == null || vlr == null) { naoEntendidas.push({ pagina: ip + 1, texto: t, motivo: "números fora do lugar" }); continue; }
        const [d, m, a] = l.c[iData].s.split("/");
        atual = {
          pagina: ip + 1, marca, codigo: prod.codigo, descritivo: prod.descritivo, unidades_item: prod.unidades,
          data: `${a}-${m}-${d}`, orcamento: orc, pedido: "", cliente: [cliente], obs_produto: [obsProd], un,
          qtde_solicitada: v([col.sol, col.un[0]]), faturada: v(col.fat), bloqueada: v(col.bloq), qtde, venda: vlr,
          total: numBR(em(col.tot, 9999)), obs: [],
        };
        continue;
      }
      if (/^TOTAL:/i.test(t)) { fechar(); continue; }
      const p = t.match(/^(\d+)\s*-\s*(.+)$/);
      if (p && l.c[0].x < col.cli && !atual) { prod = { codigo: p[1], descritivo: p[2].replace(/\s+/g, " ").trim(), unidades: "" }; continue; }
      if (/^Unidades do Item/i.test(t)) { if (prod) prod.unidades = t.replace(/^Unidades do Item\s*/i, "").trim(); continue; }
      if (atual) {
        // abaixo da linha de dados: nº do pedido (coluna Orçamento), resto do cliente, resto do total, observação
        for (const c of l.c) {
          if (c.x < col.cli - 30 && /^\d+$/.test(c.s) && !atual.pedido && l.c.length <= 3 && !/DADOS|PEDIDO|EMPENHO/i.test(t)) atual.pedido = c.s;
          else if (c.x >= col.tot && numBR(c.s) != null && atual.total == null) atual.total = numBR(c.s);
        }
        const resto = l.c.filter((c) => !(c.x < col.cli - 30 && /^\d+$/.test(c.s)) && !(c.x >= col.tot && numBR(c.s) != null));
        if (!resto.length) continue;
        const rtxt = resto.map((c) => c.s).join(" ").trim();
        const ehObs = resto[0].x < col.cli - 10 || /DADOS BANC|EMPENHO|PEDIDO|NAF|\bOF\b|PREG|PROC/i.test(rtxt);
        if (ehObs) atual.obs.push(rtxt);
        else {
          atual.cliente.push(resto.filter(ehCliente).map((c) => c.s).join(" "));
          atual.obs_produto.push(resto.filter((c) => !ehCliente(c) && c.x >= col.cli).map((c) => c.s).join(" "));
        }
        continue;
      }
      // linha só com texto entre produtos = grupo/marca (ABL, ADVANTIVE…)
      if (l.c[0].x < col.cli && !/\d{2}\/\d{2}/.test(t) && t.length <= 40) { marca = t.trim(); prod = null; continue; }
      naoEntendidas.push({ pagina: ip + 1, texto: t, motivo: "linha não reconhecida" });
    }
  });
  fechar();
  if (!col) throw new Error("Não achei o cabeçalho do relatório (Cliente · Observação · UN · Qtde · Vlr). O layout do PDF mudou: nada foi gravado.");

  // UN conferida com as "Unidades do Item"; chave para não duplicar ao enviar de novo
  const vistos = {};
  const linhas = out.map((r) => {
    const uni = unidadesDoItem(r.unidades_item);
    const und_aviso = Object.keys(uni).length && !(r.un in uni) ? `UN ${r.un} não está nas unidades do item (${Object.keys(uni).join(", ")})` : "";
    const fator = uni[r.un];
    const base = [r.pedido || r.orcamento, r.codigo, r.of, normalizar(r.cliente), r.un, r.obs_produto ? normalizar(r.obs_produto) : ""].join("|");
    vistos[base] = (vistos[base] || 0) + 1;
    // chave como era antes de achar o nº (ex.: "Ordem de compra"): reenviar completa o nº na linha já gravada, sem duplicar
    const semOf = "~" + [r.pedido || r.orcamento, r.codigo, "", normalizar(r.cliente), r.un, r.obs_produto ? normalizar(r.obs_produto) : ""].join("|");
    vistos[semOf] = (vistos[semOf] || 0) + 1;
    const chave_sem_of = r.of ? (vistos[semOf] > 1 ? `${semOf.slice(1)}#${vistos[semOf]}` : semOf.slice(1)) : "";
    return { ...r, und_aviso, fator: fator && fator !== 1 ? fator : null, chave: vistos[base] > 1 ? `${base}#${vistos[base]}` : base, chave_sem_of };
  });
  return { periodo, linhas, naoEntendidas };
}
