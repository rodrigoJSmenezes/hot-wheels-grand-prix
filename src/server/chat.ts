/**
 * Chat do Realizador com as Escuderias: rodada "Ouvir as Escuderias", chat privado, Coletiva,
 * permissões, troca de informações, negociação fora de hora e Confiança.
 *
 * As mensagens são gravadas antes de chamar os agentes: se um deles falhar, nada do que o
 * Realizador escreveu se perde, e dá para pedir a resposta de novo.
 */
import type { Prisma, Team } from "@prisma/client";
import { agentBackend, type AgentBackend } from "@/agents";
import type { ChemistryNote, ExchangeOffer, HearDecision } from "@/agents/chat";
import type { AgentIdentity, MarketCarSheet } from "@/agents/template";
import {
  ANSWERABLE_KINDS,
  answerBlock,
  clampScore,
  cleanWatchList,
  COUNTED_KINDS,
  INITIAL_TRUST,
  offHoursBlock,
  questionsLeft,
} from "@/domain/chat";
import { describeProposal, validateProposal, type Proposal } from "@/domain/transfers";
import { AgentSetupError, isSetupError, loadCarSheets } from "./agent-context";
import { carLabel } from "./cars";
import { db } from "./db";
import { getActiveSeason } from "./gps";
import { loadIdentities } from "./news";
import { applyOperation, fromDecision, marketState } from "./transfers";

type Tx = Prisma.TransactionClient;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function required(body: string | null): string {
  if (!body?.trim()) throw new Error("Escreva a mensagem.");
  return body.trim();
}

/** Escuderias que conversam: as da temporada e as que aguardam a estreia. */
export function chatTeams() {
  return db.team.findMany({ where: { status: { in: ["ATIVA", "AGUARDANDO"] } }, orderBy: { name: "asc" } });
}

/** Perguntas que restam a uma escuderia na temporada. */
export async function questionsLeftOf(teamId: number, tx: Tx = db): Promise<number> {
  const season = await tx.season.findFirstOrThrow({ where: { status: "ATIVA" }, orderBy: { id: "desc" } });
  const since = { gte: season.createdAt };
  const [news, asked] = await Promise.all([
    tx.news.count({ where: { status: "PUBLICADA", publishedAt: since } }),
    tx.chatMessage.count({ where: { room: "TEAM", teamId, author: "ESCUDERIA", kind: { in: COUNTED_KINDS }, createdAt: since } }),
  ]);
  return questionsLeft(news, asked);
}

/** Perguntas das escuderias que ainda esperam resposta. */
export function pendingQuestions() {
  return db.chatMessage.findMany({
    where: { room: "TEAM", author: "ESCUDERIA", kind: { in: ANSWERABLE_KINDS }, answered: false },
    orderBy: { id: "asc" },
  });
}

async function saveChemistry(tx: Tx, teamId: number, notes: ChemistryNote[], carIds: Set<number>) {
  for (const n of notes) {
    const score = clampScore(n.score);
    if (score === null || !carIds.has(n.carId)) continue;
    await tx.chemistry.upsert({
      where: { teamId_carId: { teamId, carId: n.carId } },
      create: { teamId, carId: n.carId, score, reason: n.reason },
      update: { score, reason: n.reason },
    });
  }
}

/** Registra a troca pedida, se a outra escuderia existe e não há outra igual esperando. */
async function saveExchange(tx: Tx, teamId: number, offer: ExchangeOffer | null, teams: Team[]) {
  const target = offer && teams.find((t) => t.name === offer.team && t.id !== teamId);
  if (!offer || !target) return;
  if (await tx.infoExchange.findFirst({ where: { requesterId: teamId, targetId: target.id, status: "PENDENTE" } })) return;
  await tx.infoExchange.create({
    data: { requesterId: teamId, targetId: target.id, offerTopic: offer.offerTopic, offerInfo: offer.offerInfo, want: offer.want },
  });
}

async function marketOpen(tx: Tx = db) {
  const [auction, window] = await Promise.all([
    tx.auction.count({ where: { status: "ABERTO" } }),
    tx.transferWindow.count({ where: { status: "ABERTA" } }),
  ]);
  return { auctionOpen: auction > 0, windowOpen: window > 0 };
}

// --- Rodada "Ouvir as Escuderias" ---

