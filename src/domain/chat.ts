/** Regras do chat com as Escuderias e do Quadro de Observações. Funções puras, sem banco de dados. */

export const MAX_WATCHED = 3;
export const INITIAL_TRUST = 5;

/** Tipos de mensagem que gastam o limite de perguntas. Conferir um fato da entrevista não gasta. */
export const COUNTED_KINDS = ["PERGUNTA", "ENTREVISTA"];
/** Tipos de mensagem que esperam uma resposta do Realizador. */
export const ANSWERABLE_KINDS = [...COUNTED_KINDS, "CHECAGEM"];

/** Perguntas que restam: uma por notícia divulgada na temporada, mais uma. As não usadas acumulam. */
export function questionsLeft(publishedNews: number, asked: number): number {
  return Math.max(0, publishedNews + 1 - asked);
}

/** Nota inteira de 0 a 10, ou nulo se não for número. */
export function clampScore(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(10, Math.max(0, Math.round(value)));
}

export type PermissionStatus = "PENDENTE" | "LIBERADA" | "PARCIAL" | "NEGADA" | "DISPENSADA";

/** Uma pergunta que envolve outra escuderia só pode ser respondida depois que ela decide. */
export function answerBlock(aboutTeamId: number | null, permission: string | null): string | null {
  if (aboutTeamId === null && permission === null) return null;
  if (permission === null || permission === "PENDENTE") return "Peça antes a permissão da escuderia envolvida.";
  return null;
}

/** Por que uma escuderia não pode negociar fora de hora agora (nulo = pode). */
export function offHoursBlock(s: { teamStatus: string; auctionOpen: boolean; windowOpen: boolean }): string | null {
  if (s.teamStatus !== "ATIVA") return "A escuderia só negocia depois da estreia.";
  if (s.auctionOpen) return "Há um leilão em andamento.";
  if (s.windowOpen) return "A janela de transferências está aberta.";
  return null;
}

/** Limpa a lista de observados: só carrinhos existentes, sem repetir, até o máximo. */
export function cleanWatchList<T extends { carId: number }>(items: T[], carIds: Set<number>): T[] {
  const seen = new Set<number>();
  return items
    .filter((i) => carIds.has(i.carId) && !seen.has(i.carId) && seen.add(i.carId))
    .slice(0, MAX_WATCHED);
}
