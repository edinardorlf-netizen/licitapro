// Gera assistente-licitar.html (página do site para instalar o favorito "Assistente LicitaPro").
// Uso: node scripts/gerar-assistente.mjs   (rodar de novo sempre que assistente/licitar.js mudar)
import fs from "node:fs";
import { buildSync } from "esbuild";

const min = buildSync({ entryPoints: ["assistente/licitar.js"], bundle: false, minify: true, target: "es2018", write: false, charset: "utf8" }).outputFiles[0].text.trim();
const href = "javascript:" + encodeURIComponent(min);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Assistente de lances do Licitar · LicitaPro</title>
<style>
body{font:16px/1.5 system-ui,Segoe UI,Arial;max-width:760px;margin:30px auto;padding:0 18px;color:#0E1B2E;background:#F4F6F9}
h1{font-size:24px;margin-bottom:4px} .sub{color:#475569;margin-top:0}
.fav{display:inline-block;background:#F59E0B;color:#0E1B2E;font-weight:700;padding:12px 18px;border-radius:10px;text-decoration:none;border:2px dashed #B45309;cursor:grab}
.box{background:#fff;border-radius:10px;padding:14px 18px;margin:16px 0;box-shadow:0 1px 3px rgba(0,0,0,.08)}
li{margin:6px 0} .aviso{border-left:4px solid #DC2626}
</style></head><body>
<h1>Assistente de lances do Licitar</h1>
<p class="sub">LicitaPro · o assistente sugere o lance e avisa; <b>quem clica em “Enviar” é sempre você</b>.</p>

<div class="box"><b>1. Instalar (uma vez em cada computador)</b>
<ol><li>No Chrome, mostre a barra de favoritos: <b>Ctrl + Shift + B</b>.</li>
<li>Arraste este botão para a barra de favoritos:<br><br><a class="fav" href="${esc(href)}" onclick="alert('Arraste este botão para a barra de favoritos do Chrome. Depois clique nele DENTRO da sala de disputa do Licitar.');return false;">⚖ Assistente LicitaPro</a><br><br></li></ol></div>

<div class="box"><b>2. Antes da disputa</b>
<ol><li>No LicitaPro, em <b>Lances</b>, abra o processo do Licitar e clique em <b>“📋 Copiar mínimos para o assistente”</b>.</li>
<li>Na sala de disputa, clique no favorito, em <b>“colar mínimos”</b>, cole (Ctrl+V) e clique em <b>Guardar mínimos</b>. Também dá para digitar o mínimo de cada lote direto no painel.</li></ol></div>

<div class="box"><b>3. Na disputa</b>
<ul><li>Clique em <b>⚖ Assistente LicitaPro</b> com a sala aberta (botão “Acessar disputa” do Licitar).</li>
<li>O painel mostra cada lote recebendo lances: tempo, nossa posição, melhor valor, nosso valor, mínimo e a <b>sugestão</b> (melhor valor − intervalo).</li>
<li>🔔 1 bip: estamos perdendo um lote. 🔔🔔🔔 3 bips: perdendo com 30 s ou menos.</li>
<li><b>Preencher</b> só escreve o valor no campo do lote; confira e clique em <b>Enviar</b> no Licitar.</li>
<li>Quando a sugestão passa do mínimo, aparece <b>“parar”</b> e o botão some.</li>
<li>A sala mostra 10 lotes por página: o painel lista os que já viu; passe pelas páginas.</li></ul></div>

<div class="box aviso"><b>Importante</b>
<ul><li>O assistente <b>não envia lance</b> nem clica em nada no Licitar: o Licitar não permite robô de lance.</li>
<li>Os mínimos ficam só neste navegador, guardados por processo.</li>
<li>Confira sempre o valor no campo antes de enviar.</li></ul></div>
</body></html>
`;
fs.writeFileSync("assistente-licitar.html", html);
console.log(`assistente-licitar.html gerado (favorito com ${href.length} caracteres).`);
