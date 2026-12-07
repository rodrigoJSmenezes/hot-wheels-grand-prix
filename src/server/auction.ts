/**
 * Serviço do leilão: dispara o leilão, abre os lotes um por vez, coleta os lances
 * dos agentes, apura, desempata e registra a venda depois da confirmação do organizador.
 */
import Anthropic from "@anthropic-ai/sdk";
import { agentBackend, type AgentBackend, type BidDecision } from "@/agents";
import { ClaudeCodeSetupError, ClaudeCodeTimeoutError } from "@/agents/claude-code";
import type { AgentIdentity, BidContext, CarSheet, RivalSheet } from "@/agents/template";
import {
  auctionOrder,
  bidObligation,
  lotStartPrice,
  minimumBid,
  resolveLot,
  resolveTieVotes,
  teamsBelowMinimum,
  tieVoters,
  validateBid,
  type BidderState,
  type Obligation,
} from "@/domain/auction";
import { MAX_SQUAD } from "@/domain/rules";
import { carLabel } from "./cars";
import { db } from "./db";

/** Tentativas que o agente tem para enviar um lance válido. */
const BID_ATTEMPTS = 3;
const OPEN_LOT = ["DESEMPATE", "AGUARDANDO_CONFIRMACAO"];

export async function getOpenAuction() {
  return db.auction.findFirst({ where: { status: "ABERTO" }, orderBy: { id: "desc" } });
}

/** Evento que dispara o leilão: cria os lotes com todos os carrinhos de mercado sem equipe. */
export async function startAuction(name: string) {
  if (await getOpenAuction()) throw new Error("Já existe um leilão em andamento. Encerre-o antes de iniciar outro.");
  const cars = await db.car.findMany({ where: { teamId: null, kind: "MERCADO" } });
  if (cars.length === 0) throw new Error("Não há carrinhos sem equipe para leiloar.");
  const ordered = auctionOrder(cars.map((car) => ({ car, name: carLabel(car), startPrice: lotStartPrice(car) })));
  return db.auction.create({
    data: {
      name,
      lots: { create: ordered.map((o, i) => ({ carId: o.car.id, order: i + 1, startPrice: o.startPrice })) },
    },
  });
}

function identityOf(team: { name: string; agentName: string | null; agentPersonality: string | null }): AgentIdentity {
  return { teamName: team.name, agentName: team.agentName, personality: team.agentPersonality };
}

/** Tudo o que os agentes precisam saber neste momento do leilão. */
async function loadState(auctionId: number) {
  const season = await db.season.findFirst({ where: { status: "ATIVA" }, orderBy: { id: "desc" } });
  const [teams, cars, results, lots] = await Promise.all([
    db.team.findMany({ where: { status: "ATIVA" }, orderBy: { name: "asc" } }),
    db.car.findMany({ include: { historicTeams: true, historicSeasons: true } }),
    season ? db.gpResult.findMany({ where: { gp: { seasonId: season.id } } }) : Promise.resolve([]),
    db.auctionLot.findMany({
      where: { auctionId },
      include: { car: true, bids: true },
      orderBy: { order: "asc" },
    }),
  ]);

  const points = new Map<number, number>();
  for (const r of results) points.set(r.carId, (points.get(r.carId) ?? 0) + r.points);

  const sheet = (car: (typeof cars)[number]): CarSheet => ({
    name: car.name,
    color: car.color,
    kind: car.kind,
    age: car.age,
    efficiency: car.efficiency,
    lastRestoration: car.lastRestoration?.toISOString().slice(0, 10) ?? null,
    status: car.status,
    currentValue: car.currentValue,
    initialPrice: car.initialPrice,
    personality: car.personality,
    notes: car.notes,
    historicTeams: car.historicTeams.map((h) => `${h.teamName} (${h.season})`),
    historicSeasons: car.historicSeasons.map(
      (h) => `${h.season}: ${h.points} pts${h.position ? `, ${h.position}.º` : ""}${h.title ? `, ${h.title}` : ""}`,
    ),
    seasonPoints: points.get(car.id) ?? 0,
  });

  const carById = new Map(cars.map((c) => [c.id, c]));
  const squadOf = (teamId: number) => cars.filter((c) => c.teamId === teamId);
  const teamName = new Map(teams.map((t) => [t.id, t.name]));

  const rival = (team: (typeof teams)[number]): RivalSheet => {
    const squad = squadOf(team.id);
    return { teamName: team.name, cash: team.cash, squadSize: squad.length, squad: squad.map(carLabel) };
  };

  const history = lots
    .filter((l) => l.status === "VENDIDO" || l.status === "SEM_VENDA")
    .map((l) => {
      const offers = l.bids.filter((b) => b.amount !== null).length;
      return l.status === "VENDIDO"
        ? `${carLabel(l.car)}: vendido para ${teamName.get(l.winnerTeamId!)} por ${l.price} CR (${offers} oferta(s))`
        : `${carLabel(l.car)}: sem ofertas, ficou sem equipe`;
    });

  return { teams, carById, squadOf, sheet, rival, lots, history };
}

