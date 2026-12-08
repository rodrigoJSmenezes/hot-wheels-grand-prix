/**
 * Regras de novas equipes, virada de temporada e carrinhos que as escuderias põem em leilão.
 * Funções puras, sem banco de dados.
 *
 * - Toda nova equipe começa com 1.000 CR.
 * - Uma equipe criada com a temporada em andamento (algum GP já concluído) não disputa essa
 *   temporada: fica aguardando e estreia na próxima.
 * - Na virada de temporada as equipes mantêm o patrimônio (carrinhos), mas o caixa volta a 1.000 CR.
 * - No começo de cada temporada (nenhum GP concluído), a escuderia pode pôr carrinhos seus no
 *   próximo leilão, com o preço inicial que escolher.
 */
import { MIN_SQUAD } from "./rules";

export const STARTING_CASH = 1000;

/** ATIVA disputa a temporada; AGUARDANDO foi criada no meio dela e estreia na próxima. */
export type NewTeamStatus = "ATIVA" | "AGUARDANDO";

/** A temporada está em andamento quando ao menos um GP dela foi concluído. */
export function seasonInProgress(concludedGps: number): boolean {
  return concludedGps > 0;
}

/** Status de uma equipe criada agora. */
export function newTeamStatus(concludedGpsInActiveSeason: number): NewTeamStatus {
  return seasonInProgress(concludedGpsInActiveSeason) ? "AGUARDANDO" : "ATIVA";
}

export interface TeamAtSeasonEnd {
  id: number;
  status: string;
  cash: number;
}

export interface SeasonTurnover {
  /** Ajuste de caixa de cada equipe que disputa a nova temporada (diferença até 1.000 CR). */
  cashAdjustments: { teamId: number; from: number; delta: number }[];
  /** Equipes que aguardavam e estreiam na nova temporada. */
  debuts: number[];
}

/**
 * Virada de temporada: as ativas e as que aguardavam disputam a próxima, com o caixa reiniciado
 * em 1.000 CR. Os carrinhos não mudam de dono. Equipes históricas ficam de fora.
 */
export function seasonTurnover(teams: TeamAtSeasonEnd[]): SeasonTurnover {
  const playing = teams.filter((t) => t.status === "ATIVA" || t.status === "AGUARDANDO");
  return {
    cashAdjustments: playing
      .filter((t) => t.cash !== STARTING_CASH)
      .map((t) => ({ teamId: t.id, from: t.cash, delta: STARTING_CASH - t.cash })),
    debuts: playing.filter((t) => t.status === "AGUARDANDO").map((t) => t.id),
  };
}

export interface ListingCheck {
  car: { kind: string; teamId: number | null };
  teamId: number;
  teamStatus: string;
  askPrice: number;
  /** Carrinhos da escuderia, contando o de F1. */
  squadSize: number;
  /** Outros carrinhos da escuderia já postos no próximo leilão. */
  alreadyListed: number;
  concludedGpsInActiveSeason: number;
  auctionOpen: boolean;
}

/** Confere se a escuderia pode pôr o carrinho no próximo leilão. Devolve a lista de erros (vazia = pode). */
export function listingErrors(c: ListingCheck): string[] {
  const errors: string[] = [];
  if (c.car.teamId !== c.teamId) errors.push("O carrinho não é desta escuderia.");
  if (c.teamStatus !== "ATIVA") errors.push("Só escuderias ativas na temporada podem pôr carrinhos em leilão.");
  if (c.car.kind === "F1") errors.push("O carro de F1 não pode ir a leilão.");
  if (seasonInProgress(c.concludedGpsInActiveSeason)) {
    errors.push("Carrinhos só vão a leilão no começo da temporada, antes do primeiro GP concluído.");
  }
  if (c.auctionOpen) errors.push("Há um leilão em andamento. Espere ele terminar.");
  if (!Number.isInteger(c.askPrice) || c.askPrice <= 0) errors.push("O preço inicial deve ser um número inteiro de CR maior que zero.");
  if (c.squadSize - c.alreadyListed - 1 < MIN_SQUAD) {
    errors.push(`A escuderia ficaria com menos de ${MIN_SQUAD} carrinhos se todos os anunciados fossem vendidos.`);
  }
  return errors;
}
