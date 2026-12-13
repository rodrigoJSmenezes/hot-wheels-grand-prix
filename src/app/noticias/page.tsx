import {
  addAnalysisAction,
  createNewsAction,
  deleteAnalysisAction,
  deleteNewsAction,
  publishNewsAction,
  rereadNewsAction,
  updateNewsAction,
} from "@/app/actions";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

const when = (d: Date) => d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

function Text({ children }: { children: string }) {
  return <p style={{ whiteSpace: "pre-wrap", margin: "8px 0" }}>{children}</p>;
}

function AnalysisForm({ newsId, published }: { newsId: number; published: boolean }) {
  return (
    <details style={{ marginTop: 12 }}>
      <summary>Adicionar análise de especialista</summary>
      <form action={addAnalysisAction.bind(null, newsId)} className="stack" style={{ marginTop: 8 }}>
        <label>
          Especialista
          <input name="expert" required />
        </label>
        <label>
          Análise
          <textarea name="body" rows={5} required />
        </label>
        {published ? (
          <SubmitButton pending="Publicando; os agentes estão relendo a notícia…">Publicar análise</SubmitButton>
        ) : (
          <SubmitButton pending="Salvando…">Adicionar ao rascunho</SubmitButton>
        )}
        {published && <span className="muted">A notícia já está no Mural: a análise entra na hora e todos os agentes leem de novo.</span>}
      </form>
    </details>
  );
}

export default async function NewsPage({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const flash = await searchParams;
  const [news, teamCount] = await Promise.all([
    db.news.findMany({
      include: {
        analyses: { orderBy: { id: "asc" } },
        comments: { include: { team: true }, orderBy: { id: "asc" } },
        readings: { include: { team: true }, orderBy: { readAt: "asc" } },
      },
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
    }),
    db.team.count({ where: { status: { in: ["ATIVA", "AGUARDANDO"] } } }),
  ]);
  const drafts = news.filter((n) => n.status === "RASCUNHO");
  const published = news.filter((n) => n.status === "PUBLICADA");

  return (
    <>
      <h1>Mural de Notícias</h1>
      <Flash {...flash} />
      <p className="muted">
        Só o organizador cadastra notícias. Ao divulgar uma notícia, todos os agentes são obrigados a ler a notícia e as
        análises de especialistas e registram o que entenderam no Contexto de Notícias da escuderia (tela Equipes), que
        consultam no leilão e no mercado. Comentar é opcional, e um comentário pode ser blefe para confundir as rivais.
      </p>

      <section className="card">
        <h2 style={{ marginTop: 0 }}>Nova notícia</h2>
        <form action={createNewsAction} className="stack">
          <label>
            Título
            <input name="title" required />
          </label>
          <label>
            Texto
            <textarea name="body" rows={6} required />
          </label>
          <SubmitButton pending="Salvando…">Salvar rascunho</SubmitButton>
        </form>
      </section>

      {drafts.length > 0 && <h2>Rascunhos</h2>}
      {drafts.map((n) => (
        <section className="card" key={n.id}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong>{n.title}</strong>
            <span className="badge maint">rascunho</span>
          </div>
          <Text>{n.body}</Text>
          {n.analyses.map((a) => (
            <div key={a.id} className="row" style={{ alignItems: "start", borderTop: "1px solid var(--line)", paddingTop: 8 }}>
              <div style={{ flex: 1 }}>
                <strong>Análise de {a.expert}</strong>
                <Text>{a.body}</Text>
              </div>
              <form action={deleteAnalysisAction.bind(null, a.id)}>
                <button type="submit" className="secondary">Remover</button>
              </form>
            </div>
          ))}
          <AnalysisForm newsId={n.id} published={false} />
          <details style={{ marginTop: 12 }}>
            <summary>Editar notícia</summary>
            <form action={updateNewsAction.bind(null, n.id)} className="stack" style={{ marginTop: 8 }}>
              <label>
                Título
                <input name="title" defaultValue={n.title} required />
              </label>
              <label>
                Texto
                <textarea name="body" rows={6} defaultValue={n.body} required />
              </label>
              <button type="submit">Salvar</button>
            </form>
          </details>
          <div className="row" style={{ marginTop: 12 }}>
            <form action={publishNewsAction.bind(null, n.id)}>
              <SubmitButton pending="Divulgando; os agentes estão lendo…">Divulgar no Mural</SubmitButton>
            </form>
            <form action={deleteNewsAction.bind(null, n.id)}>
              <button type="submit" className="secondary">Excluir rascunho</button>
            </form>
          </div>
        </section>
      ))}

      <h2>Notícias divulgadas</h2>
      {published.length === 0 && <p className="muted">Nenhuma notícia divulgada ainda.</p>}
      {published.map((n) => {
        const upToDate = n.readings.filter((r) => r.analysesRead >= n.analyses.length).length;
        return (
          <section className="card" key={n.id}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 style={{ margin: 0 }}>{n.title}</h2>
              <span className="muted">{n.publishedAt && when(n.publishedAt)}</span>
            </div>
            <Text>{n.body}</Text>

            {n.analyses.length > 0 && (
              <>
                <h2>Análises de especialistas</h2>
                {n.analyses.map((a) => (
                  <blockquote key={a.id} style={{ margin: "8px 0", paddingLeft: 12, borderLeft: "3px solid var(--accent)" }}>
                    <strong>{a.expert}</strong>
                    <Text>{a.body}</Text>
                  </blockquote>
                ))}
              </>
            )}

            <h2>Comentários das equipes</h2>
            {n.comments.length === 0 ? (
              <p className="muted">Nenhuma equipe comentou.</p>
            ) : (
              <table>
                <tbody>
                  {n.comments.map((c) => (
                    <tr key={c.id}>
                      <td style={{ width: 160 }}><strong>{c.team.name}</strong></td>
                      <td>{c.body}</td>
                      <td className="muted num">{when(c.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <AnalysisForm newsId={n.id} published />

            <details style={{ marginTop: 12 }}>
              <summary>
                Leitura dos agentes: {upToDate} de {teamCount} escuderias leram a versão atual
              </summary>
              <p className="muted">Avaliação interna de cada agente (as rivais não veem).</p>
              <table>
                <tbody>
                  {n.readings.map((r) => (
                    <tr key={r.id}>
                      <td style={{ width: 160 }}>
                        <strong>{r.team.name}</strong>
                        {r.analysesRead < n.analyses.length && <div><span className="badge maint">falta a análise nova</span></div>}
                      </td>
                      <td>{r.evaluation}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {upToDate < teamCount && (
                <form action={rereadNewsAction.bind(null, n.id)} style={{ marginTop: 8 }}>
                  <SubmitButton pending="Os agentes estão lendo…">Pedir leitura aos agentes que faltam</SubmitButton>
                </form>
              )}
            </details>
          </section>
        );
      })}
    </>
  );
}
