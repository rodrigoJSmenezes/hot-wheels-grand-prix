import Link from "next/link";
import {
  closeSeasonAction,
  createCircuitAction,
  createGpAction,
  createModalityAction,
  deleteModalityAction,
  updateModalityAction,
} from "@/app/actions";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { STARTING_CASH } from "@/domain/seasons";
import { db } from "@/server/db";
import { getActiveSeason } from "@/server/gps";

export const dynamic = "force-dynamic";

export default async function GpsPage({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const flash = await searchParams;
  const season = await getActiveSeason();
  const [gps, modalities, circuits, gpsWithResults] = await Promise.all([
    db.gp.findMany({
      where: { seasonId: season.id },
      include: { modality: true, circuit: true },
      orderBy: { order: "asc" },
    }),
    db.modality.findMany({ orderBy: { name: "asc" } }),
    db.circuit.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { gps: true } } } }),
    db.gp.findMany({
      where: { OR: [{ results: { some: {} } }, { teamResults: { some: {} } }] },
      select: { modalityId: true },
    }),
  ]);
  const lockedModalities = new Set(gpsWithResults.map((g) => g.modalityId));

  return (
    <>
      <h1>GPs da {season.name}</h1>
      <Flash {...flash} />
      <section className="card">
        <h2>Calendário</h2>
        {gps.length === 0 ? (
          <p className="muted">Nenhum GP cadastrado ainda.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Ordem</th><th>GP</th><th>Circuito</th><th>Modalidade</th><th>Data</th><th>Situação</th></tr>
            </thead>
            <tbody>
              {gps.map((gp) => (
                <tr key={gp.id}>
                  <td>{gp.order}</td>
                  <td><Link href={`/gps/${gp.id}`}>{gp.name}</Link></td>
                  <td>{gp.circuit?.name ?? <span className="muted">—</span>}</td>
                  <td>{gp.modality.name} <span className="muted">({gp.modality.format === "EQUIPE" ? "por equipe" : "individual"})</span></td>
                  <td className="muted">{gp.date ? gp.date.toISOString().slice(0, 10) : "—"}</td>
                  <td>{gp.status === "CONCLUIDO" ? <span className="badge done">Concluído</span> : <span className="badge">Planejado</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h2>Novo GP</h2>
        <form action={createGpAction} className="stack">
          <label>Nome<input name="name" required placeholder="GP de Interlagos" /></label>
          <div className="row">
            <label>
              Circuito
              <select name="circuitId" defaultValue="">
                <option value="">Sem circuito</option>
                {circuits.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <label>
              Modalidade
              <select name="modalityId" required>
                {modalities.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="row">
            <label>Ordem<input name="order" type="number" min={1} placeholder={String(gps.length + 1)} /></label>
            <label>Data<input name="date" type="date" /></label>
          </div>
          <div><button type="submit">Cadastrar GP</button></div>
        </form>
      </section>

      <div className="grid">
        <section className="card">
          <h2>Modalidades</h2>
          <p className="muted">Editar e excluir só é possível enquanto nenhum GP da modalidade tiver resultado lançado.</p>
          <table>
            <tbody>
              {modalities.map((m) => {
                const locked = lockedModalities.has(m.id);
                return (
                  <tr key={m.id}>
                    <td>
                      <form action={updateModalityAction.bind(null, m.id)} className="inline">
                        <input name="name" required defaultValue={m.name} disabled={locked} aria-label="Nome" />
                        <select name="format" defaultValue={m.format} disabled={locked} aria-label="Formato">
                          <option value="INDIVIDUAL">Individual</option>
                          <option value="EQUIPE">Por equipe</option>
                        </select>
                        {!locked && <button type="submit" className="secondary">Salvar</button>}
                      </form>
                    </td>
                    <td className="num">
                      {locked ? (
                        <span className="muted">com resultados</span>
                      ) : (
                        <form action={deleteModalityAction.bind(null, m.id)}>
                          <button type="submit" className="secondary">Excluir</button>
                        </form>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <form action={createModalityAction} className="inline" style={{ marginTop: 12 }}>
            <label>Nova modalidade<input name="name" required /></label>
            <label>
              Formato
              <select name="format">
                <option value="INDIVIDUAL">Individual</option>
                <option value="EQUIPE">Por equipe</option>
              </select>
            </label>
            <button type="submit" className="secondary">Adicionar</button>
          </form>
        </section>

        <section className="card">
          <h2>Circuitos</h2>
          {circuits.length === 0 ? (
            <p className="muted">Nenhum circuito cadastrado ainda.</p>
          ) : (
            <table>
              <tbody>
                {circuits.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td className="num muted">{c._count.gps} GP{c._count.gps === 1 ? "" : "s"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <form action={createCircuitAction} className="inline" style={{ marginTop: 12 }}>
            <label>Novo circuito<input name="name" required /></label>
            <button type="submit" className="secondary">Adicionar</button>
          </form>
        </section>
      </div>

      <section className="card">
        <h2 style={{ marginTop: 0 }}>Encerrar a {season.name}</h2>
        <p className="muted">
          Fecha a temporada e abre a próxima. Cada escuderia mantém os seus carrinhos, mas o caixa de todas volta a{" "}
          {STARTING_CASH} CR. Em seguida, os 3 primeiros em construtores recebem 300, 200 e 100 CR, as escuderias que
          aguardavam estreiam e os agentes decidem quais carrinhos põem no leilão (isso pode levar alguns minutos). Feche antes o leilão e a janela de transferências que estiverem
          abertos.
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
