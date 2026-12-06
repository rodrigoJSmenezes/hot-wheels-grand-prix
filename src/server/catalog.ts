import { db } from "./db";

/** Uma modalidade só pode ser editada ou excluída enquanto nenhum GP dela tiver resultado lançado. */
export async function modalityHasResults(modalityId: number) {
  const count = await db.gpResult.count({ where: { gp: { modalityId } } });
  const teamCount = await db.gpTeamResult.count({ where: { gp: { modalityId } } });
  return count + teamCount > 0;
}

export async function updateModality(id: number, name: string, format: "INDIVIDUAL" | "EQUIPE") {
  if (await modalityHasResults(id)) {
    throw new Error("Esta modalidade já tem resultado de GP vinculado e não pode ser editada.");
  }
  await db.modality.update({ where: { id }, data: { name, format } });
}

export async function deleteModality(id: number) {
  if (await modalityHasResults(id)) {
    throw new Error("Esta modalidade já tem resultado de GP vinculado e não pode ser excluída.");
  }
  const planned = await db.gp.findMany({ where: { modalityId: id }, select: { name: true } });
  if (planned.length > 0) {
    throw new Error(
      `Esta modalidade está em GPs planejados (${planned.map((g) => g.name).join(", ")}). Troque a modalidade deles antes de excluir.`,
    );
  }
  await db.modality.delete({ where: { id } });
}
