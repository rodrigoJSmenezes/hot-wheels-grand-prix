/**
 * Carga inicial a partir do "Hot Wheels Grand Prix — Backup da Temporada" (5 de dezembro de 2026).
 * Só roda em banco vazio.
 */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const PREVIOUS_SEASON = "Temporada anterior";

const TEAMS = [
  { name: "Mercedes", themeDriver: "Lewis Hamilton" },
  { name: "Red Bull", themeDriver: "Sebastian Vettel" },
  { name: "McLaren", themeDriver: "Ayrton Senna" },
  { name: "Williams", themeDriver: "Nigel Mansell" },
  { name: "Alpine", themeDriver: "Fernando Alonso" },
  { name: "Haas", themeDriver: "Romain Grosjean" },
];

const HISTORIC = {
  MERCEDES: "Mercedes-AMG Petronas",
  RED_BULL: "Oracle Red Bull Racing",
  MCLAREN: "McLaren",
  FERRARI: "Ferrari",
};

/** 22 carrinhos da temporada anterior: preço inicial, colocação, pontos e equipe histórica. */
const OLD_CARS: [name: string, price: number, position: number, points: number, team: string][] = [
  ["Nerve Hammer", 270, 1, 57, HISTORIC.MERCEDES],
  ["Time Tracker", 260, 2, 53, HISTORIC.FERRARI],
  ["DKSL 03", 255, 3, 51, HISTORIC.RED_BULL],
  ["Plymouth Barracuda", 220, 4, 39, HISTORIC.MERCEDES],
  ["What 42 (antigo)", 220, 4, 39, HISTORIC.MERCEDES],
  ["Käfer Racer", 210, 6, 37, HISTORIC.RED_BULL],
  ["El Segundo Coupe", 205, 7, 35, HISTORIC.RED_BULL],
  ["Police", 200, 8, 34, HISTORIC.MERCEDES],
  ["Motossaurus", 195, 9, 32, HISTORIC.MCLAREN],
  ["El Super Fasto", 190, 10, 30, HISTORIC.MCLAREN],
  ["Ford 1967 ('67 Ford)", 190, 10, 30, HISTORIC.MCLAREN],
  ["Ford 1932 ('32 Ford)", 185, 12, 29, HISTORIC.FERRARI],
  ["Hong Kong", 170, 13, 23, HISTORIC.MCLAREN],
  ["Beat All", 160, 14, 20, HISTORIC.MERCEDES],
  ["DKSL 05", 155, 15, 19, HISTORIC.MCLAREN],
  ["GT-Scorcher", 150, 16, 17, HISTORIC.FERRARI],
  ["Fast Fish", 150, 16, 17, HISTORIC.RED_BULL],
  ["Bugatti Bolide", 150, 18, 16, HISTORIC.MCLAREN],
  ["DKSL 04", 145, 19, 15, HISTORIC.RED_BULL],
  ["Guster", 140, 20, 13, HISTORIC.FERRARI],
  ["MC MC", 130, 21, 10, HISTORIC.FERRARI],
  ["Ambulância", 115, 22, 5, HISTORIC.FERRARI],
];

const TITLES: Record<number, string> = { 1: "Campeão individual", 2: "Vice-campeão", 3: "Terceiro lugar" };

/** 5 carrinhos novos do mercado. A cor do novo What 42 ainda será informada pelo organizador. */
const NEW_CARS: [name: string, price: number][] = [
  ["'68 Shelby", 210],
  ["Preying Menace", 175],
  ["What 42 (novo)", 180],
  ["Fast Car", 190],
  ["Porsche 918 Spyder", 230],
];

async function main() {
  if ((await db.season.count()) > 0) {
    console.log("O banco já tem dados; carga inicial ignorada.");
    return;
  }

  await db.season.create({ data: { name: "Nova temporada" } });

  for (const t of TEAMS) {
    const team = await db.team.create({ data: { name: t.name, themeDriver: t.themeDriver, cash: 1000 } });
    await db.transaction.create({
      data: { teamId: team.id, type: "AJUSTE", amount: 1000, description: "Orçamento inicial da temporada" },
    });
    const car = await db.car.create({ data: { name: t.name, kind: "F1", teamId: team.id } });
    await db.carChange.create({ data: { carId: car.id, field: "cadastro", newValue: car.name, reason: "Carga inicial (carro de F1)" } });
  }
  await db.team.create({ data: { name: "Ferrari", status: "HISTORICA" } });

  for (const [name, price, position, points, team] of OLD_CARS) {
    const car = await db.car.create({ data: { name, initialPrice: price, currentValue: price } });
    await db.carChange.create({ data: { carId: car.id, field: "cadastro", newValue: name, reason: "Carga inicial (backup)" } });
    await db.carHistoricTeam.create({ data: { carId: car.id, teamName: team, season: PREVIOUS_SEASON } });
    await db.carHistoricSeason.create({
      data: { carId: car.id, season: PREVIOUS_SEASON, position, points, title: TITLES[position] ?? null },
    });
  }

  for (const [name, price] of NEW_CARS) {
    const car = await db.car.create({ data: { name, initialPrice: price, currentValue: price } });
    await db.carChange.create({ data: { carId: car.id, field: "cadastro", newValue: name, reason: "Carga inicial (backup)" } });
  }

  await db.modality.createMany({
    data: [
      { name: "Corrida", format: "INDIVIDUAL" },
      { name: "Salto em distância", format: "INDIVIDUAL" },
      { name: "Football", format: "EQUIPE" },
    ],
  });

  console.log(`Carga inicial concluída: ${await db.car.count()} carrinhos, ${TEAMS.length} equipes.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
