import { Button } from "../../components/ui/Button";
import { Field, Textarea } from "../../components/ui/Field";

export function TaskCancelForm({
  title,
  busy,
  onConfirm,
  onBack,
}: {
  title: string;
  busy: boolean;
  onConfirm: (reason?: string) => void;
  onBack: () => void;
}) {
  return (
    <form
      className="pantry-form"
      onSubmit={(event) => {
        event.preventDefault();
        const value = new FormData(event.currentTarget).get("reason");
        const reason = typeof value === "string" ? value.trim() || undefined : undefined;
        onConfirm(reason);
      }}
    >
      <h2>Cancelar tarefa</h2>
      <p className="muted">{title}</p>
      <Field label="Motivo do cancelamento (opcional)">
        <Textarea name="reason" maxLength={500} />
      </Field>
      <div className="form-actions">
        <Button type="submit" busy={busy}>Confirmar cancelamento</Button>
        <Button variant="secondary" onClick={onBack}>Voltar</Button>
      </div>
    </form>
  );
}
