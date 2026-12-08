/**
 * Motor de regras do Hot Wheels Grand Prix.
 * Funções puras, sem banco de dados, para serem testadas isoladamente.
 */

export const INVESTMENT_COST = 50;
export const INVESTMENT_EFFICIENCY_GAIN = 10;
export const MAINTENANCE_GPS = 2;
export const MIN_AVAILABLE_CARS = 4;
export const MIN_SQUAD = 4;
export const MAX_SQUAD = 6;

/** Em GP individual, a equipe dona recebe em CR 5 vezes os pontos do carrinho (50, 45... até 5). */
export const INDIVIDUAL_PRIZE_PER_POINT = 5;

/** Pontos por carrinho por colocação da equipe em GP por equipe (1.ª a 4.ª). */
export const TEAM_MODALITY_POINTS = [20, 15, 10, 5] as const;

/** Em GP por equipe, a equipe recebe 4 CR por ponto, por carrinho que possui (80, 60, 40, 20). */
export const TEAM_PRIZE_PER_POINT = 4;

/** Prêmio em CR por carrinho para a equipe que terminou em `position` num GP por equipe. */
export function teamModalityPrize(position: number): number {
  return teamModalityPoints(position) * TEAM_PRIZE_PER_POINT;
}

/** Prêmios de construtores no fim da temporada (1.º a 3.º), em CR. */
export const CONSTRUCTORS_PRIZES = [300, 200, 100] as const;

/**
 * Pontos de um carrinho em GP individual.
 * 10 para o 1.º, caindo 1 por posição até o 10.º; zero do 11.º em diante.
 * Com menos de 10 participantes, o 1.º faz tantos pontos quanto o número de participantes.
 */
export function individualPoints(position: number, participants: number): number {
  if (!Number.isInteger(position) || position < 1) throw new Error("Posição inválida");
  if (position > participants) throw new Error("Posição maior que o número de participantes");
  const top = Math.min(10, participants);
  return position <= top ? top - position + 1 : 0;
}

/**
 * Prêmio em CR de um carrinho em GP individual: 50 para o 1.º, caindo 5 por posição até 5 no 10.º.
 * Com menos de 10 participantes, o 1.º recebe 5 vezes o número de participantes (8 carrinhos: 40, 35...).
 */
export function individualPrize(position: number, participants: number): number {
  return individualPoints(position, participants) * INDIVIDUAL_PRIZE_PER_POINT;
}

/** Pontos por carrinho para a equipe que terminou em `position` num GP por equipe. */
export function teamModalityPoints(position: number): number {
  return TEAM_MODALITY_POINTS[position - 1] ?? 0;
}

export interface Placement {
  carId: number;
  position: number;
}

/**
 * Confere um lançamento de GP individual: todos os participantes presentes,
 * nenhum intruso e posições 1..N sem repetição.
 */
export function validateIndividualPlacements(placements: Placement[], participantIds: number[]): string[] {
  const errors: string[] = [];
  const expected = new Set(participantIds);
  const seenCars = new Set<number>();
  const seenPositions = new Set<number>();
  for (const p of placements) {
    if (!expected.has(p.carId)) errors.push(`Carrinho ${p.carId} não está entre os participantes.`);
    if (seenCars.has(p.carId)) errors.push(`Carrinho ${p.carId} lançado duas vezes.`);
    seenCars.add(p.carId);
    if (!Number.isInteger(p.position) || p.position < 1 || p.position > participantIds.length) {
      errors.push(`Posição ${p.position} fora do intervalo 1 a ${participantIds.length}.`);
    } else if (seenPositions.has(p.position)) {
      errors.push(`Posição ${p.position} repetida.`);
    }
    seenPositions.add(p.position);
  }
  for (const id of expected) if (!seenCars.has(id)) errors.push(`Falta a posição do carrinho ${id}.`);
  return errors;
}

export interface CarRef {
  id: number;
  /** Dono atual; null para carrinho sem equipe. */
  teamId: number | null;
}

export interface CarScore {
  carId: number;
  position: number | null;
  points: number;
  ownerTeamId: number | null;
  playedForTeamId: number | null;
}

export interface TeamCredit {
  teamId: number;
  amount: number;
}

export interface GpOutcome {
  scores: CarScore[];
  credits: TeamCredit[];
}

function sumCredits(entries: TeamCredit[]): TeamCredit[] {
  const byTeam = new Map<number, number>();
  for (const e of entries) byTeam.set(e.teamId, (byTeam.get(e.teamId) ?? 0) + e.amount);
  return [...byTeam].filter(([, amount]) => amount > 0).map(([teamId, amount]) => ({ teamId, amount }));
}

/**
 * GP individual: cada carrinho pontua pela colocação, e a equipe dona recebe
 * em CR 5 vezes os pontos (50 a 5). Carrinho sem equipe pontua mas não gera CR.
 */
export function scoreIndividualGp(cars: CarRef[], placements: Placement[]): GpOutcome {
  const errors = validateIndividualPlacements(placements, cars.map((c) => c.id));
  if (errors.length) throw new Error(errors.join(" "));
  const byId = new Map(cars.map((c) => [c.id, c]));
  const scores = placements.map((p) => {
    const car = byId.get(p.carId)!;
    return {
      carId: p.carId,
      position: p.position,
      points: individualPoints(p.position, cars.length),
      ownerTeamId: car.teamId,
      playedForTeamId: car.teamId,
    };
  });
  const credits = sumCredits(
    scores.filter((s) => s.ownerTeamId !== null).map((s) => ({ teamId: s.ownerTeamId!, amount: s.points * INDIVIDUAL_PRIZE_PER_POINT })),
  );
  return { scores, credits };
}