/**
 * Cada escuderia atualiza os observados e a Química, faz perguntas e pode propor uma troca de
 * informações. Com `deals`, também negocia fora de hora (no máximo 1 proposta cada).
 */
export async function hearTeams({ deals }: { deals: boolean }, backend: AgentBackend = agentBackend()) {
  const [teams, { cars, sheet }, identityOf, open, chemistry] = await Promise.all([
    chatTeams(),
    loadCarSheets(),
    loadIdentities(),
    marketOpen(),
    db.chemistry.findMany(),
  ]);
  const squad = (teamId: number | null): MarketCarSheet[] => cars.filter((c) => c.teamId === teamId).map((c) => ({ ...sheet(c), id: c.id }));
  const carIds = new Set(cars.map((c) => c.id));
  const racing = teams.filter((t) => t.status === "ATIVA");

  const heard = await Promise.all(
    teams.map(async (team) => {
      const left = await questionsLeftOf(team.id);
      const canDeal = deals && offHoursBlock({ teamStatus: team.status, ...open }) === null;
      try {
        const decision = await backend.hear(identityOf(team), {
          me: { cash: team.cash, squad: squad(team.id), racing: team.status === "ATIVA" },
          others: racing.filter((t) => t.id !== team.id).map((t) => ({ teamName: t.name, cash: t.cash, squad: squad(t.id) })),
          unowned: squad(null),
          partners: teams.filter((t) => t.id !== team.id).map((t) => t.name),
          questionsLeft: left,
          unrated: cars.filter((c) => !chemistry.some((n) => n.teamId === team.id && n.carId === c.id)).map((c) => c.id),
          canDeal,
        });
        return { team, canDeal, decision, note: null };
      } catch (error) {
        if (isSetupError(error)) throw new AgentSetupError(error);
        return { team, canDeal, decision: null, note: errorText(error) };
      }
    }),
  );

  let questions = 0;
  for (const { team, decision } of heard) {
    if (!decision) continue;
    questions += await db.$transaction((tx) => saveHearing(tx, team, decision, teams, carIds));
  }
  const proposals = heard.flatMap((h) => (h.canDeal && h.decision?.deal ? [{ team: h.team, deal: h.decision.deal }] : []));
  const closed = await runOffHoursDeals(proposals, identityOf, backend);
  return { questions, closed, failed: heard.filter((h) => h.note !== null).map((h) => h.team.name) };
}

async function saveHearing(tx: Tx, team: Team, d: HearDecision, teams: Team[], carIds: Set<number>): Promise<number> {
  await tx.watchEntry.deleteMany({ where: { teamId: team.id } });
  await tx.watchEntry.createMany({ data: cleanWatchList(d.watch, carIds).map((w) => ({ ...w, teamId: team.id })) });
  await saveChemistry(tx, team.id, d.chemistry, carIds);
  await saveExchange(tx, team.id, d.exchange, teams);

  const valid = d.questions.filter((q) => (q.carId === null ? !q.toCar : carIds.has(q.carId)));
  const allowed = valid.slice(0, await questionsLeftOf(team.id, tx));
  for (const q of allowed) {
    // Só pergunta feita ao Realizador pode envolver os planos de outra escuderia.
    const about = q.toCar ? undefined : teams.find((t) => t.name === q.aboutTeam && t.id !== team.id);
    await tx.chatMessage.create({
      data: { room: "TEAM", teamId: team.id, author: "ESCUDERIA", kind: q.toCar ? "ENTREVISTA" : "PERGUNTA", carId: q.carId, aboutTeamId: about?.id ?? null, body: q.body },
    });
  }
  return allowed.length;
}

