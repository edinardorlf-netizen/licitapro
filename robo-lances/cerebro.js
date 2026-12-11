// CÓPIA de src/robo.js (o cérebro do robô). Não edite aqui: edite src/robo.js e copie de novo.
// =====================================================================
// LicitaPro · cérebro do robô de lances
//
// Função pura: recebe o estado de um item na sala de disputa e a configuração
// da empresa, e devolve a decisão ("dar lance de X", "esperar" ou "parar"),
// sempre com o motivo. Não fala com nenhum portal: quem executa a decisão é
// um "conector" (hoje, só a sala simulada; num portal real, só com autorização).
//
// Travas que nunca são quebradas:
//  1. Nunca lança abaixo do valor mínimo do item (piso). Sem piso, não lança.
//  2. Respeita a diferença mínima entre lances exigida no edital.
//  3. Respeita o intervalo mínimo entre os próprios lances e após o lance de outro.
//  4. Limite de lances por item.
//  5. Botão de parar: com ele acionado, nenhuma decisão vira lance.
//  6. Não cobre o próprio lance (se já estamos à frente, espera).
//
// Margem de preferência da ME/EPP (pedido do dono, 09/12/2026):
//  - Prioridade regional (LC 123/2006 art. 48 §3º; Decreto 8.538/2015 art. 9º, II): quando o edital
//    prevê, a ME/EPP sediada local/regionalmente com oferta até X% (máx. 10%) acima do melhor preço é
//    chamada no fim para cobrir o vencedor com preço MENOR que o dele.
//  - Empate ficto (LC 123 arts. 44 e 45): ME/EPP até 5% (pregão) acima de vencedor que não é ME/EPP.
//  "Segurar na margem": na fase de lances o robô só lança para ficar dentro da margem (lance intermediário,
//  acima do melhor e abaixo do nosso); quando o portal chama para o desempate, cobre o vencedor uma vez.
//  Risco: se quem está na frente também tiver o benefício (outra ME/EPP da região), não há desempate.
// =====================================================================

// Maior desconto (11/12/2026, BLL e BNC): com cfg.criterio = "desconto" o lance é um PERCENTUAL e ganha o maior.
//  item.piso passa a ser o desconto MÁXIMO (%) do item: o robô nunca oferece mais que ele (nem 100% ou mais).
//  difMinima e decremento são em pontos percentuais. A margem ME/EPP não é usada neste critério (só para menor preço).

export const ESTRATEGIAS = {
  cobrir: { nome: "Cobrir sempre", desc: "Sempre que outra empresa passar à frente, cobre com o menor desconto possível, até o mínimo." },
  final: { nome: "Guardar para o fim", desc: "Só disputa quando o item entra na reta final (iminência, prorrogação ou tempo aleatório). Evita derrubar o preço cedo." },
  observar: { nome: "Só observar", desc: "Não dá lances; mostra o que faria. Bom para conferir a estratégia." },
};

export const CONFIG_PADRAO = {
  criterio: "preco", // "preco" (menor preço, em R$) ou "desconto" (maior desconto, em %)
  modo: "aberto", // "aberto" (lances até acabar, com prorrogação) ou "aberto_fechado" (fase aberta + tempo aleatório + lance fechado)
  difMinima: { tipo: "valor", valor: 0.01 }, // diferença mínima entre lances (edital)
  decremento: { tipo: "valor", valor: 0.01 }, // quanto o robô baixa a cada lance (nunca menos que a diferença mínima)
  intervaloProprio: 20, // segundos entre dois lances nossos no mesmo item
  intervaloAposOutro: 3, // segundos depois de um lance de outra empresa
  maxLances: 60, // por item
  retaFinal: 120, // segundos: "reta final" para a estratégia "guardar para o fim"
  lanceFechado: "decremento", // no modo aberto e fechado: "decremento" (melhor lance menos o decremento) ou "piso"
  parado: false, // botão de parar
  margemRegional: 0, // % da prioridade regional prevista no edital e confirmada pela equipe (0 = não usa; máx. 10)
  empateMe: 0, // % do empate ficto ME/EPP para segurar na margem (0 = não usa; pregão 5). Não vale em item exclusivo ME/EPP.
};

