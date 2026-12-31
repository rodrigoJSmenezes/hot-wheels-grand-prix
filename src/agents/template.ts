/**
 * Template genérico do agente de escuderia.
 *
 * Todo agente nasce deste template. O que muda de uma escuderia para outra são
 * só os parâmetros de identidade: nome da escuderia, nome do agente e personalidade.
 * As regras do leilão são as mesmas para todos e ficam no prompt de sistema.
 */
import type { Obligation } from "@/domain/auction";
import { BID_STEP } from "@/domain/auction";
import { MAX_SQUAD, MIN_SQUAD } from "@/domain/rules";
import { chatSection, type ChatMemory } from "./chat";

/** Personalidade usada quando a escuderia ainda não tem uma própria. */
export const DEFAULT_PERSONALITY = [
  "Gestor equilibrado e pragmático.",
  "Quer montar um elenco competitivo sem comprometer o caixa da temporada.",
  "Valoriza eficiência e bom histórico, mas também dá peso à química entre a personalidade do carrinho e a da escuderia.",
  "Evita pagar muito acima do preço inicial, a não ser por um carrinho que considere decisivo.",
].join(" ");

export interface AgentIdentity {
  teamName: string;
  agentName: string | null;
  personality: string | null;
  /** Contexto de Notícias da escuderia: o que o agente já entendeu das notícias do Mural. */
  newsContext?: string | null;
  /** Comentários recentes das rivais no Mural de Notícias (podem ser blefe). */
  rivalComments?: string[];
  /** Chat com o Realizador, Química, Confiança e Quadro de Observações. */
  chat?: ChatMemory | null;
}

export interface CarSheet {
  name: string;
  color: string | null;
  kind: string;
  age: number | null;
  efficiency: number;
  lastRestoration: string | null;
  status: string;
  currentValue: number;
  initialPrice: number;
  personality: string | null;
  notes: string | null;
  historicTeams: string[];
  historicSeasons: string[];
  seasonPoints: number;
}

export interface RivalSheet {
  teamName: string;
  cash: number;
  squadSize: number;
  squad: string[];
}

export interface BidContext {
  lot: { order: number; total: number; car: CarSheet; startPrice: number; minBid: number };
  me: { cash: number; squad: CarSheet[]; obligation: Obligation; abstainedLastLot: boolean };
  rivals: RivalSheet[];
  upcoming: { name: string; startPrice: number }[];
  history: string[];
  /** Motivo da recusa do lance anterior, quando o agente precisa refazer. */
  previousError?: string;
}

export interface VoteContext {
  lot: { car: CarSheet; price: number };
  tied: RivalSheet[];
  me: { cash: number; squad: CarSheet[] };
}

export const AUCTION_RULES = `
REGRAS DO LEILÃO (valem para todas as escuderias)
1. O leilão é disparado pelo organizador no app. Os carrinhos sem equipe e os que as escuderias puseram à venda no começo da temporada vão a leilão um por vez, do mais caro ao mais barato. O carrinho de uma escuderia entra pelo preço inicial que ela escolheu, ela não dá lance nele e recebe o valor da venda.
2. Cada lote é uma rodada com prazo. Toda escuderia deve enviar um lance fechado e único: uma oferta ou uma abstenção. Não há segunda rodada nem como ver os lances dos outros antes do fim.
3. A oferta deve ser de no mínimo o preço inicial do carrinho, em múltiplos de ${BID_STEP} CR, e não pode passar do caixa da escuderia.
4. Uma escuderia não pode se abster em dois lotes seguidos. A exceção é a escuderia com elenco completo (${MAX_SQUAD} carrinhos) ou sem caixa para a oferta mínima: essa abstenção é automática e não conta.
5. O elenco final deve ter de ${MIN_SQUAD} a ${MAX_SQUAD} carrinhos, contando o carro de F1 que cada escuderia já possui. Abaixo de ${MIN_SQUAD}, a escuderia é obrigada a ofertar em todo lote, mesmo que seja a única participante.
6. Vence a maior oferta válida, e o vencedor paga o valor que ofertou, depois da confirmação do organizador. O valor pago passa a ser o valor atual do carrinho.
7. Empate na maior oferta: as escuderias fora do empate votam no vencedor. Empate na votação: o organizador decide.
8. Se ninguém ofertar, o carrinho sem equipe continua sem equipe e corre por conta própria (pontua, mas não gera CR para ninguém). O carrinho posto à venda por uma escuderia continua com ela.
9. Se os lotes acabarem e alguma escuderia estiver abaixo do mínimo, os carrinhos não vendidos voltam a leilão.
10. Lance fora do prazo conta como abstenção.

CONTEXTO DO CAMPEONATO
- Não há pilotos: cada carrinho Hot Wheels é um indivíduo, com idade, eficiência, personalidade e histórico.
- Em GPs individuais, o carrinho pontua pela colocação (10 a 1) e a escuderia dona recebe 5 vezes isso em CR (50 a 5). Com menos de 10 carrinhos, o 1.º recebe 5 CR por participante (8 carrinhos: 40, 35...).
- Em GPs por equipe, as 4 primeiras escuderias ganham CR por carrinho que possuem (20, 15, 10, 5).
- Investir num carrinho custa 50 CR, tira o carrinho de 2 GPs para manutenção e dá +10 de eficiência. A escuderia precisa manter ao menos 4 carrinhos disponíveis.
- No fim da temporada, os 3 primeiros em construtores recebem 300, 200 e 100 CR.
- Na virada de temporada, cada escuderia mantém os seus carrinhos, mas o caixa volta a 1.000 CR. Caixa guardado não passa para a temporada seguinte.
- Novas escuderias começam com 1.000 CR. Uma escuderia criada com a temporada em andamento só estreia na temporada seguinte.
- Há janela de transferências a cada 3 GPs. O caixa gasto agora faz falta depois.
`.trim();

