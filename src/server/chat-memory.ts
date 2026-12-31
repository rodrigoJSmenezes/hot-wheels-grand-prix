/**
 * O que cada escuderia sabe do chat e do Quadro ao decidir. Só entra o que ela pode ver: o chat
 * privado dela, a Coletiva e a parte pública do Quadro. O Wildcard secreto nunca entra aqui.
 */
import type { ChatMemory } from "@/agents/chat";
import { INITIAL_TRUST } from "@/domain/chat";
import { describeProposal } from "@/domain/transfers";
import { carLabel } from "./cars";
import { db } from "./db";

const PRIVATE_MESSAGES = 60;
const GROUP_MESSAGES = 30;
const BOARD_DEALS = 10;
const RECENT_GPS = 3;

export async function loadChatMemory(): Promise<(teamId: number) => ChatMemory> {
  const season = await db.season.findFirst({ where: { status: "ATIVA" }, orderBy: { id: "desc" } });
  const [messages, group, watch, deals, chemistry, trust, teams, cars, gps] = await Promise.all([
    db.chatMessage.findMany({ where: { room: "TEAM" }, orderBy: { id: "asc" } }),
    db.chatMessage.findMany({ where: { room: "GROUP" }, orderBy: { id: "desc" }, take: GROUP_MESSAGES }),
    db.watchEntry.findMany({ orderBy: { id: "asc" } }),
    db.offHoursDeal.findMany({ where: { status: "CONCLUIDA" }, orderBy: { id: "desc" }, take: BOARD_DEALS }),
    db.chemistry.findMany({ orderBy: { score: "desc" } }),
    db.trustReview.findMany({ orderBy: { id: "asc" } }),
    db.team.findMany(),
    db.car.findMany(),
    db.gp.findMany({
      where: { seasonId: season?.id ?? -1, status: "CONCLUIDO" },
      include: { results: { orderBy: { points: "desc" } }, teamResults: { orderBy: { position: "asc" } }, modality: true },
      orderBy: { order: "desc" },
      take: RECENT_GPS,
    }),
  ]);
  const teamName = (id: number) => teams.find((t) => t.id === id)?.name ?? `#${id}`;
  const carById = new Map(cars.map((c) => [c.id, c]));
  const carName = (id: number) => (carById.has(id) ? carLabel(carById.get(id)!) : `#${id}`);

  const results = gps.reverse().map((g) =>
    g.modality.format === "EQUIPE"
      ? `${g.name} (${g.modality.name}): ${g.teamResults.map((r) => `${r.position}.º ${teamName(r.teamId)}`).join(", ")}`
      : `${g.name} (${g.modality.name}): ${g.results.filter((r) => r.points > 0).map((r) => `${carName(r.carId)} ${r.points} pts`).join(", ")}`,
  );
  const board = [
    ...watch.map((w) => `${teamName(w.teamId)} observa ${carName(w.carId)}: ${w.publicReason ?? "sem motivo declarado"}`),
    ...deals.reverse().map((d) => `Negociação fora de hora: ${describeProposal(d, teamName, carName)}. Motivo declarado: ${d.publicReason ?? "nenhum"}`),
  ];

  return (teamId) => ({
    trust: trust.filter((t) => t.teamId === teamId).at(-1)?.score ?? INITIAL_TRUST,
    chemistry: chemistry.filter((c) => c.teamId === teamId).map((c) => `#${c.carId} ${carName(c.carId)}: ${c.score} (${c.reason})`),
    messages: messages
      .filter((m) => m.teamId === teamId)
      .slice(-PRIVATE_MESSAGES)
      .map((m) => {
        const who = m.author === "ESCUDERIA" ? "Você" : m.author === "CARRINHO" ? `Carrinho ${m.carId ? carName(m.carId) : ""} (opinião dele)` : "Realizador";
        const about = m.author === "ESCUDERIA" && m.carId ? ` [sobre ${carName(m.carId)}]` : "";
        return `${who}${about}: ${m.body.replace(/\s+/g, " ")}`;
      }),
    group: [...group].reverse().map((m) => `${m.teamId === null ? "Realizador" : m.teamId === teamId ? "Você" : teamName(m.teamId)}: ${m.body.replace(/\s+/g, " ")}`),
    board,
    results,
  });
}
