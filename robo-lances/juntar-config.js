// Arremate Auraxis · junta o config.env baixado no app (config-novo.env) com o que já existe neste computador.
// Cada robô baixado tem a sua chave. Se o computador já tem robô (de outra pessoa ou de outra empresa),
// a chave nova entra como CHAVE_2, CHAVE_3… e cada uma roda numa cópia separada, com o seu navegador.
// Chave repetida não entra de novo. Nunca mostra a chave na tela.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const NOVO = path.join(AQUI, "config-novo.env");
const ATUAL = path.join(AQUI, "config.env");
if (!fs.existsSync(NOVO)) process.exit(0);
const ler = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.trim().startsWith("#"))
  .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const novo = ler(NOVO);
if (!fs.existsSync(ATUAL)) { fs.renameSync(NOVO, ATUAL); console.log("Chave do robô guardada."); process.exit(0); }
const atual = ler(ATUAL);
const chaves = Object.entries(atual).filter(([k]) => /^CHAVE(_\d)?$/.test(k));
if (chaves.some(([, v]) => v === novo.CHAVE)) { fs.unlinkSync(NOVO); console.log("Esta chave já estava neste computador."); process.exit(0); }
let n = 2; while (atual[`CHAVE_${n}`] && n <= 9) n++;
if (n > 9) { console.log("Este computador já tem 9 robôs. Remova um no Arremate antes."); process.exit(1); }
const linhas = [`\r\n# Robô de ${novo.NOME || "outra pessoa"} (Arremate Auraxis, ${new Date().toLocaleDateString("pt-BR")})`, `CHAVE_${n}=${novo.CHAVE}`, `NOME_${n}=${novo.NOME || `robô ${n}`}`];
fs.appendFileSync(ATUAL, linhas.join("\r\n") + "\r\n");
fs.unlinkSync(NOVO);
console.log(`Este computador já tinha robô: o de ${novo.NOME || "outra pessoa"} entrou como robô ${n} (cada um com o seu navegador).`);
