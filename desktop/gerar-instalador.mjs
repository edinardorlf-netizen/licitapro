// Gera o instalador do LicitaPro para Windows.
//   node gerar-instalador.mjs                      -> instalador da Auraxis (sem empresa: lista todas depois do login Auraxis)
//   node gerar-instalador.mjs <convite> "<Nome>"   -> instalador do cliente, já preso à empresa
//   node gerar-instalador.mjs painel               -> Painel Auraxis (só para os computadores da Auraxis)
// O convite é secreto: fica só em empresa.json (fora do git) e dentro do instalador.
// O instalador sai em Google Drive › Auraxis › Instaladores LicitaPro (fora do repositório, que é público).
import { writeFileSync, mkdirSync, copyFileSync, readdirSync, rmSync, existsSync } from "fs";
import { execSync } from "child_process";
import { join, dirname } from "path";
import { homedir } from "os";
import { fileURLToPath } from "url";

const aqui = dirname(fileURLToPath(import.meta.url));
const [arg1 = "", nome = ""] = process.argv.slice(2);
const painel = arg1 === "painel";
const convite = painel ? "" : arg1;
if (convite && !/^[a-z0-9]{6,30}$/.test(convite)) { console.error("Convite inválido."); process.exit(1); }
const rotulo = convite ? (nome || convite).replace(/[\\/:*?"<>|]/g, "").trim() : "Auraxis";
writeFileSync(join(aqui, "empresa.json"), JSON.stringify(painel ? { painel: true } : convite ? { convite, nome } : {}));

const saida = join(aqui, "saida");
if (existsSync(saida)) rmSync(saida, { recursive: true, force: true });
const extra = painel
  ? `-c.productName="Painel Auraxis" -c.appId=br.com.auraxistec.painel -c.win.icon=recursos-painel/icone.png -c.nsis.shortcutName="Painel Auraxis" -c.nsis.uninstallDisplayName="Painel Auraxis" -c.nsis.artifactName="Instalar Painel Auraxis.\${ext}"`
  : `-c.nsis.artifactName="Instalar LicitaPro - ${rotulo}.\${ext}"`;
execSync(`npx electron-builder --win --publish never ${extra}`, { cwd: aqui, stdio: "inherit" });

// Tudo do LicitaPro fica na pasta Auraxis do Google Drive (pedido do dono, 18/12/2026); sem o Drive, em Documents
const drive = "H:\\Meu Drive\\Auraxis";
const destino = existsSync(drive) ? join(drive, "Instaladores LicitaPro") : join(homedir(), "Documents", "Instaladores LicitaPro");
mkdirSync(destino, { recursive: true });
for (const f of readdirSync(saida)) if (f.endsWith(".exe")) { copyFileSync(join(saida, f), join(destino, f)); console.log("Pronto:", join(destino, f)); }
writeFileSync(join(aqui, "empresa.json"), "{}");
