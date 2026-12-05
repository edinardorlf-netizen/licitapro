// =====================================================================
// LicitaPro · Inscrição estadual pelo CNPJ (Supabase Edge Function "licita-ie", 05/12/2026, pedido do dono)
//
// Consulta oficial do Cadastro Centralizado de Contribuintes (CCC) da SEFAZ pelo web service
// CadConsultaCadastro4 (NF-e), com o certificado digital A1 da própria empresa (TLS com certificado de cliente).
//   POST { acao: "status" }            → { configurado, valido_ate, titular }  (nunca devolve o certificado)
//   POST { acao: "consultar", cnpj, uf } → { ok, situacao, inscricoes: [{ ie, situacao, nome, regime, inicio, endereco }] }
// Por enquanto só MG (o servidor de MG usa certificado de servidor comum; os da SVRS pedem a cadeia ICP-Brasil).
// O certificado fica nos Secrets das Edge Functions, um por conta (código da conta em maiúsculas):
//   CERT_A1_PFX_<CODIGO> = arquivo .pfx em base64     CERT_A1_SENHA_<CODIGO> = senha do .pfx
// Só consulta cadastro: não assina nem envia nada. Respostas guardadas 30 dias em prospeccao_cache (chave "ie:UF:CNPJ").
// Acesso: login de alguém ativo da equipe (a conta vem do login), ou x-cron-key = segredos.cron + conta (testes).
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import forge from "npm:node-forge@1.3.1";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SB_URL, SERVICE, { auth: { persistSession: false } });
const VALIDADE_MS = 30 * 24 * 3600 * 1000;

const SERVICOS: Record<string, string> = {
  MG: "https://nfe.fazenda.mg.gov.br/nfe2/services/CadConsultaCadastro4",
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const soDig = (s: unknown) => String(s ?? "").replace(/\D/g, "");

/** Certificado da conta: PEM do certificado e da chave + validade e titular. Fica guardado enquanto a função estiver viva. */
const certs = new Map<string, { cert: string; key: string; validoAte: string; titular: string; client: any }>();
function certificado(codigo: string) {
  if (certs.has(codigo)) return certs.get(codigo)!;
  const sufixo = codigo.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const b64 = (Deno.env.get(`CERT_A1_PFX_${sufixo}`) || "").replace(/\s+/g, "");
  const senha = Deno.env.get(`CERT_A1_SENHA_${sufixo}`) || "";
  if (!b64) return null;
  let p12;
  try { p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.decode64(b64)), false, senha); }
  catch { throw new Error("Não consegui abrir o certificado: confira o arquivo .pfx e a senha guardados no cofre."); }
  const kb = (p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || [])
    .concat(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []);
  const cbs = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  if (!kb.length || !cbs.length) throw new Error("O certificado guardado não tem a chave privada.");
  // certificado da empresa = o que tem a mesma chave pública da chave privada; os outros são a cadeia
  const chave = kb[0].key as forge.pki.rsa.PrivateKey;
  const doTitular = cbs.find((b: any) => b.cert && (b.cert.publicKey as any).n.equals((chave as any).n)) || cbs[0];
  const cadeia = [doTitular, ...cbs.filter((b: any) => b !== doTitular)].map((b: any) => forge.pki.certificateToPem(b.cert)).join("\n");
  const c = doTitular.cert;
  const cn = (c.subject.getField("CN") || {}).value || "";
  const item = {
    cert: cadeia, key: forge.pki.privateKeyToPem(chave), validoAte: c.validity.notAfter.toISOString(), titular: String(cn).replace(/:\d{14}$/, ""),
    client: null as any,
  };
  item.client = (Deno as any).createHttpClient({ cert: item.cert, key: item.key });
  certs.set(codigo, item);
  return item;
}

const tag = (xml: string, t: string) => { const m = xml.match(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`)); return m ? m[1].trim() : ""; };
const todas = (xml: string, t: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`, "g"))].map((m) => m[1]);
const desesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const SIT: Record<string, string> = { "0": "não habilitado", "1": "habilitado" };

