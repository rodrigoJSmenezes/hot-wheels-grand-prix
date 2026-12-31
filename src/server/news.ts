/**
 * Mural de Notícias: o organizador cadastra e divulga notícias, com análises de especialistas.
 * Toda escuderia lê cada notícia divulgada, atualiza o seu Contexto de Notícias e pode comentar.
 */
import { agentBackend, type AgentBackend } from "@/agents";
import { NEWS_CONTEXT_MAX, type AgentIdentity } from "@/agents/template";
import { AgentSetupError, isSetupError, loadCarSheets } from "./agent-context";
import { loadChatMemory } from "./chat-memory";
import { db } from "./db";

/** Quantos comentários recentes das rivais o agente vê ao decidir no leilão e no mercado. */
const RIVAL_COMMENTS = 10;

type TeamRow = { id: number; name: string; agentName: string | null; agentPersonality: string | null; newsContext: string | null };

/**
 * Identidade dos agentes com o Contexto de Notícias e os comentários recentes das rivais.
 * Carregue uma vez por rodada e use a função devolvida para cada escuderia.
 */
export async function loadIdentities(): Promise<(team: TeamRow) => AgentIdentity> {
  const chatOf = await loadChatMemory();
  const comments = await db.newsComment.findMany({
    where: { news: { status: "PUBLICADA" } },
    include: { team: true, news: true },
    orderBy: { id: "desc" },
    take: RIVAL_COMMENTS * 3,
  });
  return (team) => ({
    teamName: team.name,
    agentName: team.agentName,
    personality: team.agentPersonality,
    newsContext: team.newsContext,
    chat: chatOf(team.id),
    rivalComments: comments
      .filter((c) => c.teamId !== team.id)
      .slice(0, RIVAL_COMMENTS)
      .map((c) => `${c.team.name}, sobre "${c.news.title}": ${c.body}`),
  });
}

function required(value: string | null, label: string): string {
  if (!value?.trim()) throw new Error(`${label} é obrigatório.`);
  return value.trim();
}

export async function createNews(title: string | null, body: string | null) {
  return db.news.create({ data: { title: required(title, "O título"), body: required(body, "O texto") } });
}

async function draft(id: number) {
  const news = await db.news.findUniqueOrThrow({ where: { id } });
  if (news.status !== "RASCUNHO") throw new Error("A notícia já foi divulgada e não pode mais ser alterada.");
  return news;
}

export async function updateNews(id: number, title: string | null, body: string | null) {
  await draft(id);
  await db.news.update({ where: { id }, data: { title: required(title, "O título"), body: required(body, "O texto") } });
}

export async function deleteNews(id: number) {
  await draft(id);
  await db.news.delete({ where: { id } });
}

export async function deleteAnalysis(id: number) {
  const analysis = await db.newsAnalysis.findUniqueOrThrow({ where: { id } });
  await draft(analysis.newsId);
  await db.newsAnalysis.delete({ where: { id } });
}

/** Junta uma análise à notícia. Numa notícia já divulgada, os agentes leem de novo. */
export async function addAnalysis(newsId: number, expert: string | null, body: string | null, backend?: AgentBackend) {
  const news = await db.news.findUniqueOrThrow({ where: { id: newsId } });
  await db.newsAnalysis.create({ data: { newsId, expert: required(expert, "O nome do especialista"), body: required(body, "A análise") } });
  return news.status === "PUBLICADA" ? runNewsReadings(newsId, backend) : null;
}

/** Divulga a notícia no Mural e pede a leitura a todos os agentes. */
export async function publishNews(id: number, backend?: AgentBackend) {
  await draft(id);
  await db.news.update({ where: { id }, data: { status: "PUBLICADA", publishedAt: new Date() } });
  return runNewsReadings(id, backend);
}

export interface ReadingResult {
  team: string;
  read: boolean;
  commented: boolean;
  note?: string;
}

/**
 * Leitura obrigatória: cada escuderia que ainda não leu a notícia como ela está agora (com todas as
 * análises) avalia, reescreve o seu Contexto de Notícias e, se quiser, comenta no Mural.
 */
