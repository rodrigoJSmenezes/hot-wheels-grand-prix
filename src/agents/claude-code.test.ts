import { describe, expect, it } from "vitest";
import { ClaudeCodeSetupError, parseClaudeCodeOutput } from "./claude-code";

describe("saída do Claude Code", () => {
  it("usa a saída estruturada quando existe", () => {
    const out = parseClaudeCodeOutput(JSON.stringify({ is_error: false, result: "", structured_output: { decisao: "OFERTA", valor: 150 } }));
    expect(out).toEqual({ decisao: "OFERTA", valor: 150 });
  });

  it("extrai o JSON do texto quando não há saída estruturada", () => {
    const out = parseClaudeCodeOutput(JSON.stringify({ is_error: false, result: 'Lance: {"decisao":"ABSTENCAO","valor":null}' }));
    expect(out).toEqual({ decisao: "ABSTENCAO", valor: null });
  });

  it("trata falta de login como erro de configuração", () => {
    expect(() => parseClaudeCodeOutput(JSON.stringify({ is_error: true, result: "Not logged in · Please run /login" }))).toThrow(
      ClaudeCodeSetupError,
    );
  });
});
