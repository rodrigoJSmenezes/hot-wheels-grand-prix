import { ClaudeAgentBackend } from "./claude";
import { SimulatedAgentBackend } from "./simulated";
import type { AgentBackend } from "./types";

/** AGENTES_MODO=simulado usa o agente sem IA; o padrão é a API do Claude. */
export function agentBackend(): AgentBackend {
  return process.env.AGENTES_MODO === "simulado" ? new SimulatedAgentBackend() : new ClaudeAgentBackend();
}

export type { AgentBackend, BidDecision, VoteDecision } from "./types";