export async function runNewsReadings(newsId: number, backend: AgentBackend = agentBackend()): Promise<ReadingResult[]> {
  const news = await db.news.findUniqueOrThrow({
    where: { id: newsId },
    include: { analyses: { orderBy: { id: "asc" } }, readings: true, comments: { include: { team: true }, orderBy: { id: "asc" } } },
  });
  if (news.status !== "PUBLICADA") throw new Error("Só notícias divulgadas são lidas pelos agentes.");
  const [teams, { cars, sheet }, identityOf] = await Promise.all([
    db.team.findMany({ where: { status: { in: ["ATIVA", "AGUARDANDO"] } }, orderBy: { name: "asc" } }),
    loadCarSheets(),
    loadIdentities(),
  ]);
  const allTeams = new Map(teams.map((t) => [t.id, t.name]));
  const pending = teams.filter((t) => {
    const reading = news.readings.find((r) => r.teamId === t.id);
    return !reading || reading.analysesRead < news.analyses.length;
  });

  // O SQLite aceita uma gravação por vez: as leituras correm juntas, mas são gravadas em fila.
  let saving: Promise<unknown> = Promise.resolve();
  return Promise.all(
    pending.map(async (team): Promise<ReadingResult> => {
      const reread = news.readings.some((r) => r.teamId === team.id);
      let decision;
      try {
        decision = await backend.readNews(identityOf(team), {
          news: {
            title: news.title,
            body: news.body,
            publishedAt: news.publishedAt?.toISOString().slice(0, 10) ?? null,
            analyses: news.analyses.map((a) => ({ expert: a.expert, body: a.body })),
          },
          me: { cash: team.cash, squad: cars.filter((c) => c.teamId === team.id).map(sheet) },
          otherCars: cars
            .filter((c) => c.teamId !== team.id)
            .map((c) => ({ owner: allTeams.get(c.teamId ?? 0) ?? "sem equipe", car: sheet(c) })),
          currentContext: team.newsContext,
          comments: news.comments.map((c) => ({ teamName: c.team.name, body: c.body })),
          reread,
        });
      } catch (error) {
        if (isSetupError(error)) throw new AgentSetupError(error);
        return { team: team.name, read: false, commented: false, note: error instanceof Error ? error.message : String(error) };
      }
      const context = (decision.context || team.newsContext || "").slice(0, NEWS_CONTEXT_MAX) || null;
      const save = () => db.$transaction(async (tx) => {
        await tx.newsReading.upsert({
          where: { newsId_teamId: { newsId, teamId: team.id } },
          create: { newsId, teamId: team.id, evaluation: decision.evaluation, analysesRead: news.analyses.length },
          update: { evaluation: decision.evaluation, analysesRead: news.analyses.length, readAt: new Date() },
        });
        await tx.team.update({ where: { id: team.id }, data: { newsContext: context } });
        if (decision.comment) await tx.newsComment.create({ data: { newsId, teamId: team.id, body: decision.comment } });
      });
      const mine = saving.then(save);
      saving = mine.catch(() => undefined);
      await mine;
      return { team: team.name, read: true, commented: !!decision.comment };
    }),
  );
}

export function readingSummary(results: ReadingResult[] | null): string {
  if (!results) return "";
  if (results.length === 0) return "Todas as escuderias já tinham lido a notícia.";
  const read = results.filter((r) => r.read);
  const failed = results.filter((r) => !r.read);
  const commented = read.filter((r) => r.commented).map((r) => r.team);
  const parts = [`${read.length} de ${results.length} escuderias leram e atualizaram o Contexto de Notícias.`];
  if (commented.length) parts.push(`Comentaram: ${commented.join(", ")}.`);
  if (failed.length) parts.push(`Sem resposta (use "Pedir leitura aos agentes que faltam" no Mural): ${failed.map((f) => f.team).join(", ")}.`);
  return parts.join(" ");
}
