import Link from "next/link";
import { DEFAULT_PERSONALITY } from "@/agents/template";
import {
  createTeamAction,
  runAgentListingsAction,
  updateNewsContextAction,
  updateTeamAgentAction,
} from "@/app/actions";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { MAX_SQUAD, MIN_SQUAD } from "@/domain/rules";
import { seasonInProgress, STARTING_CASH } from "@/domain/seasons";
import { carLabel } from "@/server/cars";
import { db } from "@/server/db";
import { getActiveSeason } from "@/server/gps";
import { agentListingsOpen } from "@/server/seasons";

export const dynamic = "force-dynamic";

export default async function TeamsPage({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const flash = await searchParams;
  const season = await getActiveSeason();
  const [teams, unowned, concluded, listingsOpen] = await Promise.all([
    db.team.findMany({
      where: { status: { in: ["ATIVA", "AGUARDANDO"] } },
      include: {
        cars: { orderBy: [{ kind: "asc" }, { name: "asc" }] },
        transactions: { orderBy: { createdAt: "desc" }, take: 8 },
      },
      orderBy: [{ status: "asc" }, { name: "asc" }],
    }),
    db.car.count({ where: { teamId: null } }),
    db.gp.count({ where: { seasonId: season.id, status: "CONCLUIDO" } }),
    agentListingsOpen(),
  ]);
  const inProgress = seasonInProgress(concluded);

  return (
    <>
      <h1>Equipes</h1>
      <Flash {...flash} />
      <p className="muted">
        Elenco de {MIN_SQUAD} a {MAX_SQUAD} carrinhos por equipe após o leilão, contando o carro de F1. Carrinhos sem
        equipe: {unowned}.{" "}
        No reinício de cada temporada, a partir da segunda, o agente de cada escuderia decide quais carrinhos põe no
        leilão e por qual preço inicial.
      </p>
      {listingsOpen && (
        <section className="card">
          <form action={runAgentListingsAction} className="inline">
            <span className="muted">
              Os anúncios foram pedidos aos agentes ao encerrar a temporada. Pedir de novo substitui os anúncios atuais.
            </span>
            <SubmitButton pending="Os agentes estão decidindo…">Pedir anúncios aos agentes</SubmitButton>
          </form>
        </section>
      )}
      <div className="grid">
        {teams.map((team) => (
          <section className="card" key={team.id}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 style={{ margin: 0 }}>{team.name}</h2>
              <strong>{team.cash} CR</strong>
            </div>
            {team.status === "AGUARDANDO" && (
              <p><span className="badge maint">estreia na próxima temporada</span></p>
            )}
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
            <details>
              <summary>Contexto de Notícias{team.newsContext ? "" : " (vazio)"}</summary>
              <p className="muted" style={{ margin: "8px 0" }}>
                O que o agente entendeu das notícias e análises do <Link href="/noticias">Mural</Link>. Ele reescreve
                este texto a cada notícia lida e o consulta no leilão, no mercado e nos anúncios.
              </p>
              <form action={updateNewsContextAction.bind(null, team.id)} className="stack">
                <textarea
                  name="newsContext"
                  rows={8}
                  defaultValue={team.newsContext ?? ""}
                  placeholder="Vazio: o agente ainda não leu nenhuma notícia."
                />
                <button type="submit" className="secondary">Salvar contexto</button>
              </form>
            </details>
            {team.cars.length === 0 ? (
              <p className="muted">Sem carrinhos. A escuderia compra o elenco no leilão.</p>
            ) : (
              <table>
                <tbody>
                  {team.cars.map((car) => (
                    <tr key={car.id}>
                      <td><Link href={`/carrinhos/${car.id}`}>{carLabel(car)}</Link></td>
                      <td>
                        {car.kind === "F1" && <span className="badge f1">F1</span>}{" "}
                        {car.status === "MANUTENCAO" && <span className="badge maint">manutenção</span>}{" "}
                        {car.auctionAskPrice !== null && <span className="badge">no leilão por {car.auctionAskPrice} CR</span>}
                      </td>
                      <td className="num">Ef. {car.efficiency}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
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

      <section className="card">
        <h2 style={{ marginTop: 0 }}>Nova escuderia</h2>
        <p className="muted">
          Toda nova escuderia começa com {STARTING_CASH} CR. Para trazer de volta uma equipe histórica (como a Ferrari),
          cadastre-a com o mesmo nome: o app reativa a equipe e mantém o histórico dos carrinhos.{" "}
          {inProgress
            ? `A ${season.name} já está em andamento, então a escuderia criada agora só estreia na próxima temporada.`
            : `Nenhum GP da ${season.name} foi concluído, então a escuderia criada agora já disputa esta temporada.`}
        </p>
        <form action={createTeamAction} className="stack">
          <label>
            Nome da escuderia
            <input name="name" required />
          </label>
          <label>
            Piloto temático
            <input name="themeDriver" />
          </label>
          {[1, 2].map((n) => (
            <fieldset key={n} className="stack">
              <legend>{n === 1 ? "Carro de F1" : "Segundo carro de F1 (opcional)"}</legend>
              <label>
                Nome
                <input name={`f1CarName${n}`} placeholder={n === 1 ? "Vazio = sem carro de F1 por enquanto" : "Vazio = só um carro de F1"} />
              </label>
            </fieldset>
          ))}
          <label>
            Nome do agente
            <input name="agentName" />
          </label>
          <label>
            Personalidade do agente
            <textarea name="agentPersonality" rows={4} placeholder={`Vazio = personalidade do agente genérico: ${DEFAULT_PERSONALITY}`} />
          </label>
          <SubmitButton pending="Criando…">Criar escuderia</SubmitButton>
        </form>
      </section>
    </>
  );
}
