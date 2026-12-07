/**
 * Decisões dos agentes de IA, independentes do motor: monta o prompt a partir do template,
 * define o esquema da resposta e converte o JSON devolvido. Cada motor só implementa `ask`.
 */
import type { ProposalKind } from "@/domain/transfers";
import {
  buildBidRequest,
  buildMarketSystemPrompt,
  buildProposalRequest,
  buildResponseRequest,
  buildSystemPrompt,
  buildVoteRequest,
  type AgentIdentity,
  type BidContext,
  type ProposalContext,
  type ResponseContext,
  type VoteContext,
} from "./template";
import type { AgentBackend, BidDecision, ProposalDecision, ResponseDecision, VoteDecision } from "./types";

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

const KINDS: ProposalKind[] = ["VENDA", "COMPRA", "TROCA", "COMPRA_LIVRE", "LIBERACAO"];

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
            escuderia: { ...nullable("string"), description: `Outra escuderia (${teams.join(", ")}). Nulo em COMPRA_LIVRE e LIBERACAO.` },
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
  format: `Responda somente com o JSON: {"propostas": [{"tipo": "VENDA|COMPRA|TROCA|COMPRA_LIVRE|LIBERACAO", "escuderia": nome ou null, "carrinho_oferecido": número ou null, "carrinho_pedido": número ou null, "cr": inteiro, "justificativa": "texto"}]}. Lista vazia se não quiser propor nada.`,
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

const intOrNull = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);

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
      counterpartyName: typeof p.escuderia === "string" ? p.escuderia : null,
      offeredCarId: intOrNull(p.carrinho_oferecido),
      requestedCarId: intOrNull(p.carrinho_pedido),
      cash: typeof p.cr === "number" ? p.cr : NaN,
      reasoning: String(p.justificativa ?? ""),
    }));
  }

  async respond(identity: AgentIdentity, ctx: ResponseContext): Promise<ResponseDecision[]> {
    const out = await this.ask(buildMarketSystemPrompt(identity), buildResponseRequest(ctx), RESPONSES);
    const list = Array.isArray(out.respostas) ? (out.respostas as Record<string, unknown>[]) : [];
    return list
      .filter((r) => typeof r.proposta === "number")
      .map((r) => ({ proposalId: r.proposta as number, accept: r.decisao === "ACEITAR", reasoning: String(r.justificativa ?? "") }));
  }
}
