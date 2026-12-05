export function Flash({ erro, ok }: { erro?: string; ok?: string }) {
  if (erro) return <div className="alert error">{erro}</div>;
  if (ok) return <div className="alert ok">{ok}</div>;
  return null;
}
