import { describe, expect, it } from "vitest";
import {
  agentListingsAllowed,
  constructorsPrizes,
  listingErrors,
  newTeamStatus,
  teamCreationPlan,
  seasonInProgress,
  seasonTurnover,
  STARTING_CASH,
  type ListingCheck,
} from "./seasons";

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

describe("prêmio de construtores", () => {
  it("paga 300, 200 e 100 CR aos 3 primeiros com pontos", () => {
    const prizes = constructorsPrizes([
      { teamId: 7, rank: 1, points: 90 },
      { teamId: 3, rank: 2, points: 60 },
      { teamId: 5, rank: 3, points: 10 },
      { teamId: 1, rank: 4, points: 5 },
    ]);
    expect(prizes).toEqual([
      { teamId: 7, rank: 1, amount: 300 },
      { teamId: 3, rank: 2, amount: 200 },
      { teamId: 5, rank: 3, amount: 100 },
    ]);
  });

  it("não paga quem terminou sem pontos", () => {
    expect(constructorsPrizes([{ teamId: 1, rank: 1, points: 0 }])).toEqual([]);
  });
});

describe("anúncios decididos pelos agentes", () => {
  it("só a partir da segunda temporada, antes do primeiro GP e sem leilão aberto", () => {
    const base = { seasonsSoFar: 2, concludedGpsInActiveSeason: 0, auctionOpen: false };
    expect(agentListingsAllowed(base)).toBe(true);
    expect(agentListingsAllowed({ ...base, seasonsSoFar: 1 })).toBe(false);
    expect(agentListingsAllowed({ ...base, concludedGpsInActiveSeason: 1 })).toBe(false);
    expect(agentListingsAllowed({ ...base, auctionOpen: true })).toBe(false);
  });
});

describe("cadastro de escuderia com nome existente", () => {
  const existing = [
    { id: 1, name: "Mercedes", status: "ATIVA" },
    { id: 7, name: "Ferrari", status: "HISTORICA" },
    { id: 9, name: "Aston", status: "AGUARDANDO" },
  ];

  it("cria quando o nome é novo", () => {
    expect(teamCreationPlan("Sauber", existing)).toEqual({ kind: "CRIAR" });
  });

  it("reativa a equipe histórica, sem diferenciar maiúsculas, acentos e espaços", () => {
    expect(teamCreationPlan("Ferrari", existing)).toEqual({ kind: "REATIVAR", teamId: 7 });
    expect(teamCreationPlan("  ferrári ", existing)).toEqual({ kind: "REATIVAR", teamId: 7 });
  });

  it("recusa, explicando, o nome de uma equipe ativa ou aguardando", () => {
    const active = teamCreationPlan("MERCEDES", existing);
    expect(active.kind).toBe("ERRO");
    expect(active.kind === "ERRO" && active.reason).toContain("ativa nesta temporada");
    const waiting = teamCreationPlan("Aston", existing);
    expect(waiting.kind === "ERRO" && waiting.reason).toContain("aguardando");
  });
});
