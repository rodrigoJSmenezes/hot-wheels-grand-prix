/**
 * Peças comuns aos eventos com agentes (leilão e janela de transferências):
 * fichas dos carrinhos a partir do banco e a separação entre erro de configuração e atraso.
 */
import Anthropic from "@anthropic-ai/sdk";
import { ClaudeCodeSetupError, ClaudeCodeTimeoutError } from "@/agents/claude-code";
import type { CarSheet } from "@/agents/template";
import { db } from "./db";

/** Carrega os carrinhos com histórico e pontos da temporada ativa, e devolve a função de ficha. */
export async function loadCarSheets() {
  const season = await db.season.findFirst({ where: { status: "ATIVA" }, orderBy: { id: "desc" } });
  const [cars, results] = await Promise.all([
    db.car.findMany({ include: { historicTeams: true, historicSeasons: true } }),
    season ? db.gpResult.findMany({ where: { gp: { seasonId: season.id } } }) : Promise.resolve([]),
  ]);
  const points = new Map<number, number>();
  for (const r of results) points.set(r.carId, (points.get(r.carId) ?? 0) + r.points);

  const sheet = (car: (typeof cars)[number]): CarSheet => ({
    name: car.name,
    color: car.color,
    kind: car.kind,
    age: car.age,
    efficiency: car.efficiency,
    lastRestoration: car.lastRestoration?.toISOString().slice(0, 10) ?? null,
    status: car.status,
    currentValue: car.currentValue,
    initialPrice: car.initialPrice,
    personality: car.personality,
    notes: car.notes,
    historicTeams: car.historicTeams.map((h) => `${h.teamName} (${h.season})`),
    historicSeasons: car.historicSeasons.map(
      (h) => `${h.season}: ${h.points} pts${h.position ? `, ${h.position}.º` : ""}${h.title ? `, ${h.title}` : ""}`,
    ),
    seasonPoints: points.get(car.id) ?? 0,
  });
  return { cars, sheet };
}

/** Erro que impede todos os agentes (credenciais, rede, modelo inexistente), e não só um atrasado. */
export function isSetupError(error: unknown): boolean {
  if (error instanceof ClaudeCodeSetupError) return true;
  if (error instanceof Anthropic.APIConnectionTimeoutError) return false;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return true;
  if (error instanceof Anthropic.NotFoundError || error instanceof Anthropic.BadRequestError) return true;
  if (error instanceof Anthropic.PaymentRequiredError || error instanceof Anthropic.CredentialsError) return true;
  if (error instanceof Anthropic.APIConnectionError) return true;
  return error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError);
}

export function isTimeout(error: unknown): boolean {
  return error instanceof Anthropic.APIConnectionTimeoutError || error instanceof ClaudeCodeTimeoutError;
}

export class AgentSetupError extends Error {
  constructor(cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(
      `Os agentes não conseguiram acessar o Claude (${detail}). Confira as credenciais (ant auth login ou ANTHROPIC_API_KEY), o login do Claude Code no modo claude-code, ou use AGENTES_MODO=simulado.`,
    );
  }
}
