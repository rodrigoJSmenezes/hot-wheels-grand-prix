import { describe, expect, it } from "vitest";
import {
  advanceMaintenance,
  canInvest,
  drawUnownedCars,
  individualPoints,
  individualPrize,
  scoreIndividualGp,
  scoreTeamGp,
  sortStandings,
  teamModalityPrize,
  validateIndividualPlacements,
} from "./rules";

describe("individualPoints", () => {
  it("dá 10 a 1 com 10 ou mais participantes e zero do 11.º em diante", () => {
    expect([1, 2, 10, 11, 12].map((p) => individualPoints(p, 12))).toEqual([10, 9, 1, 0, 0]);
  });

  it("com 8 participantes, o 1.º faz 8 e o 8.º faz 1", () => {
    expect([1, 2, 8].map((p) => individualPoints(p, 8))).toEqual([8, 7, 1]);
  });

  it("recusa posição fora do intervalo", () => {
    expect(() => individualPoints(0, 5)).toThrow();
    expect(() => individualPoints(6, 5)).toThrow();
  });
});

describe("individualPrize", () => {
  it("paga 50 a 5 CR com 10 ou mais participantes", () => {
    expect([1, 2, 10, 11].map((p) => individualPrize(p, 12))).toEqual([50, 45, 5, 0]);
  });

  it("com 8 participantes, paga 40, 35... até 5", () => {
    expect([1, 2, 3, 8].map((p) => individualPrize(p, 8))).toEqual([40, 35, 30, 5]);
  });
});

describe("validateIndividualPlacements", () => {
  it("aponta posição repetida e carrinho faltando", () => {
    const errors = validateIndividualPlacements(
      [
        { carId: 1, position: 1 },
        { carId: 2, position: 1 },
      ],
      [1, 2, 3],
    );
    expect(errors).toContain("Posição 1 repetida.");
    expect(errors).toContain("Falta a posição do carrinho 3.");
  });
});

describe("scoreIndividualGp", () => {
  it("credita à equipe dona 5 CR por ponto e não credita carrinho sem equipe", () => {
    const outcome = scoreIndividualGp(
      [
        { id: 1, teamId: 10 },
        { id: 2, teamId: null },
        { id: 3, teamId: 10 },
      ],
      [
        { carId: 2, position: 1 },
        { carId: 1, position: 2 },
        { carId: 3, position: 3 },
      ],
    );
    expect(outcome.scores.find((s) => s.carId === 2)?.points).toBe(3);
    expect(outcome.credits).toEqual([{ teamId: 10, amount: (2 + 1) * 5 }]);
  });
});

describe("teamModalityPrize", () => {
  it("paga 80, 60, 40 e 20 CR por carrinho às 4 primeiras equipes", () => {
    expect([1, 2, 3, 4, 5].map(teamModalityPrize)).toEqual([80, 60, 40, 20, 0]);
  });
});

describe("scoreTeamGp", () => {
  it("paga 80 CR por carrinho do elenco da 1.ª equipe, inclusive os que não jogaram", () => {
    // Equipe 10 tem 6 carrinhos; equipe 20 tem 4.
    const roster = [1, 2, 3, 4, 5, 6].map((id) => ({ id, teamId: 10 }))
      .concat([7, 8, 9, 10].map((id) => ({ id, teamId: 20 })));
    const outcome = scoreTeamGp(roster, new Map(), [
      { teamId: 10, position: 1 },
      { teamId: 20, position: 2 },
    ]);
    expect(outcome.credits).toContainEqual({ teamId: 10, amount: 480 });
    expect(outcome.credits).toContainEqual({ teamId: 20, amount: 240 });
    expect(outcome.scores.filter((s) => s.ownerTeamId === 10).every((s) => s.points === 20)).toBe(true);
  });

  it("carrinho sorteado pontua pela equipe mas não gera CR", () => {
    const outcome = scoreTeamGp([{ id: 1, teamId: 10 }], new Map([[99, 10]]), [{ teamId: 10, position: 1 }]);
    const drawn = outcome.scores.find((s) => s.carId === 99)!;
    expect(drawn.points).toBe(20);
    expect(drawn.ownerTeamId).toBeNull();
    expect(outcome.credits).toEqual([{ teamId: 10, amount: 80 }]);
  });

  it("equipes fora das 4 primeiras não pontuam e posição 5 é recusada", () => {
    expect(() => scoreTeamGp([], new Map(), [{ teamId: 1, position: 5 }])).toThrow();
  });
});

describe("drawUnownedCars", () => {
  it("não repete equipe antes de todas receberem um carrinho", () => {
    const draw = drawUnownedCars([1, 2, 3, 4, 5, 6, 7, 8], [10, 20, 30], () => 0);
    const firstRound = draw.filter((d) => d.round === 1).map((d) => d.teamId);
    expect(new Set(firstRound).size).toBe(3);
    expect(draw.map((d) => d.round)).toEqual([1, 1, 1, 2, 2, 2, 3, 3]);
  });
});

describe("canInvest", () => {
  const squad = (available: number, maintenance = 0) =>
    Array.from({ length: available + maintenance }, (_, i) => ({
      id: i + 1,
      status: (i < available ? "DISPONIVEL" : "MANUTENCAO") as "DISPONIVEL" | "MANUTENCAO",
    }));

  it("recusa investimento de equipe com só 4 carrinhos", () => {
    expect(canInvest(squad(4), 1, 1000).ok).toBe(false);
  });

  it("aceita com 5 disponíveis e recusa o segundo se só restariam 3", () => {
    expect(canInvest(squad(5), 1, 1000).ok).toBe(true);
    expect(canInvest(squad(4, 1), 1, 1000).ok).toBe(false);
  });

  it("com 6 carrinhos permite até dois em manutenção", () => {
    expect(canInvest(squad(5, 1), 1, 1000).ok).toBe(true);
  });

  it("recusa sem caixa para os 50 CR", () => {
    expect(canInvest(squad(6), 1, 49).ok).toBe(false);
  });
});

describe("advanceMaintenance", () => {
  it("libera o carrinho após 2 GPs com +10 de Eficiência", () => {
    const start = { status: "MANUTENCAO" as const, maintenanceGpsRemaining: 2, efficiency: 0 };
    const afterOne = advanceMaintenance(start);
    expect(afterOne).toMatchObject({ status: "MANUTENCAO", maintenanceGpsRemaining: 1, efficiency: 0 });
    const afterTwo = advanceMaintenance(afterOne);
    expect(afterTwo).toMatchObject({ status: "DISPONIVEL", efficiency: 10, finished: true });
  });
});

describe("sortStandings", () => {
  it("desempata por vitórias e depois pódios", () => {
    const rows = sortStandings([
      { id: 1, points: 30, wins: 1, podiums: 2 },
      { id: 2, points: 30, wins: 2, podiums: 2 },
      { id: 3, points: 31, wins: 0, podiums: 0 },
    ]);
    expect(rows.map((r) => r.id)).toEqual([3, 2, 1]);
  });
});
