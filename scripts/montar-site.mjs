// Monta a pasta "publicar/" só com o que o site precisa (Cloudflare Pages).
// O resto do repositório (src/, supabase/, CLAUDE.md, desktop/...) não vai ao ar.
// Uso: node scripts/montar-site.mjs   (na Cloudflare: comando de build, pasta de saída "publicar")
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const saida = join(raiz, "publicar");

// Arquivos soltos da raiz e pastas inteiras que o site serve.
const ARQUIVOS = ["index.html", "app.js", "config.js", "painel.html", "arremate.html", "assistente-licitar.html", "manifest.webmanifest", "sw.js"];
const PASTAS = ["icons", "arremate", "assistente", "robo-lances"];

// Só o que está no git: nunca leva config.env, perfil do navegador, logs etc. que existam no computador.
const noGit = new Set(execFileSync("git", ["ls-files", ...ARQUIVOS, ...PASTAS], { cwd: raiz, encoding: "utf8" }).split(/\r?\n/).filter(Boolean));
for (const a of ARQUIVOS) if (!noGit.has(a)) throw new Error(`Falta no git: ${a}`);

rmSync(saida, { recursive: true, force: true });
mkdirSync(saida, { recursive: true });
for (const a of noGit) {
  const destino = join(saida, a);
  mkdirSync(dirname(destino), { recursive: true });
  cpSync(join(raiz, a), destino);
}

// Igual ao GitHub Pages: o Arremate (outro endereço) baixa os arquivos do robô e lê a versão do app daqui.
writeFileSync(join(saida, "_headers"), [
  "/*",
  "  Access-Control-Allow-Origin: *",
  "  X-Content-Type-Options: nosniff",
  "  Referrer-Policy: strict-origin-when-cross-origin",
  "",
].join("\n"));

// Sem 404.html a Cloudflare devolve o index.html para qualquer endereço (e um arquivo que falta pareceria existir).
writeFileSync(join(saida, "404.html"), '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Não encontrado</title><body style="font-family:system-ui;padding:40px">Página não encontrada. <a href="/">Abrir o LicitaPro</a></body></html>');

if (!existsSync(join(saida, "index.html"))) throw new Error("Pasta publicar sem index.html");
console.log(`publicar/: ${noGit.size + 2} arquivos`);