/** Margem de preferência (%) do item: regional, senão empate ficto (fora de item exclusivo ME/EPP). */
export function margemDoItem(item, cfg) {
  const reg = Math.min(Math.max(Number(cfg.margemRegional) || 0, 0), 10);
  const emp = item.exclusivoMe ? 0 : Math.min(Math.max(Number(cfg.empateMe) || 0, 0), 10);
  return Math.max(reg, emp);
}

/** Maior valor que ainda fica dentro da margem (melhor + m%), arredondado para baixo. */
export function tetoMargem(melhor, m) {
  return cent(Math.floor(melhor * (1 + m / 100) * 100 + 1e-6) / 100);
}

const cent = (v) => Math.round(v * 100) / 100;
const rs = (v) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const desconto = (base, regra) => (regra.tipo === "pct" ? base * (Number(regra.valor) || 0) / 100 : Number(regra.valor) || 0);

/** Valor do próximo lance para cobrir `melhor`, ou null se não existir lance válido acima do piso. */
export function proximoLance(melhor, piso, cfg) {
  const difMin = desconto(melhor, cfg.difMinima);
  const dec = Math.max(desconto(melhor, cfg.decremento), difMin, 0.01);
  const limite = cent(Math.floor((melhor - difMin) * 100 + 1e-6) / 100); // o maior valor aceito pelo portal
  let alvo = cent(Math.floor((melhor - dec) * 100 + 1e-6) / 100);
  if (alvo < piso) alvo = cent(Math.ceil(piso * 100 - 1e-6) / 100); // encosta no piso
  if (alvo > limite || alvo < piso) return null;
  return alvo;
}

/** Próximo desconto (%) para superar `melhor`, ou null se não existir lance válido até o desconto máximo. */
export function proximoDesconto(melhor, maximo, cfg) {
  const difMin = Math.max(Number(cfg.difMinima?.valor) || 0, 0.01); // pontos percentuais
  const passo = Math.max(Number(cfg.decremento?.valor) || 0, difMin);
  const teto = cent(Math.floor(maximo * 100 + 1e-6) / 100); // arredonda para baixo: nunca passa do máximo
  const limite = cent(Math.ceil((melhor + difMin) * 100 - 1e-6) / 100); // o menor desconto aceito pelo portal
  let alvo = cent(Math.ceil((melhor + passo) * 100 - 1e-6) / 100);
  if (alvo > teto) alvo = teto; // encosta no máximo
  if (!(alvo >= limite) || alvo > teto || alvo >= 100) return null;
  return alvo;
}

const pct = (v) => Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";

/** Decisão no critério de maior desconto (as travas gerais já foram conferidas em `decidir`). */
function decidirDesconto(item, cfg, agora, esperar, parar) {
  const max = Number(item.piso);
  if (!(max < 100)) return parar("Desconto máximo inválido (100% ou mais): o robô não lança.");
  if (item.melhor != null && (!Number.isFinite(Number(item.melhor)) || item.melhor < 0 || item.melhor >= 100)) return parar("Melhor lance fora da faixa de percentual: o robô não lança.");
  if (item.fase === "desempate") return esperar("Desempate no portal: em maior desconto, a pessoa decide.");
  const naoPassa = () => parar(`Superar o desconto de ${pct(item.melhor)} passaria do máximo (${pct(max)}).`);
  if (item.fase === "fechado") {
    if (!item.elegivelFechado) return parar("Fora da faixa de quem pode dar o lance fechado.");
    if (item.lanceFechadoDado) return parar("Lance fechado já enviado.");
    if (cfg.lanceFechado !== "piso" && item.melhor == null) return esperar("Sem lance de referência ainda.");
    const v = cfg.lanceFechado === "piso" ? cent(Math.floor(max * 100 + 1e-6) / 100) : proximoDesconto(item.melhor, max, cfg);
    if (v == null) return naoPassa();
    if (item.estrategia === "observar") return esperar(`Só observando: daria o lance fechado de ${pct(v)}.`);
    return { acao: "lance", valor: v, motivo: "Lance fechado (maior desconto)." };
  }
  if (item.somosMelhor) return esperar("Já estamos com o melhor lance.");
  if (item.melhor == null) return esperar("Sem lance de referência ainda.");
  const valor = proximoDesconto(Number(item.melhor), max, cfg);
  if (valor == null) return naoPassa();
  if (item.estrategia === "final" && !(item.fase === "reta_final" || item.fase === "aleatorio" || (item.restante != null && item.restante <= cfg.retaFinal))) return esperar("Guardando para a reta final.");
  if (item.ultimoNossoEm != null && agora - item.ultimoNossoEm < cfg.intervaloProprio) return esperar(`Intervalo mínimo entre nossos lances (faltam ${Math.ceil(cfg.intervaloProprio - (agora - item.ultimoNossoEm))} s).`);
  if (item.ultimoOutroEm != null && agora - item.ultimoOutroEm < cfg.intervaloAposOutro) return esperar("Aguardando o intervalo após o lance de outra empresa.");
  if (item.estrategia === "observar") return esperar(`Só observando: daria lance de ${pct(valor)}.`);
  return { acao: "lance", valor, motivo: valor >= max - 0.0001 ? "Lance no desconto máximo (último possível)." : "Outra empresa passou à frente; cobrindo com o menor aumento de desconto." };
}

