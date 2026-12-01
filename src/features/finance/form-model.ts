export type FinanceKind = "bill" | "expense" | "invoice";
export type FinanceEditorMode =
  "series" | "expense" | "series-edit" | "charge-edit";

export interface FinanceFormRequest {
  path: string;
  method: "POST" | "PATCH";
  body: Record<string, unknown>;
}

export type FinanceFormErrorKey =
  | "error.recurringExpenseNotAllowed"
  | "error.missingRecordForEdit"
  | "error.recurringExpenseCannotHaveSeries";

export class FinanceFormError extends Error {
  constructor(readonly key: FinanceFormErrorKey) {
    super(key);
    this.name = "FinanceFormError";
  }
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
    throw new FinanceFormError("error.recurringExpenseNotAllowed");
  }
  if (editing && !recordId) {
    throw new FinanceFormError("error.missingRecordForEdit");
  }
  if (!recurring && kind === "expense" && body.seriesId) {
    throw new FinanceFormError("error.recurringExpenseCannotHaveSeries");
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
