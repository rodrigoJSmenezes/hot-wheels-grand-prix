/**
 * Serviço da janela de transferências: abre a janela, roda os ciclos de propostas e
 * respostas dos agentes e executa o que o organizador confirmar.
 */
import { agentBackend, type AgentBackend } from "@/agents";
import type { AgentIdentity, MarketCarSheet, ProposalContext } from "@/agents/template";
import type { ProposalDecision } from "@/agents/types";
import {
  freeCarPrice,
  KIND_LABEL,
  MAX_CYCLES,
  MAX_PROPOSALS_PER_CYCLE,
  newValues,
  validateProposal,
  windowDue,
  type MarketCar,
  type MarketTeam,
  type Proposal,
  type ProposalKind,
} from "@/domain/transfers";
import { AgentSetupError, isSetupError, loadCarSheets } from "./agent-context";
import { carLabel } from "./cars";
import { db } from "./db";

/** Tentativas que o agente tem para corrigir propostas recusadas pelas regras. */
const PROPOSAL_ATTEMPTS = 2;

const identityOf = (team: { name: string; agentName: string | null; agentPersonality: string | null }): AgentIdentity => ({
  teamName: team.name,
  agentName: team.agentName,
  personality: team.agentPersonality,
});

const valueOf = (car: { currentValue: number; initialPrice: number }) => (car.currentValue > 0 ? car.currentValue : car.initialPrice);

/** Estado do mercado no formato das regras puras. */
async function marketState() {
  const [teams, cars] = await Promise.all([
    db.team.findMany({ where: { status: "ATIVA" }, orderBy: { name: "asc" } }),
    db.car.findMany(),
  ]);
  const marketTeams: MarketTeam[] = teams.map((t) => ({ id: t.id, cash: t.cash }));
  const marketCars: MarketCar[] = cars.map((c) => ({
    id: c.id,
    teamId: c.teamId,
    kind: c.kind === "F1" ? "F1" : "MERCADO",
    status: c.status === "MANUTENCAO" ? "MANUTENCAO" : "DISPONIVEL",
    value: valueOf(c),
  }));
  return { teams, cars, marketTeams, marketCars };
}

type ProposalRow = {
  kind: string;
  proposerId: number;
  counterpartyId: number | null;
  offeredCarId: number | null;
  requestedCarId: number | null;
  cash: number;
};

const toProposal = (row: ProposalRow): Proposal => ({ ...row, kind: row.kind as ProposalKind });

/** Descrição legível de uma proposta, vista do proponente. */
export function describeProposal(
  row: ProposalRow,
  teamName: (id: number) => string,
  carName: (id: number) => string,
): string {
  const from = teamName(row.proposerId);
  const to = row.counterpartyId !== null ? teamName(row.counterpartyId) : "";
  const offered = row.offeredCarId !== null ? `#${row.offeredCarId} ${carName(row.offeredCarId)}` : "";
  const requested = row.requestedCarId !== null ? `#${row.requestedCarId} ${carName(row.requestedCarId)}` : "";
  const money =
    row.cash > 0 ? `, pagando ${row.cash} CR` : row.cash < 0 ? `, recebendo ${-row.cash} CR` : "";
  switch (row.kind as ProposalKind) {
    case "VENDA":
      return `${from} vende ${offered} para ${to} por ${-row.cash} CR`;
    case "COMPRA":
      return `${from} compra ${requested} da ${to} por ${row.cash} CR`;
    case "TROCA":
      return `${from} troca ${offered} por ${requested} da ${to}${money}`;
    case "COMPRA_LIVRE":
      return `${from} compra ${requested}, sem equipe, por ${row.cash} CR`;
    case "LIBERACAO":
      return `${from} libera ${offered}, que fica sem equipe`;
  }
}

/** Situação da janela na temporada: GPs concluídos, janela devida e janela aberta. */
export async function windowStatus() {
  const season = await db.season.findFirst({ where: { status: "ATIVA" }, orderBy: { id: "desc" } });
  if (!season) throw new Error("Nenhuma temporada ativa.");
  const [concluded, windows] = await Promise.all([
    db.gp.count({ where: { seasonId: season.id, status: "CONCLUIDO" } }),
    db.transferWindow.findMany({ where: { seasonId: season.id }, orderBy: { id: "desc" } }),
  ]);
  const due = windowDue(concluded, windows.map((w) => w.afterGps));
  const open = windows.find((w) => w.status === "ABERTA") ?? null;
  return { season, concluded, due, open, windows };
}