type State = Awaited<ReturnType<typeof loadState>>;

/** Abstenção sem isenção no lote fechado imediatamente anterior. */
function abstainedLastLot(state: State, lotOrder: number, teamId: number): boolean {
  const previous = state.lots.filter((l) => l.order < lotOrder && (l.status === "VENDIDO" || l.status === "SEM_VENDA")).at(-1);
  const bid = previous?.bids.find((b) => b.teamId === teamId);
  return !!bid && bid.amount === null && !bid.exempt;
}

class AgentSetupError extends Error {}

/** Erro que impede o lote (credenciais, rede, modelo inexistente) e não só um agente atrasado. */
function isSetupError(error: unknown): boolean {
  if (error instanceof ClaudeCodeSetupError) return true;
  if (error instanceof Anthropic.APIConnectionTimeoutError) return false;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return true;
  if (error instanceof Anthropic.NotFoundError || error instanceof Anthropic.BadRequestError) return true;
  if (error instanceof Anthropic.PaymentRequiredError || error instanceof Anthropic.CredentialsError) return true;
  if (error instanceof Anthropic.APIConnectionError) return true;
  return error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError);
}

interface CollectedBid {
  teamId: number;
  amount: number | null;
  exempt: boolean;
  source: "AGENTE" | "AUTOMATICO";
  reasoning: string | null;
  notes: string | null;
}

async function collectBid(
  backend: AgentBackend,
  identity: AgentIdentity,
  bidder: BidderState,
  obligation: Obligation,
  ctx: Omit<BidContext, "previousError">,
  startPrice: number,
): Promise<CollectedBid> {
  const base = { teamId: bidder.teamId };
  if (obligation.kind === "ISENTA") {
    return { ...base, amount: null, exempt: true, source: "AUTOMATICO", reasoning: obligation.reason, notes: null };
  }
  const refused: string[] = [];
  let decision: BidDecision | null = null;
  for (let attempt = 0; attempt < BID_ATTEMPTS; attempt++) {
    try {
      decision = await backend.bid(identity, { ...ctx, previousError: refused.at(-1) });
    } catch (error) {
      if (isSetupError(error)) throw new AgentSetupError(error instanceof Error ? error.message : String(error));
      const why = error instanceof Anthropic.APIConnectionTimeoutError || error instanceof ClaudeCodeTimeoutError ? "Sem lance no prazo." : `Falha do agente: ${error instanceof Error ? error.message : error}`;
      return { ...base, amount: null, exempt: false, source: "AUTOMATICO", reasoning: `${why} Conta como abstenção.`, notes: refused.join(" | ") || null };
    }
    const errors = validateBid(decision.amount, bidder, startPrice);
    if (errors.length === 0) {
      return { ...base, amount: decision.amount, exempt: false, source: "AGENTE", reasoning: decision.reasoning, notes: refused.join(" | ") || null };
    }
    refused.push(`${decision.amount === null ? "Abstenção" : `Oferta de ${decision.amount} CR`}: ${errors.join(" ")}`);
  }
  // Esgotou as tentativas: aplica a regra. Obrigada oferta o mínimo; livre fica com abstenção.
  const notes = refused.join(" | ");
  if (obligation.kind === "OBRIGADA") {
    return { ...base, amount: minimumBid(startPrice), exempt: false, source: "AUTOMATICO", reasoning: `Lances inválidos; o app registrou a oferta mínima obrigatória.`, notes };
  }
  return { ...base, amount: null, exempt: false, source: "AUTOMATICO", reasoning: "Lances inválidos; conta como abstenção.", notes };
}

