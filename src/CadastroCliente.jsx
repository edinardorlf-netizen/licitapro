// =====================================================================
// LicitaPro · Orçamentos → 📝 Cadastrar cliente (05/12/2026, pedido do dono)
// Cadastro feito na visita, pelo celular: dados (CNPJ puxa a Receita), contato e os documentos
// exigidos para o cadastro, escaneados pela câmera (escaner.js → PDF) ou enviados como arquivo.
// Arquivos no Storage "clientes-docs" (<conta>/<cliente>/<arquivo>), lista em cliente_documentos.
// Lista de documentos editável em Orçamentos → Ajustes (orcamentos_config.dados.docs_cadastro).
// =====================================================================
import React, { useState, useEffect, useRef } from "react";
import { sb, errMsg, fmtData, chamarRobo } from "./util.js";
import { novaPagina, renderizar, montarPdf, lerDocs } from "./escaner.js";
import { soDig, fmtCnpj, normalizarTelefone, mascaraTelefone } from "./prospeccao.js";
import { fichaPdf, fichaTexto } from "./fichaCadastral.js";
import { juntarPdf } from "./juntarPdf.js";

const BUCKET = "clientes-docs";
const quem = (email) => String(email || "").split("@")[0].split(".")[0] || null;
const UFS = "AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO".split(" ");
const VAZIO = { nome: "", fantasia: "", cnpj_cpf: "", inscricao_estadual: "", endereco: "", bairro: "", cidade: "", uf: "", cep: "", telefone: "", whatsapp: "", email: "", contato_nome: "", contato_cargo: "", segmento: "", obs: "" };
const slug = (s) => String(s || "doc").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);

