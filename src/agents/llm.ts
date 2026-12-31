/**
 * Decisões dos agentes de IA, independentes do motor: monta o prompt a partir do template,
 * define o esquema da resposta e converte o JSON devolvido. Cada motor só implementa `ask`.
 */
import type { ProposalKind } from "@/domain/transfers";
import {
  buildExchangeRequest,
  buildHearRequest,
  buildPermissionRequest,
  buildReplyRequest,
  buildTrustRequest,
  chatSystemPrompt,
  EXCHANGE_TOOL,
  hearSystemPrompt,
  hearTool,
  parseExchangeDecision,
  parseHear,
  parsePermission,
  parseReply,
  PERMISSION_TOOL,
  replyTool,
  TRUST_TOOL,
  type HearContext,
  type ReplyContext,
} from "./chat";
import {
  buildBidRequest,
  buildListingRequest,
  buildListingSystemPrompt,
  buildMarketSystemPrompt,
  buildNewsRequest,
  buildNewsSystemPrompt,
  buildProposalRequest,
  buildResponseRequest,
  buildSystemPrompt,
  buildVoteRequest,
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

export interface ToolSpec {
  name: string;
  description: string;
  schema: Record<string, unknown>;
  /** Lembrete do formato, para motores que respondem em texto. */
  format: string;
}

const nullable = (type: string) => ({ anyOf: [{ type }, { type: "null" }] });

const BID: ToolSpec = {
  name: "registrar_lance",
  description: "Registra o lance fechado da escuderia no lote atual: uma oferta em CR ou uma abstenção. Chame uma única vez.",
  schema: {
    type: "object",
    properties: {
      decisao: { type: "string", enum: ["OFERTA", "ABSTENCAO"], description: "OFERTA para comprar, ABSTENCAO para não participar." },
      valor: { ...nullable("integer"), description: "Valor da oferta em CR (múltiplo de 5, no mínimo o preço inicial). Nulo na abstenção." },
      justificativa: { type: "string", description: "Motivo da decisão em 1 a 3 frases, para o organizador." },
    },
    required: ["decisao", "valor", "justificativa"],
    additionalProperties: false,
  },
  format: `Responda somente com o JSON: {"decisao": "OFERTA" ou "ABSTENCAO", "valor": inteiro ou null, "justificativa": "1 a 3 frases"}.`,
};

const vote = (options: string[]): ToolSpec => ({
  name: "registrar_voto",
  description: "Registra o voto de desempate da escuderia. Chame uma única vez.",
  schema: {
    type: "object",
    properties: {
      escuderia: { type: "string", enum: options, description: "Escuderia empatada que deve levar o carrinho." },
      justificativa: { type: "string", description: "Motivo do voto em 1 a 3 frases, para o organizador." },
    },
    required: ["escuderia", "justificativa"],
    additionalProperties: false,
  },
  format: `Responda somente com o JSON: {"escuderia": "nome de uma escuderia empatada", "justificativa": "1 a 3 frases"}.`,
});

const KINDS: ProposalKind[] = ["VENDA", "COMPRA", "TROCA"];

const proposals = (teams: string[]): ToolSpec => ({
  name: "registrar_propostas",
  description: "Registra as propostas da escuderia nesta rodada. Lista vazia = nenhuma proposta. Chame uma única vez.",
  schema: {
    type: "object",
    properties: {
      propostas: {
        type: "array",
        items: {
          type: "object",
          properties: {
            tipo: { type: "string", enum: KINDS },
            escuderia: { type: "string", enum: teams, description: "Escuderia com quem você negocia." },
            carrinho_oferecido: { ...nullable("integer"), description: "Número (#) do carrinho seu que você entrega. Nulo se não entrega." },
            carrinho_pedido: { ...nullable("integer"), description: "Número (#) do carrinho que você recebe. Nulo se não recebe." },
            cr: { type: "integer", description: "CR que você paga (positivo) ou recebe (negativo). Zero se não há dinheiro." },
            justificativa: { type: "string", description: "Mensagem curta para a outra escuderia e o organizador." },
          },
          required: ["tipo", "escuderia", "carrinho_oferecido", "carrinho_pedido", "cr", "justificativa"],
          additionalProperties: false,
        },
      },
    },
    required: ["propostas"],
    additionalProperties: false,
  },
  format: `Responda somente com o JSON: {"propostas": [{"tipo": "VENDA|COMPRA|TROCA", "escuderia": nome, "carrinho_oferecido": número ou null, "carrinho_pedido": número ou null, "cr": inteiro, "justificativa": "texto"}]}. Lista vazia se não quiser propor nada.`,
});

const RESPONSES: ToolSpec = {
  name: "registrar_respostas",
  description: "Registra a resposta da escuderia a cada proposta recebida. Chame uma única vez.",
  schema: {
    type: "object",
    properties: {
      respostas: {
        type: "array",
        items: {
          type: "object",
          properties: {
            proposta: { type: "integer", description: "Número da proposta recebida." },
            decisao: { type: "string", enum: ["ACEITAR", "RECUSAR"] },
            justificativa: { type: "string", description: "Motivo em 1 a 3 frases." },
          },
          required: ["proposta", "decisao", "justificativa"],
          additionalProperties: false,
        },
      },
    },
    required: ["respostas"],
    additionalProperties: false,
  },
  format: `Responda somente com o JSON: {"respostas": [{"proposta": número, "decisao": "ACEITAR" ou "RECUSAR", "justificativa": "texto"}]}.`,
};

const LISTINGS: ToolSpec = {
  name: "registrar_anuncios",
  description: "Registra os carrinhos que a escuderia põe no leilão da nova temporada. Lista vazia = nenhum. Chame uma única vez.",
  schema: {
    type: "object",
    properties: {
      anuncios: {
        type: "array",
        items: {
          type: "object",
          properties: {
            carrinho: { type: "integer", description: "Número (#) do carrinho seu que vai a leilão." },
            preco_inicial: { type: "integer", description: "Preço inicial em CR, maior que zero." },
            justificativa: { type: "string", description: "Motivo em 1 a 3 frases, para o organizador." },
          },
          required: ["carrinho", "preco_inicial", "justificativa"],
          additionalProperties: false,
        },
      },
    },
    required: ["anuncios"],
    additionalProperties: false,
  },
  format: `Responda somente com o JSON: {"anuncios": [{"carrinho": número, "preco_inicial": inteiro, "justificativa": "texto"}]}. Lista vazia se não quiser anunciar nada.`,
};

const NEWS: ToolSpec = {
  name: "registrar_leitura",
  description: "Registra a leitura de uma notícia do Mural: avaliação, Contexto de Notícias atualizado e comentário opcional. Chame uma única vez.",
  schema: {
    type: "object",
    properties: {
      avaliacao: { type: "string", description: "Sua avaliação da notícia e das análises, em 2 a 5 frases. Fica só com a sua escuderia." },
      contexto: {
        type: "string",
        description: "Contexto de Notícias completo e atualizado (substitui o atual), com o que importa para comprar e vender carrinhos.",
      },
      comentario: { ...nullable("string"), description: "Comentário público no Mural, lido pelas rivais. Nulo para não comentar." },
    },
    required: ["avaliacao", "contexto", "comentario"],
    additionalProperties: false,
  },
  format: `Responda somente com o JSON: {"avaliacao": "texto", "contexto": "texto completo do Contexto de Notícias", "comentario": "texto" ou null}.`,
};

const intOrNull =(v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);

export abstract class LlmAgentBackend implements AgentBackend {
  abstract readonly label: string;

  /** Faz um pedido e devolve o objeto que o modelo preencheu conforme `tool.schema`. */
  protected abstract ask(system: string, prompt: string, tool: ToolSpec): Promise<Record<string, unknown>>;

  async bid(identity: AgentIdentity, ctx: BidContext): Promise<BidDecision> {
    const out = await this.ask(buildSystemPrompt(identity), buildBidRequest(ctx), BID);
    return {
      amount: out.decisao === "OFERTA" ? (typeof out.valor === "number" ? out.valor : NaN) : null,
      reasoning: String(out.justificativa ?? ""),
    };
  }

  async vote(identity: AgentIdentity, ctx: VoteContext): Promise<VoteDecision> {
    const out = await this.ask(buildSystemPrompt(identity), buildVoteRequest(ctx), vote(ctx.tied.map((t) => t.teamName)));
    return { choiceTeamName: String(out.escuderia), reasoning: String(out.justificativa ?? "") };
  }

  async propose(identity: AgentIdentity, ctx: ProposalContext): Promise<ProposalDecision[]> {
    const out = await this.ask(buildMarketSystemPrompt(identity), buildProposalRequest(ctx), proposals(ctx.others.map((t) => t.teamName)));
    const list = Array.isArray(out.propostas) ? (out.propostas as Record<string, unknown>[]) : [];
    return list.map((p) => ({
      kind: (KINDS.includes(p.tipo as ProposalKind) ? p.tipo : "VENDA") as ProposalKind,
      counterpartyName: String(p.escuderia ?? ""),
      offeredCarId: intOrNull(p.carrinho_oferecido),
      requestedCarId: intOrNull(p.carrinho_pedido),
      cash: typeof p.cr === "number" ? p.cr : NaN,
      reasoning: String(p.justificativa ?? ""),
    }));
  }

  async list(identity: AgentIdentity, ctx: ListingContext): Promise<ListingDecision[]> {
    const out = await this.ask(buildListingSystemPrompt(identity), buildListingRequest(ctx), LISTINGS);
    const list = Array.isArray(out.anuncios) ? (out.anuncios as Record<string, unknown>[]) : [];
    return list
      .filter((a) => typeof a.carrinho === "number")
      .map((a) => ({
        carId: a.carrinho as number,
        askPrice: typeof a.preco_inicial === "number" ? a.preco_inicial : NaN,
        reasoning: String(a.justificativa ?? ""),
      }));
  }

  async readNews(identity: AgentIdentity, ctx: NewsContext): Promise<NewsDecision> {
    const out = await this.ask(buildNewsSystemPrompt(identity), buildNewsRequest(ctx), NEWS);
    const comment = typeof out.comentario === "string" ? out.comentario.trim() : "";
    return {
      evaluation: String(out.avaliacao ?? "").trim(),
      context: String(out.contexto ?? "").trim(),
      comment: comment || null,
    };
  }

  async hear(identity: AgentIdentity, ctx: HearContext) {
    const dealTeams = ctx.canDeal ? ctx.others.map((t) => t.teamName) : [];
    return parseHear(await this.ask(hearSystemPrompt(identity), buildHearRequest(ctx), hearTool(ctx.partners, dealTeams)));
  }

  async reply(identity: AgentIdentity, ctx: ReplyContext) {
    return parseReply(await this.ask(chatSystemPrompt(identity), buildReplyRequest(ctx), replyTool(ctx.group ? [] : ctx.partners)));
  }

  async permit(identity: AgentIdentity, question: string) {
    return parsePermission(await this.ask(chatSystemPrompt(identity), buildPermissionRequest(question), PERMISSION_TOOL));
  }

  async exchange(identity: AgentIdentity, offer: { from: string; offerTopic: string; want: string }) {
    return parseExchangeDecision(await this.ask(chatSystemPrompt(identity), buildExchangeRequest(offer), EXCHANGE_TOOL));
  }

  async reviewTrust(identity: AgentIdentity, gpName: string, current: number) {
    const out = await this.ask(chatSystemPrompt(identity), buildTrustRequest(gpName, current), TRUST_TOOL);
    return { score: typeof out.nota === "number" ? out.nota : NaN, reason: String(out.motivo ?? "").trim() };
  }

  async respond(identity: AgentIdentity, ctx: ResponseContext): Promise<ResponseDecision[]> {
    const out = await this.ask(buildMarketSystemPrompt(identity), buildResponseRequest(ctx), RESPONSES);
    const list = Array.isArray(out.respostas) ? (out.respostas as Record<string, unknown>[]) : [];
    return list
      .filter((r) => typeof r.proposta === "number")
      .map((r) => ({ proposalId: r.proposta as number, accept: r.decisao === "ACEITAR", reasoning: String(r.justificativa ?? "") }));
  }
}
