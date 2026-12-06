/**
 * Carga inicial do sistema a partir de prisma/seed-data.json.
 * Só roda em banco vazio. Para atualizar o arquivo com o banco atual: npm run db:snapshot.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

type Row = Record<string, unknown>;
interface SeedData {
  seasons: Row[];
  teams: Row[];
  cars: Row[];
  carHistoricTeams: Row[];
  carHistoricSeasons: Row[];
  modalities: Row[];
  circuits: Row[];
  gps: Row[];
  transactions: Row[];
}

const toDate = (value: unknown) => (typeof value === "string" ? new Date(value) : null);

async function main() {
  if ((await db.season.count()) > 0) {
    console.log("O banco já tem dados; carga inicial ignorada.");
    return;
  }
  const data = JSON.parse(readFileSync(join(import.meta.dirname, "seed-data.json"), "utf8")) as SeedData;

  await db.$transaction(async (tx) => {
    for (const s of data.seasons) await tx.season.create({ data: s as never });
    for (const t of data.teams) await tx.team.create({ data: t as never });
    for (const c of data.cars) {
      const car = await tx.car.create({ data: { ...c, lastRestoration: toDate(c.lastRestoration) } as never });
      await tx.carChange.create({ data: { carId: car.id, field: "cadastro", newValue: car.name, reason: "Carga inicial" } });
    }
    for (const h of data.carHistoricTeams) await tx.carHistoricTeam.create({ data: h as never });
    for (const h of data.carHistoricSeasons) await tx.carHistoricSeason.create({ data: h as never });
    for (const m of data.modalities) await tx.modality.create({ data: m as never });
    for (const c of data.circuits) await tx.circuit.create({ data: c as never });
    for (const g of data.gps) await tx.gp.create({ data: { ...g, date: toDate(g.date) } as never });
    for (const t of data.transactions) await tx.transaction.create({ data: t as never });
  });

  console.log(
    `Carga inicial concluída: ${data.cars.length} carrinhos, ${data.teams.length} equipes, ` +
      `${data.modalities.length} modalidades, ${data.circuits.length} circuitos, ${data.gps.length} GPs.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
