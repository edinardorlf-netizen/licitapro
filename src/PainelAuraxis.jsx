// =====================================================================
// LicitaPro · painel do administrador Auraxis (igual ao do LojaPro)
// Cria a conta de cada empresa cliente (código + nome + CNPJ), cadastra as pessoas
// com nome e senha provisória, define o logo, o link/QR code da empresa e a chave do robô.
// Não mostra processos, itens nem preços das contas: isso fica só dentro de cada conta.
// Tudo passa pela função licita-contas (o banco não deixa uma conta ver a outra).
// =====================================================================
import React, { useState, useEffect, useCallback } from "react";
import { sb, chamarRobo, errMsg, PAPEIS, PERMISSOES, MODULOS, CONECTORES, PACOTE_BASE, contaTem, temPerm, podeAlterar, fmtData } from "./util.js";
import { codigoConta, LinkConta, prenderAparelho, useAparelho, lembrarEmpresas } from "./Acesso.jsx";
import BuscarReceita from "./BuscarReceita.jsx";
import { dadosProposta } from "./receita.js";

const contas = (body) => chamarRobo(body, "licita-contas");

// Reduz o logo para caber no banco (no máximo ~300 KB)
async function reduzirLogo(arq) {
  const url = await new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = erro; r.readAsDataURL(arq); });
  const img = await new Promise((ok, erro) => { const i = new Image(); i.onload = () => ok(i); i.onerror = erro; i.src = url; });
  const esc = Math.min(1, 480 / img.width, 200 / img.height);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * esc)); c.height = Math.max(1, Math.round(img.height * esc));
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  let out = c.toDataURL("image/png");
  if (out.length > 280000) out = c.toDataURL("image/jpeg", 0.85);
  if (out.length > 300000) throw new Error("O logo ficou grande demais. Use uma imagem menor.");
  return out;
}

/* Permissões (igual ao LojaPro): tabela "o que cada pessoa pode ver e fazer". Só o administrador Auraxis
   muda; o administrador da conta vê tudo e não aparece aqui. Vale também no banco (regras por permissão). */
const ka = (id) => `${id}_alterar`;
const marcadas = (p) => Object.fromEntries(PERMISSOES.flatMap((x) => [[x.id, temPerm(p.permissoes, x.id)], ...(x.soVer ? [] : [[ka(x.id), podeAlterar(p.permissoes, x.id)]])]));
function TabelaPermissoes({ lista, modulos, notify, onSalvo }) {
  const areas = PERMISSOES.filter((x) => !x.oculta && contaTem(modulos, x.id)); // só as áreas dos módulos que a conta tem
  const pessoas = lista.filter((p) => p.papel !== "admin");
  const inicial = () => Object.fromEntries(pessoas.map((p) => [p.email, marcadas(p)]));
  const [perm, setPerm] = useState(inicial);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPerm(inicial()); }, [lista]);
  if (!pessoas.length) return <p className="hint" style={{ margin: 0 }}>Só o administrador cadastrado. Ele vê e altera tudo; cadastre outras pessoas para escolher o que elas veem.</p>;
  const mudou = pessoas.filter((p) => JSON.stringify(perm[p.email]) !== JSON.stringify(marcadas(p)));
  const salvar = async () => {
    setBusy(true);
    try {
      for (const p of mudou) await contas({ acao: "pessoa_permissoes", email: p.email, permissoes: perm[p.email] });
      notify("Permissões salvas. Valem no próximo carregamento do app de cada pessoa.");
      onSalvo && onSalvo();
    } catch (e) { notify(errMsg(e)); }
    setBusy(false);
  };
  // "Tudo"/"Só ver" não mexem no lance real (perigo): ele só se marca um a um.
  const tudo = (email, v, alterar = v) => setPerm({ ...perm, [email]: { ...perm[email], ...Object.fromEntries(areas.flatMap((x) => [[x.id, x.perigo ? !!(perm[email] && perm[email][x.id]) && v !== false : v], ...(x.soVer ? [] : [[ka(x.id), alterar]])])) } });
  // Altera liga o Ver; tirar o Ver tira o Altera
  const marcar = (email, id, campo, v) => {
    const atual = { ...perm[email] };
    if (campo === "ver") { atual[id] = v; if (!v && ka(id) in atual) atual[ka(id)] = false; }
    else { atual[ka(id)] = v; if (v) atual[id] = true; }
    setPerm({ ...perm, [email]: atual });
  };
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div style={{ overflowX: "auto" }}>
        <table className="itab">
          <thead>
            <tr><th rowSpan={2}>Área</th>{pessoas.map((p) => <th key={p.email} colSpan={2} style={{ textAlign: "center" }}>{p.nome || p.email}{!p.ativo ? " (desligado)" : ""}</th>)}</tr>
            <tr>{pessoas.map((p) => <React.Fragment key={p.email}><th style={{ textAlign: "center", fontWeight: 500 }}>Ver</th><th style={{ textAlign: "center", fontWeight: 500 }}>Altera</th></React.Fragment>)}</tr>
          </thead>
          <tbody>
            {areas.map((x) => (
              <tr key={x.id}>
                <td>{x.nome}</td>
                {pessoas.map((p) => (
                  <React.Fragment key={p.email}>
                    <td style={{ textAlign: "center" }}>
                      <input type="checkbox" aria-label={`Ver ${x.nome} — ${p.nome}`} disabled={busy} checked={!!(perm[p.email] && perm[p.email][x.id])} onChange={(e) => marcar(p.email, x.id, "ver", e.target.checked)} />
                    </td>
                    <td style={{ textAlign: "center" }}>
                      {x.soVer ? <span className="hint">—</span> : <input type="checkbox" aria-label={`Alterar ${x.nome} — ${p.nome}`} disabled={busy} checked={!!(perm[p.email] && perm[p.email][ka(x.id)])} onChange={(e) => marcar(p.email, x.id, "alterar", e.target.checked)} />}
                    </td>
                  </React.Fragment>
                ))}
              </tr>
            ))}
            <tr>
              <td className="hint">Marcar / desmarcar tudo</td>
              {pessoas.map((p) => (
                <td key={p.email} colSpan={2} style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={() => tudo(p.email, true)}>Tudo</button>{" "}
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={() => tudo(p.email, true, false)}>Só ver</button>{" "}
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={() => tudo(p.email, false)}>Nada</button>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ margin: 0 }}>“Ver” mostra a aba no menu e os dados dela. “Altera” deixa cadastrar, lançar e mudar naquela área (só no computador; Busca de Editais também no celular). Marcar “Altera” marca o “Ver”. O administrador da empresa vê e altera tudo e não aparece aqui.</p>
      <div className="row-inline" style={{ gap: 8 }}>
        <button type="button" className="btn" disabled={busy || !mudou.length} onClick={salvar}>{busy ? <span className="spin" /> : null}Salvar permissões{mudou.length ? ` (${mudou.length})` : ""}</button>
        {mudou.length > 0 && <button type="button" className="btn ghost" disabled={busy} onClick={() => setPerm(inicial())}>Desfazer</button>}
      </div>
    </div>
  );
}

