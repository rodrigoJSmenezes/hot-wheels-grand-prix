import { createCarAction } from "@/app/actions";
import { CarForm } from "@/components/CarForm";
import { Flash } from "@/components/Flash";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function NewCarPage({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  const params = await searchParams;
  const teams = await db.team.findMany({ where: { status: "ATIVA" }, orderBy: { name: "asc" } });
  return (
    <>
      <h1>Novo carrinho</h1>
      <Flash {...params} />
      <div className="card">
        <CarForm action={createCarAction} teams={teams} submitLabel="Cadastrar" />
      </div>
    </>
  );
}
