import type { AgentIdentity, BidContext, VoteContext } from "./template";

export interface BidDecision {
  /** Valor ofertado em CR; nulo = abstenção. */
  amount: number | null;
  reasoning: string;
}

export interface VoteDecision {
  choiceTeamName: string;
  reasoning: string;
}

/** Motor que dá vida ao template: a API do Claude ou o agente simulado. */
export interface AgentBackend {
  readonly label: string;
  bid(identity: AgentIdentity, ctx: BidContext): Promise<BidDecision>;
  vote(identity: AgentIdentity, ctx: VoteContext): Promise<VoteDecision>;
}
