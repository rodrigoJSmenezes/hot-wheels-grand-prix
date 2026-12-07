import type { ProposalKind } from "@/domain/transfers";
import type { AgentIdentity, BidContext, ProposalContext, ResponseContext, VoteContext } from "./template";

export interface BidDecision {
  /** Valor ofertado em CR; nulo = abstenção. */
  amount: number | null;
  reasoning: string;
}

export interface VoteDecision {
  choiceTeamName: string;
  reasoning: string;
}

/** Proposta como o agente a envia: escuderia por nome, carrinhos por número. */
export interface ProposalDecision {
  kind: ProposalKind;
  counterpartyName: string | null;
  offeredCarId: number | null;
  requestedCarId: number | null;
  cash: number;
  reasoning: string;
}

export interface ResponseDecision {
  proposalId: number;
  accept: boolean;
  reasoning: string;
}

/** Motor que dá vida ao template: a API do Claude, o Claude Code local ou o agente simulado. */
export interface AgentBackend {
  readonly label: string;
  bid(identity: AgentIdentity, ctx: BidContext): Promise<BidDecision>;
  vote(identity: AgentIdentity, ctx: VoteContext): Promise<VoteDecision>;
  propose(identity: AgentIdentity, ctx: ProposalContext): Promise<ProposalDecision[]>;
  respond(identity: AgentIdentity, ctx: ResponseContext): Promise<ResponseDecision[]>;
}
