/**
 * Regras do Wildcard. Funções puras, sem banco de dados.
 *
 * - Há um único Wildcard por temporada: um carrinho sem equipe, sorteado ao fim do primeiro leilão.
 * - Na primeira vez em que uma escuderia manda um carrinho para a manutenção, ele vai junto, de graça.
 * - Ele acumula os CR que ganha. Depois da primeira ida, o Realizador pode mandá-lo de novo por 50 CR.
 * - A manutenção dele não conta GPs: dura até o Realizador encerrar.
 * - Ele não pode ser comprado nem vendido até o fim da temporada.
 */
import { INDIVIDUAL_PRIZE_PER_POINT, INVESTMENT_COST, type CarScore } from "./rules";

/** Sorteia o Wildcard entre os carrinhos sem equipe. Sem candidatos, não há Wildcard. */
export function drawWildcard(carIds: number[], random: () => number = Math.random): number | null {
  if (carIds.length === 0) return null;
  return carIds[Math.floor(random() * carIds.length)];
}

/** CR que o Wildcard ganha num GP, pelas taxas das escuderias. Fora do GP, zero. */
export function wildcardPrize(scores: CarScore[], carId: number, format: string): number {
  const points = scores.find((s) => s.carId === carId)?.points ?? 0;
  return format === "EQUIPE" ? points : points * INDIVIDUAL_PRIZE_PER_POINT;
}

/** Confere se o Realizador pode mandar o Wildcard de novo para a manutenção. */
export function canSendWildcard(w: { revealed: boolean; status: string; balance: number }): { ok: true } | { ok: false; reason: string } {
  if (!w.revealed) return { ok: false, reason: "A primeira manutenção do Wildcard só acontece junto com a de uma escuderia." };
  if (w.status === "MANUTENCAO") return { ok: false, reason: "O Wildcard já está em manutenção." };
  if (w.balance < INVESTMENT_COST) {
    return { ok: false, reason: `Saldo insuficiente: o Wildcard tem ${w.balance} CR e a manutenção custa ${INVESTMENT_COST} CR.` };
  }
  return { ok: true };
}

/** Nome da equipe para as telas. O Wildcard só aparece como tal depois de revelado. */
export function teamLabel(car: { id: number; team?: { name: string } | null }, revealedCarId: number | null): string {
  if (car.team) return car.team.name;
  return car.id === revealedCarId ? "Wildcard" : "Sem equipe";
}