const titulo = (s) => String(s || "").toLowerCase().split(" ").map((w) => (/^(de|da|do|das|dos|e)$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");

/** O que falta no cadastro: dados (campos vazios) e documentos obrigatórios ainda não entregues */
const CAMPOS_CADASTRO = [["cnpj_cpf", "CNPJ/CPF"], ["inscricao_estadual", "inscrição estadual"], ["endereco", "endereço"], ["bairro", "bairro"], ["cidade", "cidade"], ["cep", "CEP"], ["telefone", "telefone/WhatsApp"], ["email", "e-mail"], ["contato_nome", "responsável"]];
export function pendencias(c, tiposDocs, docsLista) {
  const vazio = (k) => !String((c || {})[k] || "").trim();
  const dados = CAMPOS_CADASTRO.filter(([k]) => {
    if (k === "telefone") return vazio("telefone") && vazio("whatsapp");
    if (k === "inscricao_estadual" && soDig(c.cnpj_cpf).length === 11) return false; // pessoa física não tem IE
    return vazio(k);
  }).map(([, n]) => n);
  const disp = (c || {}).docs_dispensados || {};
  const docs = (docsLista || []).filter((d) => d.obrigatorio && !(tiposDocs || []).includes(d.nome) && !disp[d.nome]).map((d) => d.nome);
  return { dados, docs, total: dados.length + docs.length };
}
export const resumoPendencias = (p) => "faltam " + [p.dados.length ? `${p.dados.length} dado(s)` : "", p.docs.length ? `${p.docs.length} documento(s)` : ""].filter(Boolean).join(" e ");

/** Dados públicos do CNPJ (Receita, minhareceita.org) para preencher o cadastro */
async function receitaPorCnpj(cnpj) {
  const d = soDig(cnpj);
  if (d.length !== 14) throw new Error("CNPJ precisa ter 14 números.");
  const r = await fetch(`https://minhareceita.org/${d}`);
  if (r.status === 404) throw new Error("CNPJ não encontrado na Receita.");
  if (!r.ok) throw new Error("A Receita não respondeu agora. Preencha à mão ou tente de novo.");
  const j = await r.json();
  const tel = normalizarTelefone(j.ddd_telefone_1) || normalizarTelefone(j.ddd_telefone_2);
  return {
    dados: {
      cnpj_cpf: fmtCnpj(d), nome: j.razao_social || "", fantasia: j.nome_fantasia || "",
      endereco: [[j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(" "), j.numero, j.complemento].filter(Boolean).join(", "),
      bairro: j.bairro || "", cidade: titulo(j.municipio),
      uf: j.uf || "", cep: j.cep ? String(j.cep).replace(/^(\d{5})(\d{3})$/, "$1-$2") : "",
      telefone: tel ? tel.tel : "", whatsapp: tel && tel.celular ? tel.tel : "", email: (j.email || "").toLowerCase(),
    },
    info: [j.descricao_situacao_cadastral && `Situação: ${j.descricao_situacao_cadastral}`, j.cnae_fiscal_descricao && `Atividade: ${j.cnae_fiscal_descricao}`].filter(Boolean).join(" · "),
    ativa: String(j.descricao_situacao_cadastral || "").toUpperCase() === "ATIVA",
  };
}

export default function CadastroCliente({ ctx, pode, cfg, cliente, prospect, clientes, onSalvo, onFechar, onOrcamento, onAbrirCliente }) {
  const ufConta = (ctx.config && ((ctx.config.ufs || [])[0] || ctx.config.uf)) || "MG"; // estado da empresa
  const docsLista = lerDocs(cfg.docs_cadastro);
  const ini = () => {
    if (cliente) return { ...VAZIO, ...Object.fromEntries(Object.keys(VAZIO).map((k) => [k, cliente[k] || (k === "uf" ? ufConta : "")])) };
    if (prospect) {
      const tels = [...(prospect.telefones_manuais || []), ...(prospect.telefones_cnes || []), ...(prospect.telefones_receita || [])];
      const cel = tels.map((t) => normalizarTelefone(t)).find((t) => t && t.celular);
      return { ...VAZIO, nome: prospect.razao_social || "", fantasia: prospect.nome_fantasia || "", cnpj_cpf: prospect.cnpj ? fmtCnpj(prospect.cnpj) : "",
        endereco: [prospect.logradouro, prospect.numero, prospect.complemento].filter(Boolean).join(", "), bairro: prospect.bairro || "", cidade: prospect.cidade || "", uf: prospect.uf || ufConta,
        cep: prospect.cep || "", telefone: tels[0] || "", whatsapp: cel ? cel.tel : "", email: prospect.email_manual || prospect.email_cnes || prospect.email_receita || "",
        contato_nome: prospect.contato_nome || "", contato_cargo: prospect.contato_cargo || "", segmento: prospect.segmento || "", obs: prospect.obs || "" };
    }
    return { ...VAZIO, uf: ufConta };
  };
  const [f, setF] = useState(ini);
  const [id, setId] = useState(cliente ? cliente.id : null);
  const [codigo, setCodigo] = useState(cliente ? cliente.codigo : null);
  const conta = useRef(cliente ? cliente.conta_id : null);
  const [dispensados, setDispensados] = useState((cliente && cliente.docs_dispensados) || {});
  const [docs, setDocs] = useState([]);
  const [carregado, setCarregado] = useState(false);
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [escaneando, setEscaneando] = useState(null); // { tipo, validade }
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const carregarDocs = async (cid) => {
    if (!cid) return;
    const { data, error } = await sb.from("cliente_documentos").select("*").eq("cliente_id", cid).order("enviado_em", { ascending: false });
    if (error) return ctx.notify(errMsg(error));
    setDocs(data || []); setCarregado(true);
  };
  useEffect(() => { carregarDocs(id); }, []);

  const dup = soDig(f.cnpj_cpf).length >= 11 && (clientes || []).find((c) => c.id !== id && soDig(c.cnpj_cpf) === soDig(f.cnpj_cpf));
  const faltam = docsLista.filter((d) => d.obrigatorio && !docs.some((x) => x.tipo === d.nome) && !dispensados[d.nome]);
  const pend = pendencias({ ...f, docs_dispensados: dispensados }, docs.map((x) => x.tipo), docsLista);
  const [procura, setProcura] = useState("");
  const achados = !id && procura.trim().length >= 2 ? (clientes || []).filter((c) => {
    const q = procura.trim().toUpperCase(), qd = soDig(procura);
    return `${c.codigo} ${c.nome} ${c.fantasia || ""} ${c.cidade || ""}`.toUpperCase().includes(q) || (qd.length >= 3 && soDig(c.cnpj_cpf).includes(qd));
  }).slice(0, 8) : [];

  const [buscando, setBuscando] = useState(false);
  const jaBuscado = useRef(cliente || prospect ? soDig((cliente || {}).cnpj_cpf || (prospect || {}).cnpj) : "");
  const buscar = async (cnpj = f.cnpj_cpf) => {
    const d = soDig(cnpj);
    if (d.length !== 14) { setInfoIE(""); setInfo(d.length === 11 ? "⚠ CPF não tem consulta na Receita: preencha os dados à mão." : d.length > 14 ? "⚠ O CNPJ tem 14 números: confira o que foi digitado." : `⚠ Digite os 14 números do CNPJ (faltam ${14 - d.length}).`); return; }
    jaBuscado.current = d;
    setBusy(true); setBuscando(true); setInfo("🔎 Buscando na Receita…"); setInfoIE("");
    try {
      const r = await receitaPorCnpj(d);
      setF((x) => ({ ...x, ...Object.fromEntries(Object.entries(r.dados).filter(([k, v]) => v && (["cnpj_cpf", "nome", "fantasia", "endereco", "bairro", "cidade", "uf", "cep"].includes(k) || !x[k]))) }));
      setInfo((r.ativa ? "✓ " : "⚠ ") + r.info + (r.dados.endereco ? "" : " · A Receita não tem a rua/número deste CNPJ (só bairro, cidade e CEP): preencha o endereço à mão."));
      await buscarIE(r.dados.cnpj_cpf, r.dados.uf || f.uf);
    } catch (e) { setInfo("⚠ " + errMsg(e)); }
    setBusy(false); setBuscando(false);
  };
  // digitou ou colou os 14 números de um CNPJ novo: busca sozinho
  useEffect(() => {
    const d = soDig(f.cnpj_cpf);
    const existente = !id && (clientes || []).some((c) => soDig(c.cnpj_cpf) === d);
    if (pode && d.length === 14 && d !== jaBuscado.current && !buscando && !existente) buscar(d);
  }, [f.cnpj_cpf]);
  /** Inscrição estadual pela SEFAZ (CCC, função licita-ie com o certificado A1 da empresa) */
  const [infoIE, setInfoIE] = useState("");
  const [naoContrib, setNaoContrib] = useState(false);
  const buscarIE = async (cnpj, uf) => {
    setInfoIE("Consultando a inscrição estadual na SEFAZ…");
    try {
      const r = await chamarRobo({ acao: "consultar", cnpj: soDig(cnpj), uf: uf || "MG" }, "licita-ie");
      if (r.ok && r.inscricoes.length) {
        const hab = r.inscricoes.filter((x) => x.situacao === "habilitado");
        const esc = hab[0] || r.inscricoes[0];
        set("inscricao_estadual", esc.ie);
        const outras = r.inscricoes.filter((x) => x !== esc).map((x) => `${x.ie} (${x.situacao})`);
        setInfoIE(`${esc.situacao === "habilitado" ? "✓" : "⚠"} IE ${esc.ie} pela SEFAZ-${r.uf}: ${esc.situacao}${esc.regime ? ` · ${esc.regime}` : ""}${outras.length ? ` · outras: ${outras.join(", ")}` : ""}`);
      } else if (r.nao_contribuinte) { setNaoContrib(true); setInfoIE(`SEFAZ-${r.uf}: este CNPJ não é contribuinte do ICMS, então não tem inscrição estadual (comum em clínica, consultório e serviço). Toque em "Isento" ao lado da inscrição estadual para registrar.`); }
      else setInfoIE(`IE: ${r.mensagem || "a SEFAZ não respondeu"}${r.motivo ? "" : " · preencha à mão"}`);
    } catch (e) { setInfoIE(`⚠ IE pela SEFAZ: ${errMsg(e)} · preencha à mão`); }
  };

  /** Grava o cliente (cria se for novo). Devolve o id. */
  const gravar = async (aviso = true) => {
    if (!String(f.nome).trim()) { ctx.notify("Informe a razão social / nome do cliente."); return null; }
    if (dup) { ctx.notify(`Esse CNPJ/CPF já está cadastrado: ${dup.codigo} · ${dup.nome}.`); return null; }
    const dados = { ...Object.fromEntries(Object.keys(VAZIO).map((k) => [k, String(f[k] || "").trim() || null])), docs_dispensados: dispensados };
    if (dados.cnpj_cpf && soDig(dados.cnpj_cpf).length === 14) dados.cnpj_cpf = fmtCnpj(dados.cnpj_cpf);
    for (const k of ["telefone", "whatsapp"]) { const t = normalizarTelefone(dados[k]); if (t) dados[k] = t.tel; }
    const status = pend.total ? "em_andamento" : "completo";
    const r = id
      ? await sb.from("clientes").update({ ...dados, cadastro_status: status, alterado_em: new Date().toISOString() }).eq("id", id).select().single()
      : await sb.from("clientes").insert({ ...dados, cadastro_status: status, cadastrado_por: quem(ctx.email), prospect_id: prospect ? prospect.id : null }).select().single();
    if (r.error) { ctx.notify(errMsg(r.error)); return null; }
    if (!id && prospect) {
      await sb.from("prospects").update({ cliente_id: r.data.id, status: "cadastrado", historico: [...(prospect.historico || []), { em: new Date().toISOString(), tipo: "📝 Cadastro", resumo: `Cadastrado em Clientes (código ${r.data.codigo})`, por: quem(ctx.email) }] }).eq("id", prospect.id);
    }
    setId(r.data.id); setCodigo(r.data.codigo); conta.current = r.data.conta_id;
    if (aviso) ctx.notify(id ? "Cadastro atualizado" : `Cliente cadastrado (código ${r.data.codigo})`);
    onSalvo && onSalvo(r.data);
    return r.data.id;
  };
  const salvar = async () => { setBusy(true); await gravar(); setBusy(false); };

  const enviar = async (tipo, blob, extra) => {
    const cid = id || (await gravar(false));
    if (!cid) return false;
    if (!conta.current) conta.current = ((await sb.from("clientes").select("conta_id").eq("id", cid).single()).data || {}).conta_id;
    if (!conta.current) { ctx.notify("Não consegui identificar a empresa. Entre de novo."); return false; }
    const ext = blob.type === "application/pdf" ? "pdf" : blob.type === "image/png" ? "png" : "jpg";
    const nome = `${slug(tipo)}_${new Date().toISOString().slice(0, 10)}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
    const caminho = `${conta.current}/${cid}/${nome}`;
    const up = await sb.storage.from(BUCKET).upload(caminho, blob, { contentType: blob.type, upsert: false });
    if (up.error) { ctx.notify("Não enviou o arquivo: " + errMsg(up.error)); return false; }
    const { error } = await sb.from("cliente_documentos").insert({ cliente_id: cid, tipo, caminho, nome_arquivo: nome, paginas: extra.paginas || null, bytes: blob.size, validade: extra.validade || null, enviado_por: quem(ctx.email) });
    if (error) { await sb.storage.from(BUCKET).remove([caminho]); ctx.notify(errMsg(error)); return false; }
    await carregarDocs(cid);
    ctx.notify(`${tipo}: enviado ✓`);
    return true;
  };
  // depois de enviar um documento, atualiza o status do cadastro (completo quando não falta obrigatório)
  useEffect(() => {
    if (!id || !carregado || !pode) return;
    const st = pend.total ? "em_andamento" : "completo";
    sb.from("clientes").update({ cadastro_status: st }).eq("id", id).neq("cadastro_status", st).then(() => {});
  }, [docs.length, carregado, dispensados]);

  /** Marca (ou desfaz) um documento como isento/dispensado; grava na hora (cria o cliente se ainda não foi salvo) */
  const dispensar = async (nome, motivo) => {
    const novo = { ...dispensados };
    if (motivo) novo[nome] = { motivo, por: quem(ctx.email), em: new Date().toISOString() }; else delete novo[nome];
    setBusy(true);
    try {
      if (!id) { setDispensados(novo); setBusy(false); return ctx.notify("Marcado. Toque em Salvar cadastro para gravar."); }
      const { error } = await sb.from("clientes").update({ docs_dispensados: novo }).eq("id", id);
      if (error) return ctx.notify(errMsg(error));
      setDispensados(novo);
      ctx.notify(motivo ? `${nome}: ${motivo.toLowerCase()} ✓` : `${nome}: voltou a ser pedido`);
    } finally { setBusy(false); }
  };

  const anexar = async (d, file) => {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return ctx.notify("Arquivo grande demais (máximo 20 MB).");
    if (!/^(application\/pdf|image\/(jpeg|png))$/.test(file.type)) return ctx.notify("Envie PDF, JPG ou PNG.");
    const validade = d.validade ? prompt(`Validade de "${d.nome}" (dd/mm/aaaa) — deixe vazio se não tiver:`) : "";
    setBusy(true);
    await enviar(d.nome, file, { validade: dataISO(validade) });
    setBusy(false);
  };
  const ver = async (x) => {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(x.caminho, 600);
    if (error) return ctx.notify(errMsg(error));
    window.open(data.signedUrl, "_blank", "noopener");
  };
  const apagar = async (x) => {
    if (!confirm(`Apagar o arquivo de "${x.tipo}"? Não dá para desfazer.`)) return;
    const rm = await sb.storage.from(BUCKET).remove([x.caminho]);
    if (rm.error) return ctx.notify(errMsg(rm.error));
    await sb.from("cliente_documentos").delete().eq("id", x.id);
    carregarDocs(id);
  };

  /* ---- Ficha cadastral (PDF): baixar, imprimir, WhatsApp ---- */
  const [comDocs, setComDocs] = useState(true);
  const [prontos, setProntos] = useState(null); // arquivos prontos quando o celular pede um 2º toque para compartilhar
  const [empresa, setEmpresa] = useState(null); // quem emite a ficha: dados da proposta (Mirafarma) + logo da conta
  useEffect(() => {
    (async () => {
      let d = {};
      try { const r = await sb.from("empresa_proposta").select("dados").limit(1); d = (r.data && r.data[0] && r.data[0].dados) || {}; } catch { /* sem permissão */ }
      if (!d.razao) try { const r = await sb.from("empresas").select("nome,cnpj").eq("ativa", true).limit(1); if (r.data && r.data[0]) d = { razao: r.data[0].nome, cnpj: r.data[0].cnpj }; } catch { /* idem */ }
      setEmpresa({ nome: d.razao || (ctx.conta && ctx.conta.nome) || "", cnpj: d.cnpj || "", endereco: d.endereco || "", cidade: d.cidade || "", email: d.email || "", logo: (ctx.conta && ctx.conta.logo) || null });
    })();
  }, []);
  const nomeFicha = () => `Ficha cadastral - ${slug(f.fantasia || f.nome).replace(/_/g, " ")}.pdf`;
  const gerarFicha = async () => {
    const cid = pode ? await gravar(false) : id; // grava o que foi digitado antes de montar a ficha
    if (!cid) return null;
    const lista = docsLista.map((d) => ({ ...d, entregue: docs.find((x) => x.tipo === d.nome) || null, dispensado: dispensados[d.nome] || null }))
      .concat(extras.map((x) => ({ nome: x.tipo, obrigatorio: false, entregue: x })));
    return fichaPdf({ cli: f, empresa: empresa || { nome: (ctx.conta && ctx.conta.nome) || "", logo: ctx.conta && ctx.conta.logo }, docs: lista, por: (cliente && cliente.cadastrado_por) || quem(ctx.email), codigo });
  };
  const baixarBlob = (blob, nome) => { const u = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = u; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); };
  /** Ficha + (se marcado) os documentos do cliente num PDF só, na ordem da lista de documentos */
  const juntos = comDocs && docs.length > 0;
  const nomeArquivo = () => juntos ? nomeFicha().replace(/^Ficha cadastral/, "Ficha cadastral e documentos") : nomeFicha();
  const montarArquivo = async () => {
    const b = await gerarFicha();
    if (!b || !juntos) return b;
    const ordem = (x) => { const i = docsLista.findIndex((d) => d.nome === x.tipo); return i < 0 ? 999 : i; };
    const lista = [...docs].sort((a, c) => ordem(a) - ordem(c) || String(a.enviado_em).localeCompare(String(c.enviado_em)));
    const arqs = [];
    for (const x of lista) {
      const { data, error } = await sb.storage.from(BUCKET).download(x.caminho);
      if (error || !data) { ctx.notify(`Não baixei "${x.tipo}": ${errMsg(error)}`); continue; }
      arqs.push({ blob: data, nome: x.tipo });
    }
    const r = await juntarPdf(b, arqs);
    if (r.pulados.length) ctx.notify(`Não consegui juntar: ${r.pulados.join(", ")} (arquivo com defeito ou protegido).`);
    return r.blob;
  };
  const baixarFicha = async () => { setBusy(true); try { const b = await montarArquivo(); if (b) baixarBlob(b, nomeArquivo()); } catch (e) { ctx.notify(errMsg(e)); } setBusy(false); };
  const imprimirFicha = async () => {
    const janela = ctx.celular ? window.open("", "_blank") : null; // abre já no toque (o celular bloqueia janela aberta depois)
    setBusy(true);
    try {
      const b = await montarArquivo();
      if (!b) { janela && janela.close(); return; }
      const u = URL.createObjectURL(b);
      if (janela) { janela.location.href = u; return; }
      const fr = document.createElement("iframe");
      fr.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
      fr.src = u; document.body.appendChild(fr);
      fr.onload = () => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch { window.open(u, "_blank"); } setTimeout(() => fr.remove(), 60000); };
    } catch (e) { ctx.notify(errMsg(e)); } finally { setBusy(false); }
  };
  const compartilhar = async (arqs) => {
    const texto = fichaTexto(f, codigo);
    if (navigator.canShare && navigator.canShare({ files: arqs })) {
      try { await navigator.share({ files: arqs, title: nomeFicha().replace(/\.pdf$/, ""), text: texto }); setProntos(null); return; }
      catch (e) { if (e && e.name === "AbortError") { setProntos(null); return; } setProntos(arqs); return; } // tempo do toque passou: pede "Enviar agora"
    }
    // computador / navegador sem compartilhar arquivo: baixa os arquivos e abre o WhatsApp com o resumo
    arqs.forEach((a) => baixarBlob(a, a.name));
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
    ctx.notify("Arquivos baixados: anexe-os na conversa do WhatsApp que abriu.");
  };
  const enviarZap = async () => {
    setBusy(true); setProntos(null);
    try {
      const b = await montarArquivo();
      if (!b) return;
      await compartilhar([new File([b], nomeArquivo(), { type: "application/pdf" })]);
    } catch (e) { ctx.notify(errMsg(e)); } finally { setBusy(false); }
  };

  const campo = (k, rot, flex = "1 1 200px", props = {}) => (
    <label className="stack" style={{ gap: 2, flex }}><span className="hint">{rot}</span>
      <input className="input" value={f[k] || ""} disabled={!pode} {...props}
        onChange={(e) => set(k, k === "telefone" || k === "whatsapp" ? mascaraTelefone(e.target.value, f[k]) : e.target.value)}
        onBlur={k === "telefone" || k === "whatsapp" ? (e) => { const t = normalizarTelefone(e.target.value); if (t) set(k, t.tel); } : undefined} /></label>
  );
  const extras = docs.filter((x) => !docsLista.some((d) => d.nome === x.tipo));

  if (escaneando) return <Escaner doc={escaneando} onCancelar={() => setEscaneando(null)}
    onPronto={async (blob, paginas, validade) => { setBusy(true); const ok = await enviar(escaneando.nome, blob, { paginas, validade }); setBusy(false); if (ok) setEscaneando(null); return ok; }} />;

  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="card stack" style={{ gap: 10 }}>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <b style={{ flex: 1 }}>{id ? `Cliente ${codigo} · ${f.fantasia || f.nome}` : "Novo cliente (cadastro na visita)"}</b>
          {id && <span className="tag" style={{ color: pend.total ? "var(--amber)" : "var(--green)" }}>{pend.total ? resumoPendencias(pend) : "✓ cadastro completo"}</span>}
          {onFechar && <button className="btn ghost sm" onClick={onFechar}>← Voltar</button>}
        </div>
        {!id && onAbrirCliente && (clientes || []).length > 0 && <div className="stack" style={{ gap: 6, padding: "8px 10px", borderRadius: 8, background: "var(--bg, #F8FAFC)", border: "1px dashed var(--line)" }}>
          <input className="input" placeholder="Já é cliente? Procure pelo CNPJ ou nome para completar o cadastro" value={procura} onChange={(e) => setProcura(e.target.value)} />
          {procura.trim().length >= 2 && !achados.length && <span className="hint">Nenhum cliente com esse CNPJ ou nome. Preencha abaixo para cadastrar.</span>}
          {achados.map((c) => <div key={c.id} className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span style={{ flex: "1 1 200px", minWidth: 0 }}><b>{c.codigo} · {c.fantasia || c.nome}</b><span className="hint"> {c.cnpj_cpf || "sem CNPJ"}{c.cidade ? ` · ${c.cidade}` : ""}</span></span>
            <button className="btn sm" onClick={() => onAbrirCliente(c)}>Abrir e completar</button></div>)}
        </div>}
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          {campo("cnpj_cpf", "CNPJ ou CPF", "1 1 200px", { inputMode: "numeric" })}
          {pode && <button className="btn" onClick={() => buscar()} disabled={buscando}
            style={{ background: "var(--accent)", borderColor: "var(--accent)", color: "#fff", fontWeight: 700, minHeight: 42, padding: "0 16px", boxShadow: "0 2px 8px rgba(0,0,0,.15)" }}>
            {buscando ? "⏳ Buscando…" : "🔎 Buscar na Receita"}</button>}
          {pode && !info && !id && <span className="hint" style={{ flex: "1 1 100%" }}>Digite o CNPJ: os dados da Receita e a inscrição estadual (SEFAZ-MG) entram sozinhos.</span>}
          {(info || infoIE) && <div style={{ flex: "1 1 100%", padding: "8px 10px", borderRadius: 8, fontSize: 13, background: /^⚠/.test(info) ? "#FEF3C7" : "#ECFDF5", border: `1px solid ${/^⚠/.test(info) ? "#F59E0B" : "#10B981"}` }}>
            {info && <div>{info}</div>}{infoIE && <div>{infoIE}</div>}</div>}
          {dup && <div className="row-inline" style={{ flex: "1 1 100%", gap: 8, flexWrap: "wrap", alignItems: "center", padding: "8px 10px", borderRadius: 8, background: "#FEF3C7", border: "1px solid #F59E0B" }}>
            <span style={{ flex: "1 1 200px" }}>Esse CNPJ/CPF já é o cliente <b>{dup.codigo} · {dup.fantasia || dup.nome}</b>.</span>
            {onAbrirCliente && <button className="btn sm" onClick={() => onAbrirCliente(dup)}>Abrir e completar o cadastro</button>}</div>}
        </div>
        {id && pend.total > 0 && <div style={{ padding: "8px 10px", borderRadius: 8, fontSize: 13, background: "#FEF3C7", border: "1px solid #F59E0B" }}>
          <b>Para completar o cadastro:</b>
          {pend.dados.length > 0 && <div>• Dados: {pend.dados.join(", ")}{soDig(f.cnpj_cpf).length === 14 && pode ? " · toque em 🔎 Buscar na Receita para puxar o que existir" : ""}</div>}
          {pend.docs.length > 0 && <div>• Documentos: {pend.docs.join(", ")} (lá embaixo, 📷 Escanear ou 📎 Arquivo)</div>}
        </div>}
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          {campo("nome", "Razão social / nome *", "2 1 260px")}{campo("fantasia", "Nome fantasia", "1 1 200px")}<div className="row-inline" style={{ gap: 6, flex: "1 1 220px", alignItems: "flex-end" }}>
            {campo("inscricao_estadual", "Inscrição estadual", "1 1 140px")}
            {pode && (/^isent/i.test(f.inscricao_estadual || "")
              ? <button className="btn ghost sm" style={{ minHeight: 42 }} onClick={() => set("inscricao_estadual", "")}>Desfazer isento</button>
              : <button className="btn sm" style={{ minHeight: 42, ...(naoContrib ? { background: "var(--amber)", borderColor: "var(--amber)", color: "#fff" } : {}) }} onClick={() => { set("inscricao_estadual", "ISENTO"); ctx.notify("Inscrição estadual: ISENTO (toque em Salvar para gravar)"); }}>Isento</button>)}
          </div>
        </div>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          {campo("endereco", "Endereço (rua, nº, complemento)", "3 1 260px")}{campo("bairro", "Bairro", "1 1 140px")}
          {campo("cidade", "Cidade", "1 1 140px")}
          <label className="stack" style={{ gap: 2, flex: "0 1 80px" }}><span className="hint">UF</span><select className="input" value={f.uf || ""} disabled={!pode} onChange={(e) => set("uf", e.target.value)}>{UFS.map((u) => <option key={u}>{u}</option>)}</select></label>
          {campo("cep", "CEP", "0 1 110px", { inputMode: "numeric" })}
        </div>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          {campo("contato_nome", "Responsável / com quem falar", "1 1 180px")}{campo("contato_cargo", "Cargo", "1 1 130px")}
          {campo("telefone", "Telefone", "1 1 140px", { inputMode: "tel", placeholder: "(38) 9 9999-9999" })}
          <div className="stack" style={{ gap: 4, flex: "1 1 140px" }}>
            {campo("whatsapp", "WhatsApp", "1 1 auto", { inputMode: "tel", placeholder: "(38) 9 9999-9999" })}
            {pode && soDig(f.telefone).length >= 10 && soDig(f.whatsapp) !== soDig(f.telefone) &&
              <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => set("whatsapp", f.telefone)}>📱 Mesmo número do telefone</button>}
          </div>{campo("email", "E-mail", "1 1 200px", { inputMode: "email" })}
        </div>
        <label className="stack" style={{ gap: 2 }}><span className="hint">Observações (o que compra, prazo, entrega…)</span>
          <textarea className="input" rows={2} value={f.obs || ""} disabled={!pode} onChange={(e) => set("obs", e.target.value)} /></label>
        {pode && <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="btn" onClick={salvar} disabled={busy}>{id ? "Salvar alterações" : "Salvar cadastro"}</button>
          {id && onOrcamento && <button className="btn ghost" onClick={() => onOrcamento(id)}>🧾 Fazer orçamento</button>}
        </div>}
      </div>

      <div className="card stack" style={{ gap: 8 }}>
        <b>📎 Documentos para o cadastro</b>
        <span className="hint">Toque em 📷 Escanear para fotografar o documento (pode ter várias páginas; vira um PDF). Ou envie um arquivo que o cliente já tem. {!id && "O cliente é salvo junto com o primeiro documento."}</span>
        {docsLista.map((d) => {
          const tem = docs.filter((x) => x.tipo === d.nome);
          return (
            <div key={d.nome} className="stack" style={{ gap: 4, padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
              <div className="row-inline" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ flex: "1 1 220px" }}>{tem.length ? "✅" : dispensados[d.nome] ? "➖" : d.obrigatorio ? "⬜" : "▫️"} {d.nome}{d.obrigatorio ? <span style={{ color: "var(--red)" }}> *</span> : <span className="hint"> (se tiver)</span>}
                  {dispensados[d.nome] && <span className="tag" style={{ marginLeft: 6, color: "var(--accent)" }}>{dispensados[d.nome].motivo}{dispensados[d.nome].por ? ` · ${dispensados[d.nome].por}` : ""}{dispensados[d.nome].em ? ` · ${fmtData(dispensados[d.nome].em)}` : ""}</span>}</span>
                {pode && !tem.length && (dispensados[d.nome]
                  ? <button className="btn ghost sm" onClick={() => dispensar(d.nome, null)} disabled={busy}>Desfazer</button>
                  : <><button className="btn ghost sm" onClick={() => dispensar(d.nome, "Isento")} disabled={busy}>Isento</button>
                    <button className="btn ghost sm" onClick={() => dispensar(d.nome, "Dispensado")} disabled={busy}>Dispensado</button></>)}
                {pode && !dispensados[d.nome] && <>
                  <button className="btn sm" onClick={() => setEscaneando(d)} disabled={busy}>📷 Escanear</button>
                  <label className="btn ghost sm" style={{ cursor: "pointer" }}>📎 Arquivo<input type="file" accept="application/pdf,image/jpeg,image/png" hidden onChange={(e) => { anexar(d, e.target.files[0]); e.target.value = ""; }} /></label>
                </>}
              </div>
              {tem.map((x) => <LinhaDoc key={x.id} x={x} pode={pode} ver={ver} apagar={apagar} />)}
            </div>
          );
        })}
        {extras.length > 0 && <div className="stack" style={{ gap: 4 }}><b style={{ fontSize: 13 }}>Outros</b>{extras.map((x) => <LinhaDoc key={x.id} x={x} pode={pode} ver={ver} apagar={apagar} mostrarTipo />)}</div>}
        {pode && <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => { const n = prompt("Nome do documento:"); if (n && n.trim()) setEscaneando({ nome: n.trim(), validade: true }); }}>📷 Escanear outro documento</button>}
      </div>
      {(id || pode) && <div className="card stack" style={{ gap: 8 }}>
        <b>🧾 Ficha cadastral</b>
        <span className="hint">PDF com os dados e a lista de documentos (e, se marcado, os próprios documentos logo depois, num arquivo só), para cadastrar no outro sistema, imprimir ou mandar pelo WhatsApp.{pode && " Salva o que foi digitado antes de montar."}</span>
        <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button className="btn sm" onClick={baixarFicha} disabled={busy}>⬇ Baixar PDF</button>
          <button className="btn ghost sm" onClick={imprimirFicha} disabled={busy}>🖨 Imprimir</button>
          <button className="btn sm" style={{ background: "#25D366", borderColor: "#25D366" }} onClick={enviarZap} disabled={busy}>💬 Enviar pelo WhatsApp</button>
          {docs.length > 0 && <label className="row-inline hint" style={{ gap: 4 }}><input type="checkbox" checked={comDocs} onChange={(e) => setComDocs(e.target.checked)} /> com os {docs.length} documento(s) no mesmo PDF</label>}
        </div>
        {prontos && <button className="btn" style={{ background: "#25D366", borderColor: "#25D366", alignSelf: "flex-start" }} onClick={() => compartilhar(prontos)}>💬 Arquivos prontos: enviar agora</button>}
      </div>}
    </div>
  );
}

const dataISO = (s) => { const m = String(s || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); if (!m) return /^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s : null; const a = m[3].length === 2 ? "20" + m[3] : m[3]; return `${a}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; };

function LinhaDoc({ x, pode, ver, apagar, mostrarTipo }) {
  const hoje = new Date().toISOString().slice(0, 10);
  const vencido = x.validade && x.validade < hoje;
  return (
    <div className="row-inline" style={{ gap: 6, flexWrap: "wrap", alignItems: "center", paddingLeft: 22 }}>
      <span className="hint" style={{ flex: "1 1 200px" }}>{mostrarTipo ? `${x.tipo} · ` : ""}{fmtData(x.enviado_em)}{x.enviado_por ? ` por ${x.enviado_por}` : ""}{x.paginas ? ` · ${x.paginas} pág.` : ""} · {Math.max(1, Math.round((x.bytes || 0) / 1024))} KB
        {x.validade && <span style={{ color: vencido ? "var(--red)" : "var(--ink-2)", fontWeight: vencido ? 700 : 400 }}> · validade {fmtData(x.validade + "T12:00:00")}{vencido ? " (vencido)" : ""}</span>}</span>
      <button className="btn ghost sm" onClick={() => ver(x)}>👁 Ver</button>
      {pode && <button className="btn ghost sm" onClick={() => apagar(x)}>🗑</button>}
    </div>
  );
}

/* ---------------- Escaneador (câmera → páginas → PDF) ---------------- */
function Escaner({ doc, onCancelar, onPronto }) {
  const [paginas, setPaginas] = useState([]);
  const [validade, setValidade] = useState("");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState("");
  const camera = useRef(null), galeria = useRef(null);

  const adicionar = async (files) => {
    setErro(""); setBusy(true);
    try { const novas = []; for (const f of files) novas.push(await novaPagina(f)); setPaginas((p) => [...p, ...novas]); }
    catch (e) { setErro(errMsg(e)); }
    setBusy(false);
  };
  const mudar = (id, patch) => setPaginas((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const mover = (i, d) => setPaginas((ps) => { const n = [...ps]; const j = i + d; if (j < 0 || j >= n.length) return ps; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const salvar = async () => {
    if (!paginas.length) return;
    setBusy(true);
    try { const pdf = await montarPdf(paginas); await onPronto(pdf, paginas.length, validade || null); }
    catch (e) { setErro(errMsg(e)); }
    setBusy(false);
  };

  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row-inline" style={{ gap: 8, alignItems: "center" }}>
        <b style={{ flex: 1 }}>📷 {doc.nome}</b>
        <button className="btn ghost sm" onClick={onCancelar} disabled={busy}>Cancelar</button>
      </div>
      <span className="hint">Coloque o documento numa mesa, com boa luz e sem sombra, ocupando a foto toda. Uma foto por página.</span>
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn" onClick={() => camera.current.click()} disabled={busy}>📷 {paginas.length ? "Tirar mais uma página" : "Tirar foto"}</button>
        <button className="btn ghost sm" onClick={() => galeria.current.click()} disabled={busy}>🖼 Da galeria</button>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { adicionar([...e.target.files]); e.target.value = ""; }} />
        <input ref={galeria} type="file" accept="image/*" multiple hidden onChange={(e) => { adicionar([...e.target.files]); e.target.value = ""; }} />
      </div>
      {erro && <div style={{ color: "var(--red)" }}>⚠ {erro}</div>}
      <div className="row-inline" style={{ gap: 10, flexWrap: "wrap", alignItems: "flex-start" }}>
        {paginas.map((p, i) => (
          <div key={p.id} className="stack" style={{ gap: 4, width: 150, alignItems: "center" }}>
            <Miniatura p={p} />
            <span className="hint">Página {i + 1}</span>
            <div className="row-inline" style={{ gap: 2, flexWrap: "wrap", justifyContent: "center" }}>
              <button className="btn ghost sm" title="Girar" aria-label="Girar" onClick={() => mudar(p.id, { giro: (p.giro + 90) % 360 })}>↻</button>
              <button className="btn ghost sm" title="Subir" aria-label="Subir" onClick={() => mover(i, -1)} disabled={i === 0}>◀</button>
              <button className="btn ghost sm" title="Descer" aria-label="Descer" onClick={() => mover(i, 1)} disabled={i === paginas.length - 1}>▶</button>
              <button className="btn ghost sm" title="Tirar a página" aria-label="Tirar a página" onClick={() => setPaginas((ps) => ps.filter((x) => x.id !== p.id))}>🗑</button>
            </div>
            <label className="row-inline hint" style={{ gap: 4 }}><input type="checkbox" checked={p.documento} onChange={(e) => mudar(p.id, { documento: e.target.checked })} /> Melhorar (P&B)</label>
          </div>
        ))}
      </div>
      {paginas.length > 0 && <div className="row-inline" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        {doc.validade && <label className="stack" style={{ gap: 2 }}><span className="hint">Validade do documento (se tiver)</span><input type="date" className="input" value={validade} onChange={(e) => setValidade(e.target.value)} /></label>}
        <button className="btn" style={{ background: "var(--green)", borderColor: "var(--green)" }} onClick={salvar} disabled={busy}>{busy ? "Enviando…" : `✓ Salvar PDF (${paginas.length} pág.)`}</button>
      </div>}
    </div>
  );
}

function Miniatura({ p }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = renderizar(p), alvo = ref.current;
    const esc = Math.min(150 / c.width, 200 / c.height);
    alvo.width = Math.round(c.width * esc); alvo.height = Math.round(c.height * esc);
    alvo.getContext("2d").drawImage(c, 0, 0, alvo.width, alvo.height);
  }, [p.giro, p.documento, p.src]);
  return <canvas ref={ref} style={{ border: "1px solid var(--line-2)", borderRadius: 6, background: "#fff", maxWidth: 150 }} />;
}
