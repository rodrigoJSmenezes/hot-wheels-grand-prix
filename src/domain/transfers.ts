/**
 * Regras da janela de transferências. Funções puras, sem banco de dados.
 *
 * - Abre a cada 3 GPs concluídos, pelo organizador.
 * - Ciclos de propostas e respostas (até 3 por janela), no máximo 2 propostas por equipe por ciclo.
 * - Venda, compra e troca entre equipes só com aceite da outra parte e confirmação do organizador.
 * - Compra de carrinho sem equipe pelo valor atual e liberação de carrinho próprio (sem receber CR).
 * - Depois de cada operação: elenco de 4 a 6, ao menos 4 disponíveis e caixa não negativo.
 * - Valores em múltiplos de 5 CR. Carro de F1 não é negociável.
 */
import { MAX_SQUAD, MIN_AVAILABLE_CARS, MIN_SQUAD } from "./rules";

export const WINDOW_EVERY_GPS = 3;
export const MAX_CYCLES = 3;
export const MAX_PROPOSALS_PER_CYCLE = 2;
export const PRICE_STEP = 5;

export type ProposalKind = "VENDA" | "COMPRA" | "TROCA" | "COMPRA_LIVRE" | "LIBERACAO";

export const KIND_LABEL: Record<ProposalKind, string> = {
  VENDA: "venda",
  COMPRA: "compra",
  TROCA: "troca",
  COMPRA_LIVRE: "compra de carrinho sem equipe",
  LIBERACAO: "liberação de carrinho",
};

/**
 * Uma proposta vista do proponente: entrega `offeredCarId`, recebe `requestedCarId`
 * e paga `cash` à outra parte (negativo = recebe). Sem contraparte em COMPRA_LIVRE e LIBERACAO.
 */
export interface Proposal {
  kind: ProposalKind;
  proposerId: number;
  counterpartyId: number | null;
  offeredCarId: number | null;
  requestedCarId: number | null;
  cash: number;
}

export interface MarketCar {
  id: number;
  teamId: number | null;
  kind: "MERCADO" | "F1";
  status: "DISPONIVEL" | "MANUTENCAO";
  value: number;
}

export interface MarketTeam {
  id: number;
  cash: number;
}

/** Quantos GPs concluídos abrem a próxima janela, ou nulo se ainda não é hora. */
export function windowDue(concludedGps: number, windowsAlreadyOpened: number[]): number | null {
  if (concludedGps < WINDOW_EVERY_GPS || concludedGps % WINDOW_EVERY_GPS !== 0) return null;
  return windowsAlreadyOpened.includes(concludedGps) ? null : concludedGps;
}

/** Valor de compra de um carrinho sem equipe: o valor atual, arredondado ao múltiplo de 5. */
export function freeCarPrice(value: number): number {
  return Math.ceil(value / PRICE_STEP) * PRICE_STEP;
}

/** Normaliza a forma da proposta conforme o tipo. Devolve erros de forma (sem olhar o estado). */
export function shapeErrors(p: Proposal): string[] {
  const errors: string[] = [];
  const need = (cond: boolean, msg: string) => cond || errors.push(msg);
  if (!Number.isInteger(p.cash)) errors.push("O valor em CR deve ser um número inteiro.");
  else if (p.cash % PRICE_STEP !== 0) errors.push(`O valor em CR deve ser múltiplo de ${PRICE_STEP}.`);
  switch (p.kind) {
    case "VENDA":
      need(p.counterpartyId !== null, "Venda precisa de uma escuderia compradora.");
      need(p.offeredCarId !== null && p.requestedCarId === null, "Venda entrega um carrinho seu e não pede carrinho.");
      need(p.cash < 0, "Na venda, a outra escuderia paga você: informe o preço.");
      break;
    case "COMPRA":
      need(p.counterpartyId !== null, "Compra precisa da escuderia dona do carrinho.");
      need(p.requestedCarId !== null && p.offeredCarId === null, "Compra pede um carrinho e não entrega carrinho.");
      need(p.cash > 0, "Na compra, você paga a outra escuderia: informe o preço.");
      break;
    case "TROCA":
      need(p.counterpartyId !== null, "Troca precisa de outra escuderia.");
      need(p.offeredCarId !== null && p.requestedCarId !== null, "Troca entrega um carrinho seu e pede um da outra escuderia.");
      break;
    case "COMPRA_LIVRE":
      need(p.counterpartyId === null, "Carrinho sem equipe não tem outra escuderia envolvida.");
      need(p.requestedCarId !== null && p.offeredCarId === null, "Informe o carrinho sem equipe que quer comprar.");
      break;
    case "LIBERACAO":
      need(p.counterpartyId === null && p.cash === 0, "Liberar um carrinho não envolve outra escuderia nem CR.");
      need(p.offeredCarId !== null && p.requestedCarId === null, "Informe o carrinho que quer liberar.");
      break;
  }
  if (p.counterpartyId !== null && p.counterpartyId === p.proposerId) errors.push("Não dá para negociar com a própria escuderia.");
  return errors;
}

