// Compila src/ → app.js. A versão sai do "app.js?v=N" do index.html: aumente o N a cada publicação,
// para os aparelhos se atualizarem sozinhos (src/atualizar.js).
import fs from "node:fs";
import { buildSync } from "esbuild";
const v = (fs.readFileSync("index.html", "utf8").match(/app\.js\?v=(\d+)/) || [])[1];
if (!v) throw new Error("Não achei app.js?v=N no index.html.");
buildSync({ entryPoints: ["src/main.jsx"], bundle: true, minify: true, format: "iife", target: "es2018", define: { "process.env.NODE_ENV": '"production"', __VERSAO__: v }, outfile: "app.js", logLevel: "info" });
console.log(`Versão ${v}.`);