async function consultar(codigo: string, cnpj: string, uf: string) {
  const url = SERVICOS[uf];
  if (!url) return { ok: false, motivo: "uf", mensagem: `A consulta da inscrição estadual pela SEFAZ ainda não está ligada para ${uf} (só MG).` };
  const chaveCache = `ie:${uf}:${cnpj}`;
  const { data: cache } = await db.from("prospeccao_cache").select("dados,buscado_em").eq("chave", chaveCache).maybeSingle();
  if (cache && Date.now() - new Date(cache.buscado_em).getTime() < VALIDADE_MS) return { ...cache.dados, do_cache: cache.buscado_em };

  const c = certificado(codigo);
  if (!c) return { ok: false, motivo: "sem_certificado", mensagem: "O certificado digital da empresa ainda não foi guardado no cofre." };
  const corpo = `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/CadConsultaCadastro4"><ConsCad xmlns="http://www.portalfiscal.inf.br/nfe" versao="2.00"><infCons><xServ>CONS-CAD</xServ><UF>${uf}</UF><CNPJ>${cnpj}</CNPJ></infCons></ConsCad></nfeDadosMsg></soap12:Body></soap12:Envelope>`;
  let xml = "";
  try {
    const r = await fetch(url, {
      method: "POST", body: corpo, client: c.client, signal: AbortSignal.timeout(30_000),
      headers: { "Content-Type": 'application/soap+xml; charset=utf-8; action="http://www.portalfiscal.inf.br/nfe/wsdl/CadConsultaCadastro4/consultaCadastro"' },
    } as any);
    xml = await r.text();
    if (!r.ok && !/retConsCad/.test(xml)) throw new Error(`SEFAZ respondeu ${r.status}: ${desesc(tag(xml, "Text") || tag(xml, "faultstring") || xml).slice(0, 200)}`);
  } catch (e) {
    const m = (e as Error).message || String(e);
    if (/HandshakeFailure|certificate|alert/i.test(m)) throw new Error(`A SEFAZ recusou a conexão com o certificado (vencido ou não é o e-CNPJ da empresa?). ${m.slice(0, 160)}`);
    throw new Error(`SEFAZ fora do ar ou sem resposta: ${m.slice(0, 200)}`);
  }
  const ret = desesc(tag(xml, "retConsCad") || xml);
  const cStat = tag(ret, "cStat"), xMotivo = tag(ret, "xMotivo");
  const inscricoes = todas(ret, "infCad").map((x) => {
    const e = tag(x, "ender");
    return {
      ie: tag(x, "IE"), situacao: SIT[tag(x, "cSit")] || tag(x, "cSit"), nome: tag(x, "xNome"), fantasia: tag(x, "xFant"),
      regime: tag(x, "xRegApur"), cnae: tag(x, "CNAE"), inicio: tag(x, "dIniAtiv"), baixa: tag(x, "dBaixa"),
      endereco: e ? { logradouro: tag(e, "xLgr"), numero: tag(e, "nro"), complemento: tag(e, "xCpl"), bairro: tag(e, "xBairro"), cidade: tag(e, "xMun"), cep: tag(e, "CEP") } : null,
    };
  });
  // 111/112 = achou; 259 = não é contribuinte na UF (ex.: só presta serviço). Outros = recusa/erro da SEFAZ.
  const ok = cStat === "111" || cStat === "112";
  const res = { ok, cStat, mensagem: xMotivo, uf, inscricoes, nao_contribuinte: cStat === "259" };
  if (ok || cStat === "259") await db.from("prospeccao_cache").upsert({ chave: chaveCache, dados: res, buscado_em: new Date().toISOString() });
  return res;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    // quem pede e de qual conta
    let codigo = "";
    const cron = req.headers.get("x-cron-key") || "";
    if (cron) {
      const { data: seg } = await db.from("segredos").select("valor").eq("chave", "cron").maybeSingle();
      if (!seg || seg.valor !== cron) return json({ erro: "acesso negado" }, 401);
      codigo = String(body.conta || "");
    } else {
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await db.auth.getUser(token);
      const email = (u?.user?.email || "").toLowerCase();
      if (!email) return json({ erro: "entre de novo no LicitaPro" }, 401);
      const { data: m } = await db.from("equipe").select("ativo,contas(codigo,ativa)").eq("email", email).maybeSingle();
      if (!m || !m.ativo || !(m as any).contas?.ativa) return json({ erro: "acesso negado" }, 403);
      codigo = (m as any).contas.codigo;
    }
    if (!codigo) return json({ erro: "conta não informada" }, 400);

    if (body.acao === "status") {
      const c = certificado(codigo);
      return json(c ? { configurado: true, valido_ate: c.validoAte, titular: c.titular, ufs: Object.keys(SERVICOS) } : { configurado: false, ufs: Object.keys(SERVICOS) });
    }
    if (body.acao === "consultar") {
      const cnpj = soDig(body.cnpj);
      if (cnpj.length !== 14) return json({ erro: "CNPJ precisa ter 14 números" }, 400);
      return json(await consultar(codigo, cnpj, String(body.uf || "MG").toUpperCase()));
    }
    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    return json({ erro: (e as Error).message || String(e) }, 200);
  }
});
