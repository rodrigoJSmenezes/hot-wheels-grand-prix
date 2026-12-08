/**
 * Novas equipes, virada de temporada e carrinhos que as escuderias põem no próximo leilão.
 * As regras ficam em src/domain/seasons.ts.
 */
import { listingErrors, newTeamStatus, seasonTurnover, STARTING_CASH } from "@/domain/seasons";
import { carLabel } from "./cars";
import { db } from "./db";
import { getActiveSeason } from "./gps";

export async function concludedGpsInActiveSeason() {
  const season = await getActiveSeason();
  return db.gp.count({ where: { seasonId: season.id, status: "CONCLUIDO" } });
}

export interface NewTeamInput {
  name: string;
  themeDriver: string | null;
  agentName: string | null;
  agentPersonality: string | null;
  /** Nome do carro de F1 da escuderia. Vazio = sem carro de F1 por enquanto. */
  f1CarName: string | null;
}

/**
 * Cria a escuderia com 1.000 CR. Com a temporada em andamento, ela fica aguardando a próxima
 * e não entra em GPs, leilões nem janelas de transferência até lá.
 */
export async function createTeam(input: NewTeamInput) {
  const status = newTeamStatus(await concludedGpsInActiveSeason());
  return db.$transaction(async (tx) => {
    const team = await tx.team.create({
      data: {
        name: input.name,
        status,
        themeDriver: input.themeDriver,
        agentName: input.agentName,
        agentPersonality: input.agentPersonality,
        cash: STARTING_CASH,
      },
    });
    await tx.transaction.create({
      data: { teamId: team.id, type: "AJUSTE", amount: STARTING_CASH, description: "Orçamento inicial da nova escuderia" },
    });
    if (input.f1CarName) {
      const car = await tx.car.create({ data: { name: input.f1CarName, kind: "F1", teamId: team.id } });
      await tx.carChange.create({
        data: { carId: car.id, field: "cadastro", newValue: car.name, reason: `Carro de F1 da nova escuderia ${team.name}` },
      });
    }
    return team;
  });
}

/**
 * Encerra a temporada ativa e abre a próxima. As equipes mantêm os carrinhos; o caixa de quem
 * disputa a nova temporada volta a 1.000 CR, e as equipes que aguardavam estreiam.
 */
export async function closeSeason(nextSeasonName: string) {
  const season = await getActiveSeason();
  if (await db.auction.findFirst({ where: { status: "ABERTO" } })) throw new Error("Encerre o leilão em andamento antes.");
  if (await db.transferWindow.findFirst({ where: { status: "ABERTA" } })) throw new Error("Feche a janela de transferências antes.");

  return db.$transaction(async (tx) => {
    const teams = await tx.team.findMany();
    const turnover = seasonTurnover(teams);
    await tx.season.update({ where: { id: season.id }, data: { status: "ENCERRADA" } });
    const next = await tx.season.create({ data: { name: nextSeasonName } });
    for (const a of turnover.cashAdjustments) {
      await tx.team.update({ where: { id: a.teamId }, data: { cash: STARTING_CASH } });
      await tx.transaction.create({
        data: {
          teamId: a.teamId,
          type: "AJUSTE",
          amount: a.delta,
          description: `Virada para ${next.name}: caixa de ${a.from} CR reiniciado em ${STARTING_CASH} CR`,
        },
      });
    }
    if (turnover.debuts.length) {
      await tx.team.updateMany({ where: { id: { in: turnover.debuts } }, data: { status: "ATIVA" } });
    }
    return { season: next, debuts: turnover.debuts.length, adjusted: turnover.cashAdjustments.length };
  });
}

/** A escuderia põe um carrinho seu no próximo leilão, com o preço inicial que escolher. */
export async function listCarForAuction(carId: number, askPrice: number) {
  const car = await db.car.findUniqueOrThrow({ where: { id: carId }, include: { team: true } });
  if (!car.team) throw new Error("Carrinho sem equipe já vai a leilão automaticamente.");
  const [squadSize, alreadyListed, concluded, auction] = await Promise.all([
    db.car.count({ where: { teamId: car.team.id } }),
    db.car.count({ where: { teamId: car.team.id, auctionAskPrice: { not: null }, id: { not: car.id } } }),
    concludedGpsInActiveSeason(),
    db.auction.findFirst({ where: { status: "ABERTO" } }),
  ]);
  const errors = listingErrors({
    car,
    teamId: car.team.id,
    teamStatus: car.team.status,
    askPrice,
    squadSize,
    alreadyListed,
    concludedGpsInActiveSeason: concluded,
    auctionOpen: !!auction,
  });
  if (errors.length) throw new Error(errors.join(" "));
  await db.$transaction([
    db.car.update({ where: { id: carId }, data: { auctionAskPrice: askPrice } }),
    db.carChange.create({
      data: {
        carId,
        field: "auctionAskPrice",
        oldValue: car.auctionAskPrice === null ? null : String(car.auctionAskPrice),
        newValue: String(askPrice),
        reason: `${car.team.name} pôs ${carLabel(car)} no próximo leilão`,
      },
    }),
  ]);
}

/** Retira o carrinho do próximo leilão (antes de o leilão começar). */
export async function unlistCar(carId: number) {
  const car = await db.car.findUniqueOrThrow({ where: { id: carId } });
  if (car.auctionAskPrice === null) return;
  await db.$transaction([
    db.car.update({ where: { id: carId }, data: { auctionAskPrice: null } }),
    db.carChange.create({
      data: { carId, field: "auctionAskPrice", oldValue: String(car.auctionAskPrice), newValue: null, reason: "Retirado do próximo leilão" },
    }),
  ]);
}