/* Pessoas de uma conta (painel Auraxis) */
export function PessoasConta({ contaId, modulos, notify, euEmail, auraxis, onMudou }) {
  const [lista, setLista] = useState(null);
  const [f, setF] = useState({ nome: "", papel: "equipe", senha: "" });
  const [busy, setBusy] = useState("");
  const carregar = useCallback(() => contas({ acao: "pessoas", conta_id: contaId }).then((r) => setLista(r.pessoas || []), (e) => { notify(errMsg(e)); setLista([]); }), [contaId]);
  useEffect(() => { carregar(); }, [carregar]);
  const fazer = async (chave, body, ok) => {
    setBusy(chave);
    try { await contas(body); notify(ok); await carregar(); onMudou && onMudou(); } catch (e) { notify(errMsg(e)); }
    setBusy("");
  };
  const cadastrar = (e) => {
    e.preventDefault();
    if (!f.nome.trim()) return notify("Informe o nome.");
    if (f.senha.length < 6) return notify("A senha provisória precisa ter pelo menos 6 caracteres.");
    const nome = f.nome.trim();
    fazer("novo", { acao: "pessoa_criar", conta_id: contaId, ...f }, `Acesso de ${nome} criado. Entra com o nome "${nome}" e a senha provisória; no primeiro acesso cria a própria senha.`)
      .then(() => setF({ nome: "", papel: "equipe", senha: "" }));
  };
  const novaSenha = (p) => {
    const s = prompt(`Nova senha provisória para ${p.nome || p.email} (mínimo 6 caracteres):`);
    if (!s) return;
    fazer(p.email, { acao: "pessoa_senha", email: p.email, senha: s }, `Senha provisória de ${p.nome || p.email} trocada. No próximo acesso essa pessoa cria uma senha nova.`);
  };
  const ordem = { admin: 0, equipe: 1, acompanha: 2 };
  return (
    <div className="stack" style={{ gap: 10 }}>
      {lista === null ? <p className="hint">Carregando…</p> : !lista.length ? <p className="hint">Ninguém cadastrado ainda. Comece pelo administrador (dono) da empresa.</p> : (
        <div style={{ overflowX: "auto" }}>
          <table className="itab">
            <thead><tr><th>Nome (para entrar)</th><th>Perfil</th><th>Situação</th><th></th></tr></thead>
            <tbody>
              {[...lista].sort((a, b) => (ordem[a.papel] ?? 9) - (ordem[b.papel] ?? 9) || String(a.nome).localeCompare(String(b.nome))).map((p) => (
                <tr key={p.email} style={!p.ativo ? { opacity: 0.55 } : null}>
                  <td><b>{p.nome || "—"}</b>{!p.interno && <div className="hint">entra com e-mail: {p.email}</div>}{p.email === euEmail && <span className="hint"> (você)</span>}</td>
                  <td>
                    {(p.papel === "admin" && !auraxis) || p.email === euEmail ? PAPEIS[p.papel] || p.papel : (
                      <select className="input" style={{ minWidth: 150 }} value={p.papel} disabled={!!busy} onChange={(e) => fazer(p.email, { acao: "pessoa_alterar", email: p.email, papel: e.target.value }, "Perfil alterado")}>
                        {Object.entries(PAPEIS).filter(([k]) => k !== "acompanha").filter(([k]) => k !== "admin" || auraxis).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                      </select>
                    )}
                  </td>
                  <td>{!p.ativo ? "desligado" : p.trocar_senha ? "aguardando criar a senha" : "ativo"}</td>
                  <td>
                    {auraxis && p.email !== euEmail && (
                      <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
                        <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => novaSenha(p)}>Nova senha provisória</button>
                        <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => { if (p.ativo && !confirm(`Desligar o acesso de ${p.nome || p.email}? A pessoa sai na hora de todos os aparelhos e não entra mais até ser religada.`)) return; fazer(p.email, { acao: "pessoa_alterar", email: p.email, ativo: !p.ativo }, p.ativo ? "Acesso desligado" : "Acesso religado"); }}>{p.ativo ? "Desligar" : "Religar"}</button>
                        {auraxis && <button type="button" className="btn ghost sm" style={{ color: "var(--red, #b91c1c)" }} disabled={!!busy} onClick={() => { if (!confirm(`Remover ${p.nome || p.email} desta empresa? O login é apagado e não dá para desfazer (para voltar, cadastre de novo).${p.papel === "admin" ? " É o administrador da empresa: cadastre outro depois." : ""}`)) return; fazer(p.email, { acao: "pessoa_remover", email: p.email }, `${p.nome || p.email} removido.`); }}>Remover</button>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {lista && lista.length > 0 && (
        <div className="stack" style={{ gap: 8, borderTop: "1px solid var(--line-2)", paddingTop: 12 }}>
          <b style={{ fontSize: 13.5 }}>Permissões: o que cada pessoa pode ver e fazer</b>
          <TabelaPermissoes lista={lista} modulos={modulos} notify={notify} onSalvo={carregar} />
        </div>
      )}
      <form className="form" onSubmit={cadastrar} noValidate style={{ borderTop: "1px solid var(--line-2)", paddingTop: 12 }}>
        <b style={{ fontSize: 13.5 }}>Cadastrar pessoa</b>
        <div className="fgrid">
          <div className="field"><label htmlFor={`pc-nome-${contaId}`}>Nome (é o que a pessoa digita para entrar)</label><input id={`pc-nome-${contaId}`} className="input" maxLength={60} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="Ex.: Marcio" /></div>
          <div className="field"><label htmlFor={`pc-papel-${contaId}`}>Perfil</label>
            <select id={`pc-papel-${contaId}`} className="input" value={f.papel} onChange={(e) => setF({ ...f, papel: e.target.value })}>
              {Object.entries(PAPEIS).filter(([k]) => k !== "acompanha").filter(([k]) => k !== "admin" || auraxis).map(([k, n]) => <option key={k} value={k}>{k === "admin" ? "Administrador (vê e altera tudo)" : n}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor={`pc-senha-${contaId}`}>Senha provisória</label><input id={`pc-senha-${contaId}`} className="input" autoComplete="off" minLength={6} value={f.senha} onChange={(e) => setF({ ...f, senha: e.target.value })} /></div>
        </div>
        <p className="hint" style={{ margin: 0 }}>Nomes iguais na mesma empresa não são aceitos: use “Maria” e “Maria S”, por exemplo. A pessoa troca a senha no primeiro acesso. “Equipe” começa podendo ver e alterar tudo; “Acompanha” só vê Acompanhamento e Contratos, sem alterar. Depois ajuste na tabela de Permissões. Trocar o perfil volta as permissões ao padrão dele.</p>
        <button className="btn" style={{ alignSelf: "flex-start" }} disabled={!!busy}>{busy === "novo" ? <span className="spin" /> : null}Cadastrar</button>
      </form>
    </div>
  );
}

/* Módulos do cliente: o que aparece no menu desta empresa (só o administrador Auraxis) */
function ModulosConta({ conta, notify, recarregar }) {
  const [sel, setSel] = useState(conta.modulos || []);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSel(conta.modulos || []); }, [JSON.stringify(conta.modulos)]);
  if (!Array.isArray(conta.modulos)) return null;
  const marcar = (m, v) => setSel((s) => v ? [...new Set([...s, m.id, ...(m.precisa ? [m.precisa] : [])])] : s.filter((x) => x !== m.id && !MODULOS.some((y) => y.id === x && y.precisa === m.id)));
  const chave = (l) => [...l].sort().join();
  const mudou = chave(sel) !== chave(conta.modulos);
  const salvar = async () => {
    const tirados = MODULOS.filter((m) => conta.modulos.includes(m.id) && !sel.includes(m.id)).map((m) => m.nome);
    if (tirados.length && !confirm(`Tirar de ${conta.nome}: ${tirados.join(", ")}? A área some do menu de todos desta empresa. Os dados ficam guardados e voltam se você ligar de novo.`)) return;
    setBusy(true);
    try { await contas({ acao: "conta_alterar", conta_id: conta.id, modulos: sel }); notify("Módulos salvos. Valem no próximo carregamento do app de cada pessoa."); await recarregar(); } catch (e) { notify(errMsg(e)); }
    setBusy(false);
  };
  return (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Módulos</h2><small>o que esta empresa tem</small></div>
      <p className="hint" style={{ margin: 0 }}><b>Todas as empresas têm:</b> {PACOTE_BASE}.</p>
      {MODULOS.filter((m) => !m.exclusivo || conta.modulos.includes(m.id)).map((m) => (
        <label key={m.id} className="toggle"><input type="checkbox" disabled={busy} checked={sel.includes(m.id)} onChange={(e) => marcar(m, e.target.checked)} /><span><b>{m.nome}</b> <span className="hint">{m.desc}</span></span></label>
      ))}
      <button type="button" className="btn" style={{ alignSelf: "flex-start" }} disabled={busy || !mudou} onClick={salvar}>{busy ? <span className="spin" /> : null}Salvar módulos</button>
    </div>
  );
}

/* Conectores do cliente: funções ligadas a um sistema ou órgão específico (só a Auraxis liga; desligados em empresa nova) */
function ConectoresConta({ conta, notify }) {
  const [salvo, setSalvo] = useState(undefined);
  const [sel, setSel] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { sb.rpc("ax_conectores", { p_conta: conta.id }).then(({ data, error }) => { if (error) return setSalvo(null); setSalvo(data || []); setSel(data || []); }); }, [conta.id]);
  if (!salvo) return null;
  const chave = (l) => [...l].sort().join();
  const mudou = chave(sel) !== chave(salvo);
  const salvar = async () => {
    setBusy(true);
    const { error } = await sb.rpc("ax_conectores_salvar", { p_conta: conta.id, p_lista: sel });
    if (error) notify(errMsg(error)); else { setSalvo(sel); notify("Conectores salvos. Valem quando cada pessoa abrir o app de novo."); }
    setBusy(false);
  };
  return (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Conectores</h2><small>leitores de sistemas específicos</small></div>
      <p className="hint" style={{ margin: 0 }}>Ligue só para a empresa que usa aquele sistema. Desligado, a tela some para ela; os dados já lançados ficam guardados.</p>
      {CONECTORES.map((c) => (
        <label key={c.id} className="toggle"><input type="checkbox" disabled={busy} checked={sel.includes(c.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, c.id] : s.filter((x) => x !== c.id)))} /><span><b>{c.nome}</b> <span className="hint">{c.desc}</span></span></label>
      ))}
      <button type="button" className="btn" style={{ alignSelf: "flex-start" }} disabled={busy || !mudou} onClick={salvar}>{busy ? <span className="spin" /> : null}Salvar conectores</button>
    </div>
  );
}

/* O que a empresa vê no celular (a Auraxis escolhe; a ordem marcada é a ordem da barra; vazio = tudo o que funciona no celular) */
const NO_CELULAR = [
  { id: "inicio", nome: "Início" }, { id: "radar", nome: "Busca de Editais" }, { id: "processos", nome: "Acompanhamento" }, { id: "robo", nome: "Lances" },
  { id: "contratos", nome: "Contratos" }, { id: "documentos", nome: "Documentos" }, { id: "demandas", nome: "Compras" }, { id: "agenda", nome: "Agenda" }, { id: "orcamentos", nome: "Orçamentos" }, { id: "financeiro", nome: "Financeiro" },
];
function CelularConta({ conta, notify }) {
  const [salvo, setSalvo] = useState(undefined);
  const [sel, setSel] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { sb.rpc("ax_celular", { p_conta: conta.id }).then(({ data, error }) => { if (error) return setSalvo(null); setSalvo(data || null); setSel(data || []); }); }, [conta.id]);
  if (salvo === undefined) return null;
  const mods = conta.modulos || [];
  const temModulo = (id) => !["demandas", "orcamentos", "financeiro"].includes(id) || mods.includes(id);
  const mudou = (sel.join() || "") !== ((salvo || []).join() || "");
  const salvar = async () => {
    setBusy(true);
    const { error } = await sb.rpc("ax_celular_salvar", { p_conta: conta.id, p_abas: sel.length ? sel : null });
    if (error) notify(errMsg(error)); else { setSalvo(sel.length ? sel : null); notify("Celular salvo. Vale quando cada pessoa abrir o app de novo."); }
    setBusy(false);
  };
  return (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>No celular</h2><small>o que aparece no app do celular</small></div>
      <p className="hint" style={{ margin: 0 }}>Marque as seções, na ordem em que devem aparecer na barra (as 4 primeiras ficam fixas; o resto vai para "Mais"). Nada marcado = tudo o que funciona no celular. Ajustes, Trocar de empresa e Sair sempre aparecem. No computador nada muda.</p>
      {NO_CELULAR.filter((t) => temModulo(t.id)).map((t) => {
        const i = sel.indexOf(t.id);
        return <label key={t.id} className="toggle"><input type="checkbox" disabled={busy} checked={i >= 0} onChange={(e) => setSel((s) => (e.target.checked ? [...s, t.id] : s.filter((x) => x !== t.id)))} /><span><b>{t.nome}</b>{i >= 0 ? <span className="hint"> · {i + 1}º na barra</span> : null}</span></label>;
      })}
      <button type="button" className="btn" style={{ alignSelf: "flex-start" }} disabled={busy || !mudou} onClick={salvar}>{busy ? <span className="spin" /> : null}Salvar celular</button>
    </div>
  );
}

function NovaConta({ aoCriar, notify }) {
  const [f, setF] = useState({ nome: "", codigo: "", cnpj: "", empresa_nome: "", cidade: "", uf: "MG" });
  const [rec, setRec] = useState(null); // o que veio da Receita (vai para os dados da proposta)
  const [chaveRec, setChaveRec] = useState(0);
  const [busy, setBusy] = useState(false);
  const muda = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const achou = (r) => {
    setRec(r);
    setF((x) => ({ ...x, cnpj: r.cnpj, empresa_nome: r.razao, nome: x.nome || r.fantasia || r.razao, cidade: r.cidade || x.cidade, uf: r.uf || x.uf }));
  };
  const enviar = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const doCnpj = rec && rec.cnpj.replace(/\D/g, "") === f.cnpj.replace(/\D/g, "");
      const r = await contas({ acao: "conta_criar", ...f, codigo: f.codigo || f.nome, dados_empresa: doCnpj ? dadosProposta(rec) : null });
      notify(r.aviso || `Conta "${r.conta.nome}" criada. Agora escolha os módulos e cadastre o administrador dela.`);
      setF({ nome: "", codigo: "", cnpj: "", empresa_nome: "", cidade: "", uf: "MG" }); setRec(null); setChaveRec((k) => k + 1);
      aoCriar(r.conta.id);
    } catch (e2) { notify(errMsg(e2)); }
    setBusy(false);
  };
  return (
    <form className="card form" onSubmit={enviar} noValidate>
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Nova empresa cliente</h2></div>
      <div className="fgrid">
        <div className="field"><label htmlFor="nc-nome">Nome do cliente</label><input id="nc-nome" className="input" maxLength={120} value={f.nome} onChange={muda("nome")} placeholder="Ex.: Distribuidora Modelo" /></div>
        <div className="field"><label htmlFor="nc-cod">Código (para os aparelhos)</label><input id="nc-cod" className="input" maxLength={30} value={f.codigo} onChange={muda("codigo")} placeholder={codigoConta(f.nome) || "ex.: nomedaempresa"} /></div>
        <div className="field"><label htmlFor="nc-cnpj">CNPJ da empresa (opcional)</label><input id="nc-cnpj" className="input" inputMode="numeric" value={f.cnpj} onChange={muda("cnpj")} placeholder="00.000.000/0000-00" /></div>
        <div className="field"><label htmlFor="nc-razao">Razão social (opcional)</label><input id="nc-razao" className="input" maxLength={120} value={f.empresa_nome} onChange={muda("empresa_nome")} /></div>
        <div className="field"><label htmlFor="nc-cid">Cidade</label><input id="nc-cid" className="input" maxLength={80} value={f.cidade} onChange={muda("cidade")} /></div>
        <div className="field"><label htmlFor="nc-uf">UF</label><input id="nc-uf" className="input" maxLength={2} value={f.uf} onChange={muda("uf")} /></div>
      </div>
      <BuscarReceita key={chaveRec} cnpj={f.cnpj} aoAchar={achou} notify={notify} />
      <p className="hint" style={{ margin: 0 }}>Com o CNPJ, "Buscar na Receita" preenche razão social, nome, cidade e UF; ao criar a conta, endereço, e-mail e representante já vão para os dados da proposta (Ajustes da proposta), para conferir depois.</p>
      <p className="hint" style={{ margin: 0 }}>O código é curto, só letras e números, e não muda depois. Fica: <b>{codigoConta(f.codigo || f.nome) || "—"}</b>. Outros CNPJs do mesmo cliente (ex.: uma segunda empresa) são cadastrados depois, dentro da conta, em Ajustes → Empresas.</p>
      <button className="btn" style={{ alignSelf: "flex-start" }} disabled={busy}>{busy ? <span className="spin" /> : null}Criar conta</button>
    </form>
  );
}

function ContaAdmin({ conta, dono, notify, euEmail, onVoltar, recarregar, Empresas, Telegram }) {
  const aparelho = useAparelho();
  const [busy, setBusy] = useState("");
  const [chave, setChave] = useState("");
  // Convite secreto do link (o código da conta fica só aqui no painel)
  const [convite, setConvite] = useState("");
  useEffect(() => { setConvite(""); sb.rpc("ax_convite", { p_conta: conta.id, p_novo: false }).then(({ data }) => setConvite(data || "")); }, [conta.id]);
  const novoConvite = async () => {
    if (!confirm("Gerar um link novo faz o link e o QR code atuais pararem de funcionar para aparelhos novos (os aparelhos já configurados continuam entrando). Continuar?")) return;
    setBusy("convite");
    const { data, error } = await sb.rpc("ax_convite", { p_conta: conta.id, p_novo: true });
    if (error) notify(errMsg(error)); else { setConvite(data || ""); notify("Link novo gerado. Mande o link novo à empresa."); }
    setBusy("");
  };
  const alterar = async (patch, ok) => {
    setBusy("conta");
    try { await contas({ acao: "conta_alterar", conta_id: conta.id, ...patch }); notify(ok); recarregar(); } catch (e) { notify(errMsg(e)); }
    setBusy("");
  };
  const trocarLogo = async (e) => {
    const arq = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!arq) return;
    try { await alterar({ logo: await reduzirLogo(arq) }, "Logo atualizado"); } catch (e2) { notify(errMsg(e2)); }
  };
  const gerarChave = async () => {
    if (conta.tem_robo && !confirm("Gerar uma chave nova desliga a chave atual: o robô de lances que estiver instalado para esta empresa para de funcionar até receber a chave nova. Continuar?")) return;
    setBusy("chave");
    try { const r = await contas({ acao: "robo_chave", conta_id: conta.id }); setChave(r.chave); recarregar(); } catch (e) { notify(errMsg(e)); }
    setBusy("");
  };
  return (
    <div className="stack">
      <div className="top">
        <div><h1>{conta.nome}</h1><p>Código <b>{conta.codigo}</b>{conta.cidade ? ` · ${conta.cidade}` : ""}{conta.uf ? `/${conta.uf}` : ""} · criada em {fmtData(conta.criado_em)}</p></div>
        <button className="btn ghost" onClick={onVoltar}>Voltar</button>
      </div>
      {!conta.ativa && <div className="banner warn"><span>Esta conta está <b>desligada</b>: ninguém dela consegue entrar e os robôs não trabalham para ela.</span></div>}
      <div className="grid2">
        <div className="card form">
          <div className="card-h" style={{ marginBottom: 0 }}><h2>Empresa</h2></div>
          <div className="row-inline" style={{ gap: 14, alignItems: "center", flexWrap: "wrap" }}>
            {conta.logo ? <img src={conta.logo} alt="Logo da empresa" style={{ maxWidth: 180, maxHeight: 80, objectFit: "contain", border: "1px solid var(--line)", borderRadius: 8, padding: 4, background: "#fff" }} /> : <span className="hint">Sem logo</span>}
            <label className="btn ghost sm">{conta.logo ? "Trocar logo" : "Enviar logo"}<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={trocarLogo} /></label>
            {conta.logo && <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => alterar({ logo: null }, "Logo removido")}>Remover</button>}
          </div>
          <p className="hint" style={{ margin: 0 }}>O logo aparece na tela de entrada dos aparelhos desta empresa.</p>
          {dono && <label className="toggle"><input type="checkbox" checked={conta.ativa} disabled={!!busy} onChange={(e) => { if (!e.target.checked && !confirm(`Desligar a conta "${conta.nome}"? Ninguém dela consegue entrar enquanto estiver desligada. Os dados ficam guardados.`)) return; alterar({ ativa: e.target.checked }, e.target.checked ? "Conta religada" : "Conta desligada"); }} />Conta ativa</label>}
        </div>
        <div className="card form">
          <div className="card-h" style={{ marginBottom: 0 }}><h2>Link e QR code da empresa</h2></div>
          {convite ? <LinkConta convite={convite} codigo={conta.codigo} notify={notify} /> : <span className="hint">Carregando o link…</span>}
          <p className="hint" style={{ margin: 0 }}>O link leva um convite secreto, não o código <b>{conta.codigo}</b> (que fica só com a Auraxis).</p>
          <button type="button" className="btn ghost sm" style={{ alignSelf: "flex-start" }} disabled={!!busy || !convite} onClick={novoConvite}>{busy === "convite" ? "Gerando…" : "Gerar link novo"}</button>
          {!(aparelho && aparelho.codigo === conta.codigo) && <button type="button" className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => { prenderAparelho(conta); notify("Este aparelho agora abre na tela de entrada desta empresa"); }}>Usar este aparelho nesta empresa</button>}
        </div>
      </div>
      {dono && <ModulosConta conta={conta} notify={notify} recarregar={recarregar} />}
      {dono && <ConectoresConta conta={conta} notify={notify} />}
      <CelularConta conta={conta} notify={notify} />
      {dono && (
      <div className="card form">
        <div className="card-h" style={{ marginBottom: 0 }}><h2>Robô de lances</h2><small>{conta.tem_robo ? "chave cadastrada" : "sem chave"}</small></div>
        <p className="hint" style={{ margin: 0 }}>O robô do computador da empresa usa uma chave para falar com o LicitaPro; a chave diz de qual empresa ele é, e ele só enxerga as disputas dela. No banco fica só uma impressão da chave.</p>
        {chave ? (
          <div className="banner info" style={{ flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
            <span>Chave nova (aparece só agora). Coloque no arquivo <b>config.env</b> do robô, na linha <b>CHAVE=</b>, e reinicie o robô:</span>
            <code style={{ wordBreak: "break-all", userSelect: "all" }}>{chave}</code>
            <button type="button" className="btn ghost sm" onClick={() => navigator.clipboard && navigator.clipboard.writeText(chave).then(() => notify("Chave copiada"))}>Copiar chave</button>
          </div>
        ) : (
          <button type="button" className="btn ghost sm" style={{ alignSelf: "flex-start" }} disabled={!!busy} onClick={gerarChave}>{busy === "chave" ? <span className="spin" /> : null}{conta.tem_robo ? "Gerar chave nova" : "Gerar chave do robô"}</button>
        )}
      </div>
      )}
      {Empresas && <Empresas ctx={{ notify, empresas: [], equipe: [], carregar: () => {} }} ax={conta.id} />}
      {Telegram && <Telegram ax={conta.id} notify={notify} />}
      <div className="card form">
        <div className="card-h" style={{ marginBottom: 0 }}><h2>Pessoas</h2><small>{conta.pessoas} com acesso</small></div>
        <PessoasConta contaId={conta.id} modulos={conta.modulos} notify={notify} euEmail={euEmail} auraxis onMudou={recarregar} />
      </div>
      <RegistroAuraxis contaId={conta.id} contas={[conta]} notify={notify} />
    </div>
  );
}

