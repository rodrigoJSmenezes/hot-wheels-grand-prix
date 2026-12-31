/**
 * Wildcard da temporada: escolha, sorteio, CR e manutenção. As regras ficam em src/domain/wildcard.ts.
 * O nome dele é segredo até a primeira manutenção: nunca o inclua em mensagens, telas comuns ou
 * no contexto dos agentes antes de `revealedAt`.
 */
import type { Prisma } from "@prisma/client";
import { INVESTMENT_COST, INVESTMENT_EFFICIENCY_GAIN, type CarScore } from "@/domain/rules";
import { canSendWildcard, drawWildcard, wildcardPrize } from "@/domain/wildcard";
import { db } from "./db";

type Tx = Prisma.TransactionClient;

async function activeSeason(tx: Tx) {
  return tx.season.findFirstOrThrow({ where: { status: "ATIVA" }, orderBy: { id: "desc" } });
}

/** Wildcard da temporada ativa (nulo se ainda não definido). */
export async function activeWildcard(tx: Tx = db) {
  return tx.wildcard.findUnique({ where: { seasonId: (await activeSeason(tx)).id } });
}

/** Carrinho do Wildcard, só se o segredo já acabou. É o que as telas comuns podem usar. */
export async function revealedWildcardCarId(seasonId?: number): Promise<number | null> {
  const w = seasonId === undefined ? await activeWildcard() : await db.wildcard.findUnique({ where: { seasonId } });
  return w?.revealedAt ? w.carId : null;
}

async function balanceOf(tx: Tx, wildcardId: number) {
  const sum = await tx.wildcardEntry.aggregate({ where: { wildcardId }, _sum: { amount: true } });
  return sum._sum.amount ?? 0;
}

/** Dados da tela do Realizador. O carrinho só vem depois de revelado ou com `reveal`. */
export async function wildcardPanel(reveal: boolean) {
  const wildcard = await activeWildcard();
  if (!wildcard) return null;
  const [car, balance, entries] = await Promise.all([
    db.car.findUniqueOrThrow({ where: { id: wildcard.carId } }),
    balanceOf(db, wildcard.id),
    db.wildcardEntry.findMany({ where: { wildcardId: wildcard.id }, orderBy: { id: "asc" } }),
  ]);
  const revealed = wildcard.revealedAt !== null;
  return {
    source: wildcard.source,
    revealed,
    car: revealed || reveal ? car : null,
    status: car.status,
    balance,
    entries,
    canChange: !revealed && entries.length === 0,
    send: canSendWildcard({ revealed, status: car.status, balance }),
  };
}

/** O Realizador escolhe (ou troca) o Wildcard da temporada, enquanto nenhum GP foi lançado com ele. */
export async function chooseWildcard(carId: number) {
  await db.$transaction(async (tx) => {
    const season = await activeSeason(tx);
    const current = await tx.wildcard.findUnique({ where: { seasonId: season.id }, include: { entries: true } });
    if (current && (current.revealedAt || current.entries.length > 0)) {
      throw new Error("O Wildcard desta temporada já está valendo e não pode mais ser trocado.");
    }
    const car = await tx.car.findUniqueOrThrow({ where: { id: carId } });
    if (car.teamId !== null) throw new Error("O Wildcard precisa ser um carrinho sem equipe.");
    if (car.status !== "DISPONIVEL") throw new Error("O Wildcard precisa estar disponível.");
    if (await tx.auction.findFirst({ where: { status: "ABERTO" } })) throw new Error("Encerre o leilão em andamento antes.");
    await tx.wildcard.upsert({
      where: { seasonId: season.id },
      create: { seasonId: season.id, carId, source: "REALIZADOR" },
      update: { carId, source: "REALIZADOR" },
    });
  });
}

/**
 * Ao fim do primeiro leilão da temporada, sorteia o Wildcard entre os carrinhos sem equipe.
 * Se o Realizador já escolheu um, ou em leilões seguintes, não faz nada. Devolve se houve sorteio.
 */
export async function drawWildcardAfterAuction(tx: Tx, auctionId: number, random: () => number = Math.random) {
  const season = await activeSeason(tx);
  if (await tx.wildcard.findUnique({ where: { seasonId: season.id } })) return false;
  const earlier = await tx.auction.count({ where: { id: { lt: auctionId }, createdAt: { gte: season.createdAt } } });
  if (earlier > 0) return false;
  const cars = await tx.car.findMany({ where: { teamId: null, status: "DISPONIVEL" }, select: { id: true }, orderBy: { id: "asc" } });
  const carId = drawWildcard(cars.map((c) => c.id), random);
  if (carId === null) return false;
  await tx.wildcard.create({ data: { seasonId: season.id, carId, source: "SORTEIO" } });
  return true;
}

/** O Wildcard não pode ser comprado nem vendido até o fim da temporada. */
export async function assertNotWildcard(tx: Tx, carId: number) {
  if ((await activeWildcard(tx))?.carId === carId) {
    throw new Error("Este carrinho não pode entrar numa escuderia até o fim da temporada.");
  }
}

