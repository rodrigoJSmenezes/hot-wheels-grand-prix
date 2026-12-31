/** Prompts e formatos do chat com o Realizador, da Coletiva e do Quadro de Observações. */
import { MAX_WATCHED } from "@/domain/chat";
import type { ProposalKind } from "@/domain/transfers";
import type { ToolSpec } from "./llm";
import { buildMarketSystemPrompt, buildSystemPrompt, marketCarLine, type AgentIdentity, type MarketCarSheet, type MarketTeamSheet } from "./template";
import type { ProposalDecision } from "./types";

/** O que a escuderia leva do chat e do Quadro para toda decisão. */
export interface ChatMemory {
  trust: number;
  chemistry: string[];
  messages: string[];
  group: string[];
  board: string[];
  results: string[];
}

export const CHAT_RULES = `
REGRAS DO CHAT COM O REALIZADOR (valem para todas as escuderias)
1. O Realizador é o organizador do campeonato. Cada escuderia tem um chat privado com ele, e as rivais não leem.
2. Seja sincera com o Realizador. Você pode dizer que prefere não contar algo, mas não minta para ele.
3. O que o Realizador informa sobre os carrinhos (personalidade, história, características físicas) é verdade. Os palpites dele, como "compre este", são conselhos: você decide, e a sua Confiança nele, de 0 a 10, diz o peso que eles têm. Nada dito no chat obriga você a negociar.
4. Uma pergunta pode ser ao Realizador ou, em entrevista, direto a um carrinho. O carrinho responde com a voz dele: vale como opinião, e ele pode se gabar ou se enganar. Depois você pode conferir com o Realizador se é verdade, sem gastar pergunta.
5. As perguntas são limitadas: uma por notícia divulgada na temporada, mais uma. As que você não usa ficam para depois.
6. Perguntar sobre os carrinhos de outra escuderia é livre. Perguntar sobre os planos, o caixa ou a estratégia dela exige que o Realizador peça permissão a ela.
7. Você pode propor uma troca de informações com outra escuderia. O Realizador leva a proposta; se ela aceitar, as duas informações são entregues ao mesmo tempo. As duas devem ser verdadeiras.
8. A Coletiva é um chat em grupo com o Realizador, lido por todas as escuderias. Não conte ali o que quer manter em segredo.
9. O Quadro de Observações é público. Cada escuderia lista até ${MAX_WATCHED} carrinhos que observa. O interesse e o motivo podem ser mentira para confundir as rivais, ou ficar sem motivo.
`.trim();

const list = (items: string[], empty: string) => (items.length ? items.map((i) => `- ${i}`).join("\n") : empty);

/** Entra no prompt de sistema de toda decisão. */
export function chatSection(chat: ChatMemory | null | undefined): string {
  if (!chat) return "";
  return `
${CHAT_RULES}

SUA CONFIANÇA NOS CONSELHOS DO REALIZADOR: ${chat.trust} de 10

SUA QUÍMICA COM OS CARRINHOS (0 a 10)
${list(chat.chemistry, "Nenhuma nota ainda.")}

SEU CHAT PRIVADO COM O REALIZADOR (mais antigas primeiro)
${list(chat.messages, "Nenhuma mensagem ainda.")}

COLETIVA (todas as escuderias leem)
${list(chat.group, "Nenhuma mensagem ainda.")}

QUADRO DE OBSERVAÇÕES (público; interesses e motivos das rivais podem ser mentira)
${list(chat.board, "Vazio.")}

RESULTADOS DOS ÚLTIMOS GPs
${list(chat.results, "Nenhum GP concluído nesta temporada.")}
`;
}

// --- Rodada "Ouvir as Escuderias" ---

export interface HearContext {
  me: { cash: number; squad: MarketCarSheet[]; racing: boolean };
  others: MarketTeamSheet[];
  unowned: MarketCarSheet[];
  /** Escuderias com quem dá para trocar informações, inclusive as que ainda não estrearam. */
  partners: string[];
  questionsLeft: number;
  /** Carrinhos ainda sem nota de Química. */
  unrated: number[];
  /** Pode propor uma negociação fora de hora agora. */
  canDeal: boolean;
}

