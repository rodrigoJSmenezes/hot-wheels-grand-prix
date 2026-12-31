import Link from "next/link";
import { notFound } from "next/navigation";
import { investAction, updateCarAction } from "@/app/actions";
import { CarForm } from "@/components/CarForm";
import { Flash } from "@/components/Flash";
import { INVESTMENT_COST } from "@/domain/rules";
import { teamLabel } from "@/domain/wildcard";
import { carLabel } from "@/server/cars";
import { db } from "@/server/db";
import { getActiveSeason } from "@/server/gps";
import { individualStandings } from "@/server/standings";
import { revealedWildcardCarId } from "@/server/wildcard";

export const dynamic = "force-dynamic";

const FIELD_LABELS: Record<string, string> = {
  cadastro: "Cadastro",
  name: "Nome",
  color: "Cor",
  age: "Idade",
  lastRestoration: "Última restauração",
  efficiency: "Eficiência",
  currentValue: "Valor atual",
  teamId: "Equipe",
  status: "Situação",
  personality: "Personalidade",
};

export default async function CarPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ erro?: string; ok?: string }>;
}) {
  const id = Number((await params).id);
  const flash = await searchParams;
  const car = await db.car.findUnique({
    where: { id },
    include: {
      team: true,
      changes: { orderBy: { createdAt: "desc" } },
      results: { include: { gp: { include: { modality: true } } }, orderBy: { gp: { order: "asc" } } },
      historicTeams: true,
      historicSeasons: true,
    },
  });
  if (!car) notFound();
  const label = teamLabel(car, await revealedWildcardCarId());
  const [teams, season] = await Promise.all([
    db.team.findMany({ orderBy: { name: "asc" } }),
    getActiveSeason(),
  ]);
  const standing = (await individualStandings(season.id)).find((r) => r.id === id);
  const teamName = new Map(teams.map((t) => [String(t.id), t.name]));
  const showValue = (field: string, value: string | null) =>
    value === null ? "—" : field === "teamId" ? (teamName.get(value) ?? value) : value;

  return (
    <>
      <p><Link href="/carrinhos">← Carrinhos</Link></p>
      <h1>{carLabel(car)}</h1>
      <Flash {...flash} />
      <div className="row" style={{ marginBottom: 16 }}>
        {car.kind === "F1" && <span className="badge f1">F1</span>}
        <span className="badge">{label}</span>
        {car.status === "MANUTENCAO" ? (
          <span className="badge maint">Em manutenção{car.maintenanceGpsRemaining > 0 && `: volta em ${car.maintenanceGpsRemaining} GP`}</span>
        ) : (
          <span className="badge done">Disponível</span>
        )}
        <span className="badge">Posição atual: {standing ? `${standing.rank}º (${standing.points} pts)` : "—"}</span>
        <span className="badge">Eficiência {car.efficiency}</span>
      </div>

      <div className="grid">
        <section className="card">
          <h2>Atributos</h2>
          <CarForm action={updateCarAction.bind(null, car.id)} teams={teams.filter((t) => t.status === "ATIVA")} car={car} unownedLabel={car.team ? undefined : label} submitLabel="Salvar" />
        </section>
        <div>
          {car.team && car.status === "DISPONIVEL" && (
            <section className="card">
              <h2>Investimento</h2>
              <p className="muted">
                Custa {INVESTMENT_COST} CR da {car.team.name} (caixa: {car.team.cash} CR). O carrinho fica em manutenção nos
                próximos 2 GPs e volta com +10 de Eficiência. A equipe precisa manter 4 carrinhos disponíveis.
              </p>
              <form action={investAction.bind(null, car.id)}>
                <button type="submit">Investir {INVESTMENT_COST} CR</button>
              </form>
            </section>
          )}
          <section className="card">
            <h2>Resultados na temporada</h2>
            {car.results.length === 0 ? (
              <p className="muted">Ainda sem resultados.</p>
            ) : (
              <table>
                <tbody>
                  {car.results.map((r) => (
                    <tr key={r.id}>
                      <td><Link href={`/gps/${r.gpId}`}>{r.gp.name}</Link></td>
                      <td className="muted">{r.gp.modality.name}</td>
                      <td className="num">{r.position ? `${r.position}º` : "—"}</td>
                      <td className="num">{r.points} pts</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          {(car.historicSeasons.length > 0 || car.historicTeams.length > 0) && (
            <section className="card">
              <h2>Histórico</h2>
              <ul>
                {car.historicSeasons.map((h) => (
                  <li key={h.id}>
                    {h.season}: {h.position ? `${h.position}º lugar, ` : ""}{h.points} pts{h.title ? ` (${h.title})` : ""}
                  </li>
                ))}
                {car.historicTeams.map((h) => (
                  <li key={h.id}>{h.season}: {h.teamName}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      <section className="card">
        <h2>Mudanças de atributos</h2>
        <table>
          <thead>
            <tr><th>Data</th><th>Atributo</th><th>De</th><th>Para</th><th>Motivo</th></tr>
          </thead>
          <tbody>
            {car.changes.map((c) => (
              <tr key={c.id}>
                <td className="muted">{c.createdAt.toLocaleString("pt-BR")}</td>
                <td>{FIELD_LABELS[c.field] ?? c.field}</td>
                <td>{showValue(c.field, c.oldValue)}</td>
                <td>{showValue(c.field, c.newValue)}</td>
                <td className="muted">{c.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
