import { ClaudeAgentBackend } from "./claude";
import { ClaudeCodeAgentBackend } from "./claude-code";
import { SimulatedAgentBackend } from "./simulated";
import type { AgentBackend } from "./types";

/**
 * AGENTES_MODO escolhe o motor dos agentes:
 * - claude (padrão): API do Claude, com ANTHROPIC_API_KEY ou `ant auth login`;
 * - claude-code: Claude Code instalado nesta máquina, com o login da assinatura;
 * - simulado: sem IA, para testar o fluxo.
 */
export function agentBackend(): AgentBackend {
  switch (process.env.AGENTES_MODO) {
    case "simulado":
      return new SimulatedAgentBackend();
    case "claude-code":
      return new ClaudeCodeAgentBackend();
    default:
      return new ClaudeAgentBackend();
  }
}

export type { AgentBackend, BidDecision, VoteDecision } from "./types";