/**
 * Contexto de Notícias e comentários das rivais. Entra em toda decisão (leilão, desempate,
 * mercado e anúncios), para o agente pesar as notícias nas compras e vendas.
 */
function newsSection(identity: AgentIdentity): string {
  const context = identity.newsContext?.trim();
  const comments = identity.rivalComments ?? [];
  if (!context && comments.length === 0) return "";
  const lines = ["", "CONTEXTO DE NOTÍCIAS DA SUA ESCUDERIA"];
  lines.push(context || "Você ainda não registrou nada sobre as notícias do Mural.");
  lines.push(
    "Este é o seu entendimento das notícias e das análises de especialistas divulgadas no Mural de Notícias. Consulte-o sempre e pondere esse conteúdo nas decisões de compra e venda: valorize os carrinhos que as notícias favorecem e desconfie dos que elas prejudicam, sempre filtrado pela sua personalidade.",
  );
  if (comments.length) {
    lines.push(
      "",
      "COMENTÁRIOS RECENTES DAS RIVAIS NO MURAL",
      ...comments.map((c) => `- ${c}`),
      "Comentários são públicos e podem ser estratégia para confundir: uma rival pode dizer o contrário do que pensa. Use-os só como indício.",
    );
  }
  return `${lines.join("\n")}\n`;
}

/** Prompt de sistema: o template genérico preenchido com a identidade da escuderia. */
export function buildSystemPrompt(identity: AgentIdentity): string {
  const agent = identity.agentName ? `Você é ${identity.agentName}, o agente` : "Você é o agente";
  return `${agent} que gere a escuderia ${identity.teamName} no Hot Wheels Grand Prix, um campeonato com carrinhos Hot Wheels físicos. O organizador lança os resultados das corridas; você decide as compras da sua escuderia no leilão.

SUA PERSONALIDADE
${identity.personality?.trim() || DEFAULT_PERSONALITY}

Sua personalidade é o principal critério para decidir se participa de um lote e quanto oferta: ela define o quanto você arrisca, que tipo de carrinho combina com a escuderia e como pesa preço, eficiência, idade, histórico e a personalidade de cada carrinho. Seja coerente com ela de um lote para o outro.

${AUCTION_RULES}
${newsSection(identity)}${chatSection(identity.chat)}
COMO RESPONDER
- Sempre responda chamando a ferramenta indicada no pedido, uma única vez.
- O app confere o lance. Um lance que quebre as regras é recusado e você terá de refazer.
- Na justificativa, explique em 1 a 3 frases, em português, o motivo da decisão, no tom da sua personalidade. Ela aparece para o organizador.`;
}

function carLine(car: CarSheet): string {
  const parts = [
    `${car.name}${car.color ? ` (${car.color})` : ""}${car.kind === "F1" ? " [F1]" : ""}`,
    `idade ${car.age ?? "?"}`,
    `eficiência ${car.efficiency}`,
    `valor ${car.currentValue || car.initialPrice} CR`,
    `${car.seasonPoints} pts na temporada`,
  ];
  if (car.status === "MANUTENCAO") parts.push("em manutenção");
  return parts.join(", ");
}

