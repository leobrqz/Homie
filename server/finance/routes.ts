import type { FastifyInstance } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";
import { writeAudit } from "../core/audit.js";
import { addDays, addMonths, todayInTimezone } from "../../shared/dates.js";
import {
  chargeInput,
  chargePatchInput,
  chargeSeriesInput,
  invoiceLineInput,
  paymentInput,
  cashEntryInput,
  type CashEntryDto,
  type ChargeDto,
} from "../../shared/finance.js";

const now = () => new Date().toISOString();
function cashEntryDto(row: Record<string, unknown>): CashEntryDto {
  return {
    id: String(row.id),
    direction: row.direction as "in" | "out",
    title: String(row.title),
    amountCents: Number(row.amount_cents),
    occurredOn: String(row.occurred_on),
    memberId: row.member_id as string | null,
    categoryId: row.category_id as string | null,
    paymentMethodId: row.payment_method_id as string | null,
    createdAt: String(row.created_at),
    createdByMemberId: String(row.created_by_member_id),
    voidedAt: row.voided_at as string | null,
    voidedByMemberId: row.voided_by_member_id as string | null,
    voidReason: row.void_reason as string | null,
  };
}
type ChargeRow = {
  id: string;
  title: string;
  kind: "bill" | "expense" | "invoice";
  series_id: string | null;
  competence: string;
  due_on: string;
  expected_cents: number | null;
  billed_cents: number | null;
  waived_at: string | null;
  alert_days: number;
  category_id: string | null;
  assigned_member_id: string | null;
  instrument_id: string | null;
  created_at: string;
  created_by_member_id: string;
};
type PaymentRow = {
  id: string;
  household_id: string;
  charge_id: string;
  amount_cents: number;
  occurred_on: string;
  payer_member_id: string | null;
  payment_method_id: string | null;
  instrument_id: string | null;
  payment_mode: "direct" | "invoice" | null;
  idempotency_key: string;
  payload_hash: string;
  created_at: string;
  created_by_member_id: string;
  voided_at: string | null;
};
type SeriesRow = {
  id: string;
  title: string;
  kind: "bill" | "invoice";
  starts_on: string;
  ends_on: string | null;
  paused_at: string | null;
  periodicity_months: number;
  due_day: number;
  due_offset_months: number;
  expected_cents: number | null;
  alert_days: number;
  category_id: string | null;
  assigned_member_id: string | null;
  instrument_id: string | null;
  created_by_member_id: string;
};
type PurchaseRow = {
  id: string;
  payment_method_id: string | null;
  payment_mode: "direct" | "invoice" | null;
  instrument_id: string | null;
  total_cents: number | null;
};
type InvoiceLineRow = {
  id: string;
  household_id: string;
  charge_id: string;
  purchase_id: string | null;
  kind: "purchase" | "charge" | "external";
  description: string;
  amount_cents: number;
  category_id: string | null;
  installment_number: number | null;
  installment_count: number | null;
  created_at: string;
  created_by_member_id: string;
  voided_at: string | null;
  voided_by_member_id: string | null;
};
const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const r = schema.safeParse(value);
  if (!r.success)
    throw new ApiError(
      400,
      "invalid_input",
      r.error.issues[0]?.message ?? "Dados inválidos",
    );
  return r.data;
};
const owner = <T extends object = Record<string, unknown>>(
  ctx: RouteContext,
  h: string,
  id: string,
  table: string,
): T => {
  const row = ctx.db
    .prepare(`SELECT * FROM ${table} WHERE id=? AND household_id=?`)
    .get(id, h);
  if (!row)
    throw new ApiError(404, "not_found", "Registro financeiro não encontrado");
  return row as T;
};
function ref(
  ctx: RouteContext,
  h: string,
  id: string | null | undefined,
  kind: string,
  optional = true,
) {
  if (id == null && optional) return;
  if (
    !id ||
    !ctx.db
      .prepare(
        "SELECT 1 FROM catalog_entries WHERE id=? AND household_id=? AND kind=?",
      )
      .get(id, h, kind)
  )
    throw new ApiError(400, "invalid_reference", `Cadastro ${kind} inválido`);
}
function member(ctx: RouteContext, h: string, id: string | null | undefined) {
  if (
    id &&
    !ctx.db
      .prepare("SELECT 1 FROM members WHERE id=? AND household_id=?")
      .get(id, h)
  )
    throw new ApiError(400, "invalid_member", "Morador inválido");
}
function chargeDto(ctx: RouteContext, h: string, row: ChargeRow): ChargeDto {
  const paid = (
    ctx.db
      .prepare(
        "SELECT COALESCE(SUM(amount_cents),0) n FROM finance_payments WHERE household_id=? AND charge_id=? AND voided_at IS NULL",
      )
      .get(h, row.id) as { n: number }
  ).n;
  const explicitZeroPayment =
    row.billed_cents === 0 &&
    !!ctx.db
      .prepare(
        "SELECT 1 FROM finance_payments WHERE household_id=? AND charge_id=? AND amount_cents=0 AND voided_at IS NULL LIMIT 1",
      )
      .get(h, row.id);
  const status = row.waived_at
    ? "waived"
    : explicitZeroPayment ||
        (paid > 0 && row.billed_cents !== null && paid >= row.billed_cents)
      ? "paid"
      : paid > 0
        ? "partial"
        : "open";
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    seriesId: row.series_id,
    competence: row.competence,
    dueOn: row.due_on,
    expectedCents: row.expected_cents,
    billedCents: row.billed_cents,
    paidCents: paid,
    status,
    overdue:
      !row.waived_at &&
      status !== "paid" &&
      row.due_on <
        todayInTimezone(
          ctx.db
            .prepare("SELECT timezone FROM households WHERE id=?")
            .pluck()
            .get(h) as string,
        ),
    alertDays: row.alert_days,
    categoryId: row.category_id,
    assignedMemberId: row.assigned_member_id,
    instrumentId: row.instrument_id,
    createdAt: row.created_at,
    createdByMemberId: row.created_by_member_id,
  };
}
function paymentMode(
  ctx: RouteContext,
  h: string,
  methodId: string | null | undefined,
  requested: string | null | undefined,
  instrumentId: string | null | undefined,
) {
  let mode = requested ?? null;
  if (methodId) {
    const m = ctx.db
      .prepare(
        "SELECT payment_mode FROM catalog_entries WHERE id=? AND household_id=? AND kind='payment_method'",
      )
      .get(methodId, h) as { payment_mode: string | null } | undefined;
    if (!m)
      throw new ApiError(400, "invalid_method", "Meio de pagamento inválido");
    mode = m.payment_mode;
  }
  if (instrumentId) ref(ctx, h, instrumentId, "payment_instrument", false);
  if (mode === "invoice" && !instrumentId)
    throw new ApiError(
      400,
      "instrument_required",
      "Selecione o instrumento da fatura",
    );
  return mode;
}
export function materializeFinance(
  ctx: RouteContext,
  householdId: string,
  through: string,
): number {
  const series = ctx.db
    .prepare(
      "SELECT * FROM finance_series WHERE household_id=? AND starts_on<=?",
    )
    .all(householdId, `${through}-31`) as SeriesRow[];
  let created = 0;
  ctx.db.transaction(() => {
    for (const x of series) {
      const start = x.starts_on as string;
      let comp = start.slice(0, 7);
      while (comp <= through) {
        const occurrenceDate = `${comp}-01`;
        const offset =
          (Number(comp.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
          Number(comp.slice(5, 7)) -
          Number(start.slice(5, 7));
        const inEnd = !x.ends_on || occurrenceDate <= x.ends_on;
        const notPaused = !x.paused_at || occurrenceDate <= x.paused_at;
        if (
          offset >= 0 &&
          offset % x.periodicity_months === 0 &&
          inEnd &&
          notPaused
        ) {
          const [y, m] = comp.split("-").map(Number);
          const dueBase = `${y!.toString().padStart(4, "0")}-${m!.toString().padStart(2, "0")}-01`;
          const dueOn = addMonths(dueBase, x.due_offset_months, x.due_day);
          const res = ctx.db
            .prepare(
              "INSERT OR IGNORE INTO finance_charges(id,household_id,title,kind,series_id,competence,due_on,expected_cents,billed_cents,alert_days,category_id,assigned_member_id,instrument_id,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            )
            .run(
              randomUUID(),
              householdId,
              x.title,
              x.kind,
              x.id,
              comp,
              dueOn,
              x.expected_cents,
              null,
              x.alert_days,
              x.category_id,
              x.assigned_member_id,
              x.instrument_id,
              now(),
              x.created_by_member_id,
            );
          created += res.changes;
        }
        const [y, m] = comp.split("-").map(Number);
        const n = new Date(Date.UTC(y!, m!, 1));
        comp = `${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, "0")}`;
      }
    }
  })();
  return created;
}
export function registerFinanceRoutes(
  app: FastifyInstance,
  context: RouteContext,
) {
  app.get("/api/finance/summary", async (request) => {
    const s = context.requireActor(request);
    const { month } = parse(
      z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
      request.query,
    );
    const start = `${month}-01`;
    const end = `${month}-31`;
    const directPurchases = context.db
      .prepare(
        "SELECT COALESCE(SUM(total_cents),0) n FROM pantry_purchases WHERE household_id=? AND cancelled_at IS NULL AND (payment_mode='direct' OR payment_mode IS NULL) AND paid_on BETWEEN ? AND ?",
      )
      .get(s.householdId, start, end) as { n: number };
    const paid = context.db
      .prepare(
        "SELECT COALESCE(SUM(p.amount_cents),0) n FROM finance_payments p JOIN finance_charges c ON c.id=p.charge_id AND c.household_id=p.household_id WHERE p.household_id=? AND p.voided_at IS NULL AND p.occurred_on BETWEEN ? AND ? AND (p.payment_mode IS NULL OR p.payment_mode!='invoice')",
      )
      .get(s.householdId, start, end) as { n: number };
    const entries = context.db
      .prepare(
        "SELECT direction,COALESCE(SUM(amount_cents),0) n FROM finance_cash_entries WHERE household_id=? AND voided_at IS NULL AND occurred_on BETWEEN ? AND ? GROUP BY direction",
      )
      .all(s.householdId, start, end) as { direction: string; n: number }[];
    const cashOut = entries.find((x) => x.direction === "out")?.n ?? 0;
    const receivedCents = entries.find((x) => x.direction === "in")?.n ?? 0;
    return { month, paidCents: directPurchases.n + paid.n + cashOut, receivedCents };
  });
  app.post("/api/finance/cash-entries", async (request, reply) => {
    const s = context.requireActor(request);
    const key = request.headers["idempotency-key"];
    if (typeof key !== "string" || key.length < 8 || key.length > 200)
      throw new ApiError(
        400,
        "idempotency_key_required",
        "Informe uma chave de idempotência válida",
      );
    const d = parse(cashEntryInput, request.body);
    const hash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
    const at = now();
    const result = context.db.transaction(() => {
      const old = context.db
        .prepare(
          "SELECT * FROM finance_cash_entries WHERE household_id=? AND idempotency_key=?",
        )
        .get(s.householdId, key) as Record<string, unknown> | undefined;
      if (old) {
        if (old.payload_hash !== hash)
          throw new ApiError(
            409,
            "idempotency_conflict",
            "A chave já foi usada com outros dados",
          );
        return { row: old, created: false };
      }
      member(context, s.householdId, d.memberId);
      ref(context, s.householdId, d.categoryId, "category");
      ref(context, s.householdId, d.paymentMethodId, "payment_method");
      if (d.paymentMethodId) {
        const method = context.db
          .prepare(
            "SELECT payment_mode FROM catalog_entries WHERE id=? AND household_id=? AND kind='payment_method'",
          )
          .get(d.paymentMethodId, s.householdId) as
          | { payment_mode: string | null }
          | undefined;
        if (method?.payment_mode === "invoice")
          throw new ApiError(
            400,
            "cash_entry_requires_direct_method",
            "Use um meio de pagamento direto para um movimento avulso.",
          );
      }
      const id = randomUUID();
      context.db
        .prepare(
          "INSERT INTO finance_cash_entries(id,household_id,direction,title,amount_cents,occurred_on,member_id,category_id,payment_method_id,idempotency_key,payload_hash,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          s.householdId,
          d.direction,
          d.title,
          d.amountCents,
          d.occurredOn,
          d.memberId ?? null,
          d.categoryId ?? null,
          d.paymentMethodId ?? null,
          key,
          hash,
          at,
          s.memberId,
        );
      return {
        row: context.db
          .prepare("SELECT * FROM finance_cash_entries WHERE id=?")
          .get(id) as Record<string, unknown>,
        created: true,
      };
    }).immediate();
    if (result.created) reply.code(201);
    return cashEntryDto(result.row);
  });
  app.post("/api/finance/cash-entries/:id/void", async (request) => {
    const s = context.requireActor(request);
    const { id } = request.params as { id: string };
    const d = parse(
      z.object({ reason: z.string().trim().min(1).max(500) }),
      request.body,
    );
    const at = now();
    return context.db.transaction(() => {
      const row = context.db
        .prepare(
          "SELECT * FROM finance_cash_entries WHERE id=? AND household_id=?",
        )
        .get(id, s.householdId) as Record<string, unknown> | undefined;
      if (!row)
        throw new ApiError(
          404,
          "not_found",
          "Registro financeiro não encontrado",
        );
      if (row.voided_at)
        throw new ApiError(409, "already_voided", "Registro já invalidado");
      context.db
        .prepare(
          "UPDATE finance_cash_entries SET voided_at=?,voided_by_member_id=?,void_reason=? WHERE id=? AND household_id=? AND voided_at IS NULL",
        )
        .run(at, s.memberId, d.reason, id, s.householdId);
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "finance_cash_entry",
        targetId: id,
        action: "voided",
        memberId: s.memberId,
        reason: d.reason,
      });
      return { id, voidedAt: at };
    }).immediate();
  });
  app.get("/api/finance", async (request) => {
    const s = context.requireActor(request);
    const through = addDays(todayInTimezone(s.timezone), 45).slice(0, 7);
    materializeFinance(context, s.householdId, through);
    const series = context.db
      .prepare(
        "SELECT id,title,kind,category_id categoryId,periodicity_months periodicityMonths,starts_on startsOn,ends_on endsOn,paused_at pausedAt,due_day dueDay,due_offset_months dueOffsetMonths,expected_cents expectedCents,alert_days alertDays,assigned_member_id assignedMemberId,instrument_id instrumentId,created_at createdAt,created_by_member_id createdByMemberId FROM finance_series WHERE household_id=? ORDER BY title COLLATE NOCASE",
      )
      .all(s.householdId);
    const charges = (
      context.db
        .prepare(
          "SELECT * FROM finance_charges WHERE household_id=? ORDER BY competence DESC,due_on DESC",
        )
        .all(s.householdId) as ChargeRow[]
    ).map((r) => chargeDto(context, s.householdId, r));
    const payments = context.db
      .prepare(
        "SELECT id,charge_id chargeId,amount_cents amountCents,occurred_on occurredOn,payer_member_id payerMemberId,payment_method_id paymentMethodId,instrument_id instrumentId,payment_mode paymentMode,created_at createdAt,created_by_member_id createdByMemberId,voided_at voidedAt FROM finance_payments WHERE household_id=? ORDER BY occurred_on DESC,created_at DESC",
      )
      .all(s.householdId);
    const invoiceLines = context.db
      .prepare(
        "SELECT id,charge_id chargeId,purchase_id purchaseId,kind,description,amount_cents amountCents,category_id categoryId,installment_number installmentNumber,installment_count installmentCount,created_at createdAt,created_by_member_id createdByMemberId,voided_at voidedAt FROM finance_invoice_lines WHERE household_id=? ORDER BY created_at DESC",
      )
      .all(s.householdId);
    return { series, charges, payments, invoiceLines };
  });
  app.post("/api/finance/series", async (request, reply) => {
    const s = context.requireActor(request),
      d = parse(chargeSeriesInput, request.body),
      id = randomUUID(),
      t = now();
    ref(context, s.householdId, d.categoryId, "category");
    ref(context, s.householdId, d.instrumentId, "payment_instrument");
    member(context, s.householdId, d.assignedMemberId);
    context.db
      .prepare(
        "INSERT INTO finance_series(id,household_id,title,kind,category_id,periodicity_months,starts_on,ends_on,paused_at,due_day,due_offset_months,expected_cents,alert_days,assigned_member_id,instrument_id,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        id,
        s.householdId,
        d.title,
        d.kind,
        d.categoryId ?? null,
        d.periodicityMonths,
        d.startsOn,
        d.endsOn ?? null,
        d.pausedAt ?? null,
        d.dueDay,
        d.dueOffsetMonths,
        d.expectedCents ?? null,
        d.alertDays,
        d.assignedMemberId ?? null,
        d.instrumentId ?? null,
        t,
        s.memberId,
      );
    reply.code(201);
    return context.db
      .prepare(
        "SELECT id,title,kind,category_id categoryId,periodicity_months periodicityMonths,starts_on startsOn,ends_on endsOn,paused_at pausedAt,due_day dueDay,due_offset_months dueOffsetMonths,expected_cents expectedCents,alert_days alertDays,assigned_member_id assignedMemberId,instrument_id instrumentId,created_at createdAt,created_by_member_id createdByMemberId FROM finance_series WHERE id=?",
      )
      .get(id);
  });
  app.patch("/api/finance/series/:id", async (request) => {
    const s = context.requireActor(request),
      { id } = request.params as { id: string };
    const d = parse(
      chargeSeriesInput.partial().refine((x) => Object.keys(x).length > 0),
      request.body,
    );
    return context.db
      .transaction(() => {
        owner(context, s.householdId, id, "finance_series");
        ref(context, s.householdId, d.categoryId, "category");
        ref(context, s.householdId, d.instrumentId, "payment_instrument");
        member(context, s.householdId, d.assignedMemberId);
        const fields: [string, unknown][] = [
          ["title", d.title],
          ["kind", d.kind],
          ["category_id", d.categoryId],
          ["periodicity_months", d.periodicityMonths],
          ["starts_on", d.startsOn],
          ["ends_on", d.endsOn],
          ["paused_at", d.pausedAt],
          ["due_day", d.dueDay],
          ["due_offset_months", d.dueOffsetMonths],
          ["expected_cents", d.expectedCents],
          ["alert_days", d.alertDays],
          ["assigned_member_id", d.assignedMemberId],
          ["instrument_id", d.instrumentId],
        ];
        for (const [k, v] of fields)
          if (v !== undefined)
            context.db
              .prepare(
                `UPDATE finance_series SET ${k}=? WHERE id=? AND household_id=?`,
              )
              .run(v, id, s.householdId);
        writeAudit(context.db, {
          householdId: s.householdId,
          targetKind: "finance_series",
          targetId: id,
          action: "updated",
          memberId: s.memberId,
          details: d,
        });
        return context.db
          .prepare("SELECT * FROM finance_series WHERE id=? AND household_id=?")
          .get(id, s.householdId);
      })
      .immediate();
  });
  app.post("/api/finance/charges/materialize", async (request) => {
    const s = context.requireActor(request);
    const { through } = parse(
      z.object({ through: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
      request.query,
    );
    return { created: materializeFinance(context, s.householdId, through) };
  });
  app.post("/api/finance/charges", async (request, reply) => {
    const s = context.requireActor(request),
      d = parse(chargeInput, request.body);
    if (d.seriesId) owner(context, s.householdId, d.seriesId, "finance_series");
    ref(context, s.householdId, d.categoryId, "category");
    ref(context, s.householdId, d.instrumentId, "payment_instrument");
    member(context, s.householdId, d.assignedMemberId);
    const id = randomUUID(),
      t = now();
    context.db
      .prepare(
        "INSERT INTO finance_charges(id,household_id,title,kind,series_id,competence,due_on,expected_cents,billed_cents,alert_days,category_id,assigned_member_id,instrument_id,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        id,
        s.householdId,
        d.title,
        d.kind,
        d.seriesId ?? null,
        d.competence,
        d.dueOn,
        d.expectedCents ?? null,
        d.billedCents ?? null,
        d.alertDays,
        d.categoryId ?? null,
        d.assignedMemberId ?? null,
        d.instrumentId ?? null,
        t,
        s.memberId,
      );
    reply.code(201);
    return chargeDto(
      context,
      s.householdId,
      owner<ChargeRow>(context, s.householdId, id, "finance_charges"),
    );
  });
  app.patch("/api/finance/charges/:id", async (request) => {
    const s = context.requireActor(request),
      { id } = request.params as { id: string },
      d = parse(chargePatchInput, request.body);
    const result = context.db
      .transaction(() => {
        const current = owner<ChargeRow>(
          context,
          s.householdId,
          id,
          "finance_charges",
        );
        if (current.waived_at)
          throw new ApiError(
            409,
            "charge_waived",
            "Cobrança dispensada não pode ser editada",
          );
        if (d.seriesId)
          owner(context, s.householdId, d.seriesId, "finance_series");
        ref(context, s.householdId, d.categoryId, "category");
        ref(context, s.householdId, d.instrumentId, "payment_instrument");
        member(context, s.householdId, d.assignedMemberId);
        const paid = (
          context.db
            .prepare(
              "SELECT COALESCE(SUM(amount_cents),0) n FROM finance_payments WHERE household_id=? AND charge_id=? AND voided_at IS NULL",
            )
            .get(s.householdId, id) as { n: number }
        ).n;
        const allocations = (
          context.db
            .prepare(
              "SELECT COUNT(*) n FROM finance_invoice_lines WHERE household_id=? AND charge_id=? AND voided_at IS NULL",
            )
            .get(s.householdId, id) as { n: number }
        ).n;
        if (
          d.billedCents !== undefined &&
          d.billedCents !== null &&
          d.billedCents < paid
        )
          throw new ApiError(
            409,
            "below_paid_amount",
            "Valor cobrado não pode ser menor que pagamentos ativos",
          );
        if (d.billedCents === null && paid > 0)
          throw new ApiError(
            409,
            "amount_in_use",
            "Não remova o valor confirmado após registrar pagamentos",
          );
        if (
          allocations &&
          ((d.kind !== undefined && d.kind !== current.kind) ||
            (d.instrumentId !== undefined &&
              d.instrumentId !== current.instrument_id) ||
            (d.competence !== undefined && d.competence !== current.competence))
        )
          throw new ApiError(
            409,
            "active_allocations",
            "Cancele as conciliações antes de alterar tipo, instrumento ou competência",
          );
        if (
          paid &&
          ((d.kind !== undefined && d.kind !== current.kind) ||
            (d.instrumentId !== undefined &&
              d.instrumentId !== current.instrument_id) ||
            (d.competence !== undefined && d.competence !== current.competence))
        )
          throw new ApiError(
            409,
            "active_payments",
            "Cancele os pagamentos antes de alterar tipo, instrumento ou competência",
          );
        const fields: [keyof typeof d, string][] = [
          ["title", "title"],
          ["kind", "kind"],
          ["seriesId", "series_id"],
          ["competence", "competence"],
          ["dueOn", "due_on"],
          ["expectedCents", "expected_cents"],
          ["billedCents", "billed_cents"],
          ["alertDays", "alert_days"],
          ["categoryId", "category_id"],
          ["assignedMemberId", "assigned_member_id"],
          ["instrumentId", "instrument_id"],
        ];
        for (const [key, column] of fields) {
          const value = d[key];
          if (value !== undefined)
            context.db
              .prepare(
                `UPDATE finance_charges SET ${column}=? WHERE id=? AND household_id=?`,
              )
              .run(value, id, s.householdId);
        }
        writeAudit(context.db, {
          householdId: s.householdId,
          targetKind: "finance_charge",
          targetId: id,
          action: "updated",
          memberId: s.memberId,
          reason: d.reason,
          details: d,
        });
        return chargeDto(
          context,
          s.householdId,
          owner<ChargeRow>(context, s.householdId, id, "finance_charges"),
        );
      })
      .immediate();
    return result;
  });
  app.post("/api/finance/charges/:id/waive", async (request) => {
    const s = context.requireActor(request),
      { id } = request.params as { id: string };
    const body = parse(
      z.object({ reason: z.string().trim().min(1).max(500) }),
      request.body,
    );
    return context.db.transaction(() => {
      const charge = owner<ChargeRow>(
        context,
        s.householdId,
        id,
        "finance_charges",
      );
      if (charge.waived_at)
        throw new ApiError(409, "already_waived", "Cobrança já dispensada");
      const paid = context.db
        .prepare(
          "SELECT 1 FROM finance_payments WHERE household_id=? AND charge_id=? AND voided_at IS NULL",
        )
        .get(s.householdId, id);
      if (paid)
        throw new ApiError(
          409,
          "payments_exist",
          "Cancele os pagamentos antes de dispensar",
        );
      context.db
        .prepare(
          "UPDATE finance_charges SET waived_at=? WHERE id=? AND household_id=? AND waived_at IS NULL",
        )
        .run(now(), id, s.householdId);
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "finance_charge",
        targetId: id,
        action: "waived",
        memberId: s.memberId,
        reason: body.reason,
      });
      return chargeDto(
        context,
        s.householdId,
        owner<ChargeRow>(context, s.householdId, id, "finance_charges"),
      );
    }).immediate();
  });
  app.post("/api/finance/charges/:id/payments", async (request, reply) => {
    const s = context.requireActor(request),
      { id } = request.params as { id: string },
      key = request.headers["idempotency-key"];
    if (typeof key !== "string" || key.length < 8 || key.length > 200)
      throw new ApiError(
        400,
        "idempotency_key_required",
        "Informe uma chave de idempotência válida",
      );
    const d = parse(paymentInput, request.body),
      payloadHash = createHash("sha256")
        .update(JSON.stringify({ chargeId: id, payment: d }))
        .digest("hex");
    const result = context.db
      .transaction(() => {
        const prior = context.db
          .prepare(
            "SELECT * FROM finance_payments WHERE household_id=? AND idempotency_key=?",
          )
          .get(s.householdId, key) as PaymentRow | undefined;
        if (prior) {
          if (prior.payload_hash !== payloadHash)
            throw new ApiError(
              409,
              "idempotency_conflict",
              "A chave já foi usada com outros dados",
            );
          return { row: prior, created: false };
        }
        const charge = owner<ChargeRow>(
          context,
          s.householdId,
          id,
          "finance_charges",
        );
        if (charge.waived_at)
          throw new ApiError(
            409,
            "charge_waived",
            "Cobrança dispensada não aceita pagamento",
          );
        if (d.amountCents === 0 && charge.billed_cents !== 0)
          throw new ApiError(
            409,
            "zero_payment_requires_zero_due",
            "Pagamento de zero só quita uma cobrança confirmada em zero",
          );
        const sum = (
          context.db
            .prepare(
              "SELECT COALESCE(SUM(amount_cents),0) n FROM finance_payments WHERE household_id=? AND charge_id=? AND voided_at IS NULL",
            )
            .get(s.householdId, id) as { n: number }
        ).n;
        if (
          charge.billed_cents !== null &&
          sum + d.amountCents > charge.billed_cents
        )
          throw new ApiError(
            409,
            "overpayment",
            "Pagamento ultrapassa o valor devido",
          );
        member(context, s.householdId, d.payerMemberId);
        ref(context, s.householdId, d.paymentMethodId, "payment_method");
        const mode = paymentMode(
          context,
          s.householdId,
          d.paymentMethodId,
          d.paymentMode,
          d.instrumentId,
        );
        const pid = randomUUID(),
          t = now();
        context.db
          .prepare(
            "INSERT INTO finance_payments(id,household_id,charge_id,amount_cents,occurred_on,payer_member_id,payment_method_id,instrument_id,payment_mode,idempotency_key,payload_hash,created_at,created_by_member_id,voided_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)",
          )
          .run(
            pid,
            s.householdId,
            id,
            d.amountCents,
            d.occurredOn,
            d.payerMemberId ?? s.memberId,
            d.paymentMethodId ?? null,
            d.instrumentId ?? null,
            mode,
            key,
            payloadHash,
            t,
            s.memberId,
          );
        writeAudit(context.db, {
          householdId: s.householdId,
          targetKind: "finance_payment",
          targetId: pid,
          action: "created",
          memberId: s.memberId,
          details: d,
        });
        return {
          row: context.db
            .prepare("SELECT * FROM finance_payments WHERE id=?")
            .get(pid) as PaymentRow,
          created: true,
        };
      })
      .immediate();
    if (result.created) reply.code(201);
    return {
      id: result.row.id,
      chargeId: result.row.charge_id,
      amountCents: result.row.amount_cents,
      occurredOn: result.row.occurred_on,
      payerMemberId: result.row.payer_member_id,
      paymentMethodId: result.row.payment_method_id,
      instrumentId: result.row.instrument_id,
      paymentMode: result.row.payment_mode,
      createdAt: result.row.created_at,
      createdByMemberId: result.row.created_by_member_id,
      voidedAt: result.row.voided_at,
    };
  });
  app.post("/api/finance/payments/:id/void", async (request) => {
    const s = context.requireActor(request),
      { id } = request.params as { id: string },
      d = parse(
        z.object({ reason: z.string().trim().min(1).max(500) }),
        request.body,
      );
    return context.db.transaction(() => {
      const row = owner<PaymentRow>(
        context,
        s.householdId,
        id,
        "finance_payments",
      );
      if (row.voided_at)
        throw new ApiError(409, "already_voided", "Pagamento já cancelado");
      const at = now();
      context.db
        .prepare(
          "UPDATE finance_payments SET voided_at=? WHERE id=? AND household_id=? AND voided_at IS NULL",
        )
        .run(at, id, s.householdId);
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "finance_payment",
        targetId: id,
        action: "voided",
        memberId: s.memberId,
        reason: d.reason,
      });
      return { id, voidedAt: at };
    }).immediate();
  });
  app.post("/api/finance/payments/:id/replace", async (request, reply) => {
    const s = context.requireActor(request),
      { id } = request.params as { id: string },
      key = request.headers["idempotency-key"];
    if (typeof key !== "string" || key.length < 8 || key.length > 200)
      throw new ApiError(
        400,
        "idempotency_key_required",
        "Informe uma chave de idempotência válida",
      );
    const input = parse(
      z.object({
        reason: z.string().trim().min(1).max(500),
        replacement: paymentInput,
      }),
      request.body,
    );
    const payloadHash = createHash("sha256")
      .update(JSON.stringify({ paymentId: id, ...input }))
      .digest("hex");
    const result = context.db
      .transaction(() => {
        const prior = context.db
          .prepare(
            "SELECT * FROM finance_payments WHERE household_id=? AND idempotency_key=?",
          )
          .get(s.householdId, key) as PaymentRow | undefined;
        if (prior) {
          if (prior.payload_hash !== payloadHash)
            throw new ApiError(
              409,
              "idempotency_conflict",
              "A chave já foi usada com outros dados",
            );
          return { row: prior, created: false };
        }
        const old = owner<PaymentRow>(
          context,
          s.householdId,
          id,
          "finance_payments",
        );
        if (old.voided_at)
          throw new ApiError(409, "already_voided", "Pagamento já cancelado");
        const charge = owner<ChargeRow>(
          context,
          s.householdId,
          String(old.charge_id),
          "finance_charges",
        );
        const p = input.replacement;
        if (charge.waived_at)
          throw new ApiError(
            409,
            "charge_waived",
            "Cobrança dispensada não aceita pagamento",
          );
        if (p.amountCents === 0 && charge.billed_cents !== 0)
          throw new ApiError(
            409,
            "zero_payment_requires_zero_due",
            "Pagamento de zero só quita uma cobrança confirmada em zero",
          );
        const current = (
          context.db
            .prepare(
              "SELECT COALESCE(SUM(amount_cents),0) n FROM finance_payments WHERE household_id=? AND charge_id=? AND voided_at IS NULL",
            )
            .get(s.householdId, String(old.charge_id)) as { n: number }
        ).n;
        const resulting = current - Number(old.amount_cents) + p.amountCents;
        if (
          charge.billed_cents !== null &&
          resulting > Number(charge.billed_cents)
        )
          throw new ApiError(
            409,
            "overpayment",
            "Pagamento ultrapassa o valor devido",
          );
        member(context, s.householdId, p.payerMemberId);
        ref(context, s.householdId, p.paymentMethodId, "payment_method");
        const mode = paymentMode(
          context,
          s.householdId,
          p.paymentMethodId,
          p.paymentMode,
          p.instrumentId,
        );
        const at = now(),
          newId = randomUUID();
        context.db
          .prepare(
            "UPDATE finance_payments SET voided_at=? WHERE id=? AND household_id=? AND voided_at IS NULL",
          )
          .run(at, id, s.householdId);
        context.db
          .prepare(
            "INSERT INTO finance_payments(id,household_id,charge_id,amount_cents,occurred_on,payer_member_id,payment_method_id,instrument_id,payment_mode,idempotency_key,payload_hash,created_at,created_by_member_id,voided_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)",
          )
          .run(
            newId,
            s.householdId,
            String(old.charge_id),
            p.amountCents,
            p.occurredOn,
            p.payerMemberId ?? s.memberId,
            p.paymentMethodId ?? null,
            p.instrumentId ?? null,
            mode,
            key,
            payloadHash,
            at,
            s.memberId,
          );
        writeAudit(context.db, {
          householdId: s.householdId,
          targetKind: "finance_payment",
          targetId: id,
          action: "replaced",
          memberId: s.memberId,
          reason: input.reason,
          details: { replacementPaymentId: newId },
        });
        writeAudit(context.db, {
          householdId: s.householdId,
          targetKind: "finance_payment",
          targetId: newId,
          action: "correction_created",
          memberId: s.memberId,
          reason: input.reason,
          details: { replacesPaymentId: id, payment: p },
        });
        return {
          row: context.db
            .prepare("SELECT * FROM finance_payments WHERE id=?")
            .get(newId) as PaymentRow,
          created: true,
        };
      })
      .immediate();
    if (result.created) reply.code(201);
    return {
      id: result.row.id,
      chargeId: result.row.charge_id,
      amountCents: result.row.amount_cents,
      occurredOn: result.row.occurred_on,
      payerMemberId: result.row.payer_member_id,
      paymentMethodId: result.row.payment_method_id,
      instrumentId: result.row.instrument_id,
      paymentMode: result.row.payment_mode,
      createdAt: result.row.created_at,
      createdByMemberId: result.row.created_by_member_id,
      voidedAt: result.row.voided_at,
    };
  });
  app.post("/api/finance/invoices/:chargeId/lines", async (request, reply) => {
    const s = context.requireActor(request),
      { chargeId } = request.params as { chargeId: string },
      d = parse(invoiceLineInput, request.body);
    const line = context.db
      .transaction(() => {
        const charge = owner<ChargeRow>(
          context,
          s.householdId,
          chargeId,
          "finance_charges",
        );
        if (charge.kind !== "invoice")
          throw new ApiError(
            400,
            "not_invoice",
            "A cobrança não é uma fatura",
          );
        ref(context, s.householdId, d.categoryId, "category");
        const id = randomUUID(),
          t = now();
        context.db
          .prepare(
            "INSERT INTO finance_invoice_lines(id,household_id,charge_id,purchase_id,kind,description,amount_cents,category_id,created_at,created_by_member_id) VALUES(?,?,?,NULL,?,?,?,?,?,?)",
          )
          .run(
            id,
            s.householdId,
            chargeId,
            d.kind,
            d.description,
            d.amountCents,
            d.categoryId ?? null,
            t,
            s.memberId,
          );
        writeAudit(context.db, {
          householdId: s.householdId,
          targetKind: "finance_invoice_line",
          targetId: id,
          action: "created",
          memberId: s.memberId,
          reason: d.reason,
        });
        return { id, createdAt: t };
      })
      .immediate();
    reply.code(201);
    return {
      id: line.id,
      chargeId,
      purchaseId: null,
      kind: d.kind,
      description: d.description,
      amountCents: d.amountCents,
      categoryId: d.categoryId ?? null,
      installmentNumber: null,
      installmentCount: null,
      createdAt: line.createdAt,
      createdByMemberId: s.memberId,
      voidedAt: null,
    };
  });
  app.post(
    "/api/finance/invoices/:chargeId/purchases",
    async (request, reply) => {
      const s = context.requireActor(request),
        { chargeId } = request.params as { chargeId: string },
        d = parse(
          z
            .object({
              purchaseId: z.string().min(1),
              amountCents: z.number().int().nonnegative(),
              description: z.string().trim().min(1).max(500),
              installmentNumber: z
                .number()
                .int()
                .positive()
                .nullable()
                .optional(),
              installmentCount: z
                .number()
                .int()
                .positive()
                .nullable()
                .optional(),
              categoryId: z.string().nullable().optional(),
            })
            .refine(
              (x) =>
                (x.installmentNumber == null) === (x.installmentCount == null),
            ),
          request.body,
        );
      const created = context.db.transaction(() => {
      const charge = owner<ChargeRow>(
        context,
        s.householdId,
        chargeId,
        "finance_charges",
      );
      if (charge.kind !== "invoice")
        throw new ApiError(400, "not_invoice", "A cobrança não é uma fatura");
      if (
        d.installmentNumber &&
        d.installmentCount &&
        d.installmentNumber > d.installmentCount
      )
        throw new ApiError(400, "invalid_installment", "Parcela inválida");
      const p = context.db
        .prepare(
          "SELECT * FROM pantry_purchases WHERE id=? AND household_id=? AND cancelled_at IS NULL",
        )
        .get(d.purchaseId, s.householdId) as PurchaseRow | undefined;
      if (!p)
        throw new ApiError(
          404,
          "purchase_not_found",
          "Compra ativa não encontrada",
        );
      const modeRow = p.payment_method_id
        ? (context.db
            .prepare(
              "SELECT payment_mode FROM catalog_entries WHERE id=? AND household_id=? AND kind='payment_method'",
            )
            .get(p.payment_method_id, s.householdId) as
            { payment_mode: string | null } | undefined)
        : undefined;
      const mode = p.payment_mode ?? modeRow?.payment_mode;
      if (
        mode !== "invoice" ||
        !charge.instrument_id ||
        p.instrument_id !== charge.instrument_id
      )
        throw new ApiError(
          409,
          "purchase_card_mismatch",
          "Compra não pertence ao cartão desta fatura",
        );
      const prior = context.db
        .prepare(
          "SELECT installment_number installmentNumber,installment_count installmentCount,amount_cents amountCents FROM finance_invoice_lines WHERE household_id=? AND purchase_id=? AND voided_at IS NULL",
        )
        .all(s.householdId, d.purchaseId) as {
        installmentNumber: number | null;
        installmentCount: number | null;
        amountCents: number;
      }[];
      if (
        prior.some((x) => x.installmentNumber === null) ||
        (d.installmentNumber === null && prior.length) ||
        prior.some((x) => x.installmentCount !== d.installmentCount)
      )
        throw new ApiError(
          409,
          "purchase_allocation_conflict",
          "Compra já possui conciliação integral ou parcelas incompatíveis",
        );
      const sourceTotal =
        p.total_cents ??
        (
          context.db
            .prepare(
              "SELECT SUM(line_cents) n FROM pantry_purchase_lines WHERE household_id=? AND purchase_id=?",
            )
            .get(s.householdId, d.purchaseId) as { n: number | null }
        ).n;
      if (
        sourceTotal !== null &&
        prior.reduce((sum, x) => sum + x.amountCents, 0) + d.amountCents >
          sourceTotal
      )
        throw new ApiError(
          409,
          "allocation_exceeds_purchase",
          "Soma das parcelas excede o total da compra",
        );
      ref(context, s.householdId, d.categoryId, "category");
      const id = randomUUID(),
        t = now();
      try {
        context.db
          .prepare(
            "INSERT INTO finance_invoice_lines(id,household_id,charge_id,purchase_id,kind,description,amount_cents,category_id,installment_number,installment_count,created_at,created_by_member_id) VALUES(?,?,?,?,'purchase',?,?,?,?,?,?,?)",
          )
          .run(
            id,
            s.householdId,
            chargeId,
            d.purchaseId,
            d.description,
            d.amountCents,
            d.categoryId ?? null,
            d.installmentNumber ?? null,
            d.installmentCount ?? null,
            t,
            s.memberId,
          );
      } catch (e) {
        if (String(e).includes("UNIQUE"))
          throw new ApiError(
            409,
            "duplicate_installment",
            "Parcela desta compra já conciliada",
          );
        throw e;
      }
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "finance_invoice_line",
        targetId: id,
        action: "purchase_linked",
        memberId: s.memberId,
        details: d,
      });
      return {
        id,
        chargeId,
        purchaseId: d.purchaseId,
        kind: "purchase",
        description: d.description,
        amountCents: d.amountCents,
        categoryId: d.categoryId ?? null,
        installmentNumber: d.installmentNumber ?? null,
        installmentCount: d.installmentCount ?? null,
        createdAt: t,
        createdByMemberId: s.memberId,
        voidedAt: null,
      };
      }).immediate();
      reply.code(201);
      return created;
    },
  );
  app.post("/api/finance/invoice-lines/:id/void", async (request) => {
    const s = context.requireActor(request),
      { id } = request.params as { id: string },
      d = parse(
        z.object({ reason: z.string().trim().min(1).max(500) }),
        request.body,
      );
    return context.db.transaction(() => {
      const row = owner<InvoiceLineRow>(
        context,
        s.householdId,
        id,
        "finance_invoice_lines",
      );
      if (row.voided_at)
        throw new ApiError(409, "already_voided", "Linha já cancelada");
      const at = now();
      context.db
        .prepare(
          "UPDATE finance_invoice_lines SET voided_at=?,voided_by_member_id=? WHERE id=? AND household_id=? AND voided_at IS NULL",
        )
        .run(at, s.memberId, id, s.householdId);
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "finance_invoice_line",
        targetId: id,
        action: "voided",
        memberId: s.memberId,
        reason: d.reason,
      });
      return { id, voidedAt: at };
    }).immediate();
  });
}
