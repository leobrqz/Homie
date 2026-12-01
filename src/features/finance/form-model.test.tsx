import { describe, expect, it } from "vitest";
import {
  buildFinanceFormRequest,
  FinanceFormError,
  financeKindsForMode,
} from "./form-model";

describe("finance editor mode", () => {
  it("does not offer avulsa expenses in the recurring form", () => {
    expect(financeKindsForMode(true)).toEqual(["bill", "invoice"]);
  });

  it("submits one avulsa expense to charges without creating a series", () => {
    const request = buildFinanceFormRequest("expense", "expense", null, {
      title: "Compra emergencial",
      seriesId: null,
      competence: "2026-11",
      dueOn: "2026-11-21",
    });

    expect(request).toEqual({
      path: "/api/finance/charges",
      method: "POST",
      body: {
        title: "Compra emergencial",
        seriesId: null,
        competence: "2026-11",
        dueOn: "2026-11-21",
        kind: "expense",
      },
    });
    expect(request.path).not.toContain("/series");
  });

  it("rejects an avulsa expense sent through the recurring form", () => {
    try {
      buildFinanceFormRequest("series", "expense", null, { title: "Conta" });
      throw new Error("Expected the recurring expense to be rejected.");
    } catch (error) {
      expect(error).toBeInstanceOf(FinanceFormError);
      expect((error as FinanceFormError).key).toBe("error.recurringExpenseNotAllowed");
    }
  });
});
