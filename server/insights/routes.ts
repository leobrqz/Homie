import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";
import {
  historyQuerySchema,
  reportQuerySchema,
  viewInputSchema,
  type HistoryQuery,
  type HistoryRow,
  type ReportGroup,
} from "../../shared/insights.js";
import {
  historyViewConfigSchema,
  reportViewConfigSchema,
} from "../../shared/insights.js";
import {
  fieldFilterOperators,
  fieldGroupable,
  validateFieldValue,
  type FieldKind,
  type FieldScope,
} from "../../shared/fields.js";
import { addDays, todayInTimezone } from "../../shared/dates.js";
import { materializeFinance } from "../finance/routes.js";
import { decimal } from "../pantry/quantity.js";

const now = () => new Date().toISOString();
const fail = (message: string): never => {
  throw new ApiError(400, "invalid_query", message);
};
interface PurchaseDbRow {
  id: string;
  total_cents: number | null;
  cancelled_at: string | null;
  occurred_on: string;
  paid_on: string | null;
  buyer_member_id: string | null;
  payer_member_id: string | null;
  created_at: string;
  created_by_member_id: string;
  payment_mode: string | null;
  store_id: string | null;
  payment_method_id: string | null;
  instrument_id: string | null;
}
interface ShortageDbRow {
  id: string;
  description: string | null;
  item_id: string | null;
  occurred_on: string;
  created_at: string;
  created_by_member_id: string;
  member_id: string | null;
  resolved_at: string | null;
}
interface MovementDbRow {
  id: string;
  cancelled_at: string | null;
  item_id: string;
  kind: string;
  occurred_on: string;
  created_at: string;
  created_by_member_id: string;
  member_id: string | null;
  base_quantity: number;
  unit_id: string;
  purchase_id: string | null;
}
interface ActivityDbRow {
  id: string;
  invalidated_at: string | null;
  title: string;
  occurred_on: string;
  created_at: string;
  created_by_member_id: string;
  performed_by_member_id: string;
  category_id: string | null;
  task_id: string | null;
}
interface PaymentDbRow {
  id: string;
  voided_at: string | null;
  title: string;
  occurred_on: string;
  created_at: string;
  created_by_member_id: string;
  payer_member_id: string | null;
  category_id: string | null;
  payment_method_id: string | null;
  instrument_id: string | null;
  amount_cents: number;
  payment_mode: string | null;
  charge_id: string;
}
interface ChargeDbRow {
  id: string;
  title: string;
  competence: string;
  created_at: string;
  created_by_member_id: string;
  assigned_member_id: string | null;
  category_id: string | null;
  instrument_id: string | null;
  billed_cents: number | null;
  waived_at: string | null;
}
interface InvoiceLineDbRow {
  id: string;
  charge_id: string;
  competence: string;
  description: string;
  created_at: string;
  created_by_member_id: string;
  category_id: string | null;
  instrument_id: string | null;
  amount_cents: number;
  kind: string;
  voided_at: string | null;
}
interface AuditDbRow {
  id: string;
  target_kind: string;
  action: string;
  occurred_at: string;
  member_id: string;
  target_id: string;
  reason: string | null;
}
interface SavedViewDbRow {
  id: string;
  member_id: string;
  scope: "history" | "report";
  name: string;
  config_json: string;
  created_at: string;
  updated_at: string;
}
function queryJson(request: FastifyRequest): unknown {
  const query = request.query as Record<string, unknown>;
  const raw = query.q;
  if (!raw || typeof raw !== "string") return query;
  try {
    return { ...JSON.parse(raw) as Record<string, unknown>, ...Object.fromEntries(Object.entries(query).filter(([key]) => key !== "q")) };
  } catch {
    return fail("O filtro precisa ser um JSON válido.");
  }
}
function civil(timestamp: string | null, timezone: string): string | null {
  if (!timestamp) return null;
  const d = new Date(timestamp);
  if (Number.isNaN(d.valueOf())) return timestamp.slice(0, 10);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  return `${parts.find((x) => x.type === "year")!.value}-${parts.find((x) => x.type === "month")!.value}-${parts.find((x) => x.type === "day")!.value}`;
}
function csvCell(value: unknown): string {
  let s =
    value == null
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  const first = s.trimStart()[0];
  if (
    first === "=" ||
    first === "+" ||
    first === "@" ||
    (first === "-" &&
      !Number.isFinite(Number(s)) &&
      !/^-?\d+(?:,\d+)?$/.test(s))
  )
    s = "'" + s;
  return `"${s.replaceAll('"', '""')}"`;
}
function reaisFromCents(cents: number): string {
  const value = BigInt(cents);
  const absolute = value < 0n ? -value : value;
  const sign = value < 0n ? "-" : "";
  return `${sign}${absolute / 100n},${(absolute % 100n).toString().padStart(2, "0")}`;
}
const historyTypeLabels: Record<HistoryRow["type"], string> = {
  purchase: "Compra",
  shortage: "Falta",
  movement: "Movimento de estoque",
  activity: "Atividade",
  payment: "Pagamento",
  charge: "Conta",
  cash: "Movimento manual",
  audit: "Correção",
};
const personRoleLabels: Record<
  NonNullable<HistoryRow["personRole"]>,
  string
> = {
  author: "Quem cadastrou",
  executor: "Quem realizou",
  buyer: "Quem comprou",
  payer: "Quem pagou",
  assignee: "Responsável",
  holder: "Titular do instrumento",
  any: "Qualquer papel",
};
const statusLabels: Partial<
  Record<HistoryRow["type"], Record<string, string>>