/** Confere as propostas, pede a resposta da outra escuderia e conclui os aceites, um por vez. */
async function runOffHoursDeals(
  proposals: { team: Team; deal: NonNullable<HearDecision["deal"]> }[],
  identityOf: (team: Team) => AgentIdentity,
  backend: AgentBackend,
): Promise<number> {
  if (proposals.length === 0) return 0;
  const { teams, cars, marketTeams, marketCars } = await marketState();
  const { cars: sheetCars, sheet } = await loadCarSheets();
  const idByName = new Map(teams.map((t) => [t.name.toLowerCase(), t.id]));
  const teamName = (id: number) => teams.find((t) => t.id === id)?.name ?? `#${id}`;
  const carName = (id: number) => {
    const car = cars.find((c) => c.id === id);
    return car ? carLabel(car) : `#${id}`;
  };

  const pending: { id: number; proposal: Proposal; publicReason: string | null }[] = [];
  for (const { team, deal } of proposals) {
    const proposal = fromDecision(deal, team.id, idByName);
    if (typeof proposal === "string") continue; // Escuderia inexistente: não há a quem registrar.
    const errors = validateProposal(proposal, marketTeams, marketCars);
    const publicReason = deal.reasoning || null;
    const row = await db.offHoursDeal.create({
      data: {
        ...proposal,
        cash: Number.isInteger(proposal.cash) ? proposal.cash : 0,
        // Fica recusada até o aceite: se a rodada cair no meio, nada fica em aberto.
        status: errors.length ? "INVALIDA" : "RECUSADA",
        publicReason,
        realReason: deal.realReason || null,
        responseReasoning: errors.length ? null : "Sem resposta.",
        notes: errors.join(" ") || null,
      },
    });
    if (errors.length === 0) pending.push({ id: row.id, proposal, publicReason });
  }

  const answers = await Promise.all(
    teams.map(async (team) => {
      const incoming = pending.filter((p) => p.proposal.counterpartyId === team.id);
      if (incoming.length === 0) return [];
      try {
        return await backend.respond(identityOf(team), {
          window: { name: "Negociação fora de hora", cycle: null },
          me: { cash: team.cash, squad: sheetCars.filter((c) => c.teamId === team.id).map((c) => ({ ...sheet(c), id: c.id })) },
          incoming: incoming.map((p) => ({
            id: p.id,
            fromTeam: teamName(p.proposal.proposerId),
            description: describeProposal(p.proposal, teamName, carName),
            reasoning: p.publicReason,
          })),
        }).then((list) => list.filter((a) => incoming.some((p) => p.id === a.proposalId)));
      } catch (error) {
        if (isSetupError(error)) throw new AgentSetupError(error);
        return []; // Sem resposta: a proposta fica recusada.
      }
    }),
  );
  const byId = new Map(answers.flat().map((a) => [a.proposalId, a]));

  let closed = 0;
  for (const p of pending) {
    const answer = byId.get(p.id);
    if (!answer) continue;
    const responseReasoning = answer.reasoning;
    if (!answer.accept) {
      await db.offHoursDeal.update({ where: { id: p.id }, data: { responseReasoning } });
      continue;
    }
    try {
      await db.$transaction(async (tx) => {
        const block = offHoursBlock({ teamStatus: "ATIVA", ...(await marketOpen(tx)) });
        if (block) throw new Error(block);
        await applyOperation(tx, p.proposal, "Fora de hora");
        await tx.offHoursDeal.update({ where: { id: p.id }, data: { status: "CONCLUIDA", responseReasoning } });
      });
      closed++;
    } catch (error) {
      await db.offHoursDeal.update({ where: { id: p.id }, data: { status: "INVALIDA", responseReasoning, notes: `Aceita, mas desfeita: ${errorText(error)}` } });
    }
  }
  return closed;
}

// --- Chat privado ---

/** Pede à escuderia a resposta a uma mensagem do Realizador (ou do carrinho) já gravada. */
async function requestReply(messageId: number, backend: AgentBackend) {
  const message = await db.chatMessage.findUniqueOrThrow({ where: { id: messageId } });
  const [teams, cars, identityOf] = await Promise.all([chatTeams(), db.car.findMany(), loadIdentities()]);
  const team = teams.find((t) => t.id === message.teamId);
  if (!team) throw new Error("Escuderia não encontrada.");
  const question = message.replyToId ? await db.chatMessage.findUnique({ where: { id: message.replyToId } }) : null;
  const fromCar = message.author === "CARRINHO";
  const car = cars.find((c) => c.id === message.carId);
  let reply;
  try {
    reply = await backend.reply(identityOf(team), {
      group: false,
      from: fromCar && car ? `carrinho ${carLabel(car)}` : "Realizador",
      message: message.body,
      question: question?.body ?? null,
      canCheck: fromCar,
      partners: teams.filter((t) => t.id !== team.id).map((t) => t.name),
      cars: cars.map((c) => ({ id: c.id, name: carLabel(c) })),
    });
  } catch (error) {
    if (isSetupError(error)) throw new AgentSetupError(error);
    throw new Error(`Mensagem enviada, mas a ${team.name} não respondeu (${errorText(error)}). Use "Pedir a resposta de novo".`);
  }
  await db.$transaction(async (tx) => {
    const base = { room: "TEAM", teamId: team.id, author: "ESCUDERIA", replyToId: message.id };
    if (await tx.chatMessage.findFirst({ where: { replyToId: message.id, author: "ESCUDERIA" } })) return;
    await tx.chatMessage.create({ data: { ...base, body: reply.body || "Recebido." } });
    if (fromCar && reply.check) await tx.chatMessage.create({ data: { ...base, kind: "CHECAGEM", carId: message.carId, body: reply.check } });
    await saveChemistry(tx, team.id, reply.chemistry, new Set(cars.map((c) => c.id)));
    await saveExchange(tx, team.id, reply.exchange, teams);
  });
}

