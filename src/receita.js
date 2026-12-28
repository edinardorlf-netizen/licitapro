// Dados públicos de um CNPJ na Receita Federal (minhareceita.org, direto do navegador).
// Usado no painel Auraxis para cadastrar a empresa cliente (17/12/2026, pedido do dono).
import { soDig, fmtCnpj, normalizarTelefone } from "./prospeccao.js";

const titulo = (s) => String(s || "").toLowerCase().split(" ").map((w) => (/^(de|da|do|das|dos|e)$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
const dataBr = (s) => (/^\d{4}-\d{2}-\d{2}/.test(s || "") ? s.slice(0, 10).split("-").reverse().join("/") : "");

/** Consulta o CNPJ e devolve os dados já arrumados para o cadastro */
export async function consultarCnpj(cnpj) {
  const d = soDig(cnpj);
  if (d.length !== 14) throw new Error("Digite o CNPJ com 14 números.");
  let r;
  try { r = await fetch(`https://minhareceita.org/${d}`); } catch { throw new Error("Sem resposta da Receita. Confira a internet e tente de novo."); }
  if (r.status === 404) throw new Error("CNPJ não encontrado na Receita.");
  if (r.status === 429) throw new Error("A Receita pediu para esperar um pouco. Tente de novo em 1 minuto.");
  if (!r.ok) throw new Error("A Receita não respondeu agora. Tente de novo ou preencha os dados.");
  const j = await r.json();
  const tel = normalizarTelefone(j.ddd_telefone_1) || normalizarTelefone(j.ddd_telefone_2);
  const cidade = titulo(j.municipio);
  const rua = [[j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(" "), j.numero, j.complemento].filter(Boolean).join(", ");
  const cep = j.cep ? String(j.cep).replace(/^(\d{5})(\d{3})$/, "$1-$2") : "";
  const socios = (j.qsa || []).map((s) => ({ nome: titulo(s.nome_socio), cargo: String(s.qualificacao_socio || "").replace(/^\d+-/, "").trim() }));
  const adm = socios.find((s) => /administrador/i.test(s.cargo)) || socios[0] || null;
  const situacao = j.descricao_situacao_cadastral || "";
  return {
    cnpj: fmtCnpj(d),
    razao: j.razao_social || "",
    fantasia: j.nome_fantasia || "",
    situacao,
    ativa: situacao.toUpperCase() === "ATIVA",
    atividade: j.cnae_fiscal_descricao || "",
    abertura: dataBr(j.data_inicio_atividade),
    porte: j.porte || "",
    simples: j.opcao_pelo_simples === true ? "Sim" : j.opcao_pelo_simples === false ? "Não" : "",
    rua, bairro: titulo(j.bairro), cidade, uf: j.uf || "", cep,
    endereco: [rua, titulo(j.bairro), [cidade, j.uf].filter(Boolean).join("-"), cep && `CEP ${cep}`].filter(Boolean).join(" – "),
    telefone: tel ? tel.tel : "",
    email: String(j.email || "").toLowerCase(),
    socios,
    representante: adm ? adm.nome.toUpperCase() : "",
    cargo: adm ? adm.cargo.toUpperCase() : "",
  };
}

/** Dados que vão para "Dados da empresa na proposta" (empresa_proposta.dados) */
export const dadosProposta = (r) => r ? {
  razao: r.razao.toUpperCase(), razao_assinatura: r.razao.toUpperCase(), cnpj: r.cnpj, endereco: r.endereco,
  cidade: [r.cidade, r.uf].filter(Boolean).join("-"), email: r.email, representante: r.representante, cargo: r.cargo,
} : null;