/**
 * item: {
 *   numero, piso, estrategia, ativo,
 *   fase: "aguardando" | "aberto" | "reta_final" | "aleatorio" | "fechado" | "desempate" | "encerrado",
 *   melhor (melhor lance atual, unitário), somosMelhor (bool),
 *   nosso (nosso melhor lance na sala, se conhecido), exclusivoMe (item exclusivo ME/EPP),
 *   convocado (desempate: o portal abriu o campo de lance para nós),
 *   elegivelFechado (bool, modo aberto e fechado), lanceFechadoDado (bool),
 *   lancesDados, ultimoNossoEm (s), ultimoOutroEm (s), restante (s até o fim previsto, se conhecido)
 * }
 * agora: segundos (relógio da sala)
 */
export function decidir(item, cfg, agora) {
  const esperar = (motivo) => ({ acao: "esperar", motivo });
  const parar = (motivo) => ({ acao: "parar", motivo });
  if (cfg.parado) return parar("Robô parado pelo botão de emergência.");
  if (!item.ativo) return parar("Item desligado para o robô.");
  if (!(Number(item.piso) > 0)) return parar("Sem valor mínimo definido: o robô não lança.");
  if (item.fase === "encerrado") return parar("Disputa do item encerrada.");
  if (item.fase === "aguardando") return esperar("Item ainda não abriu para lances.");
  if (item.lancesDados >= cfg.maxLances) return parar(`Limite de ${cfg.maxLances} lances no item atingido.`);

  if (cfg.criterio === "desconto") return decidirDesconto(item, cfg, agora, esperar, parar);

  // Lance fechado (modo aberto e fechado): uma única oferta, se a empresa puder dar.
  if (item.fase === "fechado") {
    if (!item.elegivelFechado) return parar("Fora da faixa de quem pode dar o lance fechado.");
    if (item.lanceFechadoDado) return parar("Lance fechado já enviado.");
    if (item.estrategia === "observar") return esperar("Só observando: daria o lance fechado agora.");
    const valor = cfg.lanceFechado === "piso" ? cent(Math.ceil(item.piso * 100 - 1e-6) / 100) : proximoLance(item.melhor, item.piso, cfg);
    if (valor == null) return parar("Lance fechado abaixo do mínimo: não envia.");
    return { acao: "lance", valor, motivo: cfg.lanceFechado === "piso" ? "Lance fechado no valor mínimo." : "Lance fechado: melhor lance menos o decremento." };
  }

  const m = margemDoItem(item, cfg);

  // Desempate (fim da disputa): quem tem a preferência é chamado para cobrir o vencedor uma única vez.
  if (item.fase === "desempate") {
    if (!(m > 0)) return esperar("Desempate no portal: o item não tem margem de preferência configurada.");
    if (item.somosMelhor) return esperar("Desempate: já estamos com o melhor lance.");
    if (!item.convocado) return esperar("Desempate: aguardando o portal nos chamar para cobrir o vencedor.");
    if (item.melhor == null) return esperar("Desempate: sem o valor do vencedor.");
    const v = proximoLance(item.melhor, item.piso, cfg);
    if (v == null) return parar(`Desempate: cobrir o vencedor (${rs(item.melhor)}) passaria do mínimo (${rs(item.piso)}).`);
    if (item.estrategia === "observar") return esperar(`Só observando: no desempate daria lance de ${rs(v)}.`);
    return { acao: "lance", valor: v, motivo: `Desempate (preferência ME/EPP ${m}%): cobrindo o vencedor de ${rs(item.melhor)}.` };
  }

  if (item.somosMelhor) return esperar("Já estamos com o melhor lance.");
  if (item.melhor == null) return esperar("Sem lance de referência ainda.");

  // Segurar na margem: não briga pelo 1º lugar; só fica dentro de melhor + m%.
  if (m > 0) {
    const teto = tetoMargem(item.melhor, m);
    if (item.nosso == null) return esperar(`Segurando na margem de ${m}%: sem o nosso lance da sala, não sei se estamos dentro (teto ${rs(teto)}).`);
    if (item.nosso <= teto + 1e-9) return esperar(`Dentro da margem de ${m}%: nosso ${rs(item.nosso)} ≤ ${rs(teto)} (melhor ${rs(item.melhor)} + ${m}%). Sem lance à toa; no desempate cobre o vencedor.`);
    if (teto < item.piso - 1e-9) return parar(`Ficar na margem de ${m}% (${rs(teto)}) passaria do mínimo (${rs(item.piso)}).`);
    // Folga de 1% abaixo do teto (ou a diferença mínima, o que for maior) para não sair da margem no próximo lance de outro.
    const folga = Math.max(desconto(item.melhor, cfg.difMinima), item.melhor * 0.01, 0.01);
    let alvo = cent(Math.floor((teto - folga) * 100 + 1e-6) / 100);
    if (alvo <= item.melhor) alvo = teto; // margem pequena: encosta no teto
    if (alvo < item.piso) alvo = cent(Math.ceil(item.piso * 100 - 1e-6) / 100);
    const difNosso = desconto(item.nosso, cfg.difMinima);
    if (alvo > item.nosso - difNosso + 1e-9) return esperar(`Margem de ${m}%: não há lance intermediário válido abaixo do nosso (${rs(item.nosso)}).`);
    if (item.ultimoNossoEm != null && agora - item.ultimoNossoEm < cfg.intervaloProprio) {
      return esperar(`Intervalo mínimo entre nossos lances (faltam ${Math.ceil(cfg.intervaloProprio - (agora - item.ultimoNossoEm))} s).`);
    }
    if (item.estrategia === "observar") return esperar(`Só observando: daria lance de ${rs(alvo)} para voltar à margem.`);
    return { acao: "lance", valor: alvo, intermediario: true, motivo: `Voltando para a margem de ${m}% (teto ${rs(teto)}): lance intermediário, sem brigar pelo 1º lugar.` };
  }

  const valor = proximoLance(item.melhor, item.piso, cfg);
  if (valor == null) return parar(`Cobrir o lance de ${rs(item.melhor)} passaria do mínimo (${rs(item.piso)}).`);

  if (item.estrategia === "final") {
    const naReta = item.fase === "reta_final" || item.fase === "aleatorio" || (item.restante != null && item.restante <= cfg.retaFinal);
    if (!naReta) return esperar("Guardando para a reta final.");
  }
  if (item.ultimoNossoEm != null && agora - item.ultimoNossoEm < cfg.intervaloProprio) {
    return esperar(`Intervalo mínimo entre nossos lances (faltam ${Math.ceil(cfg.intervaloProprio - (agora - item.ultimoNossoEm))} s).`);
  }
  if (item.ultimoOutroEm != null && agora - item.ultimoOutroEm < cfg.intervaloAposOutro) {
    return esperar("Aguardando o intervalo após o lance de outra empresa.");
  }
  if (item.estrategia === "observar") return esperar(`Só observando: daria lance de ${rs(valor)}.`);
  return { acao: "lance", valor, motivo: valor <= item.piso + 0.0001 ? "Lance no valor mínimo (último possível)." : "Outra empresa passou à frente; cobrindo com o menor desconto." };
}
