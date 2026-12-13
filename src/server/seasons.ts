/**
 * Novas equipes, virada de temporada e carrinhos que as escuderias põem no próximo leilão.
 * As regras ficam em src/domain/seasons.ts.
 */
import { agentBackend, type AgentBackend } from "@/agents";
import type { ListingContext, MarketCarSheet } from "@/agents/template";
import type { ListingDecision } from "@/agents/types";
import { lotStartPrice } from "@/domain/auction";
import {
  agentListingsAllowed,
  constructorsPrizes,
  listingErrors,
  newTeamStatus,
  seasonTurnover,
  STARTING_CASH,
} from "@/domain/seasons";
import { AgentSetupError, isSetupError, loadCarSheets } from "./agent-context";
import { carLabel } from "./cars";
import { db } from "./db";
import { getActiveSeason } from "./gps";
import { loadIdentities } from "./news";
import { constructorsStandings } from "./standings";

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

  const standings = await constructorsStandings(season.id);
  const prizes = constructorsPrizes(standings.map((s) => ({ teamId: s.id, rank: s.rank, points: s.points })));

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
    // O prêmio de construtores é pago depois do reinício, e fica para a nova temporada.
    for (const p of prizes) {
      await tx.team.update({ where: { id: p.teamId }, data: { cash: { increment: p.amount } } });
      await tx.transaction.create({
        data: {
          teamId: p.teamId,
          type: "PREMIO_CONSTRUTORES",
          amount: p.amount,
          description: `Prêmio de construtores da ${season.name}: ${p.rank}º lugar`,
        },
      });
    }
    if (turnover.debuts.length) {
      await tx.team.updateMany({ where: { id: { in: turnover.debuts } }, data: { status: "ATIVA" } });
    }
    return { season: next, debuts: turnover.debuts.length, adjusted: turnover.cashAdjustments.length, prizes: prizes.length };
  });
}

/** Os agentes podem decidir os anúncios agora? (reinício de temporada, a partir da segunda) */
export async function agentListingsOpen() {
  const [seasonsSoFar, concluded, auction] = await Promise.all([
    db.season.count(),
    concludedGpsInActiveSeason(),
    db.auction.findFirst({ where: { status: "ABERTO" } }),
  ]);
  return agentListingsAllowed({ seasonsSoFar, concludedGpsInActiveSeason: concluded, auctionOpen: !!auction });
}

/** Tentativas que o agente tem para corrigir anúncios recusados pelas regras. */
const LISTING_ATTEMPTS = 2;

/**
 * No reinício da temporada, cada agente decide quais carrinhos da sua escuderia vão ao leilão e por
 * qual preço inicial. Rodar de novo substitui os anúncios anteriores. Devolve quantos carrinhos entraram.
 */
export async function runAgentListings(backend: AgentBackend = agentBackend()) {
  const identityOf = await loadIdentities();
  if (!(await agentListingsOpen())) {
    throw new Error("Os agentes só decidem os anúncios no reinício da temporada (a partir da segunda), antes do 1º GP e do leilão.");
  }
  const season = await getActiveSeason();
  const [teams, { cars, sheet }, unowned] = await Promise.all([
    db.team.findMany({ where: { status: "ATIVA" }, orderBy: { name: "asc" } }),
    loadCarSheets(),
    db.car.findMany({ where: { teamId: null, kind: "MERCADO" } }),
  ]);
  const squadOf = (teamId: number): MarketCarSheet[] =>
    cars.filter((c) => c.teamId === teamId).map((c) => ({ ...sheet(c), id: c.id }));

  // Rodar de novo recomeça do zero.
  await db.car.updateMany({ where: { auctionAskPrice: { not: null } }, data: { auctionAskPrice: null } });

  const results = await Promise.all(
    teams.map(async (team) => {
      const me = { cash: team.cash, squad: squadOf(team.id) };
      if (me.squad.filter((c) => c.kind !== "F1").length === 0) return { team: team.name, listed: 0, notes: [] as string[] };
      const ctx: ListingContext = {
        season: season.name,
        me,
        others: teams.filter((t) => t.id !== team.id).map((t) => ({ teamName: t.name, cash: t.cash, squad: squadOf(t.id) })),
        unowned: unowned.map((c) => ({ name: carLabel(c), startPrice: lotStartPrice(c) })),
      };
      let errors: string[] = [];
      for (let attempt = 0; attempt < LISTING_ATTEMPTS; attempt++) {
        let decisions: ListingDecision[];
        try {
          decisions = await backend.list(
            identityOf(team),
            { ...ctx, previousErrors: errors.length ? errors : undefined },
          );
        } catch (error) {
          if (isSetupError(error)) throw new AgentSetupError(error);
          return { team: team.name, listed: 0, notes: [`Sem resposta do agente: ${error instanceof Error ? error.message : error}`] };
        }
        errors = [];
        const accepted: ListingDecision[] = [];
        for (const d of decisions) {
          const car = cars.find((c) => c.id === d.carId);
          const problems = car
            ? listingErrors({
                car,
                teamId: team.id,
                teamStatus: team.status,
                askPrice: d.askPrice,
                squadSize: me.squad.length,
                alreadyListed: accepted.length,
                concludedGpsInActiveSeason: 0,
                auctionOpen: false,
              })
            : ["Carrinho inexistente."];
          if (problems.length) errors.push(`#${d.carId} por ${d.askPrice} CR: ${problems.join(" ")}`);
          else if (!accepted.some((a) => a.carId === d.carId)) accepted.push(d);
        }
        if (errors.length === 0 || attempt === LISTING_ATTEMPTS - 1) {
          for (const d of accepted) {
            const car = cars.find((c) => c.id === d.carId)!;
            await db.car.update({ where: { id: d.carId }, data: { auctionAskPrice: d.askPrice } });
            await db.carChange.create({
              data: {
                carId: d.carId,
                field: "auctionAskPrice",
                oldValue: null,
                newValue: String(d.askPrice),
                reason: `${team.name} pôs ${carLabel(car)} no leilão da ${season.name}: ${d.reasoning}`,
              },
            });
          }
          return { team: team.name, listed: accepted.length, notes: errors };
        }
      }
      return { team: team.name, listed: 0, notes: errors };
    }),
  );
  return results;
}

