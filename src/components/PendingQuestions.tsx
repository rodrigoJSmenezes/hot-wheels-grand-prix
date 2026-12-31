import Link from "next/link";
import { pendingQuestions } from "@/server/chat";

/** Aviso antes do leilão e do mercado. Não trava nada. */
export async function PendingQuestions() {
  const count = (await pendingQuestions()).length;
  if (count === 0) return null;
  return (
    <p className="alert" style={{ border: "1px solid var(--warn)" }}>
      {count} pergunta(s) das escuderias sem resposta. Você pode responder antes, na aba <Link href="/realizador">Realizador</Link>.
    </p>
  );
}
