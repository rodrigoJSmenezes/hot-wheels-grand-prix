import type { Prisma } from "@prisma/client";
import {
  advanceMaintenance,
  drawUnownedCars,
  scoreIndividualGp,
  scoreTeamGp,
  type GpOutcome,
  type Placement,
  type TeamPlacement,
} from "@/domain/rules";
import { db } from "./db";
import { activeWildcard, creditWildcard } from "./wildcard";

export async function getActiveSeason() {
  const season = await db.season.findFirst({ where: { status: "ATIVA" }, orderBy: { id: "desc" } });
  if (!season) throw new Error("Nenhuma temporada ativa. Rode `npm run setup`.");
  return season;
}

/**
 * Participantes de um GP individual: carrinhos disponíveis (fora de manutenção).
 * Num GP já concluído, os participantes são os do lançamento original.
 */
export async function individualParticipants(gpId: number) {
  const gp = await db.gp.findUniqueOrThrow({ where: { id: gpId }, include: { results: true } });
  if (gp.status === "CONCLUIDO") {
    return db.car.findMany({
      where: { id: { in: gp.results.map((r) => r.carId) } },
      include: { team: true },
      orderBy: { name: "asc" },
    });
  }
  // Carrinhos de equipe que só estreia na próxima temporada não disputam esta.
  return db.car.findMany({
    where: { status: "DISPONIVEL", OR: [{ teamId: null }, { team: { status: "ATIVA" } }] },
    include: { team: true },
    orderBy: { name: "asc" },
  });
}

/** Sorteia os carrinhos sem equipe entre as equipes ativas, para um GP por equipe. */
export async function runDraw(gpId: number, random: () => number = Math.random) {
  const gp = await db.gp.findUniqueOrThrow({ where: { id: gpId }, include: { modality: true } });
  if (gp.modality.format !== "EQUIPE") throw new Error("Sorteio só existe em GP por equipe.");
  if (gp.status === "CONCLUIDO") throw new Error("O GP já foi concluído; o sorteio não pode mudar.");
  const cars = await db.car.findMany({ where: { teamId: null, status: "DISPONIVEL" }, orderBy: { id: "asc" } });
  const teams = await db.team.findMany({ where: { status: "ATIVA" }, orderBy: { id: "asc" } });
  const draw = drawUnownedCars(cars.map((c) => c.id), teams.map((t) => t.id), random);
  await db.$transaction([
    db.gpDraw.deleteMany({ where: { gpId } }),
    ...draw.map((d) => db.gpDraw.create({ data: { gpId, ...d } })),
  ]);
  return draw;
}

async function applyOutcome(tx: Prisma.TransactionClient, gpId: number, gpName: string, outcome: GpOutcome) {
  // Desfaz um lançamento anterior (correção), devolvendo os CR creditados.
  const previous = await tx.transaction.findMany({ where: { gpId, type: "PREMIO_GP" } });
  for (const t of previous) await tx.team.update({ where: { id: t.teamId }, data: { cash: { decrement: t.amount } } });
  await tx.transaction.deleteMany({ where: { gpId, type: "PREMIO_GP" } });
  await tx.gpResult.deleteMany({ where: { gpId } });

  for (const s of outcome.scores) {
    await tx.gpResult.create({ data: { gpId, ...s } });
  }
  for (const c of outcome.credits) {
    await tx.team.update({ where: { id: c.teamId }, data: { cash: { increment: c.amount } } });
    await tx.transaction.create({
      data: { teamId: c.teamId, type: "PREMIO_GP", amount: c.amount, gpId, description: `Prêmio do ${gpName}` },
    });
  }
}

/** Primeiro lançamento de um GP: avança a manutenção de todos os carrinhos e conclui o GP. */
async function concludeIfFirst(tx: Prisma.TransactionClient, gp: { id: number; name: string; status: string }) {
  if (gp.status === "CONCLUIDO") return;
  // A manutenção do Wildcard não conta GPs: só o Realizador encerra.
  const wildcard = await activeWildcard(tx);
  const inMaintenance = await tx.car.findMany({
    where: { status: "MANUTENCAO", NOT: wildcard ? { id: wildcard.carId } : undefined },
  });
  for (const car of inMaintenance) {
    const next = advanceMaintenance({
      status: "MANUTENCAO",
      maintenanceGpsRemaining: car.maintenanceGpsRemaining,
      efficiency: car.efficiency,
    });
    await tx.car.update({
      where: { id: car.id },
      data: { status: next.status, maintenanceGpsRemaining: next.maintenanceGpsRemaining, efficiency: next.efficiency },
    });
    if (next.finished) {
      await tx.carChange.create({
        data: { carId: car.id, field: "efficiency", oldValue: String(car.efficiency), newValue: String(next.efficiency), reason: `Manutenção concluída após o ${gp.name}` },
      });
      await tx.carChange.create({
        data: { carId: car.id, field: "status", oldValue: "MANUTENCAO", newValue: "DISPONIVEL", reason: `Manutenção concluída após o ${gp.name}` },
      });
    }
  }
  await tx.gp.update({ where: { id: gp.id }, data: { status: "CONCLUIDO" } });
}

export async function recordIndividualResult(gpId: number, placements: Placement[]) {
  const gp = await db.gp.findUniqueOrThrow({ where: { id: gpId }, include: { modality: true } });
  if (gp.modality.format !== "INDIVIDUAL") throw new Error("Este GP é por equipe.");
  const participants = await individualParticipants(gpId);
  // Num GP corrigido, o dono que conta é o do momento do GP.
  const previousOwners = new Map(
    (await db.gpResult.findMany({ where: { gpId } })).map((r) => [r.carId, r.ownerTeamId]),
  );
  const cars = participants.map((c) => ({
    id: c.id,
    teamId: gp.status === "CONCLUIDO" ? (previousOwners.get(c.id) ?? null) : c.teamId,
  }));
  const outcome = scoreIndividualGp(cars, placements);
  await db.$transaction(async (tx) => {
    await applyOutcome(tx, gpId, gp.name, outcome);
    await creditWildcard(tx, gp, outcome.scores);
    await concludeIfFirst(tx, gp);
  });
  return outcome;
}

export async function recordTeamResult(gpId: number, placements: TeamPlacement[]) {
  const gp = await db.gp.findUniqueOrThrow({ where: { id: gpId }, include: { modality: true, draws: true } });
  if (gp.modality.format !== "EQUIPE") throw new Error("Este GP é individual.");
  let roster: { id: number; teamId: number | null }[];
  if (gp.status === "CONCLUIDO") {
    const prev = await db.gpResult.findMany({ where: { gpId, ownerTeamId: { not: null } } });
    roster = prev.map((r) => ({ id: r.carId, teamId: r.ownerTeamId }));
  } else {
    roster = (await db.car.findMany({ where: { teamId: { not: null } } })).map((c) => ({ id: c.id, teamId: c.teamId }));
  }
  const draw = new Map(gp.draws.map((d) => [d.carId, d.teamId]));
  const outcome = scoreTeamGp(roster, draw, placements);
  await db.$transaction(async (tx) => {
    await tx.gpTeamResult.deleteMany({ where: { gpId } });
    for (const p of placements) await tx.gpTeamResult.create({ data: { gpId, ...p } });
    await applyOutcome(tx, gpId, gp.name, outcome);
    await creditWildcard(tx, gp, outcome.scores);
    await concludeIfFirst(tx, gp);
  });
  return outcome;
}
