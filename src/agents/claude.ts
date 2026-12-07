/**
 * Agente movido pela API do Claude. Cada decisão é um pedido único: prompt de sistema
 * (template + personalidade) e a mensagem do lote. A resposta vem pela ferramenta.
 */
import Anthropic from "@anthropic-ai/sdk";
import { buildBidRequest, buildSystemPrompt, buildVoteRequest, type AgentIdentity, type BidContext, type VoteContext } from "./template";
import type { AgentBackend, BidDecision, VoteDecision } from "./types";

export const DEFAULT_MODEL = "claude-opus-5-5";
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

const BID_TOOL = {
  name: "registrar_lance",
  description:
    "Registra o lance fechado da escuderia no lote atual: uma oferta em CR ou uma abstenção. Chame uma única vez por pedido.",
  strict: true,
  input_schema: {
    type: "object" as const,
    properties: {
      decisao: { type: "string", enum: ["OFERTA", "ABSTENCAO"], description: "OFERTA para comprar, ABSTENCAO para não participar." },
      valor: {
        anyOf: [{ type: "integer" }, { type: "null" }],
        description: "Valor da oferta em CR (múltiplo de 5, no mínimo o preço inicial). Nulo na abstenção.",
      },
      justificativa: { type: "string", description: "Motivo da decisão em 1 a 3 frases, para o organizador." },
    },
    required: ["decisao", "valor", "justificativa"],
    additionalProperties: false,
  },
};

function voteTool(options: string[]) {
  return {
    name: "registrar_voto",
    description: "Registra o voto de desempate da escuderia. Chame uma única vez.",
    strict: true,
    input_schema: {
      type: "object" as const,
      properties: {
        escuderia: { type: "string", enum: options, description: "Escuderia empatada que deve levar o carrinho." },
        justificativa: { type: "string", description: "Motivo do voto em 1 a 3 frases, para o organizador." },
      },
      required: ["escuderia", "justificativa"],
      additionalProperties: false,
    },
  };
}

export class ClaudeAgentBackend implements AgentBackend {
  readonly label: string;
  private client: Anthropic;

  constructor(
    private model = process.env.AGENTES_MODELO || DEFAULT_MODEL,
    private effort = (process.env.AGENTES_ESFORCO as Effort) || "medium",
  ) {
    // Sem argumentos: usa ANTHROPIC_API_KEY ou o login feito com `ant auth login`.
    // Prazo do lote: quem não responder em 3 minutos fica com abstenção.
    this.client = new Anthropic({ timeout: 180_000, maxRetries: 2 });
    this.label = `Claude (${this.model}, esforço ${this.effort})`;
  }

  private async callTool(identity: AgentIdentity, prompt: string, tool: ReturnType<typeof voteTool> | typeof BID_TOOL) {
    let content = prompt;
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: this.effort },
        system: buildSystemPrompt(identity),
        tools: [tool],
        messages: [{ role: "user", content }],
      });
      if (response.stop_reason === "refusal") {
        throw new Error(`O modelo recusou o pedido${response.stop_details?.explanation ? `: ${response.stop_details.explanation}` : "."}`);
      }
      const call = response.content.find((b) => b.type === "tool_use" && b.name === tool.name);
      if (call && call.type === "tool_use") return call.input as Record<string, unknown>;
      content = `${prompt}\n\nIMPORTANTE: responda chamando a ferramenta ${tool.name}.`;
    }
    throw new Error(`O agente não chamou a ferramenta ${tool.name}.`);
  }

  async bid(identity: AgentIdentity, ctx: BidContext): Promise<BidDecision> {
    const input = await this.callTool(identity, buildBidRequest(ctx), BID_TOOL);
    const offer = input.decisao === "OFERTA";
    return {
      amount: offer ? (typeof input.valor === "number" ? input.valor : NaN) : null,
      reasoning: String(input.justificativa ?? ""),
    };
  }

  async vote(identity: AgentIdentity, ctx: VoteContext): Promise<VoteDecision> {
    const options = ctx.tied.map((t) => t.teamName);
    const input = await this.callTool(identity, buildVoteRequest(ctx), voteTool(options));
    return { choiceTeamName: String(input.escuderia), reasoning: String(input.justificativa ?? "") };
  }
}