/** Evento que abre a janela de transferências. */
export async function openWindow() {
  const status = await windowStatus();
  if (status.open) throw new Error("Já existe uma janela aberta.");
  if (status.due === null) throw new Error("A janela só abre depois do 3.º, 6.º, 9.º... GP concluído, uma vez por marco.");
  if (await db.auction.findFirst({ where: { status: "ABERTO" } })) throw new Error("Encerre o leilão antes de abrir a janela.");
  return db.transferWindow.create({
    data: { seasonId: status.season.id, afterGps: status.due, name: `Janela após o ${status.due}.º GP` },
  });
}

async function openWindowOrThrow(windowId: number, phase: string) {
  const window = await db.transferWindow.findUniqueOrThrow({ where: { id: windowId } });
  if (window.status !== "ABERTA") throw new Error("Esta janela já foi fechada.");
  if (window.phase !== phase) throw new Error("Esta etapa não é a atual da janela.");
  return window;
}

/** Converte a decisão do agente (nomes e sinais) em proposta das regras. */
function fromDecision(d: ProposalDecision, proposerId: number, teamIdByName: Map<string, number>): Proposal | string {
  let counterpartyId: number | null = null;
  if (d.counterpartyName) {
    const id = teamIdByName.get(d.counterpartyName.trim().toLowerCase());
    if (id === undefined) return `Escuderia "${d.counterpartyName}" não encontrada.`;
    counterpartyId = id;
  }
  return { kind: d.kind, proposerId, counterpartyId, offeredCarId: d.offeredCarId, requestedCarId: d.requestedCarId, cash: d.cash };
}

/** Rodada de propostas: cada agente faz até 2 propostas, conferidas contra as regras. */
export async function runProposals(windowId: number, backend: AgentBackend = agentBackend()) {
  const window = await openWindowOrThrow(windowId, "PROPOSTAS");
  const { teams, marketTeams, marketCars } = await marketState();
  const { cars, sheet } = await loadCarSheets();
  const previous = await db.transferProposal.findMany({ where: { windowId }, orderBy: { id: "asc" } });

  const teamName = (id: number) => teams.find((t) => t.id === id)?.name ?? `#${id}`;
  const carById = new Map(cars.map((c) => [c.id, c]));
  const carName = (id: number) => (carById.has(id) ? carLabel(carById.get(id)!) : "?");
  const teamIdByName = new Map(teams.map((t) => [t.name.toLowerCase(), t.id]));
  const marketSheet = (c: (typeof cars)[number]): MarketCarSheet => ({ ...sheet(c), id: c.id });
  const squadOf = (teamId: number) => cars.filter((c) => c.teamId === teamId).map(marketSheet);
  const history = previous.map(
    (p) => `Ciclo ${p.cycle}: ${describeProposal(p, teamName, carName)} (${p.status.toLowerCase()})`,
  );
  const free = cars
    .filter((c) => c.teamId === null && c.kind === "MERCADO")
    .map((c) => ({ ...marketSheet(c), price: freeCarPrice(valueOf(c)) }));

  type Collected = { proposal: Proposal | null; decision: ProposalDecision; errors: string[] };

  const collect = async (team: (typeof teams)[number]): Promise<Collected[]> => {
    const ctx: ProposalContext = {
      window: { name: window.name, cycle: window.cycle, maxCycles: MAX_CYCLES, maxProposals: MAX_PROPOSALS_PER_CYCLE },
      me: { cash: team.cash, squad: squadOf(team.id) },
      others: teams.filter((t) => t.id !== team.id).map((t) => ({ teamName: t.name, cash: t.cash, squad: squadOf(t.id) })),
      free,
      history,
    };
    let result: Collected[] = [];
    for (let attempt = 0; attempt < PROPOSAL_ATTEMPTS; attempt++) {
      let decisions: ProposalDecision[];
      try {
        decisions = await backend.propose(identityOf(team), ctx);
      } catch (error) {
        if (isSetupError(error)) throw new AgentSetupError(error);
        return result; // Sem resposta no prazo: sem propostas.
      }
      result = decisions.slice(0, MAX_PROPOSALS_PER_CYCLE).map((decision) => {
        const proposal = fromDecision(decision, team.id, teamIdByName);
        if (typeof proposal === "string") return { proposal: null, decision, errors: [proposal] };
        return { proposal, decision, errors: validateProposal(proposal, marketTeams, marketCars) };
      });
      const invalid = result.filter((r) => r.errors.length);
      if (invalid.length === 0) break;
      ctx.previousErrors = invalid.map((r) => `${KIND_LABEL[r.decision.kind]}: ${r.errors.join(" ")}`);
    }
    return result;
  };

  const all = await Promise.all(teams.map(async (team) => ({ team, items: await collect(team) })));

  await db.$transaction(async (tx) => {
    for (const { team, items } of all) {
      for (const { proposal, decision, errors } of items) {
        const valid = proposal !== null && errors.length === 0;
        await tx.transferProposal.create({
          data: {
            windowId,
            cycle: window.cycle,
            kind: decision.kind,
            proposerId: team.id,
            counterpartyId: proposal?.counterpartyId ?? null,
            offeredCarId: decision.offeredCarId,
            requestedCarId: decision.requestedCarId,
            cash: Number.isInteger(decision.cash) ? decision.cash : 0,
            status: !valid ? "INVALIDA" : proposal.counterpartyId !== null ? "PENDENTE" : "ACEITA",
            reasoning: decision.reasoning,
            notes: valid ? null : errors.join(" "),
          },
        });
      }
    }
    const pending = await tx.transferProposal.count({ where: { windowId, cycle: window.cycle, status: "PENDENTE" } });
    await tx.transferWindow.update({ where: { id: windowId }, data: { phase: pending > 0 ? "RESPOSTAS" : "CONFIRMACAO" } });
  });
  return all.reduce((n, a) => n + a.items.length, 0);
}