> = {
  purchase: { direct: "À vista", invoice: "Na fatura", cancelled: "Cancelada" },
  shortage: { open: "Pendente", resolved: "Resolvida" },
  movement: {
    in: "Entrada",
    consume: "Consumo",
    loss: "Perda",
    adjustment: "Ajuste",
    cancelled: "Cancelado",
  },
  activity: { valid: "Registrada", invalidated: "Invalidada" },
  payment: {
    direct: "Pagamento direto",
    invoice: "Lançado na fatura",
    voided: "Estornado",
  },
  charge: {
    open: "Em aberto",
    waived: "Dispensada",
    voided: "Cancelada",
    charge: "Conta da fatura",
    external: "Lançamento da fatura",
  },
  cash: { in: "Entrada", out: "Saída", voided: "Invalidada" },
  audit: {
    cancelled: "Cancelada",
    replaced: "Substituída",
    resolution_reverted: "Resolução revertida",
  },
};
function customValue(
  ctx: RouteContext,
  householdId: string,
  scope: string,
  id: string,
): Record<string, unknown> {
  const rows = ctx.db
    .prepare(
      "SELECT field_id,value_json FROM custom_field_values WHERE household_id=? AND scope=? AND record_id=?",
    )
    .all(householdId, scope, id) as { field_id: string; value_json: string }[];
  const out: Record<string, unknown> = {};
  for (const r of rows) {
    try {
      out[r.field_id] = JSON.parse(r.value_json);
    } catch {
      out[r.field_id] = null;
    }
  }
  return out;
}
function label(
  ctx: RouteContext,
  h: string,
  table: string,
  id: string | null,
): string | null {
  if (!id) return null;
  if (table === "members") {
    return (
      (
        ctx.db
          .prepare("SELECT name FROM members WHERE id=? AND household_id=?")
          .get(id, h) as { name: string } | undefined
      )?.name ?? null
    );
  }
  if (table === "pantry_items")
    return (
      (
        ctx.db
          .prepare(
            "SELECT name FROM pantry_items WHERE id=? AND household_id=?",
          )
          .get(id, h) as { name: string } | undefined
      )?.name ?? null
    );
  return (
    (
      ctx.db
        .prepare(
          "SELECT name FROM catalog_entries WHERE id=? AND household_id=?",
        )
        .get(id, h) as { name: string } | undefined
    )?.name ?? null
  );
}
function route(path: string, parameters: Record<string, string>): string {
  const query = new URLSearchParams(parameters);
  return `${path}?${query.toString()}`;
}
function humanQuantity(value: number | null | undefined): string | null {
  return decimal(value == null ? null : BigInt(value));
}
function auditRoute(
  ctx: RouteContext,
  h: string,
  kind: string,
  id: string,
): string {
  switch (kind) {
    case "pantry_purchase":
      return route("/compras", { id });
    case "pantry_shortage":
      return route("/faltas", { id });
    case "pantry_movement": {
      const movement = ctx.db
        .prepare(
          "SELECT item_id FROM pantry_movements WHERE id=? AND household_id=?",
        )
        .get(id, h) as { item_id: string } | undefined;
      return movement
        ? route("/estoque", { id: movement.item_id, movement: id })
        : "/estoque";
    }
    case "task":
      return route("/tarefas", { id });
    case "activity":
      return route("/tarefas", { tab: "atividades", id });
    case "finance_charge":
      return route("/contas", { id });
    case "finance_payment": {
      const payment = ctx.db
        .prepare(
          "SELECT charge_id FROM finance_payments WHERE id=? AND household_id=?",
        )
        .get(id, h) as { charge_id: string } | undefined;
      return payment ? route("/contas", { id: payment.charge_id }) : "/contas";
    }
    case "finance_invoice_line": {
      const line = ctx.db
        .prepare(
          "SELECT charge_id FROM finance_invoice_lines WHERE id=? AND household_id=?",
        )
        .get(id, h) as { charge_id: string } | undefined;
      return line ? route("/contas", { id: line.charge_id }) : "/contas";
    }
    case "finance_series":
      return "/contas";
    case "routine":
      return "/tarefas";
    default:
      return "/historico";
  }
}
function auditFieldScope(kind: string): FieldScope {
  if (kind === "pantry_purchase") return "purchase";
  if (kind === "pantry_movement" || kind === "pantry_shortage") return "item";
  if (kind === "task" || kind === "routine" || kind === "activity")
    return "task";
  return "charge";
}
function auditFieldRecordId(
  ctx: RouteContext,
  h: string,
  kind: string,
  id: string,
): string {
  if (kind === "pantry_movement")
    return (
      (
        ctx.db
          .prepare(
            "SELECT item_id FROM pantry_movements WHERE id=? AND household_id=?",
          )
          .get(id, h) as { item_id: string } | undefined
      )?.item_id ?? id
    );
  if (kind === "pantry_shortage")
    return (
      (
        ctx.db
          .prepare(
            "SELECT item_id FROM pantry_shortages WHERE id=? AND household_id=?",
          )
          .get(id, h) as { item_id: string | null } | undefined
      )?.item_id ?? id
    );
  if (kind === "finance_payment")
    return (
      (
        ctx.db
          .prepare(
            "SELECT charge_id FROM finance_payments WHERE id=? AND household_id=?",
          )
          .get(id, h) as { charge_id: string } | undefined
      )?.charge_id ?? id
    );
  if (kind === "finance_invoice_line")
    return (
      (
        ctx.db
          .prepare(
            "SELECT charge_id FROM finance_invoice_lines WHERE id=? AND household_id=?",
          )
          .get(id, h) as { charge_id: string } | undefined
      )?.charge_id ?? id
    );
  return id;
}
function historyRows(
  ctx: RouteContext,
  h: string,
  timezone: string,
  activityView = false,
): HistoryRow[] {
  const db = ctx.db;
  const rows: HistoryRow[] = [];
  const add = (
    x: Omit<
      HistoryRow,
      | "fields"
      | "itemId"
      | "quantity"
      | "unitId"
      | "unitName"
      | "paidOn"
      | "payerMemberId"
      | "payerName"
      | "fieldScope"
      | "reason"
    > & {
      reason?: string | null;
      itemId?: string | null;
      quantity?: string | null;
      unitId?: string | null;
      unitName?: string | null;
      paidOn?: string | null;
      payerMemberId?: string | null;
      payerName?: string | null;
    },
    scope: FieldScope,
    fieldRecordId = x.source.id,
  ) =>
    rows.push({
      ...x,
      reason: x.reason ?? null,
      itemId: x.itemId ?? null,
      quantity: x.quantity ?? null,
      unitId: x.unitId ?? null,
      unitName:
        x.unitName ?? label(ctx, h, "catalog_entries", x.unitId ?? null),
      paidOn: x.paidOn ?? null,
      payerMemberId: x.payerMemberId ?? null,
      payerName: x.payerName ?? null,
      fieldScope: scope,
      fields: customValue(ctx, h, scope, fieldRecordId),
    });
  const purchases = db
    .prepare("SELECT * FROM pantry_purchases WHERE household_id=?")
    .all(h) as PurchaseDbRow[];
  for (const p of purchases) {
    const total = p.total_cents;
    const sum = db
      .prepare(
        "SELECT SUM(line_cents) n,COUNT(*) c,COUNT(line_cents) priced,COUNT(DISTINCT item_id) itemCount,MIN(item_id) itemId,MIN(l.description) description,COUNT(DISTINCT i.category_id) categoryCount,MIN(i.category_id) categoryId,SUM(base_quantity) baseQuantity,MIN(base_unit_id) baseUnitId,COUNT(DISTINCT base_unit_id) baseUnitCount FROM pantry_purchase_lines l LEFT JOIN pantry_items i ON i.id=l.item_id AND i.household_id=l.household_id WHERE l.household_id=? AND l.purchase_id=?",
      )
      .get(h, p.id) as {
      n: number | null;
      c: number;
      priced: number;
      itemCount: number;
      itemId: string | null;
      description: string | null;
      categoryCount: number;
      categoryId: string | null;
      baseQuantity: number | null;
      baseUnitId: string | null;
      baseUnitCount: number;
    };
    const amount = total !== null ? total : sum.n;
    const complete = total !== null || (sum.c > 0 && sum.c === sum.priced);
    const type = p.cancelled_at ? "audit" : "purchase";
    add(
      {
        id: p.id,
        type,
        title:
          sum.itemCount === 1
            ? (label(ctx, h, "pantry_items", sum.itemId) ?? "Compra")
            : sum.c === 1 && sum.itemCount === 0 && sum.description
              ? sum.description
              : "Compra",
        occurredOn: p.occurred_on,
        paidOn: p.paid_on,
        createdAt: p.created_at,
        createdByMemberId: p.created_by_member_id,
        createdByName: label(ctx, h, "members", p.created_by_member_id),
        personId: p.buyer_member_id,
        personName: label(ctx, h, "members", p.buyer_member_id),
        personRole: "buyer",
        payerMemberId: p.payer_member_id,
        payerName: label(ctx, h, "members", p.payer_member_id),
        itemId: sum.itemCount === 1 ? sum.itemId : null,
        quantity:
          sum.itemCount === 1 &&
          sum.baseUnitCount === 1 &&
          sum.baseQuantity !== null
            ? humanQuantity(sum.baseQuantity)
            : null,
        unitId:
          sum.itemCount === 1 && sum.baseUnitCount === 1
            ? sum.baseUnitId
            : null,
        categoryId: sum.categoryCount === 1 ? sum.categoryId : null,
        categoryName:
          sum.categoryCount === 1
            ? label(ctx, h, "catalog_entries", sum.categoryId)
            : null,
        storeId: p.store_id,
        storeName: label(ctx, h, "catalog_entries", p.store_id),
        paymentMethodId: p.payment_method_id,
        paymentMethodName: label(
          ctx,
          h,
          "catalog_entries",
          p.payment_method_id,
        ),
        instrumentId: p.instrument_id,
        instrumentName: label(ctx, h, "catalog_entries", p.instrument_id),
        amountCents: amount,
        amountComplete: complete,
        status: p.cancelled_at ? "cancelled" : (p.payment_mode ?? "direct"),
        source: { id: p.id, path: route("/compras", { id: p.id }) },
      },
      "purchase",
    );
  }
  const shortages = db
    .prepare("SELECT * FROM pantry_shortages WHERE household_id=?")
    .all(h) as ShortageDbRow[];
  for (const x of shortages)
    add(
      {
        id: x.id,
        type: "shortage",
        title:
          x.description ?? label(ctx, h, "pantry_items", x.item_id) ?? "Falta",
        occurredOn: x.occurred_on,
        createdAt: x.created_at,
        createdByMemberId: x.created_by_member_id,
        createdByName: label(ctx, h, "members", x.created_by_member_id),
        personId: x.member_id,
        personName: label(ctx, h, "members", x.member_id),
        personRole: "executor",
        itemId: x.item_id,
        categoryId: x.item_id
          ? ((
              ctx.db
                .prepare(
                  "SELECT category_id FROM pantry_items WHERE id=? AND household_id=?",
                )
                .get(x.item_id, h) as { category_id: string } | undefined
            )?.category_id ?? null)
          : null,
        categoryName: x.item_id
          ? label(
              ctx,
              h,
              "catalog_entries",
              (
                ctx.db
                  .prepare(
                    "SELECT category_id FROM pantry_items WHERE id=? AND household_id=?",
                  )
                  .get(x.item_id, h) as { category_id: string } | undefined
              )?.category_id ?? null,
            )
          : null,
        storeId: null,
        storeName: null,
        paymentMethodId: null,
        paymentMethodName: null,
        instrumentId: null,
        instrumentName: null,
        amountCents: null,
        amountComplete: false,
        status: x.resolved_at ? "resolved" : "open",
        source: { id: x.id, path: route("/faltas", { id: x.id }) },
      },
      "item",
      x.item_id ?? x.id,
    );
  const movements = db
    .prepare("SELECT * FROM pantry_movements WHERE household_id=?")
    .all(h) as MovementDbRow[];
  for (const x of movements) {
    if (activityView && x.purchase_id) continue;
    const item = db
      .prepare(
        "SELECT name,category_id FROM pantry_items WHERE id=? AND household_id=?",
      )
      .get(x.item_id, h) as
      { name: string; category_id: string | null } | undefined;
    add(
      {
        id: x.id,
        type: x.cancelled_at ? "audit" : "movement",
        title: `${item?.name ?? "Item"}: ${x.kind}`,
        occurredOn: x.occurred_on,
        createdAt: x.created_at,
        createdByMemberId: x.created_by_member_id,
        createdByName: label(ctx, h, "members", x.created_by_member_id),
        personId: x.member_id,
        personName: label(ctx, h, "members", x.member_id),
        personRole: "executor",
        itemId: x.item_id,
        quantity: humanQuantity(x.base_quantity),
        unitId:
          (
            db
              .prepare(
                "SELECT unit_id FROM pantry_items WHERE id=? AND household_id=?",
              )
              .get(x.item_id, h) as { unit_id: string } | undefined
          )?.unit_id ?? null,
        categoryId: item?.category_id ?? null,
        categoryName: label(
          ctx,
          h,
          "catalog_entries",
          item?.category_id ?? null,
        ),
        storeId: null,
        storeName: null,
        paymentMethodId: null,
        paymentMethodName: null,
        instrumentId: null,
        instrumentName: null,
        amountCents: null,
        amountComplete: false,
        status: x.cancelled_at ? "cancelled" : x.kind,
        source: {
          id: x.id,
          path: route("/estoque", { id: x.item_id, movement: x.id }),
        },
      },
      "item",
      x.item_id,
    );
  }
  const acts = db
    .prepare("SELECT * FROM task_activities WHERE household_id=?")
    .all(h) as ActivityDbRow[];
  for (const x of acts)
    add(
      {
        id: x.id,
        type: x.invalidated_at ? "audit" : "activity",
        title: x.title,
        occurredOn: x.occurred_on,
        createdAt: x.created_at,
        createdByMemberId: x.created_by_member_id,
        createdByName: label(ctx, h, "members", x.created_by_member_id),
        personId: x.performed_by_member_id,
        personName: label(ctx, h, "members", x.performed_by_member_id),
        personRole: "executor",
        categoryId: x.category_id,
        categoryName: label(ctx, h, "catalog_entries", x.category_id),
        storeId: null,
        storeName: null,
        paymentMethodId: null,
        paymentMethodName: null,
        instrumentId: null,
        instrumentName: null,
        amountCents: null,
        amountComplete: false,
        status: x.invalidated_at ? "invalidated" : "valid",
        source: {
          id: x.id,
          path: route("/tarefas", { tab: "atividades", id: x.id }),
        },
      },
      "task",
      x.task_id ?? x.id,
    );
  const pays = db
    .prepare(
      "SELECT p.*,c.title,c.category_id FROM finance_payments p JOIN finance_charges c ON c.id=p.charge_id AND c.household_id=p.household_id WHERE p.household_id=?",
    )
    .all(h) as PaymentDbRow[];
  for (const x of pays)
    add(
      {
        id: x.id,
        type: x.voided_at ? "audit" : "payment",
        title: `Pagamento: ${x.title}`,
        occurredOn: x.occurred_on,
        createdAt: x.created_at,
        createdByMemberId: x.created_by_member_id,
        createdByName: label(ctx, h, "members", x.created_by_member_id),
        personId: x.payer_member_id,
        personName: label(ctx, h, "members", x.payer_member_id),
        personRole: "payer",
        payerMemberId: x.payer_member_id,
        payerName: label(ctx, h, "members", x.payer_member_id),
        categoryId: x.category_id,
        categoryName: label(ctx, h, "catalog_entries", x.category_id),
        storeId: null,
        storeName: null,
        paymentMethodId: x.payment_method_id,
        paymentMethodName: label(
          ctx,
          h,
          "catalog_entries",
          x.payment_method_id,
        ),
        instrumentId: x.instrument_id,
        instrumentName: label(ctx, h, "catalog_entries", x.instrument_id),
        amountCents: x.amount_cents,
        amountComplete: true,
        status: x.voided_at ? "voided" : (x.payment_mode ?? "direct"),
        source: { id: x.id, path: route("/contas", { id: x.charge_id }) },
      },
      "charge",
      x.charge_id,
    );
  const charges = db
    .prepare("SELECT * FROM finance_charges WHERE household_id=?")
    .all(h) as ChargeDbRow[];
  for (const x of charges) {
    const paidCents = (
      db
        .prepare(
          "SELECT COALESCE(SUM(amount_cents),0) amount FROM finance_payments WHERE household_id=? AND charge_id=? AND voided_at IS NULL",
        )
        .get(h, x.id) as { amount: number }
    ).amount;
    const hasZeroPayment =
      x.billed_cents === 0 &&
      !!db
        .prepare(
          "SELECT 1 FROM finance_payments WHERE household_id=? AND charge_id=? AND amount_cents=0 AND voided_at IS NULL LIMIT 1",
        )
        .get(h, x.id);
    const status = x.waived_at
      ? "waived"
      : hasZeroPayment ||
          (paidCents > 0 &&
            x.billed_cents !== null &&
            paidCents >= x.billed_cents)
        ? "paid"
        : paidCents > 0
          ? "partial"
          : "open";
    add(
      {
        id: x.id,
        type: "charge",
        title: x.title,
        occurredOn: x.competence + "-01",
        createdAt: x.created_at,
        createdByMemberId: x.created_by_member_id,
        createdByName: label(ctx, h, "members", x.created_by_member_id),
        personId: x.assigned_member_id,
        personName: label(ctx, h, "members", x.assigned_member_id),
        personRole: "assignee",
        categoryId: x.category_id,
        categoryName: label(ctx, h, "catalog_entries", x.category_id),
        storeId: null,
        storeName: null,
        paymentMethodId: null,
        paymentMethodName: null,
        instrumentId: x.instrument_id,
        instrumentName: label(ctx, h, "catalog_entries", x.instrument_id),
        amountCents: x.billed_cents,
        amountComplete: x.billed_cents !== null,
        status,
        source: { id: x.id, path: route("/contas", { id: x.id }) },
      },
      "charge",
    );
  }
  const invoiceLines = db
    .prepare(
      "SELECT l.*,c.competence,c.instrument_id FROM finance_invoice_lines l JOIN finance_charges c ON c.id=l.charge_id AND c.household_id=l.household_id WHERE l.household_id=? AND l.kind IN ('charge','external')",
    )
    .all(h) as InvoiceLineDbRow[];
  for (const x of invoiceLines)
    add(
      {
        id: x.id,
        type: "charge",
        title: x.description,
        occurredOn: `${x.competence}-01`,
        createdAt: x.created_at,
        createdByMemberId: x.created_by_member_id,
        createdByName: label(ctx, h, "members", x.created_by_member_id),
        personId: null,
        personName: null,
        personRole: null,
        categoryId: x.category_id,
        categoryName: label(ctx, h, "catalog_entries", x.category_id),
        storeId: null,
        storeName: null,
        paymentMethodId: null,
        paymentMethodName: null,
        instrumentId: x.instrument_id,
        instrumentName: label(ctx, h, "catalog_entries", x.instrument_id),
        amountCents: x.amount_cents,
        amountComplete: true,
        status: x.voided_at ? "voided" : x.kind,
        source: { id: x.id, path: route("/contas", { id: x.charge_id }) },
      },
      "charge",
      x.charge_id,
    );
  const cashEntries = db
    .prepare("SELECT * FROM finance_cash_entries WHERE household_id=?")
    .all(h) as Array<{
    id: string;
    direction: "in" | "out";
    title: string;
    amount_cents: number;
    occurred_on: string;
    member_id: string | null;
    category_id: string | null;
    payment_method_id: string | null;
    created_at: string;
    created_by_member_id: string;
    voided_at: string | null;
  }>;
  for (const x of cashEntries)
    add(
      {
        id: x.id,
        type: "cash",
        title: x.title,
        occurredOn: x.occurred_on,
        createdAt: x.created_at,
        createdByMemberId: x.created_by_member_id,
        createdByName: label(ctx, h, "members", x.created_by_member_id),
        personId: x.member_id,
        personName: label(ctx, h, "members", x.member_id),
        personRole: x.member_id ? "executor" : null,
        categoryId: x.category_id,
        categoryName: label(ctx, h, "catalog_entries", x.category_id),
        storeId: null,
        storeName: null,
        paymentMethodId: x.payment_method_id,
        paymentMethodName: label(ctx, h, "catalog_entries", x.payment_method_id),
        instrumentId: null,
        instrumentName: null,
        amountCents: x.amount_cents,
        amountComplete: true,
        status: x.voided_at ? "voided" : x.direction,
        source: {
          id: x.id,
          path: route("/historico", { registro: x.id }),
        },
      },
      "charge",
    );
  const audits = db
    .prepare("SELECT * FROM household_audit WHERE household_id=?")
    .all(h) as AuditDbRow[];
  for (const x of audits)
    add(
      {
        id: x.id,
        type: "audit",
        title: `${x.target_kind}: ${x.action}`,
        reason: x.reason,
        occurredOn: civil(x.occurred_at, timezone),
        createdAt: x.occurred_at,
        createdByMemberId: x.member_id,
        createdByName: label(ctx, h, "members", x.member_id),
        personId: x.member_id,
        personName: label(ctx, h, "members", x.member_id),
        personRole: "author",
        categoryId: null,
        categoryName: null,
        storeId: null,
        storeName: null,
        paymentMethodId: null,
        paymentMethodName: null,
        instrumentId: null,
        instrumentName: null,
        amountCents: null,
        amountComplete: false,
        status: x.action,
        source: {
          id: x.target_id,
          path: auditRoute(ctx, h, x.target_kind, x.target_id),
        },
      },
      auditFieldScope(x.target_kind),
      auditFieldRecordId(ctx, h, x.target_kind, x.target_id),
    );
  return rows;
}
function filtered(
  ctx: RouteContext,
  h: string,
  timezone: string,
  q: HistoryQuery,
  cashDate = false,
): HistoryRow[] {
  const definitions = new Map<string, { kind: FieldKind; scope: string }>();
  for (const f of q.customFilters) {
    const definition = ctx.db
      .prepare(
        "SELECT kind,scope FROM custom_fields WHERE id=? AND household_id=?",
      )
      .get(f.fieldId, h) as { kind: FieldKind; scope: string } | undefined;
    if (!definition)
      throw new ApiError(
        400,
        "invalid_custom_filter",
        "Campo adicional não encontrado nesta casa.",
      );
    if (
      !(fieldFilterOperators[definition.kind] as readonly string[]).includes(
        f.operator,
      )
    )
      throw new ApiError(
        400,
        "invalid_custom_filter",
        "Operador incompatível com o tipo do campo.",
      );
    if (
      f.value !== undefined &&
      f.operator !== "is_empty" &&
      f.operator !== "is_not_empty"
    ) {
      const options = new Set(
        (
          ctx.db
            .prepare(
              "SELECT id FROM custom_field_options WHERE household_id=? AND field_id=?",
            )
            .all(h, f.fieldId) as { id: string }[]
        ).map((x) => x.id),
      );
      if (!validateFieldValue(definition.kind, f.value, options))
        throw new ApiError(
          400,
          "invalid_custom_filter",
          "Valor incompatível com o tipo do campo.",
        );
    }
    definitions.set(f.fieldId, definition);
  }
  const types = q.type ? new Set(q.type) : null;
  const activityView = q.activityScope !== undefined || q.moneyDirection !== undefined;
  const rows = historyRows(ctx, h, timezone, activityView).filter((r) => {
    if (activityView && r.type === "audit") return false;
    if (
      q.recordId &&
      r.id !== q.recordId &&
      !(r.type === "cash" && r.source.id === q.recordId)
    )
      return false;
    const isCashIn = r.type === "cash" && r.status === "in";
    const isCashOut = r.type === "cash" && r.status === "out";
    const isPurchaseOut =
      r.type === "purchase" &&
      r.status !== "cancelled" &&
      r.status !== "invoice" &&
      r.paidOn !== null;
    const isPaymentOut =
      r.type === "payment" &&
      r.status !== "voided" &&
      r.status !== "invoice";
    const isMoneyOut = isCashOut || isPurchaseOut || isPaymentOut;
    const isMoneyRecord =
      isCashIn ||
      isMoneyOut ||
      r.type === "purchase" ||
      (r.type === "payment" && r.status !== "voided") ||
      (r.type === "charge" &&
        ["open", "partial", "paid", "charge", "external"].includes(
          r.status ?? "",
        ));
    if (q.moneyDirection === "in" && !isCashIn) return false;
    if (q.moneyDirection === "out" && !isMoneyOut) return false;
    if (q.activityScope === "money" && !isMoneyRecord) return false;
    if (
      q.activityScope === "food" &&
      !["purchase", "shortage", "movement"].includes(r.type)
    )
      return false;
    if (
      q.activityScope === "house" &&
      !["activity", "charge", "cash"].includes(r.type)
    )
      return false;
    const day = cashDate && r.type === "purchase" ? r.paidOn : r.occurredOn;
    const created = civil(r.createdAt, timezone);
    if (types && !types.has(r.type)) return false;
    if ((q.from && (!day || day < q.from)) || (q.to && (!day || day > q.to)))
      return false;
    if (
      (q.createdFrom && (!created || created < q.createdFrom)) ||
      (q.createdTo && (!created || created > q.createdTo))
    )
      return false;
    if (q.categoryId && r.categoryId !== q.categoryId) return false;
    if (q.itemId && r.itemId !== q.itemId) return false;
    if (q.storeId && r.storeId !== q.storeId) return false;
    if (q.paymentMethodId && r.paymentMethodId !== q.paymentMethodId)
      return false;
    if (q.instrumentId && r.instrumentId !== q.instrumentId) return false;
    if (q.status && !q.status.includes(r.status ?? "")) return false;
    if (q.personId) {
      const role = q.personRole ?? "any";
      const holder = (
        ctx.db
          .prepare(
            "SELECT holder_member_id FROM catalog_entries WHERE id=? AND household_id=? AND kind='payment_instrument'",
          )
          .get(r.instrumentId, h) as
          { holder_member_id: string | null } | undefined
      )?.holder_member_id;
      if (
        role === "any"
          ? r.personId !== q.personId &&
            r.payerMemberId !== q.personId &&
            r.createdByMemberId !== q.personId &&
            holder !== q.personId
          : role === "author"
            ? r.createdByMemberId !== q.personId
            : role === "holder"
              ? holder !== q.personId
              : role === "payer"
                ? r.payerMemberId !== q.personId
                : r.personRole !== role || r.personId !== q.personId
      )
        return false;
    }
    if (
      q.q &&
      !`${r.title} ${r.personName ?? ""} ${r.categoryName ?? ""} ${r.storeName ?? ""}`
        .toLocaleLowerCase()
        .includes(q.q.toLocaleLowerCase())
    )
      return false;
    for (const f of q.customFilters) {
      const scope = definitions.get(f.fieldId)!.scope;
      if (r.fieldScope !== scope) return false;
      const value = r.fields[f.fieldId];
      if (f.operator === "is_empty" && value != null) return false;
      if (f.operator === "is_not_empty" && (value == null || value === ""))
        return false;
      if (f.operator === "equals" && value !== f.value) return false;
      if (
        f.operator === "contains" &&
        !String(value ?? "")
          .toLocaleLowerCase()
          .includes(String(f.value ?? "").toLocaleLowerCase())
      )
        return false;
      if (f.operator === "greater_than" && !(Number(value) > Number(f.value)))
        return false;
      if (f.operator === "less_than" && !(Number(value) < Number(f.value)))
        return false;
      if (f.operator === "before" && !(String(value) < String(f.value)))
        return false;
      if (f.operator === "after" && !(String(value) > String(f.value)))
        return false;
    }
    return true;
  });
  const sign = q.direction === "asc" ? 1 : -1;
  return rows.sort((a, b) => {
    const av =
      q.sort === "amountCents"
        ? a.amountCents
        : q.sort === "createdAt"
          ? a.createdAt
          : q.sort === "title"
            ? a.title
            : (a.occurredOn ?? "");
    const bv =
      q.sort === "amountCents"
        ? b.amountCents
        : q.sort === "createdAt"
          ? b.createdAt
          : q.sort === "title"
            ? b.title
            : (b.occurredOn ?? "");
    return (
      (av === null ? -1 : bv === null ? 1 : av < bv ? -1 : av > bv ? 1 : 0) *
      sign
    );
  });
}
interface CustomCsvColumn {
  label: string;
  kind: FieldKind;
  options: ReadonlyMap<string, string>;
}
function customCsvColumns(
  ctx: RouteContext,
  h: string,
  columns: string[],
): Map<string, CustomCsvColumn> {
  if (columns.length === 0) return new Map();
  const placeholders = columns.map(() => "?").join(",");
  const definitions = ctx.db
    .prepare(
      `SELECT id,label,scope,kind FROM custom_fields WHERE household_id=? AND id IN (${placeholders})`,
    )
    .all(h, ...columns) as {
    id: string;
    label: string;
    scope: FieldScope;
    kind: FieldKind;
  }[];
  return new Map(
    definitions.map(
      (definition) =>
        [
          definition.id,
          {
            label: `${definition.label} (${definition.scope})`,
            kind: definition.kind,
            options: new Map(
              definition.kind === "select"
                ? (
                    ctx.db
                      .prepare(
                        "SELECT id,label FROM custom_field_options WHERE household_id=? AND field_id=?",
                      )
                      .all(h, definition.id) as {
                      id: string;
                      label: string;
                    }[]
                  ).map((option) => [option.id, option.label])
                : [],
            ),
          },
        ] as const,
    ),
  );
}
function csvRecords(
  rows: Record<string, unknown>[],
  cols: string[],
  labels: ReadonlyMap<string, string> = new Map(),
  customColumns: ReadonlyMap<string, CustomCsvColumn> = new Map(),
  monetaryColumns: ReadonlySet<string> = new Set(),
): string {
  const headers = cols.length ? cols : Object.keys(rows[0] ?? {});
  return (
    "\uFEFF" +
    [
      headers.map((key) => csvCell(labels.get(key) ?? key)).join(","),
      ...rows.map((r) =>
        headers
          .map((k) => {
            let value = r[k];
            if (
              value === undefined &&
              r.fields !== null &&
              typeof r.fields === "object" &&
              k in r.fields
            ) {
              value = (r.fields as Record<string, unknown>)[k];
            }
            const customColumn = customColumns.get(k);
            if (customColumn?.kind === "select" && typeof value === "string") {
              value = customColumn.options.get(value) ?? value;
            }
            if (monetaryColumns.has(k) && typeof value === "number") {
              value = reaisFromCents(value);
            }
            if (
              k === "type" &&
              typeof value === "string" &&
              Object.hasOwn(historyTypeLabels, value)
            ) {
              value = historyTypeLabels[value as HistoryRow["type"]];
            }
            if (
              k === "status" &&
              typeof value === "string" &&
              typeof r.type === "string" &&
              Object.hasOwn(statusLabels, r.type)
            ) {
              value =
                statusLabels[r.type as HistoryRow["type"]]?.[value] ?? value;
            }
            if (
              k === "personRole" &&
              typeof value === "string" &&
              Object.hasOwn(personRoleLabels, value)
            ) {
              value =
                personRoleLabels[
                  value as NonNullable<HistoryRow["personRole"]>
                ];
            }
            return csvCell(
              k === "source" &&
                value !== null &&
                typeof value === "object" &&
                "path" in value
                ? value.path
                : value,
            );
          })
          .join(","),
      ),
    ].join("\r\n")
  );
}
function csv(
  rows: HistoryRow[],
  cols: string[],
  ctx: RouteContext,
  h: string,
): string {
  const customColumns = customCsvColumns(ctx, h, cols);
  const labels = new Map<string, string>([
    ["occurredOn", "Data da ocorrência"],
    ["paidOn", "Data do pagamento"],
    ["createdAt", "Data do cadastro"],
    ["title", "Registro"],
    ["type", "Tipo"],
    ["createdByName", "Cadastrado por"],
    ["personName", "Pessoa"],
    ["personRole", "Papel"],
    ["itemId", "Item"],
    ["quantity", "Quantidade"],
    ["unitName", "Unidade"],
    ["categoryName", "Categoria"],
    ["storeName", "Loja"],
    ["paymentMethodName", "Meio de pagamento"],
    ["instrumentName", "Instrumento"],
    ["amountCents", "Valor (R$)"],
    ["status", "Situação"],
    ...[...customColumns].map(([key, column]) => [key, column.label] as const),
  ]);
  return csvRecords(
    rows.map((row) => ({ ...row })),
    cols,
    labels,
    customColumns,
    new Set(["amountCents"]),
  );
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new ApiError(
      400,
      "invalid_query",
      result.error.issues[0]?.message ?? "Filtro inválido.",
    );
  return result.data;
}
type ReportFact = {
  row: HistoryRow;
  value: number | null;
  weight: number | null;
  quantity: number | null;
  unitId: string | null;
  unitName: string | null;
  incomplete: boolean;
};
function isInvoiceLine(row: HistoryRow): boolean {
  return (
    row.type === "charge" &&
    (row.status === "charge" || row.status === "external")
  );
}
function report(
  ctx: RouteContext,
  h: string,
  timezone: string,
  q: z.infer<typeof reportQuerySchema>,
) {
  if (q.metric === "expected_actual") {
    const through =
      q.to?.slice(0, 7) ?? addDays(todayInTimezone(timezone), 45).slice(0, 7);
    materializeFinance(ctx, h, through);
  }
  if (q.groupBy === "custom") {
    if (!q.fieldId)
      throw new ApiError(
        400,
        "invalid_report_field",
        "Escolha um campo adicional para agrupar o relatório.",
      );
    const field = ctx.db
      .prepare(
        "SELECT kind FROM custom_fields WHERE id=? AND household_id=? AND archived_at IS NULL",
      )
      .get(q.fieldId, h) as { kind: FieldKind } | undefined;
    if (!field || !fieldGroupable[field.kind])
      throw new ApiError(
        400,
        "invalid_report_field",
        "O campo selecionado não pode ser usado para agrupamento.",
      );
  }
  const splitSpend =
      q.metric === "spending" &&
      (q.groupBy === "category" || q.groupBy === "item"),
    linePrice = q.metric === "unit_price";
  const candidateQuery = {
    ...q,
    page: 1,
    pageSize: 200,
    sort: "occurredOn" as const,
    direction: "asc" as const,
    categoryId: splitSpend || linePrice ? undefined : q.categoryId,
    itemId: splitSpend || linePrice ? undefined : q.itemId,
  };
  const candidates = filtered(
    ctx,
    h,
    timezone,
    candidateQuery,
    q.metric === "cashflow",
  );
  const eligible = (r: HistoryRow) => {
    if (q.metric === "spending") {
      if (r.type === "purchase") return r.status !== "cancelled";
      if (r.type !== "charge" || r.status === "waived" || r.status === "voided")
        return false;
      if (isInvoiceLine(r)) return true;
      return (
        (
          ctx.db
            .prepare(
              "SELECT kind FROM finance_charges WHERE id=? AND household_id=?",
            )
            .get(r.id, h) as { kind: string } | undefined
        )?.kind !== "invoice"
      );
    }
    if (q.metric === "cashflow") {
      if (r.type === "cash") return r.status === "in" || r.status === "out";
      if (r.type === "purchase")
        return (
          r.status !== "cancelled" &&
          r.status !== "invoice" &&
          r.paidOn !== null
        );
      if (r.type !== "payment" || r.status === "voided") return false;
      const p = ctx.db
        .prepare(
          "SELECT payment_mode FROM finance_payments WHERE id=? AND household_id=?",
        )
        .get(r.id, h) as { payment_mode: string | null } | undefined;
      return p?.payment_mode !== "invoice";
    }
    if (q.metric === "activities")
      return r.type === "activity" && r.status === "valid";
    if (q.metric === "consumption")
      return r.type === "movement" && r.status === "consume";
    if (q.metric === "unit_price")
      return r.type === "purchase" && r.status !== "cancelled";
    if (q.metric === "expected_actual")
      return r.type === "charge" && !isInvoiceLine(r) && r.status !== "waived";
    return false;
  };
  const facts: ReportFact[] = [];
  for (const r of candidates.filter(eligible)) {
    if (q.metric === "spending" && splitSpend && r.type === "purchase") {
      const clauses: string[] = ["l.household_id=?", "l.purchase_id=?"];
      const params: unknown[] = [h, r.id];
      const lines = ctx.db
        .prepare(
          `SELECT l.id,l.item_id,l.quantity,l.base_quantity,l.base_unit_id,l.unit_id,l.line_cents,i.category_id FROM pantry_purchase_lines l LEFT JOIN pantry_items i ON i.id=l.item_id AND i.household_id=l.household_id WHERE ${clauses.join(" AND ")}`,
        )
        .all(...params) as {
        id: string;
        item_id: string | null;
        quantity: number;
        base_quantity: number | null;
        base_unit_id: string | null;
        unit_id: string | null;
        line_cents: number | null;
        category_id: string | null;
      }[];
      let known = 0;
      for (const line of lines) {
        if (
          q.groupBy === "category" &&
          q.categoryId &&
          line.category_id !== q.categoryId
        )
          continue;
        if (q.groupBy === "item" && q.itemId && line.item_id !== q.itemId)
          continue;
        if (line.line_cents !== null) known += line.line_cents;
        const itemName = label(ctx, h, "pantry_items", line.item_id),
          unitId = line.base_unit_id ?? line.unit_id,
          unitName = label(ctx, h, "catalog_entries", unitId);
        const row: HistoryRow = {
          ...r,
          id: line.id,
          title: itemName ?? r.title,
          itemId: line.item_id,
          categoryId: line.category_id,
          categoryName: label(ctx, h, "catalog_entries", line.category_id),
          quantity: humanQuantity(line.base_quantity),
          unitId,
          unitName,
          amountCents: line.line_cents,
          amountComplete: line.line_cents !== null,
          source: { id: line.id, path: route("/compras", { id: r.id }) },
        };
        if (q.groupBy === "item" && !row.itemId) continue;
        if (
          q.groupBy === "category" &&
          q.categoryId &&
          row.categoryId !== q.categoryId
        )
          continue;
        if (q.groupBy === "item" && q.itemId && row.itemId !== q.itemId)
          continue;
        facts.push({
          row,
          value: line.line_cents,
          weight: null,
          quantity: null,
          unitId,
          unitName,
          incomplete: line.line_cents === null,
        });
      }
      const total = ctx.db
        .prepare(
          "SELECT total_cents FROM pantry_purchases WHERE id=? AND household_id=?",
        )
        .get(r.id, h) as { total_cents: number | null };
      const difference =
        total.total_cents === null ? null : total.total_cents - known;
      if (
        !q.categoryId &&
        !q.itemId &&
        total.total_cents !== null &&
        difference !== 0
      ) {
        const row: HistoryRow = {
          ...r,
          id: `${r.id}:unallocated`,
          title: "Sem rateio",
          itemId: null,
          categoryId: null,
          categoryName: null,
          amountCents: difference,
          amountComplete: difference !== null,
          source: { id: r.id, path: route("/compras", { id: r.id }) },
        };
        facts.push({
          row,
          value: difference,
          weight: null,
          quantity: null,
          unitId: null,
          unitName: null,
          incomplete: difference === null,
        });
      }
      continue;
    }
    if (q.metric === "unit_price" && r.type === "purchase") {
      const lines = ctx.db
        .prepare(
          "SELECT l.id,l.item_id,l.line_cents,l.base_quantity,l.base_unit_id,i.category_id FROM pantry_purchase_lines l LEFT JOIN pantry_items i ON i.id=l.item_id AND i.household_id=l.household_id WHERE l.household_id=? AND l.purchase_id=?",
        )
        .all(h, r.id) as {
        id: string;
        item_id: string | null;
        line_cents: number | null;
        base_quantity: number | null;
        base_unit_id: string | null;
        category_id: string | null;
      }[];
      for (const line of lines) {
        if (
          line.line_cents === null ||
          line.base_quantity === null ||
          line.base_quantity <= 0
        )
          continue;
        const unitId = line.base_unit_id,
          unitName = label(ctx, h, "catalog_entries", unitId);
        if (
          (q.itemId && line.item_id !== q.itemId) ||
          (q.categoryId && line.category_id !== q.categoryId)
        )
          continue;
        const row: HistoryRow = {
          ...r,
          id: line.id,
          title: label(ctx, h, "pantry_items", line.item_id) ?? r.title,
          itemId: line.item_id,
          categoryId: line.category_id,
          categoryName: label(ctx, h, "catalog_entries", line.category_id),
          unitId,
          unitName,
          quantity: humanQuantity(line.base_quantity),
          amountCents: line.line_cents,
          amountComplete: true,
          source: { id: line.id, path: route("/compras", { id: r.id }) },
        };
        facts.push({
          row,
          value: null,
          weight: line.line_cents,
          quantity: Number(humanQuantity(line.base_quantity)),
          unitId,
          unitName,
          incomplete: false,
        });
      }
      continue;
    }
    let value: number | null = null,
      weight: number | null = null,
      quantity: number | null = null;
    let incomplete = false;
    if (q.metric === "spending") {
      if (r.type === "purchase") value = r.amountCents;
      else if (isInvoiceLine(r)) value = r.amountCents;
      else {
        value =
          (
            ctx.db
              .prepare(
                "SELECT billed_cents FROM finance_charges WHERE id=? AND household_id=?",
              )
              .get(r.id, h) as { billed_cents: number | null } | undefined
          )?.billed_cents ?? null;
        incomplete = value === null;
      }
    } else if (q.metric === "cashflow")
      value = r.type === "purchase" ? r.amountCents : r.amountCents;
    else if (q.metric === "activities") value = 1;
    else if (q.metric === "consumption") {
      value = null;
      quantity = r.quantity === null ? null : Number(r.quantity);
    } else if (q.metric === "expected_actual") {
      const charge = ctx.db
        .prepare(
          "SELECT expected_cents,billed_cents FROM finance_charges WHERE id=? AND household_id=?",
        )
        .get(r.id, h) as
        | { expected_cents: number | null; billed_cents: number | null }
        | undefined;
      weight = charge?.expected_cents ?? null;
      quantity = charge?.billed_cents ?? null;
      incomplete = weight === null || quantity === null;
    }
    facts.push({
      row:
        q.metric === "cashflow" && r.type === "purchase"
          ? { ...r, occurredOn: r.paidOn }
          : r,
      value,
      weight,
      quantity,
      unitId: r.unitId,
      unitName: r.unitName,
      incomplete,
    });
  }
  const grouping = q.groupBy;
  const map = new Map<string, ReportGroup>(),
    unitKind =
      q.metric === "activities"
        ? "count"
        : q.metric === "consumption"
          ? "base_quantity"
          : q.metric === "unit_price"
            ? "unit_price"
            : "cents",
    weighted = new Map<string, { cents: number; quantity: number }>();
  for (const fact of facts) {
    const r = fact.row;
    let key = "",
      labelText = "";
    const month = String(r.occurredOn ?? "").slice(0, 7);
    const itemLabel = r.itemId
      ? (label(ctx, h, "pantry_items", r.itemId) ?? "Item arquivado")
      : "Sem item";
    const unitSuffix = fact.unitName ? ` (${fact.unitName})` : "";
    if (grouping === "month") {
      key =
        q.metric === "unit_price"
          ? `${month}:${r.itemId ?? "unknown"}:${fact.unitId ?? "unknown-unit"}`
          : q.metric === "consumption"
            ? `${month}:${r.itemId ?? "unknown"}:${fact.unitId ?? "unknown-unit"}`
            : month;
      labelText =
        q.metric === "unit_price" || q.metric === "consumption"
          ? `${month} · ${itemLabel}${unitSuffix}`
          : month || "Sem data";
    } else if (grouping === "category") {
      key = `${r.categoryId ?? "uncategorized"}${q.metric === "consumption" || q.metric === "unit_price" ? `:${r.itemId ?? "unknown"}:${fact.unitId ?? "unknown-unit"}` : ""}`;
      labelText = `${r.categoryName ?? "Sem categoria"}${q.metric === "consumption" || q.metric === "unit_price" ? ` · ${itemLabel}${unitSuffix}` : ""}`;
    } else if (grouping === "store") {
      key = `${r.storeId ?? "unknown-store"}${q.metric === "consumption" || q.metric === "unit_price" ? `:${r.itemId ?? "unknown"}:${fact.unitId ?? "unknown-unit"}` : ""}`;
      labelText = `${r.storeName ?? "Sem loja"}${q.metric === "consumption" || q.metric === "unit_price" ? ` · ${itemLabel}${unitSuffix}` : ""}`;
    } else if (grouping === "person") {
      key = `${r.personId ?? "unknown-person"}${q.metric === "consumption" || q.metric === "unit_price" ? `:${r.itemId ?? "unknown"}:${fact.unitId ?? "unknown-unit"}` : ""}`;
      labelText = `${r.personName ?? "Sem pessoa"}${q.metric === "consumption" || q.metric === "unit_price" ? ` · ${itemLabel}${unitSuffix}` : ""}`;
    } else if (grouping === "unit") {
      key = `${fact.unitId ?? "unknown-unit"}${q.metric === "consumption" || q.metric === "unit_price" ? `:${r.itemId ?? "unknown"}` : ""}`;
      labelText = `${fact.unitName ?? "Sem unidade"}${q.metric === "consumption" || q.metric === "unit_price" ? ` · ${itemLabel}` : ""}`;
    } else if (grouping === "custom") {
      const v = r.fields[q.fieldId ?? ""];
      const quantityMetric =
        q.metric === "consumption" || q.metric === "unit_price";
      const unitPartition = quantityMetric
        ? `:${r.itemId ?? "unknown"}:${fact.unitId ?? "unknown-unit"}`
        : "";
      if (typeof v === "string" && q.fieldId) {
        const option = ctx.db
          .prepare(
            "SELECT label FROM custom_field_options WHERE id=? AND household_id=?",
          )
          .get(v, h) as { label: string } | undefined;
        key = `${v}${unitPartition}`;
        labelText = `${option?.label ?? v}${quantityMetric ? ` · ${itemLabel}${unitSuffix}` : ""}`;
      } else {
        const valueLabel = String(v ?? "Sem valor");
        key = `${valueLabel}${unitPartition}`;
        labelText = `${valueLabel}${quantityMetric ? ` · ${itemLabel}${unitSuffix}` : ""}`;
      }
    } else if (grouping === "item") {
      key = `${r.itemId ?? "unknown-item"}:${fact.unitId ?? "unknown-unit"}`;
      labelText = `${itemLabel}${unitSuffix}`;
    } else {
      key = r.id;
      labelText = r.title;
    }
    const g = map.get(key) ?? {
      key,
      label: labelText,
      value: null,
      unit: unitKind,
      unitId: fact.unitId,
      unitName: fact.unitName,
      count: 0,
      incomplete: false,
      recordIds: [],
    };
    if (q.metric === "expected_actual") {
      if (fact.weight !== null)
        g.expectedCents = (g.expectedCents ?? 0) + fact.weight;
      if (fact.quantity !== null)
        g.actualCents = (g.actualCents ?? 0) + fact.quantity;
    } else if (
      q.metric === "unit_price" &&
      fact.weight !== null &&
      fact.quantity !== null
    ) {
      const prior = weighted.get(key) ?? { cents: 0, quantity: 0 };
      prior.cents += fact.weight;
      prior.quantity += fact.quantity;
      weighted.set(key, prior);
    } else if (q.metric === "consumption") {
      if (fact.quantity !== null) g.value = (g.value ?? 0) + fact.quantity;
    } else if (fact.value !== null) g.value = (g.value ?? 0) + fact.value;
    g.incomplete ||=
      fact.incomplete ||
      ((q.metric === "spending" ||
        q.metric === "cashflow" ||
        q.metric === "unit_price") &&
        !r.amountComplete);
    g.count++;
    g.recordIds.push(r.id);
    map.set(key, g);
  }
  if (q.metric === "unit_price")
    for (const [key, x] of weighted) {
      const group = map.get(key);
      if (group)
        group.value = x.quantity > 0 ? Math.round(x.cents / x.quantity) : null;
    }
  return {
    metric: q.metric,
    groups: [...map.values()].sort((a, b) => a.key.localeCompare(b.key)),
    rows: facts.map((x) => x.row),
  };
}

