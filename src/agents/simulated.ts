/**
 * Agente simulado, sem IA: segue as regras com uma heurística simples.
 * Serve para testar o fluxo do leilão sem gastar chamadas à API.
 */
import { minimumBid } from "@/domain/auction";
import { MIN_SQUAD } from "@/domain/rules";
import { MAX_SQUAD } from "@/domain/rules";
import type { ExchangeDecision, HearContext, HearDecision, PermissionDecision, ReplyContext, ReplyDecision } from "./chat";
import {
  NEWS_CONTEXT_MAX,
  type AgentIdentity,
  type BidContext,
  type ListingContext,
  type NewsContext,
  type ProposalContext,
  type ResponseContext,
  type VoteContext,
} from "./template";
import type {
  AgentBackend,
  BidDecision,
  ListingDecision,
  NewsDecision,
  ProposalDecision,
  ResponseDecision,
  VoteDecision,
} from "./types";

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

  /** Com elenco folgado, às vezes anuncia o carrinho de menor eficiência, 10 CR acima do valor. */
  async list(identity: AgentIdentity, ctx: ListingContext): Promise<ListingDecision[]> {
    if (ctx.me.squad.length <= MIN_SQUAD) return [];
    const car = ctx.me.squad.filter((c) => c.kind !== "F1").sort((a, b) => a.efficiency - b.efficiency || a.id - b.id)[0];
    if (!car || stable(`${identity.teamName}|${ctx.season}|${car.id}`) < 0.5) return [];
    const price = (car.currentValue || car.initialPrice) + 10;
    return [{ carId: car.id, askPrice: price, reasoning: `Põe o ${car.name} no leilão por ${price} CR.` }];
  }

  /** Às vezes oferece comprar o carrinho mais barato de uma escuderia com elenco folgado. */
  async propose(identity: AgentIdentity, ctx: ProposalContext): Promise<ProposalDecision[]> {
    if (ctx.me.squad.length >= MAX_SQUAD) return [];
    for (const other of ctx.others) {
      if (other.squad.length <= MIN_SQUAD) continue;
      const car = other.squad.filter((c) => c.kind !== "F1").sort((a, b) => (a.currentValue || a.initialPrice) - (b.currentValue || b.initialPrice))[0];
      if (!car || stable(`${identity.teamName}|${car.id}|${ctx.window.cycle}`) < 0.7) continue;
      const price = Math.ceil(((car.currentValue || car.initialPrice) + 10) / 5) * 5;
      if (price > ctx.me.cash) continue;
      return [{ kind: "COMPRA", counterpartyName: other.teamName, offeredCarId: null, requestedCarId: car.id, cash: price, reasoning: `Oferta de ${price} CR pelo ${car.name}.` }];
    }
    return [];
  }

  /** Anota o título no contexto (resumindo o mais antigo) e às vezes comenta. */
  async readNews(identity: AgentIdentity, ctx: NewsContext): Promise<NewsDecision> {
    const { news } = ctx;
    const line = `- ${news.title}${news.analyses.length ? ` (${news.analyses.length} análise(s))` : ""}`;
    const previous = (ctx.currentContext ?? "").split("\n").filter((l) => l.trim() && !l.startsWith(`- ${news.title}`));
    const context = [...previous, line].join("\n").slice(-NEWS_CONTEXT_MAX);
    const roll = stable(`${identity.teamName}|${news.title}`);
    return {
      evaluation: `Leu "${news.title}" e ${news.analyses.length} análise(s) de especialistas.`,
      context,
      comment: roll > 0.6 ? (roll > 0.8 ? "Notícia sem importância para nós." : "Isso muda tudo no mercado.") : null,
    };
  }

  /** Observa e pergunta sobre os carrinhos de que mais gosta; às vezes propõe uma compra. */
  async hear(identity: AgentIdentity, ctx: HearContext): Promise<HearDecision> {
    const score = (id: number) => Math.round(stable(`${identity.teamName}|quimica|${id}`) * 10);
    const all = [...ctx.others.flatMap((t) => t.squad), ...ctx.unowned].sort((a, b) => score(b.id) - score(a.id) || a.id - b.id);
    const fav = all[0];
    const deals = ctx.canDeal
      ? await this.propose(identity, { window: { name: "Fora de hora", cycle: 0, maxCycles: 1, maxProposals: 1 }, me: ctx.me, others: ctx.others, history: [] })
      : [];
    const partner = ctx.partners[0];
    return {
      watch: all.slice(0, 3).map((c, i) => ({ carId: c.id, publicReason: i === 1 ? null : `De olho no ${c.name}.`, realReason: `Química ${score(c.id)}.`, bluff: i === 2 })),
      chemistry: ctx.unrated.map((carId) => ({ carId, score: score(carId), reason: "Nota simulada." })),
      questions: fav && ctx.questionsLeft > 0 ? [{ toCar: stable(identity.teamName) > 0.5, carId: fav.id, aboutTeam: null, body: `Como está o ${fav.name} por dentro e por fora?` }] : [],
      exchange: partner && stable(`${identity.teamName}|troca`) > 0.7 ? { team: partner, offerTopic: "o nosso favorito", offerInfo: `Gostamos do ${fav?.name}.`, want: "o favorito de vocês" } : null,
      deal: deals[0] ? { ...deals[0], realReason: "Heurística simulada." } : null,
    };
  }

  async reply(_identity: AgentIdentity, ctx: ReplyContext): Promise<ReplyDecision> {
    return { body: `Entendido: "${ctx.message.slice(0, 80)}".`, check: ctx.canCheck ? "Isso que o carrinho disse é verdade?" : null, chemistry: [], exchange: null };
  }

  async permit(identity: AgentIdentity): Promise<PermissionDecision> {
    return stable(`${identity.teamName}|permissao`) > 0.5 ? { status: "PARCIAL", answer: "Pode dizer que estamos avaliando." } : { status: "NEGADA", answer: "Preferimos não contar." };
  }

  async exchange(identity: AgentIdentity, offer: { from: string }): Promise<ExchangeDecision> {
    const accept = stable(`${identity.teamName}|${offer.from}`) > 0.3;
    return { accept, info: accept ? "Gostamos dos carrinhos rápidos." : "", reasoning: accept ? "Troca justa." : "Não interessa." };
  }

  async reviewTrust(_identity: AgentIdentity, _gpName: string, current: number) {
    return { score: current, reason: "Sem mudança." };
  }

  /** Aceita quando recebe ao menos o valor do carrinho que entrega. */
  async respond(identity: AgentIdentity, ctx: ResponseContext): Promise<ResponseDecision[]> {
    return ctx.incoming.map((p) => {
      const accept = stable(`${identity.teamName}|${p.id}`) > 0.5;
      return { proposalId: p.id, accept, reasoning: accept ? "Proposta aceitável." : "Prefere manter o elenco." };
    });
  }
}
