import { sortStandings } from "@/domain/rules";
import { db } from "./db";

/** Classificação individual da temporada: pontos, vitórias e pódios por carrinho. */
export async function individualStandings(seasonId: number) {
  const [cars, results] = await Promise.all([
    db.car.findMany({ include: { team: true } }),
    db.gpResult.findMany({ where: { gp: { seasonId } } }),
  ]);
  const rows = cars.map((car) => {
    const mine = results.filter((r) => r.carId === car.id);
    return {
      id: car.id,
      car,
      points: mine.reduce((sum, r) => sum + r.points, 0),
      wins: mine.filter((r) => r.position === 1).length,
      podiums: mine.filter((r) => r.position !== null && r.position <= 3).length,
    };
  });
  return sortStandings(rows).map((row, index) => ({ ...row, rank: index + 1 }));
}

/** Construtores: soma dos pontos dos carrinhos que a equipe possuía no momento de cada GP. */
export async function constructorsStandings(seasonId: number) {
  const [teams, results] = await Promise.all([
    db.team.findMany({ where: { status: "ATIVA" } }),
    db.gpResult.findMany({ where: { gp: { seasonId }, ownerTeamId: { not: null } } }),
  ]);
  const rows = teams.map((team) => {
    const mine = results.filter((r) => r.ownerTeamId === team.id);
    return {
      id: team.id,
      team,
      points: mine.reduce((sum, r) => sum + r.points, 0),
      wins: mine.filter((r) => r.position === 1).length,
      podiums: mine.filter((r) => r.position !== null && r.position <= 3).length,
    };
  });
  return sortStandings(rows).map((row, index) => ({ ...row, rank: index + 1 }));
}
