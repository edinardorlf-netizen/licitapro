// =====================================================================
// LicitaPro · junta a ficha cadastral e os documentos do cliente num PDF só (05/12/2026, pedido do dono)
// Usa a pdf-lib (carregada do jsDelivr só quando precisa, com SRI). PDFs entram com todas as páginas;
// fotos (JPG/PNG) entram numa folha A4, centralizadas. Arquivo que não abre é pulado e avisado.
// =====================================================================

const PDFLIB_URL = "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js";
const PDFLIB_SRI = "sha384-weMABwrltA6jWR8DDe9Jp5blk+tZQh7ugpCsF3JwSA53WZM9/14PjS5LAJNHNjAI";

let carregando = null;
function carregarPdfLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  if (carregando) return carregando;
  carregando = new Promise((ok, falha) => {
    const s = document.createElement("script");
    s.src = PDFLIB_URL; s.integrity = PDFLIB_SRI; s.crossOrigin = "anonymous";
    s.onload = () => (window.PDFLib ? ok(window.PDFLib) : falha(new Error("Não consegui abrir o montador de PDF.")));
    s.onerror = () => { carregando = null; falha(new Error("Não consegui baixar o montador de PDF. Confira a internet e tente de novo.")); };
    document.head.appendChild(s);
  });
  return carregando;
}

/** Converte uma imagem qualquer (ex.: PNG com transparência, WEBP) em JPEG pelo canvas */
async function paraJpeg(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((ok, erro) => { const i = new Image(); i.onload = () => ok(i); i.onerror = erro; i.src = url; });
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0);
    return await new Promise((ok) => c.toBlob((b) => b.arrayBuffer().then((a) => ok(new Uint8Array(a))), "image/jpeg", 0.85));
  } finally { URL.revokeObjectURL(url); }
}

/**
 * ficha = Blob do PDF da ficha; arquivos = [{ blob, nome }] na ordem em que devem entrar.
 * Devolve { blob, pulados: [nome] }.
 */
export async function juntarPdf(ficha, arquivos) {
  const { PDFDocument } = await carregarPdfLib();
  const saida = await PDFDocument.create();
  const pulados = [];
  const colarPdf = async (bytes) => {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const pags = await saida.copyPages(doc, doc.getPageIndices());
    pags.forEach((p) => saida.addPage(p));
  };
  await colarPdf(new Uint8Array(await ficha.arrayBuffer()));
  for (const a of arquivos) {
    try {
      const bytes = new Uint8Array(await a.blob.arrayBuffer());
      const ehPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
      if (ehPdf) { await colarPdf(bytes); continue; }
      const ehJpg = bytes[0] === 0xff && bytes[1] === 0xd8;
      const ehPng = bytes[0] === 0x89 && bytes[1] === 0x50;
      let img;
      try { img = ehJpg ? await saida.embedJpg(bytes) : ehPng ? await saida.embedPng(bytes) : await saida.embedJpg(await paraJpeg(a.blob)); }
      catch { img = await saida.embedJpg(await paraJpeg(a.blob)); }
      const deitada = img.width > img.height;
      const W = deitada ? 842 : 595, H = deitada ? 595 : 842, M = 18;
      const esc = Math.min((W - 2 * M) / img.width, (H - 2 * M) / img.height);
      const pg = saida.addPage([W, H]);
      pg.drawImage(img, { x: (W - img.width * esc) / 2, y: (H - img.height * esc) / 2, width: img.width * esc, height: img.height * esc });
    } catch { pulados.push(a.nome); }
  }
  const bytes = await saida.save();
  return { blob: new Blob([bytes], { type: "application/pdf" }), pulados };
}
