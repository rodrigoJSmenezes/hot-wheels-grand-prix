/**
 * Regras do leilão de carrinhos. Funções puras, sem banco de dados.
 *
 * - Um carrinho por vez, do mais caro ao mais barato.
 * - Lance fechado e único por escuderia: oferta ou abstenção.
 * - Oferta: no mínimo o preço inicial, em múltiplos de 5 CR e sem passar do caixa.
 * - Não pode se abster em dois lotes seguidos (exceto elenco cheio ou sem caixa).
 * - Abaixo do mínimo de carrinhos, a escuderia é obrigada a ofertar.
 * - Vence a maior oferta válida. Empate: as equipes fora do empate votam;
 *   empate na votação: o organizador decide.
 */
import { MAX_SQUAD, MIN_SQUAD } from "./rules";

export const BID_STEP = 5;

/** Preço inicial de um lote: o último valor negociado ou, sem ele, o preço inicial do carrinho. */
export function lotStartPrice(car: { currentValue: number; initialPrice: number }): number {
  return car.currentValue > 0 ? car.currentValue : car.initialPrice;
}

/** Menor oferta válida: o preço inicial arredondado para cima ao múltiplo de 5. */
export function minimumBid(startPrice: number): number {
  return Math.ceil(startPrice / BID_STEP) * BID_STEP;
}

/** Ordem do leilão: do mais caro ao mais barato; empate de preço pelo nome. */
export function auctionOrder<T extends { name: string; startPrice: number }>(cars: T[]): T[] {
  return [...cars].sort((a, b) => b.startPrice - a.startPrice || a.name.localeCompare(b.name, "pt-BR"));
}

export interface BidderState {
  teamId: number;
  cash: number;
  /** Carrinhos no elenco, contando o de F1. */
  squadSize: number;
  /** A equipe se absteve (sem isenção) no lote imediatamente anterior deste leilão. */
  abstainedLastLot: boolean;
}

export type Obligation =
  | { kind: "ISENTA"; reason: string }
  | { kind: "OBRIGADA"; reason: string }
  | { kind: "LIVRE" };

/** O que a regra exige da escuderia neste lote. */
export function bidObligation(state: BidderState, startPrice: number): Obligation {
  if (state.squadSize >= MAX_SQUAD) {
    return { kind: "ISENTA", reason: `Elenco completo (${MAX_SQUAD} carrinhos): não pode comprar.` };
  }
  if (state.cash < minimumBid(startPrice)) {
    return { kind: "ISENTA", reason: `Caixa de ${state.cash} CR não cobre a oferta mínima de ${minimumBid(startPrice)} CR.` };
  }
  if (state.squadSize < MIN_SQUAD) {
    return {
      kind: "OBRIGADA",
      reason: `Elenco com ${state.squadSize} carrinhos, abaixo do mínimo de ${MIN_SQUAD}: a oferta é obrigatória.`,
    };
  }
  if (state.abstainedLastLot) {
    return { kind: "OBRIGADA", reason: "Absteve-se no lote anterior: não pode se abster duas vezes seguidas." };
  }
  return { kind: "LIVRE" };
}

/** Confere um lance. `amount` nulo é abstenção. Devolve a lista de erros (vazia = válido). */
export function validateBid(amount: number | null, state: BidderState, startPrice: number): string[] {
  const obligation = bidObligation(state, startPrice);
  if (amount === null) {
    return obligation.kind === "OBRIGADA" ? [`Abstenção não permitida. ${obligation.reason}`] : [];
  }
  if (obligation.kind === "ISENTA") return [`Oferta não permitida. ${obligation.reason}`];
  const errors: string[] = [];
  if (!Number.isInteger(amount)) errors.push("A oferta deve ser um número inteiro de CR.");
  if (amount < startPrice) errors.push(`A oferta mínima é ${minimumBid(startPrice)} CR (preço inicial ${startPrice} CR).`);
  if (amount % BID_STEP !== 0) errors.push(`A oferta deve ser múltiplo de ${BID_STEP} CR.`);
  if (amount > state.cash) errors.push(`A oferta passa do caixa da equipe (${state.cash} CR).`);
  return errors;
}

export interface PlacedBid {
  teamId: number;
  amount: number | null;
}

export type LotOutcome =
  | { kind: "SEM_VENDA" }
  | { kind: "VENCEDOR"; teamId: number; price: number }
  | { kind: "EMPATE"; teamIds: number[]; price: number };

/** Apura o lote: maior oferta vence; ofertas iguais no topo vão para o desempate. */
export function resolveLot(bids: PlacedBid[]): LotOutcome {
  const offers = bids.filter((b): b is { teamId: number; amount: number } => b.amount !== null);
  if (offers.length === 0) return { kind: "SEM_VENDA" };
  const price = Math.max(...offers.map((b) => b.amount));
  const top = offers.filter((b) => b.amount === price).map((b) => b.teamId);
  return top.length === 1 ? { kind: "VENCEDOR", teamId: top[0], price } : { kind: "EMPATE", teamIds: top, price };
}

/** Quem vota no desempate: todas as equipes ativas fora do empate. */
export function tieVoters(activeTeamIds: number[], tiedTeamIds: number[]): number[] {
  const tied = new Set(tiedTeamIds);
  return activeTeamIds.filter((id) => !tied.has(id));
}

export type TieOutcome = { kind: "VENCEDOR"; teamId: number } | { kind: "ORGANIZADOR"; teamIds: number[] };

/** Apura os votos de desempate. Empate na votação (ou nenhum voto) fica com o organizador. */
export function resolveTieVotes(votes: { choiceTeamId: number }[], tiedTeamIds: number[]): TieOutcome {
  const count = new Map(tiedTeamIds.map((id) => [id, 0]));
  for (const v of votes) if (count.has(v.choiceTeamId)) count.set(v.choiceTeamId, count.get(v.choiceTeamId)! + 1);
  const best = Math.max(...count.values());
  const leaders = [...count].filter(([, n]) => n === best).map(([id]) => id);
  if (best === 0 || leaders.length > 1) return { kind: "ORGANIZADOR", teamIds: leaders };
  return { kind: "VENCEDOR", teamId: leaders[0] };
}

/**
 * Re-leilão: se os lotes acabaram e alguma equipe está abaixo do mínimo,
 * os carrinhos não vendidos voltam a leilão. Devolve as equipes abaixo do mínimo.
 */
export function teamsBelowMinimum(squads: { teamId: number; squadSize: number }[]): number[] {
  return squads.filter((s) => s.squadSize < MIN_SQUAD).map((s) => s.teamId);
}
