import Link from "next/link";
import { agentBackend } from "@/agents";
import { buildSystemPrompt } from "@/agents/template";
import {
  closeAuctionAction,
  confirmSaleAction,
  decideTieAction,
  reauctionAction,
  redoLotAction,
  runNextLotAction,
  startAuctionAction,
} from "@/app/actions";
import { PendingQuestions } from "@/components/PendingQuestions";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { carsForNextAuction, getOpenAuction, teamsNeedingCars } from "@/server/auction";
import { carLabel } from "@/server/cars";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = {
  PENDENTE: "pendente",
  DESEMPATE: "aguardando desempate",
  AGUARDANDO_CONFIRMACAO: "aguardando confirmação",
  VENDIDO: "vendido",
  SEM_VENDA: "sem venda",
};

export default async function AuctionPage({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const flash = await searchParams;
  const auction = await getOpenAuction();
  const teams = await db.team.findMany({ where: { status: "ATIVA" }, orderBy: { name: "asc" } });
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const backend = agentBackend();

  const template = (
    <details className="card">
      <summary>Template do agente genérico</summary>
      <p className="muted">
        Todo agente de escuderia usa este prompt. Só mudam o nome da escuderia, o nome do agente e a personalidade,
        editáveis em <Link href="/equipes">Equipes</Link>. Motor atual: {backend.label}.
      </p>
      <pre className="prompt">{buildSystemPrompt({ teamName: "{escuderia}", agentName: "{agente}", personality: null, newsContext: "{Contexto de Notícias da escuderia}" })}</pre>
    </details>
  );

  if (!auction) {
    const [cars, past] = await Promise.all([
      carsForNextAuction(),
      db.auction.findMany({ where: { status: "ENCERRADO" }, orderBy: { id: "desc" }, include: { lots: true } }),
    ]);
    return (
      <>
        <h1>Leilão</h1>
        <Flash {...flash} />
        <PendingQuestions />
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Iniciar leilão</h2>
          <p className="muted">
            {cars.filter((c) => c.sellerTeamId === null).length} carrinho(s) sem equipe e{" "}
            {cars.filter((c) => c.sellerTeamId !== null).length} anunciado(s) pelas escuderias vão a leilão, um por vez,
            do mais caro ao mais barato. Cada escuderia tem um agente que decide o lance seguindo as regras e a própria
            personalidade. Os anúncios são decididos pelos agentes no reinício de cada temporada (veja <Link href="/equipes">Equipes</Link>).
          </p>
          <form action={startAuctionAction} className="inline">
            <label>
              Nome
              <input name="name" placeholder="Leilão inicial" />
            </label>
            <SubmitButton pending="Iniciando…">Iniciar leilão</SubmitButton>
          </form>
          {cars.length > 0 && (
            <p className="muted">
              Ordem:{" "}
              {cars
                .map((c) => `${c.name} (${c.startPrice} CR${c.car.team ? `, ${c.car.team.name}` : ""})`)
                .join(", ")}
            </p>
          )}
        </section>
        {past.length > 0 && (
          <section className="card">
            <h2 style={{ marginTop: 0 }}>Leilões encerrados</h2>
            <ul>
              {past.map((a) => (
                <li key={a.id}>
                  {a.name}: {a.lots.filter((l) => l.status === "VENDIDO").length} vendido(s) de {a.lots.length} lote(s)
                </li>
              ))}
            </ul>
          </section>
        )}
        {template}
      </>
    );
  }

  const lots = await db.auctionLot.findMany({
    where: { auctionId: auction.id },
    include: { car: true, bids: true, tieVotes: true },
    orderBy: { order: "asc" },
  });
  const current = lots.find((l) => l.status === "AGUARDANDO_CONFIRMACAO" || l.status === "DESEMPATE");
  const next = lots.find((l) => l.status === "PENDENTE");
  const needing = await teamsNeedingCars();
  const unsold = lots.some((l) => l.status === "SEM_VENDA" && l.car.teamId === null);

  return (
    <>
      <h1>{auction.name}</h1>
      <Flash {...flash} />
        <PendingQuestions />
      <div className="grid">
        {teams.map((t) => (
          <div className="card" key={t.id} style={{ marginBottom: 0 }}>
            <strong>{t.name}</strong> <span className="muted">· {t.agentName ?? "agente genérico"}</span>
            <div className="num">{t.cash} CR</div>
          </div>
        ))}
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        {current ? (
          <>
            <h2 style={{ marginTop: 0 }}>
              Lote {current.order}: {carLabel(current.car)}
            </h2>
            <Bids lot={current} teamName={teamName} />
            {current.status === "DESEMPATE" ? (
              <form action={decideTieAction.bind(null, current.id)} className="inline">
                <label>
                  Empate também na votação. Vencedor:
                  <select name="teamId" required>
                    <option value="">Escolha</option>
                    {current.bids
                      .filter((b) => b.amount === current.price)
                      .map((b) => (
                        <option key={b.teamId} value={b.teamId}>
                          {teamName.get(b.teamId)}
                        </option>
                      ))}
                  </select>
                </label>
                <button type="submit">Decidir</button>
              </form>
            ) : (
              <div className="row">
                <p style={{ margin: 0 }}>
                  Vencedor: <strong>{teamName.get(current.winnerTeamId!)}</strong> por <strong>{current.price} CR</strong>.
                </p>
                <form action={confirmSaleAction.bind(null, current.id)}>
                  <button type="submit">Confirmar venda</button>
                </form>
              </div>
            )}
            <form action={redoLotAction.bind(null, current.id)} style={{ marginTop: 8 }}>
              <button type="submit" className="secondary">Descartar lances e refazer o lote</button>
            </form>
          </>
        ) : next ? (
          <>
            <h2 style={{ marginTop: 0 }}>
              Próximo lote ({next.order} de {lots.length}): {carLabel(next.car)}
            </h2>
            <p className="muted">
              Preço inicial {next.startPrice} CR · eficiência {next.car.efficiency} · idade {next.car.age ?? "?"}
            </p>
            {next.car.personality && <p className="muted">Personalidade: {next.car.personality}</p>}
            <form action={runNextLotAction.bind(null, auction.id)}>
              <SubmitButton pending="Agentes decidindo os lances…">Abrir lote</SubmitButton>
            </form>
            <p className="muted">Motor dos agentes: {backend.label}. Cada lote pode levar até alguns minutos.</p>
          </>
        ) : (
          <>
            <h2 style={{ marginTop: 0 }}>Todos os lotes foram apurados</h2>
            {needing.length > 0 && (
              <p>
                Abaixo do mínimo: {needing.map((t) => `${t.name} (${t._count.cars})`).join(", ")}.
                {unsold ? " Os não vendidos podem voltar a leilão." : " Não há carrinhos não vendidos."}
              </p>
            )}
            <div className="row">
              {needing.length > 0 && unsold && (
                <form action={reauctionAction.bind(null, auction.id)}>
                  <button type="submit">Re-leiloar não vendidos</button>
                </form>
              )}
              <form action={closeAuctionAction.bind(null, auction.id)}>
                <button type="submit" className="secondary">Encerrar leilão</button>
              </form>
            </div>
          </>
        )}
      </section>

      <section className="card">
        <h2 style={{ marginTop: 0 }}>Lotes</h2>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Carrinho</th>
              <th className="num">Preço inicial</th>
              <th>Situação</th>
              <th>Resultado</th>
            </tr>
          </thead>
          <tbody>
            {lots.map((l) => (
              <tr key={l.id}>
                <td>{l.order}</td>
                <td>
                  <Link href={`/carrinhos/${l.carId}`}>{carLabel(l.car)}</Link>
                  {l.sellerTeamId !== null && <span className="muted"> · anunciado pela {teamName.get(l.sellerTeamId)}</span>}
                </td>
                <td className="num">{l.startPrice} CR</td>
                <td>
                  <span className={`badge ${l.status === "VENDIDO" ? "done" : ""}`}>{STATUS[l.status]}</span>
                </td>
                <td>
                  {l.status === "VENDIDO" && `${teamName.get(l.winnerTeamId!)} · ${l.price} CR`}
                  {l.bids.length > 0 && l.status !== "PENDENTE" && l.id !== current?.id && (
                    <details>
                      <summary className="muted">lances</summary>
                      <Bids lot={l} teamName={teamName} />
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {template}
    </>
  );
}

type LotWithBids = Awaited<ReturnType<typeof db.auctionLot.findMany<{ include: { bids: true; tieVotes: true } }>>>[number];

function Bids({ lot, teamName }: { lot: LotWithBids; teamName: Map<number, string> }) {
  return (
    <>
      <table>
        <thead>
          <tr>
            <th>Escuderia</th>
            <th className="num">Lance</th>
            <th>Justificativa</th>
          </tr>
        </thead>
        <tbody>
          {[...lot.bids]
            .sort((a, b) => (b.amount ?? -1) - (a.amount ?? -1))
            .map((b) => (
              <tr key={b.id}>
                <td>{teamName.get(b.teamId)}</td>
                <td className="num">{b.amount === null ? (b.exempt ? "isenta" : "abstenção") : `${b.amount} CR`}</td>
                <td>
                  {b.reasoning}
                  {b.source === "AUTOMATICO" && <span className="badge"> automático</span>}
                  {b.notes && <div className="muted">Recusados: {b.notes}</div>}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
      {lot.tieVotes.length > 0 && (
        <>
          <h2>Votos de desempate</h2>
          <ul>
            {lot.tieVotes.map((v) => (
              <li key={v.id}>
                {teamName.get(v.voterTeamId)} votou em {teamName.get(v.choiceTeamId)}: {v.reasoning}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