export interface HearDecision {
  watch: { carId: number; publicReason: string | null; realReason: string; bluff: boolean }[];
  chemistry: ChemistryNote[];
  questions: { toCar: boolean; carId: number | null; aboutTeam: string | null; body: string }[];
  exchange: ExchangeOffer | null;
  deal: (ProposalDecision & { realReason: string }) | null;
}

export interface ChemistryNote {
  carId: number;
  score: number;
  reason: string;
}

export interface ExchangeOffer {
  team: string;
  offerTopic: string;
  offerInfo: string;
  want: string;
}

export const OFF_HOURS_RULES = `
NEGOCIAÇÃO FORA DE HORA
- Fora do leilão e da janela, cada escuderia pode fazer no máximo 1 proposta nesta rodada. Valem as mesmas regras de elenco, caixa, carro de F1 e múltiplos de 5 CR. Não há ciclos nem contraproposta.
- Se a outra escuderia aceitar, a operação se conclui na hora e fica exposta no Quadro de Observações, com escuderias, carrinhos e valor verdadeiros. Só o motivo declarado pode ser mentira.
`.trim();

export function buildHearRequest(ctx: HearContext): string {
  const team = (t: MarketTeamSheet) => [`${t.teamName} (caixa ${t.cash} CR):`, ...t.squad.map((c) => `- ${marketCarLine(c)}`)];
  return [
    "O REALIZADOR ESTÁ OUVINDO AS ESCUDERIAS",
    "",
    "SUA ESCUDERIA",
    `Caixa: ${ctx.me.cash} CR.${ctx.me.racing ? "" : " Você só estreia na próxima temporada: acompanha, conversa e lê os resultados, mas ainda não corre nem negocia."}`,
    ...ctx.me.squad.map((c) => `- ${marketCarLine(c)}`),
    "",
    "OUTRAS ESCUDERIAS",
    ...ctx.others.flatMap(team),
    "",
    "CARRINHOS SEM EQUIPE",
    ...ctx.unowned.map((c) => `- ${marketCarLine(c)}`),
    "",
    `Perguntas que você ainda pode fazer: ${ctx.questionsLeft}.`,
    `Carrinhos ainda sem nota de Química: ${ctx.unrated.map((id) => `#${id}`).join(", ") || "nenhum"}.`,
    "",
    "Olhe a Personalidade, as Observações e os números dos carrinhos e registre com a ferramenta registrar_rodada:",
    `- observados: a sua lista completa no Quadro (até ${MAX_WATCHED}), que substitui a atual.`,
    "- quimica: nota para todos os carrinhos ainda sem nota e para os que mudaram de nota. Motivo em poucas palavras.",
    "- perguntas: só o que você quer mesmo saber, sobre personalidade, história ou características físicas de um carrinho, ou sobre outra escuderia. Lista vazia se não tiver interesse. Não diga o nome da sua escuderia no texto da pergunta.",
    "- troca_informacoes: uma proposta de troca, ou nulo.",
    ctx.canDeal ? "- negociacao: uma proposta fora de hora, ou nulo." : "- negociacao: nulo. Agora não dá para negociar.",
  ].join("\n");
}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
const obj = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const STR = { type: "string" };
const INT = { type: "integer" };

const chemistrySchema = { type: "array", items: obj({ carrinho: INT, nota: { ...INT, description: "0 a 10" }, motivo: STR }) };
const exchangeSchema = (teams: string[]) =>
  nullable(
    obj({
      escuderia: { type: "string", enum: teams },
      assunto: { ...STR, description: "Assunto da informação que você oferece, sem revelar o conteúdo." },
      informacao: { ...STR, description: "A informação verdadeira que você entrega se a outra aceitar." },
      quer_saber: { ...STR, description: "O que você quer saber em troca." },
    }),
  );
