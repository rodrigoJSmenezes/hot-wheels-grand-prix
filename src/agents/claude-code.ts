/**
 * Agente movido pelo Claude Code instalado nesta máquina (`claude -p`), usando o login
 * da assinatura em vez de uma chave da API. Cada decisão é uma execução sem ferramentas,
 * com o template como prompt de sistema e a resposta em JSON validada por esquema.
 */
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { LlmAgentBackend, type ToolSpec } from "./llm";

/** Falha que impede qualquer agente de rodar (CLI ausente, sem login). Interrompe o lote. */
export class ClaudeCodeSetupError extends Error {}

/** Agente que não respondeu no prazo do lote. Conta como abstenção. */
export class ClaudeCodeTimeoutError extends Error {}

const TIMEOUT_MS = 180_000;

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

export class ClaudeCodeAgentBackend extends LlmAgentBackend {
  readonly label: string;

  constructor(
    private command = process.env.AGENTES_CLAUDE_CMD || "claude",
    private model = process.env.AGENTES_MODELO || "",
  ) {
    super();
    this.label = `Claude Code local${model ? ` (${model})` : ""}`;
  }

  protected ask(system: string, prompt: string, tool: ToolSpec): Promise<Record<string, unknown>> {
    const args = [
      "-p",
      "--output-format", "json",
      "--json-schema", JSON.stringify(tool.schema),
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
      child.stdin.end(`${prompt}\n\n${tool.format}`);
    });
  }
}
