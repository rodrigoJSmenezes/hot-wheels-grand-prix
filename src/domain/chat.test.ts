import { describe, expect, it } from "vitest";
import { answerBlock, clampScore, cleanWatchList, offHoursBlock, questionsLeft } from "./chat";

describe("Limite de perguntas", () => {
  it("acumula as notícias de toda a temporada, mais uma: 2 + 6 notícias dão 9 perguntas", () => {
    expect(questionsLeft(2 + 6, 0)).toBe(9);
    expect(questionsLeft(8, 4)).toBe(5);
    expect(questionsLeft(0, 0)).toBe(1);
    expect(questionsLeft(0, 3)).toBe(0);
  });
});

describe("Permissão da outra escuderia", () => {
  it("bloqueia a resposta até a escuderia envolvida decidir", () => {
    expect(answerBlock(null, null)).toBeNull();
    expect(answerBlock(3, null)).not.toBeNull();
    expect(answerBlock(3, "PENDENTE")).not.toBeNull();
    for (const s of ["LIBERADA", "PARCIAL", "NEGADA", "DISPENSADA"]) expect(answerBlock(3, s)).toBeNull();
  });
});

describe("Negociação fora de hora", () => {
  const ok = { teamStatus: "ATIVA", auctionOpen: false, windowOpen: false };
  it("não acontece com leilão ou janela abertos, nem antes da estreia", () => {
    expect(offHoursBlock(ok)).toBeNull();
    expect(offHoursBlock({ ...ok, auctionOpen: true })).toContain("leilão");
    expect(offHoursBlock({ ...ok, windowOpen: true })).toContain("janela");
    expect(offHoursBlock({ ...ok, teamStatus: "AGUARDANDO" })).toContain("estreia");
  });
});

describe("Quadro e notas", () => {
  it("limita a 3 observados, sem repetidos nem inexistentes", () => {
    const list = [1, 1, 9, 2, 3, 4].map((carId) => ({ carId }));
    expect(cleanWatchList(list, new Set([1, 2, 3, 4])).map((i) => i.carId)).toEqual([1, 2, 3]);
  });
  it("mantém as notas entre 0 e 10", () => {
    expect([clampScore(12), clampScore(-1), clampScore(6.6), clampScore("7")]).toEqual([10, 0, 7, null]);
  });
});
