"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  closeAuction,
  confirmSale,
  decideTie,
  reauctionUnsold,
  redoLot,
  runNextLot,
  startAuction,
} from "@/server/auction";
import {
  answerQuestion,
  askPermission,
  carryExchange,
  hearTeams,
  refuseExchange,
  retryGroupReplies,
  retryReply,
  reviewTrust,
  sendGroupMessage,
  sendMessage,
  waivePermission,
} from "@/server/chat";
import { createCar, investInCar, updateCar, type CarInput } from "@/server/cars";
import { deleteModality, updateModality } from "@/server/catalog";
import { db } from "@/server/db";
import { getActiveSeason, recordIndividualResult, recordTeamResult, runDraw } from "@/server/gps";
import {
  addAnalysis,
  createNews,
  deleteAnalysis,
  deleteNews,
  publishNews,
  readingSummary,
  runNewsReadings,
  updateNews,
} from "@/server/news";
import { closeSeason, createTeam, runAgentListings } from "@/server/seasons";
import {
  closeWindow,
  nextCycle,
  openWindow,
  runProposals,
  runResponses,
} from "@/server/transfers";
import { chooseWildcard, endWildcardMaintenance, sendWildcard } from "@/server/wildcard";

function text(form: FormData, key: string): string | null {
  const value = String(form.get(key) ?? "").trim();
  return value === "" ? null : value;
}

function int(form: FormData, key: string, fallback: number | null = null): number | null {
  const value = text(form, key);
  if (value === null) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n)) throw new Error(`Valor inválido em "${key}".`);
  return n;
}

function message(error: unknown) {
  if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
    const target = "meta" in error ? JSON.stringify((error as { meta?: unknown }).meta ?? "") : "";
    if (target.includes("color")) return "Já existe um carrinho com esse nome e essa cor. Para carrinhos repetidos, informe uma cor diferente.";
    if (/Team|team/.test(target)) return "Já existe uma escuderia com esse nome.";
    return "Já existe um registro com esse nome.";
  }
  return error instanceof Error ? error.message : "Erro inesperado.";
}