/**
 * Credita os CR do Wildcard num GP. Na correção de um resultado, refaz o lançamento, mas só se o
 * Wildcard já valia quando o GP foi lançado pela primeira vez.
 */
export async function creditWildcard(
  tx: Tx,
  gp: { id: number; name: string; status: string; seasonId: number; modality: { format: string } },
  scores: CarScore[],
) {
  const wildcard = await tx.wildcard.findUnique({ where: { seasonId: gp.seasonId } });
  if (!wildcard) return;
  const removed = await tx.wildcardEntry.deleteMany({ where: { wildcardId: wildcard.id, gpId: gp.id } });
  if (gp.status === "CONCLUIDO" && removed.count === 0) return;
  await tx.wildcardEntry.create({
    data: {
      wildcardId: wildcard.id,
      type: "PREMIO_GP",
      gpId: gp.id,
      amount: wildcardPrize(scores, wildcard.carId, gp.modality.format),
      description: `Prêmio do ${gp.name}`,
    },
  });
}

async function startMaintenance(tx: Tx, carId: number, reason: string) {
  const car = await tx.car.update({ where: { id: carId }, data: { status: "MANUTENCAO", maintenanceGpsRemaining: 0 } });
  await tx.carChange.create({ data: { carId, field: "status", oldValue: "DISPONIVEL", newValue: "MANUTENCAO", reason } });
  // Em manutenção ele não pontua: sai dos sorteios já feitos para GPs ainda não disputados.
  await tx.gpDraw.deleteMany({ where: { carId, gp: { status: "PLANEJADO" } } });
  return car;
}

async function finishMaintenance(tx: Tx, carId: number, reason: string) {
  const before = await tx.car.findUniqueOrThrow({ where: { id: carId } });
  const efficiency = before.efficiency + INVESTMENT_EFFICIENCY_GAIN;
  await tx.car.update({ where: { id: carId }, data: { status: "DISPONIVEL", maintenanceGpsRemaining: 0, efficiency } });
  await tx.carChange.createMany({
    data: [
      { carId, field: "efficiency", oldValue: String(before.efficiency), newValue: String(efficiency), reason },
      { carId, field: "status", oldValue: "MANUTENCAO", newValue: "DISPONIVEL", reason },
    ],
  });
}

/**
 * Uma escuderia mandou um carrinho para a manutenção: na primeira vez da temporada, o Wildcard vai
 * junto, de graça, e o segredo acaba. Devolve o carrinho que foi junto, ou nulo.
 */
export async function dragWildcard(tx: Tx, teamName: string) {
  const wildcard = await activeWildcard(tx);
  if (!wildcard || wildcard.revealedAt) return null;
  await tx.wildcard.update({ where: { id: wildcard.id }, data: { revealedAt: new Date() } });
  return startMaintenance(tx, wildcard.carId, `Wildcard: foi junto com a primeira manutenção da temporada, da ${teamName}`);
}

/** O Realizador manda o Wildcard de novo para a manutenção, pago com o saldo dele. */
export async function sendWildcard() {
  await db.$transaction(async (tx) => {
    const wildcard = await activeWildcard(tx);
    if (!wildcard) throw new Error("O Wildcard desta temporada ainda não foi definido.");
    const car = await tx.car.findUniqueOrThrow({ where: { id: wildcard.carId } });
    const check = canSendWildcard({
      revealed: wildcard.revealedAt !== null,
      status: car.status,
      balance: await balanceOf(tx, wildcard.id),
    });
    if (!check.ok) throw new Error(check.reason);
    await tx.wildcardEntry.create({
      data: { wildcardId: wildcard.id, type: "MANUTENCAO", amount: -INVESTMENT_COST, description: "Manutenção decidida pelo Realizador" },
    });
    await startMaintenance(tx, car.id, `Wildcard: manutenção de ${INVESTMENT_COST} CR decidida pelo Realizador`);
  });
}

/** O Realizador encerra a manutenção do Wildcard, quando quiser. */
export async function endWildcardMaintenance() {
  await db.$transaction(async (tx) => {
    const wildcard = await activeWildcard(tx);
    const car = wildcard && (await tx.car.findUniqueOrThrow({ where: { id: wildcard.carId } }));
    if (car?.status !== "MANUTENCAO") throw new Error("O Wildcard não está em manutenção.");
    await finishMaintenance(tx, car.id, "Wildcard: manutenção encerrada pelo Realizador");
  });
}

/** Fim da temporada: o Wildcard volta a ser um carrinho sem equipe comum, fora da manutenção. */
export async function releaseWildcard(tx: Tx, seasonId: number) {
  const wildcard = await tx.wildcard.findUnique({ where: { seasonId } });
  if (!wildcard) return;
  const car = await tx.car.findUniqueOrThrow({ where: { id: wildcard.carId } });
  if (car.status === "MANUTENCAO") await finishMaintenance(tx, car.id, "Wildcard: manutenção encerrada no fim da temporada");
}
