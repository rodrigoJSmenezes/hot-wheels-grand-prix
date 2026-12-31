import Link from "next/link";
import { notFound } from "next/navigation";
import { answerQuestionAction, askPermissionAction, retryReplyAction, sendMessageAction, waivePermissionAction } from "@/app/actions";
import { ChatBubble } from "@/components/ChatBubble";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { ANSWERABLE_KINDS, answerBlock, INITIAL_TRUST } from "@/domain/chat";
import { describeProposal } from "@/domain/transfers";
import { carLabel } from "@/server/cars";
import { chatTeams, questionsLeftOf, unansweredByTeam } from "@/server/chat";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

const PERMISSION: Record<string, string> = {
  PENDENTE: "esperando resposta",
  LIBERADA: "pode contar",
  PARCIAL: "pode contar só uma parte",
  NEGADA: "não deixou contar",
  DISPENSADA: "dispensada por você",
};
const DEAL: Record<string, string> = { CONCLUIDA: "concluída", RECUSADA: "recusada", INVALIDA: "inválida" };

export default async function TeamChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ erro?: string; ok?: string }>;
}) {
  const teamId = Number((await params).id);
  const teams = await chatTeams();
  const team = teams.find((t) => t.id === teamId);
  if (!team) notFound();
  const [flash, messages, permissions, cars, watch, chemistry, trust, deals, left, unanswered, allTeams] = await Promise.all([
    searchParams,
    db.chatMessage.findMany({ where: { room: "TEAM", teamId }, orderBy: { id: "asc" } }),
    db.permissionRequest.findMany(),
    db.car.findMany(),
    db.watchEntry.findMany({ where: { teamId }, orderBy: { id: "asc" } }),
    db.chemistry.findMany({ where: { teamId }, orderBy: { score: "desc" } }),
    db.trustReview.findMany({ where: { teamId }, orderBy: { id: "desc" } }),
    db.offHoursDeal.findMany({ where: { proposerId: teamId }, orderBy: { id: "desc" } }),
    questionsLeftOf(teamId),
    unansweredByTeam(teamId),
    db.team.findMany(),
  ]);
  const teamName = (id: number) => allTeams.find((t) => t.id === id)?.name ?? `#${id}`;
  const carName = (id: number | null) => {
    const car = cars.find((c) => c.id === id);
    return car ? carLabel(car) : "?";
  };
  const tagOf = (m: (typeof messages)[number]) => {
    const car = m.carId ? carName(m.carId) : null;
    const asked = m.author !== "ESCUDERIA" && m.replyToId ? messages.find((q) => q.id === m.replyToId) : undefined;
    if (asked) return `em resposta a "${asked.body.slice(0, 50)}${asked.body.length > 50 ? "…" : ""}"`;
    if (m.kind === "ENTREVISTA") return `entrevista com ${car}`;
    if (m.kind === "CHECAGEM") return `é verdade? ${car}`;
    if (m.kind === "PERGUNTA") return car ? `pergunta sobre ${car}` : "pergunta";
    return m.kind === "TROCA" ? "troca de informações" : null;
  };

  return (
    <>
      <p><Link href="/realizador">← Realizador</Link></p>
      <h1>Chat privado: {team.name}</h1>
      <Flash {...flash} />
      <p className="muted">
        As rivais não leem esta conversa. Perguntas restantes: {left}. Confiança nos seus conselhos: {trust[0]?.score ?? INITIAL_TRUST}/10.
      </p>

      {messages.length === 0 && <p className="muted">Nenhuma mensagem ainda.</p>}
      {messages.map((m) => {
        const open = m.author === "ESCUDERIA" && ANSWERABLE_KINDS.includes(m.kind) && !m.answered;
        const permission = permissions.find((p) => p.questionId === m.id);
        const block = answerBlock(m.aboutTeamId, permission?.status ?? null);
        const undecided = !permission || permission.status === "PENDENTE";
        return (
          <div key={m.id} id={`m${m.id}`}>
            <ChatBubble
              who={m.author === "ESCUDERIA" ? team.name : m.author === "CARRINHO" ? carName(m.carId) : "Realizador"}
              when={m.createdAt}
              mine={m.author !== "ESCUDERIA"}
              tag={tagOf(m)}
            >
              {m.body}
            </ChatBubble>
            {permission && (
              <p className="muted">
                Permissão da {teamName(permission.targetTeamId)}: {PERMISSION[permission.status]}.{permission.answer && ` "${permission.answer}"`}
              </p>
            )}
            {open && (
              <section className="card">
                {block ? (
                  <p>Esta pergunta envolve a {teamName(m.aboutTeamId!)}. Peça a permissão dela antes de responder.</p>
                ) : (
                  <form action={answerQuestionAction.bind(null, teamId, m.id)} className="stack">
                    <label>
                      {m.kind === "ENTREVISTA" ? `Responder na voz do ${carName(m.carId)}` : "Responder"}
                      <textarea name="body" rows={3} required />
                    </label>
                    <SubmitButton pending={`A ${team.name} está lendo…`}>Responder</SubmitButton>
                  </form>
                )}
                {undecided && m.kind !== "CHECAGEM" && (
                  <details style={{ marginTop: 12 }} open={block !== null}>
                    <summary>Pedir permissão a outra escuderia</summary>
                    <form action={askPermissionAction.bind(null, teamId, m.id)} className="stack" style={{ marginTop: 8 }}>
                      <label>
                        Escuderia envolvida
                        <select name="targetTeamId" required defaultValue={m.aboutTeamId ?? ""}>
                          <option value="" disabled>Escolha…</option>
                          {teams.filter((t) => t.id !== teamId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                      </label>
                      <label>
                        O que ela vai ler (não diga quem perguntou)
                        <textarea name="body" rows={3} required defaultValue={m.body} />
                      </label>
                      <SubmitButton pending="Pedindo permissão…">Pedir permissão</SubmitButton>
                    </form>
                    {block && (
                      <form action={waivePermissionAction.bind(null, teamId, m.id)} style={{ marginTop: 8 }}>
                        <SubmitButton className="secondary" pending="Salvando…">É só sobre carrinhos: não precisa</SubmitButton>
                      </form>
                    )}
                  </details>
                )}
              </section>
            )}
          </div>
        );
      })}

      {unanswered && (
        <form action={retryReplyAction.bind(null, teamId)} className="inline" style={{ marginBottom: 12 }}>
          <span className="muted">A {team.name} ainda não respondeu à sua última mensagem.</span>
          <SubmitButton className="secondary" pending="Esperando a resposta…">Pedir a resposta de novo</SubmitButton>
        </form>
      )}
      <section className="card">
        <form action={sendMessageAction.bind(null, teamId)} className="stack">
          <label>
            Mensagem para a {team.name}
            <textarea name="body" rows={3} required />
          </label>
          <SubmitButton pending={`A ${team.name} está respondendo…`}>Enviar</SubmitButton>
        </form>
      </section>

      <h2>Só você vê</h2>
      <div className="grid">
        <section className="card">
          <strong>Observados e motivo real</strong>
          {watch.length === 0 && <p className="muted">Nenhum carrinho observado.</p>}
          {watch.map((w) => (
            <p key={w.id}>
              <Link href={`/carrinhos/${w.carId}`}>{carName(w.carId)}</Link> {w.bluff && <span className="badge maint">blefe</span>}
              <br />No Quadro: {w.publicReason ?? "sem motivo"}
              <br />De verdade: {w.realReason || "não disse"}
            </p>
          ))}
        </section>
        <section className="card">
          <strong>Confiança</strong>
          {trust.length === 0 && <p className="muted">Começa em {INITIAL_TRUST} e é revista depois de cada GP.</p>}
          {trust.map((t) => <p key={t.id}>{t.score}/10: {t.reason}</p>)}
        </section>
      </div>
      <details className="card">
        <summary>Química com os carrinhos ({chemistry.length} notas)</summary>
        <table>
          <tbody>
            {chemistry.map((c) => (
              <tr key={c.id}><td><Link href={`/carrinhos/${c.carId}`}>{carName(c.carId)}</Link></td><td className="num">{c.score}/10</td><td>{c.reason}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
      {deals.length > 0 && (
        <details className="card">
          <summary>Propostas fora de hora desta escuderia ({deals.length})</summary>
          {deals.map((d) => (
            <p key={d.id}>
              {describeProposal(d, teamName, carName)} <span className="badge">{DEAL[d.status]}</span>
              <br />Motivo público: {d.publicReason ?? "nenhum"}
              <br />Motivo real: {d.realReason ?? "não disse"}
              {d.responseReasoning && <><br />Resposta: {d.responseReasoning}</>}
              {d.notes && <><br /><span className="muted">{d.notes}</span></>}
            </p>
          ))}
        </details>
      )}
    </>
  );
}