/** Abre o próximo lote: cada agente envia seu lance fechado, e o app apura. */
export async function runNextLot(auctionId: number, backend: AgentBackend = agentBackend()) {
  const auction = await db.auction.findUniqueOrThrow({ where: { id: auctionId } });
  if (auction.status !== "ABERTO") throw new Error("Este leilão já foi encerrado.");
  const pendingDecision = await db.auctionLot.findFirst({ where: { auctionId, status: { in: OPEN_LOT } } });
  if (pendingDecision) throw new Error("Resolva o lote em andamento antes de abrir o próximo.");
  const lot = await db.auctionLot.findFirst({ where: { auctionId, status: "PENDENTE" }, orderBy: { order: "asc" }, include: { car: true } });
  if (!lot) throw new Error("Não há mais lotes pendentes.");
  if (lot.car.teamId !== null) {
    await db.auctionLot.update({ where: { id: lot.id }, data: { status: "SEM_VENDA", closedAt: new Date() } });
    throw new Error(`${carLabel(lot.car)} já tem equipe e saiu do leilão.`);
  }

  const state = await loadState(auctionId);
  const pending = state.lots.filter((l) => l.status === "PENDENTE" && l.id !== lot.id);
  const car = state.carById.get(lot.carId)!;

  const plans = state.teams.map((team) => {
    const squad = state.squadOf(team.id);
    const bidder: BidderState = {
      teamId: team.id,
      cash: team.cash,
      squadSize: squad.length,
      abstainedLastLot: abstainedLastLot(state, lot.order, team.id),
    };
    const obligation = bidObligation(bidder, lot.startPrice);
    const ctx: Omit<BidContext, "previousError"> = {
      lot: { order: lot.order, total: state.lots.length, car: state.sheet(car), startPrice: lot.startPrice, minBid: minimumBid(lot.startPrice) },
      me: { cash: team.cash, squad: squad.map(state.sheet), obligation, abstainedLastLot: bidder.abstainedLastLot },
      rivals: state.teams.filter((t) => t.id !== team.id).map(state.rival),
      upcoming: pending.map((l) => ({ name: carLabel(l.car), startPrice: l.startPrice })),
      history: state.history,
    };
    return { team, bidder, obligation, ctx };
  });

  let bids: CollectedBid[];
  try {
    bids = await Promise.all(
      plans.map((p) => collectBid(backend, identityOf(p.team), p.bidder, p.obligation, p.ctx, lot.startPrice)),
    );
  } catch (error) {
    if (error instanceof AgentSetupError) {
      throw new Error(
        `Os agentes não conseguiram acessar o Claude (${error.message}). Confira as credenciais (ant auth login ou ANTHROPIC_API_KEY), o login do Claude Code no modo claude-code, ou use AGENTES_MODO=simulado.`,
      );
    }
    throw error;
  }

  await db.$transaction(async (tx) => {
    await tx.bid.createMany({ data: bids.map((b) => ({ ...b, lotId: lot.id })) });
    await tx.auctionLot.update({ where: { id: lot.id }, data: { openedAt: new Date() } });
  });

  const outcome = resolveLot(bids);
  if (outcome.kind === "SEM_VENDA") {
    await db.auctionLot.update({ where: { id: lot.id }, data: { status: "SEM_VENDA", closedAt: new Date() } });
    return { lotId: lot.id, outcome: "SEM_VENDA" as const };
  }
  if (outcome.kind === "VENCEDOR") {
    await db.auctionLot.update({
      where: { id: lot.id },
      data: { status: "AGUARDANDO_CONFIRMACAO", winnerTeamId: outcome.teamId, price: outcome.price },
    });
    return { lotId: lot.id, outcome: "VENCEDOR" as const };
  }

  // Empate: as escuderias fora do empate votam.
  const tied = state.teams.filter((t) => outcome.teamIds.includes(t.id));
  const voterIds = tieVoters(state.teams.map((t) => t.id), outcome.teamIds);
  const votes = await Promise.all(
    state.teams
      .filter((t) => voterIds.includes(t.id))
      .map(async (voter) => {
        try {
          const decision = await backend.vote(identityOf(voter), {
            lot: { car: state.sheet(car), price: outcome.price },
            tied: tied.map(state.rival),
            me: { cash: voter.cash, squad: state.squadOf(voter.id).map(state.sheet) },
          });
          const choice = tied.find((t) => t.name === decision.choiceTeamName);
          return choice ? { voterTeamId: voter.id, choiceTeamId: choice.id, reasoning: decision.reasoning } : null;
        } catch {
          return null; // Sem voto no prazo: não conta.
        }
      }),
  );
  const valid = votes.filter((v): v is NonNullable<typeof v> => v !== null);
  if (valid.length) await db.tieVote.createMany({ data: valid.map((v) => ({ ...v, lotId: lot.id })) });
  const tie = resolveTieVotes(valid, outcome.teamIds);
  await db.auctionLot.update({
    where: { id: lot.id },
    data:
      tie.kind === "VENCEDOR"
        ? { status: "AGUARDANDO_CONFIRMACAO", winnerTeamId: tie.teamId, price: outcome.price }
        : { status: "DESEMPATE", price: outcome.price },
  });
  return { lotId: lot.id, outcome: tie.kind === "VENCEDOR" ? ("VENCEDOR" as const) : ("DESEMPATE" as const) };
}

