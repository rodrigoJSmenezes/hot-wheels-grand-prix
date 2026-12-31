import type { Prisma } from "@prisma/client";
import { canInvest, INVESTMENT_COST, MAINTENANCE_GPS, MAX_SQUAD } from "@/domain/rules";
import { db } from "./db";
import { assertNotWildcard, dragWildcard } from "./wildcard";

export interface CarInput {
  name: string;
  color: string | null;
  kind: "MERCADO" | "F1";
  age: number | null;
  lastRestoration: Date | null;
  efficiency: number;
  initialPrice: number;
  currentValue: number;
  teamId: number | null;
  personality: string | null;
  notes: string | null;
}

/** Campos acompanhados no histórico de mudanças de atributos. */
const TRACKED: (keyof CarInput)[] = [
  "name",
  "color",
  "age",
  "lastRestoration",
  "efficiency",
  "currentValue",
  "teamId",
  "personality",
];

function show(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
}

async function assertSquadRoom(tx: Prisma.TransactionClient, teamId: number, ignoreCarId?: number) {
  const count = await tx.car.count({ where: { teamId, NOT: ignoreCarId ? { id: ignoreCarId } : undefined } });
  if (count >= MAX_SQUAD) throw new Error(`A equipe já tem ${MAX_SQUAD} carrinhos, o máximo permitido.`);
}

export async function createCar(input: CarInput) {
  return db.$transaction(async (tx) => {
    if (input.teamId !== null) await assertSquadRoom(tx, input.teamId);
    const car = await tx.car.create({ data: input });
    await tx.carChange.create({ data: { carId: car.id, field: "cadastro", newValue: car.name, reason: "Carrinho cadastrado" } });
    return car;
  });
}

export async function updateCar(id: number, input: CarInput, reason: string) {
  return db.$transaction(async (tx) => {
    const before = await tx.car.findUniqueOrThrow({ where: { id } });
    if (input.teamId !== null && input.teamId !== before.teamId) {
      await assertNotWildcard(tx, id);
      await assertSquadRoom(tx, input.teamId, id);
    }
    const car = await tx.car.update({ where: { id }, data: input });
    for (const field of TRACKED) {
      const oldValue = show(before[field as keyof typeof before]);
      const newValue = show(input[field]);
      if (oldValue !== newValue) {
        await tx.carChange.create({ data: { carId: id, field, oldValue, newValue, reason } });
      }
    }
    return car;
  });
}

/**
 * Investimento: 50 CR, o carrinho vai para manutenção por 2 GPs e volta com +10 de Eficiência.
 * Na primeira vez da temporada, o Wildcard vai junto; devolve o nome dele nesse caso.
 */
export async function investInCar(carId: number) {
  return db.$transaction(async (tx) => {
    const car = await tx.car.findUniqueOrThrow({ where: { id: carId }, include: { team: true } });
    if (!car.team) throw new Error("Só carrinhos de uma equipe podem receber investimento.");
    const squad = await tx.car.findMany({ where: { teamId: car.team.id }, select: { id: true, status: true } });
    const check = canInvest(
      squad.map((c) => ({ id: c.id, status: c.status as "DISPONIVEL" | "MANUTENCAO" })),
      carId,
      car.team.cash,
    );
    if (!check.ok) throw new Error(check.reason);

    await tx.team.update({ where: { id: car.team.id }, data: { cash: { decrement: INVESTMENT_COST } } });
    await tx.transaction.create({
      data: {
        teamId: car.team.id,
        type: "INVESTIMENTO",
        amount: -INVESTMENT_COST,
        carId,
        description: `Investimento em ${car.name}`,
      },
    });
    await tx.car.update({
      where: { id: carId },
      data: { status: "MANUTENCAO", maintenanceGpsRemaining: MAINTENANCE_GPS },
    });
    await tx.carChange.create({
      data: {
        carId,
        field: "status",
        oldValue: "DISPONIVEL",
        newValue: "MANUTENCAO",
        reason: `Investimento de ${INVESTMENT_COST} CR pela ${car.team.name}`,
      },
    });
    const wildcard = await dragWildcard(tx, car.team.name);
    return { wildcard: wildcard && carLabel(wildcard) };
  });
}

export function carLabel(car: { name: string; color: string | null }) {
  return car.color ? `${car.name} — ${car.color}` : car.name;
}