/* ---------------- Uso do mês contra a cota do provedor (aviso aos 50% e 80%) ---------------- */
const tam = (b) => (b >= 1073741824 ? `${(b / 1073741824).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} GB` : `${Math.round(b / 1048576).toLocaleString("pt-BR")} MB`);
const milhar = (n) => Math.round(n).toLocaleString("pt-BR");
/** Linhas do quadro: uso atual, limite e, no que zera todo mês, a previsão para o fim do mês. Função pura. */
export function linhasDeUso(u) {
  const L = u.limites || {}, fr = Math.min(1, Math.max(0.03, Number(u.fracao) || 1));
  const cham = Number(u.agendadas || 0) + Number(u.app_chamadas || 0);
  const linhas = [
    { k: "chamadas", nome: "Chamadas às funções", uso: cham, lim: L.chamadas, fmt: milhar, mensal: true, obs: `${milhar(u.agendadas || 0)} agendadas + ${milhar(u.app_chamadas || 0)} do app` },
    { k: "saida", nome: "Saída de dados", uso: Number(u.app_bytes || 0), lim: L.saida, fmt: tam, mensal: true, obs: "medida pelo app aberto nos aparelhos" },
    { k: "banco", nome: "Tamanho do banco", uso: Number(u.banco || 0), lim: L.banco, fmt: tam },
    { k: "arquivos", nome: "Arquivos guardados", uso: Number(u.arquivos || 0), lim: L.arquivos, fmt: tam },
  ];
  return linhas.map((l) => {
    const pct = l.lim ? (l.uso / l.lim) * 100 : 0;
    const prev = l.mensal ? pct / fr : pct;
    const pior = Math.max(pct, prev);
    return { ...l, pct, prev, nivel: pior >= 80 ? "vermelho" : pior >= 50 ? "amarelo" : "verde" };
  });
}
function UsoCota({ notify }) {
  const [u, setU] = useState(null);
  const [aberto, setAberto] = useState(false);
  useEffect(() => { sb.rpc("ax_uso").then(({ data, error }) => { if (error) notify(errMsg(error)); else setU(data); }); }, []);
  if (!u) return null;
  const linhas = linhasDeUso(u);
  const COR = { verde: "#15803D", amarelo: "#B45309", vermelho: "#B91C1C" };
  const pior = linhas.some((l) => l.nivel === "vermelho") ? "vermelho" : linhas.some((l) => l.nivel === "amarelo") ? "amarelo" : "verde";
  const alerta = linhas.filter((l) => l.nivel !== "verde");
  const mostrar = aberto || pior !== "verde";
  return (
    <div className="card stack" style={{ gap: 8, marginBottom: 12, borderColor: COR[pior], background: pior === "vermelho" ? "#FEF2F2" : pior === "amarelo" ? "#FFFBEB" : undefined }}>
      <div className="row-inline" style={{ gap: 10, justifyContent: "space-between", flexWrap: "wrap" }}>
        <b style={{ color: COR[pior] }}>{pior === "vermelho" ? "🔴 Uso do mês: perto do limite (80% ou mais)" : pior === "amarelo" ? "🟡 Uso do mês: passou da metade do limite" : "🟢 Uso do mês dentro do limite"}</b>
        {pior === "verde" && <button type="button" className="btn ghost sm" onClick={() => setAberto((v) => !v)}>{aberto ? "Fechar" : "Ver detalhes"}</button>}
      </div>
      {alerta.length > 0 && <span className="hint">Atenção em: {alerta.map((l) => l.nome.toLowerCase()).join(", ")}. Passando de 100% em chamadas ou saída de dados, o provedor bloqueia o sistema para todos os clientes até o mês virar.</span>}
      {mostrar && linhas.map((l) => (
        <div key={l.k} className="stack" style={{ gap: 3 }}>
          <div className="row-inline" style={{ gap: 8, justifyContent: "space-between", flexWrap: "wrap", fontSize: 14 }}>
            <span><b>{l.nome}</b> <span className="hint">{l.fmt(l.uso)} de {l.fmt(l.lim)}{l.obs ? ` · ${l.obs}` : ""}</span></span>
            <span style={{ color: COR[l.nivel], fontWeight: 700 }}>{Math.round(l.pct)}%{l.mensal ? <span className="hint" style={{ fontWeight: 400 }}> · previsão no fim do mês {Math.round(l.prev)}%</span> : null}</span>
          </div>
          <div style={{ height: 8, borderRadius: 6, background: "var(--line-2)", overflow: "hidden" }}><div style={{ width: `${Math.min(100, l.pct)}%`, height: "100%", background: COR[l.nivel] }} /></div>
        </div>
      ))}
      {mostrar && <span className="hint">Estimativa do LicitaPro (mês que começa em {String(u.mes).split("-").reverse().join("/")}); não conta os robôs nem uma função chamando outra. O número oficial fica no painel do provedor.{u.medido_desde ? "" : " A saída de dados e as chamadas do app começam a ser medidas quando os aparelhos abrirem esta versão."}</span>}
      {mostrar && (u.por_conta || []).length > 0 && <span className="hint">Por empresa (app): {u.por_conta.map((c) => `${c.conta} ${tam(Number(c.bytes))} · ${milhar(c.chamadas)} chamadas`).join(" | ")}</span>}
    </div>
  );
}

