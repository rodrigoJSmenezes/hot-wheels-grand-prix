/**
 * Agente movido pela API do Claude. Cada decisão é um pedido único: prompt de sistema
 * (template + personalidade) e a mensagem da rodada. A resposta vem por uma ferramenta estrita.
 */
import Anthropic from "@anthropic-ai/sdk";
import { LlmAgentBackend, type ToolSpec } from "./llm";

export const DEFAULT_MODEL = "claude-opus-5-5";
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export class ClaudeAgentBackend extends LlmAgentBackend {
  readonly label: string;
  private client: Anthropic;

  constructor(
    private model = process.env.AGENTES_MODELO || DEFAULT_MODEL,
    private effort = (process.env.AGENTES_ESFORCO as Effort) || "medium",
  ) {
    super();
    // Sem argumentos: usa ANTHROPIC_API_KEY ou o login feito com `ant auth login`.
    // Prazo da rodada: quem não responder em 3 minutos fica sem decisão.
    this.client = new Anthropic({ timeout: 180_000, maxRetries: 2 });
    this.label = `Claude (${this.model}, esforço ${this.effort})`;
  }

  protected async ask(system: string, prompt: string, tool: ToolSpec) {
    let content = prompt;
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: this.effort },
        system,
        tools: [{ name: tool.name, description: tool.description, strict: true, input_schema: { type: "object", ...tool.schema } }],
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
}