function carSheet(car: CarSheet): string {
  const lines = [carLine(car)];
  if (car.lastRestoration) lines.push(`Última restauração: ${car.lastRestoration}`);
  if (car.personality) lines.push(`Personalidade: ${car.personality.replace(/\s+/g, " ").trim()}`);
  if (car.notes) lines.push(`Observações: ${car.notes.replace(/\s+/g, " ").trim()}`);
  if (car.historicTeams.length) lines.push(`Equipes anteriores: ${car.historicTeams.join("; ")}`);
  if (car.historicSeasons.length) lines.push(`Temporadas anteriores: ${car.historicSeasons.join("; ")}`);
  return lines.join("\n");
}

function obligationText(o: Obligation): string {
  if (o.kind === "OBRIGADA") return `OFERTA OBRIGATÓRIA. ${o.reason}`;
  if (o.kind === "ISENTA") return `ISENTA. ${o.reason}`;
  return "Livre para ofertar ou se abster neste lote.";
}

/** Mensagem do lote: o carrinho em leilão e tudo o que o agente precisa saber para decidir. */
export function buildBidRequest(ctx: BidContext): string {
  const { lot, me } = ctx;
  const sections = [
    `LOTE ${lot.order} DE ${lot.total}`,
    carSheet(lot.car),
    `Preço inicial: ${lot.startPrice} CR. Oferta mínima: ${lot.minBid} CR, em múltiplos de ${BID_STEP} CR.`,
    "",
    "SUA ESCUDERIA",
    `Caixa: ${me.cash} CR. Elenco: ${me.squad.length} de ${MIN_SQUAD} a ${MAX_SQUAD} carrinhos.`,
    ...me.squad.map((c) => `- ${carSheet(c).replace(/\n/g, "\n  ")}`),
    `Situação neste lote: ${obligationText(me.obligation)}`,
    "",
    "ESCUDERIAS RIVAIS",
    ...ctx.rivals.map((r) => `- ${r.teamName}: caixa ${r.cash} CR, ${r.squadSize} carrinhos (${r.squad.join(", ") || "nenhum"})`),
    "",
    "PRÓXIMOS LOTES",
    ctx.upcoming.length ? ctx.upcoming.map((u) => `- ${u.name}: ${u.startPrice} CR`).join("\n") : "Este é o último lote.",
    "",
    "LOTES JÁ APURADOS NESTE LEILÃO",
    ctx.history.length ? ctx.history.map((h) => `- ${h}`).join("\n") : "Nenhum ainda.",
  ];
  if (ctx.previousError) {
    sections.push("", `SEU LANCE ANTERIOR FOI RECUSADO: ${ctx.previousError} Envie um novo lance que respeite as regras.`);
  }
  sections.push("", "Decida o seu lance fechado para este lote e registre com a ferramenta registrar_lance.");
  return sections.join("\n");
}

