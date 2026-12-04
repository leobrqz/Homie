import { describe, expect, it } from "vitest";
import type { HistoryRow } from "../../../shared/insights";
import { activityRequestQuery, visibleActivityAmountCents } from "./activity-query";

function row(fields: Partial<HistoryRow>): HistoryRow {
  return { id: "row", type: "payment", title: "Conta", reason: null, occurredOn: "2026-12-01", paidOn: null, createdAt: "2026-12-01T12:00:00.000Z", createdByMemberId: null, createdByName: null, personId: null, personName: null, personRole: null, payerMemberId: null, payerName: null, itemId: null, quantity: null, unitId: null, unitName: null, categoryId: null, categoryName: null, storeId: null, storeName: null, paymentMethodId: null, paymentMethodName: null, instrumentId: null, instrumentName: null, amountCents: 2500, amountComplete: true, status: "direct", source: { id: "row", path: "/contas?id=row" }, fieldScope: "charge", fields: {}, ...fields };
}

describe("activity history query", () => {
  it("uses occurrence date order and trims search text for all scopes", () => {
    expect(activityRequestQuery("all", undefined, "  leite  ")).toEqual({
      page: 1, pageSize: 100, sort: "occurredOn", direction: "desc", activityScope: "all", q: "leite",
    });
    expect(activityRequestQuery("food")).toMatchObject({ activityScope: "food", sort: "occurredOn" });
    expect(activityRequestQuery("all", undefined, "", 3)).toMatchObject({ page: 3, pageSize: 100 });
  });

  it("sends direction only for money views", () => {
    expect(activityRequestQuery("money", "in")).toMatchObject({ activityScope: "money", moneyDirection: "in" });
    expect(activityRequestQuery("all", "out")).not.toHaveProperty("moneyDirection");
  });

  it("shows only recorded cash, direct payments, and purchases confirmed paid", () => {
    expect(visibleActivityAmountCents(row({ type: "payment", status: "direct", paidOn: null }))).toBe(2500);
    expect(visibleActivityAmountCents(row({ type: "payment", status: "invoice" }))).toBeNull();
    expect(visibleActivityAmountCents(row({ type: "payment", status: "voided" }))).toBeNull();
    expect(visibleActivityAmountCents(row({ type: "purchase", status: "direct", paidOn: null }))).toBeNull();
    expect(visibleActivityAmountCents(row({ type: "purchase", status: "direct", paidOn: "2026-12-01" }))).toBe(2500);
    expect(visibleActivityAmountCents(row({ type: "cash", status: "voided" }))).toBeNull();
  });
});
