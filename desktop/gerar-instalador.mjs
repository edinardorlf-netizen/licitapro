// Gera o instalador do LicitaPro para Windows.
//   node gerar-instalador.mjs                      -> instalador da Auraxis (sem empresa: lista todas depois do login Auraxis)
//   node gerar-instalador.mjs <convite> "<Nome>"   -> instalador do cliente, já preso à empresa
// O convite é secreto: fica só em empresa.json (fora do git) e dentro do instalador.
// O instalador sai em Documents/Instaladores LicitaPro (fora do repositório, que é público).
import { writeFileSync, mkdirSync, copyFileSync, readdirSync, rmSync, existsSync } from "fs";
import { execSync } from "child_process";
import { join, dirname } from "path";
import { homedir } from "os";
import { fileURLToPath } from "url";

const aqui = dirname(fileURLToPath(import.meta.url));
const [convite = "", nome = ""] = process.argv.slice(2);
if (convite && !/^[a-z0-9]{6,30}$/.test(convite)) { console.error("Convite inválido."); process.exit(1); }
const rotulo = convite ? (nome || convite).replace(/[\\/:*?"<>|]/g, "").trim() : "Auraxis";
writeFileSync(join(aqui, "empresa.json"), JSON.stringify(convite ? { convite, nome } : {}));

const saida = join(aqui, "saida");
if (existsSync(saida)) rmSync(saida, { recursive: true, force: true });
execSync(`npx electron-builder --win --publish never -c.nsis.artifactName="Instalar LicitaPro - ${rotulo}.\${ext}"`, { cwd: aqui, stdio: "inherit" });

const destino = join(homedir(), "Documents", "Instaladores LicitaPro");
mkdirSync(destino, { recursive: true });
for (const f of readdirSync(saida)) if (f.endsWith(".exe")) { copyFileSync(join(saida, f), join(destino, f)); console.log("Pronto:", join(destino, f)); }
writeFileSync(join(aqui, "empresa.json"), "{}");