export interface TeamPlacement {
  teamId: number;
  position: number;
}

/**
 * GP por equipe (ex.: football): só as 4 primeiras equipes pontuam.
 * - Todo carrinho do elenco da equipe pontua, inclusive os que estão em manutenção.
 * - Carrinhos sem equipe sorteados para a equipe pontuam, mas não geram CR.
 * - A equipe recebe 4 CR por ponto (80, 60, 40, 20) por carrinho que possui.
 *
 * `roster` = todos os carrinhos com dono (inclusive em manutenção).
 * `draw` = carrinho sem equipe -> equipe pela qual jogou.
 */
export function scoreTeamGp(
  roster: CarRef[],
  draw: Map<number, number>,
  placements: TeamPlacement[],
): GpOutcome {
  const positions = new Set<number>();
  const teams = new Set<number>();
  for (const p of placements) {
    if (p.position < 1 || p.position > 4) throw new Error("Só as 4 primeiras equipes pontuam.");
    if (positions.has(p.position)) throw new Error(`Posição ${p.position} repetida.`);
    if (teams.has(p.teamId)) throw new Error(`Equipe ${p.teamId} lançada duas vezes.`);
    positions.add(p.position);
    teams.add(p.teamId);
  }
  const pointsByTeam = new Map(placements.map((p) => [p.teamId, teamModalityPoints(p.position)]));

  const scores: CarScore[] = roster.map((car) => ({
    carId: car.id,
    position: null,
    points: car.teamId !== null ? (pointsByTeam.get(car.teamId) ?? 0) : 0,
    ownerTeamId: car.teamId,
    playedForTeamId: car.teamId,
  }));
  for (const [carId, teamId] of draw) {
    scores.push({ carId, position: null, points: pointsByTeam.get(teamId) ?? 0, ownerTeamId: null, playedForTeamId: teamId });
  }
  const credits = sumCredits(
    scores.filter((s) => s.ownerTeamId !== null).map((s) => ({ teamId: s.ownerTeamId!, amount: s.points * TEAM_PRIZE_PER_POINT })),
  );
  return { scores, credits };
}

/**
 * Sorteio dos carrinhos sem equipe para um GP por equipe.
 * Em cada rodada, cada equipe recebe no máximo um carrinho; equipes já sorteadas
 * saem até a rodada acabar. Se sobrarem carrinhos, nova rodada com todas.
 * `random` retorna um número em [0, 1) — injetável para testes.
 */
export function drawUnownedCars(
  carIds: number[],
  teamIds: number[],
  random: () => number = Math.random,
): { carId: number; teamId: number; round: number }[] {
  if (teamIds.length === 0) return [];
  const result: { carId: number; teamId: number; round: number }[] = [];
  let pool: number[] = [];
  let round = 0;
  for (const carId of carIds) {
    if (pool.length === 0) {
      pool = [...teamIds];
      round += 1;
    }
    const index = Math.floor(random() * pool.length);
    const [teamId] = pool.splice(index, 1);
    result.push({ carId, teamId, round });
  }
  return result;
}

export interface SquadCar {
  id: number;
  status: "DISPONIVEL" | "MANUTENCAO";
}

/**
 * Confere se a equipe pode investir em um carrinho: custa 50 CR, o carrinho vai
 * para manutenção e a equipe precisa continuar com pelo menos 4 disponíveis.
 */
export function canInvest(squad: SquadCar[], carId: number, cash: number): { ok: true } | { ok: false; reason: string } {
  const car = squad.find((c) => c.id === carId);
  if (!car) return { ok: false, reason: "O carrinho não pertence à equipe." };
  if (car.status === "MANUTENCAO") return { ok: false, reason: "O carrinho já está em manutenção." };
  if (cash < INVESTMENT_COST) return { ok: false, reason: `Caixa insuficiente: o investimento custa ${INVESTMENT_COST} CR.` };
  const availableAfter = squad.filter((c) => c.status === "DISPONIVEL").length - 1;
  if (availableAfter < MIN_AVAILABLE_CARS) {
    return { ok: false, reason: `A equipe ficaria com ${availableAfter} carrinhos disponíveis; o mínimo é ${MIN_AVAILABLE_CARS}.` };
  }
  return { ok: true };
}

export interface MaintenanceState {
  status: "DISPONIVEL" | "MANUTENCAO";
  maintenanceGpsRemaining: number;
  efficiency: number;
}

/** Avança a manutenção de um carrinho após um GP concluído (qualquer modalidade). */
export function advanceMaintenance(state: MaintenanceState): MaintenanceState & { finished: boolean } {
  if (state.status !== "MANUTENCAO") return { ...state, finished: false };
  const remaining = state.maintenanceGpsRemaining - 1;
  if (remaining > 0) return { ...state, maintenanceGpsRemaining: remaining, finished: false };
  return {
    status: "DISPONIVEL",
    maintenanceGpsRemaining: 0,
    efficiency: state.efficiency + INVESTMENT_EFFICIENCY_GAIN,
    finished: true,
  };
}

export interface StandingRow {
  id: number;
  points: number;
  wins: number;
  podiums: number;
}

/** Classificação: pontos, depois vitórias, depois pódios. */
export function sortStandings<T extends StandingRow>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums);
}
