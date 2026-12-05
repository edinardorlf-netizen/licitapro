// =====================================================================
// LicitaPro · Ficha cadastral do cliente em PDF (Orçamentos → 📝 Cadastrar cliente), feita no navegador.
// Texto de verdade (Helvetica, acentos pelo WinAnsi), A4, quebra de página; logo da conta e dados da empresa da proposta.
// Serve para baixar, imprimir e mandar pelo WhatsApp (o arquivo é o mesmo).
// =====================================================================

const PW = 595, PH = 842, M = 40, LARG = PW - 2 * M;

// largura aproximada dos caracteres da Helvetica (em milésimos do tamanho da letra)
function largCar(c) {
  if (c === " ") return 278;
  if (/[il.,:;'|!]/.test(c)) return 222;
  if (/[fjtrI\-()\/]/.test(c)) return 300;
  if (/[mMW]/.test(c)) return 860;
  if (/[wOQGCDHNU]/.test(c)) return 740;
  if (/[A-Z]/.test(c)) return 667;
  if (/[0-9]/.test(c)) return 556;
  return 540;
}
const larg = (s, tam, negrito) => [...String(s)].reduce((a, c) => a + largCar(c), 0) * tam / 1000 * (negrito ? 1.06 : 1);

/** Quebra o texto em linhas que cabem na largura */
function quebrar(s, tam, max, negrito) {
  const out = [];
  for (const par of String(s == null ? "" : s).split(/\r?\n/)) {
    let lin = "";
    for (const w of par.split(/\s+/).filter(Boolean)) {
      const t = lin ? `${lin} ${w}` : w;
      if (larg(t, tam, negrito) <= max || !lin) lin = t; else { out.push(lin); lin = w; }
    }
    out.push(lin);
  }
  return out.length ? out : [""];
}

// texto PDF em WinAnsi: acentos viram \ooo; o que não existe no WinAnsi vira um parecido
const TROCA = { "–": "-", "—": "-", "“": '"', "”": '"', "‘": "'", "’": "'", "•": "-", "…": "...", "✓": "OK", "✔": "OK", "✅": "OK", "⬜": "", "▫️": "" };
function esc(s) {
  let o = "";
  for (const ch of String(s)) {
    const c = TROCA[ch] != null ? TROCA[ch] : ch;
    for (const x of c) {
      const n = x.charCodeAt(0);
      if (x === "(" || x === ")" || x === "\\") o += "\\" + x;
      else if (n >= 32 && n < 127) o += x;
      else if (n >= 160 && n <= 255) o += "\\" + n.toString(8).padStart(3, "0");
      else if (n > 255) o += "";
    }
  }
  return o;
}

async function logoJpeg(dataUrl) {
  if (!dataUrl) return null;
  try {
    const img = await new Promise((ok, erro) => { const i = new Image(); i.onload = () => ok(i); i.onerror = erro; i.src = dataUrl; });
    const t = document.createElement("canvas"); t.width = img.width; t.height = img.height;
    const tg = t.getContext("2d"); tg.fillStyle = "#fff"; tg.fillRect(0, 0, t.width, t.height); tg.drawImage(img, 0, 0);
    // corta a borda vazia (branca ou transparente) para o logo aparecer grande
    const px = tg.getImageData(0, 0, t.width, t.height).data;
    let x0 = t.width, y0 = t.height, x1 = -1, y1 = -1;
    for (let yy = 0; yy < t.height; yy++) for (let xx = 0; xx < t.width; xx++) {
      const i = (yy * t.width + xx) * 4;
      if (px[i] < 235 || px[i + 1] < 235 || px[i + 2] < 235) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
    }
    if (x1 < 0) { x0 = 0; y0 = 0; x1 = t.width - 1; y1 = t.height - 1; }
    const mg = Math.round(Math.max(x1 - x0, y1 - y0) * 0.02);
    x0 = Math.max(0, x0 - mg); y0 = Math.max(0, y0 - mg); x1 = Math.min(t.width - 1, x1 + mg); y1 = Math.min(t.height - 1, y1 + mg);
    const c = document.createElement("canvas"); c.width = x1 - x0 + 1; c.height = y1 - y0 + 1;
    c.getContext("2d").drawImage(t, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
    const b = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.92));
    return { w: c.width, h: c.height, bytes: new Uint8Array(await b.arrayBuffer()) };
  } catch { return null; }
}

const semAcento = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const fmtDataBR = (iso) => { if (!iso) return ""; const [a, m, d] = String(iso).slice(0, 10).split("-"); return `${d}/${m}/${a}`; };

/**
 * Monta a ficha. cli = dados do cliente (campos do cadastro); empresa = {nome, cnpj, telefone, endereco, cidade, email, logo} (logo da conta);
 * docs = [{ nome, obrigatorio, entregue: { enviado_em, validade } | null, dispensado: { motivo, por, em } | null }]; por = quem cadastrou.
 */
export async function fichaPdf({ cli, empresa = {}, docs = [], por, codigo }) {
  const paginas = [[]];
  let y = PH - M;
  const op = (s) => paginas[paginas.length - 1].push(s);
  const novaPagina = () => { paginas.push([]); y = PH - M; };
  const cabe = (h) => { if (y - h < M - 10) novaPagina(); };
  const texto = (x, yy, s, tam = 10, negrito = false, cinza = false) =>
    op(`${cinza ? "0.4 g" : "0 g"} BT /${negrito ? "F2" : "F1"} ${tam} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td (${esc(s)}) Tj ET`);
  const ret = (x, yy, w, h, fundo) => op(fundo ? `0.93 g ${x.toFixed(1)} ${yy.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f` : `0.75 G 0.6 w ${x.toFixed(1)} ${yy.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re S`);

  // cabeçalho
  const logo = await logoJpeg(empresa.logo);
  let xTxt = M;
  if (logo) { // cabe numa caixa de 170 × 54, sem esticar, centralizado na altura do cabeçalho
    const esc = Math.min(170 / logo.w, 54 / logo.h), w = logo.w * esc, h = logo.h * esc;
    op(`q ${w.toFixed(1)} 0 0 ${h.toFixed(1)} ${M} ${(y - 27 - h / 2).toFixed(1)} cm /Im0 Do Q`); xTxt = M + w + 14;
  }
  texto(xTxt, y - 12, empresa.nome || "", 12, true);
  [[empresa.cnpj && `CNPJ ${empresa.cnpj}`, empresa.telefone], [empresa.endereco, empresa.cidade && !semAcento(empresa.endereco).includes(semAcento(empresa.cidade)) ? empresa.cidade : ""], [empresa.email]]
    .map((l) => l.filter(Boolean).join("  ·  ")).filter(Boolean)
    .forEach((l, i) => texto(xTxt, y - 24 - i * 11, quebrar(l, 8.5, PW - M - xTxt)[0], 8.5, false, true));
  y -= 56;
  op(`0 G 1 w ${M} ${y} m ${PW - M} ${y} l S`);
  y -= 24;
  texto(M, y, "FICHA CADASTRAL DE CLIENTE", 15, true);
  const hoje = new Date().toLocaleDateString("pt-BR");
  const dir = `${codigo ? `Cliente nº ${codigo}  ·  ` : ""}${hoje}`;
  texto(PW - M - larg(dir, 9), y + 2, dir, 9, false, true);
  y -= 16;

  const secao = (t) => { cabe(40); y -= 7; ret(M, y - 16, LARG, 18, true); texto(M + 6, y - 11, t, 10, true); y -= 18; };
  // linha de campos: [[rótulo, valor, fração da largura]]
  const linha = (campos) => {
    const ls = campos.map(([, v, f]) => quebrar(v || "—", 10, LARG * f - 10));
    const h = 16 + Math.max(...ls.map((l) => l.length)) * 12;
    cabe(h);
    let x = M;
    campos.forEach(([rot, , f], i) => {
      const w = LARG * f;
      ret(x, y - h, w, h);
      texto(x + 5, y - 9, rot.toUpperCase(), 6.5, false, true);
      ls[i].forEach((l, j) => texto(x + 5, y - 21 - j * 12, l, 10, i === 0 && rot.startsWith("Raz")));
      x += w;
    });
    y -= h;
  };

  secao("DADOS DA EMPRESA");
  linha([["Razão social / nome", cli.nome, 1]]);
  linha([["Nome fantasia", cli.fantasia, 0.6], ["Segmento", cli.segmento, 0.4]]);
  linha([["CNPJ / CPF", cli.cnpj_cpf, 0.5], ["Inscrição estadual", cli.inscricao_estadual, 0.5]]);
  secao("ENDEREÇO");
  linha([["Endereço", cli.endereco, 0.7], ["Bairro", cli.bairro, 0.3]]);
  linha([["Cidade", cli.cidade, 0.5], ["UF", cli.uf, 0.15], ["CEP", cli.cep, 0.35]]);
  secao("CONTATO");
  linha([["Responsável", cli.contato_nome, 0.6], ["Cargo", cli.contato_cargo, 0.4]]);
  linha([["Telefone", cli.telefone, 0.3], ["WhatsApp", cli.whatsapp, 0.3], ["E-mail", cli.email, 0.4]]);
  if (cli.obs) { secao("OBSERVAÇÕES"); linha([["Observações", cli.obs, 1]]); }

  if (docs.length) {
    secao("DOCUMENTOS");
    for (const d of docs) {
      const st = d.entregue ? `Entregue em ${fmtDataBR(d.entregue.enviado_em)}${d.entregue.validade ? ` · validade ${fmtDataBR(d.entregue.validade)}` : ""}`
        : d.dispensado ? `${String(d.dispensado.motivo || "Dispensado").toUpperCase()}${d.dispensado.em ? ` em ${fmtDataBR(d.dispensado.em)}` : ""}${d.dispensado.por ? ` (${d.dispensado.por})` : ""}`
        : d.obrigatorio ? "PENDENTE" : "não entregue";
      const ls = quebrar(d.nome + (d.obrigatorio ? " *" : ""), 9.5, LARG * 0.6 - 10);
      const h = 5 + ls.length * 12;
      cabe(h);
      ret(M, y - h, LARG, h);
      ls.forEach((l, j) => texto(M + 5, y - 12 - j * 12, l, 9.5));
      texto(M + LARG * 0.6, y - 12, st, 9.5, !d.entregue && d.obrigatorio, !d.entregue && !d.obrigatorio);
      y -= h;
    }
    cabe(14); y -= 11; texto(M, y, "* documento obrigatório", 7.5, false, true);
  }

  cabe(52);
  y -= 38;
  op(`0 G 0.6 w ${M} ${y} m ${M + 230} ${y} l S ${PW - M - 230} ${y} m ${PW - M} ${y} l S`);
  texto(M, y - 12, "Assinatura do cliente", 8.5, false, true);
  texto(PW - M - 230, y - 12, `Cadastrado por${por ? `: ${por}` : ""}`, 8.5, false, true);

  // monta o arquivo
  const enc = new TextEncoder();
  const partes = [], offs = [];
  let tam = 0;
  const add = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; partes.push(b); tam += b.length; };
  const obj = (n, corpo) => { offs[n] = tam; add(`${n} 0 obj\n`); (Array.isArray(corpo) ? corpo : [corpo]).forEach(add); add("\nendobj\n"); };
  add("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const np = paginas.length, base = 6; // 1 catálogo, 2 páginas, 3 F1, 4 F2, 5 logo (ou vazio)
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${np} /Kids [${paginas.map((_, i) => `${base + i * 2} 0 R`).join(" ")}] >>`);
  obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  obj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  if (logo) obj(5, [`<< /Type /XObject /Subtype /Image /Width ${logo.w} /Height ${logo.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.bytes.length} >>\nstream\n`, logo.bytes, "\nendstream"]);
  else obj(5, "<< >>");
  paginas.forEach((ops, i) => {
    const pg = base + i * 2, ct = pg + 1;
    const cont = ops.join("\n");
    obj(pg, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${logo ? " /XObject << /Im0 5 0 R >>" : ""} >> /Contents ${ct} 0 R >>`);
    obj(ct, `<< /Length ${enc.encode(cont).length} >>\nstream\n${cont}\nendstream`);
  });
  const total = base + np * 2;
  const xref = tam;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += `${String(offs[i]).padStart(10, "0")} 00000 n \n`;
  add(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(partes, { type: "application/pdf" });
}

/** Resumo em texto (para a mensagem do WhatsApp) */
export function fichaTexto(cli, codigo) {
  const l = [
    `*Ficha cadastral${codigo ? ` · cliente ${codigo}` : ""}*`,
    `Razão social: ${cli.nome || ""}`, cli.fantasia && `Fantasia: ${cli.fantasia}`,
    cli.cnpj_cpf && `CNPJ/CPF: ${cli.cnpj_cpf}`, `Inscrição estadual: ${cli.inscricao_estadual || "—"}`,
    `Endereço: ${[cli.endereco, cli.bairro].filter(Boolean).join(" - ")}`, `${[cli.cidade, cli.uf].filter(Boolean).join("/")}${cli.cep ? ` · CEP ${cli.cep}` : ""}`,
    cli.contato_nome && `Responsável: ${cli.contato_nome}${cli.contato_cargo ? ` (${cli.contato_cargo})` : ""}`,
    cli.telefone && `Telefone: ${cli.telefone}`, cli.whatsapp && `WhatsApp: ${cli.whatsapp}`, cli.email && `E-mail: ${cli.email}`,
  ];
  return l.filter(Boolean).join("\n");
}
