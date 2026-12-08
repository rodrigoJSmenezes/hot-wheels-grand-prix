import Link from "next/link";
import { DEFAULT_PERSONALITY } from "@/agents/template";
import {
  closeSeasonAction,
  createTeamAction,
  listCarAction,
  unlistCarAction,
  updateTeamAgentAction,
} from "@/app/actions";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { lotStartPrice } from "@/domain/auction";
import { MAX_SQUAD, MIN_SQUAD } from "@/domain/rules";
import { seasonInProgress, STARTING_CASH } from "@/domain/seasons";
import { getOpenAuction } from "@/server/auction";
import { carLabel } from "@/server/cars";
import { db } from "@/server/db";
import { getActiveSeason } from "@/server/gps";

export const dynamic = "force-dynamic";

export default async function TeamsPage({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const flash = await searchParams;
  const season = await getActiveSeason();
  const [teams, unowned, concluded, openAuction] = await Promise.all([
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
    getOpenAuction(),
  ]);
  const inProgress = seasonInProgress(concluded);
  const canList = !inProgress && !openAuction;

  return (
    <>
      <h1>Equipes</h1>
      <Flash {...flash} />
      <p className="muted">
        Elenco de {MIN_SQUAD} a {MAX_SQUAD} carrinhos por equipe após o leilão, contando o carro de F1. Carrinhos sem
        equipe: {unowned}.{" "}
        {canList
          ? "Começo de temporada: cada escuderia pode pôr carrinhos seus no próximo leilão, com o preço inicial que escolher."
          : inProgress
            ? "A temporada já está em andamento: anúncios para leilão só no começo da próxima."
            : "Há um leilão em andamento: os anúncios voltam quando ele terminar."}
      </p>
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
                      {canList && team.status === "ATIVA" && (
                        <td>
                          {car.kind === "F1" ? null : car.auctionAskPrice !== null ? (
                            <form action={unlistCarAction.bind(null, car.id)} className="inline">
                              <button type="submit" className="secondary">Retirar do leilão</button>
                            </form>
                          ) : (
                            <details>
                              <summary>Pôr em leilão</summary>
                              <form action={listCarAction.bind(null, car.id)} className="inline">
                                <label>
                                  Preço inicial (CR)
                                  <input name="askPrice" type="number" min={1} step={1} defaultValue={lotStartPrice(car)} required />
                                </label>
                                <button type="submit">Anunciar</button>
                              </form>
                            </details>
                          )}
                        </td>
                      )}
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
          Toda nova escuderia começa com {STARTING_CASH} CR.{" "}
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
          <label>
            Carro de F1 (nome)
            <input name="f1CarName" placeholder="Vazio = sem carro de F1 por enquanto" />
          </label>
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

      <section className="card">
        <h2 style={{ marginTop: 0 }}>Encerrar a {season.name}</h2>
        <p className="muted">
          Fecha a temporada e abre a próxima. Cada escuderia mantém os seus carrinhos, mas o caixa de todas volta a{" "}
          {STARTING_CASH} CR. As escuderias que aguardavam estreiam. Feche antes o leilão e a janela de transferências
          que estiverem abertos.
        </p>
        <form action={closeSeasonAction} className="stack">
          <label>
            Nome da nova temporada
            <input name="name" required placeholder="Temporada 2027" />
          </label>
          <label>
            <input type="checkbox" name="confirm" /> Confirmo que quero encerrar a {season.name}. Isso não pode ser
            desfeito pelo app.
          </label>
          <SubmitButton pending="Encerrando…">Encerrar temporada</SubmitButton>
        </form>
      </section>
    </>
  );
}
