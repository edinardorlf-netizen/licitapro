// Leituras em lote (o Supabase devolve no máximo 1000 linhas por vez).
import { sb } from "./util.js";

export async function todas(montar, max = 30000) {
  let out = [];
  for (let de = 0; de < max; de += 1000) {
    const { data, error } = await montar().range(de, de + 999);
    if (error) throw error;
    out = out.concat(data || []);
    if (!data || data.length < 1000) break;
  }
  return out;
}

// Produtos das licitações (agrupamento). Os de venda (planilha/PDV) ficam na aba Orçamentos.
export const carregarProdutos = () => todas(() => sb.from("produtos").select("*").eq("origem", "licitacao").order("nome"));
export const carregarCustos = () => todas(() => sb.from("produto_custos").select("*").order("anotado_em", { ascending: false }));
export const carregarGanhos = () => todas(() => sb.from("itens_ganhos").select("id,processo_id,item_id,produto_id,numero,descricao,unidade,quantidade,valor_unitario,marca,custo_unit,quantidade_entregue,ata_numero,contrato_numero,vigencia_inicio,vigencia_fim,processos(orgao,municipio,numero,data_sessao,resultado,empresa_id,validade_dias,validade_fonte,validade_trecho,objeto,portal)").order("numero"));
export const carregarItensNossos = () => todas(() => sb.from("itens").select("id,processo_id,produto_id,numero,descricao,unidade,quantidade,custo,preco_unit,marca,anvisa").eq("participar", true));

/**
 * Recarga econômica (23/12/2026): a 1ª leitura traz tudo; as seguintes só as linhas mexidas desde a última
 * (coluna mexido_em, posta pelo banco). Se a contagem não fechar (linha apagada), lê tudo de novo.
 *   const ler = leitorIncremental("fin_receber", { ordenar: (a, b) => ... });   await ler()  →  lista completa
 * `filtrar(q)` aplica os mesmos filtros nas três consultas (tudo, só o que mudou, contagem).
 */
export function leitorIncremental(tabela, { colunas = "*", filtrar = (q) => q, ordenar = null } = {}) {
  let mapa = null, marca = null;
  if (colunas !== "*" && !/\bmexido_em\b/.test(colunas)) colunas += ",mexido_em";
  const FOLGA = 2 * 60 * 1000; // relê 2 min para trás: pega o que estava sendo gravado na leitura anterior
  const guardar = (linhas) => { for (const l of linhas) { mapa.set(l.id, l); if (l.mexido_em && (!marca || l.mexido_em > marca)) marca = l.mexido_em; } };
  const tudo = async () => {
    const linhas = await todas(() => filtrar(sb.from(tabela).select(colunas)).order("id"));
    mapa = new Map(); marca = null; guardar(linhas);
  };
  return async function ler({ completo = false } = {}) {
    if (!mapa || !marca || completo) await tudo();
    else {
      try {
        // a folga só vale para mudança recente; marca antiga (ex.: carga em lote de dias atrás) não é relida inteira
        const recente = Date.now() - new Date(marca).getTime() < 15 * 60 * 1000;
        const desde = new Date(new Date(marca).getTime() - FOLGA).toISOString();
        const novas = await todas(() => { const q = filtrar(sb.from(tabela).select(colunas)); return (recente ? q.gte("mexido_em", desde) : q.gt("mexido_em", marca)).order("id"); });
        guardar(novas);
        const { count, error } = await filtrar(sb.from(tabela).select("id", { count: "exact", head: true }));
        if (error || count !== mapa.size) await tudo();
      } catch (e) { await tudo(); }
    }
    const lista = [...mapa.values()];
    return ordenar ? lista.sort(ordenar) : lista;
  };
}
/** Comparadores para ordenar no aparelho (a recarga parcial chega fora de ordem) */
export const porCampos = (...campos) => (a, b) => {
  for (const c of campos) {
    const desc = c[0] === "-", k = desc ? c.slice(1) : c;
    const x = a[k], y = b[k];
    if (x === y) continue;
    if (x == null) return 1;
    if (y == null) return -1;
    const r = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    if (r) return desc ? -r : r;
  }
  return 0;
};
