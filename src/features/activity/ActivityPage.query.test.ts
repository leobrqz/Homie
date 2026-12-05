import { describe, expect, it } from "vitest";
import type { HistoryRow } from "../../../shared/insights";
import { activityRequestQuery, visibleActivityAmountCents } from "./activity-query";
import { activityTitle, formatActivityRegistration } from "./activity-display";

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

  it("resolves generic purchases by store or the translated purchase label", () => {
    expect(activityTitle(row({ type: "purchase", title: "Purchase", storeName: "Mercado Central" }), "Compra")).toBe("Mercado Central");
    expect(activityTitle(row({ type: "purchase", title: "Purchase", storeName: null }), "Compra")).toBe("Compra");
    expect(activityTitle(row({ type: "purchase", title: "Arroz", storeName: "Mercado Central" }), "Compra")).toBe("Arroz");
  });

  it("compares and formats registration dates in the household timezone", () => {
    const registration = row({ occurredOn: "2026-12-01", createdAt: "2026-12-02T02:30:00.000Z" });
    const timeOnly = formatActivityRegistration(registration, "America/Sao_Paulo");
    expect(timeOnly).toBe("23:30");
    const differentDay = formatActivityRegistration(row({ ...registration, occurredOn: "2026-11-30" }), "America/Sao_Paulo");
    expect(differentDay).toContain("1 de dez.");
    expect(differentDay).toContain("23:30");
    expect(differentDay).not.toContain("2 de dez.");
  });
});