/** O Realizador escreve a uma escuderia, que responde na hora. */
export async function sendMessage(teamId: number, body: string | null, backend: AgentBackend = agentBackend()) {
  const message = await db.chatMessage.create({ data: { room: "TEAM", teamId, author: "REALIZADOR", body: required(body) } });
  await requestReply(message.id, backend);
}

/** Responde a uma pergunta. Numa entrevista, quem fala é o carrinho. */
export async function answerQuestion(questionId: number, body: string | null, backend: AgentBackend = agentBackend()) {
  const text = required(body);
  const message = await db.$transaction(async (tx) => {
    const question = await tx.chatMessage.findUniqueOrThrow({ where: { id: questionId } });
    if (!ANSWERABLE_KINDS.includes(question.kind) || question.answered) throw new Error("Esta pergunta já foi respondida.");
    const permission = await tx.permissionRequest.findUnique({ where: { questionId } });
    const block = answerBlock(question.aboutTeamId, permission?.status ?? null);
    if (block) throw new Error(block);
    await tx.chatMessage.update({ where: { id: questionId }, data: { answered: true } });
    return tx.chatMessage.create({
      data: {
        room: "TEAM",
        teamId: question.teamId,
        author: question.kind === "ENTREVISTA" ? "CARRINHO" : "REALIZADOR",
        carId: question.carId,
        replyToId: questionId,
        body: text,
      },
    });
  });
  await requestReply(message.id, backend);
}

/** Última mensagem do Realizador que ficou sem resposta, se houver. */
export async function unansweredByTeam(teamId: number) {
  const last = await db.chatMessage.findFirst({ where: { room: "TEAM", teamId, author: { in: ["REALIZADOR", "CARRINHO"] } }, orderBy: { id: "desc" } });
  if (!last) return null;
  return (await db.chatMessage.count({ where: { replyToId: last.id, author: "ESCUDERIA" } })) ? null : last;
}

export async function retryReply(teamId: number, backend: AgentBackend = agentBackend()) {
  const message = await unansweredByTeam(teamId);
  if (!message) throw new Error("Não há mensagem sem resposta.");
  await requestReply(message.id, backend);
}

// --- Permissão ---

/** Pergunta à escuderia envolvida o que pode ser contado, sem dizer quem quer saber. */
export async function askPermission(questionId: number, targetTeamId: number, body: string | null, backend: AgentBackend = agentBackend()) {
  const text = required(body);
  const question = await db.chatMessage.findUniqueOrThrow({ where: { id: questionId } });
  if (question.answered || !COUNTED_KINDS.includes(question.kind)) throw new Error("Esta pergunta já foi respondida.");
  if (question.teamId === targetTeamId) throw new Error("Escolha a escuderia envolvida, e não a que perguntou.");
  const [teams, identityOf] = await Promise.all([chatTeams(), loadIdentities()]);
  const target = teams.find((t) => t.id === targetTeamId);
  if (!target) throw new Error("Escolha a escuderia envolvida.");
  const before = await db.permissionRequest.findUnique({ where: { questionId } });
  if (before && before.status !== "PENDENTE") throw new Error("A permissão desta pergunta já foi decidida.");
  await db.permissionRequest.upsert({
    where: { questionId },
    create: { questionId, targetTeamId, body: text },
    update: { targetTeamId, body: text },
  });
  try {
    const d = await backend.permit(identityOf(target), text);
    await db.permissionRequest.update({ where: { questionId }, data: { status: d.status, answer: d.answer, decidedAt: new Date() } });
    return { team: target.name, status: d.status };
  } catch (error) {
    if (isSetupError(error)) throw new AgentSetupError(error);
    throw new Error(`A ${target.name} não respondeu (${errorText(error)}). Peça a permissão de novo.`);
  }
}

