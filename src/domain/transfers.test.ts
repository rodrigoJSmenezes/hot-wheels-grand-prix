import { describe, expect, it } from "vitest";
import { freeCarPrice, newValues, validateProposal, windowDue, type MarketCar, type Proposal } from "./transfers";

const car = (id: number, teamId: number | null, over: Partial<MarketCar> = {}): MarketCar => ({
  id,
  teamId,
  kind: "MERCADO",
  status: "DISPONIVEL",
  value: 100,
  ...over,
});

// Equipe 1: F1 (#1) + 4 de mercado. Equipe 2: F1 (#10) + 3 de mercado. #20 sem equipe.
const cars: MarketCar[] = [
  car(1, 1, { kind: "F1" }), car(2, 1), car(3, 1), car(4, 1), car(5, 1),
  car(10, 2, { kind: "F1" }), car(11, 2), car(12, 2), car(13, 2),
  car(20, null, { value: 82 }),
];
const teams = [{ id: 1, cash: 300 }, { id: 2, cash: 100 }];
const base = { proposerId: 1, counterpartyId: 2, offeredCarId: null, requestedCarId: null, cash: 0 };

describe("abertura da janela", () => {
  it("abre a cada 3 GPs concluídos, uma vez", () => {
    expect(windowDue(2, [])).toBeNull();
    expect(windowDue(3, [])).toBe(3);
    expect(windowDue(3, [3])).toBeNull();
    expect(windowDue(6, [3])).toBe(6);
    expect(windowDue(7, [3, 6])).toBeNull();
  });
});

describe("validateProposal", () => {
  it("aceita venda que respeita elenco, disponíveis e caixa", () => {
    const p: Proposal = { ...base, kind: "VENDA", offeredCarId: 2, cash: -100 };
    expect(validateProposal(p, teams, cars)).toEqual([]);
  });

  it("recusa venda acima do caixa do comprador", () => {
    const p: Proposal = { ...base, kind: "VENDA", offeredCarId: 2, cash: -150 };
    expect(validateProposal(p, teams, cars).join()).toContain("caixa negativo");
  });

  it("recusa compra que deixa o vendedor abaixo do mínimo", () => {
    const p: Proposal = { ...base, kind: "COMPRA", requestedCarId: 11, cash: 50 };
    expect(validateProposal(p, teams, cars).join()).toContain("mínimo é 4");
  });

  it("recusa negociar o carro de F1 e carrinho de outro dono", () => {
    expect(validateProposal({ ...base, kind: "VENDA", offeredCarId: 1, cash: -50 }, teams, cars).join()).toContain("F1");
    expect(validateProposal({ ...base, kind: "VENDA", offeredCarId: 11, cash: -50 }, teams, cars).join()).toContain("não é da sua");
  });

  it("recusa valor fora do múltiplo de 5", () => {
    expect(validateProposal({ ...base, kind: "VENDA", offeredCarId: 2, cash: -52 }, teams, cars).join()).toContain("múltiplo de 5");
  });

  it("aceita troca equilibrada e mantém os elencos", () => {
    const p: Proposal = { ...base, kind: "TROCA", offeredCarId: 2, requestedCarId: 11, cash: 20 };
    expect(validateProposal(p, teams, cars)).toEqual([]);
  });

  it("compra carrinho sem equipe pelo valor atual arredondado", () => {
    expect(freeCarPrice(82)).toBe(85);
    const p: Proposal = { ...base, counterpartyId: null, kind: "COMPRA_LIVRE", requestedCarId: 20, cash: 85 };
    expect(validateProposal(p, teams, cars)).toEqual([]);
    expect(validateProposal({ ...p, cash: 80 }, teams, cars).join()).toContain("85 CR");
  });

  it("libera carrinho só se o elenco continuar no mínimo", () => {
    const p: Proposal = { ...base, counterpartyId: null, kind: "LIBERACAO", offeredCarId: 2 };
    expect(validateProposal(p, teams, cars)).toEqual([]);
    const fromSmall: Proposal = { ...p, proposerId: 2, offeredCarId: 11 };
    expect(validateProposal(fromSmall, teams, cars).join()).toContain("mínimo é 4");
  });

  it("exige 4 disponíveis depois da operação", () => {
    const withMaint = cars.map((c) => (c.id === 3 ? { ...c, status: "MANUTENCAO" as const } : c));
    const p: Proposal = { ...base, kind: "VENDA", offeredCarId: 2, cash: -50 };
    expect(validateProposal(p, teams, withMaint).join()).toContain("disponíveis");
  });
});

describe("novo valor", () => {
  it("vendido ou comprado passa a valer o preço; troca não muda", () => {
    expect(newValues({ ...base, kind: "VENDA", offeredCarId: 2, cash: -90 })).toEqual([{ carId: 2, value: 90 }]);
    expect(newValues({ ...base, kind: "COMPRA", requestedCarId: 11, cash: 70 })).toEqual([{ carId: 11, value: 70 }]);
    expect(newValues({ ...base, kind: "TROCA", offeredCarId: 2, requestedCarId: 11, cash: 10 })).toEqual([]);
  });
});