/** Rodada de respostas: cada escuderia aceita ou recusa o que recebeu. */
export async function runResponses(windowId: number, backend: AgentBackend = agentBackend()) {
  const window = await openWindowOrThrow(windowId, "RESPOSTAS");
  const pending = await db.transferProposal.findMany({ where: { windowId, cycle: window.cycle, status: "PENDENTE" } });
  const { teams } = await marketState();
  const { cars, sheet } = await loadCarSheets();
  const teamName = (id: number) => teams.find((t) => t.id === id)?.name ?? `#${id}`;
  const carById = new Map(cars.map((c) => [c.id, c]));
  const carName = (id: number) => (carById.has(id) ? carLabel(carById.get(id)!) : "?");

  const answers = await Promise.all(
    teams.map(async (team) => {
      const incoming = pending.filter((p) => p.counterpartyId === team.id);
      if (incoming.length === 0) return [];
      try {
        return await backend.respond(identityOf(team), {
          window: { name: window.name, cycle: window.cycle },
          me: { cash: team.cash, squad: cars.filter((c) => c.teamId === team.id).map((c) => ({ ...sheet(c), id: c.id })) },
          incoming: incoming.map((p) => ({
            id: p.id,
            fromTeam: teamName(p.proposerId),
            description: describeProposal(p, teamName, carName),
            reasoning: p.reasoning,
          })),
        }).then((list) => list.filter((a) => incoming.some((p) => p.id === a.proposalId)));
      } catch (error) {
        if (isSetupError(error)) throw new AgentSetupError(error);
        return []; // Sem resposta no prazo: as propostas ficam recusadas.
      }
    }),
  );
  const byId = new Map(answers.flat().map((a) => [a.proposalId, a]));

  await db.$transaction(async (tx) => {
    for (const p of pending) {
      const a = byId.get(p.id);
      await tx.transferProposal.update({
        where: { id: p.id },
        data: a
          ? { status: a.accept ? "ACEITA" : "RECUSADA", responseReasoning: a.reasoning, decidedAt: new Date() }
          : { status: "RECUSADA", responseReasoning: "Sem resposta no prazo.", decidedAt: new Date() },
      });
    }
    await tx.transferWindow.update({ where: { id: windowId }, data: { phase: "CONFIRMACAO" } });
  });
}

