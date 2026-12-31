import { describe, expect, it } from "vitest";
import { scoreIndividualGp, scoreTeamGp } from "./rules";
import { canSendWildcard, drawWildcard, teamLabel, wildcardPrize } from "./wildcard";

describe("sorteio do Wildcard", () => {
  it("escolhe um dos carrinhos sem equipe", () => {
    expect(drawWildcard([7, 8, 9], () => 0)).toBe(7);
    expect(drawWildcard([7, 8, 9], () => 0.999)).toBe(9);
  });
  it("sem carrinhos sem equipe, não há Wildcard", () => {
    expect(drawWildcard([])).toBeNull();
  });
});

describe("CR do Wildcard", () => {
  it("ganha 5 CR por ponto em GP individual", () => {
    const cars = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, teamId: null }));
    const { scores } = scoreIndividualGp(cars, cars.map((c) => ({ carId: c.id, position: c.id })));
    expect(wildcardPrize(scores, 1, "INDIVIDUAL")).toBe(50);
    expect(wildcardPrize(scores, 11, "INDIVIDUAL")).toBe(0);
  });
  it("em GP por equipe, ganha pela colocação da equipe sorteada, que não recebe por ele", () => {
    const { scores, credits } = scoreTeamGp([{ id: 1, teamId: 1 }], new Map([[9, 1]]), [{ teamId: 1, position: 2 }]);
    expect(wildcardPrize(scores, 9, "EQUIPE")).toBe(15);
    expect(credits).toEqual([{ teamId: 1, amount: 15 }]);
  });
  it("não ganha nada fora do GP", () => {
    expect(wildcardPrize([], 9, "EQUIPE")).toBe(0);
  });
});

describe("nova manutenção do Wildcard", () => {
  const ready = { revealed: true, status: "DISPONIVEL", balance: 50 };
  it("50 CR exatos já bastam", () => {
    expect(canSendWildcard(ready).ok).toBe(true);
    expect(canSendWildcard({ ...ready, balance: 45 }).ok).toBe(false);
  });
  it("a primeira ida depende de uma escuderia", () => {
    expect(canSendWildcard({ ...ready, revealed: false }).ok).toBe(false);
  });
  it("recusa se já está em manutenção", () => {
    expect(canSendWildcard({ ...ready, status: "MANUTENCAO" }).ok).toBe(false);
  });
});

describe("rótulo", () => {
  it("só mostra Wildcard depois de revelado", () => {
    expect(teamLabel({ id: 9, team: null }, null)).toBe("Sem equipe");
    expect(teamLabel({ id: 9, team: null }, 9)).toBe("Wildcard");
    expect(teamLabel({ id: 8, team: null }, 9)).toBe("Sem equipe");
    expect(teamLabel({ id: 1, team: { name: "Haas" } }, 9)).toBe("Haas");
  });
});
