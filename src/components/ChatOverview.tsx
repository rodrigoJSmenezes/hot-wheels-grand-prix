import Link from "next/link";
import { carryExchangeAction, hearTeamsAction, refuseExchangeAction, reviewTrustAction } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { INITIAL_TRUST, offHoursBlock } from "@/domain/chat";
import { chatTeams, pendingQuestions, questionsLeftOf, trustStatus } from "@/server/chat";
import { db } from "@/server/db";

/** Parte da aba Realizador que cuida do chat com as Escuderias. */
export async function ChatOverview() {
  const [teams, pending, trust, reviews, exchanges, auctionOpen, windowOpen] = await Promise.all([
    chatTeams(),
    pendingQuestions(),
    trustStatus(),
    db.trustReview.findMany({ orderBy: { id: "asc" } }),
    db.infoExchange.findMany({ where: { status: "PENDENTE" }, orderBy: { id: "asc" } }),
    db.auction.count({ where: { status: "ABERTO" } }),
    db.transferWindow.count({ where: { status: "ABERTA" } }),
  ]);
  const left = new Map(await Promise.all(teams.map(async (t) => [t.id, await questionsLeftOf(t.id)] as const)));
  const name = (id: number) => teams.find((t) => t.id === id)?.name ?? `#${id}`;
  const block = offHoursBlock({ teamStatus: "ATIVA", auctionOpen: auctionOpen > 0, windowOpen: windowOpen > 0 });

  return (
    <section className="card">
      <h2 style={{ marginTop: 0 }}>Chat com as Escuderias</h2>
      <div className="row">
        <form action={hearTeamsAction}>
          <SubmitButton pending="As escuderias estão pensando…">Ouvir as Escuderias</SubmitButton>
        </form>
        <Link className="button secondary" href="/realizador/coletiva">Abrir a Coletiva</Link>
        <Link className="button secondary" href="/quadro">Quadro de Observações</Link>
      </div>
      <p className="muted">
        Elas atualizam o Quadro e a Química, fazem perguntas e podem propor trocas de informações.{" "}
        {block ? `Negociação fora de hora indisponível: ${block}` : "Cada uma também pode fazer 1 proposta de negociação, que fecha na hora se a outra aceitar."}
      </p>
      <table>
        <thead>
          <tr><th>Escuderia</th><th className="num">Sem resposta</th><th className="num">Perguntas restantes</th><th className="num">Confiança</th></tr>
        </thead>
        <tbody>
          {teams.map((t) => {
            const waiting = pending.filter((q) => q.teamId === t.id).length;
            return (
              <tr key={t.id}>
                <td>
                  <Link href={`/realizador/chat/${t.id}`}><strong>{t.name}</strong></Link>{" "}
                  {t.status === "AGUARDANDO" && <span className="badge">estreia na próxima temporada</span>}
                </td>
                <td className="num">{waiting > 0 ? <span className="badge maint">{waiting}</span> : 0}</td>
                <td className="num">{left.get(t.id)}</td>
                <td className="num">{reviews.filter((r) => r.teamId === t.id).at(-1)?.score ?? INITIAL_TRUST}/10</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {trust && trust.missing > 0 && (
        <form action={reviewTrustAction.bind(null, trust.gp.id)} className="inline" style={{ marginTop: 12 }}>
          <span className="muted">{trust.missing} escuderia(s) ainda não reviram a Confiança depois do {trust.gp.name}.</span>
          <SubmitButton className="secondary" pending="Revendo…">Pedir revisão</SubmitButton>
        </form>
      )}
      {exchanges.length > 0 && <h2>Trocas de informações para levar</h2>}
      {exchanges.map((e) => (
        <div key={e.id} style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}>
          <strong>{name(e.requesterId)}</strong> quer trocar com a <strong>{name(e.targetId)}</strong>.
          <div>Oferece, sobre {e.offerTopic}: {e.offerInfo}</div>
          <div>Quer saber: {e.want}</div>
          <p className="muted">A {name(e.targetId)} vê só o assunto. A informação é entregue se ela aceitar.</p>
          <div className="row">
            <form action={carryExchangeAction.bind(null, e.id)}>
              <SubmitButton pending="Levando a proposta…">Levar a proposta</SubmitButton>
            </form>
            <form action={refuseExchangeAction.bind(null, e.id)}>
              <SubmitButton className="secondary" pending="Salvando…">Não levar</SubmitButton>
            </form>
          </div>
        </div>
      ))}
    </section>
  );
}