/** Confirmação do organizador: confere de novo as regras e executa a operação. */
export async function confirmProposal(proposalId: number) {
  await db.$transaction(async (tx) => {
    const row = await tx.transferProposal.findUniqueOrThrow({ where: { id: proposalId }, include: { window: true } });
    if (row.window.status !== "ABERTA") throw new Error("A janela já foi fechada.");
    if (row.status !== "ACEITA") throw new Error("Só propostas aceitas podem ser confirmadas.");
    const p = toProposal(row);

    const [teams, cars] = await Promise.all([tx.team.findMany({ where: { status: "ATIVA" } }), tx.car.findMany()]);
    const errors = validateProposal(
      p,
      teams.map((t) => ({ id: t.id, cash: t.cash })),
      cars.map((c) => ({
        id: c.id,
        teamId: c.teamId,
        kind: c.kind === "F1" ? "F1" : "MERCADO",
        status: c.status === "MANUTENCAO" ? "MANUTENCAO" : "DISPONIVEL",
        value: valueOf(c),
      })),
    );
    if (errors.length) throw new Error(`A proposta não vale mais: ${errors.join(" ")} Rejeite-a.`);

    const teamName = (id: number) => teams.find((t) => t.id === id)?.name ?? `#${id}`;
    const carById = new Map(cars.map((c) => [c.id, c]));
    const label = describeProposal(row, teamName, (id) => carLabel(carById.get(id)!));
    const reason = `${row.window.name}: ${label}`;
    const values = new Map(newValues(p).map((v) => [v.carId, v.value]));

    const move = async (carId: number, toTeamId: number | null) => {
      const car = carById.get(carId)!;
      const value = values.get(carId);
      await tx.car.update({ where: { id: carId }, data: { teamId: toTeamId, ...(value !== undefined ? { currentValue: value } : {}) } });
      await tx.carChange.create({
        data: { carId, field: "teamId", oldValue: car.teamId === null ? null : String(car.teamId), newValue: toTeamId === null ? null : String(toTeamId), reason },
      });
      if (value !== undefined && value !== car.currentValue) {
        await tx.carChange.create({ data: { carId, field: "currentValue", oldValue: String(car.currentValue), newValue: String(value), reason } });
      }
    };
    if (p.offeredCarId !== null) await move(p.offeredCarId, p.counterpartyId);
    if (p.requestedCarId !== null) await move(p.requestedCarId, p.proposerId);

    if (p.cash !== 0) {
      await tx.team.update({ where: { id: p.proposerId }, data: { cash: { decrement: p.cash } } });
      await tx.transaction.create({ data: { teamId: p.proposerId, type: "TRANSFERENCIA", amount: -p.cash, description: label } });
      if (p.counterpartyId !== null) {
        await tx.team.update({ where: { id: p.counterpartyId }, data: { cash: { increment: p.cash } } });
        await tx.transaction.create({ data: { teamId: p.counterpartyId, type: "TRANSFERENCIA", amount: p.cash, description: label } });
      }
    }
    await tx.transferProposal.update({ where: { id: proposalId }, data: { status: "CONFIRMADA", decidedAt: new Date() } });
  });
}

/** O organizador não confirma a operação. */
export async function rejectProposal(proposalId: number) {
  const row = await db.transferProposal.findUniqueOrThrow({ where: { id: proposalId } });
  if (row.status !== "ACEITA") throw new Error("Só propostas aceitas podem ser rejeitadas.");
  await db.transferProposal.update({ where: { id: proposalId }, data: { status: "REJEITADA", decidedAt: new Date() } });
}

async function expireOpen(windowId: number) {
  await db.transferProposal.updateMany({
    where: { windowId, status: { in: ["ACEITA", "PENDENTE"] } },
    data: { status: "EXPIRADA", decidedAt: new Date() },
  });
}

/** Passa ao próximo ciclo. Aceitas não confirmadas expiram. */
export async function nextCycle(windowId: number) {
  const window = await openWindowOrThrow(windowId, "CONFIRMACAO");
  if (window.cycle >= MAX_CYCLES) throw new Error(`A janela já está no último ciclo (${MAX_CYCLES}). Feche a janela.`);
  await expireOpen(windowId);
  await db.transferWindow.update({ where: { id: windowId }, data: { cycle: window.cycle + 1, phase: "PROPOSTAS" } });
}

export async function closeWindow(windowId: number) {
  const window = await db.transferWindow.findUniqueOrThrow({ where: { id: windowId } });
  if (window.status !== "ABERTA") throw new Error("Esta janela já foi fechada.");
  await expireOpen(windowId);
  await db.transferWindow.update({ where: { id: windowId }, data: { status: "FECHADA", closedAt: new Date() } });
}
