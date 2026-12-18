// LicitaPro para Windows (17/12/2026, pedido do dono): programa próprio, sem depender do navegador.
// É uma janela que mostra o LicitaPro publicado (as telas vêm do servidor, então toda versão nova
// chega sozinha). O instalador de cada cliente leva empresa.json com o convite da empresa:
// o programa já abre na entrada dela, sem link. O instalador da Auraxis vai sem empresa.
const { app, BrowserWindow, shell, session, Menu, dialog } = require("electron");
const path = require("path");
const fs = require("fs");

const SITE = "https://licitapro.auraxistec.com.br/";
const DOMINIO = /(^|\.)auraxistec\.com\.br$/i;

function lerEmpresaJson() {
  const locais = [path.join(process.resourcesPath || "", "empresa.json"), path.join(__dirname, "empresa.json")];
  for (const f of locais) { try { return JSON.parse(fs.readFileSync(f, "utf8")) || {}; } catch (e) { /* sem arquivo */ } }
  return {};
}
const CFG = lerEmpresaJson();
// Painel Auraxis (18/12/2026, pedido do dono): o mesmo programa vira o painel da Auraxis, separado do LicitaPro
// (nome, ícone, pasta de dados e login próprios). Os dois podem ficar instalados no mesmo computador.
const PAINEL = CFG.painel === true;
const NOME = PAINEL ? "Painel Auraxis" : "LicitaPro";
const PARTICAO = PAINEL ? "persist:painel" : "persist:licitapro";
const ICONE = path.join(__dirname, PAINEL ? "recursos-painel" : "recursos", "icone.png");
if (PAINEL) { app.setName(NOME); app.setPath("userData", path.join(app.getPath("appData"), NOME)); }
const EMP = !PAINEL && /^[a-z0-9]{6,30}$/.test(CFG.convite || "") ? CFG : null;
const INICIO = PAINEL ? `${SITE}painel.html` : EMP ? `${SITE}?empresa=${EMP.convite}` : SITE;

const nosso = (u) => { try { const x = new URL(u); return x.protocol === "https:" && DOMINIO.test(x.hostname); } catch (e) { return false; } };

if (!app.requestSingleInstanceLock()) app.quit();
let janela = null;

function criar() {
  janela = new BrowserWindow({
    width: 1360, height: 860, minWidth: 380, minHeight: 560,
    title: NOME, backgroundColor: "#F2F5F8", show: false, autoHideMenuBar: true,
    icon: ICONE,
    webPreferences: { partition: PARTICAO, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  Menu.setApplicationMenu(null);
  janela.once("ready-to-show", () => janela.show());
  janela.loadURL(INICIO);

  // Sem internet ou servidor fora: tela de aviso com "Tentar de novo"
  janela.webContents.on("did-fail-load", (_e, codigo, _desc, url, principal) => {
    if (!principal || codigo === -3) return; // -3 = carregamento trocado, não é erro
    janela.loadFile(path.join(__dirname, "erro.html"), { query: { volta: url && nosso(url) ? url : INICIO } });
  });

  // Links: o que é do LicitaPro/Arremate fica no programa; o resto abre no navegador
  janela.webContents.setWindowOpenHandler(({ url }) => {
    if (nosso(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, width: 1280, height: 820, icon: ICONE } };
    if (/^(https?|mailto|tel|whatsapp):/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  janela.webContents.on("will-navigate", (e, url) => {
    if (url.startsWith("file:") || nosso(url)) return;
    e.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });

  // Atalhos: F5 recarrega, Ctrl+Shift+I abre as ferramentas (suporte), Ctrl +/- zoom
  janela.webContents.on("before-input-event", (e, i) => {
    if (i.type !== "keyDown") return;
    if (i.key === "F5") { janela.webContents.reload(); e.preventDefault(); }
    if (i.control && i.shift && i.key.toLowerCase() === "i") { janela.webContents.toggleDevTools(); e.preventDefault(); }
    if (i.control && (i.key === "=" || i.key === "+")) { janela.webContents.setZoomLevel(janela.webContents.getZoomLevel() + 0.5); e.preventDefault(); }
    if (i.control && i.key === "-") { janela.webContents.setZoomLevel(janela.webContents.getZoomLevel() - 0.5); e.preventDefault(); }
    if (i.control && i.key === "0") { janela.webContents.setZoomLevel(0); e.preventDefault(); }
  });
}

app.on("second-instance", () => { if (janela) { if (janela.isMinimized()) janela.restore(); janela.focus(); } });

app.whenReady().then(() => {
  app.setAppUserModelId(PAINEL ? "br.com.auraxistec.painel" : "br.com.auraxistec.licitapro");
  const s = session.fromPartition(PARTICAO);
  // Câmera (escanear documentos), avisos e área de transferência só para o LicitaPro
  s.setPermissionRequestHandler((wc, perm, ok) => ok(nosso(wc.getURL()) && ["media", "notifications", "clipboard-read", "clipboard-sanitized-write", "fullscreen"].includes(perm)));
  // Arquivos baixados: pergunta onde salvar (padrão Downloads)
  s.on("will-download", (_e, item) => {
    item.setSaveDialogOptions({ defaultPath: path.join(app.getPath("downloads"), item.getFilename()) });
  });
  criar();
});

app.on("window-all-closed", () => app.quit());
process.on("uncaughtException", (e) => { try { dialog.showErrorBox(NOME, String(e && e.message || e)); } catch (x) { /* ignora */ } });
