import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import Simulador from "./Simulador.jsx";
import RoboAoVivo from "./RoboAoVivo.jsx";
import { Computadores, MeusProcessos, Metricas } from "./Arremate.jsx";
import { estadoServico, ouvirServico, FORA_DO_AR } from "./servico.js";

// Arremate Auraxis (03/12/2026, pedido do dono): o robô de lances é um app separado (arremate.html), com o mesmo
// login e o mesmo banco do LicitaPro. Aqui no LicitaPro a aba Lances só leva até ele.
const ARREMATE = typeof window !== "undefined" && !!window.ARREMATE;
// Painel Auraxis: programa separado (painel.html, 18/12/2026, pedido do dono). O LicitaPro dos clientes não mostra nada da Auraxis.
const PAINEL = typeof window !== "undefined" && !!window.PAINEL;
const linkArremate = () => "https://arremate.auraxistec.com.br/";
function LinkArremate() {
  return (
    <div className="stack">
      <div className="top"><div><h1>Lances</h1><p>O robô de lances agora é um app separado: o <b>Arremate Auraxis</b>. Entra com o mesmo nome e senha do LicitaPro.</p></div></div>
      <div className="card form">
        <p style={{ margin: 0 }}>No Arremate ficam os lances ao vivo, as próximas sessões (preparar lances e valor mínimo), o simulador e os computadores com o robô. Cada pessoa baixa o robô no computador que quiser (casa, empresa…) e escolhe os processos de que vai participar.</p>
        <div className="row-inline"><a className="btn" href={linkArremate()} target="_blank" rel="noopener">Abrir o Arremate Auraxis ↗</a></div>
      </div>
    </div>
  );
}

import CotacaoPainel from "./CotacaoPainel.jsx";
import ModelosEmpresa from "./ModelosEmpresa.jsx";
import { ufDaConta } from "./propostaWord.js";
import PropostaGrade from "./PropostaGrade.jsx";
import PropostaWord from "./PropostaWord.jsx";
import Catalogo, { MarkupMinimo } from "./Catalogo.jsx";
import Reequilibrio from "./Reequilibrio.jsx";
import ContratosLancados, { ordenarAnos } from "./ContratosLancados.jsx";
import OrdensContrato, { ItemRepassado } from "./OrdensContrato.jsx";
import DocumentosEmpresa from "./DocumentosEmpresa.jsx";
import { situacao as situacaoDoc } from "./documentosEmpresa.js";
import Demandas from "./Demandas.jsx";
import LeituraEdital from "./LeituraEdital.jsx";
import CustoEstoque from "./CustoEstoque.jsx";
import { Entrar, TrocarSenha, CampoSenha, LinkConta, prenderAparelho, aparelhoLido, ehInterno, empresasLidas, conviteDaUrl, contaPorConvite, manifestoDaEmpresa } from "./Acesso.jsx";
/* Sai e volta para a entrada, onde a pessoa escolhe outra empresa deste aparelho */
const trocarEmpresa = () => sb.auth.signOut();
import PainelAuraxis from "./PainelAuraxis.jsx";
import DuasEtapas from "./DuasEtapas.jsx";
import Orcamentos from "./Orcamentos.jsx";
import Financeiro from "./Financeiro.jsx";
import SitePagina from "./SiteLoja.jsx";
import BuscarReceita from "./BuscarReceita.jsx";
import {
  sb, appUrl, portal, PORTAIS, ETAPAS, etapa, ATIVAS, A_LANCAR, ACOMPANHANDO, CATEGORIAS, RESULTADOS, resultado, ganhou, PAPEIS, PERMISSOES, contaTem, temPerm, podeAlterar, algumaAlteracao, fmtData, fmtDataCurta, fmtHora, fmtDH, diaChave, hojeChave,
  diaLongo, falta, brl, num, parseNum, fmtIn, errMsg, chamarRobo, iniciais,
  ROBO_PAUSADO,
} from "./util.js";

// Colunas dos processos que a lista usa, e a comparação do aviso do banco com o que a tela já tem.
const PROC_COLS = "id,orgao,municipio,numero,objeto,portal,etapa,responsavel,data_sessao,prazo_impugnacao,prazo_esclarecimento,situacao_pncp,situacao_portal,link_origem,controle_pncp,erro,ultima_verificacao,created_at,valor_estimado,empresa_id,favorito,etapa_auto,etapa_motivo,etapa_antes,resultado,valor_homologado,validade_dias,validade_fonte,documentos_lidos_em";
const PROC_IGNORA = /^(ultima_verificacao|proxima_verificacao)$/;
const ehData = (v) => typeof v === "string" && /^\d{4}-\d\d-\d\d[T ]/.test(v);
const igual = (a, b) => (a == null && b == null) || (ehData(a) && ehData(b) ? Date.parse(a) === Date.parse(b) : JSON.stringify(a) === JSON.stringify(b));
// true se o aviso traz algo diferente nas colunas dadas (coluna que o aviso não traz não conta)
const procMudou = (atual, novo, cols) => (cols || PROC_COLS.split(",")).some((k) => k in novo && !PROC_IGNORA.test(k) && !igual(atual[k], novo[k]));

/* ============================================================
   LicitaPro · um sistema Auraxis · app da equipe
   ============================================================ */

