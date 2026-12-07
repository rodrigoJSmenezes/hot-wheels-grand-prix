import Link from "next/link";
import { agentBackend } from "@/agents";
import { TRANSFER_RULES } from "@/agents/template";
import {
  closeWindowAction,
  confirmProposalAction,
  nextCycleAction,
  openWindowAction,
  rejectProposalAction,
  runProposalsAction,
  runResponsesAction,
} from "@/app/actions";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { KIND_LABEL, MAX_CYCLES, WINDOW_EVERY_GPS, type ProposalKind } from "@/domain/transfers";
import { carLabel } from "@/server/cars";
import { db } from "@/server/db";
import { describeProposal, windowStatus } from "@/server/transfers";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = {
  PENDENTE: "aguardando resposta",
  ACEITA: "aguardando confirmação",
  RECUSADA: "recusada",
  CONFIRMADA: "confirmada",
  REJEITADA: "rejeitada pelo organizador",
  EXPIRADA: "expirada",
  INVALIDA: "inválida",
};

const PHASE: Record<string, string> = {
  PROPOSTAS: "rodada de propostas",
  RESPOSTAS: "rodada de respostas",
  CONFIRMACAO: "confirmação do organizador",
};

export default async function MarketPage({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const flash = await searchParams;
  const status = await windowStatus();
  const [teams, cars] = await Promise.all([
    db.team.findMany({ where: { status: "ATIVA" }, include: { _count: { select: { cars: true } } }, orderBy: { name: "asc" } }),
    db.car.findMany(),
  ]);
  const teamName = (id: number) => teams.find((t) => t.id === id)?.name ?? `#${id}`;
  const carById = new Map(cars.map((c) => [c.id, c]));
  const carName = (id: number) => (carById.has(id) ? carLabel(carById.get(id)!) : "?");
  const window = status.open;
  const proposals = window
    ? await db.transferProposal.findMany({ where: { windowId: window.id }, orderBy: [{ cycle: "desc" }, { id: "asc" }] })
    : [];
  const backend = agentBackend();

  const rules = (
    <details className="card">
      <summary>Regras da janela que os agentes recebem</summary>
      <pre className="prompt">{TRANSFER_RULES}</pre>
    </details>
  );

  return (
    <>
      <h1>Mercado</h1>
      <Flash {...flash} />
      <div className="grid">
        {teams.map((t) => (
          <div className="card" key={t.id} style={{ marginBottom: 0 }}>
            <strong>{t.name}</strong> <span className="muted">· {t._count.cars} carrinhos</span>
            <div className="num">{t.cash} CR</div>
          </div>
        ))}
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        {!window ? (
          <>
            <h2 style={{ marginTop: 0 }}>Janela de transferências fechada</h2>
            <p className="muted">
              {status.concluded} GP(s) concluído(s). A janela abre a cada {WINDOW_EVERY_GPS} GPs concluídos, com até{" "}
              {MAX_CYCLES} ciclos de propostas e respostas dos agentes.
            </p>
            {status.due !== null ? (
              <form action={openWindowAction}>
                <SubmitButton pending="Abrindo…">Abrir janela após o {status.due}.º GP</SubmitButton>
              </form>
            ) : (
              <p>A próxima janela abre depois do {(Math.floor(status.concluded / WINDOW_EVERY_GPS) + 1) * WINDOW_EVERY_GPS}.º GP concluído.</p>
            )}
          </>
        ) : (
          <>
            <h2 style={{ marginTop: 0 }}>
              {window.name}: ciclo {window.cycle} de {MAX_CYCLES}, {PHASE[window.phase]}
            </h2>
            <div className="row">
              {window.phase === "PROPOSTAS" && (
                <form action={runProposalsAction.bind(null, window.id)}>
                  <SubmitButton pending="Agentes preparando propostas…">Disparar rodada de propostas</SubmitButton>
                </form>
              )}
              {window.phase === "RESPOSTAS" && (
                <form action={runResponsesAction.bind(null, window.id)}>
                  <SubmitButton pending="Agentes respondendo…">Disparar rodada de respostas</SubmitButton>
                </form>
              )}
              {window.phase === "CONFIRMACAO" && window.cycle < MAX_CYCLES && (
                <form action={nextCycleAction.bind(null, window.id)}>
                  <button type="submit">Ir para o ciclo {window.cycle + 1}</button>
                </form>
              )}
              <form action={closeWindowAction.bind(null, window.id)}>
                <button type="submit" className="secondary">Fechar janela</button>
              </form>
            </div>
            <p className="muted">
              Motor dos agentes: {backend.label}. Propostas aceitas e não confirmadas expiram ao mudar de ciclo ou fechar a
              janela.
            </p>
          </>
        )}
      </section>

      {window && (
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Propostas</h2>
          {proposals.length === 0 ? (
            <p className="muted">Nenhuma proposta ainda.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Ciclo</th>
                  <th>Proposta</th>
                  <th>Situação</th>
                  <th>Mensagens</th>
                </tr>
              </thead>
              <tbody>
                {proposals.map((p) => (
                  <tr key={p.id}>
                    <td>{p.cycle}</td>
                    <td>
                      <span className="badge">{KIND_LABEL[p.kind as ProposalKind] ?? p.kind}</span>{" "}
                      {describeProposal(p, teamName, carName)}
                    </td>
                    <td>
                      <span className={`badge ${p.status === "CONFIRMADA" ? "done" : ""}`}>{STATUS[p.status]}</span>
                      {p.status === "ACEITA" && (
                        <div className="row" style={{ marginTop: 6 }}>
                          <form action={confirmProposalAction.bind(null, p.id)}>
                            <button type="submit">Confirmar</button>
                          </form>
                          <form action={rejectProposalAction.bind(null, p.id)}>
                            <button type="submit" className="secondary">Rejeitar</button>
                          </form>
                        </div>
                      )}
                    </td>
                    <td>
                      {p.reasoning && <div>{teamName(p.proposerId)}: {p.reasoning}</div>}
                      {p.responseReasoning && p.counterpartyId !== null && (
                        <div>
                          {teamName(p.counterpartyId)}: {p.responseReasoning}
                        </div>
                      )}
                      {p.notes && <div className="muted">Regras: {p.notes}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {status.windows.filter((w) => w.status === "FECHADA").length > 0 && (
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Janelas anteriores</h2>
          <ul>
            {status.windows
              .filter((w) => w.status === "FECHADA")
              .map((w) => (
                <li key={w.id}>{w.name}</li>
              ))}
          </ul>
          <p className="muted">
            As operações confirmadas aparecem nas transações das <Link href="/equipes">Equipes</Link> e no histórico de
            cada carrinho.
          </p>
        </section>
      )}
      {rules}
    </>
  );
}
