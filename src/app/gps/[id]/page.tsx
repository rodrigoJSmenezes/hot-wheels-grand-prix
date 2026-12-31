import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteGpAction, drawAction, individualResultAction, teamResultAction, updateGpAction } from "@/app/actions";
import { Flash } from "@/components/Flash";
import { individualPoints, individualPrize, TEAM_MODALITY_POINTS } from "@/domain/rules";
import { teamLabel } from "@/domain/wildcard";
import { carLabel } from "@/server/cars";
import { db } from "@/server/db";
import { individualParticipants } from "@/server/gps";
import { revealedWildcardCarId } from "@/server/wildcard";

export const dynamic = "force-dynamic";

export default async function GpPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ erro?: string; ok?: string }>;
}) {
  const id = Number((await params).id);
  const flash = await searchParams;
  const gp = await db.gp.findUnique({
    where: { id },
    include: {
      modality: true,
      circuit: true,
      results: { include: { car: true } },
      teamResults: true,
      draws: { orderBy: [{ round: "asc" }, { id: "asc" }] },
    },
  });
  if (!gp) notFound();
  const [modalities, circuits, teams] = await Promise.all([
    db.modality.findMany({ orderBy: { name: "asc" } }),
    db.circuit.findMany({ orderBy: { name: "asc" } }),
    db.team.findMany({ where: { status: "ATIVA" }, orderBy: { name: "asc" } }),
  ]);
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const wildcardId = await revealedWildcardCarId(gp.seasonId);
  const done = gp.status === "CONCLUIDO";
  const drawnCars = new Map(
    (await db.car.findMany({ where: { id: { in: gp.draws.map((d) => d.carId) } } })).map((c) => [c.id, c]),
  );
  const prizes = await db.transaction.findMany({ where: { gpId: id, type: "PREMIO_GP" }, include: { team: true } });

  return (
    <>
      <p><Link href="/gps">← GPs</Link></p>
      <h1>{gp.name}</h1>
      <Flash {...flash} />
      <div className="row" style={{ marginBottom: 16 }}>
        {gp.circuit && <span className="badge">{gp.circuit.name}</span>}
        <span className="badge">{gp.modality.name}</span>
        <span className="badge">{gp.modality.format === "EQUIPE" ? "Por equipe" : "Individual"}</span>
        {done ? <span className="badge done">Concluído</span> : <span className="badge">Planejado</span>}
      </div>

      {gp.modality.format === "INDIVIDUAL" ? (
        <IndividualEntry gpId={id} wildcardId={wildcardId} done={done} results={gp.results} />
      ) : (
        <TeamEntry
          gpId={id}
          done={done}
          teams={teams}
          teamResults={gp.teamResults}
          draws={gp.draws.map((d) => ({ ...d, car: drawnCars.get(d.carId)! }))}
          teamName={teamName}
        />
      )}

      {done && (
        <div className="grid">
          <section className="card">
            <h2>Pontos do GP</h2>
            <table>
              <thead>
                <tr><th>Carrinho</th><th>Equipe</th><th className="num">Posição</th><th className="num">Pontos</th></tr>
              </thead>
              <tbody>
                {[...gp.results]
                  .sort((a, b) => b.points - a.points || (a.position ?? 99) - (b.position ?? 99))
                  .map((r) => (
                    <tr key={r.id}>
                      <td><Link href={`/carrinhos/${r.carId}`}>{carLabel(r.car)}</Link></td>
                      <td className="muted">
                        {r.ownerTeamId ? teamName.get(r.ownerTeamId) : r.playedForTeamId ? `sorteado: ${teamName.get(r.playedForTeamId)}` : teamLabel({ id: r.carId }, wildcardId)}
                      </td>
                      <td className="num">{r.position ? `${r.position}º` : "—"}</td>
                      <td className="num">{r.points}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
          <section className="card">
            <h2>Prêmios pagos</h2>
            {prizes.length === 0 ? (
              <p className="muted">Nenhuma equipe recebeu prêmio.</p>
            ) : (
              <table>
                <tbody>
                  {prizes.sort((a, b) => b.amount - a.amount).map((t) => (
                    <tr key={t.id}><td>{t.team.name}</td><td className="num">{t.amount} CR</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}

      <section className="card">
        <h2>Dados do GP</h2>
        <form action={updateGpAction.bind(null, id)} className="stack">
          <label>Nome<input name="name" required defaultValue={gp.name} /></label>
          <label>
            Circuito
            <select name="circuitId" defaultValue={gp.circuitId ?? ""}>
              <option value="">Sem circuito</option>
              {circuits.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
          <label>
            Modalidade
            <select name="modalityId" defaultValue={gp.modalityId} disabled={done}>
              {modalities.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
            {done && <input type="hidden" name="modalityId" value={gp.modalityId} />}
          </label>
          <div className="row">
            <label>Ordem<input name="order" type="number" min={1} defaultValue={gp.order} /></label>
            <label>Data<input name="date" type="date" defaultValue={gp.date ? gp.date.toISOString().slice(0, 10) : ""} /></label>
          </div>
          <div className="row">
            <button type="submit" className="secondary">Salvar dados</button>
          </div>
        </form>
        {!done && (
          <form action={deleteGpAction.bind(null, id)} style={{ marginTop: 12 }}>
            <button type="submit" className="secondary">Excluir GP</button>
          </form>
        )}
      </section>
    </>
  );
}

async function IndividualEntry({
  gpId,
  wildcardId,
  done,
  results,
}: {
  gpId: number;
  wildcardId: number | null;
  done: boolean;
  results: { carId: number; position: number | null }[];
}) {
  const participants = await individualParticipants(gpId);
  const previous = new Map(results.map((r) => [r.carId, r.position]));
  const n = participants.length;
  return (
    <section className="card">
      <h2>{done ? "Corrigir resultado" : "Lançar resultado"}</h2>
      <p className="muted">
        {n} carrinhos disponíveis participam (os que estão em manutenção ficam de fora). Pontuação: o 1º faz{" "}
        {individualPoints(1, Math.max(n, 1))} pontos, caindo 1 por posição; a equipe dona recebe 5 vezes os pontos em CR ({individualPrize(1, Math.max(n, 1))} CR para o 1º, caindo 5 por posição).
        {done && " Uma correção recalcula pontos e prêmios."}
      </p>
      <form action={individualResultAction.bind(null, gpId)}>
        <table>
          <thead>
            <tr><th>Carrinho</th><th>Equipe</th><th className="num">Posição</th></tr>
          </thead>
          <tbody>
            {participants.map((car) => (
              <tr key={car.id}>
                <td>{carLabel(car)}</td>
                <td className="muted">{teamLabel(car, wildcardId)}</td>
                <td className="num">
                  <input className="pos" name={`pos-${car.id}`} type="number" min={1} max={n} required defaultValue={previous.get(car.id) ?? ""} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p><button type="submit">{done ? "Salvar correção" : "Lançar resultado"}</button></p>
      </form>
    </section>
  );
}

function TeamEntry({
  gpId,
  done,
  teams,
  teamResults,
  draws,
  teamName,
}: {
  gpId: number;
  done: boolean;
  teams: { id: number; name: string }[];
  teamResults: { teamId: number; position: number }[];
  draws: { carId: number; teamId: number; round: number; car: { name: string; color: string | null } }[];
  teamName: Map<number, string>;
}) {
  const byPosition = new Map(teamResults.map((r) => [r.position, r.teamId]));
  return (
    <div className="grid">
      <section className="card">
        <h2>Sorteio dos carrinhos sem equipe</h2>
        <p className="muted">
          Cada rodada dá no máximo um carrinho por equipe; se sobrarem carrinhos, nova rodada com todas. Eles pontuam pela
          equipe, mas não geram CR.
        </p>
        {draws.length > 0 ? (
          <table>
            <tbody>
              {draws.map((d) => (
                <tr key={d.carId}>
                  <td>{carLabel(d.car)}</td>
                  <td>{teamName.get(d.teamId)}</td>
                  <td className="muted">rodada {d.round}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">Sorteio ainda não feito.</p>
        )}
        {!done && (
          <form action={drawAction.bind(null, gpId)}>
            <button type="submit" className="secondary">{draws.length ? "Refazer sorteio" : "Sortear"}</button>
          </form>
        )}
      </section>
      <section className="card">
        <h2>{done ? "Corrigir resultado" : "Lançar resultado"}</h2>
        <p className="muted">
          Só as 4 primeiras equipes pontuam: {TEAM_MODALITY_POINTS.join(", ")} pontos por carrinho do elenco (inclusive em
          manutenção) e o mesmo valor em CR por carrinho que a equipe possui.
        </p>
        <form action={teamResultAction.bind(null, gpId)} className="stack">
          {[1, 2, 3, 4].map((position) => (
            <label key={position}>
              {position}ª colocada
              <select name={`team-${position}`} defaultValue={byPosition.get(position) ?? ""}>
                <option value="">—</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </label>
          ))}
          <div><button type="submit">{done ? "Salvar correção" : "Lançar resultado"}</button></div>
        </form>
      </section>
    </div>
  );
}