export default function PainelAuraxis({ notify, onVoltar, papel, Empresas, Telegram }) {
  const dono = papel === "dono";
  const [aba, setAba] = useState("clientes");
  const [lista, setLista] = useState(null);
  const [aberta, setAberta] = useState(null);
  const [eu, setEu] = useState("");
  const carregar = useCallback(() => contas({ acao: "contas" }).then((r) => { setLista(r.contas || []); lembrarEmpresas(r.contas); }, (e) => { notify(errMsg(e)); setLista([]); }), []);
  useEffect(() => { carregar(); sb.auth.getUser().then(({ data }) => setEu(((data && data.user && data.user.email) || "").toLowerCase())); }, [carregar]);
  const conta = lista && lista.find((c) => c.id === aberta);
  return (
    <div className="auraxis" style={{ maxWidth: 1100, margin: "0 auto", padding: "18px 16px 60px" }}>
      <div className="top" style={{ marginBottom: 14 }}>
        <div><h1 style={{ margin: 0 }}>Administrador Auraxis</h1><p style={{ margin: 0 }}>LicitaPro · {dono ? "Dono" : "Suporte"} · {eu}</p></div>
        <div className="row-inline" style={{ gap: 8 }}>
          {onVoltar && <button className="btn ghost" onClick={onVoltar}>Voltar ao LicitaPro</button>}
          <button className="btn ghost" onClick={() => sb.auth.signOut()}>Sair</button>
        </div>
      </div>
      {!conta && <UsoCota notify={notify} />}
      {!conta && (
        <div className="seg" role="tablist" style={{ marginBottom: 12 }}>
          {[["clientes", "Clientes"], ["admins", "Administradores Auraxis"], ["registro", "Registro de atividades"]].map(([k, n]) => (
            <button key={k} type="button" role="tab" aria-selected={aba === k} className={aba === k ? "on" : ""} onClick={() => setAba(k)}>{n}</button>
          ))}
        </div>
      )}
      {conta ? (
        <ContaAdmin key={conta.id} conta={conta} dono={dono} notify={notify} euEmail={eu} onVoltar={() => setAberta(null)} recarregar={carregar} Empresas={Empresas} Telegram={Telegram} />
      ) : aba === "admins" ? <AdminsAuraxis dono={dono} notify={notify} />
      : aba === "registro" ? <RegistroAuraxis contas={lista || []} notify={notify} />
      : (
        <div className="stack">
          {lista === null ? <div className="card empty">Carregando…</div> : !lista.length ? <div className="card empty">Nenhuma conta ainda.</div> : (
            <div className="stack" style={{ gap: 8 }}>
              {[...lista].sort((a, b) => a.nome.localeCompare(b.nome)).map((c) => (
                <button key={c.id} type="button" className="card" style={{ textAlign: "left", display: "flex", gap: 14, alignItems: "center", padding: "12px 16px", border: "1px solid var(--line)", opacity: c.ativa ? 1 : 0.6 }} onClick={() => setAberta(c.id)}>
                  {c.logo ? <img src={c.logo} alt="" style={{ width: 64, height: 40, objectFit: "contain" }} /> : <span className="brand-mark" style={{ width: 40, height: 40, fontWeight: 700 }}>{c.nome[0]}</span>}
                  <span style={{ minWidth: 0 }}>
                    <b>{c.nome}</b>
                    <span className="hint" style={{ display: "block" }}>Código {c.codigo}{c.cidade ? ` · ${c.cidade}` : ""} · {c.pessoas} {c.pessoas === 1 ? "pessoa" : "pessoas"}{c.tem_robo ? " · robô com chave" : ""}{!c.ativa ? " · desligada" : ""}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
          {dono && <NovaConta aoCriar={(id) => { carregar().then(() => setAberta(id)); }} notify={notify} />}
        </div>
      )}
    </div>
  );
}

/* ---------- Administradores da Auraxis (Fase 1, 14/12/2026): Dono cadastra, muda e remove; Suporte só vê ---------- */
function AdminsAuraxis({ dono, notify }) {
  const [r, setR] = useState(null);
  const [f, setF] = useState({ email: "", nome: "", papel: "suporte", senha: "" });
  const [busy, setBusy] = useState("");
  const carregar = useCallback(() => contas({ acao: "admins" }).then(setR, (e) => { notify(errMsg(e)); setR({ admins: [] }); }), []);
  useEffect(() => { carregar(); }, [carregar]);
  const fazer = async (k, body, ok) => {
    setBusy(k);
    try { await contas(body); notify(ok); await carregar(); return true; } catch (e) { notify(errMsg(e)); return false; } finally { setBusy(""); }
  };
  const cadastrar = async (e) => {
    e.preventDefault();
    if (await fazer("novo", { acao: "admin_criar", ...f }, `${f.nome} cadastrado. Entra com o e-mail e a senha provisória, cria a senha dele e cadastra o celular (verificação em duas etapas).`)) setF({ email: "", nome: "", papel: "suporte", senha: "" });
  };
  const lista = (r && r.admins) || [];
  return (
    <div className="stack">
      <div className="card form">
        <div className="card-h" style={{ marginBottom: 0 }}><h2>Administradores Auraxis</h2><small>{lista.filter((a) => a.ativo).length} ativos</small></div>
        <p className="hint" style={{ margin: 0 }}><b>Dono:</b> tudo, inclusive criar contas de clientes, módulos, chave do robô, desligar clientes e cuidar dos administradores. <b>Suporte:</b> atende os clientes (pessoas, senhas, permissões, empresas, logins dos portais, Telegram), sem mexer em contas nem administradores. Todos entram com verificação em duas etapas e tudo fica no registro.</p>
        {r === null ? <p className="hint">Carregando…</p> : (
          <div style={{ overflowX: "auto" }}>
            <table className="itab">
              <thead><tr><th>Nome / e-mail</th><th>Papel</th><th>Situação</th><th></th></tr></thead>
              <tbody>
                {lista.map((a) => {
                  const eu = a.email === r.eu;
                  return (
                    <tr key={a.email} style={!a.ativo ? { opacity: 0.55 } : null}>
                      <td><b>{a.nome || "—"}</b>{eu && <span className="hint"> (você)</span>}<div className="hint">{a.email}</div></td>
                      <td>{dono && !eu ? (
                        <select className="input" value={a.papel} disabled={!!busy} onChange={(e) => fazer(a.email, { acao: "admin_alterar", email: a.email, papel: e.target.value }, "Papel alterado")}>
                          <option value="dono">Dono</option><option value="suporte">Suporte</option>
                        </select>) : a.papel === "dono" ? "Dono" : "Suporte"}</td>
                      <td>{!a.ativo ? "desligado" : a.trocar_senha ? "aguardando criar a senha" : a.duas_etapas ? "✓ duas etapas" : "⚠ sem duas etapas ainda"}</td>
                      <td>{dono && !eu && (
                        <div className="row-inline" style={{ gap: 6, flexWrap: "wrap" }}>
                          <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => { const s = prompt(`Nova senha provisória para ${a.nome || a.email} (mínimo 10 caracteres):`); if (s) fazer(a.email, { acao: "admin_senha", email: a.email, senha: s }, "Senha provisória trocada"); }}>Nova senha provisória</button>
                          {a.duas_etapas && <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => confirm(`Zerar a verificação em duas etapas de ${a.nome || a.email}? Use só se a pessoa perdeu o celular. No próximo acesso ela cadastra de novo.`) && fazer(a.email, { acao: "admin_zerar_duas_etapas", email: a.email }, "Verificação zerada")}>Zerar duas etapas</button>}
                          <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => fazer(a.email, { acao: "admin_alterar", email: a.email, ativo: !a.ativo }, a.ativo ? "Administrador desligado" : "Administrador religado")}>{a.ativo ? "Desligar" : "Religar"}</button>
                          <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => confirm(`Remover ${a.nome || a.email} dos administradores Auraxis? A pessoa perde o acesso ao painel na hora.`) && fazer(a.email, { acao: "admin_remover", email: a.email }, "Administrador removido")}>Remover</button>
                        </div>
                      )}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {dono && (
          <form className="form" onSubmit={cadastrar} noValidate autoComplete="off" style={{ borderTop: "1px solid var(--line-2)", paddingTop: 12 }}>
            <b style={{ fontSize: 13.5 }}>Cadastrar administrador</b>
            <div className="fgrid">
              <div className="field"><label htmlFor="ax-nome">Nome</label><input id="ax-nome" className="input" maxLength={60} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></div>
              <div className="field"><label htmlFor="ax-email">E-mail (é o login)</label><input id="ax-email" className="input" type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
              <div className="field"><label htmlFor="ax-papel">Papel</label><select id="ax-papel" className="input" value={f.papel} onChange={(e) => setF({ ...f, papel: e.target.value })}><option value="suporte">Suporte</option><option value="dono">Dono</option></select></div>
              <div className="field"><label htmlFor="ax-senha">Senha provisória (mín. 10)</label><input id="ax-senha" className="input" autoComplete="new-password" value={f.senha} onChange={(e) => setF({ ...f, senha: e.target.value })} /></div>
            </div>
            <p className="hint" style={{ margin: 0 }}>A pessoa entra com o e-mail e a senha provisória, cria a senha dela e cadastra o celular. Ninguém muda nem remove o próprio acesso, e sempre fica pelo menos um Dono ativo.</p>
            <button className="btn" style={{ alignSelf: "flex-start" }} disabled={!!busy}>{busy === "novo" ? <span className="spin" /> : null}Cadastrar</button>
          </form>
        )}
      </div>
    </div>
  );
}

/* ---------- Registro de tudo que a Auraxis faz (quem, quando, em qual cliente e o quê) ---------- */
const ACOES_AX = {
  conta_criar: "Criou a conta", conta_alterar: "Alterou a conta", pessoa_criar: "Cadastrou pessoa", pessoa_senha: "Deu senha provisória",
  pessoa_alterar: "Alterou pessoa", pessoa_remover: "Removeu pessoa", pessoa_permissoes: "Mudou permissões", robo_chave: "Gerou chave do robô", empresa_criar: "Cadastrou empresa",
  empresa_alterar: "Alterou empresa", login_portal_salvar: "Salvou login de portal", login_portal_remover: "Removeu login de portal", telegram: "Configurou Telegram",
  admin_criar: "Cadastrou administrador", admin_alterar: "Alterou administrador", admin_senha: "Senha provisória de administrador",
  admin_zerar_duas_etapas: "Zerou duas etapas", admin_remover: "Removeu administrador",
};
function RegistroAuraxis({ contaId = null, contas: lista = [], notify }) {
  const [linhas, setLinhas] = useState(null);
  useEffect(() => {
    sb.rpc("ax_registro", { p_conta: contaId, p_limite: contaId ? 100 : 300 }).then(({ data, error }) => { if (error) { notify(errMsg(error)); setLinhas([]); } else setLinhas(data || []); });
  }, [contaId]);
  const nomeConta = (id) => (lista.find((c) => c.id === id) || {}).nome || "";
  const detalhe = (d) => Object.entries(d || {}).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : typeof v === "object" && v !== null ? JSON.stringify(v) : v}`).join(" · ");
  return (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Registro de atividades da Auraxis</h2><small>{contaId ? "desta empresa" : "todas as empresas"}</small></div>
      <p className="hint" style={{ margin: 0 }}>Tudo o que um administrador Auraxis faz fica aqui e não pode ser apagado pelo app. Senhas nunca aparecem.</p>
      {linhas === null ? <p className="hint">Carregando…</p> : !linhas.length ? <p className="hint">Nada registrado ainda.</p> : (
        <div style={{ overflowX: "auto" }}>
          <table className="itab compacta">
            <thead><tr><th>Quando</th><th>Quem</th>{!contaId && <th>Empresa</th>}<th>O quê</th><th>Detalhe</th></tr></thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{new Date(l.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</td>
                  <td>{l.quem}{l.papel ? <span className="hint"> · {l.papel}</span> : null}</td>
                  {!contaId && <td>{l.conta_id ? nomeConta(l.conta_id) || "—" : "Auraxis"}</td>}
                  <td>{ACOES_AX[l.acao] || l.acao}{l.alvo ? <b> · {l.alvo}</b> : null}</td>
                  <td className="hint">{detalhe(l.detalhe)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