export function registerInsightRoutes(
  app: FastifyInstance,
  context: RouteContext,
) {
  app.get("/api/history", async (request) => {
    const s = context.requireActor(request),
      q = parse(historyQuerySchema, queryJson(request)),
      all = filtered(context, s.householdId, s.timezone, q),
      offset = (q.page - 1) * q.pageSize;
    return {
      rows: all.slice(offset, offset + q.pageSize),
      total: all.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  });
  app.get("/api/history/export", async (request, reply) => {
    const s = context.requireActor(request),
      q = parse(historyQuerySchema, queryJson(request));
    reply
      .type("text/csv; charset=utf-8")
      .header("content-disposition", "attachment; filename=historico.csv");
    return csv(
      filtered(context, s.householdId, s.timezone, q),
      q.columns ?? [],
      context,
      s.householdId,
    );
  });
  app.get("/api/reports", async (request) => {
    const s = context.requireActor(request),
      q = parse(reportQuerySchema, queryJson(request));
    return report(context, s.householdId, s.timezone, q);
  });
  app.get("/api/reports/export", async (request, reply) => {
    const s = context.requireActor(request),
      q = parse(reportQuerySchema, queryJson(request)),
      result = report(context, s.householdId, s.timezone, q);
    reply
      .type("text/csv; charset=utf-8")
      .header("content-disposition", "attachment; filename=relatorio.csv");
    const columns =
      q.columns ??
      (q.metric === "expected_actual"
        ? ["label", "expectedCents", "actualCents", "count", "incomplete"]
        : ["label", "value", "unitName", "count", "incomplete"]);
    const labels = new Map<string, string>([
      ["label", "Grupo"],
      [
        "value",
        q.metric === "unit_price"
          ? "Preço unitário (R$/unidade base)"
          : q.metric === "cashflow" || q.metric === "spending"
            ? "Total (R$)"
            : "Quantidade",
      ],
      ["unitName", "Unidade base"],
      ["count", "Registros"],
      ["incomplete", "Dados incompletos"],
      ["expectedCents", "Previsto (R$)"],
      ["actualCents", "Realizado (R$)"],
    ]);
    return csvRecords(
      result.groups.map((group) => ({ ...group })),
      columns,
      labels,
      new Map(),
      q.metric === "expected_actual"
        ? new Set(["expectedCents", "actualCents"])
        : q.metric === "spending" ||
            q.metric === "cashflow" ||
            q.metric === "unit_price"
          ? new Set(["value"])
          : new Set(),
    );
  });
  app.get("/api/views", async (request) => {
    const s = context.requireActor(request),
      scope = (request.query as { scope?: string }).scope;
    if (scope && scope !== "history" && scope !== "report")
      throw new ApiError(400, "invalid_scope", "Escopo de visão inválido.");
    return context.db
      .prepare(
        `SELECT id,member_id memberId,scope,name,config_json configJson,created_at createdAt,updated_at updatedAt FROM saved_views WHERE household_id=? AND member_id=? ${scope ? "AND scope=?" : ""} ORDER BY scope,name COLLATE NOCASE`,
      )
      .all(
        ...(scope
          ? [s.householdId, s.memberId, scope]
          : [s.householdId, s.memberId]),
      )
      .map((x: unknown) => {
        const r = x as Record<string, unknown>;
        return {
          id: r.id,
          memberId: r.memberId,
          scope: r.scope,
          name: r.name,
          config: JSON.parse(String(r.configJson)),
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        };
      });
  });
  app.post("/api/views", async (request, reply) => {
    const s = context.requireActor(request),
      d = parse(viewInputSchema, request.body),
      id = randomUUID(),
      at = now();
    try {
      context.db
        .prepare(
          "INSERT INTO saved_views(id,household_id,member_id,scope,name,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          s.householdId,
          s.memberId,
          d.scope,
          d.name,
          JSON.stringify(d.config),
          at,
          at,
        );
    } catch (e) {
      if (String(e).includes("UNIQUE"))
        throw new ApiError(
          409,
          "view_name_taken",
          "Já existe uma visão com esse nome.",
        );
      throw e;
    }
    reply.code(201);
    return { id, memberId: s.memberId, ...d, createdAt: at, updatedAt: at };
  });
  app.patch("/api/views/:id", async (request) => {
    const s = context.requireActor(request),
      { id } = request.params as { id: string },
      prior = context.db
        .prepare(
          "SELECT * FROM saved_views WHERE id=? AND household_id=? AND member_id=?",
        )
        .get(id, s.householdId, s.memberId) as SavedViewDbRow | undefined;
    if (!prior)
      throw new ApiError(404, "view_not_found", "Visão não encontrada.");
    const patch = parse(
      z
        .object({
          name: z.string().trim().min(1).max(100).optional(),
          config: z.record(z.string(), z.unknown()).optional(),
        })
        .refine((x) => Object.keys(x).length > 0),
      request.body,
    );
    const scope = prior.scope,
      name = patch.name ?? prior.name,
      raw = patch.config ?? JSON.parse(prior.config_json),
      config = parse(
        scope === "history" ? historyViewConfigSchema : reportViewConfigSchema,
        raw,
      ),
      at = now();
    try {
      context.db
        .prepare(
          "UPDATE saved_views SET name=?,config_json=?,updated_at=? WHERE id=? AND household_id=? AND member_id=?",
        )
        .run(name, JSON.stringify(config), at, id, s.householdId, s.memberId);
    } catch (e) {
      if (String(e).includes("UNIQUE"))
        throw new ApiError(
          409,
          "view_name_taken",
          "Já existe uma visão com esse nome.",
        );
      throw e;
    }
    return {
      id,
      memberId: s.memberId,
      scope,
      name,
      config,
      createdAt: prior.created_at,
      updatedAt: at,
    };
  });
  app.delete("/api/views/:id", async (request) => {
    const s = context.requireActor(request),
      { id } = request.params as { id: string },
      changed = context.db
        .prepare(
          "DELETE FROM saved_views WHERE id=? AND household_id=? AND member_id=?",
        )
        .run(id, s.householdId, s.memberId).changes;
    if (!changed)
      throw new ApiError(404, "view_not_found", "Visão não encontrada.");
    return { ok: true };
  });
}