/** Empate na votação: o organizador escolhe entre as escuderias empatadas. */
export async function decideTie(lotId: number, teamId: number) {
  const lot = await db.auctionLot.findUniqueOrThrow({ where: { id: lotId }, include: { bids: true } });
  if (lot.status !== "DESEMPATE") throw new Error("Este lote não está aguardando desempate.");
  const tied = lot.bids.filter((b) => b.amount === lot.price).map((b) => b.teamId);
  if (!tied.includes(teamId)) throw new Error("Escolha uma das escuderias empatadas.");
  await db.auctionLot.update({ where: { id: lotId }, data: { status: "AGUARDANDO_CONFIRMACAO", winnerTeamId: teamId } });
}

/** Confirmação do organizador: o carrinho vai para a escuderia, que paga o lance. */
export async function confirmSale(lotId: number) {
  await db.$transaction(async (tx) => {
    const lot = await tx.auctionLot.findUniqueOrThrow({ where: { id: lotId }, include: { car: true, auction: true } });
    if (lot.status !== "AGUARDANDO_CONFIRMACAO" || lot.winnerTeamId === null || lot.price === null) {
      throw new Error("Este lote não está aguardando confirmação.");
    }
    if (lot.car.teamId !== null) throw new Error("O carrinho já tem equipe.");
    const team = await tx.team.findUniqueOrThrow({ where: { id: lot.winnerTeamId } });
    if (team.cash < lot.price) throw new Error(`${team.name} não tem caixa para pagar ${lot.price} CR.`);
    const squadSize = await tx.car.count({ where: { teamId: team.id } });
    if (squadSize >= MAX_SQUAD) throw new Error(`${team.name} já tem ${MAX_SQUAD} carrinhos.`);

    const reason = `Leilão "${lot.auction.name}": comprado pela ${team.name} por ${lot.price} CR`;
    await tx.car.update({ where: { id: lot.carId }, data: { teamId: team.id, currentValue: lot.price } });
    await tx.carChange.createMany({
      data: [
        { carId: lot.carId, field: "teamId", oldValue: null, newValue: String(team.id), reason },
        { carId: lot.carId, field: "currentValue", oldValue: String(lot.car.currentValue), newValue: String(lot.price), reason },
      ],
    });
    await tx.team.update({ where: { id: team.id }, data: { cash: { decrement: lot.price } } });
    await tx.transaction.create({
      data: { teamId: team.id, type: "LEILAO", amount: -lot.price, carId: lot.carId, description: `Leilão: ${carLabel(lot.car)}` },
    });
    await tx.auctionLot.update({ where: { id: lotId }, data: { status: "VENDIDO", closedAt: new Date() } });
  });
}

