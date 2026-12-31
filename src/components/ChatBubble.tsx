/** Uma mensagem do chat. As do Realizador e dos carrinhos ficam à direita. */
export function ChatBubble({ who, when, mine, tag, children }: { who: string; when: Date; mine: boolean; tag?: string | null; children: React.ReactNode }) {
  return (
    <div className={`bubble${mine ? " mine" : ""}`}>
      <div className="muted" style={{ fontSize: 12 }}>
        <strong>{who}</strong> · {when.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}{" "}
        {tag && <span className="badge">{tag}</span>}
      </div>
      <div style={{ whiteSpace: "pre-wrap" }}>{children}</div>
    </div>
  );
}
