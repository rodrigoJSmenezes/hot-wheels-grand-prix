/**
 * Agente simulado, sem IA: segue as regras com uma heurística simples.
 * Serve para testar o fluxo do leilão sem gastar chamadas à API.
 */
import { minimumBid } from "@/domain/auction";
import { MIN_SQUAD } from "@/domain/rules";
import { MAX_SQUAD } from "@/domain/rules";
import type { AgentIdentity, BidContext, ProposalContext, ResponseContext, VoteContext } from "./template";
import type { AgentBackend, BidDecision, ProposalDecision, ResponseDecision, VoteDecision } from "./types";

/** Número estável em [0, 1) a partir de um texto, para variar as decisões sem sorteio. */
function stable(text: string): number {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

export class SimulatedAgentBackend implements AgentBackend {
  readonly label = "Simulado (sem IA)";

  async bid(identity: AgentIdentity, ctx: BidContext): Promise<BidDecision> {
    const { me, lot } = ctx;
    const min = lot.minBid;
    if (me.obligation.kind === "ISENTA") return { amount: null, reasoning: me.obligation.reason };
    const missing = Math.max(0, MIN_SQUAD - me.squad.length);
    const reserve = missing > 1 ? (missing - 1) * min : 0;
    const roll = stable(`${identity.teamName}|${lot.car.name}|${lot.car.color ?? ""}`);
    const want = me.obligation.kind === "OBRIGADA" || roll > 0.5;
    const budget = me.cash - reserve;
    if (!want || budget < min) {
      if (me.obligation.kind === "OBRIGADA") return { amount: min, reasoning: "Oferta mínima obrigatória pela regra." };
      return { amount: null, reasoning: "Prefere guardar caixa para outro lote." };
    }
    const markup = Math.floor((roll * 6)) * 5;
    const amount = Math.min(minimumBid(min + markup), Math.floor(budget / 5) * 5);
    return { amount: Math.max(min, amount), reasoning: `Oferta de ${Math.max(min, amount)} CR pelo ${lot.car.name}.` };
  }

  async vote(identity: AgentIdentity, ctx: VoteContext): Promise<VoteDecision> {
    const sorted = [...ctx.tied].sort((a, b) => a.squadSize - b.squadSize || stable(identity.teamName + a.teamName) - stable(identity.teamName + b.teamName));
    return { choiceTeamName: sorted[0].teamName, reasoning: "Vota na escuderia com o menor elenco." };
  }

  /** Compra o carrinho sem equipe mais barato que couber no caixa, às vezes. */
  async propose(identity: AgentIdentity, ctx: ProposalContext): Promise<ProposalDecision[]> {
    if (ctx.me.squad.length >= MAX_SQUAD) return [];
    const options = ctx.free.filter((c) => c.price <= ctx.me.cash).sort((a, b) => a.price - b.price);
    const pick = options.find((c) => stable(`${identity.teamName}|${c.id}|${ctx.window.cycle}`) > 0.6);
    if (!pick) return [];
    return [
      {
        kind: "COMPRA_LIVRE",
        counterpartyName: null,
        offeredCarId: null,
        requestedCarId: pick.id,
        cash: pick.price,
        reasoning: `Compra do ${pick.name} sem equipe por ${pick.price} CR.`,
      },
    ];
  }

  /** Aceita quando recebe ao menos o valor do carrinho que entrega. */
  async respond(identity: AgentIdentity, ctx: ResponseContext): Promise<ResponseDecision[]> {
    return ctx.incoming.map((p) => {
      const accept = stable(`${identity.teamName}|${p.id}`) > 0.5;
      return { proposalId: p.id, accept, reasoning: accept ? "Proposta aceitável." : "Prefere manter o elenco." };
    });
  }
}