/** O organizador não confirma: o lote volta a ser pendente e os lances são descartados. */
export async function redoLot(lotId: number) {
  const lot = await db.auctionLot.findUniqueOrThrow({ where: { id: lotId } });
  if (!OPEN_LOT.includes(lot.status)) throw new Error("Só lotes aguardando decisão podem ser refeitos.");
  await db.$transaction([
    db.bid.deleteMany({ where: { lotId } }),
    db.tieVote.deleteMany({ where: { lotId } }),
    db.auctionLot.update({ where: { id: lotId }, data: { status: "PENDENTE", winnerTeamId: null, price: null, openedAt: null } }),
  ]);
}

/** Equipes ativas abaixo do mínimo de carrinhos. */
export async function teamsNeedingCars() {
  const teams = await db.team.findMany({ where: { status: "ATIVA" }, include: { _count: { select: { cars: true } } } });
  const below = new Set(teamsBelowMinimum(teams.map((t) => ({ teamId: t.id, squadSize: t._count.cars }))));
  return teams.filter((t) => below.has(t.id));
}

/** Lotes acabaram e há equipe abaixo do mínimo: os não vendidos voltam a leilão. */
export async function reauctionUnsold(auctionId: number) {
  const lots = await db.auctionLot.findMany({ where: { auctionId }, include: { car: true }, orderBy: { order: "asc" } });
  if (lots.some((l) => l.status === "PENDENTE" || OPEN_LOT.includes(l.status))) {
    throw new Error("Ainda há lotes a apurar.");
  }
  if ((await teamsNeedingCars()).length === 0) throw new Error("Todas as equipes já têm o elenco mínimo.");
  const lotted = new Set<number>();
  const unsold = lots.filter((l) => l.status === "SEM_VENDA" && l.car.teamId === null && !lotted.has(l.carId) && lotted.add(l.carId));
  if (unsold.length === 0) throw new Error("Não há carrinhos não vendidos para voltar a leilão.");
  const ordered = auctionOrder(unsold.map((l) => ({ carId: l.carId, name: carLabel(l.car), startPrice: lotStartPrice(l.car) })));
  const last = lots.at(-1)?.order ?? 0;
  await db.auctionLot.createMany({
    data: ordered.map((o, i) => ({ auctionId, carId: o.carId, order: last + i + 1, startPrice: o.startPrice })),
  });
  return ordered.length;
}

export async function closeAuction(auctionId: number) {
  const open = await db.auctionLot.count({ where: { auctionId, status: { in: ["PENDENTE", ...OPEN_LOT] } } });
  if (open > 0) throw new Error("Ainda há lotes pendentes ou aguardando decisão.");
  await db.auction.update({ where: { id: auctionId }, data: { status: "ENCERRADO", closedAt: new Date() } });
}
