// =====================================================================
// LicitaPro · regras da loja do site (Orçamentos → 🌐 Site, 07/12/2026, pedido do dono)
// Preço do site = preço fixo do produto no site, senão custo atual do PDV × (1 + markup), em 2 casas.
// Markup = o mesmo dos orçamentos (padrão, decisão do dono 07/12/2026) ou um markup próprio do site.
// Estoque: saldo do PDV > 0 = disponível; 0 = esgotado (ou escondido, conforme o ajuste); sem saldo = não mexe.
// Sugestão de par para produto do site sem código: palavras do nome em comum + marca.
// =====================================================================
import { arred2 } from "./orcamento.js";

export const SITE_PADRAO = { wix_site_id: "", markup_orcamentos: true, markup: 0.55, sem_estoque: "esgotado", quantidade: false, tolerancia: 0.01 };

/** Preço que o site deveria ter (null = não mexe: sem custo e sem preço fixo) */
export function precoAlvo(sp, prod, cfg) {
  if (sp.preco_manual != null && Number(sp.preco_manual) > 0) return arred2(sp.preco_manual);
  if (!prod || !(Number(prod.custo_atual) > 0)) return null;
  return arred2(Number(prod.custo_atual) * (1 + Number(cfg.markup ?? SITE_PADRAO.markup)));
}

/** Estoque que o site deveria ter: { em_estoque, visivel?, quantidade? } ou null (sem saldo informado) */
export function estoqueAlvo(sp, prod, cfg) {
  if (!prod || prod.saldo == null) return null;
  const saldo = Math.max(0, Math.floor(Number(prod.saldo)));
  const tem = saldo > 0;
  const o = { em_estoque: tem };
  if (cfg.quantidade) o.quantidade = saldo;
  if (cfg.sem_estoque === "esconder" && !sp.variante_id) o.visivel = tem;
  return o;
}

/** O que muda no site para um produto ligado: { preco?, em_estoque?, quantidade?, visivel? } (vazio = nada) */
export function mudancas(sp, prod, cfg) {
  if (sp.nao_mexer) return {};
  // "tudo esgotado" (decisão do dono, 07/12/2026): todos os produtos do site esgotados, ligados ou não; preço não muda
  if (cfg.tudo_esgotado) return sp.em_estoque !== false || sp.rastreia ? { em_estoque: false } : {};
  if (!prod) return {};
  const m = {};
  const p = cfg.precos_pausados ? null : precoAlvo(sp, prod, cfg);
  if (p != null && (sp.preco == null || Math.abs(Number(sp.preco) - p) > Number(cfg.tolerancia ?? 0.01))) m.preco = p;
  const e = estoqueAlvo(sp, prod, cfg);
  if (e) {
    if (e.quantidade != null) { if (!sp.rastreia || Number(sp.quantidade) !== e.quantidade) m.quantidade = e.quantidade; }
    else if (sp.em_estoque !== e.em_estoque || sp.rastreia) m.em_estoque = e.em_estoque;
    if (e.visivel != null && sp.visivel !== e.visivel) m.visivel = e.visivel;
  }
  return m;
}

const SEM_ACENTO = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const PARADAS = new Set(["de", "da", "do", "das", "dos", "com", "para", "e", "em", "c", "x", "unid", "unidades", "unidade", "un", "und", "cx", "caixa", "pct", "pacote", "a", "o"]);
export function palavras(s) {
  return SEM_ACENTO(s).replace(/(\d),(\d)/g, "$1.$2").replace(/(\d)\s*(ml|mm|cm|g|mg|l|m|kg)\b/g, "$1$2")
    .split(/[^a-z0-9.]+/).map((p) => p.replace(/^\.+|\.+$/g, "")).filter((p) => p && !PARADAS.has(p));
}
/** Tira a marca do fim do nome do site ("Almotolia 500 ml - J Prolab" → "Almotolia 500 ml") */
export const nomeSemMarca = (nome) => String(nome || "").replace(/\s+-\s*[^-]+$/, "").trim();

/** Nota de 0 a 1 entre um produto do site e um do PDV */
export function nota(sp, prod) {
  const a = new Set(palavras(nomeSemMarca(sp.nome))), b = new Set(palavras(prod.nome));
  if (!a.size || !b.size) return 0;
  let comum = 0; a.forEach((p) => b.has(p) && comum++);
  let n = (2 * comum) / (a.size + b.size);
  // número/medida diferente pesa contra (500ml × 250ml)
  const numA = [...a].filter((p) => /\d/.test(p)), numB = [...b].filter((p) => /\d/.test(p));
  if (numA.length && numB.length && !numA.some((p) => b.has(p))) n *= 0.6;
  const ma = palavras(sp.marca).join(" "), mb = palavras(prod.marca).join(" ");
  if (ma && mb && (ma.includes(mb) || mb.includes(ma) || ma.replace(/\s/g, "") === mb.replace(/\s/g, ""))) n += 0.15;
  return Math.min(1, n);
}

/** Índice por palavra para sugerir rápido entre milhares de produtos */
export function indicePalavras(prods) {
  const ind = new Map();
  prods.forEach((p) => new Set(palavras(p.nome)).forEach((w) => { if (w.length < 3 && !/\d/.test(w)) return; if (!ind.has(w)) ind.set(w, []); ind.get(w).push(p); }));
  return ind;
}
export function sugestoes(sp, ind, n = 3) {
  const cand = new Set();
  palavras(nomeSemMarca(sp.nome)).forEach((w) => (ind.get(w) || []).slice(0, 400).forEach((p) => cand.add(p)));
  return [...cand].map((p) => ({ p, nota: nota(sp, p) })).filter((x) => x.nota >= 0.35).sort((a, b) => b.nota - a.nota).slice(0, n);
}