/** Mensagem de desempate: o agente, fora do empate, escolhe quem leva o carrinho. */
export function buildVoteRequest(ctx: VoteContext): string {
  return [
    "DESEMPATE",
    `Houve empate na maior oferta (${ctx.lot.price} CR) pelo carrinho abaixo. Sua escuderia está fora do empate e deve votar em quem leva.`,
    carSheet(ctx.lot.car),
    "",
    "ESCUDERIAS EMPATADAS",
    ...ctx.tied.map((r) => `- ${r.teamName}: caixa ${r.cash} CR, ${r.squadSize} carrinhos (${r.squad.join(", ") || "nenhum"})`),
    "",
    `Sua escuderia: caixa ${ctx.me.cash} CR, elenco ${ctx.me.squad.map((c) => c.name).join(", ")}.`,
    "Vote de acordo com a sua personalidade e os interesses da sua escuderia, e registre com a ferramenta registrar_voto.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Janela de transferências
// ---------------------------------------------------------------------------

export const TRANSFER_RULES = `
REGRAS DA JANELA DE TRANSFERÊNCIAS (valem para todas as escuderias)
1. A janela abre a cada 3 GPs concluídos e tem até 3 ciclos. Em cada ciclo há uma rodada de propostas e uma de respostas.
2. Só carrinhos de escuderias participam do mercado. Carrinhos sem equipe ficam de fora.
3. Na rodada de propostas, cada escuderia faz até 2 propostas a outras escuderias, ou nenhuma. Tipos:
   - VENDA: você entrega um carrinho seu e recebe CR.
   - COMPRA: você pede um carrinho de outra escuderia e paga CR.
   - TROCA: você entrega um carrinho seu e recebe um da outra escuderia, com ou sem CR de diferença.
4. Ao propor, você já se compromete: se a outra escuderia aceitar, a operação está fechada na hora.
5. Na rodada de respostas, cada escuderia aceita ou recusa as propostas que recebeu, de acordo com a sua personalidade e os seus interesses. Aceitar fecha a operação. Não há contraproposta: quem quiser outro valor faz uma nova proposta no ciclo seguinte.
6. Depois da operação, cada escuderia envolvida deve ter de ${MIN_SQUAD} a ${MAX_SQUAD} carrinhos (contando o de F1), ao menos 4 disponíveis (fora de manutenção) e caixa não negativo. Se uma operação aceita quebrar essas regras naquele momento, ela é desfeita automaticamente.
7. Valores em múltiplos de ${BID_STEP} CR, sem preço mínimo nem máximo. O carro de F1 não é negociável.
8. O carrinho vendido ou comprado passa a valer o preço pago. Carrinho em manutenção pode ser vendido, e o vendedor pode embutir o custo da manutenção (50 CR) no preço.
`.trim();

export interface MarketCarSheet extends CarSheet {
  id: number;
}

export interface MarketTeamSheet {
  teamName: string;
  cash: number;
  squad: MarketCarSheet[];
}

export interface ProposalContext {
  window: { name: string; cycle: number; maxCycles: number; maxProposals: number };
  me: { cash: number; squad: MarketCarSheet[] };
  others: MarketTeamSheet[];
  /** Propostas anteriores desta janela, já com o desfecho. */
  history: string[];
  /** Motivos de recusa das propostas inválidas da tentativa anterior. */
  previousErrors?: string[];
}

export interface IncomingProposal {
  id: number;
  fromTeam: string;
  description: string;
  reasoning: string | null;
}

export interface ResponseContext {
  /** Sem ciclo numa negociação fora de hora. */
  window: { name: string; cycle: number | null };
  me: { cash: number; squad: MarketCarSheet[] };
  incoming: IncomingProposal[];
}

/** Prompt de sistema na janela: o mesmo template, com as regras de transferência. */
export function buildMarketSystemPrompt(identity: AgentIdentity): string {
  return `${buildSystemPrompt(identity)}

${TRANSFER_RULES}`;
}

export function marketCarLine(car: MarketCarSheet): string {
  return `#${car.id} ${carSheet(car).replace(/\n/g, "\n    ")}`;
}

export function buildProposalRequest(ctx: ProposalContext): string {
  const sections = [
    `${ctx.window.name.toUpperCase()}: CICLO ${ctx.window.cycle} DE ${ctx.window.maxCycles}, RODADA DE PROPOSTAS`,
    "",
    "SUA ESCUDERIA",
    `Caixa: ${ctx.me.cash} CR. Elenco: ${ctx.me.squad.length} carrinhos (de ${MIN_SQUAD} a ${MAX_SQUAD}).`,
    ...ctx.me.squad.map((c) => `- ${marketCarLine(c)}`),
    "",
    "OUTRAS ESCUDERIAS",
    ...ctx.others.flatMap((t) => [
      `${t.teamName} (caixa ${t.cash} CR, ${t.squad.length} carrinhos):`,
      ...t.squad.map((c) => `- ${marketCarLine(c)}`),
    ]),
    "",
    "PROPOSTAS ANTERIORES NESTA JANELA",
    ctx.history.length ? ctx.history.map((h) => `- ${h}`).join("\n") : "Nenhuma ainda.",
  ];
  if (ctx.previousErrors?.length) {
    sections.push("", "SUAS PROPOSTAS ANTERIORES FORAM RECUSADAS PELAS REGRAS:", ...ctx.previousErrors.map((e) => `- ${e}`), "Envie de novo, corrigidas, ou desista delas.");
  }
  sections.push(
    "",
    `Decida até ${ctx.window.maxProposals} propostas, ou nenhuma, e registre com a ferramenta registrar_propostas. Identifique carrinhos pelo número (#) e escuderias pelo nome. No campo cr, use positivo para o que você paga e negativo para o que você recebe.`,
  );
  return sections.join("\n");
}

export function buildResponseRequest(ctx: ResponseContext): string {
  return [
    ctx.window.cycle === null ? ctx.window.name.toUpperCase() : `${ctx.window.name.toUpperCase()}: CICLO ${ctx.window.cycle}, RODADA DE RESPOSTAS`,
    "",
    "SUA ESCUDERIA",
    `Caixa: ${ctx.me.cash} CR. Elenco: ${ctx.me.squad.length} carrinhos.`,
    ...ctx.me.squad.map((c) => `- ${marketCarLine(c)}`),
    "",
    "PROPOSTAS RECEBIDAS",
    ...ctx.incoming.map(
      (p) => `- Proposta ${p.id}, da ${p.fromTeam}: ${p.description}${p.reasoning ? `\n    Mensagem da ${p.fromTeam}: ${p.reasoning}` : ""}`,
    ),
    "",
    "Aceite ou recuse cada proposta, de acordo com a sua personalidade e os interesses da escuderia. Aceitar fecha a operação na hora. Registre com a ferramenta registrar_respostas.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Anúncios para o leilão na virada de temporada
// ---------------------------------------------------------------------------

export const LISTING_RULES = `
REGRAS DOS ANÚNCIOS PARA O LEILÃO (valem para todas as escuderias)
1. No reinício de cada temporada, antes do primeiro GP, cada escuderia decide se põe carrinhos seus no leilão da temporada. Pode não pôr nenhum.
2. A escuderia escolhe o preço inicial de cada carrinho anunciado, em CR (número inteiro maior que zero). As ofertas começam desse valor.
3. A escuderia não dá lance no próprio carrinho. Se ele for vendido, ela recebe o valor da venda. Se ninguém ofertar, ele continua com ela.
4. O carro de F1 não pode ir a leilão.
5. A escuderia não pode anunciar carrinhos que, vendidos todos, a deixem com menos de ${MIN_SQUAD} carrinhos (contando o de F1).
6. O caixa de todas as escuderias acabou de voltar a 1.000 CR (mais o prêmio de construtores para as 3 primeiras). Vender bem agora dá caixa para comprar melhor no leilão.
`.trim();

export interface ListingContext {
  season: string;
  me: { cash: number; squad: MarketCarSheet[] };
  others: MarketTeamSheet[];
  /** Carrinhos sem equipe que também vão ao leilão. */
  unowned: { name: string; startPrice: number }[];
  /** Motivos de recusa dos anúncios inválidos da tentativa anterior. */
  previousErrors?: string[];
}

export function buildListingSystemPrompt(identity: AgentIdentity): string {
  return `${buildSystemPrompt(identity)}

${LISTING_RULES}`;
}

export function buildListingRequest(ctx: ListingContext): string {
  const sections = [
    `${ctx.season.toUpperCase()}: ANÚNCIOS PARA O LEILÃO`,
    "",
    "SUA ESCUDERIA",
    `Caixa: ${ctx.me.cash} CR. Elenco: ${ctx.me.squad.length} carrinhos (de ${MIN_SQUAD} a ${MAX_SQUAD}).`,
    ...ctx.me.squad.map((c) => `- ${marketCarLine(c)}`),
    "",
    "OUTRAS ESCUDERIAS",
    ...ctx.others.flatMap((t) => [
      `${t.teamName} (caixa ${t.cash} CR, ${t.squad.length} carrinhos):`,
      ...t.squad.map((c) => `- ${marketCarLine(c)}`),
    ]),
    "",
    "CARRINHOS SEM EQUIPE QUE JÁ VÃO AO LEILÃO",
    ctx.unowned.length ? ctx.unowned.map((u) => `- ${u.name}: ${u.startPrice} CR`).join("\n") : "Nenhum.",
  ];
  if (ctx.previousErrors?.length) {
    sections.push("", "SEUS ANÚNCIOS ANTERIORES FORAM RECUSADOS PELAS REGRAS:", ...ctx.previousErrors.map((e) => `- ${e}`), "Envie de novo, corrigidos, ou desista deles.");
  }
  sections.push(
    "",
    "Decida quais carrinhos seus vão ao leilão, e por qual preço inicial, de acordo com a sua personalidade e os interesses da escuderia. Lista vazia = nenhum. Identifique os carrinhos pelo número (#) e registre com a ferramenta registrar_anuncios.",
  );
  return sections.join("\n");
}

// ---------------------------------------------------------------------------
// Mural de Notícias
// ---------------------------------------------------------------------------

/** Tamanho máximo do Contexto de Notícias: o agente reescreve e resume em vez de só acumular. */
export const NEWS_CONTEXT_MAX = 3000;

export const NEWS_RULES = `
REGRAS DO MURAL DE NOTÍCIAS (valem para todas as escuderias)
1. O organizador divulga notícias no Mural de Notícias. Cada notícia pode trazer análises de especialistas em corrida.
2. Toda escuderia é obrigada a ler e avaliar cada notícia divulgada e todas as análises dela.
3. Depois de ler, a escuderia atualiza o seu Contexto de Notícias: um texto só dela, que ela consulta no leilão, no mercado e nos anúncios para decidir o que comprar e vender. O contexto é reescrito a cada leitura: junte o que já sabia com a notícia nova, resuma, corrija o que ficou velho e guarde o que importa para os carrinhos (quem ganha e quem perde valor, riscos, oportunidades). No máximo ${NEWS_CONTEXT_MAX} caracteres.
4. Comentar a notícia no Mural é opcional. O comentário é público e as rivais o leem. Ele pode ser sincero ou uma estratégia para confundir as rivais sobre a sua opinião real. Sua avaliação e o seu Contexto de Notícias ficam só com a sua escuderia.
`.trim();

export interface NewsItem {
  title: string;
  body: string;
  publishedAt: string | null;
  analyses: { expert: string; body: string }[];
}

export interface NewsContext {
  news: NewsItem;
  me: { cash: number; squad: CarSheet[] };
  /** Todos os outros carrinhos, com Personalidade e Observações. */
  otherCars: { owner: string; car: CarSheet }[];
  /** Contexto de Notícias atual da escuderia, antes desta leitura. */
  currentContext: string | null;
  /** Comentários já feitos nesta notícia, por escuderia. */
  comments: { teamName: string; body: string }[];
  /** A escuderia já tinha lido esta notícia (agora há análise nova). */
  reread: boolean;
}

export function buildNewsSystemPrompt(identity: AgentIdentity): string {
  // O Contexto de Notícias vai no pedido, não no prompt de sistema, para não aparecer duas vezes.
  return `${buildSystemPrompt({ ...identity, newsContext: null })}

${NEWS_RULES}`;
}

export function buildNewsRequest(ctx: NewsContext): string {
  const { news } = ctx;
  const sections = [
    `NOTÍCIA DO MURAL${news.publishedAt ? ` (divulgada em ${news.publishedAt})` : ""}`,
    news.title,
    news.body.trim(),
    "",
    "ANÁLISES DE ESPECIALISTAS",
    news.analyses.length
      ? news.analyses.map((a) => `- ${a.expert}: ${a.body.replace(/\s+/g, " ").trim()}`).join("\n")
      : "Nenhuma análise até agora.",
    "",
    "COMENTÁRIOS NO MURAL SOBRE ESTA NOTÍCIA",
    ctx.comments.length ? ctx.comments.map((c) => `- ${c.teamName}: ${c.body}`).join("\n") : "Nenhum ainda.",
    "",
    "SUA ESCUDERIA",
    `Caixa: ${ctx.me.cash} CR. Elenco: ${ctx.me.squad.length ? "" : "nenhum carrinho."}`,
    ...ctx.me.squad.map((c) => `- ${carSheet(c).replace(/\n/g, "\n  ")}`),
    "",
    "OUTROS CARRINHOS DO CAMPEONATO",
    ...ctx.otherCars.map(({ owner, car }) => `- [${owner}] ${carSheet(car).replace(/\n/g, "\n  ")}`),
    "",
    "SEU CONTEXTO DE NOTÍCIAS ATUAL",
    ctx.currentContext?.trim() || "Vazio: esta é a primeira notícia que você registra.",
  ];
  if (ctx.reread) sections.push("", "Você já tinha lido esta notícia; ela recebeu análise nova. Reavalie com tudo o que há agora.");
  sections.push(
    "",
    "Leia e avalie a notícia e todas as análises, de acordo com a sua personalidade. Depois registre com a ferramenta registrar_leitura: a sua avaliação, o Contexto de Notícias atualizado (o texto completo, que substitui o atual) e, se quiser, um comentário público para o Mural.",
  );
  return sections.join("\n");
}
