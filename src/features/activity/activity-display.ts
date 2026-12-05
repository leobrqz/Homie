import type { HistoryRow } from "../../../shared/insights";
import { todayInTimezone } from "../../../shared/dates";
import { formatDate } from "../../lib/format";
import { historyTitle } from "../insights/history-labels";

export function activityTitle(
  row: HistoryRow,
  purchaseLabel: string,
  paymentLabel = "Pagamento",
) {
  if (row.type === "movement") return row.title.split(": ")[0];
  if (
    row.type === "purchase" &&
    /^(compra|purchase)$/i.test(row.title.trim())
  ) {
    return row.storeName?.trim() || purchaseLabel;
  }
  return historyTitle(row, paymentLabel);
}

export function formatActivityRegistration(
  row: HistoryRow,
  timezone: string,
) {
  const registeredOn = todayInTimezone(timezone, new Date(row.createdAt));
  return formatDate(
    row.createdAt,
    {
      dateStyle: undefined,
      ...(registeredOn === row.occurredOn
        ? {}
        : { day: "numeric", month: "short" }),
      hour: "2-digit",
      minute: "2-digit",
    },
    timezone,
  );
}
