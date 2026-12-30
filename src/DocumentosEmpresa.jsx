// Seção Documentos (29/12/2026, pedido do dono): certidões e documentos que a empresa usa nas licitações,
// com validade, arquivo, histórico das versões e aviso de vencimento. Para todas as empresas.
// Banco: empresa_documentos + RPC salvar_documento_empresa; arquivos no Storage privado "empresa-docs".
import React, { useEffect, useMemo, useState } from "react";
import { zipSync } from "fflate";
import { sb, errMsg, hojeChave, fmtData } from "./util.js";
import { paginasPdf } from "./estoque.js";
import { textoDaPagina } from "./financeiro.js";
import { baixar } from "./cotacao.js";
import { CATEGORIAS, TIPOS_COMUNS, nomeCategoria, lerCertidao, situacao, nomeNoZip } from "./documentosEmpresa.js";

const BUCKET = "empresa-docs";
const TIPOS_ARQ = ["application/pdf", "image/jpeg", "image/png"];
const dataBR = (iso) => (iso ? fmtData(iso + "T12:00:00") : "—");
const sa = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const ORDEM = { vencido: 0, vencendo: 1, ok: 2, sem: 3 };
const COR = { vencido: { background: "var(--red-soft)", color: "var(--red)" }, vencendo: null, ok: null, sem: null };
const linkSeguro = (u) => (/^https?:\/\//i.test(String(u || "").trim()) ? String(u).trim() : "");

function Etiqueta({ s }) {
  return <span className={"tag" + (s.k === "ok" ? " ok" : s.k === "vencendo" ? " warn" : "")} style={COR[s.k] || undefined}>{s.texto}</span>;
}

export default function DocumentosEmpresa({ ctx }) {
  const pode = !!ctx.podeEquipe;
  const hoje = hojeChave();
  const [docs, setDocs] = useState(null);
  const [filtro, setFiltro] = useState("todos");
  const [q, setQ] = useState("");
  const [form, setForm] = useState(null);   // { modo: 'novo' | 'alterar' | 'renovar', doc }
  const [hist, setHist] = useState(null);   // grupo aberto no histórico
  const [busy, setBusy] = useState(false);
  const empresas = ctx.empresas || [];
  const nomeEmpresa = (id) => { const e = empresas.find((x) => x.id === id); return e ? e.nome : ""; };

  const carregar = async () => {
    const { data, error } = await sb.from("empresa_documentos").select("*").order("criado_em", { ascending: false }).limit(3000);
    if (error) { ctx.notify(errMsg(error)); setDocs((d) => d || []); return; }
    setDocs(data || []);
  };
  useEffect(() => { carregar(); }, []);

  const atuais = useMemo(() => (docs || []).filter((d) => d.atual).map((d) => ({ ...d, sit: situacao(d, hoje), versoes: (docs || []).filter((x) => x.grupo === d.grupo).length }))
    .sort((a, b) => ORDEM[a.sit.k] - ORDEM[b.sit.k] || String(a.validade || "9").localeCompare(String(b.validade || "9")) || a.nome.localeCompare(b.nome)), [docs, hoje]);
  const conta = (k) => atuais.filter((d) => d.sit.k === k).length;
  const FILTROS = [["todos", "Todos", atuais.length], ["vencido", "🔴 Vencidos", conta("vencido")], ["vencendo", "🟡 Vencem em breve", conta("vencendo")], ["ok", "🟢 Em dia", conta("ok")], ["sem", "Sem validade", conta("sem")]];
  const pal = sa(q).split(/\s+/).filter(Boolean);
  const lista = atuais.filter((d) => filtro === "todos" || d.sit.k === filtro)
    .filter((d) => { const alvo = sa(`${d.nome} ${nomeCategoria(d.categoria)} ${d.numero || ""} ${nomeEmpresa(d.empresa_id)}`); return pal.every((p) => alvo.includes(p)); });

  const abrirArquivo = async (d) => {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(d.arquivo_caminho, 600);
    if (error || !data) return ctx.notify(errMsg(error || "Não consegui abrir o arquivo."));
    window.open(data.signedUrl, "_blank", "noopener");
  };

  const apagar = async (d) => {
    const versoes = (docs || []).filter((x) => x.grupo === d.grupo);
    if (!window.confirm(`Apagar "${d.nome}"${versoes.length > 1 ? ` e as ${versoes.length - 1} versão(ões) antiga(s)` : ""}?\n\nO arquivo também é apagado. Não dá para desfazer.`)) return;
    setBusy(true);
    const { error } = await sb.from("empresa_documentos").delete().eq("grupo", d.grupo);
    if (error) { setBusy(false); return ctx.notify(errMsg(error)); }
    const caminhos = versoes.map((x) => x.arquivo_caminho).filter(Boolean);
    if (caminhos.length) await sb.storage.from(BUCKET).remove(caminhos);
    setBusy(false); ctx.notify("Documento apagado."); carregar();
  };
  const apagarVersao = async (v) => {
    if (!window.confirm(`Apagar a versão antiga com validade ${dataBR(v.validade)}?\n\nNão dá para desfazer.`)) return;
    setBusy(true);
    const { error } = await sb.from("empresa_documentos").delete().eq("id", v.id).eq("atual", false);
    if (error) { setBusy(false); return ctx.notify(errMsg(error)); }
    if (v.arquivo_caminho) await sb.storage.from(BUCKET).remove([v.arquivo_caminho]);
    if ((docs || []).filter((x) => x.grupo === v.grupo).length <= 2) setHist(null);
    setBusy(false); carregar();
  };

  const baixarValidos = async () => {
    const validos = atuais.filter((d) => d.arquivo_caminho && d.sit.k !== "vencido");
    const fora = atuais.filter((d) => d.sit.k === "vencido").length, semArq = atuais.filter((d) => !d.arquivo_caminho && d.sit.k !== "vencido").length;
    if (!validos.length) return ctx.notify("Nenhum documento em dia com arquivo para baixar.");
    setBusy(true);
    try {
      const arqs = {}, usados = new Set(); let falhas = 0;
      for (const d of validos) {
        const { data, error } = await sb.storage.from(BUCKET).download(d.arquivo_caminho);
        if (error || !data) { falhas++; continue; }
        arqs[nomeNoZip(d, usados)] = [new Uint8Array(await data.arrayBuffer()), { level: 0 }];
      }
      if (!Object.keys(arqs).length) throw new Error("Não consegui baixar os arquivos. Tente de novo.");
      baixar(new Blob([zipSync(arqs)], { type: "application/zip" }), `Documentos ${(ctx.conta && ctx.conta.nome) || "da empresa"} ${hoje}.zip`);
      const partes = [`${Object.keys(arqs).length} documento(s) no arquivo.`];
      if (fora) partes.push(`${fora} vencido(s) ficaram de fora.`);
      if (semArq) partes.push(`${semArq} sem arquivo enviado.`);
      if (falhas) partes.push(`${falhas} não baixaram.`);
      ctx.notify(partes.join(" "));
    } catch (e) { ctx.notify(errMsg(e)); }
    setBusy(false);
  };

  if (docs === null) return <div className="card empty">Carregando…</div>;
  if (form) return <FormDoc ctx={ctx} modo={form.modo} doc={form.doc} onFim={(mudou) => { setForm(null); if (mudou) carregar(); }} />;

  const versoesDe = hist ? (docs || []).filter((x) => x.grupo === hist).sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em))) : [];
  const nVenc = conta("vencido"), nBreve = conta("vencendo");

  return (
    <div className="stack">
      <div className="top">
        <div><h1>Documentos</h1><p>Certidões e documentos da empresa para as licitações, com aviso de vencimento</p></div>
        <div className="row-inline">
          {atuais.some((d) => d.arquivo_caminho) && <button className="btn ghost" disabled={busy} onClick={baixarValidos}>⬇ Baixar os válidos (.zip)</button>}
          {pode && <button className="btn" disabled={busy} onClick={() => setForm({ modo: "novo", doc: null })}>➕ Novo documento</button>}
        </div>
      </div>

      {(nVenc > 0 || nBreve > 0) && (
        <div className={"banner " + (nVenc ? "bad" : "warn")}><span>
          {nVenc > 0 && <b>{nVenc} {nVenc === 1 ? "documento vencido" : "documentos vencidos"}. </b>}
          {nBreve > 0 && <b>{nBreve} {nBreve === 1 ? "vence" : "vencem"} em breve. </b>}
          Renove no órgão emissor e envie o arquivo novo em “🔄 Renovar”: a versão antiga fica guardada no histórico.
        </span></div>
      )}

      {!atuais.length ? (
        <div className="card empty"><b>Nenhum documento cadastrado</b>
          Cadastre aqui as certidões, o contrato social, o alvará, o balanço e os atestados que os editais pedem. Ao enviar o PDF de uma certidão, a validade é lida do arquivo e o sistema avisa antes de vencer.
        </div>
      ) : (
        <>
          <div className="row-inline" style={{ justifyContent: "space-between" }}>
            <div className="seg" role="tablist">{FILTROS.map(([k, nome, n]) => (
              <button key={k} role="tab" aria-selected={filtro === k} className={filtro === k ? "on" : ""} onClick={() => setFiltro(k)}>{nome}{n > 0 && <span className="cnt" style={{ marginLeft: 6 }}>{n}</span>}</button>
            ))}</div>
            <input className="input" style={{ maxWidth: 260 }} aria-label="Buscar documento" placeholder="Buscar pelo nome, tipo ou número" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {!lista.length ? <div className="card empty"><b>Nenhum documento aqui</b>Troque o filtro ou a busca.</div> : (
            <div className="card"><div style={{ overflowX: "auto" }}><table className="itab">
              <thead><tr><th>Documento</th><th>Emissão</th><th>Validade</th><th>Situação</th><th>Arquivo</th><th></th></tr></thead>
              <tbody>{lista.map((d) => { const link = linkSeguro(d.onde_emitir); return (
                <tr key={d.id}>
                  <td style={{ minWidth: 220 }}><b>{d.nome}</b><div className="hint">{[nomeCategoria(d.categoria), empresas.length > 1 && nomeEmpresa(d.empresa_id), d.numero && `nº ${d.numero}`].filter(Boolean).join(" · ")}</div>{d.obs && <div className="hint">{d.obs}</div>}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{dataBR(d.emissao)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{d.validade ? dataBR(d.validade) : "—"}</td>
                  <td><Etiqueta s={d.sit} /></td>
                  <td>{d.arquivo_caminho ? <button type="button" className="linkbtn" onClick={() => abrirArquivo(d)}>Abrir</button> : <span className="hint">sem arquivo</span>}</td>
                  <td style={{ minWidth: 200 }}><div className="row-inline" style={{ justifyContent: "flex-end", gap: 6 }}>
                    {link && <a className="btn ghost sm" href={link} target="_blank" rel="noopener noreferrer" title="Abre o site que emite este documento">Emitir ↗</a>}
                    {pode && <button className="btn ghost sm" disabled={busy} onClick={() => setForm({ modo: "renovar", doc: d })}>🔄 Renovar</button>}
                    {pode && <button className="btn ghost sm" disabled={busy} onClick={() => setForm({ modo: "alterar", doc: d })}>Alterar</button>}
                    {d.versoes > 1 && <button className="btn ghost sm" onClick={() => setHist(hist === d.grupo ? null : d.grupo)}>Histórico ({d.versoes - 1})</button>}
                    {pode && <button className="btn ghost sm" disabled={busy} onClick={() => apagar(d)}>Apagar</button>}
                  </div></td>
                </tr>
              ); })}</tbody>
            </table></div></div>
          )}
          {hist && versoesDe.length > 0 && (
            <div className="card stack">
              <div className="card-h"><h2>Histórico: {versoesDe[0].nome}</h2><button className="btn ghost sm" onClick={() => setHist(null)}>Fechar</button></div>
              <div style={{ overflowX: "auto" }}><table className="itab">
                <thead><tr><th>Versão</th><th>Emissão</th><th>Validade</th><th>Número</th><th>Enviado</th><th>Arquivo</th><th></th></tr></thead>
                <tbody>{versoesDe.map((v) => (
                  <tr key={v.id}><td>{v.atual ? <span className="tag ok">atual</span> : <span className="tag">antiga</span>}</td>
                    <td>{dataBR(v.emissao)}</td><td>{v.validade ? dataBR(v.validade) : "—"}</td><td>{v.numero || "—"}</td>
                    <td>{fmtData(v.criado_em)}{v.criado_por ? <div className="hint">{String(v.criado_por).split("@")[0].split(".")[0]}</div> : null}</td>
                    <td>{v.arquivo_caminho ? <button type="button" className="linkbtn" onClick={() => abrirArquivo(v)}>Abrir</button> : <span className="hint">sem arquivo</span>}</td>
                    <td>{pode && !v.atual && <button className="btn ghost sm" disabled={busy} onClick={() => apagarVersao(v)}>Apagar versão</button>}</td></tr>
                ))}</tbody>
              </table></div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* Novo documento, alterar os dados ou renovar (envia a versão nova; a anterior vai para o histórico) */
function FormDoc({ ctx, modo, doc, onFim }) {
  const hoje = hojeChave();
  const empresas = ctx.empresas || [];
  const renovar = modo === "renovar", alterar = modo === "alterar";
  const [v, setV] = useState(() => ({
    nome: doc ? doc.nome : "", categoria: doc ? doc.categoria : "fiscal", empresa_id: doc ? doc.empresa_id || "" : empresas.length === 1 ? empresas[0].id : "",
    numero: alterar ? doc.numero || "" : "", emissao: alterar ? doc.emissao || "" : "", validade: alterar ? doc.validade || "" : "",
    avisar_dias: doc ? String(doc.avisar_dias) : "15", onde_emitir: doc ? doc.onde_emitir || "" : "", obs: doc ? doc.obs || "" : "",
  }));
  const [arq, setArq] = useState(null);
  const [lido, setLido] = useState(null);   // { tipo: 'info' | 'warn', linhas: [] }
  const [lendo, setLendo] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k, x) => setV((a) => ({ ...a, [k]: x }));

  const aoNome = (nome) => {
    const t = TIPOS_COMUNS.find((x) => x.nome === nome);
    setV((a) => ({ ...a, nome, ...(t ? { categoria: t.categoria, onde_emitir: a.onde_emitir || t.onde || "" } : {}) }));
  };

  const aoArquivo = async (f) => {
    setLido(null); setArq(null);
    if (!f) return;
    if (!TIPOS_ARQ.includes(f.type)) return ctx.notify("Envie o documento em PDF, JPG ou PNG.");
    if (f.size > 50 * 1024 * 1024) return ctx.notify("Arquivo com mais de 50 MB. Envie um menor.");
    setArq(f);
    if (f.type !== "application/pdf") return setLido({ tipo: "info", linhas: ["Foto não é lida: digite a emissão e a validade."] });
    setLendo(true);
    try {
      const pags = await paginasPdf(await f.arrayBuffer());
      const r = lerCertidao(pags.slice(0, 6).map((p) => textoDaPagina(p.itens)).join("\n"));
      const linhas = []; let tipo = "info";
      setV((a) => {
        const n = { ...a };
        if (r.nome && !a.nome.trim()) { n.nome = r.nome; n.categoria = r.categoria; if (!a.onde_emitir) n.onde_emitir = r.onde; }
        if (r.emissao) n.emissao = r.emissao;
        if (r.validade) n.validade = r.validade;
        if (r.numero) n.numero = r.numero;
        const dona = r.cnpjs.length ? empresas.find((e) => r.cnpjs.includes(String(e.cnpj || "").replace(/\D/g, ""))) : null;
        if (dona) n.empresa_id = dona.id;
        return n;
      });
      if (r.validade) linhas.push(`Validade lida do arquivo: ${dataBR(r.validade)}${r.calculada ? " (calculada pelos dias contados da emissão)" : ""}. Trecho: “${r.trecho}”.`);
      else { tipo = "warn"; linhas.push("Não achei a validade no arquivo (pode ser um documento escaneado ou sem prazo). Digite a data, ou deixe vazio se ele não vence."); }
      if (r.emissao) linhas.push(`Emissão: ${dataBR(r.emissao)}.`);
      if (r.nome && doc && TIPOS_COMUNS.some((t) => t.nome === doc.nome) && r.nome !== doc.nome) { tipo = "warn"; linhas.push(`O arquivo parece ser “${r.nome}”, e não “${doc.nome}”. Confira se é o documento certo.`); }
      const cnpjsDaConta = empresas.map((e) => String(e.cnpj || "").replace(/\D/g, "")).filter((c) => c.length === 14);
      if (r.cnpjs.length && cnpjsDaConta.length && !r.cnpjs.some((c) => cnpjsDaConta.includes(c))) { tipo = "warn"; linhas.push("O CNPJ que aparece no arquivo não é de nenhuma empresa cadastrada. Confira se é o documento certo."); }
      linhas.push("Confira as datas antes de gravar.");
      setLido({ tipo, linhas });
    } catch (e) { setLido({ tipo: "warn", linhas: ["Não consegui ler o PDF. Digite a emissão e a validade."] }); }
    setLendo(false);
  };

  const gravar = async () => {
    if (!v.nome.trim()) return ctx.notify("Informe o nome do documento.");
    if (v.emissao && v.validade && v.validade < v.emissao) return ctx.notify("A validade não pode ser antes da emissão.");
    const dias = v.avisar_dias === "" ? 15 : Number(v.avisar_dias);
    if (!Number.isInteger(dias) || dias < 0 || dias > 365) return ctx.notify("O aviso deve ficar entre 0 e 365 dias.");
    if (renovar && !arq && !v.validade && !window.confirm("Renovar sem arquivo e sem validade?\n\nA versão nova fica sem data para avisar.")) return;
    if (v.validade && v.validade < hoje && !window.confirm(`A validade ${dataBR(v.validade)} já passou.\n\nGravar mesmo assim?`)) return;
    setBusy(true);
    let caminho = null;
    try {
      if (arq) {
        const limpo = arq.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]/g, "_").slice(-90);
        caminho = `${ctx.conta.id}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${limpo}`;
        const up = await sb.storage.from(BUCKET).upload(caminho, arq, { contentType: arq.type, upsert: false });
        if (up.error) { caminho = null; throw up.error; }
      }
      const p = { nome: v.nome.trim(), categoria: v.categoria, empresa_id: v.empresa_id || "", numero: v.numero, emissao: v.emissao, validade: v.validade, avisar_dias: dias, onde_emitir: v.onde_emitir, obs: v.obs };
      if (alterar) p.id = doc.id;
      if (renovar) p.renovar = doc.id;
      if (caminho) { p.arquivo_caminho = caminho; p.arquivo_nome = arq.name; }
      const { error } = await sb.rpc("salvar_documento_empresa", { p });
      if (error) throw error;
      if (alterar && caminho && doc.arquivo_caminho) await sb.storage.from(BUCKET).remove([doc.arquivo_caminho]);
      ctx.notify(renovar ? "Documento renovado. A versão anterior ficou no histórico." : alterar ? "Documento alterado." : "Documento gravado.");
      setBusy(false); onFim(true);
    } catch (e) {
      if (caminho) await sb.storage.from(BUCKET).remove([caminho]);
      setBusy(false); ctx.notify(errMsg(e));
    }
  };

  const link = /^https?:\/\//i.test(v.onde_emitir.trim()) ? v.onde_emitir.trim() : "";
  return (
    <div className="stack">
      <div className="top"><div><h1>{renovar ? `Renovar: ${doc.nome}` : alterar ? "Alterar documento" : "Novo documento"}</h1>
        <p>{renovar ? "Envie o arquivo novo. A versão atual vai para o histórico." : "Envie o PDF primeiro: a validade é lida do arquivo."}</p></div>
        <button className="btn ghost" disabled={busy} onClick={() => onFim(false)}>Voltar</button></div>
      {renovar && link && <div className="banner info"><span>Ainda não emitiu o novo? <a href={link} target="_blank" rel="noopener noreferrer"><b>Abrir o site que emite ↗</b></a>. Depois de baixar, envie o arquivo aqui.</span></div>}
      <div className="card form">
        <div className="field"><label htmlFor="doc-arq">📎 Arquivo (PDF, JPG ou PNG, até 50 MB)</label>
          <input id="doc-arq" type="file" accept="application/pdf,image/jpeg,image/png" disabled={busy} onChange={(e) => aoArquivo(e.target.files && e.target.files[0])} />
          {alterar && doc.arquivo_nome && !arq && <span className="hint">Arquivo atual: {doc.arquivo_nome}. Escolher outro troca o arquivo.</span>}
          {lendo && <span className="hint">Lendo o arquivo…</span>}
        </div>
        {lido && <div className={"banner " + lido.tipo}><div>{lido.linhas.map((l, i) => <div key={i}>{l}</div>)}</div></div>}
        <div className="fgrid">
          <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="doc-nome">Documento</label>
            <input id="doc-nome" className="input" list="doc-tipos" maxLength={160} value={v.nome} disabled={renovar} onChange={(e) => aoNome(e.target.value)} placeholder="Digite ou escolha da lista" />
            <datalist id="doc-tipos">{TIPOS_COMUNS.map((t) => <option key={t.nome} value={t.nome} />)}</datalist></div>
          <div className="field"><label htmlFor="doc-cat">Tipo</label>
            <select id="doc-cat" className="input" value={v.categoria} onChange={(e) => set("categoria", e.target.value)}>{CATEGORIAS.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></div>
          {empresas.length > 1 && <div className="field"><label htmlFor="doc-emp">Empresa</label>
            <select id="doc-emp" className="input" value={v.empresa_id} onChange={(e) => set("empresa_id", e.target.value)}><option value="">Todas</option>{empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></div>}
        </div>
        <div className="fgrid">
          <div className="field"><label htmlFor="doc-num">Número</label><input id="doc-num" className="input" maxLength={60} value={v.numero} onChange={(e) => set("numero", e.target.value)} /></div>
          <div className="field"><label htmlFor="doc-em">Emissão</label><input id="doc-em" className="input" type="date" value={v.emissao} onChange={(e) => set("emissao", e.target.value)} /></div>
          <div className="field"><label htmlFor="doc-val">Validade</label><input id="doc-val" className="input" type="date" value={v.validade} onChange={(e) => set("validade", e.target.value)} />
            <span className="hint">Vazio = não vence.</span></div>
          <div className="field"><label htmlFor="doc-dias">Avisar quantos dias antes</label><input id="doc-dias" className="input" inputMode="numeric" value={v.avisar_dias} onChange={(e) => set("avisar_dias", e.target.value.replace(/\D/g, "").slice(0, 3))} /></div>
        </div>
        <div className="field"><label htmlFor="doc-onde">Site que emite (para abrir na hora de renovar)</label>
          <input id="doc-onde" className="input" maxLength={300} value={v.onde_emitir} onChange={(e) => set("onde_emitir", e.target.value)} placeholder="https://…" /></div>
        <div className="field"><label htmlFor="doc-obs">Observação</label><input id="doc-obs" className="input" maxLength={300} value={v.obs} onChange={(e) => set("obs", e.target.value)} /></div>
        <div className="row-inline"><button className="btn" disabled={busy || lendo} onClick={gravar}>{busy ? "Gravando…" : renovar ? "Gravar a renovação" : "Gravar"}</button>
          <button className="btn ghost" disabled={busy} onClick={() => onFim(false)}>Cancelar</button></div>
      </div>
    </div>
  );
}