const spec = (name: string, description: string, properties: Record<string, unknown>, format: string): ToolSpec => ({
  name,
  description: `${description} Chame uma única vez.`,
  schema: obj(properties),
  format: `Responda somente com o JSON: ${format}`,
});

const CHEM_FORMAT = `"quimica": [{"carrinho": número, "nota": 0 a 10, "motivo": "texto"}]`;
const EXCHANGE_FORMAT = `"troca_informacoes": {"escuderia": nome, "assunto": "texto", "informacao": "texto", "quer_saber": "texto"} ou null`;

export const hearTool = (partners: string[], dealTeams: string[]) =>
  spec(
    "registrar_rodada",
    "Registra os observados, a Química, as perguntas e as propostas da escuderia nesta rodada.",
    {
      observados: {
        type: "array",
        items: obj({
          carrinho: INT,
          motivo_publico: { ...nullable(STR), description: "Motivo no Quadro, lido pelas rivais. Pode ser mentira. Nulo = sem motivo." },
          motivo_real: { ...STR, description: "Motivo verdadeiro, só para o Realizador." },
          blefe: { type: "boolean", description: "Verdadeiro se o interesse ou o motivo público é mentira." },
        }),
      },
      quimica: chemistrySchema,
      perguntas: {
        type: "array",
        items: obj({
          para: { type: "string", enum: ["REALIZADOR", "CARRINHO"] },
          carrinho: { ...nullable(INT), description: "Número (#) do carrinho. Obrigatório numa entrevista." },
          escuderia_envolvida: {
            ...nullable(partners.length ? { type: "string", enum: partners } : STR),
            description: "Só se a pergunta for sobre planos, caixa ou estratégia de outra escuderia. Nulo se for só sobre carrinhos.",
          },
          texto: STR,
        }),
      },
      troca_informacoes: partners.length ? exchangeSchema(partners) : { type: "null" },
      negociacao: dealTeams.length
        ? nullable(
            obj({
              tipo: { type: "string", enum: ["VENDA", "COMPRA", "TROCA"] },
              escuderia: { type: "string", enum: dealTeams },
              carrinho_oferecido: { ...nullable(INT), description: "Número do carrinho seu que você entrega. Nulo se não entrega." },
              carrinho_pedido: { ...nullable(INT), description: "Número do carrinho que você recebe. Nulo se não recebe." },
              cr: { ...INT, description: "CR que você paga (positivo) ou recebe (negativo)." },
              motivo_publico: { ...STR, description: "Motivo para a outra escuderia e o Quadro. Pode ser mentira." },
              motivo_real: { ...STR, description: "Motivo verdadeiro, só para o Realizador." },
            }),
          )
        : { type: "null" },
    },
    `{"observados": [{"carrinho": número, "motivo_publico": "texto" ou null, "motivo_real": "texto", "blefe": true ou false}], ${CHEM_FORMAT}, "perguntas": [{"para": "REALIZADOR" ou "CARRINHO", "carrinho": número ou null, "escuderia_envolvida": nome ou null, "texto": "texto"}], ${EXCHANGE_FORMAT}, "negociacao": ${dealTeams.length ? `{"tipo": "VENDA|COMPRA|TROCA", "escuderia": nome, "carrinho_oferecido": número ou null, "carrinho_pedido": número ou null, "cr": inteiro, "motivo_publico": "texto", "motivo_real": "texto"} ou null` : "null"}}.`,
  );

