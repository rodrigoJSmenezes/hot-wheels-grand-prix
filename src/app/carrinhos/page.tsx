import Link from "next/link";
import { Flash } from "@/components/Flash";
import { teamLabel } from "@/domain/wildcard";
import { carLabel } from "@/server/cars";
import { db } from "@/server/db";
import { revealedWildcardCarId } from "@/server/wildcard";

export const dynamic = "force-dynamic";

export default async function CarsPage({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const params = await searchParams;
  const wildcardId = await revealedWildcardCarId();
  const cars = await db.car.findMany({ include: { team: true }, orderBy: [{ kind: "asc" }, { name: "asc" }] });
  return (
    <>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Carrinhos ({cars.length})</h1>
        <Link className="button" href="/carrinhos/novo">Novo carrinho</Link>
      </div>
      <Flash {...params} />
      <div className="card">
        <table>
          <thead>
            <tr>
              <th>Carrinho</th><th>Tipo</th><th>Equipe</th><th>Situação</th>
              <th className="num">Idade</th><th className="num">Eficiência</th>
              <th className="num">Preço inicial</th><th className="num">Valor atual</th>
            </tr>
          </thead>
          <tbody>
            {cars.map((car) => (
              <tr key={car.id}>
                <td><Link href={`/carrinhos/${car.id}`}>{carLabel(car)}</Link></td>
                <td>{car.kind === "F1" ? <span className="badge f1">F1</span> : "Mercado"}</td>
                <td className="muted">{teamLabel(car, wildcardId)}</td>
                <td>
                  {car.status === "MANUTENCAO" ? (
                    <span className="badge maint">Manutenção{car.maintenanceGpsRemaining > 0 && ` (${car.maintenanceGpsRemaining} GP)`}</span>
                  ) : (
                    "Disponível"
                  )}
                </td>
                <td className="num">{car.age ?? "—"}</td>
                <td className="num">{car.efficiency}</td>
                <td className="num">{car.initialPrice}</td>
                <td className="num">{car.currentValue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
