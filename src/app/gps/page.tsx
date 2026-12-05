import Link from "next/link";
import { createGpAction, createModalityAction } from "@/app/actions";
import { Flash } from "@/components/Flash";
import { db } from "@/server/db";
import { getActiveSeason } from "@/server/gps";

export const dynamic = "force-dynamic";

export default async function GpsPage({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const flash = await searchParams;
  const season = await getActiveSeason();
  const [gps, modalities] = await Promise.all([
    db.gp.findMany({ where: { seasonId: season.id }, include: { modality: true }, orderBy: { order: "asc" } }),
    db.modality.findMany({ orderBy: { name: "asc" } }),
  ]);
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
              <tr><th>Ordem</th><th>GP</th><th>Modalidade</th><th>Data</th><th>Situação</th></tr>
            </thead>
            <tbody>
              {gps.map((gp) => (
                <tr key={gp.id}>
                  <td>{gp.order}</td>
                  <td><Link href={`/gps/${gp.id}`}>{gp.name}</Link></td>
                  <td>{gp.modality.name} <span className="muted">({gp.modality.format === "EQUIPE" ? "por equipe" : "individual"})</span></td>
                  <td className="muted">{gp.date ? gp.date.toISOString().slice(0, 10) : "—"}</td>
                  <td>{gp.status === "CONCLUIDO" ? <span className="badge done">Concluído</span> : <span className="badge">Planejado</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <div className="grid">
        <section className="card">
          <h2>Novo GP</h2>
          <form action={createGpAction} className="stack">
            <label>Nome<input name="name" required placeholder="GP de Interlagos" /></label>
            <label>
              Modalidade
              <select name="modalityId" required>
                {modalities.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </label>
            <div className="row">
              <label>Ordem<input name="order" type="number" min={1} placeholder={String(gps.length + 1)} /></label>
              <label>Data<input name="date" type="date" /></label>
            </div>
            <div><button type="submit">Cadastrar GP</button></div>
          </form>
        </section>
        <section className="card">
          <h2>Modalidades</h2>
          <table>
            <tbody>
              {modalities.map((m) => (
                <tr key={m.id}>
                  <td>{m.name}</td>
                  <td className="muted">{m.format === "EQUIPE" ? "por equipe (só as 4 primeiras pontuam)" : "individual"}</td>
                </tr>
              ))}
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
      </div>
    </>
  );
}
