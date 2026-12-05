// =====================================================================
// LicitaPro · escaneador de documentos (roda no navegador, sem biblioteca externa)
// Foto da câmera → página tratada (tamanho, giro, "modo documento" = cinza com contraste)
// → várias páginas num PDF (cada página = uma imagem JPEG em folha A4).
// =====================================================================

const LADO_MAX = 1800; // px no lado maior (boa leitura e arquivo leve)

/** Carrega um arquivo de imagem num <img> */
function carregar(file) {
  return new Promise((ok, erro) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { ok(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
    img.onerror = () => { URL.revokeObjectURL(url); erro(new Error("Não consegui abrir a imagem.")); };
    img.src = url;
  });
}

/** Página a partir da foto: { src (canvas original reduzido), giro: 0, documento: true } */
export async function novaPagina(file) {
  const img = await carregar(file);
  const esc = Math.min(1, LADO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * esc); c.height = Math.round(img.naturalHeight * esc);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return { id: Math.random().toString(36).slice(2), src: c, giro: 0, documento: true };
}

/** Desenha a página tratada (giro + modo documento) num canvas novo */
export function renderizar(p) {
  const s = p.src, gira = p.giro % 180 !== 0;
  const c = document.createElement("canvas");
  c.width = gira ? s.height : s.width; c.height = gira ? s.width : s.height;
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2); g.rotate((p.giro * Math.PI) / 180);
  g.drawImage(s, -s.width / 2, -s.height / 2);
  if (p.documento) {
    const d = g.getImageData(0, 0, c.width, c.height), px = d.data;
    // cinza + níveis automáticos (8% mais claro = papel → branco; 1% mais escuro = texto → preto)
    const hist = new Uint32Array(256);
    for (let i = 0; i < px.length; i += 4) { const y = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000 | 0; px[i] = y; hist[y]++; }
    const total = px.length / 4;
    let baixo = 0, alto = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.01) { baixo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.08) { alto = v; break; } }
    baixo = Math.min(baixo, Math.round(alto * 0.5)); // a mesa em volta do papel fica cinza, não preta; só o texto vai ao preto
    const faixa = Math.max(alto - baixo, 40);
    for (let i = 0; i < px.length; i += 4) {
      let v = ((px[i] - baixo) * 255) / faixa;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      v = 255 * Math.pow(v / 255, 1.3); // escurece um pouco o texto
      px[i] = px[i + 1] = px[i + 2] = v;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.putImageData(d, 0, 0);
  }
  return c;
}

const jpeg = (canvas, q = 0.72) => new Promise((ok) => canvas.toBlob((b) => b.arrayBuffer().then((a) => ok(new Uint8Array(a))), "image/jpeg", q));

/** Monta o PDF (A4, uma imagem por página, centralizada) e devolve um Blob */
export async function montarPdf(paginas) {
  const imgs = [];
  for (const p of paginas) { const c = renderizar(p); imgs.push({ w: c.width, h: c.height, bytes: await jpeg(c) }); }
  const enc = new TextEncoder();
  const partes = [], offsets = [];
  let tam = 0;
  const pos = () => tam;
  const add = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; partes.push(b); tam += b.length; };
  add("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const n = imgs.length; // objetos: 1 catálogo, 2 páginas, depois 3 por página (página, imagem, conteúdo)
  const obj = (num, corpo) => { offsets[num] = pos(); add(`${num} 0 obj\n`); if (Array.isArray(corpo)) corpo.forEach(add); else add(corpo); add("\nendobj\n"); };
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${imgs.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
  imgs.forEach((im, i) => {
    const pg = 3 + i * 3, ob = pg + 1, ct = pg + 2;
    const deitada = im.w > im.h;
    const W = deitada ? 842 : 595, H = deitada ? 595 : 842, M = 18;
    const esc = Math.min((W - 2 * M) / im.w, (H - 2 * M) / im.h);
    const dw = im.w * esc, dh = im.h * esc, dx = (W - dw) / 2, dy = (H - dh) / 2;
    const cont = `q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${dx.toFixed(2)} ${dy.toFixed(2)} cm /Im0 Do Q`;
    obj(pg, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${ob} 0 R >> >> /Contents ${ct} 0 R >>`);
    obj(ob, [`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`, im.bytes, "\nendstream"]);
    obj(ct, `<< /Length ${cont.length} >>\nstream\n${cont}\nendstream`);
  });
  const total = 3 + n * 3;
  const xref = pos();
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  add(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(partes, { type: "application/pdf" });
}

/** Lista de documentos do cadastro a partir do texto dos Ajustes ("*" = obrigatório, "[validade]" = pede validade) */
export const DOCS_PADRAO = [
  "* Cartão CNPJ",
  "* Inscrição Estadual (ou declaração de isento)",
  "* Alvará / Licença Sanitária (Vigilância Sanitária) [validade]",
  "Alvará de funcionamento (Prefeitura) [validade]",
  "* Registro do responsável técnico (CRO / CRM / CRF / CRMV) [validade]",
  "Contrato social ou requerimento de empresário",
  "* Documento do responsável legal (RG/CNH e CPF)",
  "Comprovante de endereço",
  "AFE / AE (Anvisa), se tiver",
  "Ficha cadastral assinada",
];
export function lerDocs(linhas) {
  return (linhas && linhas.length ? linhas : DOCS_PADRAO).map((l) => String(l).trim()).filter(Boolean).map((l) => {
    const obrigatorio = l.startsWith("*");
    const validade = /\[validade\]/i.test(l);
    const nome = l.replace(/^\*\s*/, "").replace(/\s*\[validade\]\s*/i, "").trim();
    return { nome, obrigatorio, validade };
  });
}
