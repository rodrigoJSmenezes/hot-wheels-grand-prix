/**
 * Agente movido pelo Claude Code instalado nesta máquina (`claude -p`), usando o login
 * da assinatura em vez de uma chave da API. Cada decisão é uma execução sem ferramentas,
 * com o template como prompt de sistema e a resposta em JSON validada por esquema.
 */
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { buildBidRequest, buildSystemPrompt, buildVoteRequest, type AgentIdentity, type BidContext, type VoteContext } from "./template";
import type { AgentBackend, BidDecision, VoteDecision } from "./types";

/** Falha que impede qualquer agente de rodar (CLI ausente, sem login). Interrompe o lote. */
export class ClaudeCodeSetupError extends Error {}

/** Agente que não respondeu no prazo do lote. Conta como abstenção. */
export class ClaudeCodeTimeoutError extends Error {}

const TIMEOUT_MS = 180_000;

const BID_SCHEMA = {
  type: "object",
  properties: {
    decisao: { type: "string", enum: ["OFERTA", "ABSTENCAO"] },
    valor: { anyOf: [{ type: "integer" }, { type: "null" }] },
    justificativa: { type: "string" },
  },
  required: ["decisao", "valor", "justificativa"],
  additionalProperties: false,
};

function voteSchema(options: string[]) {
  return {
    type: "object",
    properties: { escuderia: { type: "string", enum: options }, justificativa: { type: "string" } },
    required: ["escuderia", "justificativa"],
    additionalProperties: false,
  };
}

const BID_FORMAT = `Responda somente com o JSON do lance: {"decisao": "OFERTA" ou "ABSTENCAO", "valor": número inteiro em CR ou null na abstenção, "justificativa": "1 a 3 frases"}.`;
const VOTE_FORMAT = `Responda somente com o JSON do voto: {"escuderia": "nome de uma escuderia empatada", "justificativa": "1 a 3 frases"}.`;

/** Lê a saída de `claude -p --output-format json`. */
export function parseClaudeCodeOutput(stdout: string): Record<string, unknown> {
  let envelope: Record<string, unknown>;
  try {
    envelope = JSON.parse(stdout.trim());
  } catch {
    throw new Error("Saída do Claude Code não é JSON.");
  }
  const result = typeof envelope.result === "string" ? envelope.result : "";
  if (envelope.is_error) {
    if (/auth|login|sign/i.test(result)) throw new ClaudeCodeSetupError(`Claude Code sem login: ${result}`);
    throw new Error(`Claude Code: ${result || "erro sem mensagem"}`);
  }
  if (envelope.structured_output && typeof envelope.structured_output === "object") {
    return envelope.structured_output as Record<string, unknown>;
  }
  const match = result.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("O agente não devolveu JSON.");
  return JSON.parse(match[0]);
}

export class ClaudeCodeAgentBackend implements AgentBackend {
  readonly label: string;

  constructor(
    private command = process.env.AGENTES_CLAUDE_CMD || "claude",
    private model = process.env.AGENTES_MODELO || "",
  ) {
    this.label = `Claude Code local${model ? ` (${model})` : ""}`;
  }

  private run(system: string, prompt: string, schema: object): Promise<Record<string, unknown>> {
    const args = [
      "-p",
      "--output-format", "json",
      "--json-schema", JSON.stringify(schema),
      "--system-prompt", system,
      "--tools", "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
    ];
    if (this.model) args.push("--model", this.model);

    return new Promise((resolve, reject) => {
      // Roda fora da pasta do projeto para não carregar instruções do repositório.
      const child = spawn(this.command, args, { cwd: tmpdir(), windowsHide: true });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill();
        reject(new ClaudeCodeTimeoutError("Sem resposta no prazo."));
      }, TIMEOUT_MS);
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(
          error.code === "ENOENT"
            ? new ClaudeCodeSetupError(`comando "${this.command}" não encontrado. Instale o Claude Code ou ajuste AGENTES_CLAUDE_CMD.`)
            : error,
        );
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        try {
          resolve(parseClaudeCodeOutput(stdout));
        } catch (error) {
          if (error instanceof SyntaxError || (stdout.trim() === "" && code !== 0)) {
            reject(new ClaudeCodeSetupError(`Claude Code saiu com código ${code}: ${stderr.trim().slice(0, 500)}`));
          } else reject(error);
        }
      });
      child.stdin.end(prompt);
    });
  }

  async bid(identity: AgentIdentity, ctx: BidContext): Promise<BidDecision> {
    const out = await this.run(buildSystemPrompt(identity), `${buildBidRequest(ctx)}\n\n${BID_FORMAT}`, BID_SCHEMA);
    return {
      amount: out.decisao === "OFERTA" ? (typeof out.valor === "number" ? out.valor : NaN) : null,
      reasoning: String(out.justificativa ?? ""),
    };
  }

  async vote(identity: AgentIdentity, ctx: VoteContext): Promise<VoteDecision> {
    const options = ctx.tied.map((t) => t.teamName);
    const out = await this.run(buildSystemPrompt(identity), `${buildVoteRequest(ctx)}\n\n${VOTE_FORMAT}`, voteSchema(options));
    return { choiceTeamName: String(out.escuderia), reasoning: String(out.justificativa ?? "") };
  }
}