/** O Realizador viu que a pergunta é só sobre carrinhos e dispensa a permissão. */
export async function waivePermission(questionId: number) {
  const question = await db.chatMessage.findUniqueOrThrow({ where: { id: questionId } });
  if (question.aboutTeamId === null) throw new Error("Esta pergunta não precisa de permissão.");
  const before = await db.permissionRequest.findUnique({ where: { questionId } });
  if (before && before.status !== "PENDENTE") throw new Error("A permissão desta pergunta já foi decidida.");
  await db.permissionRequest.upsert({
    where: { questionId },
    create: { questionId, targetTeamId: question.aboutTeamId, body: question.body, status: "DISPENSADA", decidedAt: new Date() },
    update: { status: "DISPENSADA", decidedAt: new Date() },
  });
}

// --- Troca de informações ---

async function pendingExchange(tx: Tx, id: number) {
  const exchange = await tx.infoExchange.findUniqueOrThrow({ where: { id } });
  if (exchange.status !== "PENDENTE") throw new Error("Esta troca já foi decidida.");
  return exchange;
}

/** Leva a proposta à outra escuderia. Se ela aceitar, as duas informações são entregues juntas. */
export async function carryExchange(id: number, backend: AgentBackend = agentBackend()) {
  const exchange = await pendingExchange(db, id);
  const [teams, identityOf] = await Promise.all([chatTeams(), loadIdentities()]);
  const from = teams.find((t) => t.id === exchange.requesterId);
  const target = teams.find((t) => t.id === exchange.targetId);
  if (!from || !target) throw new Error("Escuderia não encontrada.");
  let d;
  try {
    d = await backend.exchange(identityOf(target), { from: from.name, offerTopic: exchange.offerTopic, want: exchange.want });
  } catch (error) {
    if (isSetupError(error)) throw new AgentSetupError(error);
    throw new Error(`A ${target.name} não respondeu (${errorText(error)}). Leve a proposta de novo.`);
  }
  await db.$transaction(async (tx) => {
    await pendingExchange(tx, id);
    await tx.infoExchange.update({
      where: { id },
      data: { status: d.accept ? "CONCLUIDA" : "RECUSADA", targetInfo: d.accept ? d.info : null, reasoning: d.reasoning, decidedAt: new Date() },
    });
    const note = (teamId: number, body: string) => ({ room: "TEAM", teamId, author: "REALIZADOR", kind: "TROCA", body });
    await tx.chatMessage.createMany({
      data: d.accept
        ? [
            note(from.id, `Troca de informações aceita. A ${target.name} conta: ${d.info}`),
            note(target.id, `Troca de informações concluída. A ${from.name} conta, sobre ${exchange.offerTopic}: ${exchange.offerInfo}`),
          ]
        : [note(from.id, `A ${target.name} recusou a troca de informações sobre ${exchange.offerTopic}. A sua informação não foi entregue.`)],
    });
  });
  return { accepted: d.accept, target: target.name };
}

/** O Realizador decide não levar a proposta. */
export async function refuseExchange(id: number) {
  await db.$transaction(async (tx) => {
    const exchange = await pendingExchange(tx, id);
    await tx.infoExchange.update({ where: { id }, data: { status: "NEGADA", decidedAt: new Date() } });
    await tx.chatMessage.create({
      data: { room: "TEAM", teamId: exchange.requesterId, author: "REALIZADOR", kind: "TROCA", body: `O Realizador não levou a sua proposta de troca sobre ${exchange.offerTopic}.` },
    });
  });
}

// --- Coletiva ---

