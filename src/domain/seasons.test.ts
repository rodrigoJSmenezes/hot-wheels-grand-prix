import { describe, expect, it } from "vitest";
import { listingErrors, newTeamStatus, seasonInProgress, seasonTurnover, STARTING_CASH, type ListingCheck } from "./seasons";

describe("nova equipe", () => {
  it("começa com 1.000 CR", () => {
    expect(STARTING_CASH).toBe(1000);
  });

  it("disputa a temporada se nenhum GP foi concluído", () => {
    expect(seasonInProgress(0)).toBe(false);
    expect(newTeamStatus(0)).toBe("ATIVA");
  });

  it("criada no meio do campeonato, aguarda a próxima temporada", () => {
    expect(seasonInProgress(1)).toBe(true);
    expect(newTeamStatus(1)).toBe("AGUARDANDO");
    expect(newTeamStatus(7)).toBe("AGUARDANDO");
  });
});

describe("virada de temporada", () => {
  const teams = [
    { id: 1, status: "ATIVA", cash: 1430 },
    { id: 2, status: "ATIVA", cash: 120 },
    { id: 3, status: "ATIVA", cash: 1000 },
    { id: 4, status: "AGUARDANDO", cash: 1000 },
    { id: 5, status: "HISTORICA", cash: 0 },
  ];

  it("reinicia o caixa de quem disputa a próxima temporada em 1.000 CR", () => {
    const { cashAdjustments } = seasonTurnover(teams);
    expect(cashAdjustments).toEqual([
      { teamId: 1, from: 1430, delta: -430 },
      { teamId: 2, from: 120, delta: 880 },
    ]);
  });

  it("faz estrear as equipes que aguardavam e ignora as históricas", () => {
    const { debuts, cashAdjustments } = seasonTurnover(teams);
    expect(debuts).toEqual([4]);
    expect(cashAdjustments.some((a) => a.teamId === 5)).toBe(false);
  });
});

describe("carrinho da escuderia no leilão", () => {
  const ok: ListingCheck = {
    car: { kind: "MERCADO", teamId: 1 },
    teamId: 1,
    teamStatus: "ATIVA",
    askPrice: 200,
    squadSize: 6,
    alreadyListed: 0,
    concludedGpsInActiveSeason: 0,
    auctionOpen: false,
  };

  it("pode no começo da temporada, com o preço que a escuderia escolher", () => {
    expect(listingErrors(ok)).toEqual([]);
    expect(listingErrors({ ...ok, askPrice: 37 })).toEqual([]);
  });

  it("não pode depois do primeiro GP concluído", () => {
    expect(listingErrors({ ...ok, concludedGpsInActiveSeason: 1 })).toHaveLength(1);
  });

  it("não pode com leilão em andamento", () => {
    expect(listingErrors({ ...ok, auctionOpen: true })).toHaveLength(1);
  });

  it("não aceita carro de F1, carrinho de outra equipe nem preço inválido", () => {
    expect(listingErrors({ ...ok, car: { kind: "F1", teamId: 1 } })).toHaveLength(1);
    expect(listingErrors({ ...ok, car: { kind: "MERCADO", teamId: 2 } })).toHaveLength(1);
    expect(listingErrors({ ...ok, askPrice: 0 })).toHaveLength(1);
    expect(listingErrors({ ...ok, askPrice: 10.5 })).toHaveLength(1);
  });

  it("não deixa a escuderia abaixo do elenco mínimo", () => {
    expect(listingErrors({ ...ok, squadSize: 5, alreadyListed: 0 })).toEqual([]);
    expect(listingErrors({ ...ok, squadSize: 5, alreadyListed: 1 })).toHaveLength(1);
    expect(listingErrors({ ...ok, squadSize: 4 })).toHaveLength(1);
  });

  it("equipe que aguarda a próxima temporada não anuncia", () => {
    expect(listingErrors({ ...ok, teamStatus: "AGUARDANDO" })).toHaveLength(1);
  });
});
