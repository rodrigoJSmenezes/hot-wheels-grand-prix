import { describe, expect, it } from "vitest";
import { buildReplyRequest, hearTool, parseHear, parsePermission, parseExchangeDecision, type ChatMemory } from "./chat";
import { buildNewsSystemPrompt, buildSystemPrompt } from "./template";

const chat: ChatMemory = {
  trust: 7,
  chemistry: ["#3 Guster: 9 (combina)"],
  messages: ["Realizador: O Guster tem rodas novas."],
  group: ["Realizador: Quem ganha?"],
  board: ["McLaren observa Guster: sem motivo declarado"],
  results: ["GP 1 (Corrida): Guster 10 pts"],
};
const identity = { teamName: "Ferrari", agentName: null, personality: null, chat };

describe("Chat no template", () => {
  it("entra em toda decisão, com Confiança, Química, conversa, Quadro e resultados", () => {
    for (const prompt of [buildSystemPrompt(identity), buildNewsSystemPrompt(identity)]) {
      expect(prompt).toContain("7 de 10");
      expect(prompt).toContain("O Guster tem rodas novas.");
      expect(prompt).toContain("McLaren observa Guster");
      expect(prompt).toContain("GP 1 (Corrida)");
      expect(prompt).toContain("#3 Guster: 9");
    }
  });

  it("sem chat, o prompt fica como antes", () => {
    expect(buildSystemPrompt({ ...identity, chat: null })).not.toContain("REGRAS DO CHAT");
  });

  it("nenhum prompt menciona o Wildcard", () => {
    expect(buildSystemPrompt(identity).toLowerCase()).not.toContain("wildcard");
  });

  it("avisa que a Coletiva é lida por todas", () => {
    const base = { from: "Realizador", message: "Oi", question: null, canCheck: false, partners: [], cars: [] };
    expect(buildReplyRequest({ ...base, group: true })).toContain("todas as escuderias leem");
    expect(buildReplyRequest({ ...base, group: false })).toContain("CHAT PRIVADO");
  });
});

describe("Respostas dos agentes", () => {
  it("sem permissão para negociar, o formato só aceita nulo", () => {
    const props = hearTool(["Haas"], []).schema.properties as Record<string, unknown>;
    expect(props.negociacao).toEqual({ type: "null" });
  });

  it("aguenta campos ausentes e malformados", () => {
    expect(parseHear({})).toEqual({ watch: [], chemistry: [], questions: [], exchange: null, deal: null });
    expect(parseHear({ perguntas: [{ para: "CARRINHO", carrinho: 3, texto: " Oi? " }, { texto: "" }] }).questions).toEqual([
      { toCar: true, carId: 3, aboutTeam: null, body: "Oi?" },
    ]);
  });

  it("na dúvida, não libera nem aceita", () => {
    expect(parsePermission({}).status).toBe("NEGADA");
    expect(parseExchangeDecision({ decisao: "ACEITAR", informacao: null }).accept).toBe(false);
  });
});
