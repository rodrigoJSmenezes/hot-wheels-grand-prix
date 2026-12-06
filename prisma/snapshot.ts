/**
 * Gera prisma/seed-data.json a partir do banco atual, para virar a carga inicial.
 * Uso: npm run db:snapshot
 *
 * Entram os cadastros (temporada, equipes, carrinhos e seu histórico anterior ao app,
 * modalidades, circuitos, GPs e transações). Resultados de GP e o histórico de edições
 * dos carrinhos não entram: a carga começa a temporada limpa.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

async function main() {
  const results = (await db.gpResult.count()) + (await db.gpTeamResult.count());
  if (results > 0) {
    console.warn(`Aviso: ${results} resultados de GP no banco não entram no snapshot; os GPs voltam como planejados.`);
  }
  const snapshot = {
    seasons: await db.season.findMany({ orderBy: { id: "asc" }, select: { id: true, name: true, status: true } }),
    teams: await db.team.findMany({ orderBy: { id: "asc" } }),
    cars: await db.car.findMany({
      orderBy: { id: "asc" },
      select: {
        id: true,
        name: true,
        color: true,
        kind: true,
        age: true,
        lastRestoration: true,
        efficiency: true,
        initialPrice: true,
        currentValue: true,
        status: true,
        maintenanceGpsRemaining: true,
        personality: true,
        notes: true,
        teamId: true,
      },
    }),
    carHistoricTeams: await db.carHistoricTeam.findMany({ orderBy: { id: "asc" } }),
    carHistoricSeasons: await db.carHistoricSeason.findMany({ orderBy: { id: "asc" } }),
    modalities: await db.modality.findMany({ orderBy: { id: "asc" } }),
    circuits: await db.circuit.findMany({ orderBy: { id: "asc" } }),
    gps: (await db.gp.findMany({ orderBy: { id: "asc" } })).map((gp) => ({ ...gp, status: "PLANEJADO" })),
    transactions: (await db.transaction.findMany({ where: { gpId: null }, orderBy: { id: "asc" } })).map(
      ({ createdAt: _createdAt, ...t }) => t,
    ),
  };
  const path = join(import.meta.dirname, "seed-data.json");
  writeFileSync(path, JSON.stringify(snapshot, null, 2) + "\n");
  console.log(
    `Snapshot salvo em ${path}: ${snapshot.cars.length} carrinhos, ${snapshot.teams.length} equipes, ${snapshot.gps.length} GPs.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
