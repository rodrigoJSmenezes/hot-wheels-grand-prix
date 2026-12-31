import type { Car, Team } from "@prisma/client";

interface Props {
  action: (form: FormData) => Promise<void>;
  teams: Team[];
  car?: Car;
  submitLabel: string;
  /** Nome da opção sem escuderia ("Wildcard", quando já revelado). */
  unownedLabel?: string;
}

const date = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "");

export function CarForm({ action, teams, car, submitLabel, unownedLabel = "Sem equipe" }: Props) {
  return (
    <form action={action} className="stack">
      <label>
        Nome
        <input name="name" required defaultValue={car?.name} />
      </label>
      <label>
        Cor (use quando houver dois carrinhos com o mesmo nome)
        <input name="color" defaultValue={car?.color ?? ""} />
      </label>
      <div className="row">
        <label>
          Tipo
          <select name="kind" defaultValue={car?.kind ?? "MERCADO"}>
            <option value="MERCADO">Mercado</option>
            <option value="F1">F1</option>
          </select>
        </label>
        <label>
          Equipe atual
          <select name="teamId" defaultValue={car?.teamId ?? ""}>
            <option value="">{unownedLabel}</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="row">
        <label>
          Idade (anos)
          <input name="age" type="number" min={0} defaultValue={car?.age ?? ""} />
        </label>
        <label>
          Última restauração
          <input name="lastRestoration" type="date" defaultValue={date(car?.lastRestoration)} />
        </label>
        <label>
          Eficiência
          <input name="efficiency" type="number" min={0} defaultValue={car?.efficiency ?? 0} />
        </label>
      </div>
      <div className="row">
        <label>
          Preço inicial (CR)
          <input name="initialPrice" type="number" min={0} defaultValue={car?.initialPrice ?? 0} />
        </label>
        <label>
          Valor atual (CR)
          <input name="currentValue" type="number" min={0} defaultValue={car?.currentValue ?? ""} placeholder="igual ao preço inicial" />
        </label>
      </div>
      <label>
        Personalidade (texto livre; os agentes usam para avaliar a compatibilidade com a escuderia)
        <textarea name="personality" rows={3} defaultValue={car?.personality ?? ""} />
      </label>
      <label>
        Observações
        <textarea name="notes" rows={2} defaultValue={car?.notes ?? ""} />
      </label>
      {car && (
        <label>
          Motivo da alteração (fica no histórico)
          <input name="reason" placeholder="Edição pelo organizador" />
        </label>
      )}
      <div>
        <button type="submit">{submitLabel}</button>
      </div>
    </form>
  );
}
