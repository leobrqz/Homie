export type FinanceKind = "bill" | "expense" | "invoice";
export type FinanceEditorMode =
  "series" | "expense" | "series-edit" | "charge-edit";

export interface FinanceFormRequest {
  path: string;
  method: "POST" | "PATCH";
  body: Record<string, unknown>;
}

export function financeKindsForMode(
  isRecurring: boolean,
): readonly FinanceKind[] {
  return isRecurring ? ["bill", "invoice"] : ["bill", "expense", "invoice"];
}

export function buildFinanceFormRequest(
  mode: FinanceEditorMode,
  kind: FinanceKind,
  recordId: string | null,
  body: Record<string, unknown>,
): FinanceFormRequest {
  const recurring = mode === "series" || mode === "series-edit";
  const editing = mode === "series-edit" || mode === "charge-edit";
  if (recurring && kind === "expense") {
    throw new Error("Despesa avulsa não pode ser criada como recorrência.");
  }
  if (editing && !recordId) {
    throw new Error("Não foi possível identificar o registro para edição.");
  }
  if (!recurring && kind === "expense" && body.seriesId) {
    throw new Error("Despesa avulsa não pode pertencer a uma recorrência.");
  }
  return {
    path: recurring
      ? mode === "series-edit"
        ? `/api/finance/series/${recordId}`
        : "/api/finance/series"
      : mode === "charge-edit"
        ? `/api/finance/charges/${recordId}`
        : "/api/finance/charges",
    method: editing ? (recurring ? "PATCH" : "PATCH") : "POST",
    body: recurring
      ? { ...body, kind: kind === "invoice" ? "invoice" : "bill" }
      : { ...body, kind },
  };
}
