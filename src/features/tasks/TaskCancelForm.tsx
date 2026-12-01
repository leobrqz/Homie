import { Button } from "../../components/ui/Button";
import { Field, Textarea } from "../../components/ui/Field";
import { useTranslation } from "react-i18next";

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
  const { t } = useTranslation("tasks");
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
      <h2>{t("cancel.title")}</h2>
      <p className="muted">{title}</p>
      <Field label={t("cancel.reasonLabel")}>
        <Textarea name="reason" maxLength={500} />
      </Field>
      <div className="form-actions">
        <Button type="submit" busy={busy}>{t("cancel.confirm")}</Button>
        <Button variant="secondary" onClick={onBack}>{t("action.back")}</Button>
      </div>
    </form>
  );
}
