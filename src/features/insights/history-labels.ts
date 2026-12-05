import type { HistoryRow, HistoryType } from "../../../shared/insights";
import type { TFunction } from "i18next";

export type Translate = TFunction<"insights">;

const generatedPaymentPrefix = "Pagamento: ";

export function historyTitle(
  row: Pick<HistoryRow, "type" | "title" | "status" | "personRole">,
  paymentLabel: string,
) {
  const isPayment =
    row.type === "payment" ||
    (row.type === "audit" &&
      row.status === "voided" &&
      row.personRole === "payer");
  if (!isPayment || !row.title.startsWith(generatedPaymentPrefix)) {
    return row.title;
  }
  return `${paymentLabel}: ${row.title.slice(generatedPaymentPrefix.length)}`;
}

export function getHistoryTypeLabels(t: Translate): Record<HistoryType, string> {
  return {
    purchase: t("history.type.purchase"),
    shortage: t("history.type.shortage"),
    movement: t("history.type.movement"),
    activity: t("history.type.activity"),
    payment: t("history.type.payment"),
    charge: t("history.type.charge"),
    audit: t("history.type.audit"),
    cash: t("history.type.cash"),
  };
}

export function getHistoryStatusFilterLabels(t: Translate): Record<string, string> {
  return {
    open: t("history.status.open"),
    resolved: t("history.status.resolved"),
    in: t("history.status.in"),
    consume: t("history.status.consume"),
    loss: t("history.status.loss"),
    adjustment: t("history.status.adjustment"),
    valid: t("history.status.valid"),
    invalidated: t("history.status.invalidated"),
    direct: t("history.status.direct"),
    invoice: t("history.status.invoice"),
    partial: t("history.status.partial"),
    paid: t("history.status.paid"),
    waived: t("history.status.waived"),
    cancelled: t("history.status.cancelled"),
    voided: t("history.status.voided"),
    charge: t("history.status.charge"),
    external: t("history.status.external"),
    created: t("history.status.created"),
    updated: t("history.status.updated"),
    replaced: t("history.status.replaced"),
    correction_created: t("history.status.correctionCreated"),
    purchase_linked: t("history.status.purchaseLinked"),
    uploaded: t("history.status.uploaded"),
    removed: t("history.status.removed"),
    completed: t("history.status.completed"),
    reopened: t("history.status.reopened"),
    archived: t("history.status.archived"),
    renamed: t("history.status.renamed"),
    restored: t("history.status.restored"),
    resolution_reverted: t("history.status.resolutionReverted"),
    values_updated: t("history.status.valuesUpdated"),
  };
}

const contextualStatusKeys: Partial<Record<HistoryType, Record<string, string>>> = {
  purchase: {
    cancelled: "history.status.purchaseCancelled",
    direct: "history.status.direct",
    invoice: "history.status.invoice",
  },
  shortage: { open: "history.status.open", resolved: "history.status.resolved" },
  movement: {
    cancelled: "history.status.movementCancelled",
    in: "history.status.in",
    consume: "history.status.consume",
    loss: "history.status.loss",
    adjustment: "history.status.adjustment",
  },
  activity: { valid: "history.status.valid", invalidated: "history.status.invalidated" },
  payment: {
    voided: "history.status.paymentVoided",
    direct: "history.status.direct",
    invoice: "history.status.paymentInvoice",
  },
  charge: {
    waived: "history.status.waived",
    open: "history.status.open",
    partial: "history.status.partial",
    paid: "history.status.paid",
    voided: "history.status.lineCancelled",
    charge: "history.status.charge",
    external: "history.status.external",
  },
  audit: {
    created: "history.status.created",
    updated: "history.status.updated",
    waived: "history.status.waivedSingular",
    voided: "history.status.voidedSingular",
    replaced: "history.status.replaced",
    correction_created: "history.status.correctionCreated",
    purchase_linked: "history.status.purchaseLinked",
    uploaded: "history.status.uploaded",
    removed: "history.status.removed",
    completed: "history.status.completed",
    reopened: "history.status.reopened",
    cancelled: "history.status.cancelled",
    archived: "history.status.archived",
    renamed: "history.status.renamed",
    restored: "history.status.restored",
    resolution_reverted: "history.status.resolutionReverted",
    values_updated: "history.status.valuesUpdated",
  },
  cash: { in: "activity.cash.in", out: "activity.cash.out" },
};

export function historyStatusLabel(
  type: string | null,
  status: string | null,
  t: Translate,
) {
  if (!status) return t("common.emDash");
  const key = contextualStatusKeys[type as HistoryType]?.[status];
  return key ? t(key) : getHistoryStatusFilterLabels(t)[status] ?? status;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else value += character;
    } else if (character === '"' && value.length === 0) quoted = true;
    else if (character === ",") {
      row.push(value);
      value = "";
    } else if (character === "\r" || character === "\n") {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
    } else value += character;
  }
  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }
  return rows;
}

function csvCell(value: string) {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function localizeHistoryCsv(text: string, t: Translate) {
  const rows = parseCsv(text);
  const headers = rows[0];
  if (!headers) return text;
  const typeColumn = headers.indexOf("type");
  const statusColumn = headers.indexOf("status");
  const headerLabels: Record<string, string> = {
    occurredOn: t("column.occurredOn"),
    paidOn: t("column.paidOn"),
    createdAt: t("column.createdAt"),
    title: t("column.title"),
    type: t("column.type"),
    createdByName: t("column.createdByName"),
    personName: t("column.personName"),
    personRole: t("column.personRole"),
    payerName: t("column.payerName"),
    itemId: t("column.itemId"),
    quantity: t("column.quantity"),
    unitName: t("column.unitName"),
    categoryName: t("column.categoryName"),
    storeName: t("column.storeName"),
    paymentMethodName: t("column.paymentMethodName"),
    instrumentName: t("column.instrumentName"),
    amountCents: t("column.amountCents"),
    status: t("column.status"),
  };
  for (let index = 0; index < headers.length; index += 1) {
    const header = headers[index];
    if (header) headers[index] = headerLabels[header] ?? header;
  }
  const typeLabels = getHistoryTypeLabels(t);
  for (const row of rows.slice(1)) {
    const type = typeColumn < 0 ? null : row[typeColumn];
    if (typeColumn >= 0 && type) row[typeColumn] = typeLabels[type as HistoryType] ?? type;
    if (statusColumn >= 0 && row[statusColumn]) {
      row[statusColumn] = historyStatusLabel(type, row[statusColumn] ?? null, t);
    }
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
}