function back(path: string, params: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams(params).toString()}`);
}

function readCar(form: FormData): CarInput {
  const name = text(form, "name");
  if (!name) throw new Error("O nome é obrigatório.");
  const restoration = text(form, "lastRestoration");
  const initialPrice = int(form, "initialPrice", 0)!;
  return {
    name,
    color: text(form, "color"),
    kind: text(form, "kind") === "F1" ? "F1" : "MERCADO",
    age: int(form, "age"),
    lastRestoration: restoration ? new Date(`${restoration}T00:00:00Z`) : null,
    efficiency: int(form, "efficiency", 0)!,
    initialPrice,
    currentValue: int(form, "currentValue", initialPrice)!,
    teamId: int(form, "teamId"),
    personality: text(form, "personality"),
    notes: text(form, "notes"),
  };
}

export async function createCarAction(form: FormData) {
  let id: number;
  try {
    id = (await createCar(readCar(form))).id;
  } catch (error) {
    back("/carrinhos/novo", { erro: message(error) });
  }
  revalidatePath("/carrinhos");
  back(`/carrinhos/${id}`, { ok: "Carrinho cadastrado." });
}

export async function updateCarAction(id: number, form: FormData) {
  try {
    await updateCar(id, readCar(form), text(form, "reason") ?? "Edição pelo organizador");
  } catch (error) {
    back(`/carrinhos/${id}`, { erro: message(error) });
  }
  revalidatePath("/carrinhos");
  back(`/carrinhos/${id}`, { ok: "Alterações salvas." });
}

export async function investAction(id: number) {
  let wildcard: string | null;
  try {
    ({ wildcard } = await investInCar(id));
  } catch (error) {
    back(`/carrinhos/${id}`, { erro: message(error) });
  }
  revalidatePath("/", "layout");
  back(`/carrinhos/${id}`, {
    ok:
      "Investimento feito: o carrinho está em manutenção pelos próximos 2 GPs." +
      (wildcard ? ` O Wildcard, ${wildcard}, foi junto, sem custo para a escuderia.` : ""),
  });
}

export async function createModalityAction(form: FormData) {
  try {
    const name = text(form, "name");
    if (!name) throw new Error("O nome da modalidade é obrigatório.");
    const format = text(form, "format") === "EQUIPE" ? "EQUIPE" : "INDIVIDUAL";
    await db.modality.create({ data: { name, format } });
  } catch (error) {
    back("/gps", { erro: message(error) });
  }
  revalidatePath("/gps");
  back("/gps", { ok: "Modalidade cadastrada." });
}

export async function updateModalityAction(id: number, form: FormData) {
  try {
    const name = text(form, "name");
    if (!name) throw new Error("O nome da modalidade é obrigatório.");
    await updateModality(id, name, text(form, "format") === "EQUIPE" ? "EQUIPE" : "INDIVIDUAL");
  } catch (error) {
    back("/gps", { erro: message(error) });
  }
  revalidatePath("/gps");
  back("/gps", { ok: "Modalidade atualizada." });
}

export async function deleteModalityAction(id: number) {
  try {
    await deleteModality(id);
  } catch (error) {
    back("/gps", { erro: message(error) });
  }
  revalidatePath("/gps");
  back("/gps", { ok: "Modalidade excluída." });
}

export async function createCircuitAction(form: FormData) {
  try {
    const name = text(form, "name");
    if (!name) throw new Error("O nome do circuito é obrigatório.");
    await db.circuit.create({ data: { name } });
  } catch (error) {
    back("/gps", { erro: message(error) });
  }
  revalidatePath("/gps");
  back("/gps", { ok: "Circuito cadastrado." });
}

export async function createGpAction(form: FormData) {
  try {
    const season = await getActiveSeason();
    const name = text(form, "name");
    const modalityId = int(form, "modalityId");
    if (!name || !modalityId) throw new Error("Informe o nome e a modalidade do GP.");
    const last = await db.gp.findFirst({ where: { seasonId: season.id }, orderBy: { order: "desc" } });
    const date = text(form, "date");
    await db.gp.create({
      data: {
        seasonId: season.id,
        name,
        modalityId,
        circuitId: int(form, "circuitId"),
        order: int(form, "order") ?? (last?.order ?? 0) + 1,
        date: date ? new Date(`${date}T00:00:00Z`) : null,
      },
    });
  } catch (error) {
    back("/gps", { erro: message(error) });
  }
  revalidatePath("/gps");
  back("/gps", { ok: "GP cadastrado." });
}

export async function updateGpAction(id: number, form: FormData) {
  try {
    const gp = await db.gp.findUniqueOrThrow({ where: { id } });
    const name = text(form, "name");
    const modalityId = int(form, "modalityId");
    if (!name || !modalityId) throw new Error("Informe o nome e a modalidade do GP.");
    if (gp.status === "CONCLUIDO" && modalityId !== gp.modalityId) {
      throw new Error("A modalidade de um GP concluído não pode mudar.");
    }
    const date = text(form, "date");
    await db.gp.update({
      where: { id },
      data: { name, modalityId, circuitId: int(form, "circuitId"), order: int(form, "order", gp.order)!, date: date ? new Date(`${date}T00:00:00Z`) : null },
    });
  } catch (error) {
    back(`/gps/${id}`, { erro: message(error) });
  }
  revalidatePath("/gps");
  back(`/gps/${id}`, { ok: "GP atualizado." });
}

export async function deleteGpAction(id: number) {
  try {
    const gp = await db.gp.findUniqueOrThrow({ where: { id } });
    if (gp.status === "CONCLUIDO") throw new Error("Um GP concluído não pode ser excluído.");
    await db.gp.delete({ where: { id } });
  } catch (error) {
    back(`/gps/${id}`, { erro: message(error) });
  }
  revalidatePath("/gps");
  back("/gps", { ok: "GP excluído." });
}

export async function drawAction(id: number) {
  try {
    await runDraw(id);
  } catch (error) {
    back(`/gps/${id}`, { erro: message(error) });
  }
  back(`/gps/${id}`, { ok: "Sorteio feito." });
}

async function isFirstResult(id: number) {
  return (await db.gp.findUniqueOrThrow({ where: { id } })).status !== "CONCLUIDO";
}

/** Revisão da Confiança no primeiro lançamento do GP. Se falhar, o resultado continua valendo. */
async function trustAfterGp(id: number): Promise<string> {
  try {
    const { failed } = await reviewTrust(id);
    return failed.length ? ` Sem revisão da Confiança: ${failed.join(", ")} (peça de novo na aba Realizador).` : "";
  } catch (error) {
    return ` A Confiança não foi revista: ${message(error)} Peça de novo na aba Realizador.`;
  }
}

export async function individualResultAction(id: number, form: FormData) {
  let first = false;
  try {
    const placements: { carId: number; position: number }[] = [];
    for (const [key, value] of form.entries()) {
      if (!key.startsWith("pos-")) continue;
      const position = Number(value);
      if (String(value).trim() === "" || !Number.isInteger(position)) {
        throw new Error("Preencha a posição de todos os carrinhos.");
      }
      placements.push({ carId: Number(key.slice(4)), position });
    }
    first = await isFirstResult(id);
    await recordIndividualResult(id, placements);
  } catch (error) {
    back(`/gps/${id}`, { erro: message(error) });
  }
  const trust = first ? await trustAfterGp(id) : "";
  revalidatePath("/", "layout");
  back(`/gps/${id}`, { ok: `Resultado lançado. Pontos e prêmios calculados.${trust}` });
}

export async function teamResultAction(id: number, form: FormData) {
  let first = false;
  try {
    const placements: { teamId: number; position: number }[] = [];
    for (const position of [1, 2, 3, 4]) {
      const teamId = int(form, `team-${position}`);
      if (teamId !== null) placements.push({ teamId, position });
    }
    if (placements.length === 0) throw new Error("Informe ao menos a equipe vencedora.");
    first = await isFirstResult(id);
    await recordTeamResult(id, placements);
  } catch (error) {
    back(`/gps/${id}`, { erro: message(error) });
  }
  const trust = first ? await trustAfterGp(id) : "";
  revalidatePath("/", "layout");
  back(`/gps/${id}`, { ok: `Resultado lançado. Pontos e prêmios calculados.${trust}` });
}

export async function updateTeamAgentAction(id: number, form: FormData) {
  try {
    await db.team.update({
      where: { id },
      data: { agentName: text(form, "agentName"), agentPersonality: text(form, "agentPersonality") },
    });
  } catch (error) {
    back("/equipes", { erro: message(error) });
  }
  revalidatePath("/equipes");
  back("/equipes", { ok: "Agente da escuderia atualizado." });
}

export async function startAuctionAction(form: FormData) {
  try {
    await startAuction(text(form, "name") ?? `Leilão de ${new Date().toLocaleDateString("pt-BR")}`);
  } catch (error) {
    back("/leilao", { erro: message(error) });
  }
  revalidatePath("/leilao");
  back("/leilao", { ok: "Leilão iniciado. Abra o primeiro lote quando quiser." });
}

export async function runNextLotAction(auctionId: number) {
  let outcome: string;
  try {
    outcome = (await runNextLot(auctionId)).outcome;
  } catch (error) {
    back("/leilao", { erro: message(error) });
  }
  const texts: Record<string, string> = {
    SEM_VENDA: "Lote apurado: ninguém ofertou, o carrinho fica sem equipe.",
    VENCEDOR: "Lote apurado. Confira os lances e confirme a venda.",
    DESEMPATE: "Empate também na votação: escolha o vencedor.",
  };
  revalidatePath("/leilao");
  back("/leilao", { ok: texts[outcome] });
}

export async function decideTieAction(lotId: number, form: FormData) {
  try {
    const teamId = int(form, "teamId");
    if (!teamId) throw new Error("Escolha a escuderia vencedora.");
    await decideTie(lotId, teamId);
  } catch (error) {
    back("/leilao", { erro: message(error) });
  }
  back("/leilao", { ok: "Desempate decidido. Confirme a venda." });
}

export async function confirmSaleAction(lotId: number) {
  try {
    await confirmSale(lotId);
  } catch (error) {
    back("/leilao", { erro: message(error) });
  }
  revalidatePath("/", "layout");
  back("/leilao", { ok: "Venda confirmada: carrinho transferido e caixa debitado." });
}

export async function redoLotAction(lotId: number) {
  try {
    await redoLot(lotId);
  } catch (error) {
    back("/leilao", { erro: message(error) });
  }
  back("/leilao", { ok: "Lances descartados. O lote volta a ser o próximo." });
}

export async function reauctionAction(auctionId: number) {
  let count: number;
  try {
    count = await reauctionUnsold(auctionId);
  } catch (error) {
    back("/leilao", { erro: message(error) });
  }
  back("/leilao", { ok: `${count} carrinho(s) não vendido(s) voltaram a leilão.` });
}

export async function closeAuctionAction(auctionId: number) {
  let drawn: boolean;
  try {
    drawn = (await closeAuction(auctionId)).wildcardDrawn;
  } catch (error) {
    back("/leilao", { erro: message(error) });
  }
  back("/leilao", { ok: `Leilão encerrado.${drawn ? " O Wildcard da temporada foi sorteado em segredo." : ""}` });
}

export async function openWindowAction() {
  try {
    await openWindow();
  } catch (error) {
    back("/mercado", { erro: message(error) });
  }
  revalidatePath("/mercado");
  back("/mercado", { ok: "Janela de transferências aberta. Dispare a rodada de propostas." });
}

export async function runProposalsAction(windowId: number) {
  let count: number;
  try {
    count = await runProposals(windowId);
  } catch (error) {
    back("/mercado", { erro: message(error) });
  }
  back("/mercado", { ok: `Rodada de propostas concluída: ${count} proposta(s).` });
}

export async function runResponsesAction(windowId: number) {
  try {
    await runResponses(windowId);
  } catch (error) {
    back("/mercado", { erro: message(error) });
  }
  revalidatePath("/", "layout");
  back("/mercado", { ok: "Respostas recebidas. As propostas aceitas já foram concluídas." });
}

export async function nextCycleAction(windowId: number) {
  try {
    await nextCycle(windowId);
  } catch (error) {
    back("/mercado", { erro: message(error) });
  }
  back("/mercado", { ok: "Novo ciclo aberto. Dispare a rodada de propostas." });
}

export async function closeWindowAction(windowId: number) {
  try {
    await closeWindow(windowId);
  } catch (error) {
    back("/mercado", { erro: message(error) });
  }
  back("/mercado", { ok: "Janela fechada." });
}

export async function createTeamAction(form: FormData) {
  let status: string;
  let reactivated: boolean;
  let teamName: string;
  try {
    const name = text(form, "name");
    if (!name) throw new Error("O nome da escuderia é obrigatório.");
    const f1Cars = [1, 2]
      .map((n) => text(form, `f1CarName${n}`))
      .filter((name): name is string => name !== null)
      .map((name) => ({ name }));
    const result = await createTeam({
      name,
      themeDriver: text(form, "themeDriver"),
      agentName: text(form, "agentName"),
      agentPersonality: text(form, "agentPersonality"),
      f1Cars,
    });
    status = result.team.status;
    reactivated = result.reactivated;
    teamName = result.team.name;
  } catch (error) {
    back("/equipes", { erro: message(error) });
  }
  revalidatePath("/", "layout");
  const what = reactivated ? `A ${teamName} está de volta, com 1.000 CR e o histórico dos carrinhos mantido.` : `${teamName} criada com 1.000 CR.`;
  back("/equipes", {
    ok: status === "ATIVA" ? `${what} Ela já disputa esta temporada.` : `${what} Como a temporada está em andamento, ela estreia na próxima.`,
  });
}

function listingSummary(results: { team: string; listed: number; notes: string[] }[]): string {
  const total = results.reduce((sum, r) => sum + r.listed, 0);
  const who = results.filter((r) => r.listed > 0).map((r) => `${r.team} (${r.listed})`).join(", ");
  const skipped = results.filter((r) => r.notes.length > 0).length;
  return `Os agentes puseram ${total} carrinho(s) no leilão${who ? `: ${who}` : ""}.` +
    (skipped ? ` ${skipped} escuderia(s) tiveram anúncios recusados pelas regras.` : "");
}

export async function closeSeasonAction(form: FormData) {
  let name: string;
  try {
    name = text(form, "name") ?? "";
    if (!name) throw new Error("Dê um nome à nova temporada.");
    if (text(form, "confirm") !== "on") throw new Error("Marque a confirmação para encerrar a temporada.");
    await closeSeason(name);
  } catch (error) {
    back("/gps", { erro: message(error) });
  }
  revalidatePath("/", "layout");
  const done = `${name} começou. Os carrinhos continuam nas equipes, o caixa voltou a 1.000 CR e o prêmio de construtores foi pago.`;
  let listings: string;
  try {
    listings = listingSummary(await runAgentListings());
  } catch (error) {
    back("/gps", { erro: `${done} Mas os agentes não decidiram os anúncios: ${message(error)} Use o botão "Pedir anúncios aos agentes" na tela Equipes.` });
  }
  back("/gps", { ok: `${done} ${listings}` });
}

export async function runAgentListingsAction() {
  let summary: string;
  try {
    summary = listingSummary(await runAgentListings());
  } catch (error) {
    back("/equipes", { erro: message(error) });
  }
  revalidatePath("/", "layout");
  back("/equipes", { ok: summary });
}

export async function updateNewsContextAction(id: number, form: FormData) {
  try {
    await db.team.update({ where: { id }, data: { newsContext: text(form, "newsContext") } });
  } catch (error) {
    back("/equipes", { erro: message(error) });
  }
  revalidatePath("/equipes");
  back("/equipes", { ok: "Contexto de Notícias atualizado." });
}

// ---------------------------------------------------------------------------
// Mural de Notícias (só o organizador cadastra)
// ---------------------------------------------------------------------------

export async function createNewsAction(form: FormData) {
  try {
    await createNews(text(form, "title"), text(form, "body"));
  } catch (error) {
    back("/noticias", { erro: message(error) });
  }
  revalidatePath("/noticias");
  back("/noticias", { ok: "Notícia salva como rascunho. Junte as análises de especialistas e divulgue quando quiser." });
}

export async function updateNewsAction(id: number, form: FormData) {
  try {
    await updateNews(id, text(form, "title"), text(form, "body"));
  } catch (error) {
    back("/noticias", { erro: message(error) });
  }
  revalidatePath("/noticias");
  back("/noticias", { ok: "Rascunho atualizado." });
}

export async function deleteNewsAction(id: number) {
  try {
    await deleteNews(id);
  } catch (error) {
    back("/noticias", { erro: message(error) });
  }
  revalidatePath("/noticias");
  back("/noticias", { ok: "Rascunho excluído." });
}

export async function addAnalysisAction(newsId: number, form: FormData) {
  let summary: string;
  try {
    const results = await addAnalysis(newsId, text(form, "expert"), text(form, "body"));
    summary = results ? `Análise publicada. ${readingSummary(results)}` : "Análise adicionada ao rascunho.";
  } catch (error) {
    back("/noticias", { erro: message(error) });
  }
  revalidatePath("/", "layout");
  back("/noticias", { ok: summary });
}

export async function deleteAnalysisAction(id: number) {
  try {
    await deleteAnalysis(id);
  } catch (error) {
    back("/noticias", { erro: message(error) });
  }
  revalidatePath("/noticias");
  back("/noticias", { ok: "Análise removida." });
}

/** Depois de uma notícia, as escuderias também perguntam. Se falhar, a notícia continua divulgada. */
async function hearAfterNews(): Promise<string> {
  try {
    return hearSummary(await hearTeams({ deals: false }));
  } catch (error) {
    return `As escuderias não fizeram perguntas: ${message(error)}`;
  }
}

export async function publishNewsAction(id: number) {
  let summary: string;
  try {
    summary = `Notícia divulgada no Mural. ${readingSummary(await publishNews(id))} ${await hearAfterNews()}`;
  } catch (error) {
    back("/noticias", { erro: message(error) });
  }
  revalidatePath("/", "layout");
  back("/noticias", { ok: summary });
}

export async function rereadNewsAction(id: number) {
  let summary: string;
  try {
    summary = readingSummary(await runNewsReadings(id));
  } catch (error) {
    back("/noticias", { erro: message(error) });
  }
  revalidatePath("/", "layout");
  back("/noticias", { ok: summary });
}

export async function chooseWildcardAction(form: FormData) {
  try {
    const carId = int(form, "carId");
    if (!carId) throw new Error("Escolha um carrinho.");
    await chooseWildcard(carId);
  } catch (error) {
    back("/realizador", { erro: message(error) });
  }
  revalidatePath("/realizador");
  back("/realizador", { ok: "Wildcard definido em segredo." });
}

export async function sendWildcardAction() {
  try {
    await sendWildcard();
  } catch (error) {
    back("/realizador", { erro: message(error) });
  }
  revalidatePath("/", "layout");
  back("/realizador", { ok: "O Wildcard foi para a manutenção. Encerre quando quiser." });
}

export async function endWildcardMaintenanceAction() {
  try {
    await endWildcardMaintenance();
  } catch (error) {
    back("/realizador", { erro: message(error) });
  }
  revalidatePath("/", "layout");
  back("/realizador", { ok: "Manutenção encerrada: o Wildcard está disponível, com +10 de Eficiência." });
}

// ---------------------------------------------------------------------------
// Chat com as Escuderias (aba Realizador)
// ---------------------------------------------------------------------------

function hearSummary(r: { questions: number; closed: number; failed: string[] }): string {
  const parts = [r.questions ? `As escuderias fizeram ${r.questions} pergunta(s) na aba Realizador.` : "As escuderias não têm perguntas agora."];
  if (r.closed) parts.push(`${r.closed} negociação(ões) fora de hora concluída(s): veja o Quadro.`);
  if (r.failed.length) parts.push(`Sem resposta: ${r.failed.join(", ")}.`);
  return parts.join(" ");
}

/** Roda a ação, atualiza as telas e volta para `path` com o resultado. */
async function chatAction(path: string, run: () => Promise<string>): Promise<never> {
  let ok: string;
  try {
    ok = await run();
  } catch (error) {
    revalidatePath("/", "layout");
    back(path, { erro: message(error) });
  }
  revalidatePath("/", "layout");
  back(path, { ok });
}

const chatPath = (teamId: number) => `/realizador/chat/${teamId}`;

export async function hearTeamsAction() {
  await chatAction("/realizador", async () => hearSummary(await hearTeams({ deals: true })));
}

export async function sendMessageAction(teamId: number, form: FormData) {
  await chatAction(chatPath(teamId), async () => {
    await sendMessage(teamId, text(form, "body"));
    return "A escuderia respondeu.";
  });
}

export async function answerQuestionAction(teamId: number, questionId: number, form: FormData) {
  await chatAction(chatPath(teamId), async () => {
    await answerQuestion(questionId, text(form, "body"));
    return "Resposta enviada.";
  });
}

export async function retryReplyAction(teamId: number) {
  await chatAction(chatPath(teamId), async () => {
    await retryReply(teamId);
    return "A escuderia respondeu.";
  });
}

export async function askPermissionAction(teamId: number, questionId: number, form: FormData) {
  await chatAction(chatPath(teamId), async () => {
    const r = await askPermission(questionId, int(form, "targetTeamId") ?? 0, text(form, "body"));
    return r.status === "NEGADA" ? `A ${r.team} não deixou contar. Avise que você não pode responder.` : `A ${r.team} respondeu: veja abaixo o que você pode contar.`;
  });
}

export async function waivePermissionAction(teamId: number, questionId: number) {
  await chatAction(chatPath(teamId), async () => {
    await waivePermission(questionId);
    return "Permissão dispensada. Você já pode responder.";
  });
}

export async function carryExchangeAction(id: number) {
  await chatAction("/realizador", async () => {
    const r = await carryExchange(id);
    return r.accepted ? `A ${r.target} aceitou, e as duas informações foram entregues.` : `A ${r.target} recusou a troca.`;
  });
}

export async function refuseExchangeAction(id: number) {
  await chatAction("/realizador", async () => {
    await refuseExchange(id);
    return "Proposta não levada. A escuderia foi avisada.";
  });
}

export async function sendGroupMessageAction(form: FormData) {
  await chatAction("/realizador/coletiva", async () => groupSummary(await sendGroupMessage(text(form, "body"))));
}

export async function retryGroupAction() {
  await chatAction("/realizador/coletiva", async () => groupSummary(await retryGroupReplies()));
}

function groupSummary(r: { answered: number; failed: string[] }) {
  return `${r.answered} escuderia(s) responderam.${r.failed.length ? ` Sem resposta: ${r.failed.join(", ")}.` : ""}`;
}

export async function reviewTrustAction(gpId: number) {
  await chatAction("/realizador", async () => {
    const { failed } = await reviewTrust(gpId);
    return failed.length ? `Sem resposta: ${failed.join(", ")}.` : "Confiança revista.";
  });
}
