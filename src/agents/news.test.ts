import { describe, expect, it } from "vitest";
import { SimulatedAgentBackend } from "./simulated";
import { buildNewsRequest, buildNewsSystemPrompt, buildSystemPrompt, NEWS_CONTEXT_MAX, type NewsContext } from "./template";

const identity = { teamName: "Haas", agentName: "Gunther", personality: "Cauteloso." };

const ctx: NewsContext = {
  news: {
    title: "Pista molhada no GP de Interlagos",
    body: "Previsão de chuva forte para a próxima etapa.",
    publishedAt: "2026-12-13",
    analyses: [{ expert: "Galvão", body: "Carrinhos leves sofrem na chuva." }],
  },
  me: { cash: 400, squad: [] },
  otherCars: [],
  currentContext: "Carrinhos antigos estão em baixa.",
  comments: [{ teamName: "McLaren", body: "Chuva não muda nada." }],
  reread: false,
};

describe("Contexto de Notícias no template", () => {
  it("entra no prompt de toda decisão, com os comentários das rivais como possível blefe", () => {
    const prompt = buildSystemPrompt({
      ...identity,
      newsContext: "Chuva favorece carrinhos pesados.",
      rivalComments: ['McLaren, sobre "Chuva": não muda nada.'],
    });
    expect(prompt).toContain("CONTEXTO DE NOTÍCIAS DA SUA ESCUDERIA");
    expect(prompt).toContain("Chuva favorece carrinhos pesados.");
    expect(prompt).toContain("compra e venda");
    expect(prompt).toContain("COMENTÁRIOS RECENTES DAS RIVAIS NO MURAL");
    expect(prompt).toContain("confundir");
  });

  it("fica de fora quando a escuderia não tem contexto nem há comentários", () => {
    expect(buildSystemPrompt(identity)).not.toContain("CONTEXTO DE NOTÍCIAS");
  });

  it("o pedido de leitura traz notícia, análises, comentários e o contexto atual", () => {
    const text = buildNewsRequest(ctx);
    expect(text).toContain("Pista molhada no GP de Interlagos");
    expect(text).toContain("Galvão: Carrinhos leves sofrem na chuva.");
    expect(text).toContain("McLaren: Chuva não muda nada.");
    expect(text).toContain("Carrinhos antigos estão em baixa.");
    expect(text).toContain("registrar_leitura");
    expect(buildNewsSystemPrompt({ ...identity, newsContext: "x" })).toContain("REGRAS DO MURAL DE NOTÍCIAS");
  });

  it("o agente simulado acumula as notícias no contexto sem passar do limite", async () => {
    const agent = new SimulatedAgentBackend();
    const out = await agent.readNews(identity, { ...ctx, currentContext: "a".repeat(NEWS_CONTEXT_MAX) });
    expect(out.context.length).toBeLessThanOrEqual(NEWS_CONTEXT_MAX);
    expect(out.context).toContain("Pista molhada no GP de Interlagos");
  });
});
