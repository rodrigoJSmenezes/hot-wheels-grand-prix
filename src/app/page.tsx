import Link from "next/link";
import { teamLabel } from "@/domain/wildcard";
import { carLabel } from "@/server/cars";
import { db } from "@/server/db";
import { getActiveSeason } from "@/server/gps";
import { constructorsStandings, individualStandings } from "@/server/standings";
import { revealedWildcardCarId } from "@/server/wildcard";

export const dynamic = "force-dynamic";

export default async function Home() {
  const season = await getActiveSeason();
  const wildcardId = await revealedWildcardCarId();
  const [cars, teams, nextGps] = await Promise.all([
    individualStandings(season.id),
    constructorsStandings(season.id),
    db.gp.findMany({
      where: { seasonId: season.id, status: "PLANEJADO" },
      include: { modality: true },
      orderBy: { order: "asc" },
      take: 3,
    }),
  ]);

  return (
    <>
      <h1>{season.name}</h1>
      <div className="grid">
        <section className="card">
          <h2>Campeonato de construtores</h2>
          <table>
            <thead>
              <tr><th>#</th><th>Equipe</th><th className="num">Pontos</th><th className="num">Caixa (CR)</th></tr>
            </thead>
            <tbody>
              {teams.map((row) => (
                <tr key={row.id}>
                  <td>{row.rank}</td>
                  <td>{row.team.name}</td>
                  <td className="num">{row.points}</td>
                  <td className="num">{row.team.cash}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h2>Próximos GPs</h2>
          {nextGps.length === 0 ? (
            <p className="muted">Nenhum GP planejado. <Link href="/gps">Cadastre o calendário</Link>.</p>
          ) : (
            <table>
              <tbody>
                {nextGps.map((gp) => (
                  <tr key={gp.id}>
                    <td>{gp.order}</td>
                    <td><Link href={`/gps/${gp.id}`}>{gp.name}</Link></td>
                    <td className="muted">{gp.modality.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
      <section className="card">
        <h2>Classificação individual</h2>
        <table>
          <thead>
            <tr>
              <th>#</th><th>Carrinho</th><th>Equipe</th>
              <th className="num">Pontos</th><th className="num">Vitórias</th><th className="num">Pódios</th>
            </tr>
          </thead>
          <tbody>
            {cars.map((row) => (
              <tr key={row.id}>
                <td>{row.rank}</td>
                <td><Link href={`/carrinhos/${row.id}`}>{carLabel(row.car)}</Link></td>
                <td className="muted">{teamLabel(row.car, wildcardId)}</td>
                <td className="num">{row.points}</td>
                <td className="num">{row.wins}</td>
                <td className="num">{row.podiums}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
