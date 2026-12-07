import { describe, expect, it } from "vitest";
import { buildBidRequest, buildSystemPrompt, DEFAULT_PERSONALITY, type CarSheet } from "./template";

const car: CarSheet = {
  name: "Fast Fish",
  color: "Azul",
  kind: "MERCADO",
  age: 3,
  efficiency: 10,
  lastRestoration: null,
  status: "DISPONIVEL",
  currentValue: 0,
  initialPrice: 150,
  personality: "Calmo",
  notes: null,
  historicTeams: [],
  historicSeasons: [],
  seasonPoints: 0,
};

describe("template do agente", () => {
  it("usa a personalidade genérica quando a escuderia não tem uma", () => {
    const prompt = buildSystemPrompt({ teamName: "Haas", agentName: null, personality: null });
    expect(prompt).toContain("escuderia Haas");
    expect(prompt).toContain(DEFAULT_PERSONALITY);
    expect(prompt).toContain("REGRAS DO LEILÃO");
  });

  it("troca só a identidade entre escuderias", () => {
    const prompt = buildSystemPrompt({ teamName: "McLaren", agentName: "Ayrton", personality: "Ousado." });
    expect(prompt).toContain("Você é Ayrton");
    expect(prompt).toContain("Ousado.");
    expect(prompt).not.toContain(DEFAULT_PERSONALITY);
  });

  it("avisa a obrigação de ofertar e o motivo de um lance recusado", () => {
    const text = buildBidRequest({
      lot: { order: 1, total: 2, car, startPrice: 150, minBid: 150 },
      me: { cash: 500, squad: [], obligation: { kind: "OBRIGADA", reason: "Abaixo do mínimo." }, abstainedLastLot: false },
      rivals: [],
      upcoming: [],
      history: [],
      previousError: "Oferta de 152 CR: múltiplo de 5.",
    });
    expect(text).toContain("OFERTA OBRIGATÓRIA");
    expect(text).toContain("SEU LANCE ANTERIOR FOI RECUSADO");
    expect(text).toContain("Personalidade: Calmo");
  });
});
