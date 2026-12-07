import Link from "next/link";
import { DEFAULT_PERSONALITY } from "@/agents/template";
import { updateTeamAgentAction } from "@/app/actions";
import { Flash } from "@/components/Flash";
import { MAX_SQUAD, MIN_SQUAD } from "@/domain/rules";
import { carLabel } from "@/server/cars";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function TeamsPage({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const flash = await searchParams;
  const teams = await db.team.findMany({
    where: { status: "ATIVA" },
    include: {
      cars: { orderBy: [{ kind: "asc" }, { name: "asc" }] },
      transactions: { orderBy: { createdAt: "desc" }, take: 8 },
    },
    orderBy: { name: "asc" },
  });
  const unowned = await db.car.count({ where: { teamId: null } });
  return (
    <>
      <h1>Equipes</h1>
      <Flash {...flash} />
      <p className="muted">
        Elenco de {MIN_SQUAD} a {MAX_SQUAD} carrinhos por equipe após o leilão, contando o carro de F1. Carrinhos sem
        equipe: {unowned}.
      </p>
      <div className="grid">
        {teams.map((team) => (
          <section className="card" key={team.id}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 style={{ margin: 0 }}>{team.name}</h2>
              <strong>{team.cash} CR</strong>
            </div>
            {team.themeDriver && <p className="muted">Piloto temático: {team.themeDriver}</p>}
            <details>
              <summary>Agente: {team.agentName ?? "agente genérico"}</summary>
              <form action={updateTeamAgentAction.bind(null, team.id)} className="stack" style={{ marginTop: 8 }}>
                <label>
                  Nome do agente
                  <input name="agentName" defaultValue={team.agentName ?? ""} />
                </label>
                <label>
                  Personalidade do agente
                  <textarea
                    name="agentPersonality"
                    rows={5}
                    defaultValue={team.agentPersonality ?? ""}
                    placeholder={`Vazio = personalidade do agente genérico: ${DEFAULT_PERSONALITY}`}
                  />
                </label>
                <button type="submit">Salvar agente</button>
              </form>
            </details>
            <table>
              <tbody>
                {team.cars.map((car) => (
                  <tr key={car.id}>
                    <td><Link href={`/carrinhos/${car.id}`}>{carLabel(car)}</Link></td>
                    <td>
                      {car.kind === "F1" && <span className="badge f1">F1</span>}{" "}
                      {car.status === "MANUTENCAO" && <span className="badge maint">manutenção</span>}
                    </td>
                    <td className="num">Ef. {car.efficiency}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {team.transactions.length > 0 && (
              <>
                <h2>Últimas transações</h2>
                <table>
                  <tbody>
                    {team.transactions.map((t) => (
                      <tr key={t.id}>
                        <td className="muted">{t.description}</td>
                        <td className="num">{t.amount > 0 ? `+${t.amount}` : t.amount} CR</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
