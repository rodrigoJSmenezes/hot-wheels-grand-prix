import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Hot Wheels Grand Prix",
  description: "Gestão do campeonato Hot Wheels Grand Prix",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <header className="top">
          <strong>Hot Wheels Grand Prix</strong>
          <nav>
            <Link href="/">Classificação</Link>
            <Link href="/carrinhos">Carrinhos</Link>
            <Link href="/gps">GPs</Link>
            <Link href="/equipes">Equipes</Link>
            <Link href="/leilao">Leilão</Link>
            <Link href="/mercado">Mercado</Link>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
