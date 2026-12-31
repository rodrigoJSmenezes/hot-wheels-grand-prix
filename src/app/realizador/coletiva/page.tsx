import Link from "next/link";
import { retryGroupAction, sendGroupMessageAction } from "@/app/actions";
import { ChatBubble } from "@/components/ChatBubble";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { chatTeams } from "@/server/chat";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function GroupChatPage({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const [flash, teams, all, messages] = await Promise.all([
    searchParams,
    chatTeams(),
    db.team.findMany(),
    db.chatMessage.findMany({ where: { room: "GROUP" }, orderBy: { id: "asc" } }),
  ]);
  const name = (id: number | null) => (id === null ? "Realizador" : (all.find((t) => t.id === id)?.name ?? `#${id}`));
  const last = messages.filter((m) => m.teamId === null).at(-1);
  const missing = last ? teams.filter((t) => !messages.some((m) => m.replyToId === last.id && m.teamId === t.id)) : [];

  return (
    <>
      <p><Link href="/realizador">← Realizador</Link></p>
      <h1>Coletiva</h1>
      <Flash {...flash} />
      <p className="muted">Todas as escuderias leem esta conversa e respondem: {teams.map((t) => t.name).join(", ")}.</p>
      {messages.length === 0 && <p className="muted">Nenhuma mensagem ainda.</p>}
      {messages.map((m) => (
        <ChatBubble key={m.id} who={name(m.teamId)} when={m.createdAt} mine={m.teamId === null}>{m.body}</ChatBubble>
      ))}
      {missing.length > 0 && (
        <form action={retryGroupAction} className="inline" style={{ marginBottom: 12 }}>
          <span className="muted">Sem resposta: {missing.map((t) => t.name).join(", ")}.</span>
          <SubmitButton className="secondary" pending="Esperando as respostas…">Pedir a resposta de novo</SubmitButton>
        </form>
      )}
      <section className="card">
        <form action={sendGroupMessageAction} className="stack">
          <label>
            Mensagem para todas
            <textarea name="body" rows={3} required />
          </label>
          <SubmitButton pending="As escuderias estão respondendo…">Enviar na Coletiva</SubmitButton>
        </form>
      </section>
    </>
  );
}
