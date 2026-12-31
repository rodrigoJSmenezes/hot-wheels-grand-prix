import Link from "next/link";
import { chooseWildcardAction, endWildcardMaintenanceAction, sendWildcardAction } from "@/app/actions";
import { ChatOverview } from "@/components/ChatOverview";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { INVESTMENT_COST, INVESTMENT_EFFICIENCY_GAIN } from "@/domain/rules";
import { carLabel } from "@/server/cars";
import { db } from "@/server/db";
import { getActiveSeason } from "@/server/gps";
import { wildcardPanel } from "@/server/wildcard";

export const dynamic = "force-dynamic";

export default async function OrganizerPage({
  searchParams,
}: {
  searchParams: Promise<{ erro?: string; ok?: string; revelar?: string }>;
}) {
  const params = await searchParams;
  const reveal = params.revelar === "1";
  const season = await getActiveSeason();
  const wildcard = await wildcardPanel(reveal);
  const unowned =
    !wildcard || wildcard.canChange
      ? await db.car.findMany({ where: { teamId: null, status: "DISPONIVEL" }, orderBy: { name: "asc" } })
      : [];

  return (
    <>
      <h1>Realizador</h1>
      <Flash {...params} />
      <ChatOverview />
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Wildcard da {season.name}</h2>
        {!wildcard ? (
          <p className="muted">Ainda não definido. Ele é sorteado ao fim do primeiro leilão da temporada, ou você escolhe abaixo.</p>
        ) : (
          <>
            <p>
              Carrinho:{" "}
              {wildcard.car ? (
                <strong><Link href={`/carrinhos/${wildcard.car.id}`}>{carLabel(wildcard.car)}</Link></strong>
              ) : (
                <strong>•••••••• (segredo)</strong>
              )}{" "}
              {!wildcard.revealed &&
                (reveal ? <Link href="/realizador">Ocultar</Link> : <Link href="/realizador?revelar=1" prefetch={false}>Revelar</Link>)}
            </p>
            <p>
              Saldo: <strong>{wildcard.balance} CR</strong>. Situação:{" "}
              {wildcard.status === "MANUTENCAO" ? <span className="badge maint">Em manutenção</span> : <span className="badge done">Disponível</span>}
            </p>
            {!wildcard.revealed && (
              <p className="muted">
                Vai junto, de graça, na primeira manutenção de uma escuderia nesta temporada. A partir daí, o nome aparece
                em todas as telas.
              </p>
            )}
            {wildcard.status === "MANUTENCAO" ? (
              <form action={endWildcardMaintenanceAction}>
                <SubmitButton pending="Encerrando…">Encerrar manutenção (+{INVESTMENT_EFFICIENCY_GAIN} de Eficiência)</SubmitButton>
              </form>
            ) : (
              wildcard.revealed &&
              (wildcard.send.ok ? (
                <form action={sendWildcardAction}>
                  <SubmitButton pending="Enviando…">Mandar para a manutenção por {INVESTMENT_COST} CR</SubmitButton>
                </form>
              ) : (
                <p className="muted">{wildcard.send.reason}</p>
              ))
            )}
            {wildcard.entries.length > 0 && (
              <table>
                <tbody>
                  {wildcard.entries.map((e) => (
                    <tr key={e.id}><td>{e.description}</td><td className="num">{e.amount} CR</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>
      {(!wildcard || wildcard.canChange) && (
        <section className="card">
          <h2 style={{ marginTop: 0 }}>{wildcard ? "Trocar o Wildcard" : "Escolher o Wildcard"}</h2>
          <p className="muted">
            Ele ganha CR a partir do próximo GP lançado. Depois desse lançamento, não dá mais para trocar. Até o fim da
            temporada, ele não vai a leilão nem entra numa escuderia.
          </p>
          <form action={chooseWildcardAction} className="inline">
            <label>
              Carrinho sem equipe
              <select name="carId" required defaultValue="">
                <option value="" disabled>Escolha…</option>
                {unowned.map((c) => (
                  <option key={c.id} value={c.id}>{carLabel(c)}</option>
                ))}
              </select>
            </label>
            <SubmitButton pending="Salvando…">Salvar em segredo</SubmitButton>
          </form>
        </section>
      )}
    </>
  );
}
