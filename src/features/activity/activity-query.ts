export type ActivityScope = "all" | "money" | "food" | "house";
import type { HistoryRow } from "../../../shared/insights";

export function activityRequestQuery(scope: ActivityScope, direction?: "in" | "out", search = "", page = 1) {
  return { page, pageSize: 100, sort: "occurredOn", direction: "desc", activityScope: scope, ...(scope === "money" && direction ? { moneyDirection: direction } : {}), ...(search.trim() ? { q: search.trim() } : {}) };
}

export function visibleActivityAmountCents(row: HistoryRow) {
  if (row.amountCents == null) return null;
  if (row.type === "cash") return row.status === "in" || row.status === "out" ? row.amountCents : null;
  if (row.type === "payment") return row.status === "direct" ? row.amountCents : null;
  if (row.type === "purchase") return row.status === "direct" && row.paidOn != null ? row.amountCents : null;
  return null;
}