const css = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
:root{
  --bg:#F2F5F8; --surface:#FFFFFF; --ink:#0E1A26; --ink-2:#334155; --muted:#64748B;
  --line:#E2E8F0; --line-2:#EEF2F6;
  --accent:#0F5C6E; --accent-ink:#0B4756; --accent-soft:#E1F0F3; --accent-tint:#F2F9FA;
  --red:#B91C1C; --red-soft:#FDECEC; --amber:#B45309; --amber-soft:#FEF4E2; --green:#15803D; --green-soft:#E6F4EA;
  --shadow:0 1px 2px rgba(14,26,38,.05), 0 8px 24px rgba(14,26,38,.06);
  --font:'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}
*{box-sizing:border-box}
html,body{background:var(--bg)}
body{margin:0;font-family:var(--font);color:var(--ink);font-size:14px;line-height:1.45;-webkit-font-smoothing:antialiased}
button,input,select,textarea{font:inherit;color:inherit}
button{cursor:pointer}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.num{font-variant-numeric:tabular-nums}

.side{position:fixed;inset:0 auto 0 0;width:232px;background:var(--surface);border-right:1px solid var(--line);
  padding:calc(22px + env(safe-area-inset-top,0px)) 14px calc(18px + env(safe-area-inset-bottom,0px)) calc(14px + env(safe-area-inset-left,0px));display:flex;flex-direction:column;gap:24px;z-index:20}
.brand{display:flex;align-items:center;gap:10px;padding:0 8px;font-weight:800;font-size:16.5px;letter-spacing:-.02em}
.brand-txt{display:flex;flex-direction:column;line-height:1.1}
.brand-txt small{font-size:10.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.por-marca{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin-top:-4px}
.por-marca b{color:var(--ink-2)}
.brand-mark{width:32px;height:32px;border-radius:10px;background:var(--accent);display:grid;place-items:center;color:#fff}
.nav{display:flex;flex-direction:column;gap:3px}
.nav button{display:flex;align-items:center;gap:12px;border:0;background:transparent;padding:10px 12px;border-radius:10px;color:var(--ink-2);font-weight:500;text-align:left}
.nav button:hover{background:var(--line-2)}
.nav button.on{background:var(--accent-soft);color:var(--accent-ink);font-weight:600}
.nav .badge{margin-left:auto}
.side-foot{margin-top:auto;display:flex;align-items:center;gap:10px;padding:10px;border-radius:12px;background:var(--bg)}
.side-foot small{display:block;color:var(--muted);font-size:11.5px}

.main{margin-left:232px;padding-block:26px 64px;padding-left:max(28px, env(safe-area-inset-left,0px));padding-right:max(28px, env(safe-area-inset-right,0px));max-width:1400px}
.bnav{display:none}
@media (max-width:880px){
  .side{display:none}
  .main{margin-left:0;padding-block:16px calc(96px + env(safe-area-inset-bottom,0px));padding-left:max(14px, env(safe-area-inset-left,0px));padding-right:max(14px, env(safe-area-inset-right,0px))}
  .bnav{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:30;background:var(--surface);border-top:1px solid var(--line);
    padding:6px max(6px, env(safe-area-inset-right,0px)) calc(6px + env(safe-area-inset-bottom,0px)) max(6px, env(safe-area-inset-left,0px))}
  .bnav button{flex:1;min-width:0;border:0;background:transparent;display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 2px;border-radius:10px;font-size:10.5px;color:var(--muted);font-weight:500;position:relative}
  .bnav button.on{color:var(--accent-ink);background:var(--accent-soft);font-weight:600}
  .bnav .dot-badge{position:absolute;top:2px;right:calc(50% - 20px)}
  .bnav button{font-size:11px;padding:7px 2px;justify-content:center}
  .bnav-txt{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .bnav.so-icones button{padding:11px 2px}
  .mais-grade{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
  .mais-grade button{border:1px solid var(--line);background:var(--surface);border-radius:12px;padding:14px 6px;display:flex;flex-direction:column;align-items:center;gap:6px;font-size:13px;font-weight:600;color:var(--ink-2);text-align:center}
  .mais-grade button.on{background:var(--accent-soft);color:var(--accent-ink);border-color:transparent}
  /* sub-abas: uma linha só, rolando para o lado (em vez de empilhar) */
  .seg,.seg.cats{display:flex;flex-wrap:nowrap !important;overflow-x:auto;max-width:100%;-webkit-overflow-scrolling:touch;scrollbar-width:none;align-self:stretch !important}
  .seg::-webkit-scrollbar{display:none}
  .seg button{flex:0 0 auto;white-space:nowrap;padding:9px 13px;font-size:13.5px}
  .top{margin-bottom:12px}
  .top h1{font-size:21px}
  .card{padding:14px}
}

.top{display:flex;align-items:flex-end;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:20px}
.top h1{margin:0;font-size:24px;letter-spacing:-.025em;font-weight:800;text-wrap:balance}
.top p{margin:3px 0 0;color:var(--muted)}
.stack{display:flex;flex-direction:column;gap:16px}
.card{background:var(--surface);border-radius:16px;box-shadow:var(--shadow);padding:18px;min-width:0}
.card-h{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;flex-wrap:wrap}
.card-h h2{margin:0;font-size:15px;font-weight:700}
.card-h small{color:var(--muted)}
.grid2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
.grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px}
@media (max-width:1100px){.grid2{grid-template-columns:minmax(0,1fr)}}

.btn{text-decoration:none;border:0;border-radius:10px;height:40px;padding:0 16px;font-weight:700;background:var(--accent);color:#fff;display:inline-flex;align-items:center;gap:7px;white-space:nowrap}
.btn:hover{background:var(--accent-ink)}
.btn:disabled{opacity:.6;cursor:default}
.input:disabled{background:var(--line-2);color:var(--ink-2);cursor:default;opacity:1;-webkit-text-fill-color:var(--ink-2)}
.btn.ghost{background:var(--surface);color:var(--ink-2);border:1px solid var(--line);font-weight:600}
.btn.ghost:hover{background:var(--line-2)}
.btn.sm{height:32px;padding:0 11px;font-size:12.5px;border-radius:9px}
.btn.danger{background:var(--red)}
.btn.block{width:100%;justify-content:center;height:44px}
.linkbtn{border:0;background:transparent;color:var(--accent-ink);font-weight:600;padding:2px 0;text-decoration:underline;text-underline-offset:3px}
.xbtn{border:0;background:transparent;color:var(--muted);font-size:12px;font-weight:600;padding:6px 8px;border-radius:8px}
.xbtn:hover{background:var(--red-soft);color:var(--red)}
.xbtn.confirm{background:var(--red);color:#fff}
.iconbtn{border:0;background:var(--line-2);width:36px;height:36px;border-radius:10px;display:grid;place-items:center;flex:none}

.input,select.input,textarea.input{height:40px;border:1px solid var(--line);border-radius:10px;padding:0 11px;background:var(--surface);width:100%}
textarea.input{height:auto;min-height:80px;padding:10px 11px;resize:vertical}
.input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.field{display:flex;flex-direction:column;gap:5px;min-width:0}
.field>label,.flabel{font-size:12px;font-weight:600;color:var(--ink-2)}
.fgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.emp{border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.emp-h{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}
.emp-body{display:flex;flex-direction:column;gap:10px;border-top:1px solid var(--line);padding-top:10px}
.tag.fav{background:#FEF3C7;color:#92400E}
.portais{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px}
.portal-op{border:1px solid var(--line);background:var(--surface);border-radius:12px;padding:12px;text-align:left;display:flex;flex-direction:column;gap:4px;cursor:pointer;color:var(--ink)}
.portal-op:hover{border-color:var(--accent)}
.portal-op small{color:var(--muted);font-size:12px}
.acc-form{display:flex;flex-direction:column;gap:10px;background:var(--bg, #f6f7f9);border-radius:10px;padding:12px}
.form{display:flex;flex-direction:column;gap:12px}
.err{color:var(--red);font-size:13px;font-weight:500;margin:0}
.hint{font-size:12.5px;color:var(--muted);margin:0}
.row-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.seg{display:inline-flex;background:var(--line-2);border-radius:10px;padding:3px;gap:3px;flex-wrap:wrap}
.seg button{border:0;background:transparent;padding:7px 12px;border-radius:8px;font-weight:600;color:var(--muted);font-size:13px}
.seg button.on{background:var(--surface);color:var(--ink);box-shadow:0 1px 3px rgba(0,0,0,.08)}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{border:1px solid var(--line);background:var(--surface);border-radius:999px;padding:5px 11px;font-size:12.5px;font-weight:500}
.chip.on{background:var(--accent-soft);border-color:var(--accent);color:var(--accent-ink);font-weight:600}
.tag{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;padding:2px 8px;border-radius:99px;background:var(--line-2);color:var(--ink-2);white-space:nowrap}
.pdot{width:7px;height:7px;border-radius:50%;display:inline-block;flex:none}
.badge{min-width:20px;height:20px;border-radius:99px;background:var(--red);color:#fff;font-size:11px;font-weight:700;display:inline-grid;place-items:center;padding:0 6px}
.badge.soft{background:var(--accent-soft);color:var(--accent-ink)}
.empty{color:var(--muted);text-align:center;padding:26px 12px;border:1.5px dashed var(--line);border-radius:12px}
.empty b{display:block;color:var(--ink-2);margin-bottom:4px}
.clamp2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.clamp3{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.banner{display:flex;gap:10px;align-items:flex-start;border-radius:12px;padding:12px 14px}
.banner.warn{background:var(--amber-soft);color:#7A3E06}
.banner.info{background:var(--accent-tint);color:var(--accent-ink);border:1px solid var(--accent-soft)}
.banner.err{background:var(--red-soft);color:var(--red)}
.banner.bad{background:var(--red-soft);color:var(--red)}

.kpi{display:flex;flex-direction:column;gap:4px}
.kpi b{font-size:26px;font-weight:800;letter-spacing:-.02em}
.kpi small{color:var(--muted)}

.list{display:flex;flex-direction:column}
.lrow{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-top:1px solid var(--line-2)}
.lrow:first-child{border-top:0;padding-top:2px}
.lrow.click{cursor:pointer}
.lrow.click:hover .lt{color:var(--accent-ink)}
.lmain{flex:1;min-width:0}
.lt{font-weight:600;display:block}
.ls{font-size:12.5px;color:var(--muted);display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:2px}
.when{flex:none;text-align:right;font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.when b{display:block;font-size:13.5px;color:var(--ink)}
.datebox{width:48px;flex:none;text-align:center;border-radius:10px;background:var(--accent-tint);border:1px solid var(--accent-soft);padding:5px 0}
.datebox b{display:block;font-size:17px;line-height:1.1;color:var(--accent-ink)}
.datebox small{font-size:10.5px;text-transform:uppercase;color:var(--accent-ink);font-weight:600;letter-spacing:.04em}

.ed{display:flex;flex-direction:column;gap:8px;padding:14px 0;border-top:1px solid var(--line-2)}
.ed:first-child{border-top:0;padding-top:0}
.ed-top{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}
.ed-obj{font-weight:600;line-height:1.4}
.ed-meta{display:flex;gap:6px 12px;flex-wrap:wrap;font-size:12.5px;color:var(--muted)}
.ed-meta b{color:var(--ink-2);font-weight:600}
.termos{display:flex;gap:5px;flex-wrap:wrap}
.termos span{font-size:11px;background:var(--green-soft);color:var(--green);border-radius:6px;padding:1px 7px;font-weight:600}

.pcard{display:flex;flex-direction:column;gap:8px;text-align:left;border:1px solid var(--line);border-radius:14px;padding:14px;background:var(--surface);width:100%}
.pcard:hover{border-color:#B9D4DA;box-shadow:var(--shadow)}
.pcard{cursor:pointer}
.pcard.tem-nv{border-color:#F59E0B66}
.pcard .acomp{display:flex;flex-direction:column;gap:6px;background:var(--line-2);border-radius:10px;padding:8px 10px}
.pcard .pedido{font-size:12.5px;color:var(--ink-2)}
.tag.ok{background:#DCFCE7;color:#166534}
.tag.warn{background:#FEF3C7;color:#92400E}
.seg.cats{display:flex;width:100%}
.seg.cats button{display:inline-flex;align-items:center;gap:6px}
.seg .cnt{font-size:11px;background:var(--line);color:var(--ink-2);border-radius:99px;padding:0 7px;line-height:18px}
.seg button.on .cnt{background:var(--accent-soft);color:var(--accent-ink)}
.chips.filtros{gap:6px}
.fsel{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.fsel select{width:auto;min-width:130px}
.docs{display:flex;flex-direction:column;gap:6px}
.docs a{display:flex;gap:8px;align-items:center;padding:8px 10px;border:1px solid var(--line);border-radius:10px;font-size:13px;text-decoration:none;color:var(--ink)}
.docs a:hover{border-color:#B9D4DA}
.itab{width:100%;border-collapse:collapse;font-size:12.5px}
.itab th,.itab td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line-2);vertical-align:top}
.itab td.n{text-align:right;white-space:nowrap}
.main.larga{max-width:none}
.itab.compacta th,.itab.compacta td{padding:5px 5px}
.itab.compacta th{white-space:nowrap}
.simlog{display:flex;flex-direction:column;max-height:420px;overflow:auto;font-size:12.5px}
.simrow{display:grid;grid-template-columns:52px 64px 90px 1fr;gap:8px;padding:5px 4px;border-bottom:1px solid var(--line-2)}
.simrow.nosso{background:#EFF6FF}.simrow.ganhou{background:#DCFCE7}.simrow.parar{background:#FEF3C7}.simrow.erro{background:#FEE2E2}
.input.mini{padding:4px 6px;font-size:12.5px;width:86px;min-height:0}
.pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
.pcard .ptop{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}
.pcard .porg{font-weight:700}
.estado{font-size:12px;color:var(--ink-2);background:var(--bg);border-radius:8px;padding:6px 9px}
.err-mini{font-size:12px;color:var(--amber)}

.back{border:0;background:transparent;color:var(--accent-ink);font-weight:600;display:inline-flex;align-items:center;gap:2px;padding:4px 8px 4px 0;margin-bottom:6px}
.phead{display:flex;flex-direction:column;gap:10px}
.phead h1{margin:0;font-size:21px;letter-spacing:-.02em;font-weight:800;text-wrap:balance}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}
.fact{background:var(--bg);border-radius:12px;padding:10px 12px;min-width:0}
.fact small{display:block;color:var(--muted);font-size:11.5px}
.fact b{font-size:14px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.fact .hint{font-size:11.5px}

.tl{display:flex;flex-direction:column}
.tl-day{font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);padding:14px 0 4px}
.tl-day:first-child{padding-top:0}
.tl-item{display:flex;gap:11px;padding:9px 0;border-top:1px solid var(--line-2)}
.tl-day + .tl-item{border-top:0}
.tl-ico{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;flex:none;font-size:14px;background:var(--line-2)}
.tl-item.imp .tl-ico{background:var(--amber-soft)}
.tl-item.novo{background:linear-gradient(90deg, var(--accent-tint), transparent)}
.tl-body{flex:1;min-width:0}
.tl-body b{font-weight:600;display:block}
.tl-body p{margin:2px 0 0;color:var(--ink-2);font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}
.tl-meta{font-size:11.5px;color:var(--muted);display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:3px}

.item{border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px}
.item.on{border-color:#9CC8D2;background:var(--accent-tint)}
.item-top{display:flex;gap:10px;align-items:flex-start}
.item-n{font-weight:800;color:var(--accent-ink);min-width:34px;font-variant-numeric:tabular-nums}
.item-d{flex:1;min-width:0;font-weight:500}
.item-meta{display:flex;gap:6px 14px;flex-wrap:wrap;font-size:12.5px;color:var(--muted)}
.item-meta b{color:var(--ink);font-weight:600}
.toggle{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}
.toggle input{width:18px;height:18px;accent-color:var(--accent);margin:0}
.calc{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;align-items:end}
.vmin{background:var(--surface);border:1px solid var(--accent-soft);border-radius:10px;padding:8px 10px}
.vmin small{display:block;font-size:11px;color:var(--muted)}
.vmin b{font-size:16px;color:var(--accent-ink)}
.alerta-lance{font-size:12.5px;font-weight:600;border-radius:8px;padding:6px 9px}
.alerta-lance.ok{background:var(--green-soft);color:var(--green)}
.alerta-lance.ruim{background:var(--red-soft);color:var(--red)}

.sheet-bg{position:fixed;inset:0;background:rgba(14,26,38,.45);z-index:60;display:flex;align-items:flex-end;justify-content:center;padding:calc(16px + env(safe-area-inset-top,0px)) 0 0}
.sheet{background:var(--surface);width:100%;max-width:560px;max-height:100%;overflow:auto;border-radius:20px 20px 0 0;padding:18px max(18px, env(safe-area-inset-right,0px)) calc(20px + env(safe-area-inset-bottom,0px)) max(18px, env(safe-area-inset-left,0px));display:flex;flex-direction:column;gap:12px}
@media (min-width:720px){.sheet-bg{align-items:center;padding:24px}.sheet{border-radius:18px}}
.sheet.wide{max-width:920px}
.ed-top.click{cursor:pointer}
.ed-top.click:hover .ed-obj{color:var(--accent-ink)}
.sheet-h{display:flex;justify-content:space-between;align-items:center;gap:10px}
.sheet-h h2{margin:0;font-size:17px}

.auth{max-width:420px;margin:6vh auto 0;display:flex;flex-direction:column;gap:14px}
.auth-hero{text-align:center;display:flex;flex-direction:column;align-items:center;gap:8px}
.auth-hero h1{margin:0;font-size:24px;font-weight:800;letter-spacing:-.02em}
.auth-hero p{margin:0;color:var(--muted)}

.toast{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(24px + env(safe-area-inset-bottom,0px));background:var(--ink);color:#fff;padding:11px 16px;border-radius:12px;font-weight:600;box-shadow:0 10px 30px rgba(0,0,0,.2);z-index:80;max-width:calc(100vw - 32px)}
@media (max-width:880px){.toast{bottom:calc(84px + env(safe-area-inset-bottom,0px))}}
.spin{display:inline-block;width:14px;height:14px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:sp .8s linear infinite}
@keyframes sp{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.spin{animation:none}}
.wordlist{display:flex;flex-wrap:wrap;gap:6px}
.catgrid{columns:250px;column-gap:28px;margin-top:4px}
.catgrp{break-inside:avoid;margin:0 0 16px;display:block}
.catgrid label.cathead{font-weight:700;font-size:14px;margin-bottom:2px;color:var(--ink)}
.catgrid label{display:flex;gap:9px;align-items:flex-start;padding:3px 0;font-size:13px;line-height:1.35;cursor:pointer;color:var(--ink-2)}
.catgrid label input{width:17px;height:17px;flex:0 0 17px;margin-top:1px;accent-color:#5bb5a2;cursor:pointer}
.catgrid label.on{color:var(--ink)}
.catgrid mark{background:#fff3b0;color:inherit;border-radius:3px}
.catbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}
.catsalvar{position:sticky;bottom:10px;display:flex;gap:8px;align-items:center;justify-content:flex-end;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:8px 10px;box-shadow:0 4px 16px rgba(0,0,0,.08);flex-wrap:wrap}
@media (max-width:880px){.catsalvar{bottom:calc(80px + env(safe-area-inset-bottom,0px))}}
.word{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--line);border-radius:99px;padding:3px 4px 3px 10px;font-size:12.5px;background:var(--surface)}
.word button{border:0;background:var(--line-2);border-radius:99px;width:20px;height:20px;font-size:11px;color:var(--muted)}
.word.ex{background:var(--red-soft);border-color:#F5C6C6}
.steps{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;color:var(--ink-2)}
code{background:var(--line-2);border-radius:6px;padding:1px 6px;font-size:12.5px}
`;

/* ---------- Ícones ---------- */
const Icon = ({ name, size = 20 }) => {
  const p = {
    home: <><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20h14V9.5" /></>,
    mais: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></>,
    radar: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><path d="M12 12 18 6" /></>,
    folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />,
    cal: <><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
    file: <><path d="M6 3h8l4 4v14H6Z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></>,
    cog: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>,
    docs: <><path d="M8 3h8l4 4v11H8Z" /><path d="M16 3v4h4" /><path d="M8 7H4v14h12v-3" /></>,
    left: <path d="m15 18-6-6 6-6" />,
    plus: <path d="M12 5v14M5 12h14" />,
    x: <path d="M6 6l12 12M18 6 6 18" />,
    ext: <><path d="M14 4h6v6" /><path d="M20 4 10 14" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></>,
    refresh: <><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>,
    trocar: <><path d="M4 8h13l-3-3M20 16H7l3 3" /></>,
    logout: <><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" /><path d="M10 17l5-5-5-5M15 12H4" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
    pc: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>,
    bot: <><rect x="4" y="8" width="16" height="11" rx="3" /><path d="M12 4v4M9 13h.01M15 13h.01M9.5 16.5h5" /></>,
    pen: <><path d="M4 20h4L19 9l-4-4L4 16v4Z" /><path d="m14 6 4 4" /></>,
    box: <><path d="M21 8 12 3 3 8v8l9 5 9-5V8Z" /><path d="m3 8 9 5 9-5M12 13v8" /></>,
    cart: <><path d="M3 4h2l2.4 11h10.2L20 8H6.2" /><circle cx="9" cy="19" r="1.5" /><circle cx="17" cy="19" r="1.5" /></>,
    truck: <><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="17.5" r="1.5" /><circle cx="17" cy="17.5" r="1.5" /></>,
    users: <><circle cx="9" cy="8" r="3.2" /><path d="M3 19c.8-3.2 3.2-5 6-5s5.2 1.8 6 5" /><circle cx="17" cy="9" r="2.5" /><path d="M16 14.2c2.4.2 4.2 1.8 5 4.8" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" /></>,
    money: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.6" /><path d="M6 9.5v5M18 9.5v5" /></>,
    scale: <><path d="M12 3v18M7 21h10M5 7h14" /><path d="m5 7-3 6a3 3 0 0 0 6 0L5 7ZM19 7l-3 6a3 3 0 0 0 6 0l-3-6Z" /></>,
  }[name];
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{p}</svg>;
};

function ConfirmX({ label = "Excluir", confirmLabel = "Confirmar", onConfirm }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 3000); return () => clearTimeout(t); }, [armed]);
  return <button type="button" className={`xbtn${armed ? " confirm" : ""}`} onClick={(e) => { e.stopPropagation(); armed ? onConfirm() : setArmed(true); }}>{armed ? confirmLabel : label}</button>;
}

const PortalTag = ({ k }) => <span className="tag"><i className="pdot" style={{ background: portal(k).cor }} />{portal(k).curto}</span>;
const EtapaTag = ({ id }) => <span className="tag" style={{ background: `${etapa(id).cor}18`, color: etapa(id).cor }}>{etapa(id).nome}</span>;
const ResultadoTag = ({ id }) => { const r = resultado(id); return r ? <span className="tag" style={{ background: `${r.cor}18`, color: r.cor }}>{r.nome}</span> : null; };

// Menu na ordem das etapas do trabalho (14/11/2026):
// Busca → Acompanhamento → Lances → Contratos (itens vencidos) → … → Reequilíbrio
// (os ids antigos "radar", "processos" e "robo" ficam, para não quebrar links e permissões já dadas)
const TABS = [
  { id: "inicio", nome: "Início", icon: "home" },
  { id: "radar", nome: "Busca de Editais", curto: "Editais", icon: "radar" },
  { id: "processos", nome: "Acompanhamento", curto: "Processos", icon: "folder" },
  { id: "robo", nome: "Lances", icon: "bot" },
  { id: "contratos", nome: "Contratos", icon: "file" },
  { id: "documentos", nome: "Documentos", curto: "Docs", icon: "docs" },
  { id: "demandas", nome: "Compras", icon: "truck" },
  { id: "reequilibrio", nome: "Reequilíbrio", icon: "scale", pc: true },
  { id: "agenda", nome: "Agenda", icon: "cal" },
  { id: "orcamentos", nome: "Orçamentos", icon: "cart" },
  { id: "site", nome: "Site", icon: "globe", pc: true },
  { id: "financeiro", nome: "Financeiro", icon: "money" },
  { id: "ajustes", nome: "Ajustes", icon: "cog" },
];
const TABS_ARREMATE = [
  { id: "meus", nome: "Meus processos", curto: "Processos", icon: "folder" },
  { id: "robo", nome: "Lances ao vivo", curto: "Ao vivo", icon: "bot" },
  { id: "simulador", nome: "Simulador", icon: "scale", pc: true },
  { id: "metricas", nome: "Métricas", icon: "scale" },
  { id: "computadores", nome: "Computadores", icon: "pc" },
];
const TABS_APP = ARREMATE ? TABS_ARREMATE : TABS;
// Celular: a barra de baixo mostra só estas (as outras ficam em "Mais")
const BNAV_FIXAS = ["inicio", "processos", "radar", "orcamentos"];
// Permissão que libera cada aba (Ajustes sempre aparece: conta e alertas)
const PERM_ABA = { inicio: "processos", radar: "radar", processos: "processos", proposta: "proposta", contratos: "contratos", documentos: "processos", demandas: "demandas", catalogo: "catalogo", reequilibrio: "reequilibrio", agenda: "agenda", robo: "robo", orcamentos: "orcamentos", site: "orcamentos", financeiro: "financeiro", simulador: "robo", computadores: "robo", meus: "robo", disputa: "robo", metricas: "robo" };

/* ============================================================
   Sessão
   ============================================================ */
function useSession() {
  const [session, setSession] = useState(undefined);
  const [recovery, setRecovery] = useState(false);
  useEffect(() => {
    if (!sb) { setSession(null); return; }
    sb.auth.getSession().then(({ data }) => setSession(data.session || null));
    const { data: sub } = sb.auth.onAuthStateChange((ev, s) => { setSession(s || null); if (ev === "PASSWORD_RECOVERY") setRecovery(true); });
    return () => sub.subscription.unsubscribe();
  }, []);
  return [session, recovery, setRecovery];
}

/** Estado do servidor (servico.js): "ok" | "offline" | "fora" | "bloqueado" */
function useServico() {
  const [e, setE] = useState(estadoServico());
  useEffect(() => ouvirServico(setE), []);
  return e;
}
/** Faixa no alto quando o aparelho está sem internet ou o servidor está fora do ar (em vez de erro técnico) */
function FaixaServico({ estado }) {
  if (estado === "ok") return null;
  const off = estado === "offline";
  const txt = off ? "📡 Sem internet neste aparelho. O que você fizer agora pode não ser gravado."
    : PAINEL && estado === "bloqueado" ? "⚠ O provedor do banco bloqueou o sistema por cota de uso (erro 402). Os clientes veem o aviso de “fora do ar”."
    : `⚠ ${FORA_DO_AR}`;
  return (
    <div role="alert" style={{ position: "sticky", top: 0, zIndex: 9999, background: off ? "#FEF3C7" : "#FEE2E2", color: off ? "#92400E" : "#991B1B", borderBottom: `1px solid ${off ? "#F59E0B" : "#F87171"}`, padding: "10px 14px", fontWeight: 600, fontSize: 14, display: "flex", gap: 10, alignItems: "center", justifyContent: "center", flexWrap: "wrap", textAlign: "center" }}>
      <span>{txt}</span>
      {!off && <button type="button" className="btn ghost sm" onClick={() => location.reload()}>Tentar de novo</button>}
    </div>
  );
}

export default function App() {
  const [session, recovery, setRecovery] = useSession();
  // meu_acesso: { papel, auraxis, trocar_senha, nome, conta: { id, codigo, nome, logo } }
  const [acesso, setAcesso] = useState(undefined);
  const [toast, setToast] = useState("");
  const avisar = useCallback((m) => setToast(errMsg(m)), []); // todo aviso passa pela tradução dos erros
  const servico = useServico();
  const [hash, setHash] = useState(() => (typeof location !== "undefined" ? location.hash : ""));
  useEffect(() => { const f = () => setHash(location.hash); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 3200); return () => clearTimeout(t); }, [toast]);

  const conferir = useCallback(() => sb.rpc("meu_acesso").then(({ data, error }) => setAcesso(error ? (estadoServico() !== "ok" ? { fora: true } : { papel: null }) : data || { papel: null })), []);
  // o servidor voltou: confere o acesso de novo sozinho
  useEffect(() => { if (servico === "ok" && session && acesso && acesso.fora) conferir(); }, [servico]);
  useEffect(() => {
    if (!session) { setAcesso(undefined); return; }
    conferir();
  }, [session && session.user.id]);

  // O aparelho fica com o nome e o logo da empresa de quem entrou pelo nome (para a tela de entrada)
  useEffect(() => {
    const c = acesso && acesso.conta;
    if (!c || !session || !ehInterno(session.user.email)) return;
    const a = aparelhoLido();
    if (!a || a.codigo !== c.codigo || a.nome !== c.nome || (a.logo || null) !== (c.logo || null)) prenderAparelho(c);
  }, [acesso && acesso.conta && JSON.stringify(acesso.conta)]);

  // Link da empresa (?empresa=<convite>, ou #entrar/<convite>): prende o aparelho sozinho e vai direto para a entrada
  const conviteUrl = useMemo(() => conviteDaUrl(), [hash]);
  const [vinc, setVinc] = useState(() => (!conviteUrl || (aparelhoLido() || {}).convite === conviteUrl ? "ok" : "carregando"));
  useEffect(() => {
    if (conviteUrl && /^#entrar\//i.test(location.hash)) history.replaceState(null, "", `${location.pathname}?empresa=${conviteUrl}`);
    manifestoDaEmpresa(conviteUrl || (aparelhoLido() || {}).convite);
    if (!conviteUrl || (aparelhoLido() || {}).convite === conviteUrl) { setVinc("ok"); return; }
    setVinc("carregando");
    contaPorConvite(conviteUrl).then((f) => {
      if (!f) return setVinc("nao");
      prenderAparelho({ ...f, convite: conviteUrl });
      try { sessionStorage.setItem("licitapro.bemvindo", f.codigo); } catch (e) { /* ignora */ }
      setVinc("ok");
    }, () => setVinc("nao"));
  }, [conviteUrl]);
  let body;
  if (!sb) body = <div className="auth card empty"><b>Configuração ausente</b>Preencha o arquivo config.js.</div>;
  else if (vinc === "carregando") body = <div className="auth"><div className="empty">Preparando o acesso da empresa…</div></div>;
  else if (vinc === "nao" && !session && servico !== "ok") body = <Aviso titulo={servico === "offline" ? "Sem internet" : "Sistema temporariamente fora do ar"} texto={servico === "offline" ? "Este aparelho está sem internet. Confira a conexão e abra o link de novo." : FORA_DO_AR} />;
  else if (vinc === "nao" && !session) body = <div className="auth" style={{ paddingInline: 16 }}><div className="card form"><b style={{ fontSize: 17 }}>Link desatualizado</b><p style={{ margin: 0 }}>Este link não abre nenhuma empresa. Ele pode ter sido trocado: peça o link novo a quem enviou.</p><button className="btn" onClick={() => { location.replace(location.pathname); }}>Ir para a entrada</button></div></div>;
  else if (session === undefined) body = <div className="auth"><div className="empty">Carregando…</div></div>;
  else if (!session) body = <Entrar painel={PAINEL} />;
  else if (recovery) body = <NovaSenha onDone={() => setRecovery(false)} notify={avisar} />;
  else if (acesso === undefined) body = <div className="auth"><div className="empty">Conferindo seu acesso…</div></div>;
  else if (acesso.fora) body = <Aviso titulo={servico === "offline" ? "Sem internet" : "Sistema temporariamente fora do ar"} texto={servico === "offline" ? "Este aparelho está sem internet. Confira a conexão; o LicitaPro volta sozinho." : FORA_DO_AR} />;
  else if (acesso.trocar_senha) body = <TrocarSenha nome={acesso.nome} conta={acesso.conta} onFeito={() => { setToast("Senha criada. Bem-vindo(a)!"); conferir(); }} />;
  else if (PAINEL && !acesso.auraxis) body = <Aviso titulo="Este login não é da Auraxis" texto="O Painel Auraxis é só para a equipe da Auraxis. Para usar o sistema da sua empresa, abra o LicitaPro." />;
  else if (PAINEL && !acesso.auraxis_ok) body = <DuasEtapas email={session.user.email} onFeito={conferir} onVoltar={null} />;
  else if (PAINEL) body = <PainelAuraxis notify={avisar} papel={acesso.auraxis_papel} Empresas={Empresas} Telegram={Telegram} onVoltar={null} />;
  else if (acesso.auraxis && !acesso.papel) body = <Aviso titulo="Use o Painel Auraxis" texto="O administrador Auraxis entra pelo programa Painel Auraxis, não pelo LicitaPro." />;
  else if (!acesso.papel) body = <SemAcesso email={session.user.email} />;
  else body = <Painel session={session} papel={acesso.papel} acesso={acesso} abrirAuraxis={null} notify={avisar} />;

  return (
    <>
      <style>{css}</style>
      <FaixaServico estado={servico} />
      {body}
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}

/* Ajustes → Sua conta: troca a própria senha (com o login aberto) */
function TrocarMinhaSenha({ notify }) {
  const [aberto, setAberto] = useState(false);
  const [s, setS] = useState(""); const [r, setR] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  if (!aberto) return <button type="button" className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => setAberto(true)}>Trocar minha senha</button>;
  const salvar = async (e) => {
    e.preventDefault(); setErr("");
    if (s.length < 6) return setErr("A senha precisa ter pelo menos 6 caracteres.");
    if (s !== r) return setErr("As duas senhas não são iguais.");
    setBusy(true);
    const { error } = await sb.auth.updateUser({ password: s });
    setBusy(false);
    if (error) return setErr(/recent|reauth/i.test(error.message) ? "Por segurança, saia e entre de novo antes de trocar a senha." : errMsg(error));
    notify("Senha trocada"); setAberto(false); setS(""); setR("");
  };
  return (
    <form className="form" onSubmit={salvar} noValidate>
      <div className="fgrid">
        <div className="field"><label htmlFor="tm1">Nova senha</label><CampoSenha id="tm1" value={s} onChange={setS} autoComplete="new-password" /></div>
        <div className="field"><label htmlFor="tm2">Repita a senha</label><CampoSenha id="tm2" value={r} onChange={setR} autoComplete="new-password" /></div>
      </div>
      {err && <p className="err">{err}</p>}
      <div className="row-inline"><button className="btn sm" disabled={busy}>Salvar senha</button><button type="button" className="btn ghost sm" onClick={() => setAberto(false)}>Cancelar</button></div>
    </form>
  );
}

function NovaSenha({ onDone, notify }) {
  const [s, setS] = useState(""); const [err, setErr] = useState("");
  const go = async (e) => {
    e.preventDefault();
    if (s.length < 6) return setErr("A senha precisa ter pelo menos 6 caracteres.");
    const { error } = await sb.auth.updateUser({ password: s });
    if (error) return setErr(errMsg(error));
    notify("Senha alterada"); onDone();
  };
  return (
    <form className="auth card form" onSubmit={go} noValidate style={{ marginInline: 16 }}>
      <b>Escolha uma nova senha</b>
      <div className="field"><label htmlFor="ns">Nova senha</label><CampoSenha id="ns" value={s} onChange={setS} autoComplete="new-password" /></div>
      {err && <p className="err">{err}</p>}
      <button className="btn block">Salvar</button>
    </form>
  );
}

function Aviso({ titulo, texto }) {
  return (
    <div className="auth" style={{ paddingInline: 16 }}>
      <div className="card form">
        <b style={{ fontSize: 17 }}>{titulo}</b>
        <p style={{ margin: 0, color: "var(--ink-2)" }}>{texto}</p>
        <button className="btn ghost" onClick={() => sb.auth.signOut()}><Icon name="logout" size={16} />Sair</button>
      </div>
    </div>
  );
}

function SemAcesso({ email }) {
  return (
    <div className="auth" style={{ paddingInline: 16 }}>
      <div className="card form">
        <b style={{ fontSize: 17 }}>Sem acesso</b>
        <p style={{ margin: 0, color: "var(--ink-2)" }}>{ehInterno(email) ? "Seu acesso foi desligado ou a sua empresa está sem acesso no momento. Fale com o administrador da empresa." : <>Este login não está ligado a nenhuma empresa. Fale com quem instalou o sistema.</>}</p>
        <button className="btn ghost" onClick={() => sb.auth.signOut()}><Icon name="logout" size={16} />Sair</button>
      </div>
    </div>
  );
}

/* ============================================================
   Painel principal
   ============================================================ */
function lerHash() {
  const h = (typeof location !== "undefined" ? location.hash : "").replace(/^#/, "");
  const m = h.match(/^p=([0-9a-f-]{36})$/i);
  if (m) return { tab: "processos", proc: m[1] };
  const md = h.match(/^disputa=([0-9a-f-]{36})$/i);
  if (ARREMATE && md) return { tab: "disputa", proc: null, disputa: md[1] };
  if (ARREMATE) return { tab: TABS_ARREMATE.some((t) => t.id === h) ? h : "robo", proc: null };
  if (TABS.some((t) => t.id === h)) return { tab: h, proc: null };
  return { tab: "inicio", proc: null };
}

/* No celular o LicitaPro é só para monitorar e buscar editais; o resto fica no computador. */
const MQ_CELULAR = "(max-width: 880px)";
function useCelular() {
  const get = () => { try { return window.matchMedia(MQ_CELULAR).matches; } catch (e) { return false; } };
  const [cel, setCel] = useState(get);
  useEffect(() => {
    let mq; try { mq = window.matchMedia(MQ_CELULAR); } catch (e) { return; }
    const on = () => setCel(mq.matches);
    if (mq.addEventListener) mq.addEventListener("change", on); else mq.addListener(on);
    return () => { if (mq.removeEventListener) mq.removeEventListener("change", on); else mq.removeListener(on); };
  }, []);
  return cel;
}

const fmtCnpj = (c) => { const d = String(c || "").replace(/\D/g, ""); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : c || ""; };
function cnpjValido(c) {
  const d = String(c || "").replace(/\D/g, "");
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const calc = (n) => { let s = 0, p = n - 7; for (let i = 0; i < n; i++) { s += Number(d[i]) * p--; if (p < 2) p = 9; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}
const nomeCurto = (e) => (e ? (String(e.apelidos || "").split(",")[0].trim() || e.nome) : "");

function Painel({ session, papel, acesso, abrirAuraxis, notify }) {
  const conta = (acesso && acesso.conta) || null;
  const inicial = lerHash();
  const [tab, setTab] = useState(inicial.tab);
  const [mais, setMais] = useState(false);
  const [procId, setProcId] = useState(inicial.proc);
  const [abaIni, setAbaIni] = useState(null); // aba em que o processo abre (ex.: "itens" a partir da etapa Proposta)
  const [procs, setProcs] = useState(null);
  const [naoVistas, setNaoVistas] = useState({});
  const [equipe, setEquipe] = useState([]);
  const [config, setConfig] = useState(null);
  const [empresas, setEmpresas] = useState([]);
  const [modelos, setModelos] = useState({}); // modelos e padrões da empresa (empresa_modelos.dados)
  const celular = useCelular();
  const email = session.user.email.toLowerCase();
  const eu = equipe.find((p) => p.email === email);
  const admin = papel === "admin";
  // O administrador da conta vê tudo; os demais só as áreas liberadas pela Auraxis (painel Auraxis)
  // …e só nos módulos que a conta tem (contas.modulos, painel Auraxis)
  const modulo = (k) => contaTem(conta && conta.modulos, k);
  const perm = (k) => modulo(k) && (admin || !!(eu && temPerm(eu.permissoes, k)));
  // Alterar é por área (painel Auraxis): alt("processos"), alt("contratos")…; podeEquipe = altera alguma área
  const alt = (k) => modulo(k) && (admin || !!(eu && podeAlterar(eu.permissoes, k)));
  const podeEquipe = admin || !!(eu && algumaAlteracao(eu.permissoes));
  const pode = podeEquipe && !celular; // edição completa só no computador

  const carregar = useCallback(async () => {
    const [p, nv, eq, cf, em, mo] = await Promise.all([
      sb.from("processos").select(PROC_COLS).order("data_sessao", { ascending: true, nullsFirst: false }),
      sb.rpc("nao_vistas"),
      sb.from("equipe").select("*").order("nome"),
      sb.from("config").select("*").eq("id", 1).single(),
      sb.from("empresas").select("*").order("nome"),
      sb.from("empresa_modelos").select("dados").maybeSingle(),
    ]);
    if (!p.error) setProcs(p.data);
    if (!nv.error) setNaoVistas(Object.fromEntries((nv.data || []).map((r) => [r.processo_id, r])));
    if (!eq.error) setEquipe(eq.data);
    if (!cf.error) setConfig(cf.data);
    if (!em.error) setEmpresas(em.data || []);
    if (!mo.error) setModelos((mo.data && mo.data.dados) || {});
  }, []);

  // Só as bolinhas de "não visto" (1 consulta), no lugar da carga inteira.
  const carregarVistas = useCallback(async () => {
    const nv = await sb.rpc("nao_vistas");
    if (!nv.error) setNaoVistas(Object.fromEntries((nv.data || []).map((r) => [r.processo_id, r])));
  }, []);
  const procsRef = useRef(null);
  procsRef.current = procs;

  // Consumo (23/12/2026): antes, qualquer mudança em qualquer processo (até a hora da última conferência, gravada a
  // cada rodada do acompanhamento) fazia toda tela aberta buscar tudo de novo. Agora o aviso do banco é comparado com
  // o que a tela já tem: se nada do que aparece mudou, não busca nada; se mudou, busca só aquelas linhas.
  useEffect(() => {
    carregar();
    let t = null, tv = null, vistasEm = 0, vistasPend = false, saiuEm = 0;
    const mudar = new Set();
    const vistas = () => {
      if (document.visibilityState !== "visible") { vistasPend = true; return; }
      const falta = 60000 - (Date.now() - vistasEm);
      clearTimeout(tv);
      tv = setTimeout(() => { vistasEm = Date.now(); vistasPend = false; carregarVistas(); }, Math.max(1500, falta));
    };
    const buscarMudados = async () => {
      const ids = [...mudar]; mudar.clear();
      if (!ids.length) return;
      const { data, error } = await sb.from("processos").select(PROC_COLS).in("id", ids);
      if (error) return;
      setProcs((prev) => {
        const m = new Map((prev || []).map((x) => [x.id, x]));
        (data || []).forEach((x) => m.set(x.id, x));
        ids.forEach((id) => { if (!(data || []).some((x) => x.id === id)) m.delete(id); });
        return [...m.values()].sort((a, b) => (a.data_sessao ? Date.parse(a.data_sessao) : Infinity) - (b.data_sessao ? Date.parse(b.data_sessao) : Infinity));
      });
    };
    const mudouProc = (payload) => {
      const ev = payload && payload.eventType, n = (payload && payload.new) || {}, id = n.id || (payload && payload.old && payload.old.id);
      if (!id) return;
      if (ev === "UPDATE") {
        const atual = (procsRef.current || []).find((x) => x.id === id);
        if (atual && !procMudou(atual, n)) return; // só a hora da conferência: nada a buscar
      }
      mudar.add(id);
      clearTimeout(t); t = setTimeout(buscarMudados, 800);
    };
    const novaMov = (payload) => {
      const m = payload && payload.new;
      if (!m || m.historico) return;
      vistas();
      if (!m.importante) return;
      if (somLigado()) tocarAlerta();
      notify(`🔔 ${m.titulo || "Nova movimentação importante"}`);
    };
    const ch = sb.channel("painel")
      .on("postgres_changes", { event: "*", schema: "public", table: "processos" }, mudouProc)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "movimentacoes" }, novaMov)
      .subscribe();
    const vis = () => {
      if (document.visibilityState !== "visible") { saiuEm = Date.now(); return; }
      if (saiuEm && Date.now() - saiuEm > 10 * 60000) carregar(); // muito tempo fora: confere tudo uma vez
      else if (vistasPend) vistas();
      saiuEm = 0;
    };
    document.addEventListener("visibilitychange", vis);
    return () => { clearTimeout(t); clearTimeout(tv); sb.removeChannel(ch); document.removeEventListener("visibilitychange", vis); };
  }, []);

  useEffect(() => {
    const h = procId ? `#p=${procId}` : tab === "inicio" ? "" : `#${tab}`;
    try { history.replaceState(null, "", location.pathname + h); } catch (e) { /* ignora */ }
    try { window.scrollTo(0, 0); } catch (e) { /* ignora */ }
  }, [tab, procId]);

  // Abre o processo sem trocar de etapa: ao voltar, a pessoa continua onde estava (Proposta, Contratos…)
  const abrir = (id, aba) => { setAbaIni(aba || null); setProcId(id); };
  const ir = (t) => { setProcId(null); setTab(t); };
  const totalNV = Object.values(naoVistas).reduce((a, r) => a + Number(r.importantes || 0), 0);
  // celular: só monitoramento (robô, produtos e reequilíbrio ficam no computador)
  // A Auraxis escolhe, por cliente, o que aparece no celular (contas.celular_abas; vazio = todas as do celular). Ajustes sempre fica.
  const noCel = !ARREMATE && celular && conta && Array.isArray(conta.celular) ? conta.celular : null;
  const abas = TABS_APP.filter((t) => (!celular || !t.pc) && (!noCel || t.id === "ajustes" || noCel.includes(t.id)) && modulo(t.id) && (!PERM_ABA[t.id] || perm(PERM_ABA[t.id])))
    .sort((a, b) => (noCel ? (a.id === "ajustes" ? 99 : noCel.indexOf(a.id)) - (b.id === "ajustes" ? 99 : noCel.indexOf(b.id)) : 0));
  // Celular (aprovado pelo dono em 02/12/2026, para todos os perfis): ícone + nome curto.
  // Até 5 seções cabem todas; com mais, ficam 4 atalhos e o resto vai para "Mais".
  const soIcones = false;
  const fixas = abas.length <= 5 ? abas : noCel ? abas.filter((t) => t.id !== "ajustes").slice(0, 4) : abas.filter((t) => BNAV_FIXAS.includes(t.id)).slice(0, 4);
  const outras = abas.filter((t) => !fixas.includes(t));
  const ctx = { session, email, papel, admin, perm, alt, modulo, pode, podeEquipe, celular, equipe, config, empresas, procs, naoVistas, carregar, carregarVistas, notify, abrir, ir, setConfig, conta, abrirAuraxis, modelos, setModelos };
  // Aba sem permissão (ex.: link antigo): vai para a primeira liberada
  useEffect(() => {
    if (!admin && !eu) return; // ainda carregando a equipe
    if (!(tab === "disputa" && perm("robo")) && !abas.some((t) => t.id === tab)) { setProcId(null); setTab(abas[0] ? abas[0].id : "ajustes"); }
  }, [tab, admin, eu && JSON.stringify(eu.permissoes), celular, conta && JSON.stringify(conta.modulos)]);

  // Cada tela recebe "pode" (computador) e "podeEquipe" (qualquer aparelho) da sua própria área
  const ctxDe = (k) => ({ ...ctx, pode: alt(k) && !celular, podeEquipe: alt(k) });
  let tela;
  if (!admin && !eu) tela = <div className="card empty">Carregando…</div>;
  else if (procId && perm("processos")) tela = <Processo key={`${procId}-${abaIni || ""}`} id={procId} abaInicial={abaIni} ctx={ctxDe("processos")} onBack={() => { setProcId(null); setAbaIni(null); carregar(); }} />;
  else if (!modulo(tab)) tela = <div className="card empty">Carregando…</div>; // módulo que a conta não tem: a aba troca sozinha
  else if (tab === "catalogo") tela = <Catalogo ctx={ctxDe("catalogo")} />;
  else if (tab === "reequilibrio") tela = <Reequilibrio ctx={ctxDe("reequilibrio")} />;
  else if (tab === "inicio") tela = <Inicio ctx={ctx} />;
  else if (tab === "radar") tela = <Radar ctx={ctxDe("radar")} />;
  else if (tab === "processos") tela = <Processos ctx={ctxDe("processos")} />;
  else if (tab === "contratos") tela = <Contratos ctx={ctxDe("contratos")} />;
  else if (tab === "demandas") tela = <Demandas ctx={ctxDe("demandas")} />;
  else if (tab === "agenda") tela = <Agenda ctx={ctx} />;
  else if (ARREMATE && tab === "disputa" && inicial.disputa) tela = <RoboAoVivo ctx={ctxDe("robo")} foco={inicial.disputa} />;
  else if (ARREMATE && tab === "metricas") tela = <Metricas ctx={ctxDe("robo")} />;
  else if (ARREMATE && tab === "meus") tela = <MeusProcessos ctx={ctxDe("robo")} />;
  else if (ARREMATE && tab === "robo") tela = <RoboAoVivo ctx={ctxDe("robo")} />;
  else if (ARREMATE && tab === "simulador") tela = <Simulador ctx={ctxDe("robo")} />;
  else if (ARREMATE && tab === "computadores") tela = <Computadores ctx={ctxDe("robo")} />;
  else if (ARREMATE) tela = <div className="card empty"><b>Sem acesso ao robô</b>Peça à Auraxis para liberar a área Robô.</div>;
  else if (tab === "robo") tela = <LinkArremate />;
  else if (tab === "orcamentos") tela = <Orcamentos ctx={ctxDe("orcamentos")} />;
  else if (tab === "site") tela = <SitePagina ctx={ctxDe("orcamentos")} />;
  else if (tab === "documentos") tela = <DocumentosEmpresa ctx={ctxDe("processos")} />;
  else if (tab === "financeiro") tela = <Financeiro ctx={ctxDe("financeiro")} />;
  else tela = <Ajustes ctx={ctx} />;

  return (
    <>
      <aside className="side">
        <div className="brand">
          {conta && conta.logo ? <img src={conta.logo} alt="" style={{ width: 34, height: 34, objectFit: "contain", borderRadius: 8, background: "#fff" }} /> : <span className="brand-mark"><Icon name={ARREMATE ? "bot" : "radar"} size={18} /></span>}
          <span className="brand-txt">{conta ? conta.nome : ARREMATE ? "Arremate" : "LicitaPro"}<small>{ARREMATE ? "Arremate Auraxis · robô de lances" : conta ? "LicitaPro · Auraxis" : "por Auraxis"}</small></span>
        </div>
        <nav className="nav" aria-label="Seções">
          {abas.map((t) => (
            <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => ir(t.id)} aria-current={tab === t.id ? "page" : undefined}>
              <Icon name={t.icon} />{t.nome}
              {t.id === "processos" && totalNV > 0 && <span className="badge">{totalNV}</span>}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <span className="brand-mark" style={{ background: "var(--ink-2)", fontSize: 12, fontWeight: 700 }}>{iniciais(eu ? eu.nome : email)}</span>
          <div style={{ minWidth: 0, flex: 1 }}><b style={{ fontSize: 13 }}>{eu ? eu.nome : email}</b><small>{PAPEIS[papel]}</small></div>
          {abrirAuraxis && <button className="iconbtn" onClick={abrirAuraxis} aria-label="Administrador Auraxis (empresas clientes)" title="Administrador Auraxis (empresas clientes)"><Icon name="users" size={16} /></button>}
          {empresasLidas().length > 1 && <button className="iconbtn" onClick={trocarEmpresa} aria-label="Trocar de empresa" title="Trocar de empresa"><Icon name="trocar" size={16} /></button>}
          <button className="iconbtn" onClick={() => sb.auth.signOut()} aria-label="Sair" title="Sair"><Icon name="logout" size={16} /></button>
        </div>
      </aside>
      <main className={(tab === "demandas" || tab === "site") && !procId ? "main larga" : "main"}>{ARREMATE && ROBO_PAUSADO && <div className="card" style={{ marginBottom: 12, borderLeft: "4px solid #C2410C" }}><b>Robô em pausa.</b> O robô de lances está sendo refeito e não lê os portais nem dá lances por enquanto. Acompanhe as disputas direto no portal. Esta tela não se atualiza sozinha: para ver de novo, recarregue a página.</div>}{tela}</main>
      <nav className={`bnav${soIcones ? " so-icones" : ""}`} aria-label="Seções">
        {fixas.map((t) => (
          <button key={t.id} className={tab === t.id && !procId ? "on" : ""} onClick={() => { setMais(false); ir(t.id); }} aria-label={t.nome} title={t.nome}>
            <Icon name={t.icon} size={soIcones ? 24 : 21} />{!soIcones && <span className="bnav-txt">{t.curto || t.nome}</span>}
            {t.id === "processos" && totalNV > 0 && <span className="badge dot-badge">{totalNV}</span>}
          </button>
        ))}
        {outras.length > 0 && (
          <button className={mais || outras.some((t) => t.id === tab) ? "on" : ""} onClick={() => setMais(!mais)} aria-expanded={mais} aria-label="Mais seções" title="Mais seções">
            <Icon name="mais" size={soIcones ? 24 : 21} />{!soIcones && <span className="bnav-txt">Mais</span>}
          </button>
        )}
      </nav>
      {mais && (
        <div className="sheet-bg bnav-mais" onClick={() => setMais(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Mais seções">
            <div className="row-inline" style={{ justifyContent: "space-between" }}><b style={{ fontSize: 16 }}>Mais seções</b><button className="btn ghost sm" onClick={() => setMais(false)}>Fechar</button></div>
            <div className="mais-grade">
              {outras.map((t) => (
                <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => { setMais(false); ir(t.id); }}>
                  <Icon name={t.icon} size={24} /><span>{t.nome}</span>
                </button>
              ))}
            </div>
            <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
              {empresasLidas().length > 1 && <button className="btn ghost sm" onClick={trocarEmpresa}><Icon name="trocar" size={16} />Trocar de empresa</button>}
              <button className="btn ghost sm" onClick={() => sb.auth.signOut()}><Icon name="logout" size={16} />Sair</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ============================================================
   Início
   ============================================================ */
function Inicio({ ctx }) {
  const { procs, naoVistas, abrir, ir, config, email, equipe } = ctx;
  const [movs, setMovs] = useState(null);
  const [radarN, setRadarN] = useState(null);
  const [vencendo, setVencendo] = useState([]);
  const [semNota, setSemNota] = useState([]);
  const [docsVenc, setDocsVenc] = useState([]);
  // Documentos da empresa vencidos ou dentro do prazo de aviso de cada um (seção Documentos)
  useEffect(() => {
    if (!ctx.perm || !ctx.perm("processos")) return;
    const hoje = hojeChave(), lim = new Date(Date.now() + 366 * 864e5).toLocaleDateString("sv-SE");
    sb.from("empresa_documentos").select("id,nome,validade,avisar_dias").eq("atual", true).not("validade", "is", null).lte("validade", lim).order("validade").limit(500)
      .then(({ data }) => setDocsVenc((data || []).map((d) => ({ ...d, sit: situacaoDoc(d, hoje) })).filter((d) => d.sit.k === "vencido" || d.sit.k === "vencendo")));
  }, []);
  const eu = equipe.find((p) => p.email === email);
  // Ordens de fornecimento sem nenhuma nota fiscal há mais de 30 dias (Contratos → Ordens e notas)
  useEffect(() => {
    if (!ctx.perm || !ctx.perm("contratos")) return;
    const lim = new Date(Date.now() - 30 * 864e5).toLocaleDateString("sv-SE");
    sb.from("ordens_fornecimento").select("id,numero,data,processos(orgao,numero)").eq("entrega", "nao").is("cancelada", null).lt("data", lim).order("data").limit(500)
      .then(({ data }) => setSemNota(data || []));
  }, []);
  // Contratos que vencem em até 60 dias (maior vigência dos itens vencidos de cada processo)
  useEffect(() => {
    if (!ctx.perm || !ctx.perm("contratos")) return;
    const hoje = new Date().toISOString().slice(0, 10);
    sb.from("itens_ganhos").select("processo_id,vigencia_fim,processos(orgao,numero)").gte("vigencia_fim", hoje).limit(5000)
      .then(({ data }) => {
        const m = {};
        (data || []).forEach((g) => { if (!m[g.processo_id] || g.vigencia_fim > m[g.processo_id].fim) m[g.processo_id] = { id: g.processo_id, fim: g.vigencia_fim, p: g.processos || {} }; });
        const lim = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
        setVencendo(Object.values(m).filter((x) => x.fim <= lim).sort((a, b) => (a.fim < b.fim ? -1 : 1)));
      });
  }, []);

  useEffect(() => {
    sb.from("movimentacoes").select("id,processo_id,titulo,detalhe,fonte,tipo,ocorrido_em,created_at,processos(orgao,numero)")
      .eq("importante", true).eq("historico", false).order("created_at", { ascending: false }).limit(15)
      .then(({ data }) => setMovs(data || []));
    sb.from("editais").select("id", { count: "exact", head: true }).eq("relevante", true).eq("status", "novo").gte("encerramento_propostas", new Date().toISOString())
      .then(({ count }) => setRadarN(count || 0));
  }, [procs]);

  const agora = Date.now();
  const ativos = (procs || []).filter((p) => ATIVAS.includes(p.etapa));
  const proximas = ativos.filter((p) => p.data_sessao && new Date(p.data_sessao).getTime() > agora - 3 * 3600e3 && new Date(p.data_sessao).getTime() < agora + 7 * 864e5);
  const prazos = ativos.filter((p) => p.prazo_impugnacao && new Date(p.prazo_impugnacao).getTime() > agora && new Date(p.prazo_impugnacao).getTime() < agora + 3 * 864e5);
  const hojeN = ativos.filter((p) => p.data_sessao && diaChave(p.data_sessao) === hojeChave()).length;
  const nvTotal = Object.values(naoVistas).reduce((a, r) => a + Number(r.importantes || 0), 0);

  return (
    <div className="stack">
      <div className="top"><div><h1>Olá{eu && eu.nome ? `, ${eu.nome.split(" ")[0]}` : ""}</h1><p>Resumo das licitações da equipe</p></div></div>
      {!ctx.empresas.length && ctx.papel === "admin" && !ctx.celular && (
        <div className="banner warn"><span>Cadastre a empresa em <b>Ajustes → Empresas</b>. Assim o robô reconhece quando o pregoeiro citar vocês e quando vocês vencerem um item.</span></div>
      )}
      <div className="grid3">
        <button className="card kpi" style={{ border: 0, textAlign: "left" }} onClick={() => ir("agenda")}><small>Disputas hoje</small><b className="num">{hojeN}</b><small>{proximas.length} nos próximos 7 dias</small></button>
        <button className="card kpi" style={{ border: 0, textAlign: "left" }} onClick={() => ir("processos")}><small>Processos ativos</small><b className="num">{ativos.length}</b><small>{nvTotal ? `${nvTotal} movimentações importantes novas` : "Nada novo para ver"}</small></button>
        <button className="card kpi" style={{ border: 0, textAlign: "left" }} onClick={() => ir("radar")}><small>Editais novos no radar</small><b className="num">{radarN == null ? "…" : radarN}</b><small>Relevantes e ainda abertos</small></button>
      </div>
      {vencendo.length > 0 && (
        <div className="banner warn" style={{ cursor: "pointer" }} role="button" tabIndex={0} onClick={() => { try { sessionStorage.setItem("lp-contratos-sit", "vencendo"); } catch (e) { /* ignora */ } ir("contratos"); }}>
          <div>
            <b>⏰ {vencendo.length} {vencendo.length === 1 ? "contrato vence" : "contratos vencem"} em até 60 dias</b>
            {vencendo.slice(0, 5).map((x) => { const d = Math.ceil((new Date(x.fim + "T23:59:59").getTime() - Date.now()) / 864e5); return <div key={x.id}>{x.p.orgao || "Órgão"}{x.p.numero ? ` · ${x.p.numero}` : ""}: {fmtData(x.fim + "T12:00:00")} ({d} dia(s))</div>; })}
            {vencendo.length > 5 && <div>e mais {vencendo.length - 5}… (clique para ver em Contratos)</div>}
          </div>
        </div>
      )}
      {docsVenc.length > 0 && (() => { const nv = docsVenc.filter((d) => d.sit.k === "vencido").length, nb = docsVenc.length - nv; return (
        <div className={"banner " + (nv ? "bad" : "warn")} style={{ cursor: "pointer" }} role="button" tabIndex={0} onClick={() => ir("documentos")}>
          <div>
            <b>📄 Documentos da empresa: {[nv && `${nv} ${nv === 1 ? "vencido" : "vencidos"}`, nb && `${nb} ${nb === 1 ? "vence" : "vencem"} em breve`].filter(Boolean).join(" e ")}</b>
            {docsVenc.slice(0, 5).map((d) => <div key={d.id}>{d.nome}: {fmtData(d.validade + "T12:00:00")} ({d.sit.texto.toLowerCase()})</div>)}
            {docsVenc.length > 5 && <div>e mais {docsVenc.length - 5}… (clique para ver em Documentos)</div>}
          </div>
        </div>
      ); })()}
      {semNota.length > 0 && (
        <div className="banner warn" style={{ cursor: "pointer" }} role="button" tabIndex={0} onClick={() => { try { sessionStorage.removeItem("lp-contratos-sit"); sessionStorage.setItem("lp-contratos", "ofs"); sessionStorage.setItem("lp-ofs-filtro", "semnota"); } catch (e) { /* ignora */ } ir("contratos"); }}>
          <div>
            <b>🧾 {semNota.length === 500 ? "500 ou mais" : semNota.length} {semNota.length === 1 ? "ordem de fornecimento está" : "ordens de fornecimento estão"} sem nota fiscal há mais de 30 dias</b>
            {semNota.slice(0, 5).map((o) => { const d = Math.floor((Date.now() - new Date(o.data + "T12:00:00").getTime()) / 864e5); const p = o.processos || {}; return <div key={o.id}>OF {o.numero} · {p.orgao || "Órgão"}{p.numero ? ` · ${p.numero}` : ""}: {fmtData(o.data + "T12:00:00")} ({d} dias)</div>; })}
            {semNota.length > 5 && <div>e mais {semNota.length - 5}… (clique para ver em Contratos → Ordens e notas)</div>}
          </div>
        </div>
      )}
      <div className="grid2">
        <div className="card">
          <div className="card-h"><h2>Próximas disputas</h2><button className="btn ghost sm" onClick={() => ir("agenda")}>Agenda</button></div>
          {procs === null ? <div className="empty">Carregando…</div> : proximas.length ? (
            <div className="list">
              {proximas.map((p) => (
                <div key={p.id} className="lrow click" onClick={() => abrir(p.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && abrir(p.id)}>
                  <div className="datebox"><b>{new Date(p.data_sessao).toLocaleDateString("pt-BR", { day: "2-digit", timeZone: "America/Sao_Paulo" })}</b><small>{new Date(p.data_sessao).toLocaleDateString("pt-BR", { month: "short", timeZone: "America/Sao_Paulo" }).replace(".", "")}</small></div>
                  <div className="lmain"><span className="lt">{p.orgao}</span><span className="ls">{p.favorito && ["analise", "participar"].includes(p.etapa) && <span className="tag fav">⭐ Vamos participar</span>}<PortalTag k={p.portal} />{p.numero && <span>Nº {p.numero}</span>}<EtapaTag id={p.etapa} /></span></div>
                  <div className="when"><b>{fmtHora(p.data_sessao)}</b>{falta(p.data_sessao)}</div>
                </div>
              ))}
            </div>
          ) : <div className="empty"><b>Nenhuma disputa nos próximos 7 dias</b>Cadastre processos pelo Radar ou em Processos.</div>}
          {prazos.length > 0 && (
            <div className="banner warn" style={{ marginTop: 12 }}>
              <div>{prazos.map((p) => <div key={p.id}>⏰ Prazo de impugnação de <b>{p.orgao}</b> termina {fmtDH(p.prazo_impugnacao)}</div>)}</div>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-h"><h2>Movimentações importantes</h2><small>Mais recentes</small></div>
          {movs === null ? <div className="empty">Carregando…</div> : movs.length ? (
            <div className="list">
              {movs.map((m) => (
                <div key={m.id} className="lrow click" onClick={() => abrir(m.processo_id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && abrir(m.processo_id)}>
                  <div className="tl-ico">{icoMov(m)}</div>
                  <div className="lmain"><span className="lt clamp2">{m.titulo}</span>{m.detalhe && <span className="ls clamp2" style={{ display: "-webkit-box" }}>{m.detalhe}</span>}<span className="ls">{m.processos ? m.processos.orgao : ""}</span></div>
                  <div className="when">{fmtDataCurta(m.ocorrido_em)}<br />{fmtHora(m.ocorrido_em)}</div>
                </div>
              ))}
            </div>
          ) : <div className="empty"><b>Sem movimentações importantes ainda</b>Quando um processo andar, aparece aqui.</div>}
        </div>
      </div>
    </div>
  );
}

const icoMov = (m) => ({ chat: "💬", documento: "📄", resultado: "🏁", item: "📦", situacao: "🔄", lembrete: "⏰", cadastro: "📌", nota: "📝" }[m.tipo] || (m.fonte === "equipe" ? "📝" : "•"));

/* ============================================================
   Radar de editais
   ============================================================ */
const UFS_BR = ["AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO"];
const lerPref = (k, pad) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : pad; } catch (e) { return pad; } };
const gravarPref = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignora */ } };
const semAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

function Radar({ ctx }) {
  const { notify, abrir } = ctx;
  const pode = ctx.podeEquipe; // buscar e marcar editais vale também no celular
  const ufsRadar = (ctx.config && ctx.config.ufs && ctx.config.ufs.length ? ctx.config.ufs : [ctx.config ? ctx.config.uf || "MG" : "MG"]);
  const [modo, setModo] = useState("boletins");
  // Boletins: um por dia de entrada do edital. bolDia: undefined = lista dos boletins; "ant" = anteriores; "AAAA-MM-DD" = o dia aberto
  const [bols, setBols] = useState(null);
  const [bolDia, setBolDia] = useState(undefined);
  const [port, setPort] = useState("todos");
  const [uf, setUf] = useState(() => lerPref("lp-radar-uf", "todos"));
  const [regiao, setRegiao] = useState(() => lerPref("lp-radar-regiao", "todas"));
  const [ddds, setDdds] = useState(() => lerPref("lp-radar-ddds", []));
  const [mapa, setMapa] = useState([]); // [{uf, regiao, ddd, municipios}]
  // Cidade: escolhe o estado e digita o nome (sem precisar de acento)
  const [cidade, setCidade] = useState(() => lerPref("lp-radar-cidade", ""));
  const [cidadeF, setCidadeF] = useState(cidade.trim());
  const [cidades, setCidades] = useState([]); // [{nome, uf, n}] dos estados do radar
  const [q, setQ] = useState("");
  const [busca, setBusca] = useState("");
  const [lista, setLista] = useState(null);
  const [limite, setLimite] = useState(50);
  const [total, setTotal] = useState(0);
  const [ocupado, setOcupado] = useState("");
  const [rodando, setRodando] = useState(false);
  const [aberto, setAberto] = useState(null);
  const [cats, recarregarCats] = useCategoriasRadar();
  const [verCats, setVerCats] = useState(false);
  // Várias categorias ao mesmo tempo: ids das categorias e "pal:<termo>" das palavras extras (vazio = todas)
  const [selCats, setSelCats] = useState(() => {
    const v = lerPref("lp-radar-cats", null);
    if (Array.isArray(v)) return v;
    const antigo = lerPref("lp-radar-cat", "todas");
    return antigo && antigo !== "todas" ? [antigo] : [];
  });
  const [abrirCats, setAbrirCats] = useState(false);
  const catsOn = (cats || []).filter((c) => c.ativa);
  const nomeCat = Object.fromEntries((cats || []).map((c) => [c.id, c.nome]));
  useEffect(() => { gravarPref("lp-radar-cats", selCats); }, [selCats]);
  // Palavras extras (Incluir) também entram no seletor de categoria ("pal:<termo>")
  const [palavrasInc, setPalavrasInc] = useState(null);
  const carregarPalavras = useCallback(() => sb.from("palavras").select("termo").eq("tipo", "incluir").order("termo").then(({ data }) => setPalavrasInc((data || []).map((p) => p.termo))), []);
  useEffect(() => { carregarPalavras(); }, [carregarPalavras]);
  // Tira da escolha o que foi desmarcado em Categorias ou apagado das palavras extras
  useEffect(() => {
    if (!cats || !palavrasInc) return;
    const ok = selCats.filter((k) => (k.startsWith("pal:") ? palavrasInc.includes(k.slice(4)) : catsOn.some((c) => c.id === k)));
    if (ok.length !== selCats.length) setSelCats(ok);
  }, [cats, palavrasInc]);
  const selIds = selCats.filter((k) => !k.startsWith("pal:"));
  const selPal = selCats.filter((k) => k.startsWith("pal:")).map((k) => k.slice(4));
  const trocarCat = (k) => { setSelCats((v) => (v.includes(k) ? v.filter((x) => x !== k) : [...v, k])); setLimite(50); };
  const nomeSel = (k) => (k.startsWith("pal:") ? `🔤 ${k.slice(4)}` : nomeCat[k] || k);

  useEffect(() => { const t = setTimeout(() => setBusca(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  useEffect(() => { sb.rpc("regioes_uf", { p_ufs: ufsRadar }).then(({ data }) => setMapa(data || [])); }, [ufsRadar.join(",")]);
  useEffect(() => { gravarPref("lp-radar-uf", uf); gravarPref("lp-radar-regiao", regiao); gravarPref("lp-radar-ddds", ddds); }, [uf, regiao, ddds]);
  useEffect(() => { gravarPref("lp-radar-cidade", cidade); const t = setTimeout(() => setCidadeF(cidade.trim()), 350); return () => clearTimeout(t); }, [cidade]);
  useEffect(() => {
    sb.from("municipios").select("nome,uf").in("uf", ufsRadar).order("nome").limit(6000)
      .then(({ data }) => setCidades((data || []).map((m) => ({ ...m, n: semAcento(m.nome) }))));
  }, [ufsRadar.join(",")]);

  // Opções de região e DDD conforme o estado escolhido
  const doUf = mapa.filter((m) => uf === "todos" || m.uf === uf);
  const regioes = [...new Set(doUf.map((m) => m.regiao).filter(Boolean))].sort();
  const dddsOp = [...new Set(doUf.filter((m) => regiao === "todas" || m.regiao === regiao).map((m) => m.ddd).filter(Boolean))].sort((a, b) => a - b);
  const multiUf = ufsRadar.length > 1;
  const cidadesUf = cidades.filter((m) => uf === "todos" || m.uf === uf);
  // Cidades que batem com o que foi digitado (nome exato primeiro; senão, as que contêm o texto)
  const cidadesAchadas = useMemo(() => {
    const t = semAcento(cidadeF);
    if (!t) return null;
    const exatas = cidadesUf.filter((m) => m.n === t);
    return [...new Set((exatas.length ? exatas : cidadesUf.filter((m) => m.n.includes(t))).map((m) => m.nome))];
  }, [cidadeF, uf, cidades]);

  const carregar = useCallback(async () => {
    let query = sb.from("editais").select("*", { count: "exact" });
    if (modo === "boletins") {
      if (bolDia === undefined) { setLista(null); setTotal(0); return; }
      // Publicações do boletim que ainda estão abertas e sem decisão (lidas ou não)
      query = query.eq("relevante", true).eq("status", "novo").gte("encerramento_propostas", new Date().toISOString());
      query = bolDia === "ant" ? query.is("boletim", null) : query.eq("boletim", bolDia);
    } else if (modo === "abertos") query = query.not("status", "in", "(descartado,acompanhando)").gte("encerramento_propostas", new Date().toISOString());
    else if (modo === "descartados") query = query.eq("status", "descartado");
    if (port !== "todos") query = port === "outros" ? query.not("portal", "in", "(pcp,licitar,comprasgov,bll,licitacoes-e)") : query.eq("portal", port);
    if (uf !== "todos") query = query.eq("uf", uf);
    if (regiao !== "todas") query = query.eq("regiao", regiao);
    if (ddds.length) query = query.in("ddd", ddds);
    if (cidadesAchadas) {
      if (!cidadesAchadas.length) { setLista([]); setTotal(0); return; }
      query = query.in("municipio", cidadesAchadas.slice(0, 300));
    }
    // Edital de qualquer uma das categorias/palavras escolhidas
    const arr = (l) => `{${l.map((x) => `"${String(x).replace(/["\\]/g, "")}"`).join(",")}}`;
    if (selIds.length && selPal.length) query = query.or(`categorias.ov.${arr(selIds)},termos.ov.${arr(selPal)}`);
    else if (selIds.length) query = query.overlaps("categorias", selIds);
    else if (selPal.length) query = query.overlaps("termos", selPal);
    if (busca) {
      const s = busca.replace(/[,()%*]/g, " ").trim();
      if (s) query = query.or(`objeto.ilike.%${s}%,orgao.ilike.%${s}%,municipio.ilike.%${s}%`);
    }
    query = modo === "descartados" ? query.order("updated_at", { ascending: false }) : query.order("encerramento_propostas", { ascending: true });
    const { data, count, error } = await query.limit(limite);
    if (error) { notify(errMsg(error)); setLista([]); return; }
    setLista(data); setTotal(count || 0);
  }, [modo, bolDia, port, busca, limite, uf, regiao, ddds.join(","), selCats.join("|"), cidadesAchadas && cidadesAchadas.join("|")]);
  useEffect(() => { carregar(); }, [carregar]);
  const carregarBols = useCallback(async () => {
    const { data, error } = await sb.rpc("boletins_resumo");
    if (error) { notify(errMsg(error)); setBols([]); return; }
    setBols(data || []);
  }, []);
  useEffect(() => { if (modo === "boletins") carregarBols(); }, [modo, carregarBols]);

  const atualizar = (e) => { setLista((l) => (l || []).map((x) => (x.id === e.id ? { ...x, ...e } : x))); setAberto((a) => (a && a.id === e.id ? { ...a, ...e } : a)); };
  const acompanhar = async (e) => {
    setOcupado(e.id);
    try {
      const r = await chamarRobo({ acao: "cadastrar", entrada: e.controle_pncp });
      notify(r.existente ? "Esse processo já estava cadastrado" : ctx.empresas.filter((x) => x.ativa).length > 1 ? "Processo cadastrado. Escolha a empresa que vai participar." : "Processo cadastrado. O robô já está acompanhando.");
      setLista((l) => (l || []).filter((x) => x.id !== e.id));
      setTotal((t) => Math.max(0, t - 1));
      ctx.carregar();
      abrir(r.id);
    } catch (err) { notify(errMsg(err)); }
    setOcupado("");
  };
  const favoritar = async (e) => {
    setOcupado(e.id);
    try {
      // Cadastro já com ⭐ (a verificação completa roda em segundo plano na nuvem)
      const r = await chamarRobo({ acao: "cadastrar", entrada: e.controle_pncp, favorito: true });
      if (!r.favorito) { // já cadastrado (ou função antiga): marca aqui
        const { data: pr } = await sb.from("processos").select("etapa").eq("id", r.id).maybeSingle();
        const patch = { favorito: true };
        if (pr && pr.etapa === "analise") patch.etapa = "participar";
        await sb.from("processos").update(patch).eq("id", r.id);
      }
      // Sai da Busca de Editais e passa a ser acompanhado (Acompanhamento → ⭐ Vamos participar)
      setLista((l) => (l || []).filter((x) => x.id !== e.id));
      setTotal((t) => Math.max(0, t - 1));
      setAberto((a) => (a && a.id === e.id ? null : a));
      notify("⭐ Vamos participar: saiu da Busca e foi para Acompanhamento (e para a Agenda).");
      ctx.carregar();
    } catch (err) { notify(errMsg(err)); }
    setOcupado("");
  };
  const marcar = async (e, status) => {
    const { error } = await sb.from("editais").update({ status }).eq("id", e.id);
    if (error) return notify(errMsg(error));
    setLista((l) => (modo === "descartados" || status === "descartado" ? l.filter((x) => x.id !== e.id) : l));
    if (aberto && aberto.id === e.id) setAberto(null);
    notify(status === "descartado" ? "Edital descartado. Ele some sozinho depois da data da sessão." : "Edital de volta ao radar");
  };
  const rodar = async () => {
    setRodando(true);
    try {
      const r = await chamarRobo({ acao: "radar" }, "licita-radar");
      notify(`Radar atualizado: ${r.lidos} editais lidos, ${r.relevantes} relevantes${r.detalhados ? `, documentos de ${r.detalhados}` : ""}${r.parcial ? " (o resto entra na próxima rodada)" : ""}`);
      carregar();
    } catch (err) { notify(errMsg(err)); }
    setRodando(false);
  };
  const acoes = { pode, ocupado, favoritar, acompanhar, marcar };
  const filtrosAtivos = (uf !== "todos" ? 1 : 0) + (regiao !== "todas" ? 1 : 0) + ddds.length + (cidade.trim() ? 1 : 0);

  // ----- Boletins -----
  const emList = modo === "boletins" && bolDia === undefined;
  const chaveBol = (b) => b.dia || "ant";
  const nomeBol = (k) => {
    if (k === "ant") return "Publicações anteriores aos boletins";
    const d = new Date(`${k}T12:00:00`);
    return `Boletim de ${d.toLocaleDateString("pt-BR")} · ${d.toLocaleDateString("pt-BR", { weekday: "long" })}`;
  };
  const quemLeu = (e) => ((ctx.equipe || []).find((p) => p.email === e) || {}).nome || String(e || "").split("@")[0].split(".")[0];
  const bolAtual = (bols || []).find((b) => chaveBol(b) === bolDia);
  const bolsPend = (bols || []).filter((b) => b.por_ler > 0).sort((a, b) => (a.dia || "").localeCompare(b.dia || ""));
  const bolsLidos = (bols || []).filter((b) => b.por_ler === 0).sort((a, b) => (b.dia || "").localeCompare(a.dia || ""));
  const concluirBol = async () => {
    const escondendo = filtrosAtivos > 0 || selCats.length > 0 || port !== "todos" || !!busca;
    if (escondendo && bolAtual && !window.confirm(`Os filtros estão escondendo parte deste boletim. Concluir marca como lidas todas as ${bolAtual.por_ler} publicações por ler, inclusive as que não estão na tela. Continuar?`)) return;
    const { data, error } = await sb.rpc("boletim_concluir", { p_dia: bolDia === "ant" ? null : bolDia });
    if (error) return notify(errMsg(error));
    notify(`Boletim concluído: ${data} ${data === 1 ? "publicação marcada como lida" : "publicações marcadas como lidas"}.`);
    setBolDia(undefined);
    carregarBols();
  };
  const reabrirBol = async (k) => {
    const { error } = await sb.rpc("boletim_reabrir", { p_dia: k === "ant" ? null : k });
    if (error) return notify(errMsg(error));
    notify("Boletim de volta aos pendentes.");
    carregarBols();
  };
  const linhaBol = (b) => {
    const k = chaveBol(b);
    return (
      <div className="ed" key={k}>
        <div className="row-inline" style={{ justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <div>
            <b>{nomeBol(k)}</b>
            <div className="ed-meta">
              <span>{b.total} {b.total === 1 ? "publicação" : "publicações"}</span>
              {b.por_ler > 0
                ? <span><b>{b.por_ler} por ler</b></span>
                : <span>lido{b.lido_por ? ` por ${quemLeu(b.lido_por)}` : ""}{b.lido_em ? ` em ${fmtDH(b.lido_em)}` : ""}</span>}
              {b.urgentes > 0 && <span className="tag" style={{ background: "#fee2e2", color: "var(--red)" }}>⚠ {b.urgentes} {b.urgentes === 1 ? "encerra" : "encerram"} em até 2 dias</span>}
            </div>
          </div>
          <div className="row-inline" style={{ gap: 8 }}>
            {pode && b.por_ler === 0 && <button className="btn ghost sm" onClick={() => reabrirBol(k)}>Reabrir</button>}
            <button className={`btn sm${b.por_ler > 0 ? "" : " ghost"}`} onClick={() => { setBolDia(k); setLimite(50); }}>Abrir</button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="stack">
      <div className="top">
        <div><h1>Busca de Editais</h1><p>Licitações publicadas no PNCP em {ufsRadar.join(", ")}, filtradas pelos produtos da empresa</p></div>
        {pode && <button className="btn ghost" onClick={rodar} disabled={rodando}>{rodando ? <span className="spin" /> : <Icon name="refresh" size={16} />}Buscar agora</button>}
      </div>
      <div className="card form">
        <div className="row-inline" style={{ justifyContent: "space-between" }}>
          <div className="seg">
            {[["boletins", "Boletins"], ["abertos", "Todos abertos"], ["descartados", "Descartados"]].map(([k, l]) => (
              <button key={k} className={modo === k ? "on" : ""} onClick={() => { setModo(k); setBolDia(undefined); setLimite(50); }}>{l}</button>
            ))}
          </div>
          {!emList && <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 360 }}>
            <input id="radar-busca" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar objeto, órgão ou cidade" style={{ paddingLeft: 34 }} aria-label="Buscar" />
            <span style={{ position: "absolute", left: 10, top: 10, color: "var(--muted)" }}><Icon name="search" size={18} /></span>
          </div>}
        </div>
        {!emList && <div className="fsel">
          <select className="input" value={uf} onChange={(e) => { setUf(e.target.value); setRegiao("todas"); setDdds([]); setLimite(50); }} aria-label="Estado">
            <option value="todos">{multiUf ? "Todos os estados" : `Estado: ${ufsRadar[0]}`}</option>
            {multiUf && ufsRadar.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
          <div style={{ position: "relative", flex: "0 1 220px" }}>
            <input className="input" list="radar-cidades" value={cidade} onChange={(e) => { setCidade(e.target.value); setLimite(50); }} placeholder="Cidade (digite o nome)" aria-label="Cidade" style={{ paddingRight: cidade ? 28 : undefined }} />
            {cidade && <button type="button" className="linkbtn" aria-label="Limpar cidade" onClick={() => setCidade("")} style={{ position: "absolute", right: 8, top: 8 }}>✕</button>}
            <datalist id="radar-cidades">
              {(semAcento(cidade).length >= 2 ? cidadesUf.filter((m) => m.n.includes(semAcento(cidade))) : []).slice(0, 40).map((m) => <option key={m.uf + m.nome} value={m.nome}>{multiUf && uf === "todos" ? m.uf : ""}</option>)}
            </datalist>
          </div>
          <select className="input" value={regiao} onChange={(e) => { setRegiao(e.target.value); setDdds([]); setLimite(50); }} aria-label="Região" disabled={!regioes.length}>
            <option value="todas">Todas as regiões</option>
            {regioes.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <span className="hint">DDD:</span>
          <div className="chips filtros">
            {dddsOp.map((d) => {
              const on = ddds.includes(d);
              return <button key={d} className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => { setDdds(on ? ddds.filter((x) => x !== d) : [...ddds, d]); setLimite(50); }}>{d}</button>;
            })}
          </div>
          {filtrosAtivos > 0 && <button className="linkbtn" style={{ fontSize: 12.5 }} onClick={() => { setUf("todos"); setRegiao("todas"); setDdds([]); setCidade(""); }}>Limpar local</button>}
        </div>}
        <div className="fsel">
          {!emList && <div style={{ position: "relative", flex: "1 1 260px", maxWidth: 420 }}>
            <button type="button" className="input" style={{ textAlign: "left", cursor: "pointer", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} onClick={() => setAbrirCats(!abrirCats)} aria-expanded={abrirCats} aria-label="Categorias">
              {selCats.length === 0 ? (cidade.trim() && modo !== "boletins" ? "Sem categoria: tudo o que está aberto na cidade" : `Todas as categorias marcadas (${catsOn.length})`) : selCats.length === 1 ? nomeSel(selCats[0]) : `${selCats.length} escolhidas: ${selCats.map(nomeSel).join(", ")}`} ▾
            </button>
            {abrirCats && (
              <div className="card" style={{ position: "absolute", zIndex: 30, top: "calc(100% + 4px)", left: 0, width: "min(440px, 92vw)", maxHeight: 380, overflowY: "auto", padding: 12, boxShadow: "0 8px 24px rgba(0,0,0,.18)" }}>
                <div className="row-inline" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                  <span className="hint">Mostra editais de qualquer uma das escolhidas</span>
                  <span className="row-inline" style={{ gap: 10 }}>
                    {selCats.length > 0 && <button type="button" className="linkbtn" onClick={() => { setSelCats([]); setLimite(50); }}>Limpar</button>}
                    <button type="button" className="linkbtn" onClick={() => setAbrirCats(false)}>Fechar</button>
                  </span>
                </div>
                {[...new Set(catsOn.map((c) => c.grupo))].map((g) => (
                  <div key={g} style={{ marginBottom: 8 }}>
                    <div className="flabel">{g}</div>
                    {catsOn.filter((c) => c.grupo === g).map((c) => (
                      <label key={c.id} style={{ display: "flex", gap: 8, alignItems: "center", padding: "3px 0", cursor: "pointer" }}>
                        <input type="checkbox" checked={selCats.includes(c.id)} onChange={() => trocarCat(c.id)} />{c.nome}
                      </label>
                    ))}
                  </div>
                ))}
                {palavrasInc && palavrasInc.length > 0 && (
                  <div>
                    <div className="flabel">Palavras extras do radar</div>
                    {palavrasInc.map((t) => (
                      <label key={t} style={{ display: "flex", gap: 8, alignItems: "center", padding: "3px 0", cursor: "pointer" }}>
                        <input type="checkbox" checked={selCats.includes(`pal:${t}`)} onChange={() => trocarCat(`pal:${t}`)} />🔤 {t}
                      </label>
                    ))}
                  </div>
                )}
                {!catsOn.length && !(palavrasInc && palavrasInc.length) && <div className="hint">Nenhuma categoria marcada. Use “☑ Escolher categorias”.</div>}
              </div>
            )}
          </div>}
          <button className={`btn ${verCats ? "" : "ghost"} sm`} onClick={() => setVerCats(!verCats)} aria-expanded={verCats}>{verCats ? "Fechar categorias" : "☑ Escolher categorias"}</button>
        </div>
        {!emList && <div className="chips">
          {[["todos", "Todos os portais"], ["pcp", PORTAIS.pcp.nome], ["licitar", PORTAIS.licitar.nome], ["comprasgov", PORTAIS.comprasgov.nome], ["bll", PORTAIS.bll.nome], ["licitacoes-e", PORTAIS["licitacoes-e"].nome], ["outros", "Outros"]].map(([k, l]) => (
            <button key={k} className={`chip${port === k ? " on" : ""}`} onClick={() => { setPort(k); setLimite(50); }}>{l}</button>
          ))}
        </div>}
      </div>
      {verCats && <CategoriasRadar pode={pode} notify={notify} lista={cats} recarregar={recarregarCats} onSalvo={() => { setVerCats(false); carregar(); carregarBols(); }} />}
      {verCats && <Palavras pode={ctx.alt("radar")} notify={notify} onMudou={() => { carregarPalavras(); carregar(); }} />}
      {emList && (
        <div className="card">
          <div className="card-h"><h2>Boletins</h2><small>As publicações novas de cada dia, dentro das categorias da empresa · abra, confira e conclua</small></div>
          {bols === null && <div className="hint">Carregando…</div>}
          {bols && !bolsPend.length && <div className="empty"><b>Tudo conferido</b>Nenhum boletim por ler. A busca roda sozinha e o próximo boletim aparece aqui.</div>}
          {bolsPend.map(linhaBol)}
          {bolsLidos.length > 0 && <div className="flabel" style={{ marginTop: 14 }}>Boletins lidos</div>}
          {bolsLidos.map(linhaBol)}
        </div>
      )}
      {!emList && <div className="card">
        {modo === "boletins" && (
          <div className="row-inline" style={{ justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
            <button className="btn ghost sm" onClick={() => { setBolDia(undefined); carregarBols(); }}>← Boletins</button>
            <b>{nomeBol(bolDia)}</b>
            {pode && bolAtual && bolAtual.por_ler > 0
              ? <button className="btn sm" onClick={concluirBol}>✓ Concluir boletim</button>
              : <span className="hint">{bolAtual && bolAtual.por_ler === 0 ? "Boletim lido" : ""}</span>}
          </div>
        )}
        <div className="card-h"><h2>{lista === null ? "Carregando…" : `${total} ${total === 1 ? "edital" : "editais"}`}</h2><small>{modo === "descartados" ? "Somem sozinhos depois da data da sessão" : "Ordenados pela data da sessão · toque para ver detalhes e documentos"}</small></div>
        {lista && !lista.length && <div className="empty"><b>Nada por aqui</b>{modo === "boletins" ? "Nada por decidir neste boletim com estes filtros." : "Tente outro filtro ou busca."}</div>}
        {lista && lista.length > 0 && (
          <div>
            {lista.map((e) => (
              <div className="ed" key={e.id}>
                <div className="ed-top click" role="button" tabIndex={0} onClick={() => setAberto(e)} onKeyDown={(k) => k.key === "Enter" && setAberto(e)}>
                  <div className="ed-obj clamp3">{e.objeto || "Sem descrição"}</div>
                  {e.status === "acompanhando" && <span className="tag" style={{ background: "var(--accent-soft)", color: "var(--accent-ink)" }}>Acompanhando</span>}
                  {e.lido_em && e.status === "novo" && <span className="tag">lido</span>}
                </div>
                <div className="ed-meta">
                  <span><b>{e.orgao}</b>{e.municipio ? ` · ${e.municipio}${multiUf || uf === "todos" ? `/${e.uf}` : ""}` : ""}</span>
                  {e.regiao && <span className="tag">{e.regiao}{e.ddd ? ` · DDD ${e.ddd}` : ""}</span>}
                  <PortalTag k={e.portal} />
                  <span>{e.modalidade}{e.numero ? ` nº ${e.numero}` : ""}</span>
                </div>
                <div className="ed-meta">
                  <span>Sessão: <b>{fmtDH(e.encerramento_propostas)}</b> ({falta(e.encerramento_propostas)})</span>
                  {Number(e.valor_estimado) > 0 && <span>Estimado: <b>{brl(e.valor_estimado)}</b></span>}
                  {e.srp && <span>Registro de preços</span>}
                  {Array.isArray(e.documentos) && <span>📎 {e.documentos.length} documento(s)</span>}
                </div>
                {e.categorias && e.categorias.length > 0
                  ? <div className="termos">{e.categorias.slice(0, 4).map((c) => <span key={c}>{nomeCat[c] || c}</span>)}</div>
                  : e.termos && e.termos.length > 0 && <div className="termos">{e.termos.slice(0, 6).map((t) => <span key={t}>{t}</span>)}</div>}
                <div className="row-inline">
                  <button className="btn ghost sm" onClick={() => setAberto(e)}>Ver detalhes</button>
                  <BotoesEdital e={e} {...acoes} />
                </div>
              </div>
            ))}
            {lista.length < total && <button className="btn ghost block" style={{ marginTop: 10 }} onClick={() => setLimite(limite + 50)}>Mostrar mais</button>}
          </div>
        )}
      </div>}
      {aberto && <EditalDetalhe e={aberto} onClose={() => setAberto(null)} onAtualizado={atualizar} notify={notify} acoes={acoes} />}
    </div>
  );
}

function BotoesEdital({ e, pode, ocupado, favoritar, acompanhar, marcar }) {
  return (
    <>
      {pode && e.status !== "acompanhando" && <button className="btn sm" onClick={() => favoritar(e)} disabled={ocupado === e.id} title="Ainda não enviamos proposta, mas vamos participar desta sessão">{ocupado === e.id ? <><span className="spin" />Marcando…</> : "⭐ Vamos participar"}</button>}
      {pode && e.status !== "acompanhando" && <button className="btn ghost sm" onClick={() => acompanhar(e)} disabled={ocupado === e.id}>Só acompanhar</button>}
      {pode && e.status === "novo" && <button className="btn ghost sm" onClick={() => marcar(e, "descartado")}>Descartar</button>}
      {pode && e.status === "descartado" && <button className="btn ghost sm" onClick={() => marcar(e, "novo")}>Voltar ao radar</button>}
      {e.link_origem && <a className="btn ghost sm" href={e.link_origem} target="_blank" rel="noopener noreferrer"><Icon name="ext" size={14} />Portal</a>}
      <a className="btn ghost sm" href={`https://pncp.gov.br/app/editais/${e.cnpj}/${e.ano}/${e.seq}`} target="_blank" rel="noopener noreferrer"><Icon name="ext" size={14} />PNCP</a>
    </>
  );
}

function EditalDetalhe({ e, onClose, onAtualizado, notify, acoes }) {
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState("");
  const [qi, setQi] = useState("");
  const buscar = async () => {
    setBuscando(true); setErro("");
    try { const r = await chamarRobo({ acao: "edital", id: e.id }, "licita-radar"); if (r.edital) onAtualizado(r.edital); }
    catch (err) { setErro(errMsg(err)); }
    setBuscando(false);
  };
  // Sem detalhe ainda, ou detalhe com mais de 6 h: busca no PNCP ao abrir.
  useEffect(() => {
    if (!e.detalhe_em || Date.now() - Date.parse(e.detalhe_em) > 6 * 3600e3) buscar();
  }, [e.id]);
  useEffect(() => { const esc = (k) => k.key === "Escape" && onClose(); document.addEventListener("keydown", esc); return () => document.removeEventListener("keydown", esc); }, []);

  const info = e.info || {};
  const docs = Array.isArray(e.documentos) ? e.documentos : null;
  const itens = Array.isArray(e.itens) ? e.itens : null;
  const termos = (e.termos || []).map((t) => t.toLowerCase());
  const itensF = (itens || []).filter((i) => !qi || `${i.n} ${i.d}`.toLowerCase().includes(qi.toLowerCase()));
  const casa = (d) => termos.some((t) => (d || "").toLowerCase().includes(t));

  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet wide" onClick={(x) => x.stopPropagation()} role="dialog" aria-modal="true" aria-label="Detalhes do edital">
        <div className="sheet-h">
          <h2 style={{ minWidth: 0 }}>{e.orgao}</h2>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Fechar"><Icon name="x" size={18} /></button>
        </div>
        <div className="row-inline" style={{ gap: 6 }}>
          <PortalTag k={e.portal} />
          {e.modalidade && <span className="tag">{e.modalidade}{e.numero ? ` nº ${e.numero}` : ""}</span>}
          {e.srp && <span className="tag">Registro de preços</span>}
          {e.status === "acompanhando" && <span className="tag" style={{ background: "var(--accent-soft)", color: "var(--accent-ink)" }}>Acompanhando</span>}
          {e.status === "descartado" && <span className="tag">Descartado</span>}
        </div>
        <p style={{ margin: 0, fontSize: 14 }}>{e.objeto}</p>
        <div className="facts">
          <div className="fact"><small>Sessão (fim das propostas)</small><b>{fmtDH(e.encerramento_propostas)}</b><div className="hint">{falta(e.encerramento_propostas)}</div></div>
          <div className="fact"><small>Início das propostas</small><b>{fmtDH(e.abertura_propostas)}</b></div>
          <div className="fact"><small>Valor estimado</small><b>{Number(e.valor_estimado) > 0 ? brl(e.valor_estimado) : "Sigiloso ou não informado"}</b></div>
          <div className="fact"><small>Local</small><b>{[e.municipio, e.uf].filter(Boolean).join("/")}</b><div className="hint">{[e.regiao, e.ddd && `DDD ${e.ddd}`].filter(Boolean).join(" · ")}</div></div>
          <div className="fact"><small>Situação</small><b>{e.situacao || "—"}</b></div>
          {(info.modo_disputa || info.criterio) && <div className="fact"><small>Disputa</small><b>{info.modo_disputa || "—"}</b><div className="hint">{info.criterio || ""}</div></div>}
        </div>
        {(e.unidade || e.processo_num || info.amparo) && (
          <div className="hint">{[e.unidade && `Unidade: ${e.unidade}`, e.processo_num && `Processo: ${e.processo_num}`, info.amparo && `Base legal: ${info.amparo}`].filter(Boolean).join(" · ")}</div>
        )}
        {info.complemento && <div className="banner info" style={{ display: "block" }}><b>Informação complementar:</b> {info.complemento}</div>}
        {e.termos && e.termos.length > 0 && <div className="termos">{e.termos.map((t) => <span key={t}>{t}</span>)}</div>}

        {buscando && <div className="banner info"><span className="spin" /><span>Buscando documentos e itens no PNCP… leva uns 10 segundos.</span></div>}
        {erro && <div className="banner warn"><span>⚠ {erro} <button className="linkbtn" onClick={buscar}>Tentar de novo</button></span></div>}

        <div className="stack" style={{ gap: 8 }}>
          <div className="card-h" style={{ marginBottom: 0 }}><h2>Documentos {docs ? `(${docs.length})` : ""}</h2>{e.detalhe_em && <small>Atualizado {falta(e.detalhe_em)}{!buscando && <> · <button className="linkbtn" style={{ fontSize: 12 }} onClick={buscar}>atualizar</button></>}</small>}</div>
          {docs === null ? <div className="hint">{buscando ? "Carregando…" : "Ainda não buscado."}</div> : !docs.length ? <div className="hint">Nenhum documento publicado no PNCP. Confira no portal do processo.</div> : (
            <div className="docs">
              {docs.map((d, i) => (
                <a key={i} href={d.url} target="_blank" rel="noopener noreferrer">
                  <span>📄</span><span style={{ flex: 1, minWidth: 0 }}><b>{d.titulo}</b>{d.tipo && d.tipo !== d.titulo ? <span className="hint"> · {d.tipo}</span> : null}</span>
                  {d.publicado && <span className="hint">{fmtDataCurta(d.publicado)}</span>}
                </a>
              ))}
            </div>
          )}
        </div>

        <div className="stack" style={{ gap: 8 }}>
          <div className="card-h" style={{ marginBottom: 0 }}><h2>Itens {itens ? `(${itens.length})` : ""}</h2>
            {itens && itens.length > 8 && <input className="input" style={{ maxWidth: 220 }} value={qi} onChange={(x) => setQi(x.target.value)} placeholder="Filtrar itens" aria-label="Filtrar itens" />}
          </div>
          {itens === null ? <div className="hint">{buscando ? "Carregando…" : "Ainda não buscado."}</div> : !itens.length ? <div className="hint">Itens não publicados no PNCP.</div> : (
            <div style={{ overflowX: "auto", maxHeight: 380 }}>
              <table className="itab">
                <thead><tr><th>Nº</th><th>Descrição</th><th className="n">Qtd</th><th className="n">Unit. estimado</th></tr></thead>
                <tbody>
                  {itensF.map((i) => (
                    <tr key={i.n} style={casa(i.d) ? { background: "var(--accent-soft)" } : undefined}>
                      <td>{i.n}</td>
                      <td>{i.d}{i.b && !/sem benef|n[aã]o se aplica/i.test(i.b) ? <div className="hint">{i.b}</div> : null}</td>
                      <td className="n">{num(i.q)} {i.u || ""}</td>
                      <td className="n">{i.vu != null ? brl(i.vu) : "Sigiloso"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {itens && termos.length > 0 && <div className="hint">Itens destacados contêm as palavras-chave da empresa.</div>}
        </div>

        <div className="row-inline" style={{ position: "sticky", bottom: 0, background: "var(--surface)", paddingTop: 10, borderTop: "1px solid var(--line-2)" }}>
          <BotoesEdital e={e} {...acoes} />
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   Processos
   ============================================================ */
function Processos({ ctx }) {
  const { procs, naoVistas, abrir, pode, equipe, empresas, carregar, notify } = ctx;
  const [filtro, setFiltro] = useState(() => { try { return sessionStorage.getItem("lp-cat") || ""; } catch (e) { return ""; } });
  const [emp, setEmp] = useState("todas");
  const [resumo, setResumo] = useState({});
  const [verItens, setVerItens] = useState(false);
  const [todosGanhos, setTodosGanhos] = useState(null);
  const [q, setQ] = useState("");
  const [novo, setNovo] = useState(false);
  const variasEmpresas = empresas.length > 1;
  const empDe = (id) => empresas.find((e) => e.id === id);
  const nomeDe = (e) => (equipe.find((p) => p.email === e) || {}).nome || (e ? e.split("@")[0] : "—");

  useEffect(() => {
    sb.rpc("resumo_acompanhando").then(({ data }) => setResumo(Object.fromEntries((data || []).map((r) => [r.processo_id, r]))));
  }, [procs]);

  const daEmpresa = (procs || []).filter((p) => emp === "todas" || (emp === "sem" ? !p.empresa_id : p.empresa_id === emp));
  // Etapa de acompanhamento: os finalizados com vitória passam para a etapa Contratos (só os itens vencidos)
  const CATS = CATEGORIAS.filter((c) => c.id !== "ganhos");
  const contagem = Object.fromEntries(CATS.map((c) => [c.id, daEmpresa.filter(c.teste).length]));
  // Sem escolha salva: abre em "Acompanhando" se houver; senão "Vamos participar".
  const catId = (id) => CATS.find((c) => c.id === id);
  const cat = catId(filtro) || (contagem.acompanhando ? catId("acompanhando") : contagem.vamos ? catId("vamos") : catId("todos"));
  const escolher = (id) => { setFiltro(id); try { sessionStorage.setItem("lp-cat", id); } catch (e) { /* ignora */ } };
  const lista = daEmpresa.filter((p) => cat.teste(p) && (!q || `${p.orgao} ${p.municipio} ${p.numero} ${p.objeto}`.toLowerCase().includes(q.toLowerCase())));
  // Antes da sessão (Vamos participar / Proposta enviada): só a data manda, a sessão mais próxima na 1ª linha;
  // depois os sem data e, por último, os com sessão já passada (a mais recente primeiro).
  const agoraMs = Date.now();
  const ms = (p) => new Date(p.data_sessao).getTime();
  const grupoData = (p) => !p.data_sessao || isNaN(ms(p)) ? 1 : ms(p) >= agoraMs ? 0 : 2;
  // Em todas as categorias: primeiro os com notificação importante, depois os com novidade comum, depois o resto.
  const nivelNV = (p) => { const n = naoVistas[p.id]; return !n ? 0 : Number(n.importantes) ? 2 : 1; };
  const ordenada = [...lista].sort((a, b) => {
    const na = nivelNV(a), nb = nivelNV(b);
    if (na !== nb) return nb - na;
    if (cat.id === "vamos" || cat.id === "proposta") {
      const ga = grupoData(a), gb = grupoData(b);
      if (ga !== gb) return ga - gb;
      if (ga === 1) return 0;
      return ga === 0 ? ms(a) - ms(b) : ms(b) - ms(a);
    }
    return (a.data_sessao || "9") < (b.data_sessao || "9") ? -1 : 1;
  });
  const naoLidosAqui = ordenada.filter((p) => naoVistas[p.id]).map((p) => p.id);
  const carregarGanhos = () => sb.from("itens_ganhos").select("*, processos(orgao,numero,municipio,empresa_id)").order("created_at", { ascending: false }).limit(2000)
    .then(({ data, error }) => { if (error) notify(errMsg(error)); setTodosGanhos((data || []).filter((g) => emp === "todas" || (g.processos && (emp === "sem" ? !g.processos.empresa_id : g.processos.empresa_id === emp)))); });
  useEffect(() => { if (cat.id === "ganhos" && verItens) carregarGanhos(); }, [cat.id, verItens, emp, procs]);
  const marcarLida = async (ids, msg) => {
    const { error } = await sb.rpc("marcar_visto", { p_ids: ids });
    if (error) return notify(errMsg(error));
    await carregar(); notify(msg);
  };

  return (
    <div className="stack">
      <div className="top">
        <div><h1>Acompanhamento</h1><p>Licitações que vamos disputar: o sistema acompanha e avisa qualquer mudança ou movimentação. Os finalizados com vitória vão para <button type="button" className="linkbtn" onClick={() => ctx.ir("contratos")}>Contratos</button>.</p></div>
        {pode && <button className="btn" onClick={() => setNovo(true)}><Icon name="plus" size={17} />Acompanhar processos</button>}
      </div>
      <div className="seg cats" role="tablist">
        {CATS.map((c) => (
          <button key={c.id} role="tab" aria-selected={cat.id === c.id} className={cat.id === c.id ? "on" : ""} onClick={() => escolher(c.id)}>
            {c.nome}{contagem[c.id] ? <span className="cnt">{contagem[c.id]}</span> : null}
          </button>
        ))}
      </div>
      <div className="row-inline" style={{ justifyContent: "space-between" }}>
        <span className="hint">{cat.desc}</span>
        <div className="row-inline">
          {naoLidosAqui.length > 0 && <button type="button" className="btn ghost sm" onClick={() => marcarLida(naoLidosAqui, "Notificações marcadas como lidas")}>✓ Marcar todas como lidas</button>}
          <input id="proc-busca" className="input" style={{ maxWidth: 280 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar órgão, número ou objeto" aria-label="Buscar processos" />
        </div>
      </div>
      {variasEmpresas && (
        <div className="chips">
          {[["todas", "Todas as empresas"], ...empresas.map((e) => [e.id, nomeCurto(e)]), ["sem", "Sem empresa"]].map(([k, l]) => (
            <button key={k} className={`chip${emp === k ? " on" : ""}`} onClick={() => setEmp(k)}>{l}</button>
          ))}
        </div>
      )}
      {cat.id === "ganhos" && (
        <div className="seg" style={{ alignSelf: "flex-start" }}>
          <button className={!verItens ? "on" : ""} onClick={() => setVerItens(false)}>Processos</button>
          <button className={verItens ? "on" : ""} onClick={() => setVerItens(true)}>🏆 Itens ganhos (para atas e contratos)</button>
        </div>
      )}
      {cat.id === "ganhos" && verItens ? (todosGanhos === null ? <div className="card empty">Carregando…</div> : <ItensGanhos ctx={ctx} lista={todosGanhos} pode={pode} notify={notify} onMudou={carregarGanhos} abrir={abrir} />)
      : procs === null ? <div className="card empty">Carregando…</div> : !ordenada.length ? (
        <div className="card empty"><b>Nenhum processo em “{cat.nome}”</b>{cat.id === "vamos" ? "Marque ⭐ “Vamos participar” num edital do Radar ou cadastre pelo link." : pode ? "Clique em “Acompanhar processos” para puxar os processos do portal, ou use o Radar." : "Quando a equipe cadastrar processos, eles aparecem aqui."}</div>
      ) : (
        <div className="pgrid">
          {ordenada.map((p) => {
            const nv = naoVistas[p.id];
            const r = resumo[p.id];
            const acomp = ACOMPANHANDO.includes(p.etapa);
            return (
              <div key={p.id} className={`pcard${nv ? " tem-nv" : ""}`} role="button" tabIndex={0} onClick={() => abrir(p.id)} onKeyDown={(e) => e.key === "Enter" && abrir(p.id)}>
                <div className="ptop">
                  <div style={{ minWidth: 0 }}><div className="porg">{p.orgao || "Órgão"}</div><div className="hint">{[p.municipio, p.numero && `Nº ${p.numero}`].filter(Boolean).join(" · ")}</div></div>
                  {nv && <span className={`badge${Number(nv.importantes) ? "" : " soft"}`} title={`${nv.qtd} movimentação(ões) nova(s)`}>{nv.qtd}</span>}
                </div>
                <div className="hint clamp2" style={{ color: "var(--ink-2)" }}>{p.objeto}</div>
                <div className="row-inline">{p.favorito && A_LANCAR.includes(p.etapa) && <span className="tag fav">⭐ Vamos participar</span>}<EtapaTag id={p.etapa} /><ResultadoTag id={p.resultado} /><PortalTag k={p.portal} />{variasEmpresas && <span className="tag">{p.empresa_id ? nomeCurto(empDe(p.empresa_id)) : "Sem empresa"}</span>}</div>
                {r && (acomp || ganhou(p)) && (r.itens_nossos > 0 || r.pedidos_nossos > 0) && (
                  <div className="acomp">
                    <div className="row-inline" style={{ gap: 6 }}>
                      {r.itens_nossos > 0 && <span className="tag">{r.itens_nossos} item(ns) nosso(s)</span>}
                      {r.arrematando > 0 && <span className="tag ok">🟢 arrematando {r.arrematando}</span>}
                      {r.vencendo > 0 && <span className="tag ok">🏆 vencendo {r.vencendo}</span>}
                      {r.pedidos_nossos > 0 && <span className="tag warn">📌 {r.pedidos_nossos} pedido(s) p/ nós</span>}
                    </div>
                    {r.ultimo_pedido && <div className="pedido clamp2"><b>{fmtDH(r.ultimo_pedido_em)}:</b> {r.ultimo_pedido}</div>}
                  </div>
                )}
                <div className="estado">
                  {p.data_sessao ? <>Sessão {fmtDH(p.data_sessao)} · <b>{falta(p.data_sessao)}</b></> : "Data da sessão não informada"}
                  {(p.situacao_portal || p.situacao_pncp) && <div className="hint">{p.situacao_portal || p.situacao_pncp}</div>}
                </div>
                <div className="row-inline" style={{ justifyContent: "space-between" }}>
                  <span className="hint">Responsável: {nomeDe(p.responsavel)}</span>
                  {p.erro && <span className="err-mini">⚠ verificação com erro</span>}
                  {nv && <button type="button" className="linkbtn" style={{ fontSize: 12.5 }} onClick={(e) => { e.stopPropagation(); marcarLida([p.id], "Marcado como lido"); }}>✓ Marcar como lida</button>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {novo && <NovoProcesso ctx={ctx} onClose={() => setNovo(false)} />}
    </div>
  );
}

/* ============================================================
   Contratos: mesmo layout de Processos, só com os itens vencidos
   (cada processo com itens ganhos vira um "contrato").
   ============================================================ */
function Contratos({ ctx }) {
  const { pode, equipe, empresas, notify, abrir, procs } = ctx;
  const [gan, setGan] = useState(null);
  const [emp, setEmp] = useState("todas");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(null);
  const [repasse, setRepasse] = useState(false); // janela do contrato: incluir item repassado sem aditivo
  const [visao, setVisao] = useState(() => { try { const v = sessionStorage.getItem("lp-contratos"); if (sessionStorage.getItem("lp-contratos-sit")) return "itens"; return ["vencidos", "ofs"].includes(v) ? v : "itens"; } catch (e) { return "itens"; } });
  const escolherVisao = (v) => { setVisao(v); try { sessionStorage.setItem("lp-contratos", v); } catch (e) { /* ignora */ } };
  const variasEmpresas = empresas.length > 1;
  const empDe = (id) => empresas.find((e) => e.id === id);
  const nomeDe = (e) => (equipe.find((p) => p.email === e) || {}).nome || (e ? e.split("@")[0] : "—");

  const carregarGanhos = async () => {
    let todos = [];
    for (let de = 0; de < 20000; de += 1000) {
      const { data, error } = await sb.from("itens_ganhos")
        .select("*, processos(orgao,numero,municipio,objeto,portal,etapa,resultado,empresa_id,responsavel,data_sessao)")
        .order("numero", { ascending: true }).range(de, de + 999);
      if (error) { notify(errMsg(error)); break; }
      todos = todos.concat(data || []);
      if (!data || data.length < 1000) break;
    }
    setGan(todos);
  };
  const chaveGanhos = (procs || []).map((x) => `${x.id}${x.etapa}${x.resultado || ""}`).join("|");
  useEffect(() => { carregarGanhos(); }, [chaveGanhos]);

  // Contratos, atas, aditivos e PDFs lançados: cada um aparece na janela do seu processo
  const [lanc, setLanc] = useState({ contratos: [], docs: [], pronto: false });
  const carregarLanc = async () => {
    const ler = async (tabela, campos) => {
      const todos = [];
      for (let de = 0; de < 20000; de += 1000) {
        const { data, error } = await sb.from(tabela).select(campos).order("id").range(de, de + 999);
        if (error) { notify(errMsg(error)); return null; }
        todos.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      return todos;
    };
    const [contratos, docs] = await Promise.all([
      ler("contratos", "id,processo_id,pai_id,tipo,numero,vigencia_inicio,vigencia_fim,valor"),
      ler("contrato_documentos", "id,processo_id,contrato_id"),
    ]);
    setLanc((l) => ({ contratos: contratos || l.contratos, docs: docs || l.docs, pronto: l.pronto || !!docs }));
  };
  useEffect(() => { carregarLanc(); }, []);
  const recarregar = () => { carregarGanhos(); carregarLanc(); };

  const grupos = useMemo(() => {
    const m = {};
    if (gan === null) return [];
    const doContrato = Object.fromEntries(lanc.contratos.map((c) => [c.id, c]));
    const procDoContrato = (c) => c && (c.processo_id || (c.pai_id && doContrato[c.pai_id] ? doContrato[c.pai_id].processo_id : null));
    const contratosDe = {}, docsDe = {};
    lanc.contratos.forEach((c) => { const id = procDoContrato(c); if (id) (contratosDe[id] = contratosDe[id] || []).push(c); });
    lanc.docs.forEach((d) => { const id = d.processo_id || procDoContrato(doContrato[d.contrato_id]); if (id) docsDe[id] = (docsDe[id] || 0) + 1; });
    (gan || []).forEach((g) => {
      if (!g.processos) return;
      const e = (m[g.processo_id] = m[g.processo_id] || { id: g.processo_id, p: g.processos, itens: [] });
      e.itens.push(g);
    });
    // Processo com contrato ou documento, mas sem itens vencidos lançados, também ganha janela
    [...Object.keys(contratosDe), ...Object.keys(docsDe)].forEach((id) => {
      const p = !m[id] && (procs || []).find((x) => x.id === id);
      if (p) m[id] = { id, p, itens: [] };
    });
    return Object.values(m).map((c) => {
      const lancados = contratosDe[c.id] || [];
      const originais = lancados.filter((x) => !x.pai_id);
      // vigência = a maior entre os itens, o contrato e os aditivos; sem o número nos itens, vale o do contrato lançado
      const datas = [...c.itens, ...lancados].map((i) => i.vigencia_fim).filter(Boolean).sort();
      const numeros = (k, tipo) => { const l = un(k); return l.length ? l : [...new Set(originais.filter((x) => x.tipo === tipo).map((x) => x.numero || "s/ nº"))]; };
      const un = (k) => [...new Set(c.itens.map((i) => i[k]).filter(Boolean))];
      return {
        ...c,
        total: c.itens.length ? c.itens.reduce((a, i) => a + (Number(i.quantidade) || 0) * (Number(i.valor_unitario) || 0), 0) : lancados.reduce((a, x) => a + (Number(x.valor) || 0), 0),
        ata: numeros("ata_numero", "ata"), contrato: numeros("contrato_numero", "contrato"),
        docs: docsDe[c.id] || 0, aditivos: lancados.length - originais.length,
        numeros: lancados.map((x) => x.numero).filter(Boolean).join(" "),
        vigFim: datas.length ? datas[datas.length - 1] : null,
        // ano do contrato: início da vigência; sem ela, o da sessão
        ano: String((c.itens.length ? c.itens : originais).map((i) => i.vigencia_inicio).filter(Boolean).sort()[0] || c.p.data_sessao || "").slice(0, 4) || "Sem ano",
      };
    });
  }, [gan, lanc, procs]);

  const daEmpresa = grupos.filter((c) => emp === "todas" || (emp === "sem" ? !c.p.empresa_id : c.p.empresa_id === emp));
  // Situação de cada contrato: vencimento (pela maior vigência dos itens) e o que falta lançar
  const diasPara = (fim) => (fim ? Math.ceil((new Date(fim + "T23:59:59").getTime() - Date.now()) / 864e5) : null);
  const SITS = [
    { id: "todos", nome: "Em vigor", teste: (c) => { const d = diasPara(c.vigFim); return d == null || d >= 0; } },
    { id: "vencendo", nome: "⏰ Vencem em até 60 dias", teste: (c) => { const d = diasPara(c.vigFim); return d != null && d >= 0 && d <= 60; } },
    { id: "semata", nome: "📝 Sem ata/contrato", teste: (c) => SITS[0].teste(c) && !c.ata.length && !c.contrato.length },
    { id: "semvig", nome: "📝 Sem vigência", teste: (c) => !c.vigFim },
  ];
  const [sit, setSit] = useState(() => { try { const v = sessionStorage.getItem("lp-contratos-sit"); sessionStorage.removeItem("lp-contratos-sit"); return v || "todos"; } catch (e) { return "todos"; } });
  // Vencido sai sozinho de "Contratos" e passa para a sub-aba "Contratos vencidos" (e volta se for prorrogado)
  const vencidos = visao === "vencidos";
  const VENCIDOS = { teste: (c) => { const d = diasPara(c.vigFim); return d != null && d < 0; } };
  const sitAtual = vencidos ? VENCIDOS : SITS.find((s) => s.id === sit) || SITS[0];
  const [ano, setAno] = useState("todos");
  const daSit = daEmpresa.filter(sitAtual.teste);
  const anos = ordenarAnos(daSit.map((c) => c.ano));
  const anoSel = anos.includes(ano) ? ano : "todos";
  const lista = daSit.filter((c) => (anoSel === "todos" || c.ano === anoSel) && (!q || `${c.p.orgao} ${c.p.municipio} ${c.p.numero} ${c.p.objeto} ${c.ata.join(" ")} ${c.contrato.join(" ")} ${c.numeros}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => vencidos || sit === "vencendo" ? (vencidos ? (b.vigFim || "").localeCompare(a.vigFim || "") : (a.vigFim || "").localeCompare(b.vigFim || "")) : ((b.p.data_sessao || "") < (a.p.data_sessao || "") ? -1 : 1));
  // Os vencidos não entram nas somas (decisão do dono, 10/12/2026)
  const emVigor = daEmpresa.filter(SITS[0].teste);
  const totalGeral = emVigor.reduce((a, c) => a + c.total, 0);
  const itensGeral = emVigor.reduce((a, c) => a + c.itens.length, 0);

  if (sel) {
    const c = grupos.find((x) => x.id === sel);
    if (!c) { return <div className="stack"><button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => setSel(null)}><Icon name="left" size={15} />Contratos</button><div className="card empty">Carregando…</div></div>; }
    return (
      <div className="stack">
        <div className="top">
          <div>
            <button className="btn ghost sm" style={{ marginBottom: 8 }} onClick={() => setSel(null)}><Icon name="left" size={15} />Contratos</button>
            <h1>{c.p.orgao || "Contrato"}</h1>
            <p>{[c.p.municipio, c.p.numero && `Nº ${c.p.numero}`].filter(Boolean).join(" · ")}</p>
          </div>
          <button className="btn ghost" onClick={() => abrir(c.id)}>Abrir processo</button>
        </div>
        <div className="card"><div className="hint clamp2" style={{ color: "var(--ink-2)" }}>{c.p.objeto}</div>
          <div className="row-inline" style={{ marginTop: 8 }}><PortalTag k={c.p.portal} /><ResultadoTag id={c.p.resultado} /><span className="tag ok">{c.itens.length} item(ns) vencido(s)</span><span className="tag">Total {brl(c.total)}</span></div>
        </div>
        <DadosProcesso id={c.id} ctx={ctx} contrato={c} />
        <ContratosLancados ctx={ctx} processoId={c.id} processo={(procs || []).find((p) => p.id === c.id) || { id: c.id, ...c.p }} onMudou={recarregar} />
        {pode && (repasse
          ? <ItemRepassado ctx={ctx} processoId={c.id} titulo={[c.p.orgao, c.p.municipio, c.p.numero && `Nº ${c.p.numero}`].filter(Boolean).join(" · ")} jaTem={c.itens.map((g) => Number(g.numero))} fechar={() => setRepasse(false)} gravou={() => { setRepasse(false); carregarGanhos(); }} />
          : <button className="btn ghost" style={{ alignSelf: "flex-start" }} onClick={() => setRepasse(true)} title="Item que passou para a empresa pela desistência de outra, sem aditivo">➕ Item repassado (desistência de outra empresa)</button>)}
        {c.itens.length ? <ItensGanhos ctx={ctx} lista={c.itens} pode={pode} notify={notify} onMudou={carregarGanhos} unico abrir={abrir} />
          : <div className="card empty"><b>Nenhum item vencido lançado</b>Abra o processo e marque os itens que a empresa venceu: eles passam a aparecer aqui.</div>}
        {c.itens.length > 0 && ctx.perm && ctx.perm("custos") && !ctx.celular && <CustoEstoque ctx={ctx} onLigou={carregarGanhos} processoId={c.id} />}
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="top"><div><h1>Contratos</h1><p>{visao === "vencidos" ? "Contratos e atas com a vigência encerrada, separados por ano" : visao === "ofs" ? "Quantas ordens de fornecimento cada contrato gerou e quanto foi pedido" : "Cada janela é um contrato: itens ganhos, atas, aditivos e documentos do processo"}</p></div></div>
      <div className="seg" role="tablist" style={{ alignSelf: "flex-start" }}>
        <button role="tab" aria-selected={visao === "itens"} className={visao === "itens" ? "on" : ""} onClick={() => escolherVisao("itens")}>📄 Contratos</button>
        <button role="tab" aria-selected={visao === "vencidos"} className={visao === "vencidos" ? "on" : ""} onClick={() => escolherVisao("vencidos")}>⌛ Contratos vencidos</button>
        <button role="tab" aria-selected={visao === "ofs"} className={visao === "ofs" ? "on" : ""} onClick={() => escolherVisao("ofs")}>🚚 Ordens e notas</button>
      </div>
      {visao === "ofs" ? (gan === null ? <div className="card empty">Carregando…</div> : <OrdensContrato ctx={ctx} grupos={grupos.filter((c) => c.itens.length)} abrir={abrir} pode={pode} onMudou={carregarGanhos} />) : <>
      {vencidos ? (
      <div className="grid3">
        <div className="card kpi"><small>Contratos vencidos</small><b className="num">{daSit.length}</b><small>Guardados para consulta</small></div>
        <div className="card kpi"><small>Valor que já venceu</small><b className="num">{brl(daSit.reduce((a, c) => a + c.total, 0))}</b><small>Não entra na soma dos contratos</small></div>
        <div className="card kpi"><small>Vencidos nos últimos 90 dias</small><b className="num">{daSit.filter((c) => diasPara(c.vigFim) >= -90).length}</b><small>Confira se houve prorrogação</small></div>
      </div>
      ) : <>
      <div className="grid3">
        <div className="card kpi"><small>Contratos em vigor</small><b className="num">{emVigor.length}</b><small>Sem contar os vencidos ({daEmpresa.length - emVigor.length})</small></div>
        <div className="card kpi"><small>Itens ganhos</small><b className="num">{itensGeral}</b><small>Nos contratos em vigor</small></div>
        <div className="card kpi"><small>Valor total</small><b className="num">{brl(totalGeral)}</b><small>Só os contratos em vigor</small></div>
      </div>
      <div className="seg cats" role="tablist">
        {SITS.map((s) => { const n = daEmpresa.filter(s.teste).length; return (
          <button key={s.id} role="tab" aria-selected={sit === s.id} className={sit === s.id ? "on" : ""} onClick={() => setSit(s.id)}>{s.nome}{n ? <span className="cnt">{n}</span> : null}</button>
        ); })}
      </div>
      </>}
      <div className="row-inline" style={{ justifyContent: "space-between" }}>
        <span className="hint">{vencidos ? "O contrato vem para cá sozinho quando a vigência acaba. Se foi prorrogado, abra a janela, lance o aditivo com a nova data e ele volta para Contratos." : sit === "semata" || sit === "semvig" ? "Abra o contrato e preencha nº da ata/contrato e vigência em “Itens ganhos” (vale para todos os itens de uma vez)." : sit === "vencendo" ? "Do que vence primeiro para o último. Vigência = a maior entre os itens, o contrato e os aditivos." : "Clique num contrato para ver os itens, as atas, os aditivos e os documentos."}</span>
        <input className="input" style={{ maxWidth: 280 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar órgão, número, ata ou objeto" aria-label="Buscar contratos" />
      </div>
      <ContratosLancados key={visao} ctx={ctx} vencidos={vencidos} onMudou={recarregar} />
      {variasEmpresas && (
        <div className="chips">
          {[["todas", "Todas as empresas"], ...empresas.map((e) => [e.id, nomeCurto(e)]), ["sem", "Sem empresa"]].map(([k, l]) => (
            <button key={k} className={`chip${emp === k ? " on" : ""}`} onClick={() => setEmp(k)}>{l}</button>
          ))}
        </div>
      )}
      {anos.length > 0 && (
        <div className="chips" role="group" aria-label="Ano">
          {["todos", ...anos].map((a) => <button key={a} className={`chip${anoSel === a ? " on" : ""}`} aria-pressed={anoSel === a} onClick={() => setAno(a)}>{a === "todos" ? "Todos os anos" : a} <span className="cnt">{a === "todos" ? daSit.length : daSit.filter((c) => c.ano === a).length}</span></button>)}
        </div>
      )}
      {gan === null ? <div className="card empty">Carregando…</div> : !lista.length ? (
        <div className="card empty">{q ? <b>Nada encontrado nesta busca</b> : vencidos ? <b>Nenhum contrato vencido</b> : <><b>Nenhum contrato aqui</b>Quando a empresa vencer itens de um processo, ele aparece aqui sozinho.</>}</div>
      ) : (
        ordenarAnos(lista.map((c) => c.ano)).map((a) => { const doAno = lista.filter((c) => c.ano === a); return (
        <React.Fragment key={a}>
        <div className="row-inline" style={{ gap: 10, alignItems: "baseline" }}><h2 style={{ margin: 0 }}>{a}</h2><span className="hint">{doAno.length} contrato(s) · {brl(doAno.reduce((s, c) => s + c.total, 0))}</span></div>
        <div className="pgrid">
          {doAno.map((c) => {
            const marcas = [...new Set(c.itens.map((i) => i.marca).filter(Boolean))];
            return (
              <div key={c.id} className="pcard" role="button" tabIndex={0} onClick={() => setSel(c.id)} onKeyDown={(e) => e.key === "Enter" && setSel(c.id)}>
                <div className="ptop"><div style={{ minWidth: 0 }}><div className="porg">{c.p.orgao || "Órgão"}</div><div className="hint">{[c.p.municipio, c.p.numero && `Nº ${c.p.numero}`].filter(Boolean).join(" · ")}</div></div></div>
                <div className="hint clamp2" style={{ color: "var(--ink-2)" }}>{c.p.objeto}</div>
                <div className="row-inline">{c.itens.length ? <span className="tag ok">🏆 {c.itens.length} item(ns)</span> : <span className="tag">Itens não lançados</span>}<ResultadoTag id={c.p.resultado} /><PortalTag k={c.p.portal} />{variasEmpresas && <span className="tag">{c.p.empresa_id ? nomeCurto(empDe(c.p.empresa_id)) : "Sem empresa"}</span>}</div>
                <div className="acomp">
                  <div className="row-inline" style={{ gap: 6 }}>
                    <span className="tag">Total {brl(c.total)}</span>
                    {c.ata.length > 0 && <span className="tag">Ata {c.ata.join(", ")}</span>}
                    {c.contrato.length > 0 && <span className="tag">Contrato {c.contrato.join(", ")}</span>}
                    {c.aditivos > 0 && <span className="tag">{c.aditivos} aditivo(s)</span>}
                    {c.docs > 0 ? <span className="tag ok">📎 {c.docs} documento(s)</span> : lanc.pronto && <span className="tag" style={{ color: "var(--amber)" }}>Sem documento</span>}
                  </div>
                  {marcas.length > 0 && <div className="pedido clamp2"><b>Marcas:</b> {marcas.slice(0, 6).join(", ")}{marcas.length > 6 ? "…" : ""}</div>}
                </div>
                <div className="estado">
                  {c.vigFim ? <>Vigência até <b>{fmtData(c.vigFim + "T12:00:00")}</b>{(() => { const d = diasPara(c.vigFim); return d < 0 ? <span className="hint"> · vencida</span> : d <= 60 ? <b style={{ color: "var(--red)" }}> · vence em {d} dia(s)</b> : null; })()}</> : <span style={{ color: "var(--amber)" }}>Vigência não informada</span>}
                  {!c.ata.length && !c.contrato.length && <div className="hint" style={{ color: "var(--amber)" }}>Ata/contrato não lançado</div>}
                  {c.p.data_sessao && <div className="hint">Sessão {fmtDH(c.p.data_sessao)}</div>}
                </div>
                <div className="row-inline"><span className="hint">Responsável: {nomeDe(c.p.responsavel)}</span></div>
              </div>
            );
          })}
        </div>
        </React.Fragment>
        ); })
      )}
      </>}
    </div>
  );
}

/* Informações básicas do processo, dentro do contrato (Contratos → abrir um contrato) */
function DadosProcesso({ id, ctx, contrato }) {
  const [p, setP] = useState(null);
  useEffect(() => {
    sb.from("processos").select("orgao,municipio,numero,numero_processo,modalidade,srp,objeto,portal,link_origem,cnpj,ano,seq,controle_pncp,data_sessao,situacao_portal,situacao_pncp,valor_estimado,valor_homologado,empresa_id,responsavel,etapa,resultado,created_at")
      .eq("id", id).maybeSingle().then(({ data }) => setP(data || {}));
  }, [id]);
  if (!p) return <div className="card empty">Carregando os dados do processo…</div>;
  const emp = (ctx.empresas || []).find((e) => e.id === p.empresa_id);
  const resp = (ctx.equipe || []).find((x) => x.email === p.responsavel);
  const pncp = p.cnpj ? `https://pncp.gov.br/app/editais/${p.cnpj}/${p.ano}/${p.seq}` : null;
  const F = ({ t, v }) => <div className="fact"><small>{t}</small><b>{v == null || v === "" ? "—" : v}</b></div>;
  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="card-h" style={{ marginBottom: 0 }}><h2>📋 Dados do processo</h2>
        <div className="row-inline" style={{ gap: 8 }}>
          {p.link_origem && <a className="btn ghost sm" href={p.link_origem} target="_blank" rel="noopener noreferrer"><Icon name="ext" size={14} />Abrir no portal</a>}
          {pncp && <a className="btn ghost sm" href={pncp} target="_blank" rel="noopener noreferrer"><Icon name="ext" size={14} />Ver no PNCP</a>}
        </div>
      </div>
      <div className="facts">
        <F t="Órgão" v={[p.orgao, p.municipio].filter(Boolean).join(" · ")} />
        <F t="Modalidade e nº" v={[p.modalidade, p.numero && `Nº ${p.numero}`].filter(Boolean).join(" · ")} />
        <F t="Nº do processo licitatório" v={p.numero_processo} />
        <F t="Registro de preços" v={p.srp == null ? null : p.srp ? "Sim" : "Não"} />
        <F t="Portal" v={portal(p.portal).nome} />
        <F t="Sessão" v={p.data_sessao ? fmtDH(p.data_sessao) : null} />
        <F t="Situação" v={p.situacao_portal || p.situacao_pncp} />
        <F t="Etapa / resultado" v={[etapa(p.etapa).nome, resultado(p.resultado) && resultado(p.resultado).nome].filter(Boolean).join(" · ")} />
        <F t="Valor estimado" v={Number(p.valor_estimado) > 0 ? brl(p.valor_estimado) : "Sigiloso ou não informado"} />
        <F t="Valor homologado (processo)" v={Number(p.valor_homologado) > 0 ? brl(p.valor_homologado) : null} />
        <F t="Valor vencido pela empresa" v={brl(contrato.total)} />
        <F t="Empresa" v={emp ? nomeCurto(emp) : null} />
        <F t="Responsável" v={resp ? resp.nome || resp.email : null} />
        <F t="Ata / contrato" v={[contrato.ata.length ? `Ata ${contrato.ata.join(", ")}` : null, contrato.contrato.length ? `Contrato ${contrato.contrato.join(", ")}` : null].filter(Boolean).join(" · ") || "Não lançado"} />
        <F t="Vigência até" v={contrato.vigFim ? fmtData(contrato.vigFim + "T12:00:00") : "Não informada"} />
        <F t="Controle PNCP" v={p.controle_pncp} />
      </div>
      {p.objeto && <div><small className="hint">Objeto</small><div style={{ color: "var(--ink-2)" }}>{p.objeto}</div></div>}
    </div>
  );
}

/* Portais do cadastro. "auto" = o robô entra com o login da empresa e puxa "Seus Processos". */
const PORTAIS_CADASTRO = [
  { k: "pcp", auto: true, id: "o número que fica no fim do link do processo (ex.: …/pe-39-2026-345678 → 345678)", nota: "Informe o ID do processo no Portal de Compras Públicas (ou cole o link). O robô acha o processo no PNCP e acompanha o chat, os lances e os documentos." },
  { k: "licitar", id: "o “ID” que aparece no topo da página do processo (ex.: 117160)", nota: "O Licitar Digital bloqueia acesso automático com login, então informe o ID do processo (aparece em “ID:” na página dele) ou cole o link. O robô acha o processo no PNCP e acompanha por lá." },
  { k: "comprasgov", semData: true, id: "o número de 17 dígitos que aparece no link, depois de “compra=”", nota: "Cole o link do processo no Compras.gov.br ou informe o número da compra: o LicitaPro acha na hora. Também aceita o número de controle do PNCP." },
  { k: "bll", nota: "A BLL embaralha o número do processo no link, então para a BLL cole o link do processo no PNCP ou o número de controle (aparece na página do processo no portal)." },
  { k: "licitacoes-e", id: "o número da licitação (Nº Licitação)", nota: "Informe o número da licitação no Licitações-e, o link do processo ou o número de controle do PNCP." },
  { k: "outro", nota: "Cole o link do processo no PNCP (pncp.gov.br/app/editais/…) ou o número de controle do PNCP." },
];

function NovoProcesso({ ctx, onClose }) {
  const ativas = ctx.empresas.filter((x) => x.ativa);
  const [empId, setEmpId] = useState(ativas.length === 1 ? ativas[0].id : "");
  const [passo, setPasso] = useState("portal"); // portal → auto | link
  const [portalSel, setPortalSel] = useState(null);
  const [acessos, setAcessos] = useState(null);
  const [v, setV] = useState("");
  const [fav, setFav] = useState(true);
  const [dataPub, setDataPub] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState(null);

  useEffect(() => { sb.rpc("acessos_status").then(({ data }) => setAcessos(data || [])); }, []);
  const acessoDe = (portalK) => (acessos || []).find((a) => a.portal === portalK && a.tem_senha && (!empId || a.empresa_id === empId));

  const puxar = async () => {
    setBusy(true); setErr(""); setRes(null);
    try {
      const r = await chamarRobo({ acao: "sincronizar", portal: "pcp", empresa_id: empId || null }, "licita-sinc");
      setRes(r.resultados || []);
      ctx.carregar();
    } catch (e2) { setErr(errMsg(e2)); }
    setBusy(false);
  };
  const escolher = (p) => {
    if (ativas.length > 1 && !empId) return setErr("Escolha primeiro a empresa.");
    setErr(""); setPortalSel(p);
    if (p.auto && acessoDe(p.k)) { setPasso("auto"); puxar(); } else setPasso("link");
  };
  const cadastrarLink = async (e) => {
    e.preventDefault();
    if (!v.trim()) return setErr(portalSel && portalSel.id ? "Informe o ID do processo no portal (ou cole o link)." : "Cole o link ou o número do processo.");
    setBusy(true); setErr("");
    try {
      const r = await chamarRobo({ acao: "cadastrar", entrada: v.trim(), empresa_id: empId || null, portal: portalSel ? portalSel.k : null, data: dataPub || null, favorito: fav });
      if (fav && !r.favorito) {
        const { data: pr } = await sb.from("processos").select("etapa").eq("id", r.id).maybeSingle();
        await sb.from("processos").update({ favorito: true, ...(pr && pr.etapa === "analise" ? { etapa: "participar" } : {}) }).eq("id", r.id);
      }
      ctx.notify(r.existente ? "Esse processo já estava cadastrado" : fav ? "⭐ Processo cadastrado como “Vamos participar”." : "Processo cadastrado. O robô já está acompanhando.");
      ctx.carregar(); onClose(); ctx.abrir(r.id);
    } catch (e2) { setErr(errMsg(e2)); }
    setBusy(false);
  };
  const empNome = (id) => nomeCurto(ctx.empresas.find((x) => x.id === id));
  const ac = portalSel ? acessoDe(portalSel.k) : null;

  return (
    <div className="sheet-bg" onClick={busy ? undefined : onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Acompanhar processos">
        <div className="sheet-h">
          <h2>{passo === "portal" ? "Acompanhar processos" : portal(portalSel.k).nome}</h2>
          <button type="button" className="iconbtn" onClick={onClose} disabled={busy} aria-label="Fechar"><Icon name="x" size={18} /></button>
        </div>

        {passo === "portal" && (
          <>
            {ativas.length > 1 && (
              <div className="field"><label htmlFor="np-emp">Empresa</label>
                <select id="np-emp" className="input" value={empId} onChange={(e) => setEmpId(e.target.value)}>
                  <option value="">Escolha…</option>
                  {ativas.map((x) => <option key={x.id} value={x.id}>{x.nome} · {fmtCnpj(x.cnpj)}</option>)}
                </select></div>
            )}
            <p className="hint" style={{ margin: 0 }}>Em qual portal está o processo?</p>
            <div className="portais">
              {PORTAIS_CADASTRO.map((p) => {
                const auto = p.auto && acessoDe(p.k);
                return (
                  <button key={p.k} type="button" className="portal-op" onClick={() => escolher(p)} disabled={acessos === null && p.auto}>
                    <span className="row-inline" style={{ gap: 6 }}><i className="pdot" style={{ background: portal(p.k).cor }} /><b>{portal(p.k).nome}</b></span>
                    <small>{auto ? "⚡ Puxa sozinho o “Acesso Rápido” (propostas enviadas)" : p.auto ? "Cadastre o login em Ajustes para puxar sozinho" : "Pelo link do processo"}</small>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {passo === "auto" && (
          <div className="stack" style={{ gap: 12 }}>
            {busy && (
              <div className="banner info"><span className="spin" /><span>Entrando no portal com o login <b>{ac ? ac.usuario : ""}</b>{empId ? ` (${empNome(empId)})` : ""} lendo o “Acesso Rápido” e conferindo, sala por sala, os itens com proposta enviada… leva até 1 minuto.</span></div>
            )}
            {res && res.map((r, i) => (
              <div key={i} className="stack" style={{ gap: 8 }}>
                {r.erro ? <div className="banner warn"><span>⚠ {r.erro}</span></div> : (
                  <>
                    <div className="banner info"><span>
                      {r.novos.length ? <><b>{r.novos.length} processo(s) novo(s)</b> cadastrado(s) e já em acompanhamento.</> : <b>Nenhum processo novo.</b>}
                      {" "}{r.ja} já estava(m) no LicitaPro.
                      {r.aviso ? ` ${r.aviso}` : ""}
                    </span></div>
                    {(r.semProposta || []).length > 0 && (
                      <div className="hint">Ficaram de fora por <b>não terem nenhum item com proposta deste login</b> (aba “Itens com proposta enviada” da sala): {r.semProposta.join("; ")}.{(r.removidos || []).length ? ` Removidos do LicitaPro: ${r.removidos.join("; ")}.` : ""}</div>
                    )}
                    {(r.naoConferidos || []).length > 0 && (
                      <div className="hint">Não deu para abrir a sala agora (ex.: suspenso): {r.naoConferidos.join("; ")}. O robô confere de novo na próxima rodada.</div>
                    )}
                    {r.novos.length > 0 && (
                      <div className="list">
                        {r.novos.map((n) => (
                          <div key={n.id} className="lrow click" role="button" tabIndex={0} onClick={() => { onClose(); ctx.abrir(n.id); }} onKeyDown={(e) => e.key === "Enter" && (onClose(), ctx.abrir(n.id))}>
                            <div className="lmain"><span className="lt">{n.orgao || "Processo"}</span><span className="ls">{n.numero ? `Nº ${n.numero} · ` : ""}Sessão {fmtDH(n.data_sessao)}</span></div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            ))}
            {err && <p className="err">{err}</p>}
            {!busy && (
              <div className="row-inline">
                <button type="button" className="btn" onClick={onClose}>Pronto</button>
                <button type="button" className="btn ghost" onClick={puxar}><Icon name="refresh" size={15} />Puxar de novo</button>
                <button type="button" className="linkbtn" onClick={() => { setErr(""); setPasso("link"); }}>Não encontrou um processo? Informe o ID dele</button>
              </div>
            )}
            <p className="hint" style={{ margin: 0 }}>O robô também puxa sozinho, todo dia às 6h40 e às 19h40. Ele só lê: não envia proposta, lance nem mensagem.</p>
          </div>
        )}

        {passo === "link" && (
          <form className="stack" style={{ gap: 12 }} onSubmit={cadastrarLink} noValidate>
            {portalSel.auto && !ac && (
              <div className="banner warn"><span>Para puxar sozinho os processos do Portal de Compras Públicas, cadastre o login da empresa em <b>Ajustes → Empresas e acessos</b>. Por enquanto, dá para cadastrar pelo link.</span></div>
            )}
            {portalSel.nota && <p className="hint" style={{ margin: 0 }}>{portalSel.nota}</p>}
            <div className="field">
              <label htmlFor="np-link">{portalSel.id ? "ID do processo no portal (ou o link)" : "Link ou número do processo"}</label>
              {portalSel.id
                ? <input id="np-link" className="input num" value={v} onChange={(e) => setV(e.target.value)} placeholder={portalSel.k === "licitar" ? "Ex.: 117160" : portalSel.k === "pcp" ? "Ex.: 345678 ou o link do processo" : "Número ou link"} autoComplete="off" />
                : <textarea id="np-link" className="input" rows={3} value={v} onChange={(e) => setV(e.target.value)} placeholder="https://pncp.gov.br/app/editais/…" />}
              {portalSel.id && <small className="hint">É {portalSel.id}.</small>}
            </div>
            {portalSel.id && !portalSel.semData && (
              <div className="field">
                <label htmlFor="np-data">Publicado em <span style={{ fontWeight: 400, color: "var(--muted)" }}>(opcional, ajuda a achar mais rápido)</span></label>
                <input id="np-data" className="input" type="date" value={dataPub} onChange={(e) => setDataPub(e.target.value)} style={{ maxWidth: 200 }} />
              </div>
            )}
            <label className="toggle" style={{ whiteSpace: "normal" }}><input type="checkbox" checked={fav} onChange={(e) => setFav(e.target.checked)} />⭐ Vamos participar (ainda não enviamos a proposta)</label>
            {err && <p className="err">{err}</p>}
            <div className="row-inline">
              <button className="btn" disabled={busy}>{busy ? <><span className="spin" />Buscando o processo… {portalSel.semData ? "" : "(pelo ID pode levar até 1 minuto)"}</> : "Cadastrar e acompanhar"}</button>
              <button type="button" className="btn ghost" disabled={busy} onClick={() => { setErr(""); setPasso("portal"); }}>Voltar</button>
            </div>
          </form>
        )}
        {passo === "portal" && err && <p className="err">{err}</p>}
      </div>
    </div>
  );
}

/* ============================================================
   Detalhe do processo
   ============================================================ */
/* Compras.gov.br: o LicitaPro lê só os dados públicos (a sala tem captcha). Estes dois passos são feitos pela equipe. */
const GOV_PASSOS = [
  { k: "minimo", nome: "Valor final mínimo cadastrado na proposta", dica: "Ao cadastrar a proposta no Compras.gov.br, procure o campo de valor final mínimo: com ele, o próprio portal envia os lances até o seu limite. Se o campo não aparecer, os lances são dados pela equipe." },
  { k: "app", nome: "Notificações do processo ligadas no aplicativo", dica: "No aplicativo Compras.gov.br (Android ou iPhone), favorite o processo e ligue as notificações. As mensagens do pregoeiro chegam por lá, não pelo LicitaPro." },
];
function ComprasGovLembretes({ p, pode, salvar }) {
  const [busy, setBusy] = useState(false);
  const marc = p.checklist || {};
  const faltam = GOV_PASSOS.filter((x) => !marc[x.k]).length;
  const depois = p.data_sessao && Date.parse(p.data_sessao) < Date.now();
  if (p.etapa === "concluido" || (depois && !faltam)) return null;
  const marcar = async (k, sim) => {
    setBusy(true);
    await salvar({ checklist: { ...marc, [k]: sim } }, sim ? "Marcado como feito" : "Desmarcado");
    setBusy(false);
  };
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <b>{faltam ? `⚠ Antes da sessão no Compras.gov.br: ${faltam === 1 ? "falta 1 passo" : `faltam ${faltam} passos`}` : "✓ Pronto para a sessão no Compras.gov.br"}</b>
      {GOV_PASSOS.map((x) => (
        <div key={x.k}>
          <label className="toggle" style={{ whiteSpace: "normal" }}><input type="checkbox" checked={!!marc[x.k]} disabled={!pode || busy} onChange={(e) => marcar(x.k, e.target.checked)} />{x.nome}</label>
          {!marc[x.k] && <div className="hint">{x.dica}</div>}
        </div>
      ))}
      <p className="hint" style={{ margin: 0 }}>O LicitaPro avisa suspensão, mudança de data, documentos e resultado. Mensagens do pregoeiro, só pelo aplicativo ou pelo portal.</p>
    </div>
  );
}

function Processo({ id, ctx, onBack, abaInicial }) {
  const { pode, email, equipe, notify } = ctx;
  // Itens, cotação, edital e proposta: quem altera Proposta também altera aqui; itens ganhos: também quem altera Contratos
  const podeProp = !ctx.celular && (ctx.alt("proposta") || ctx.alt("processos"));
  const podeGanhos = !ctx.celular && (ctx.alt("processos") || ctx.alt("contratos"));
  const ctxProp = { ...ctx, pode: podeProp };
  const [p, setP] = useState(null);
  const pRef = useRef(null);
  pRef.current = p;
  const [movs, setMovs] = useState([]);
  const [itens, setItens] = useState([]);
  const [aba, setAba] = useState(abaInicial || "mov");
  const [filtroMov, setFiltroMov] = useState("todas");
  const [soMeus, setSoMeus] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const [nota, setNota] = useState("");
  const [vistoAntes, setVistoAntes] = useState(null);
  const [pedidos, setPedidos] = useState([]);
  const [ganhos, setGanhos] = useState([]);
  const [soNossos, setSoNossos] = useState(true);
  const [err, setErr] = useState("");

  const carregar = useCallback(async () => {
    const [a, b, c, d, g] = await Promise.all([
      sb.from("processos").select("*").eq("id", id).maybeSingle(),
      sb.from("movimentacoes").select("*").eq("processo_id", id).order("ocorrido_em", { ascending: false }).limit(400),
      sb.from("itens").select("*").eq("processo_id", id).order("numero"),
      sb.rpc("pedidos_sala", { p_id: id, p_dias: 180 }),
      sb.from("itens_ganhos").select("*").eq("processo_id", id).order("numero"),
    ]);
    if (a.error || !a.data) { setErr(a.error ? errMsg(a.error) : "Processo não encontrado."); return; }
    setP(a.data); setMovs(b.data || []); setItens(c.data || []); setPedidos(d.data || []); setGanhos(g.data || []);
    if (c.data && c.data.some((i) => i.participar)) setSoMeus((s) => s || false);
  }, [id]);

  useEffect(() => {
    // Marca como lido com o relógio do servidor e só depois atualiza os contadores
    // (antes o contador recarregava antes de gravar e a bolinha ficava presa).
    const marcar = () => sb.rpc("marcar_visto", { p_ids: [id] }).then(() => (ctx.carregarVistas || ctx.carregar)());
    (async () => {
      const { data } = await sb.from("vistos").select("visto_em").eq("email", email).eq("processo_id", id).maybeSingle();
      setVistoAntes(data ? data.visto_em : "1970-01-01T00:00:00Z");
      await marcar();
    })();
    carregar();
    let t = null, t2 = null;
    // Aviso do próprio processo: só busca de novo se mudou algo além da hora da conferência
    const mudouP = (payload) => {
      const n = (payload && payload.new) || {};
      const atual = pRef.current;
      if (atual && !procMudou(atual, n, Object.keys(n).filter((k) => !/_em$|^updated_at$|^licitar_chat_n$/.test(k)))) return;
      clearTimeout(t2); t2 = setTimeout(carregar, 1200);
    };
    const ch = sb.channel(`proc-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "movimentacoes", filter: `processo_id=eq.${id}` }, () => { clearTimeout(t2); t2 = setTimeout(carregar, 1200); clearTimeout(t); t = setTimeout(marcar, 1500); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "processos", filter: `id=eq.${id}` }, mudouP)
      .subscribe();
    return () => {
      clearTimeout(t); clearTimeout(t2);
      sb.removeChannel(ch);
      marcar();
    };
  }, [id]);

  // Em processos já abertos, começa pelo que estão pedindo para nós.
  const abaEscolhida = useRef(!!abaInicial); // veio de uma etapa com aba definida: respeita
  useEffect(() => {
    if (abaEscolhida.current || !p) return;
    abaEscolhida.current = true;
    if (ACOMPANHANDO.includes(p.etapa) && pedidos.some((x) => x.para_nos)) setAba("pedidos");
  }, [p, pedidos]);

  const salvar = async (patch, msg) => {
    const { error } = await sb.from("processos").update(patch).eq("id", id);
    if (error) return notify(errMsg(error));
    setP((x) => ({ ...x, ...patch })); notify(msg);
  };
  // Item ganho marcado à mão (quando o robô não pegou, ex.: Licitar Digital ou resultado fora do chat)
  const marcarGanho = async (it, sim) => {
    if (sim) {
      const { error } = await sb.from("itens_ganhos").insert({ processo_id: id, item_id: it.id, empresa_id: p.empresa_id, numero: it.numero, descricao: it.descricao, unidade: it.unidade, quantidade: it.quantidade, valor_unitario: it.resultado_valor ?? (it.nosso_arremata ? it.arrematante_lance : null) ?? it.nosso_lance ?? it.preco_unit ?? null, marca: it.marca, origem: "manual" });
      if (error) return notify(/duplicate/i.test(error.message) ? "Esse item já está nos itens ganhos" : errMsg(error));
      notify(`🏆 Item ${it.numero} marcado como ganho`);
    } else {
      const { error } = await sb.from("itens_ganhos").delete().eq("processo_id", id).eq("numero", it.numero);
      if (error) return notify(errMsg(error));
      notify(`Item ${it.numero} retirado dos itens ganhos`);
    }
    carregar();
  };
  const verificar = async () => {
    setVerificando(true);
    try { const r = await chamarRobo({ acao: "verificar", id }); notify(r.novas ? `${r.novas} movimentação(ões) registradas` : "Nada novo desde a última verificação"); await carregar(); }
    catch (e) { notify(errMsg(e)); }
    setVerificando(false);
  };
  const anotar = async (e) => {
    e.preventDefault();
    const t = nota.trim(); if (!t) return;
    const { error } = await sb.from("movimentacoes").insert({ processo_id: id, fonte: "equipe", tipo: "nota", titulo: t.length > 120 ? t.slice(0, 117) + "…" : t, detalhe: t.length > 120 ? t : null, autor: email, ocorrido_em: new Date().toISOString() });
    if (error) return notify(errMsg(error));
    setNota(""); carregar();
  };
  const apagarNota = async (m) => { const { error } = await sb.from("movimentacoes").delete().eq("id", m.id); if (error) return notify(errMsg(error)); carregar(); };
  const excluir = async () => { const { error } = await sb.from("processos").delete().eq("id", id); if (error) return notify(errMsg(error)); notify("Processo removido do acompanhamento"); onBack(); };

  if (err) return <div className="stack"><button className="back" onClick={onBack}><Icon name="left" size={18} />Voltar</button><div className="card empty"><b>Não foi possível abrir</b>{err}</div></div>;
  if (!p) return <div className="card empty">Abrindo o processo…</div>;

  const nomeDe = (e) => (equipe.find((x) => x.email === e) || {}).nome || (e ? e.split("@")[0] : "");
  const filtradas = movs.filter((m) => filtroMov === "todas" ? true : filtroMov === "importantes" ? m.importante : filtroMov === "chat" ? m.tipo === "chat" : filtroMov === "docs" ? m.tipo === "documento" : m.fonte === "equipe");
  const meus = itens.filter((i) => i.participar);
  const pncpLink = p.cnpj ? `https://pncp.gov.br/app/editais/${p.cnpj}/${p.ano}/${p.seq}` : null;

  let ultimoDia = "";
  return (
    <div className="stack">
      <div>
        <button className="back" onClick={onBack}><Icon name="left" size={18} />Voltar</button>
        <div className="phead">
          <div className="row-inline">
            <PortalTag k={p.portal} /><EtapaTag id={p.etapa} /><ResultadoTag id={p.resultado} />{p.modalidade && <span className="tag">{p.modalidade}</span>}
            {pode ? (
              <button type="button" className={`btn sm ${p.favorito ? "" : "ghost"}`} onClick={() => salvar(p.favorito ? { favorito: false } : { favorito: true, ...(p.etapa === "analise" ? { etapa: "participar" } : {}) }, p.favorito ? "Removido de “Vamos participar”" : "⭐ Marcado como “Vamos participar”")}>
                {p.favorito ? "⭐ Vamos participar" : "☆ Marcar: vamos participar"}
              </button>
            ) : p.favorito && <span className="tag fav">⭐ Vamos participar</span>}
          </div>
          <h1>{p.orgao}{p.numero ? ` · Nº ${p.numero}` : ""}</h1>
          <div className="hint clamp3" style={{ color: "var(--ink-2)", fontSize: 13.5 }}>{p.objeto}</div>
        </div>
      </div>

      {p.erro && <div className="banner warn">⚠ Última verificação: {p.erro}</div>}

      <div className="card stack" style={{ gap: 12 }}>
        <div className="facts">
          <div className="fact"><small>Sessão</small><b>{fmtDH(p.data_sessao)}</b><div className="hint">{p.data_sessao ? falta(p.data_sessao) : ""}</div></div>
          <div className="fact"><small>Situação</small><b>{p.situacao_portal || p.situacao_pncp || "—"}</b>{p.situacao_portal && p.situacao_pncp && <div className="hint">PNCP: {p.situacao_pncp}</div>}</div>
          <div className="fact"><small>Prazo de impugnação</small><b>{fmtDH(p.prazo_impugnacao)}</b></div>
          <div className="fact"><small>Valor estimado</small><b>{Number(p.valor_estimado) > 0 ? brl(p.valor_estimado) : "Sigiloso ou não informado"}</b>{Number(p.valor_homologado) > 0 && <div className="hint">Homologado: {brl(p.valor_homologado)}</div>}</div>
        </div>
        <div className="fgrid">
          <div className="field"><label htmlFor="pe-etapa">Etapa</label>
            <select id="pe-etapa" className="input" value={p.etapa} disabled={!pode} onChange={(e) => {
              const v = e.target.value;
              // Ata, empenho e concluído são marcados pela equipe e o robô não mexe neles; nas outras, a equipe assume a etapa.
              if (["ata", "execucao", "concluido"].includes(v)) salvar({ etapa: v, etapa_motivo: null }, `Etapa: ${etapa(v).nome}`);
              else salvar({ etapa: v, etapa_auto: false, etapa_motivo: null }, `Etapa: ${etapa(v).nome}. O robô não muda mais a etapa deste processo.`);
            }}>
              {[...new Set(ETAPAS.map((x) => x.grupo))].map((g) => (
                <optgroup key={g} label={g}>{ETAPAS.filter((x) => x.grupo === g).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</optgroup>
              ))}
            </select>
            <span className="hint" style={{ marginTop: 4 }}>
              {["ata", "execucao", "concluido"].includes(p.etapa) ? <>✋ Marcada pela equipe.</>
                : p.etapa_auto !== false
                ? <>⚙ Automática{p.etapa_motivo ? `: ${p.etapa_motivo}` : " — muda sozinha conforme o andamento no portal."}</>
                : <>✋ Definida pela equipe.{pode && <> <button type="button" className="linkbtn" style={{ fontSize: 12 }} onClick={() => salvar({ etapa_auto: true }, "Etapa automática ligada")}>Voltar a ser automática</button></>}</>}
            </span></div>
          <div className="field"><label htmlFor="pe-res">Resultado</label>
            <select id="pe-res" className="input" value={p.resultado || ""} disabled={!pode} onChange={(e) => salvar({ resultado: e.target.value || null, resultado_auto: false, resultado_motivo: null }, e.target.value ? `Resultado: ${resultado(e.target.value).nome}` : "Resultado em aberto")}>
              <option value="">Em aberto</option>
              {RESULTADOS.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
            <span className="hint" style={{ marginTop: 4 }}>
              {p.resultado_auto !== false
                ? <>⚙ Automático{p.resultado_motivo ? `: ${p.resultado_motivo}` : " — preenchido quando o portal ou o PNCP declarar o vencedor."}</>
                : <>✋ Definido pela equipe.{pode && <> <button type="button" className="linkbtn" style={{ fontSize: 12 }} onClick={() => salvar({ resultado_auto: true }, "Resultado automático ligado")}>Voltar a ser automático</button></>}</>}
            </span></div>
          <div className="field"><label htmlFor="pe-resp">Responsável</label>
            <select id="pe-resp" className="input" value={p.responsavel || ""} disabled={!pode} onChange={(e) => salvar({ responsavel: e.target.value || null }, "Responsável atualizado")}>
              <option value="">Ninguém</option>
              {equipe.filter((x) => x.ativo).map((x) => <option key={x.email} value={x.email}>{x.nome || x.email}</option>)}
            </select></div>
          <div className="field"><label htmlFor="pe-emp">Empresa participante</label>
            <select id="pe-emp" className="input" value={p.empresa_id || ""} disabled={!pode} onChange={(e) => salvar({ empresa_id: e.target.value || null }, "Empresa atualizada")}>
              <option value="">Nenhuma marcada</option>
              {ctx.empresas.filter((x) => x.ativa || x.id === p.empresa_id).map((x) => <option key={x.id} value={x.id}>{nomeCurto(x)} · {fmtCnpj(x.cnpj)}</option>)}
            </select></div>
        </div>
        {ctx.celular && <p className="hint">No celular o processo fica só para acompanhar. Etapa, empresa, itens e anotações são editados pelo computador.</p>}
        <div className="row-inline">
          <button className="btn ghost sm" onClick={verificar} disabled={verificando}>{verificando ? <span className="spin" /> : <Icon name="refresh" size={15} />}Verificar agora</button>
          {p.link_origem && <a className="btn ghost sm" href={p.link_origem} target="_blank" rel="noopener noreferrer"><Icon name="ext" size={14} />Abrir no portal</a>}
          {pncpLink && <a className="btn ghost sm" href={pncpLink} target="_blank" rel="noopener noreferrer"><Icon name="ext" size={14} />Ver no PNCP</a>}
          <span className="hint" style={{ marginLeft: "auto" }}>{p.ultima_verificacao ? `Verificado ${falta(p.ultima_verificacao)} · próxima ${falta(p.proxima_verificacao)}` : "Aguardando a primeira verificação"}</span>
        </div>
        {p.portal === "licitar" && <p className="hint">No Licitar Digital, o robô acompanha pelo PNCP: situação, itens, documentos e resultados. O chat da sessão fica só no portal.</p>}
      </div>

      {p.portal === "comprasgov" && <ComprasGovLembretes p={p} pode={pode} salvar={salvar} />}

      <div className="seg" role="tablist" style={{ alignSelf: "flex-start" }}>
        <button role="tab" aria-selected={aba === "mov"} className={aba === "mov" ? "on" : ""} onClick={() => setAba("mov")}>Movimentações ({movs.filter((m) => !m.historico).length})</button>
        <button role="tab" aria-selected={aba === "pedidos"} className={aba === "pedidos" ? "on" : ""} onClick={() => setAba("pedidos")}>O que estão pedindo{pedidos.filter((x) => x.para_nos).length ? ` (${pedidos.filter((x) => x.para_nos).length} p/ nós)` : ""}</button>
        <button role="tab" aria-selected={aba === "itens"} className={aba === "itens" ? "on" : ""} onClick={() => setAba("itens")}>Itens ({itens.length}){meus.length ? ` · ${meus.length} nossos` : ""}</button>
        <button role="tab" aria-selected={aba === "edital"} className={aba === "edital" ? "on" : ""} onClick={() => setAba("edital")}>📑 Edital{p.documentos_lidos_em ? " ✓" : ""}</button>
        {!ctx.celular && (itens.length > 0 || ganhos.length > 0) && <button role="tab" aria-selected={aba === "proposta"} className={aba === "proposta" ? "on" : ""} onClick={() => setAba("proposta")}>📝 Proposta{itens.some((i) => i.preco_unit != null) ? ` (${itens.filter((i) => i.preco_unit != null).length})` : ""}</button>}
        <button role="tab" aria-selected={aba === "ganhos"} className={aba === "ganhos" ? "on" : ""} onClick={() => setAba("ganhos")}>🏆 Itens ganhos{ganhos.length ? ` (${ganhos.length})` : ""}</button>
      </div>

      {aba === "pedidos" && (
        <div className="card">
          <div className="card-h">
            <h2>O que estão pedindo</h2>
            <label className="toggle"><input type="checkbox" checked={soNossos} onChange={(e) => setSoNossos(e.target.checked)} />Só o que é para nós</label>
          </div>
          <p className="hint" style={{ marginBottom: 12 }}>Pedidos e decisões do pregoeiro na sala: diligências, documentos, anexos, propostas readequadas, negociação, habilitação e desclassificação. “Para nós” = cita a empresa ou um item em que temos proposta ou estamos arrematando.</p>
          {(() => {
            const lp = soNossos ? pedidos.filter((x) => x.para_nos) : pedidos;
            if (!lp.length) return <div className="empty">{soNossos ? "Nenhum pedido para a nossa empresa até agora." : "Nenhum pedido do pregoeiro registrado."}</div>;
            return (
              <div className="tl">
                {lp.map((x) => {
                  const novo = vistoAntes && x.ocorrido_em > vistoAntes;
                  return (
                    <div key={x.mov_id} className={`tl-item${x.para_nos ? " imp" : ""}${novo ? " novo" : ""}`}>
                      <div className="tl-ico">{x.para_nos ? "📌" : "💬"}</div>
                      <div className="tl-body">
                        <p style={{ marginTop: 0 }}>{x.texto}</p>
                        <div className="tl-meta">
                          <span>{diaLongo(diaChave(x.ocorrido_em))} · {fmtHora(x.ocorrido_em)}</span>
                          <span className="tag">{x.autor || "Sala"}</span>
                          {x.para_nos && <span className="tag" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>Para nós</span>}
                          {(x.itens_citados || []).length > 0 && <span className="tag">Item {x.itens_citados.join(", ")}</span>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}

      {aba === "mov" && (
        <div className="card">
          {!ctx.celular && (
            <form className="row-inline" onSubmit={anotar} style={{ marginBottom: 14, flexWrap: "nowrap" }}>
              <input id="pe-nota" className="input" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Escrever uma anotação para a equipe" aria-label="Anotação" />
              <button className="btn" disabled={!nota.trim()}>Anotar</button>
            </form>
          )}
          <div className="chips" style={{ marginBottom: 12 }}>
            {[["todas", "Todas"], ["importantes", "Importantes"], ["chat", "Chat do pregão"], ["docs", "Documentos"], ["equipe", "Anotações"]].map(([k, l]) => <button key={k} className={`chip${filtroMov === k ? " on" : ""}`} onClick={() => setFiltroMov(k)}>{l}</button>)}
          </div>
          {!filtradas.length ? <div className="empty">Nenhuma movimentação neste filtro.</div> : (
            <div className="tl">
              {filtradas.map((m) => {
                const dia = diaChave(m.ocorrido_em);
                const head = dia !== ultimoDia ? <div className="tl-day">{diaLongo(dia)}</div> : null;
                ultimoDia = dia;
                const novo = vistoAntes && !m.historico && m.created_at > vistoAntes;
                return (
                  <React.Fragment key={m.id}>
                    {head}
                    <div className={`tl-item${m.importante ? " imp" : ""}${novo ? " novo" : ""}`}>
                      <div className="tl-ico">{icoMov(m)}</div>
                      <div className="tl-body">
                        <b>{m.titulo}</b>
                        {m.detalhe && m.detalhe !== m.titulo && <p>{m.detalhe}</p>}
                        <div className="tl-meta">
                          <span>{fmtHora(m.ocorrido_em)}</span>
                          <span className="tag">{{ pncp: "PNCP", portal: "Portal", equipe: nomeDe(m.autor) || "Equipe", lembrete: "Lembrete", sistema: "Sistema" }[m.fonte]}</span>
                          {m.importante && <span className="tag" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>Importante</span>}
                          {novo && <span className="tag" style={{ background: "var(--accent-soft)", color: "var(--accent-ink)" }}>Novo</span>}
                          {m.historico && <span>antes do cadastro</span>}
                          {m.link && <a href={m.link} target="_blank" rel="noopener noreferrer" className="linkbtn" style={{ fontSize: 12 }}>Abrir documento</a>}
                          {m.fonte === "equipe" && (m.autor === email || ctx.papel === "admin") && <ConfirmX label="Apagar" confirmLabel="Apagar?" onConfirm={() => apagarNota(m)} />}
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>
      )}

      {aba === "itens" && (
        <div className="card">
          <div className="card-h">
            <h2>Itens</h2>
            <label className="toggle"><input type="checkbox" checked={soMeus} onChange={(e) => setSoMeus(e.target.checked)} />Só os que vamos disputar</label>
          </div>
          <p className="hint" style={{ marginBottom: 12 }}>Marque os itens que a empresa vai disputar e baixe a planilha de cotação com eles. A planilha preenchida, preço, marca, Anvisa e itens vencidos ficam na aba{!ctx.celular && itens.length > 0 ? <> <button type="button" className="linkbtn" onClick={() => setAba("proposta")}>📝 Proposta</button></> : " Proposta"}; o valor mínimo (piso) é digitado em Lances, quando o processo entra em disputa.</p>
          {!ctx.celular && itens.length > 0 && <CotacaoPainel p={p} itens={itens} pode={podeProp} notify={notify} onMudou={carregar} modo="baixar" modelos={ctx.modelos} />}
          {!itens.length ? <div className="empty">Os itens aparecem aqui depois da primeira verificação.</div> : (
            <div className="stack" style={{ gap: 10 }}>
              {(soMeus ? meus : itens).map((it) => <Item key={it.id} it={it} pode={podeProp} notify={notify} ganho={ganhos.find((g) => g.numero === it.numero)} onSaved={(n) => setItens((l) => l.map((x) => (x.id === n.id ? n : x)))} />)}
              {soMeus && !meus.length && <div className="empty">Nenhum item marcado ainda.</div>}
            </div>
          )}
        </div>
      )}

      {aba === "edital" && <LeituraEdital p={p} pode={podeProp} notify={notify} salvar={salvar} />}
      {aba === "proposta" && !ctx.celular && itens.length > 0 && <CotacaoPainel p={p} itens={itens} pode={podeProp} notify={notify} onMudou={carregar} modo="enviar" modelos={ctx.modelos} onProposta={() => { const el = document.getElementById("proposta-word"); if (el) el.scrollIntoView({ behavior: "smooth" }); }} />}
      {aba === "proposta" && !ctx.celular && itens.length > 0 && <PropostaGrade p={p} empresas={ctx.empresas} uf={ufDaConta(ctx.config)} itens={itens} pode={podeProp} podeGanhos={podeGanhos} ganhos={ganhos} onGanho={marcarGanho} notify={notify} onSaved={(n) => setItens((l) => l.map((x) => (x.id === n.id ? n : x)))} onMudouGanhos={carregar} />}
      {aba === "proposta" && !ctx.celular && <div id="proposta-word"><PropostaWord p={p} itens={itens} ganhos={ganhos} ctx={ctxProp} salvar={salvar} /></div>}

      {aba === "ganhos" && podeProp && ganhos.length > 0 && (
        <div className="row-inline" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost sm" onClick={() => setAba("proposta")}>📄 Proposta ajustada em Word</button>
        </div>
      )}
      {aba === "ganhos" && <ItensGanhos ctx={ctx} lista={ganhos} pode={podeGanhos} notify={notify} onMudou={carregar} unico />}

      {pode && (
        <div className="row-inline" style={{ justifyContent: "flex-end" }}>
          <ConfirmX label="Parar de acompanhar e excluir" confirmLabel="Excluir processo e histórico?" onConfirm={excluir} />
        </div>
      )}
    </div>
  );
}

/* Itens que vencemos: base do controle de atas e contratos.
   unico = dentro de um processo (mostra o formulário de ata/contrato para todos os itens). */
function ItensGanhos({ lista, pode, notify, onMudou, unico, abrir, ctx }) {
  const [f, setF] = useState({ ata_numero: "", contrato_numero: "", vigencia_inicio: "", vigencia_fim: "" });
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  // Markup: custo do item ganho (digitado) ou, se faltar, o custo da cotação do item ou o custo atual do produto
  const verCusto = !!(ctx && ctx.perm && ctx.perm("custos"));
  const minimo = ctx && ctx.config ? Number(ctx.config.markup_minimo) : 20;
  const [base, setBase] = useState({ itens: {}, produtos: {} });
  useEffect(() => {
    if (!verCusto || !lista.length) return;
    const ids = [...new Set(lista.map((g) => g.item_id).filter(Boolean))];
    const pids = [...new Set(lista.map((g) => g.produto_id).filter(Boolean))];
    (async () => {
      const it = {}, pr = {};
      for (let i = 0; i < ids.length; i += 150) { const { data } = await sb.from("itens").select("id,custo").in("id", ids.slice(i, i + 150)); (data || []).forEach((x) => (it[x.id] = x.custo)); }
      for (let i = 0; i < pids.length; i += 150) { const { data } = await sb.from("produtos").select("id,custo_atual,custo_em,estoque_id").in("id", pids.slice(i, i + 150)); (data || []).forEach((x) => (pr[x.id] = x)); }
      // Custo do estoque (planilha/PDV) quando o produto foi ligado em "💲 Custo pelo estoque"
      const eids = [...new Set(Object.values(pr).map((x) => x.estoque_id).filter(Boolean))];
      const est = {};
      for (let i = 0; i < eids.length; i += 150) { const { data } = await sb.from("produtos").select("id,custo_atual,custo_em,nome").in("id", eids.slice(i, i + 150)); (data || []).forEach((x) => (est[x.id] = x)); }
      Object.values(pr).forEach((x) => { if (x.estoque_id && est[x.estoque_id]) x.estoque = est[x.estoque_id]; });
      setBase({ itens: it, produtos: pr });
    })();
  }, [verCusto, lista]);
  const custoDe = (g) => {
    if (g.custo_unit != null) return { v: Number(g.custo_unit), de: "digitado" };
    if (g.item_id && base.itens[g.item_id] != null) return { v: Number(base.itens[g.item_id]), de: "da cotação" };
    const p = g.produto_id && base.produtos[g.produto_id];
    if (p && p.custo_atual != null) return { v: Number(p.custo_atual), de: "custo atual do produto" };
    if (p && p.estoque && p.estoque.custo_atual != null) return { v: Number(p.estoque.custo_atual), de: "do estoque" };
    return null;
  };
  const mkDe = (g) => { const c = custoDe(g); return c && c.v > 0 && g.valor_unitario != null ? ((Number(g.valor_unitario) - c.v) / c.v) * 100 : null; };
  const pctF = (v) => (v == null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
  const mks = verCusto ? lista.map(mkDe).filter((v) => v != null) : [];
  const mkMedio = mks.length ? mks.reduce((a, b) => a + b, 0) / mks.length : null;
  const abaixoN = mks.filter((v) => v < minimo).length;
  useEffect(() => {
    if (!unico || !lista.length) return;
    const g = lista[0];
    setF({ ata_numero: g.ata_numero || "", contrato_numero: g.contrato_numero || "", vigencia_inicio: g.vigencia_inicio || "", vigencia_fim: g.vigencia_fim || "" });
  }, [unico, lista.length && lista[0].id]);
  const total = lista.reduce((a, g) => a + (Number(g.quantidade) || 0) * (Number(g.valor_unitario) || 0), 0);
  const salvarCampo = async (g, campo, valor) => {
    const v = ["quantidade", "valor_unitario", "custo_unit"].includes(campo) ? parseNum(valor) : (String(valor).trim() || null);
    if (v === g[campo] || (v == null && g[campo] == null)) return;
    const { error } = await sb.from("itens_ganhos").update({ [campo]: v }).eq("id", g.id);
    if (error) return notify(errMsg(error));
    onMudou && onMudou();
  };
  const aplicarAta = async (e) => {
    e.preventDefault();
    setBusy(true);
    const patch = { ata_numero: f.ata_numero.trim() || null, contrato_numero: f.contrato_numero.trim() || null, vigencia_inicio: f.vigencia_inicio || null, vigencia_fim: f.vigencia_fim || null };
    const { error } = await sb.from("itens_ganhos").update(patch).in("id", lista.map((g) => g.id));
    if (error) { setBusy(false); return notify(errMsg(error)); }
    // Mesmo padrão em todo o app: a ata/contrato do processo também aparece na janela dele em Contratos
    const pid = lista[0] && lista[0].processo_id;
    if (pid) {
      const p = (ctx && ctx.procs || []).find((x) => x.id === pid) || (lista[0].processos ? { id: pid, ...lista[0].processos } : { id: pid });
      const total = lista.reduce((a, g) => a + (Number(g.quantidade) || 0) * (Number(g.valor_unitario) || 0), 0);
      for (const [tipo, numero] of [["ata", patch.ata_numero], ["contrato", patch.contrato_numero]]) {
        if (!numero) continue;
        const { data: ja } = await sb.from("contratos").select("id").eq("processo_id", pid).is("pai_id", null).eq("tipo", tipo).limit(1);
        const reg = { numero, vigencia_inicio: patch.vigencia_inicio, vigencia_fim: patch.vigencia_fim };
        const r = ja && ja.length ? await sb.from("contratos").update(reg).eq("id", ja[0].id)
          : await sb.from("contratos").insert({ ...reg, tipo, processo_id: pid, empresa_id: p.empresa_id || null, orgao: p.orgao || "Órgão", municipio: p.municipio || null, pregao: p.numero || null, objeto: p.objeto || null, valor: tipo === "contrato" ? Math.round(total * 100) / 100 : null, fonte: "manual", criado_por: ctx && ctx.email });
        if (r.error) notify(`Itens salvos, mas a lista de contratos não foi atualizada: ${errMsg(r.error)}`);
      }
    }
    setBusy(false);
    notify("Ata / contrato salvo em todos os itens ganhos"); onMudou && onMudou();
  };
  const filtrada = lista.filter((g) => !q || `${g.numero} ${g.descricao} ${g.marca || ""} ${g.ata_numero || ""} ${g.contrato_numero || ""} ${g.processos ? g.processos.orgao : ""}`.toLowerCase().includes(q.toLowerCase()));
  const vig = (g) => (g.vigencia_inicio || g.vigencia_fim ? `${g.vigencia_inicio ? fmtData(g.vigencia_inicio + "T12:00:00") : "?"} a ${g.vigencia_fim ? fmtData(g.vigencia_fim + "T12:00:00") : "?"}` : "—");

  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="card-h" style={{ marginBottom: 0 }}>
        <h2>🏆 Itens ganhos ({lista.length})</h2>
        <div className="row-inline"><span className="hint">Total: <b>{brl(total)}</b></span>
          {lista.length > 8 && <input className="input" style={{ maxWidth: 220 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar" aria-label="Filtrar itens ganhos" />}
        </div>
      </div>
      {verCusto && lista.length > 0 && (
        <div className="row-inline" style={{ gap: 16, flexWrap: "wrap" }}>
          <span>Markup médio geral: <b style={{ color: mkMedio != null && mkMedio < minimo ? "var(--red)" : "var(--green)" }}>{pctF(mkMedio)}</b> <span className="hint">({mks.length} de {lista.length} itens com custo)</span></span>
          <MarkupMinimo ctx={ctx} />
          {abaixoN > 0 && <span style={{ color: "var(--red)", fontWeight: 600 }}>⚠ {abaixoN} item(ns) abaixo do markup mínimo</span>}
        </div>
      )}
      <p className="hint" style={{ margin: 0 }}>Itens declarados vencedores para a empresa (pelo chat do portal ou pelo resultado no PNCP), mais os marcados em “Itens”. Esta lista é a base para o controle das atas e contratos: quantidade, preço, marca, vigência, empenhos e entregas.</p>
      {unico && pode && lista.length > 0 && (
        <form className="fgrid" onSubmit={aplicarAta} noValidate>
          <div className="field"><label htmlFor="ig-ata">Nº da ata</label><input id="ig-ata" className="input" value={f.ata_numero} onChange={(e) => setF({ ...f, ata_numero: e.target.value })} placeholder="Ex.: 045/2026" /></div>
          <div className="field"><label htmlFor="ig-ctr">Nº do contrato</label><input id="ig-ctr" className="input" value={f.contrato_numero} onChange={(e) => setF({ ...f, contrato_numero: e.target.value })} placeholder="Se houver" /></div>
          <div className="field"><label htmlFor="ig-vi">Vigência: início</label><input id="ig-vi" type="date" className="input" value={f.vigencia_inicio} onChange={(e) => setF({ ...f, vigencia_inicio: e.target.value })} /></div>
          <div className="field"><label htmlFor="ig-vf">Vigência: fim</label><input id="ig-vf" type="date" className="input" value={f.vigencia_fim} onChange={(e) => setF({ ...f, vigencia_fim: e.target.value })} /></div>
          <div className="field" style={{ justifyContent: "flex-end" }}><button className="btn" disabled={busy}>{busy ? <span className="spin" /> : null}Salvar para todos os itens</button></div>
        </form>
      )}
      {!lista.length ? <div className="empty">{unico ? "Nenhum item ganho ainda. Quando o pregoeiro declarar a empresa vencedora de um item, ele aparece aqui sozinho; também dá para marcar em “Itens” → “🏆 Ganhamos este item”." : "Nenhum item ganho ainda."}</div> : (
        <div style={{ overflowX: "auto" }}>
          <table className="itab">
            <thead><tr>
              {!unico && <th>Processo</th>}
              <th>Item</th><th>Descrição</th><th className="n">Qtd</th><th className="n">Valor unit.</th><th className="n">Total</th><th>Marca</th>{verCusto && <><th className="n">Custo unit.</th><th className="n">Markup</th></>}<th>Ata / contrato</th><th>Vigência</th>
            </tr></thead>
            <tbody>
              {filtrada.map((g) => (
                <tr key={g.id}>
                  {!unico && <td style={{ minWidth: 170 }}>{g.processos ? <button type="button" className="linkbtn" style={{ fontSize: 12.5, textAlign: "left" }} onClick={() => abrir && abrir(g.processo_id)}>{g.processos.orgao}{g.processos.numero ? ` · ${g.processos.numero}` : ""}</button> : "—"}</td>}
                  <td>{g.numero}{g.origem === "manual" ? <div className="hint">manual</div> : g.origem === "relatorio" ? <div className="hint">relatório PCP</div> : g.origem === "repassado" ? <div className="hint" title={g.obs || ""}>repassado</div> : null}</td>
                  <td style={{ minWidth: 220 }}><div className="clamp3">{g.descricao}</div></td>
                  <td className="n">{pode ? <input className="input num mini" defaultValue={fmtIn(g.quantidade)} onBlur={(e) => salvarCampo(g, "quantidade", e.target.value)} aria-label={`Quantidade do item ${g.numero}`} /> : num(g.quantidade)} <span className="hint">{g.unidade || ""}</span></td>
                  <td className="n">{pode ? <input className="input num mini" defaultValue={fmtIn(g.valor_unitario)} onBlur={(e) => salvarCampo(g, "valor_unitario", e.target.value)} aria-label={`Valor unitário do item ${g.numero}`} /> : brl(g.valor_unitario)}</td>
                  <td className="n">{brl((Number(g.quantidade) || 0) * (Number(g.valor_unitario) || 0))}</td>
                  <td>{pode ? <input className="input mini" style={{ width: 110 }} defaultValue={g.marca || ""} onBlur={(e) => salvarCampo(g, "marca", e.target.value)} aria-label={`Marca do item ${g.numero}`} /> : g.marca || "—"}</td>
                  {verCusto && (() => {
                    const c = custoDe(g); const mk = mkDe(g); const ruim = mk != null && mk < minimo;
                    return <>
                      <td className="n">{pode ? <input className="input num mini" defaultValue={fmtIn(g.custo_unit)} placeholder={c && c.de !== "digitado" ? fmtIn(c.v) : "0,00"} onBlur={(e) => salvarCampo(g, "custo_unit", e.target.value)} aria-label={`Custo unitário do item ${g.numero}`} /> : brl(c && c.v)}
                        {c && c.de !== "digitado" && <div className="hint">{c.de}</div>}</td>
                      <td className="n" style={{ fontWeight: 600, color: ruim ? "var(--red)" : mk != null ? "var(--green)" : undefined }}>{pctF(mk)}{ruim && <div className="hint" style={{ color: "var(--red)" }}>abaixo do aceitável</div>}</td>
                    </>;
                  })()}
                  <td>{[g.ata_numero && `Ata ${g.ata_numero}`, g.contrato_numero && `Contrato ${g.contrato_numero}`].filter(Boolean).join(" · ") || "—"}</td>
                  <td>{vig(g)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// Aba Itens: só a marcação "Vamos disputar" e as informações do item.
// Preço cotado, marca, Anvisa, planilha e itens vencidos ficam na aba Proposta; o piso, em Lances → Ao vivo.
function Item({ it, pode, notify, onSaved, ganho }) {
  const lance = it.melhor_lance != null ? Number(it.melhor_lance) : null;
  const marcar = async (v) => {
    const { data, error } = await sb.from("itens").update({ participar: v }).eq("id", it.id).select("*").single();
    if (error) return notify(errMsg(error));
    onSaved(data);
  };

  return (
    <div className={`item${it.participar ? " on" : ""}`}>
      <div className="item-top">
        <span className="item-n">{it.numero}</span>
        <div className="item-d clamp3">{it.descricao || "Sem descrição"}</div>
        {pode ? <label className="toggle"><input type="checkbox" checked={it.participar} onChange={(e) => marcar(e.target.checked)} />Vamos disputar</label>
          : it.participar && <span className="tag">Vamos disputar</span>}
      </div>
      {ganho && <div className="row-inline"><span className="tag ok">🏆 Item ganho{ganho.valor_unitario != null ? ` · ${brl(ganho.valor_unitario)}` : ""}</span></div>}
      <div className="item-meta">
        <span>Qtd: <b>{num(it.quantidade)} {it.unidade || ""}</b></span>
        {it.valor_ref != null && Number(it.valor_ref) > 0 && <span>Ref. unitária: <b>{brl(it.valor_ref)}</b></span>}
        {(it.situacao_portal || it.situacao) && <span>Situação: <b>{it.situacao_portal || it.situacao}</b></span>}
        {lance != null && <span>Melhor lance: <b>{brl(lance)}</b></span>}
        {it.preco_unit != null && <span>Cotado: <b>{brl(it.preco_unit)}</b></span>}
        {it.marca_ofertada ? <span>Marca ofertada: <b>{it.marca_ofertada}</b></span> : it.marca && <span>Marca: <b>{it.marca}</b></span>}
        {it.nosso_lance != null && <span>Nosso lance: <b>{brl(it.nosso_lance)}</b></span>}
        {it.nossa_posicao != null && <span>Colocação: <b>{it.nossa_posicao}º{it.participantes ? ` de ${it.participantes}` : ""}</b></span>}
      </div>
      {(it.vencedor_portal || it.arrematante || it.resultado_fornecedor) && (
        <div className="item-meta">
          {it.vencedor_portal ? <span>{it.nosso_vence ? "🏆 " : ""}Vencedor: <b>{it.vencedor_portal}</b></span>
            : it.resultado_fornecedor ? <span>{it.nosso_vence ? "🏆 " : ""}Vencedor (PNCP): <b>{it.resultado_fornecedor}</b>{it.resultado_valor != null ? ` · ${brl(it.resultado_valor)}` : ""}</span>
            : <span>{it.nosso_arremata ? "🟢 " : ""}Arrematante: <b>{it.arrematante}</b>{it.arrematante_lance != null ? ` · ${brl(it.arrematante_lance)}` : ""}</span>}
        </div>
      )}
    </div>
  );
}

/* ============================================================
   Agenda
   ============================================================ */
function Agenda({ ctx }) {
  const { procs, abrir } = ctx;
  const agora = Date.now();
  const eventos = [];
  (procs || []).filter((p) => ATIVAS.includes(p.etapa)).forEach((p) => {
    if (p.data_sessao && new Date(p.data_sessao).getTime() > agora - 12 * 3600e3) eventos.push({ quando: p.data_sessao, tipo: "Sessão de disputa", p });
    if (p.prazo_impugnacao && new Date(p.prazo_impugnacao).getTime() > agora) eventos.push({ quando: p.prazo_impugnacao, tipo: "Fim do prazo de impugnação e esclarecimento", p });
  });
  eventos.sort((a, b) => (a.quando < b.quando ? -1 : 1));
  let ultimo = "";
  return (
    <div className="stack">
      <div className="top"><div><h1>Agenda</h1><p>Sessões e prazos dos processos ativos</p></div></div>
      <div className="card">
        {procs === null ? <div className="empty">Carregando…</div> : !eventos.length ? <div className="empty"><b>Nada agendado</b>As sessões aparecem aqui quando os processos são cadastrados.</div> : (
          <div className="tl">
            {eventos.map((ev, i) => {
              const dia = diaChave(ev.quando);
              const head = dia !== ultimo ? <div className="tl-day">{diaLongo(dia)} · {fmtData(ev.quando)}</div> : null;
              ultimo = dia;
              return (
                <React.Fragment key={i}>
                  {head}
                  <div className="tl-item" style={{ cursor: "pointer" }} onClick={() => abrir(ev.p.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && abrir(ev.p.id)}>
                    <div className="tl-ico">{ev.tipo.startsWith("Sessão") ? "⚖️" : "⏰"}</div>
                    <div className="tl-body">
                      <b>{fmtHora(ev.quando)} · {ev.p.orgao}</b>
                      <p>{ev.tipo}{ev.p.numero ? ` · Nº ${ev.p.numero}` : ""}</p>
                      <div className="tl-meta"><PortalTag k={ev.p.portal} /><EtapaTag id={ev.p.etapa} /><span>{falta(ev.quando)}</span></div>
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================
   Ajustes
   ============================================================ */
function Ajustes({ ctx }) {
  const { papel, pode, config, equipe, notify, carregar, email, setConfig } = ctx;
  const admin = papel === "admin";
  const conta = (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Sua conta</h2></div>
      <p className="hint">{ehInterno(email) ? `Entra com o nome ${(equipe.find((p) => p.email === email) || {}).nome || ""}` : email}{ctx.conta ? ` · ${ctx.conta.nome}` : ""} · {PAPEIS[papel]}</p>
      <TrocarMinhaSenha notify={notify} />
      <div className="row-inline" style={{ gap: 8, flexWrap: "wrap" }}>
        {empresasLidas().length > 1 && <button className="btn ghost" onClick={trocarEmpresa}><Icon name="trocar" size={16} />Trocar de empresa</button>}
        <button className="btn ghost" onClick={() => sb.auth.signOut()}><Icon name="logout" size={16} />Sair</button>
      </div>
      {ehInterno(email) && <p className="hint" style={{ margin: 0 }}>Usa mais de uma empresa neste computador? Saia e, na entrada, escolha a empresa ou toque em "Entrar em outra empresa". Cada empresa tem o seu login.</p>}
    </div>
  );
  if (ctx.celular) {
    return (
      <div className="stack">
        <div className="top"><div><h1>Ajustes</h1><p>Alerta e conta neste celular</p></div></div>
        <div className="banner info"><span>Palavras-chave e estados do radar são ajustados pelo <b>computador</b>. Pessoas, senhas, empresas e logins dos portais: só pela Auraxis.</span></div>
        <Notificacoes notify={ctx.notify} />
        <SomAlerta />
        {conta}
      </div>
    );
  }
  return (
    <div className="stack">
      <div className="top"><div><h1>Ajustes</h1><p>Empresas, acessos, categorias do radar, equipe e avisos</p></div></div>
      <Empresas ctx={ctx} />
      <ModelosEmpresa ctx={ctx} />
      <CategoriasAjustes pode={ctx.alt("radar") && !ctx.celular} notify={notify} />
      <div className="grid2">
        <div className="stack">
          <Equipe equipe={equipe} email={email} conta={ctx.conta} />
          {admin && ctx.conta && ctx.conta.convite && (
            <div className="card form">
              <div className="card-h" style={{ marginBottom: 0 }}><h2>Link da empresa</h2></div>
              <LinkConta convite={ctx.conta.convite} codigo={ctx.conta.codigo} notify={notify} />
            </div>
          )}
          <Notificacoes notify={notify} />
          <SomAlerta />
        </div>
        <div className="stack">
          <Palavras pode={ctx.alt("radar") && !ctx.celular} notify={notify} />
          {config && <EstadosRadar config={config} admin={admin} notify={notify} setConfig={setConfig} />}
          {conta}
        </div>
      </div>
    </div>
  );
}

/* ---------- Empresas (uma por CNPJ) e acessos aos portais ---------- */
const PORTAIS_ACESSO = ["pcp", "licitar", "comprasgov", "bll", "licitacoes-e", "mg", "bnc", "licitanet", "outro"];

// Desde 14/12/2026 (pedido do dono): empresas (CNPJ) e logins dos portais só a Auraxis cadastra e altera.
// ax = id da conta quando aberto no painel Auraxis (edita pelas funções ax_*); sem ax, o cliente só vê.
export function Empresas({ ctx, ax = null }) {
  const { notify } = ctx;
  const pode = !!ax;
  const [empAx, setEmpAx] = useState([]);
  const [equipeAx, setEquipeAx] = useState([]);
  const empresas = ax ? empAx : ctx.empresas;
  const equipe = ax ? equipeAx : ctx.equipe || [];
  const [acessos, setAcessos] = useState([]);
  const [aberta, setAberta] = useState(null);
  const [form, setForm] = useState(null);
  const carregarAcessos = useCallback(async () => {
    const { data, error } = ax ? await sb.rpc("ax_acessos", { p_conta: ax }) : await sb.rpc("acessos_status");
    if (!error) setAcessos(data || []); else if (ax) notify(errMsg(error));
  }, [ax]);
  const carregarEmp = useCallback(async () => {
    if (!ax) return ctx.carregar();
    const { data, error } = await sb.rpc("ax_empresas", { p_conta: ax });
    if (error) notify(errMsg(error)); else setEmpAx(data || []);
  }, [ax]);
  useEffect(() => { carregarAcessos(); }, [carregarAcessos]);
  useEffect(() => {
    if (!ax) return;
    carregarEmp();
    chamarRobo({ acao: "pessoas", conta_id: ax }, "licita-contas").then((r) => setEquipeAx((r.pessoas || []).filter((p) => p.ativo)), () => {});
  }, [ax]);
  useEffect(() => { if (aberta === null && empresas.length === 1) setAberta(empresas[0].id); }, [empresas]);

  return (
    <div className="card">
      <div className="card-h">
        <h2>Empresas e acessos aos portais</h2>
        {pode && <button className="btn sm" onClick={() => setForm({})}><Icon name="plus" size={15} />Nova empresa</button>}
      </div>
      <p className="hint" style={{ marginBottom: 12 }}>
        Cada empresa é cadastrada pelo CNPJ, com o login dela em cada portal. As senhas ficam guardadas criptografadas no cofre do banco:
        depois de salvas, ninguém consegue vê-las pelo app.{pode ? "" : " Cadastro e alterações de empresas e logins são feitos pela Auraxis: peça ao suporte."}
      </p>
      {!empresas.length ? <div className="empty"><b>Nenhuma empresa cadastrada</b>{pode ? "Use “Nova empresa”." : "A Auraxis cadastra as empresas."}</div> : (
        <div className="stack" style={{ gap: 10 }}>
          {empresas.map((e) => {
            const meus = acessos.filter((a) => a.empresa_id === e.id);
            const open = aberta === e.id;
            return (
              <div key={e.id} className="emp">
                <div className="emp-h">
                  <div style={{ minWidth: 0 }}>
                    <b>{e.nome}</b>{!e.ativa && <span className="tag" style={{ marginLeft: 8 }}>Inativa</span>}
                    <div className="hint">CNPJ {fmtCnpj(e.cnpj)}{e.apelidos ? ` · também aparece como: ${e.apelidos}` : ""}</div>
                  </div>
                  <div className="row-inline" style={{ flexWrap: "nowrap" }}>
                    {(pode || ctx.podeEquipe) && <button className="btn ghost sm" onClick={() => setAberta(open ? null : e.id)} aria-expanded={open}>Acessos ({meus.length})</button>}
                    {pode && <button className="btn ghost sm" onClick={() => setForm(e)}>Editar</button>}
                  </div>
                </div>
                {open && <Acessos empresa={e} acessos={meus} ax={ax} notify={notify} recarregar={carregarAcessos} equipe={equipe} />}
              </div>
            );
          })}
        </div>
      )}
      {form && pode && <EmpresaForm emp={form} ax={ax} notify={notify} onClose={() => setForm(null)} onSaved={(id) => { setForm(null); carregarEmp(); if (id) setAberta(id); }} />}
    </div>
  );
}

function EmpresaForm({ emp, ax, notify, onClose, onSaved }) {
  const novo = !emp.id;
  const [f, setF] = useState({ nome: emp.nome || "", cnpj: fmtCnpj(emp.cnpj || ""), apelidos: emp.apelidos || "", ativa: emp.ativa !== false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const salvar = async (ev) => {
    ev.preventDefault();
    const cnpj = f.cnpj.replace(/\D/g, "");
    if (f.nome.trim().length < 2) return setErr("Digite a razão social.");
    if (!cnpjValido(cnpj)) return setErr("CNPJ inválido. Confira os 14 números.");
    const apelidos = f.apelidos.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).join(", ");
    setBusy(true); setErr("");
    const r = await sb.rpc("ax_salvar_empresa", { p_conta: ax, p_id: novo ? null : emp.id, p_nome: f.nome.trim(), p_cnpj: cnpj, p_apelidos: apelidos, p_ativa: f.ativa });
    setBusy(false);
    if (r.error) return setErr(/duplicate|unique/i.test(r.error.message) ? "Já existe uma empresa com esse CNPJ." : errMsg(r.error));
    notify(novo ? "Empresa cadastrada. Agora adicione os acessos aos portais." : "Empresa atualizada");
    onSaved(r.data);
  };
  return (
    <div className="sheet-bg" onClick={onClose}>
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={salvar} noValidate role="dialog" aria-modal="true" aria-label={novo ? "Nova empresa" : "Editar empresa"}>
        <div className="sheet-h"><h2>{novo ? "Nova empresa" : "Editar empresa"}</h2><button type="button" className="iconbtn" onClick={onClose} aria-label="Fechar"><Icon name="x" size={18} /></button></div>
        <div className="field"><label htmlFor="ef-nome">Razão social</label><input id="ef-nome" className="input" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="Ex.: Empresa Exemplo Comércio Ltda" /></div>
        <div className="field"><label htmlFor="ef-cnpj">CNPJ</label><input id="ef-cnpj" className="input num" inputMode="numeric" value={f.cnpj} onChange={(e) => setF({ ...f, cnpj: e.target.value })} onBlur={() => setF((x) => ({ ...x, cnpj: fmtCnpj(x.cnpj) }))} placeholder="00.000.000/0000-00" /></div>
        {ax && <BuscarReceita cnpj={f.cnpj} notify={notify} aoAchar={(r) => setF((x) => ({ ...x, cnpj: r.cnpj, nome: r.razao, apelidos: x.apelidos || (r.fantasia && r.fantasia !== r.razao ? r.fantasia : "") }))} />}
        <div className="field"><label htmlFor="ef-ap">Outros nomes usados nos portais <span style={{ fontWeight: 400, color: "var(--muted)" }}>(separe por vírgula)</span></label><input id="ef-ap" className="input" value={f.apelidos} onChange={(e) => setF({ ...f, apelidos: e.target.value })} placeholder="Ex.: Empresa Exemplo" /></div>
        <p className="hint" style={{ margin: 0 }}>O robô usa a razão social, esses nomes e o CNPJ para avisar quando o pregoeiro citar a empresa e quando ela vencer um item.</p>
        {!novo && <label className="toggle"><input type="checkbox" checked={f.ativa} onChange={(e) => setF({ ...f, ativa: e.target.checked })} />Empresa ativa em licitações</label>}
        {err && <p className="err">{err}</p>}
        <button className="btn block" disabled={busy}>{busy ? "Salvando…" : "Salvar"}</button>
      </form>
    </div>
  );
}

// Arremate (03/12/2026): o login do portal pode ser de uma pessoa (o robô dela entra com ele) ou da empresa
// (robô do dono). O mesmo login em dois computadores derruba a sessão: cada pessoa com o seu.
function Acessos({ empresa, acessos, ax, notify, recarregar, equipe = [] }) {
  const admin = !!ax;
  const vazio = { portal: "", usuario: "", senha: "", observacao: "", pessoa: "" };
  const nomeP = (e) => (equipe.find((x) => x.email === e) || {}).nome || (e ? e.split(".")[0] : "");
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const chaveA = (portal, pessoa) => `${portal}|${pessoa || ""}`;
  const usados = acessos.map((a) => chaveA(a.portal, a.pessoa));
  const editar = (a) => { setErr(""); setF({ portal: a.portal, usuario: a.usuario, senha: "", observacao: a.observacao || "", pessoa: a.pessoa || "", existente: true, tem_senha: a.tem_senha }); };
  const salvar = async (ev) => {
    ev.preventDefault();
    if (!f.portal) return setErr("Escolha o portal.");
    if (!f.usuario.trim()) return setErr("Digite o usuário (login) do portal.");
    if (!f.existente && !f.senha) return setErr("Digite a senha do portal.");
    if (!f.existente && usados.includes(chaveA(f.portal, f.pessoa))) return setErr("Já existe esse acesso para essa pessoa: use Alterar.");
    if (f.senha && f.senha.trim() === f.usuario.trim()) return setErr("A senha está igual ao login. Provavelmente o navegador preencheu o campo sozinho: apague e digite a senha do portal.");
    setBusy(true); setErr("");
    const { error } = await sb.rpc("ax_salvar_acesso", { p_conta: ax, p_empresa: empresa.id, p_portal: f.portal, p_usuario: f.usuario.trim(), p_senha: f.senha || null, p_obs: f.observacao || null, p_pessoa: f.pessoa || null });
    setBusy(false);
    if (error) return setErr(errMsg(error));
    notify(f.senha ? "Acesso salvo. A senha foi guardada criptografada." : "Acesso atualizado");
    setF(null); recarregar();
  };
  const remover = async (a) => {
    const { error } = await sb.rpc("ax_remover_acesso", { p_id: a.id });
    if (error) return notify(errMsg(error));
    notify("Acesso removido e senha apagada do cofre"); recarregar();
  };
  return (
    <div className="emp-body">
      {!acessos.length ? <div className="hint">Nenhum acesso cadastrado para esta empresa.</div> : (
        <div className="list">
          {acessos.map((a) => (
            <div key={a.id} className="lrow">
              <div className="lmain">
                <span className="lt"><PortalTag k={a.portal} /> {portal(a.portal).nome} · {a.pessoa ? <>👤 {nomeP(a.pessoa)}</> : "🏢 da empresa"}</span>
                <span className="ls">Usuário: <b>{a.usuario}</b> · {a.tem_senha ? "🔒 senha guardada" : "⚠ sem senha"}{a.observacao ? ` · ${a.observacao}` : ""}</span>
                <span className="ls">Atualizado {fmtDH(a.atualizado_em)}{a.atualizado_por ? ` por ${a.atualizado_por.split("@")[0]}` : ""}</span>
                {a.portal === "pcp" && (
                  <span className="ls" style={{ color: a.sinc_em ? (a.sinc_ok ? "var(--accent-ink)" : "var(--red, #B91C1C)") : "var(--muted)" }}>
                    {a.sinc_em ? `${a.sinc_ok ? "✓" : "⚠"} Última leitura do “Acesso Rápido” ${fmtDH(a.sinc_em)}: ${a.sinc_msg || ""}` : "Ainda não puxou processos com esse login"}
                  </span>
                )}
                {a.portal === "pcp" && a.hist_em && <span className="ls">📚 Participações · {fmtDH(a.hist_em)}: {a.hist_msg}</span>}
              </div>
              {admin && (
                <div className="row-inline" style={{ flexWrap: "nowrap" }}>
                  <button className="btn ghost sm" onClick={() => editar(a)}>Alterar</button>
                  <ConfirmX label="Remover" confirmLabel="Remover?" onConfirm={() => remover(a)} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {admin && !f && (
        <button className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => { setErr(""); setF({ ...vazio }); }}><Icon name="plus" size={15} />Adicionar acesso</button>
      )}
      {admin && f && (
        <form className="acc-form" onSubmit={salvar} noValidate autoComplete="off">
          <div className="fgrid">
            <div className="field"><label htmlFor={`ac-p-${empresa.id}`}>Portal</label>
              <select id={`ac-p-${empresa.id}`} className="input" value={f.portal} disabled={f.existente} onChange={(e) => setF({ ...f, portal: e.target.value })}>
                <option value="">Escolha…</option>
                {PORTAIS_ACESSO.filter((k) => f.existente ? k === f.portal : true).map((k) => <option key={k} value={k}>{portal(k).nome}</option>)}
              </select></div>
            <div className="field"><label htmlFor={`ac-pe-${empresa.id}`}>De quem é o login</label>
              <select id={`ac-pe-${empresa.id}`} className="input" value={f.pessoa} disabled={f.existente} onChange={(e) => setF({ ...f, pessoa: e.target.value })}>
                <option value="">Da empresa (robô do dono)</option>
                {equipe.map((p) => <option key={p.email} value={p.email}>{p.nome} (o robô dele/dela usa este login)</option>)}
              </select></div>
            <div className="field"><label htmlFor={`ac-u-${empresa.id}`}>Usuário / login</label>
              <input id={`ac-u-${empresa.id}`} name={`licitapro-usuario-${empresa.id}`} className="input" autoComplete="off" value={f.usuario} onChange={(e) => setF({ ...f, usuario: e.target.value })} /></div>
            <div className="field"><label htmlFor={`ac-s-${empresa.id}`}>{f.existente ? "Nova senha (deixe em branco para manter)" : "Senha do portal"}</label>
              <input id={`ac-s-${empresa.id}`} name={`licitapro-senha-${empresa.id}`} className="input" type="password" autoComplete="new-password" value={f.senha} onChange={(e) => setF({ ...f, senha: e.target.value })} /></div>
            <div className="field"><label htmlFor={`ac-o-${empresa.id}`}>Observação <span style={{ fontWeight: 400, color: "var(--muted)" }}>(opcional)</span></label>
              <input id={`ac-o-${empresa.id}`} className="input" value={f.observacao} onChange={(e) => setF({ ...f, observacao: e.target.value })} placeholder="Ex.: login do setor de licitações" /></div>
          </div>
          {err && <p className="err">{err}</p>}
          <div className="row-inline">
            <button className="btn sm" disabled={busy}>{busy ? "Salvando…" : "Salvar acesso"}</button>
            <button type="button" className="btn ghost sm" onClick={() => setF(null)}>Cancelar</button>
          </div>
        </form>
      )}
    </div>
  );
}

/* ---------- Alerta sonoro (movimentações importantes em tempo real) ---------- */
const SOM_KEY = "licitapro-som";
const somLigado = () => { try { return localStorage.getItem(SOM_KEY) !== "0"; } catch (e) { return true; } };
let audioCtx = null;
function tocarAlerta() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = audioCtx || new AC();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t0 = audioCtx.currentTime;
    [0, 0.22, 0.44].forEach((d, i) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "sine";
      o.frequency.value = i === 2 ? 1175 : 880;
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(0.35, t0 + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.18);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0 + d);
      o.stop(t0 + d + 0.2);
    });
  } catch (e) { /* ignora */ }
}


/* Notificações no computador/celular (Web Push): o robô avisa mesmo com o LicitaPro fechado. */
const VAPID_PUBLICA = "BMXlhy6tnt_MfA-0E47P-YqpzEAMARcyDXOFfNhGnfVNmGSvEm0VYV0P8OuMitieNi50EUiAvIrp9GE4XMZwT10";
const b64url = (s) => { const p = "=".repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
const nomeAparelho = () => { const u = navigator.userAgent; const so = /Windows/.test(u) ? "Windows" : /Android/.test(u) ? "Android" : /iPhone|iPad/.test(u) ? "iPhone" : /Mac/.test(u) ? "Mac" : "Outro"; const nav = /Edg\//.test(u) ? "Edge" : /Chrome\//.test(u) ? "Chrome" : /Firefox\//.test(u) ? "Firefox" : /Safari\//.test(u) ? "Safari" : "navegador"; return `${so} · ${nav}`; };

function Notificacoes({ notify }) {
  const suporta = typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const [estado, setEstado] = useState("carregando"); // carregando | ligado | desligado | bloqueado | sem-suporte
  const [busy, setBusy] = useState(false);
  const conferir = async () => {
    if (!suporta) return setEstado("sem-suporte");
    if (Notification.permission === "denied") return setEstado("bloqueado");
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      setEstado(sub && Notification.permission === "granted" ? "ligado" : "desligado");
    } catch (_) { setEstado("desligado"); }
  };
  useEffect(() => { conferir(); }, []);
  const ativar = async () => {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setEstado(perm === "denied" ? "bloqueado" : "desligado"); notify("As notificações não foram permitidas neste navegador."); return; }
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64url(VAPID_PUBLICA) });
      const j = sub.toJSON();
      const { error } = await sb.from("push_inscricoes").upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, aparelho: nomeAparelho(), falhas: 0 }, { onConflict: "endpoint" });
      if (error) throw error;
      setEstado("ligado");
      await chamarRobo({ acao: "push_teste" }).catch(() => {});
      notify("Notificações ligadas neste aparelho. Mandei uma de teste.");
    } catch (e) { notify(errMsg(e)); } finally { setBusy(false); }
  };
  const desligar = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await sb.from("push_inscricoes").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); }
      setEstado("desligado"); notify("Notificações desligadas neste aparelho.");
    } catch (e) { notify(errMsg(e)); } finally { setBusy(false); }
  };
  const testar = async () => { setBusy(true); try { const r = await chamarRobo({ acao: "push_teste" }); notify(r && r.enviados ? "Notificação de teste enviada." : "Nenhum aparelho seu recebeu. Ative de novo."); } catch (e) { notify(errMsg(e)); } finally { setBusy(false); } };
  const tag = estado === "ligado" ? <span className="tag" style={{ background: "var(--green-soft)", color: "var(--green)" }}>Ligado</span> : <span className="tag">Desligado</span>;
  return (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Notificações neste aparelho</h2>{tag}</div>
      <p className="hint">O robô avisa no canto da tela (Windows) ou no celular quando houver movimentação importante: pregoeiro citando a empresa, item arrematado ou perdido, resultado, suspensão, documentos e lembretes de sessão. Funciona com o LicitaPro fechado, desde que o navegador esteja aberto.</p>
      {estado === "sem-suporte" && <p className="hint">Este navegador não aceita notificações. Use o Chrome ou o Edge (no iPhone, instale o LicitaPro na tela de início).</p>}
      {estado === "bloqueado" && <p className="err">As notificações estão bloqueadas para o LicitaPro neste navegador. Clique no cadeado ao lado do endereço › Notificações › Permitir, e depois em “Ativar”.</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {estado !== "ligado" && estado !== "sem-suporte" && <button type="button" className="btn" disabled={busy || estado === "carregando"} onClick={ativar}>{busy ? <><span className="spin" />Ativando…</> : "Ativar notificações"}</button>}
        {estado === "ligado" && <><button type="button" className="btn ghost sm" disabled={busy} onClick={testar}>Mandar uma de teste</button><button type="button" className="btn ghost sm" disabled={busy} onClick={desligar}>Desligar neste aparelho</button></>}
      </div>
    </div>
  );
}

function SomAlerta() {
  const [on, setOn] = useState(somLigado);
  const mudar = (v) => { setOn(v); try { localStorage.setItem(SOM_KEY, v ? "1" : "0"); } catch (e) { /* ignora */ } if (v) tocarAlerta(); };
  return (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Alerta sonoro</h2></div>
      <p className="hint">Com o LicitaPro aberto, toca um bipe quando o pregoeiro citar a empresa ou houver movimentação importante (vale para este aparelho).</p>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
        <label className="toggle"><input type="checkbox" checked={on} onChange={(e) => mudar(e.target.checked)} />Tocar som nos avisos importantes</label>
        <button type="button" className="btn ghost sm" onClick={tocarAlerta}>Testar som</button>
      </div>
    </div>
  );
}

// Equipe (14/12/2026, pedido do dono): cadastro de pessoas, senhas provisórias, bloqueio e permissões só pela Auraxis.
// Aqui a empresa só vê quem tem acesso. Cada pessoa troca a própria senha em "Sua conta".
function Equipe({ equipe, email, conta }) {
  const resumo = (m) => (m.papel === "admin" ? "Administrador: vê e altera tudo" : PERMISSOES.filter((p) => !p.oculta && contaTem(conta && conta.modulos, p.id) && temPerm(m.permissoes, p.id)).map((p) => p.nome.split(" (")[0] + (podeAlterar(m.permissoes, p.id) ? " (altera)" : "")).join(" · ") || "Nenhuma área liberada");
  return (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Equipe</h2><small>{equipe.filter((m) => m.ativo).length} com acesso</small></div>
      <p className="hint" style={{ margin: 0 }}>Cadastrar pessoas, dar senha provisória, bloquear acesso e liberar áreas é feito pela Auraxis, para proteger os dados da empresa. Precisa de algo? Fale com o suporte.</p>
      <div className="list">
        {equipe.map((m) => (
          <div key={m.email} className="lrow" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
            <span className="brand-mark" style={{ background: m.ativo ? "var(--accent)" : "var(--muted)", fontSize: 12, fontWeight: 700 }}>{iniciais(m.nome || m.email)}</span>
            <div className="lmain" style={{ minWidth: 200 }}>
              <span className="lt">{m.nome || m.email}{m.email === email ? " (você)" : ""}</span>
              <span className="ls">{ehInterno(m.email) ? `Entra com o nome “${m.nome}”` : `Entra com o e-mail ${m.email}`}{m.trocar_senha && m.ativo ? " · ainda não criou a senha" : ""}{!m.ativo ? " · sem acesso" : ""}</span>
              <span className="ls">{resumo(m)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- Categorias do radar (lista para marcar, como no Licitar Digital) ---------- */
function useCategoriasRadar() {
  const [lista, setLista] = useState(null);
  const carregar = useCallback(() => sb.from("radar_categorias").select("id,grupo,nome,ordem,ativa").order("ordem").then(({ data }) => setLista(data || [])), []);
  useEffect(() => { carregar(); }, [carregar]);
  return [lista, carregar];
}

function CategoriasAjustes({ pode, notify }) {
  const [lista, recarregar] = useCategoriasRadar();
  return <CategoriasRadar pode={pode} notify={notify} lista={lista} recarregar={recarregar} />;
}

function CategoriasRadar({ pode, notify, onSalvo, lista, recarregar }) {
  const [sel, setSel] = useState(null);
  const [q, setQ] = useState("");
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { if (lista) setSel(new Set(lista.filter((c) => c.ativa).map((c) => c.id))); }, [lista]);
  if (!lista || !sel) return <div className="card"><span className="spin" /> Carregando categorias…</div>;
  const original = new Set(lista.filter((c) => c.ativa).map((c) => c.id));
  const mudou = sel.size !== original.size || [...sel].some((id) => !original.has(id));
  const sa = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const busca = sa(q.trim());
  const grupos = [];
  for (const c of lista) {
    if (busca && !sa(`${c.grupo} ${c.nome}`).includes(busca)) continue;
    let g = grupos.find((x) => x.nome === c.grupo);
    if (!g) grupos.push((g = { nome: c.grupo, itens: [] }));
    g.itens.push(c);
  }
  const trocar = (ids, on) => { if (!pode) return; const n = new Set(sel); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); setSel(n); };
  const realce = (t) => {
    if (!busca) return t;
    const i = sa(t).indexOf(busca);
    return i < 0 ? t : <>{t.slice(0, i)}<mark>{t.slice(i, i + busca.length)}</mark>{t.slice(i + busca.length)}</>;
  };
  const salvar = async () => {
    setSalvando(true);
    const { data, error } = await sb.rpc("salvar_categorias", { p_ids: [...sel] });
    setSalvando(false);
    if (error) return notify(errMsg(error));
    notify(`Categorias salvas. ${data} ${data === 1 ? "edital aberto aparece" : "editais abertos aparecem"} no radar.`);
    await recarregar();
    if (onSalvo) onSalvo();
  };
  return (
    <div className="card form">
      <div className="catbar">
        <div className="card-h" style={{ marginBottom: 0 }}><h2>Categorias do radar</h2><small style={{ marginLeft: 8 }}>{sel.size} de {lista.length} marcadas</small></div>
        <input className="input" style={{ maxWidth: 280 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar categoria" aria-label="Procurar categoria" />
      </div>
      <p className="hint">Marque o que a empresa vende. O radar mostra só os editais cujo objeto é de alguma categoria marcada. {pode ? "Clique no nome do grupo para marcar ou desmarcar o grupo inteiro." : "Só quem cadastra processos pode mudar as categorias."}</p>
      <div className="catgrid">
        {grupos.map((g) => {
          const ids = g.itens.map((c) => c.id);
          const n = ids.filter((id) => sel.has(id)).length;
          return (
            <div className="catgrp" key={g.nome}>
              <label className="cathead">
                <input type="checkbox" checked={n === ids.length} ref={(el) => { if (el) el.indeterminate = n > 0 && n < ids.length; }} onChange={() => trocar(ids, n < ids.length)} disabled={!pode} />
                <span>{realce(g.nome)}</span>
              </label>
              {g.itens.map((c) => (
                <label key={c.id} className={sel.has(c.id) ? "on" : ""}>
                  <input type="checkbox" checked={sel.has(c.id)} onChange={(e) => trocar([c.id], e.target.checked)} disabled={!pode} />
                  <span>{realce(c.nome)}</span>
                </label>
              ))}
            </div>
          );
        })}
        {!grupos.length && <div className="hint">Nenhuma categoria com “{q}”.</div>}
      </div>
      {pode && mudou && (
        <div className="catsalvar">
          <span className="hint" style={{ marginRight: "auto" }}>Alterações não salvas</span>
          <button className="btn ghost sm" onClick={() => setSel(original)} disabled={salvando}>Desfazer</button>
          <button className="btn" onClick={salvar} disabled={salvando}>{salvando ? <span className="spin" /> : null}Salvar e atualizar o radar</button>
        </div>
      )}
    </div>
  );
}

function Palavras({ pode, notify, onMudou }) {
  const [lista, setLista] = useState([]);
  const [termo, setTermo] = useState("");
  const [tipo, setTipo] = useState("incluir");
  const carregar = () => sb.from("palavras").select("*").order("termo").then(({ data }) => setLista(data || []));
  useEffect(() => { carregar(); }, []);
  const add = async (e) => {
    e.preventDefault();
    const t = termo.trim().toLowerCase();
    if (t.length < 2) return;
    const { error } = await sb.from("palavras").insert({ termo: t, tipo });
    if (error) return notify(/duplicate/i.test(error.message) ? "Essa palavra já está na lista" : errMsg(error));
    setTermo(""); carregar(); await sb.rpc("reclassificar_editais"); notify("Palavra adicionada. O radar já foi atualizado.");
    if (onMudou) onMudou();
  };
  const del = async (p) => { const { error } = await sb.from("palavras").delete().eq("id", p.id); if (error) return notify(errMsg(error)); carregar(); await sb.rpc("reclassificar_editais"); if (onMudou) onMudou(); };
  const inc = lista.filter((p) => p.tipo === "incluir");
  const exc = lista.filter((p) => p.tipo === "excluir");
  return (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Palavras extras do radar</h2></div>
      <p className="hint">Opcional, além das categorias. <b>Incluir</b>: traz também editais com essa palavra, mesmo fora das categorias marcadas. <b>Excluir</b>: esconde editais com essa palavra (a não ser que ela faça parte de uma categoria marcada). Acentos e maiúsculas não importam, e o começo da palavra já basta.</p>
      <div><span className="flabel">Incluir ({inc.length})</span><div className="wordlist" style={{ marginTop: 6 }}>{inc.map((p) => <span className="word" key={p.id}>{p.termo}{pode && <button onClick={() => del(p)} aria-label={`Remover ${p.termo}`}>✕</button>}</span>)}</div></div>
      <div><span className="flabel">Excluir ({exc.length})</span><div className="wordlist" style={{ marginTop: 6 }}>{exc.map((p) => <span className="word ex" key={p.id}>{p.termo}{pode && <button onClick={() => del(p)} aria-label={`Remover ${p.termo}`}>✕</button>}</span>)}</div></div>
      {pode && (
        <form className="row-inline" onSubmit={add} noValidate>
          <input id="pal-termo" className="input" style={{ flex: "1 1 160px" }} value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Nova palavra" aria-label="Nova palavra" />
          <select className="input" style={{ width: "auto" }} value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Tipo"><option value="incluir">Incluir</option><option value="excluir">Excluir</option></select>
          <button className="btn">Adicionar</button>
        </form>
      )}
    </div>
  );
}

function EstadosRadar({ config, admin, notify, setConfig }) {
  const atuais = config.ufs && config.ufs.length ? config.ufs : [config.uf || "MG"];
  const [sel, setSel] = useState(atuais);
  const [busy, setBusy] = useState(false);
  const mudou = [...sel].sort().join() !== [...atuais].sort().join();
  const salvar = async () => {
    if (!sel.length) return notify("Escolha pelo menos um estado.");
    setBusy(true);
    const { error } = await sb.from("config").update({ ufs: sel }).eq("id", 1);
    setBusy(false);
    if (error) return notify(errMsg(error));
    setConfig((c) => ({ ...c, ufs: sel }));
    notify("Estados do radar salvos. Valem a partir da próxima busca.");
  };
  return (
    <div className="card form">
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Estados do radar</h2><span className="tag">{atuais.join(", ")}</span></div>
      <p className="hint">O radar lê no PNCP os editais publicados nesses estados. Cada estado a mais deixa a busca de hora em hora mais demorada (o PNCP limita as consultas); se não der tempo, o restante entra na rodada seguinte.</p>
      <div className="chips">
        {UFS_BR.map((u) => {
          const on = sel.includes(u);
          return <button key={u} className={`chip${on ? " on" : ""}`} aria-pressed={on} disabled={!admin} onClick={() => setSel(on ? sel.filter((x) => x !== u) : [...sel, u])}>{u}</button>;
        })}
      </div>
      {admin ? (mudou && <div className="row-inline"><button className="btn" onClick={salvar} disabled={busy}>{busy ? <span className="spin" /> : null}Salvar estados</button><button className="btn ghost" onClick={() => setSel(atuais)}>Desfazer</button></div>)
        : <p className="hint">Só o administrador muda os estados.</p>}
    </div>
  );
}

// Avisos no Telegram (14/12/2026): só a Auraxis configura, no painel (ax = id da conta)
export function Telegram({ ax, notify }) {
  const [tem, setTem] = useState(false);
  const [config, setConfig] = useState({});
  const [f, setF] = useState({ token: "", chat: "", ativo: false });
  useEffect(() => { sb.rpc("ax_telegram", { p_conta: ax }).then(({ data, error }) => {
    if (error) return notify(errMsg(error));
    const d = data || {}; setTem(!!d.tem); setConfig({ telegram_chat_id: d.chat, telegram_ativo: d.ativo }); setF({ token: "", chat: d.chat || "", ativo: !!d.ativo });
  }); }, [ax]);
  const salvar = async (e) => {
    e.preventDefault();
    const { error } = await sb.rpc("ax_definir_telegram", { p_conta: ax, p_token: f.token || null, p_chat: f.chat, p_ativo: f.ativo });
    if (error) return notify(errMsg(error));
    setConfig((c) => ({ ...c, telegram_chat_id: f.chat || null, telegram_ativo: f.ativo }));
    if (f.token) setTem(true);
    setF({ ...f, token: "" }); notify("Avisos salvos");
  };
  return (
    <form className="card form" onSubmit={salvar} noValidate>
      <div className="card-h" style={{ marginBottom: 0 }}><h2>Avisos no celular (Telegram)</h2>{tem && config.telegram_ativo ? <span className="tag" style={{ background: "var(--green-soft)", color: "var(--green)" }}>Ligado</span> : <span className="tag">Desligado</span>}</div>
      <p className="hint">O robô manda as movimentações importantes para um grupo do Telegram da equipe.</p>
      <ol className="steps" style={{ fontSize: 12.5 }}>
        <li>No Telegram, fale com <b>@BotFather</b>, envie <code>/newbot</code> e copie o token que ele mostrar.</li>
        <li>Crie um grupo com a equipe e adicione o bot criado.</li>
        <li>Mande qualquer mensagem no grupo e abra <code>api.telegram.org/bot&lt;TOKEN&gt;/getUpdates</code> no navegador. O número em <code>"chat":{"{"}"id"</code> (começa com <code>-</code>) é o ID do grupo.</li>
      </ol>
      <div className="fgrid">
        <div className="field"><label htmlFor="tg-token">Token do bot {tem && <span style={{ fontWeight: 400, color: "var(--muted)" }}>(já salvo, preencha só para trocar)</span>}</label><input id="tg-token" className="input" type="password" autoComplete="off" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} placeholder={tem ? "••••••••" : "123456:ABC…"} /></div>
        <div className="field"><label htmlFor="tg-chat">ID do grupo</label><input id="tg-chat" className="input num" value={f.chat} onChange={(e) => setF({ ...f, chat: e.target.value })} placeholder="-100…" /></div>
      </div>
      <label className="toggle"><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} />Enviar avisos</label>
      <button className="btn" style={{ alignSelf: "flex-start" }}>Salvar avisos</button>
    </form>
  );
}
