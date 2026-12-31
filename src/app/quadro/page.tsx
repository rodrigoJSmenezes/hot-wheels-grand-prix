import Link from "next/link";
import { MAX_WATCHED } from "@/domain/chat";
import { describeProposal } from "@/domain/transfers";
import { carLabel } from "@/server/cars";
import { chatTeams } from "@/server/chat";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

/** Painel público: aqui nunca entram o motivo real nem o aviso de blefe. */
export default async function BoardPage() {
  const [teams, allTeams, cars, watch, deals] = await Promise.all([
    chatTeams(),
    db.team.findMany(),
    db.car.findMany(),
    db.watchEntry.findMany({ select: { id: true, teamId: true, carId: true, publicReason: true }, orderBy: { id: "asc" } }),
    db.offHoursDeal.findMany({
      where: { status: "CONCLUIDA" },
      select: { id: true, kind: true, proposerId: true, counterpartyId: true, offeredCarId: true, requestedCarId: true, cash: true, publicReason: true, createdAt: true },
      orderBy: { id: "desc" },
    }),
  ]);
  const teamName = (id: number) => allTeams.find((t) => t.id === id)?.name ?? `#${id}`;
  const carName = (id: number) => {
    const car = cars.find((c) => c.id === id);
    return car ? carLabel(car) : `#${id}`;
  };
  return (
    <>
      <h1>Quadro de Observações</h1>
      <p className="muted">
        Cada escuderia lista até {MAX_WATCHED} carrinhos que observa. O interesse e o motivo podem ser mentira, para confundir as rivais.
      </p>
      <div className="grid">
        {teams.map((t) => {
          const mine = watch.filter((w) => w.teamId === t.id);
          return (
            <section className="card" key={t.id} style={{ marginBottom: 0 }}>
              <strong>{t.name}</strong>
              {mine.length === 0 && <p className="muted">Não observa ninguém.</p>}
              {mine.map((w) => (
                <p key={w.id}>
                  <Link href={`/carrinhos/${w.carId}`}>{carName(w.carId)}</Link>
                  <br /><span className="muted">{w.publicReason ?? "Sem motivo declarado."}</span>
                </p>
              ))}
            </section>
          );
        })}
      </div>
      <h2>Negociações fora de hora</h2>
      {deals.length === 0 && <p className="muted">Nenhuma até agora.</p>}
      {deals.map((d) => (
        <section className="card" key={d.id}>
          <strong>{describeProposal(d, teamName, carName)}</strong> <span className="muted">· {d.createdAt.toLocaleDateString("pt-BR")}</span>
          <div className="muted">Motivo declarado: {d.publicReason ?? "nenhum"}</div>
        </section>
      ))}
    </>
  );
}