async function requestGroupReplies(messageId: number, backend: AgentBackend) {
  const message = await db.chatMessage.findUniqueOrThrow({ where: { id: messageId } });
  const [teams, cars, identityOf, replies] = await Promise.all([
    chatTeams(),
    db.car.findMany(),
    loadIdentities(),
    db.chatMessage.findMany({ where: { room: "GROUP", replyToId: messageId } }),
  ]);
  const missing = teams.filter((t) => !replies.some((r) => r.teamId === t.id));
  const carIds = new Set(cars.map((c) => c.id));
  const results = await Promise.all(
    missing.map(async (team) => {
      try {
        const reply = await backend.reply(identityOf(team), {
          group: true,
          from: "Realizador",
          message: message.body,
          question: null,
          canCheck: false,
          partners: [],
          cars: cars.map((c) => ({ id: c.id, name: carLabel(c) })),
        });
        return { team, reply, setup: null };
      } catch (error) {
        return { team, reply: null, setup: isSetupError(error) ? error : null };
      }
    }),
  );
  for (const { team, reply } of results) {
    if (!reply) continue;
    await db.$transaction(async (tx) => {
      await tx.chatMessage.create({ data: { room: "GROUP", teamId: team.id, author: "ESCUDERIA", replyToId: messageId, body: reply.body || "Sem comentários." } });
      await saveChemistry(tx, team.id, reply.chemistry, carIds);
    });
  }
  const setup = results.find((r) => r.setup);
  if (setup) throw new AgentSetupError(setup.setup);
  return { answered: results.filter((r) => r.reply).length, failed: results.filter((r) => !r.reply).map((r) => r.team.name) };
}

/** O Realizador fala na Coletiva, e todas as escuderias respondem, inclusive as que ainda não estrearam. */
export async function sendGroupMessage(body: string | null, backend: AgentBackend = agentBackend()) {
  const message = await db.chatMessage.create({ data: { room: "GROUP", author: "REALIZADOR", body: required(body) } });
  return requestGroupReplies(message.id, backend);
}

export async function retryGroupReplies(backend: AgentBackend = agentBackend()) {
  const last = await db.chatMessage.findFirst({ where: { room: "GROUP", author: "REALIZADOR" }, orderBy: { id: "desc" } });
  if (!last) throw new Error("A Coletiva ainda não tem mensagens.");
  return requestGroupReplies(last.id, backend);
}

// --- Confiança ---

/**
 * Depois de um GP, cada escuderia revê a Confiança no Realizador, uma vez por GP. Sem conversa nova
 * desde a última revisão não há conselho a avaliar: a nota se mantém, sem chamar o agente.
 */
export async function reviewTrust(gpId: number, backend: AgentBackend = agentBackend()) {
  const gp = await db.gp.findUniqueOrThrow({ where: { id: gpId } });
  if (gp.status !== "CONCLUIDO") throw new Error("O GP ainda não foi concluído.");
  const [teams, identityOf, reviews] = await Promise.all([chatTeams(), loadIdentities(), db.trustReview.findMany({ orderBy: { id: "asc" } })]);
  const pending = teams.filter((t) => !reviews.some((r) => r.teamId === t.id && r.gpId === gpId));
  const failed: string[] = [];
  await Promise.all(
    pending.map(async (team) => {
      const last = reviews.filter((r) => r.teamId === team.id).at(-1);
      const current = last?.score ?? INITIAL_TRUST;
      const talked = await db.chatMessage.count({
        where: { author: "REALIZADOR", OR: [{ room: "TEAM", teamId: team.id }, { room: "GROUP" }], ...(last ? { createdAt: { gt: last.createdAt } } : {}) },
      });
      let review = { score: current, reason: "Nenhum conselho novo do Realizador para avaliar." };
      if (talked > 0) {
        try {
          const d = await backend.reviewTrust(identityOf(team), gp.name, current);
          review = { score: clampScore(d.score) ?? current, reason: d.reason };
        } catch (error) {
          if (isSetupError(error)) throw new AgentSetupError(error);
          failed.push(team.name);
          return;
        }
      }
      await db.trustReview.create({ data: { teamId: team.id, gpId, ...review } });
    }),
  );
  return { failed };
}

/** Último GP concluído da temporada e quantas escuderias ainda não reviram a Confiança depois dele. */
export async function trustStatus() {
  const season = await getActiveSeason();
  const gp = await db.gp.findFirst({ where: { seasonId: season.id, status: "CONCLUIDO" }, orderBy: { order: "desc" } });
  if (!gp) return null;
  const [teams, done] = await Promise.all([chatTeams(), db.trustReview.findMany({ where: { gpId: gp.id } })]);
  return { gp, missing: teams.filter((t) => !done.some((r) => r.teamId === t.id)).length };
}