/** Confere a proposta contra o estado atual do campeonato. Lista vazia = válida. */
export function validateProposal(p: Proposal, teams: MarketTeam[], cars: MarketCar[]): string[] {
  const errors = shapeErrors(p);
  if (errors.length) return errors;
  const carById = new Map(cars.map((c) => [c.id, c]));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  if (!teamById.has(p.proposerId)) return ["Escuderia proponente inválida."];
  if (p.counterpartyId !== null && !teamById.has(p.counterpartyId)) return ["Escuderia de destino inválida."];

  const offered = p.offeredCarId !== null ? carById.get(p.offeredCarId) : undefined;
  const requested = p.requestedCarId !== null ? carById.get(p.requestedCarId) : undefined;
  if (p.offeredCarId !== null && !offered) errors.push(`Carrinho #${p.offeredCarId} não existe.`);
  if (p.requestedCarId !== null && !requested) errors.push(`Carrinho #${p.requestedCarId} não existe.`);
  if (errors.length) return errors;

  if (offered && offered.teamId !== p.proposerId) errors.push(`O carrinho #${offered.id} não é da sua escuderia.`);
  if (requested) {
    if (p.kind === "COMPRA_LIVRE" && requested.teamId !== null) errors.push(`O carrinho #${requested.id} já tem equipe.`);
    if (p.kind !== "COMPRA_LIVRE" && requested.teamId !== p.counterpartyId) {
      errors.push(`O carrinho #${requested.id} não pertence à escuderia indicada.`);
    }
  }
  for (const car of [offered, requested]) {
    if (car?.kind === "F1") errors.push("O carro de F1 da escuderia não é negociável.");
  }
  if (p.kind === "COMPRA_LIVRE" && requested && p.cash !== freeCarPrice(requested.value)) {
    errors.push(`O carrinho sem equipe custa o valor atual: ${freeCarPrice(requested.value)} CR.`);
  }
  if (errors.length) return errors;

  // Estado depois da operação para cada escuderia envolvida.
  const after = new Map<number, { cash: number; cars: MarketCar[] }>();
  for (const id of [p.proposerId, p.counterpartyId].filter((x): x is number => x !== null)) {
    after.set(id, { cash: teamById.get(id)!.cash, cars: cars.filter((c) => c.teamId === id) });
  }
  const proposer = after.get(p.proposerId)!;
  const other = p.counterpartyId !== null ? after.get(p.counterpartyId)! : null;
  proposer.cash -= p.cash;
  if (other) other.cash += p.cash;
  if (offered) {
    proposer.cars = proposer.cars.filter((c) => c.id !== offered.id);
    if (other) other.cars.push(offered);
  }
  if (requested) {
    if (other) other.cars = other.cars.filter((c) => c.id !== requested.id);
    proposer.cars.push(requested);
  }

  for (const [id, state] of after) {
    const who = id === p.proposerId ? "Sua escuderia" : "A outra escuderia";
    if (state.cash < 0) errors.push(`${who} ficaria com caixa negativo (${state.cash} CR).`);
    if (state.cars.length < MIN_SQUAD) errors.push(`${who} ficaria com ${state.cars.length} carrinhos; o mínimo é ${MIN_SQUAD}.`);
    if (state.cars.length > MAX_SQUAD) errors.push(`${who} ficaria com ${state.cars.length} carrinhos; o máximo é ${MAX_SQUAD}.`);
    const available = state.cars.filter((c) => c.status === "DISPONIVEL").length;
    if (available < MIN_AVAILABLE_CARS) {
      errors.push(`${who} ficaria com ${available} carrinhos disponíveis; o mínimo é ${MIN_AVAILABLE_CARS}.`);
    }
  }
  return errors;
}

/**
 * Novo valor dos carrinhos depois da operação: o carrinho vendido ou comprado passa a valer
 * o preço pago. Em trocas, os valores não mudam (não há preço por carrinho).
 */
export function newValues(p: Proposal): { carId: number; value: number }[] {
  if (p.kind === "VENDA") return [{ carId: p.offeredCarId!, value: -p.cash }];
  if (p.kind === "COMPRA" || p.kind === "COMPRA_LIVRE") return [{ carId: p.requestedCarId!, value: p.cash }];
  return [];
}