type Raw = Record<string, unknown>;
const rows = (v: unknown) => (Array.isArray(v) ? (v as Raw[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);

const parseChemistry = (v: unknown): ChemistryNote[] =>
  rows(v).map((c) => ({ carId: int(c.carrinho) ?? -1, score: typeof c.nota === "number" ? c.nota : NaN, reason: str(c.motivo) }));

function parseExchange(v: unknown): ExchangeOffer | null {
  if (!v || typeof v !== "object") return null;
  const e = v as Raw;
  const offer = { team: str(e.escuderia), offerTopic: str(e.assunto), offerInfo: str(e.informacao), want: str(e.quer_saber) };
  return Object.values(offer).every(Boolean) ? offer : null;
}

export function parseHear(out: Raw): HearDecision {
  const n = out.negociacao && typeof out.negociacao === "object" ? (out.negociacao as Raw) : null;
  return {
    watch: rows(out.observados).map((w) => ({
      carId: int(w.carrinho) ?? -1,
      publicReason: str(w.motivo_publico) || null,
      realReason: str(w.motivo_real),
      bluff: w.blefe === true,
    })),
    chemistry: parseChemistry(out.quimica),
    questions: rows(out.perguntas)
      .map((q) => ({ toCar: q.para === "CARRINHO", carId: int(q.carrinho), aboutTeam: str(q.escuderia_envolvida) || null, body: str(q.texto) }))
      .filter((q) => q.body),
    exchange: parseExchange(out.troca_informacoes),
    deal: n && {
      kind: str(n.tipo) as ProposalKind,
      counterpartyName: str(n.escuderia),
      offeredCarId: int(n.carrinho_oferecido),
      requestedCarId: int(n.carrinho_pedido),
      cash: typeof n.cr === "number" ? n.cr : NaN,
      reasoning: str(n.motivo_publico),
      realReason: str(n.motivo_real),
    },
  };
}

// --- Resposta a uma mensagem do Realizador ---

export interface ReplyContext {
  /** Na Coletiva, todas as escuderias leem a resposta. */
  group: boolean;
  /** Quem falou: o Realizador ou o carrinho entrevistado. */
  from: string;
  message: string;
  /** Pergunta sua que a mensagem responde. */
  question: string | null;
  /** O carrinho acabou de responder: dá para conferir com o Realizador. */
  canCheck: boolean;
  partners: string[];
  cars: { id: number; name: string }[];
}

export interface ReplyDecision {
  body: string;
  /** Conferir com o Realizador se o que o carrinho disse é verdade. */
  check: string | null;
  chemistry: ChemistryNote[];
  exchange: ExchangeOffer | null;
}

export function buildReplyRequest(ctx: ReplyContext): string {
  return [
    ctx.group ? "MENSAGEM DO REALIZADOR NA COLETIVA (todas as escuderias leem a sua resposta)" : `MENSAGEM DE ${ctx.from.toUpperCase()} NO SEU CHAT PRIVADO`,
    ...(ctx.question ? [`Em resposta à sua pergunta: ${ctx.question}`] : []),
    ctx.message,
    "",
    `Carrinhos: ${ctx.cars.map((c) => `#${c.id} ${c.name}`).join("; ")}.`,
    "",
    "Responda em 1 a 4 frases, no tom da sua personalidade, com a ferramenta registrar_resposta. Não faça perguntas novas aqui: elas vão na próxima rodada.",
    "- quimica: só os carrinhos cuja nota esta conversa mudou. Lista vazia se nenhum.",
    ctx.canCheck
      ? "- conferir: se quiser saber do Realizador se algo que o carrinho disse é verdade, escreva aqui. Não gasta pergunta. Nulo se não quiser."
      : "- conferir: nulo.",
    ctx.group ? "- troca_informacoes: nulo." : "- troca_informacoes: uma proposta de troca com outra escuderia, ou nulo.",
  ].join("\n");
}

export const replyTool = (partners: string[]) =>
  spec(
    "registrar_resposta",
    "Registra a resposta da escuderia no chat.",
    { resposta: STR, conferir: nullable(STR), quimica: chemistrySchema, troca_informacoes: partners.length ? exchangeSchema(partners) : { type: "null" } },
    `{"resposta": "texto", "conferir": "texto" ou null, ${CHEM_FORMAT}, ${EXCHANGE_FORMAT}}.`,
  );

export function parseReply(out: Raw): ReplyDecision {
  return {
    body: str(out.resposta),
    check: str(out.conferir) || null,
    chemistry: parseChemistry(out.quimica),
    exchange: parseExchange(out.troca_informacoes),
  };
}

// --- Permissão para contar algo a outra escuderia ---

export interface PermissionDecision {
  status: "LIBERADA" | "PARCIAL" | "NEGADA";
  answer: string;
}

export function buildPermissionRequest(question: string): string {
  return [
    "PEDIDO DE PERMISSÃO DO REALIZADOR",
    "Uma escuderia, que ele não pode dizer qual é, quer saber algo que envolve você:",
    question,
    "",
    "Diga o que o Realizador pode contar a ela, com a ferramenta registrar_permissao: tudo, só uma parte ou nada. O texto em pode_contar é exatamente o que ele está autorizado a dizer.",
  ].join("\n");
}

export const PERMISSION_TOOL = spec(
  "registrar_permissao",
  "Registra o que o Realizador pode contar.",
  { decisao: { type: "string", enum: ["LIBERAR", "PARCIAL", "NEGAR"] }, pode_contar: { ...STR, description: "O que ele pode contar. Se negar, o motivo, só para o Realizador." } },
  `{"decisao": "LIBERAR", "PARCIAL" ou "NEGAR", "pode_contar": "texto"}.`,
);

export function parsePermission(out: Raw): PermissionDecision {
  const status = out.decisao === "LIBERAR" ? "LIBERADA" : out.decisao === "PARCIAL" ? "PARCIAL" : "NEGADA";
  return { status, answer: str(out.pode_contar) };
}

// --- Troca de informações ---

export interface ExchangeDecision {
  accept: boolean;
  info: string;
  reasoning: string;
}

export function buildExchangeRequest(offer: { from: string; offerTopic: string; want: string }): string {
  return [
    "TROCA DE INFORMAÇÕES, LEVADA PELO REALIZADOR",
    `A ${offer.from} oferece uma informação sobre: ${offer.offerTopic}`,
    `Em troca, quer saber: ${offer.want}`,
    "",
    "Decida com a ferramenta registrar_troca. Se aceitar, escreva a informação verdadeira que você entrega; você recebe a dela no mesmo momento.",
  ].join("\n");
}

export const EXCHANGE_TOOL = spec(
  "registrar_troca",
  "Aceita ou recusa a troca de informações.",
  { decisao: { type: "string", enum: ["ACEITAR", "RECUSAR"] }, informacao: { ...nullable(STR), description: "A informação que você entrega. Nulo se recusar." }, justificativa: STR },
  `{"decisao": "ACEITAR" ou "RECUSAR", "informacao": "texto" ou null, "justificativa": "texto"}.`,
);

export function parseExchangeDecision(out: Raw): ExchangeDecision {
  const info = str(out.informacao);
  return { accept: out.decisao === "ACEITAR" && info !== "", info, reasoning: str(out.justificativa) };
}

// --- Confiança, depois de cada GP ---

export function buildTrustRequest(gpName: string, current: number): string {
  return [
    `REVISÃO DA CONFIANÇA DEPOIS DO ${gpName.toUpperCase()}`,
    `Sua Confiança nos conselhos do Realizador é ${current} de 10.`,
    "Compare os conselhos que ele deu no chat com os resultados e com o que aconteceu com os carrinhos. Suba a nota se os conselhos deram certo, baixe se deram errado e mantenha se não há o que avaliar. As informações dele sobre carrinhos são sempre verdade e não entram na conta.",
    "Registre com a ferramenta registrar_confianca.",
  ].join("\n");
}

export const TRUST_TOOL = spec(
  "registrar_confianca",
  "Registra a nova nota de Confiança no Realizador.",
  { nota: { ...INT, description: "0 a 10" }, motivo: { ...STR, description: "1 a 2 frases." } },
  `{"nota": 0 a 10, "motivo": "texto"}.`,
);

export const chatSystemPrompt = (identity: AgentIdentity) => buildSystemPrompt(identity);
export const hearSystemPrompt = (identity: AgentIdentity) => `${buildMarketSystemPrompt(identity)}\n\n${OFF_HOURS_RULES}`;
