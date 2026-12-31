import type { ExchangeDecision, HearContext, HearDecision, PermissionDecision, ReplyContext, ReplyDecision } from "./chat";
import type { ProposalKind } from "@/domain/transfers";
import type { AgentIdentity, BidContext, ListingContext, NewsContext, ProposalContext, ResponseContext, VoteContext } from "./template";

/** Leitura de uma notícia do Mural pelo agente. */
export interface NewsDecision {
  /** Avaliação da notícia e das análises (interna). */
  evaluation: string;
  /** Contexto de Notícias completo, que substitui o anterior. */
  context: string;
  /** Comentário público no Mural; nulo = não comenta. */
  comment: string | null;
}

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
  counterpartyName: string;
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

/** Carrinho que a escuderia põe no leilão da nova temporada, com o preço inicial que escolheu. */
export interface ListingDecision {
  carId: number;
  askPrice: number;
  reasoning: string;
}

/** Motor que dá vida ao template: a API do Claude, o Claude Code local ou o agente simulado. */
export interface AgentBackend {
  readonly label: string;
  bid(identity: AgentIdentity, ctx: BidContext): Promise<BidDecision>;
  vote(identity: AgentIdentity, ctx: VoteContext): Promise<VoteDecision>;
  propose(identity: AgentIdentity, ctx: ProposalContext): Promise<ProposalDecision[]>;
  respond(identity: AgentIdentity, ctx: ResponseContext): Promise<ResponseDecision[]>;
  /** Na virada de temporada: quais carrinhos a escuderia põe no leilão, e por quanto. */
  list(identity: AgentIdentity, ctx: ListingContext): Promise<ListingDecision[]>;
  /** Lê e avalia uma notícia divulgada no Mural, atualiza o Contexto de Notícias e talvez comente. */
  readNews(identity: AgentIdentity, ctx: NewsContext): Promise<NewsDecision>;
  /** Rodada "Ouvir as Escuderias": observados, Química, perguntas, troca de informações e negociação. */
  hear(identity: AgentIdentity, ctx: HearContext): Promise<HearDecision>;
  /** Responde a uma mensagem no chat privado ou na Coletiva. */
  reply(identity: AgentIdentity, ctx: ReplyContext): Promise<ReplyDecision>;
  /** Diz o que o Realizador pode contar a outra escuderia. */
  permit(identity: AgentIdentity, question: string): Promise<PermissionDecision>;
  /** Aceita ou recusa uma troca de informações. */
  exchange(identity: AgentIdentity, offer: { from: string; offerTopic: string; want: string }): Promise<ExchangeDecision>;
  /** Revê a Confiança no Realizador depois de um GP. */
  reviewTrust(identity: AgentIdentity, gpName: string, current: number): Promise<{ score: number; reason: string }>;
}
