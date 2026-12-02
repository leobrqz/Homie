import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";
import {
  pantryItemInput,
  pantryItemPatchInput,
  movementInput,
  shortageInput,
  shoppingInput,
  shoppingPatchInput,
  purchaseInput,
  purchaseCancellationInput,
  purchaseCorrectionInput,
  pantryItemHistoryQuery,
  movementCancellationInput,
  movementCorrectionInput,
} from "../../shared/pantry.js";
import { writeAudit } from "../core/audit.js";
import { decimal, fromBase, scaled, toBase, toSqlInteger } from "./quantity.js";
import {
  itemDto,
  movementDto,
  purchaseDto,
  shoppingDto,
  shortageDto,
} from "./dto.js";
import type {
  MovementRow,
  PantryItemRow,
  PurchaseRow,
  ShoppingRow,
  ShortageRow,
} from "./db-types.js";

const now = () => new Date().toISOString();
const q = (value: string) => toSqlInteger(scaled(value));
const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const result = schema.safeParse(body);
  if (!result.success)
    throw new ApiError(
      400,
      "invalid_input",
      result.error.issues[0]?.message ?? "Dados inválidos",
    );
  return result.data;
};
const scoped = (ctx: RouteContext, request: FastifyRequest) =>
  ctx.requireActor(request);
function catalog(
  ctx: RouteContext,
  householdId: string,
  id: string | null | undefined,
  kind: string,
  optional = false,
  activeOnly = true,
): void {
  if (!id && optional) return;
  if (
    !id ||
    !ctx.db
      .prepare(
        `SELECT id FROM catalog_entries WHERE id=? AND household_id=? AND kind=?${activeOnly ? " AND archived_at IS NULL" : ""}`,
      )
      .get(id, householdId, kind)
  ) {
    throw new ApiError(
      400,
      "invalid_catalog_reference",
      `Cadastro ${kind} inválido`,
    );
  }
}
function member(
  ctx: RouteContext,
  householdId: string,
  id: string | null | undefined,
): void {
  if (
    id &&
    !ctx.db
      .prepare("SELECT id FROM members WHERE id=? AND household_id=?")
      .get(id, householdId)
  ) {
    throw new ApiError(400, "invalid_member", "Morador inválido");
  }
}
function itemOwned(
  ctx: RouteContext,
  householdId: string,
  id: string,
): PantryItemRow {
  const row = ctx.db
    .prepare("SELECT * FROM pantry_items WHERE id=? AND household_id=?")
    .get(id, householdId) as PantryItemRow | undefined;
  if (!row) throw new ApiError(404, "not_found", "Item não encontrado");
  return row;
}
function balance(
  ctx: RouteContext,
  householdId: string,
  itemId: string,
): bigint {
  const row = ctx.db
    .prepare(
      "SELECT COALESCE(SUM(CASE WHEN kind='in' THEN base_quantity WHEN kind='adjustment' THEN base_quantity ELSE -base_quantity END),0) value FROM pantry_movements WHERE household_id=? AND item_id=? AND cancelled_at IS NULL",
    )
    .get(householdId, itemId) as { value: number };
  return BigInt(row.value);
}
function reversePurchase(
  context: RouteContext,
  input: { householdId: string; memberId: string; purchaseId: string; at: string; reason: string; replacementId?: string; reconciliations?: Array<{ lineId: string; shoppingDeductedQuantity: string }> },
): { replayed: boolean; itemIds: string[]; movementIds: string[] } {
  const { householdId, memberId, purchaseId, at, reason, replacementId } = input;
  const purchase = context.db.prepare("SELECT cancelled_at,replacement_purchase_id FROM pantry_purchases WHERE id=? AND household_id=?").get(purchaseId, householdId) as { cancelled_at: string | null; replacement_purchase_id: string | null } | undefined;
  if (!purchase) throw new ApiError(404, "not_found", "Compra não encontrada");
  if (purchase.cancelled_at || purchase.replacement_purchase_id) {
    if (replacementId) throw new ApiError(409, "purchase_already_replaced", "Esta compra já foi cancelada ou substituída");
    return { replayed: true, itemIds: [], movementIds: [] };
  }
  const lines = context.db.prepare("SELECT id,item_id,shopping_id,shopping_deducted_quantity,shopping_previous_status FROM pantry_purchase_lines WHERE purchase_id=? AND household_id=?").all(purchaseId, householdId) as Array<{ id: string; item_id: string | null; shopping_id: string | null; shopping_deducted_quantity: number | null; shopping_previous_status: string | null }>;
  const overrides = new Map((input.reconciliations ?? []).map((entry) => [entry.lineId, scaled(entry.shoppingDeductedQuantity)]));
  if (new Set((input.reconciliations ?? []).map((entry) => entry.lineId)).size !== (input.reconciliations ?? []).length || (input.reconciliations ?? []).some((entry) => !lines.some((line) => line.id === entry.lineId && line.shopping_id))) throw new ApiError(400, "invalid_reconciliation", "Conciliação aponta para uma linha que não está vinculada a uma pendência");
  if ((input.reconciliations ?? []).some((entry) => { const line = lines.find((candidate) => candidate.id === entry.lineId)!; return line.shopping_deducted_quantity != null && BigInt(line.shopping_deducted_quantity) !== scaled(entry.shoppingDeductedQuantity); })) throw new ApiError(409, "reconciliation_conflict", "A quantidade da conciliação difere do abatimento registrado");
  if (lines.some((line) => line.shopping_id && (line.shopping_deducted_quantity == null && !overrides.has(line.id) || line.shopping_previous_status == null))) throw new ApiError(409, "legacy_purchase_ambiguous", "A compra antiga não registra quanto abateu da pendência; informe a quantidade conciliada para cada linha indicada");
  const movementRows = context.db.prepare("SELECT id,item_id,kind,base_quantity FROM pantry_movements WHERE household_id=? AND purchase_id=? AND cancelled_at IS NULL").all(householdId, purchaseId) as Array<{ id: string; item_id: string; kind: MovementRow["kind"]; base_quantity: number }>;
  if (!replacementId) {
    const effects = new Map<string, bigint>();
    for (const movement of movementRows) effects.set(movement.item_id, (effects.get(movement.item_id) ?? 0n) + BigInt(movement.base_quantity));
    for (const [itemId, delta] of effects) if (balance(context, householdId, itemId) - delta < 0n) throw new ApiError(409, "stock_reconciliation_required", "O cancelamento deixaria o estoque negativo; concilie os movimentos posteriores antes de cancelar");
  }
  for (const line of lines) {
    const deducted = line.shopping_deducted_quantity != null ? BigInt(line.shopping_deducted_quantity) : overrides.get(line.id) ?? null;
    if (!line.shopping_id || deducted == null) continue;
    const pending = context.db.prepare("SELECT quantity,remaining_quantity FROM pantry_shopping WHERE id=? AND household_id=?").get(line.shopping_id, householdId) as { quantity: number | null; remaining_quantity: number | null } | undefined;
    if (!pending || (deducted > 0n && (pending.remaining_quantity == null || (pending.quantity != null && BigInt(pending.remaining_quantity) + deducted > BigInt(pending.quantity))))) throw new ApiError(409, "pending_reconciliation_required", "A pendência atual não comporta a restauração da compra; ajuste a lista antes de cancelar");
    if (deducted === 0n) context.db.prepare("UPDATE pantry_shopping SET status=? WHERE id=? AND household_id=?").run(line.shopping_previous_status, line.shopping_id, householdId);
    else context.db.prepare("UPDATE pantry_shopping SET remaining_quantity=?,status='open' WHERE id=? AND household_id=?").run(toSqlInteger(BigInt(pending!.remaining_quantity!) + deducted), line.shopping_id, householdId);
  }
  for (const movement of movementRows) context.db.prepare("UPDATE pantry_movements SET cancelled_at=?,cancelled_by_member_id=?,cancel_reason=? WHERE id=? AND cancelled_at IS NULL").run(at, memberId, reason, movement.id);
  const shortages = context.db.prepare("SELECT id,resolved_at,resolved_by_member_id FROM pantry_shortages WHERE household_id=? AND resolved_purchase_id=?").all(householdId, purchaseId) as Array<{ id: string; resolved_at: string | null; resolved_by_member_id: string | null }>;
  for (const shortage of shortages) writeAudit(context.db, { householdId, targetKind: "pantry_shortage", targetId: shortage.id, action: "resolution_reverted", memberId, reason, occurredAt: at, details: { resolvedAt: shortage.resolved_at, resolvedByMemberId: shortage.resolved_by_member_id, purchaseId } });
  context.db.prepare("UPDATE pantry_shortages SET resolved_at=NULL,resolved_by_member_id=NULL,resolved_purchase_id=NULL WHERE household_id=? AND resolved_purchase_id=?").run(householdId, purchaseId);
  context.db.prepare("UPDATE pantry_purchases SET cancelled_at=?,cancelled_by_member_id=?,cancel_reason=?,replacement_purchase_id=? WHERE id=? AND household_id=?").run(at, memberId, reason, replacementId ?? null, purchaseId, householdId);
  context.db.prepare("UPDATE finance_invoice_lines SET voided_at=?,voided_by_member_id=? WHERE household_id=? AND purchase_id=? AND voided_at IS NULL").run(at, memberId, householdId, purchaseId);
  writeAudit(context.db, { householdId, targetKind: "pantry_purchase", targetId: purchaseId, action: replacementId ? "replaced" : "cancelled", memberId, reason, occurredAt: at, details: { replacementPurchaseId: replacementId ?? null, movementIds: movementRows.map((movement) => movement.id), reconciliations: input.reconciliations ?? [] } });
  return { replayed: false, itemIds: [...new Set([...movementRows.map((movement) => movement.item_id), ...lines.flatMap((line) => line.item_id ? [line.item_id] : [])])], movementIds: movementRows.map((movement) => movement.id) };
}
export function registerPantryRoutes(
  app: FastifyInstance,
  context: RouteContext,
) {
  app.get("/api/pantry", async (request) => {
    const actor = scoped(context, request);
    const items = (
      context.db
        .prepare(
          "SELECT * FROM pantry_items WHERE household_id=? AND archived_at IS NULL ORDER BY name",
        )
        .all(actor.householdId) as PantryItemRow[]
    ).map((row) => itemDto(context, actor.householdId, row));
    const shortages = (
      context.db
        .prepare(
          "SELECT * FROM pantry_shortages WHERE household_id=? AND resolved_at IS NULL ORDER BY occurred_on DESC",
        )
        .all(actor.householdId) as ShortageRow[]
    ).map(shortageDto);
    const shopping = (
      context.db
        .prepare(
          "SELECT * FROM pantry_shopping WHERE household_id=? AND status='open' ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,created_at",
        )
        .all(actor.householdId) as ShoppingRow[]
    ).map(shoppingDto);
    const purchases = (
      context.db
        .prepare(
          "SELECT * FROM pantry_purchases WHERE household_id=? ORDER BY occurred_on DESC,created_at DESC LIMIT 250",
        )
        .all(actor.householdId) as PurchaseRow[]
    ).map((row) => purchaseDto(context, actor.householdId, row));
    const movements = (
      context.db
        .prepare(
          "SELECT * FROM pantry_movements WHERE household_id=? ORDER BY occurred_on DESC,created_at DESC LIMIT 500",
        )
        .all(actor.householdId) as MovementRow[]
    ).map(movementDto);
    return { items, shortages, shopping, purchases, movements };
  });
  app.post("/api/pantry/items", async (request, reply) => {
    const s = scoped(context, request),
      d = parse(pantryItemInput, request.body),
      id = randomUUID(),
      t = now();
    catalog(context, s.householdId, d.categoryId, "category", true);
    const tracked = d.tracked ?? Boolean(d.unitId);
    if (tracked && !d.unitId)
      throw new ApiError(
        400,
        "tracked_unit_required",
        "Um item com estoque acompanhado precisa de uma unidade ativa",
      );
    catalog(context, s.householdId, d.unitId, "unit", true);
    catalog(context, s.householdId, d.locationId, "location", true);
    for (const c of d.conversions ?? [])
      catalog(context, s.householdId, c.unitId, "unit");
    context.db.transaction(() => {
      for (const tagId of d.tagIds ?? []) catalog(context, s.householdId, tagId, "tag");
      context.db
        .prepare(
          "INSERT INTO pantry_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          s.householdId,
          d.name,
          d.categoryId ?? null,
          d.unitId ?? null,
          d.locationId ?? null,
          d.notes ?? null,
          +tracked,
      +Boolean(d.essential),
      +Boolean(d.occasionalZeroAlert),
          d.lowThreshold ? q(d.lowThreshold) : null,
          d.targetQuantity ? q(d.targetQuantity) : null,
          null,
          t,
          s.memberId,
        );
      for (const c of d.conversions ?? [])
        context.db
          .prepare("INSERT INTO pantry_conversions VALUES(?,?,?,?)")
          .run(s.householdId, id, c.unitId, q(c.factor));
      for (const tagId of d.tagIds ?? [])
        context.db.prepare("INSERT INTO pantry_item_tags(item_id,tag_id) VALUES(?,?)").run(id, tagId);
    })();
    reply.code(201);
    return itemDto(
      context,
      s.householdId,
      itemOwned(context, s.householdId, id),
    );
  });
  app.patch("/api/pantry/items/:id", async (request) => {
    const actor = scoped(context, request);
    const { id } = request.params as { id: string };
    const data = parse(pantryItemPatchInput, request.body);
    const update = context.db.transaction(() => {
      const current = itemOwned(context, actor.householdId, id);
      const hasMovements = Boolean(
        context.db
          .prepare(
            "SELECT 1 FROM pantry_movements WHERE household_id=? AND item_id=? LIMIT 1",
          )
          .get(actor.householdId, id),
      );
      if (data.categoryId !== undefined)
        catalog(
          context,
          actor.householdId,
          data.categoryId,
          "category",
          true,
          data.categoryId !== current.category_id,
        );
      if (data.unitId !== undefined)
        catalog(
          context,
          actor.householdId,
          data.unitId,
          "unit",
          true,
          data.unitId !== current.unit_id,
        );
      if (data.locationId !== undefined)
        catalog(
          context,
          actor.householdId,
          data.locationId,
          "location",
          true,
          data.locationId !== current.location_id,
        );
      if (data.tagIds !== undefined) {
        const existingTagIds = context.db.prepare("SELECT tag_id FROM pantry_item_tags WHERE item_id=?").all(id).map((row) => (row as { tag_id: string }).tag_id);
        for (const tagId of data.tagIds) catalog(context, actor.householdId, tagId, "tag", false, existingTagIds.includes(tagId) ? false : true);
      }
      if (
        data.unitId !== undefined &&
        data.unitId !== current.unit_id &&
        hasMovements
      ) {
        throw new ApiError(
          409,
          "unit_in_use",
          "Não é possível alterar a unidade base após registrar movimentos",
        );
      }
      if (data.conversions !== undefined) {
        const existingConversions = context.db
          .prepare(
            "SELECT unit_id, factor FROM pantry_conversions WHERE household_id=? AND item_id=? ORDER BY unit_id",
          )
          .all(actor.householdId, id) as Array<{
          unit_id: string;
          factor: number;
        }>;
        const requestedConversions = [...data.conversions]
          .map((conversion) => ({
            unit_id: conversion.unitId,
            factor: q(conversion.factor),
          }))
          .sort((left, right) => left.unit_id.localeCompare(right.unit_id));
        const conversionsUnchanged =
          existingConversions.length === requestedConversions.length &&
          existingConversions.every(
            (conversion, index) =>
              conversion.unit_id === requestedConversions[index]?.unit_id &&
              conversion.factor === requestedConversions[index]?.factor,
          );
        if (hasMovements && !conversionsUnchanged)
          throw new ApiError(
            409,
            "conversions_in_use",
            "Não é possível alterar ou remover conversões após registrar movimentos",
          );
        for (const conversion of data.conversions) {
          const existing = existingConversions.find(
            (candidate) => candidate.unit_id === conversion.unitId,
          );
          catalog(
            context,
            actor.householdId,
            conversion.unitId,
            "unit",
            false,
            !existing || existing.factor !== q(conversion.factor),
          );
        }
      }
      const updates: Array<[string, string | number | null | undefined]> = [
        ["name", data.name],
        ["category_id", data.categoryId],
        ["unit_id", data.unitId],
        ["location_id", data.locationId],
        ["notes", data.notes],
        [
          "tracked",
          data.tracked === undefined ? undefined : Number(data.tracked),
        ],
        [
          "essential",
          data.essential === undefined ? undefined : Number(data.essential),
        ],
        [
          "occasional_zero_alert",
          data.occasionalZeroAlert === undefined
            ? undefined
            : Number(data.occasionalZeroAlert),
        ],
        [
          "low_threshold",
          data.lowThreshold === undefined
            ? undefined
            : data.lowThreshold === null
              ? null
              : q(data.lowThreshold),
        ],
        [
          "target_quantity",
          data.targetQuantity === undefined
            ? undefined
            : data.targetQuantity === null
              ? null
              : q(data.targetQuantity),
        ],
        ["archived_at", data.archivedAt],
      ];
      const nextUnitId = data.unitId === undefined ? current.unit_id : data.unitId;
      const nextTracked = data.tracked === undefined ? Boolean(current.tracked) : data.tracked;
      if (nextTracked && !nextUnitId)
        throw new ApiError(
          400,
          "tracked_unit_required",
          "Um item com estoque acompanhado precisa de uma unidade ativa",
        );
      if (nextTracked)
        catalog(
          context,
          actor.householdId,
          nextUnitId,
          "unit",
          false,
          !current.tracked || nextUnitId !== current.unit_id,
        );
      for (const [column, value] of updates) {
        if (value !== undefined)
          context.db
            .prepare(
              `UPDATE pantry_items SET ${column}=? WHERE id=? AND household_id=?`,
            )
            .run(value, id, actor.householdId);
      }
      if (data.conversions) {
        context.db
          .prepare(
            "DELETE FROM pantry_conversions WHERE item_id=? AND household_id=?",
          )
          .run(id, actor.householdId);
        for (const conversion of data.conversions) {
          context.db
            .prepare("INSERT INTO pantry_conversions VALUES(?,?,?,?)")
            .run(
              actor.householdId,
              id,
              conversion.unitId,
              q(conversion.factor),
            );
        }
      }
      if (data.tagIds !== undefined) {
        context.db.prepare("DELETE FROM pantry_item_tags WHERE item_id=?").run(id);
        for (const tagId of data.tagIds) context.db.prepare("INSERT INTO pantry_item_tags(item_id,tag_id) VALUES(?,?)").run(id, tagId);
      }
      return itemOwned(context, actor.householdId, id);
    });
    return itemDto(context, actor.householdId, update.immediate());
  });
  app.post("/api/pantry/movements", async (request, reply) => {
    const s = scoped(context, request),
      d = parse(movementInput, request.body);
    const it = itemOwned(context, s.householdId, d.itemId);
    if (!it.tracked || !it.unit_id)
      throw new ApiError(
        409,
        "untracked_item",
        "Este item não acompanha estoque e não aceita movimentos",
      );
    member(context, s.householdId, d.memberId);
    const original = scaled(d.quantity);
    let baseQuantity = toBase(
      context,
      s.householdId,
      d.itemId,
      d.unitId,
      original,
      it.unit_id,
    );
    if (d.kind === "adjustment")
      baseQuantity -= balance(context, s.householdId, d.itemId);
    if (
      (d.kind === "consume" || d.kind === "loss") &&
      balance(context, s.householdId, d.itemId) < baseQuantity
    )
      throw new ApiError(
        409,
        "insufficient_stock",
        "O movimento deixaria o saldo negativo",
      );
    if (
      d.kind === "adjustment" &&
      balance(context, s.householdId, d.itemId) + baseQuantity < 0n
    )
      throw new ApiError(
        409,
        "insufficient_stock",
        "O ajuste deixaria o saldo negativo",
      );
    const id = randomUUID(),
      t = now();
    context.db.transaction(() => {
      if ((d.kind === "consume" || d.kind === "loss") && balance(context, s.householdId, d.itemId) < baseQuantity)
        throw new ApiError(409, "insufficient_stock", "O movimento deixaria o saldo negativo");
      context.db.prepare("INSERT INTO pantry_movements (id,household_id,item_id,kind,quantity,base_quantity,unit_id,occurred_on,member_id,notes,created_at,created_by_member_id,purchase_id,cancelled_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, s.householdId, d.itemId, d.kind, toSqlInteger(original), toSqlInteger(baseQuantity), d.unitId, d.occurredOn, d.memberId ?? s.memberId, d.notes ?? null, t, s.memberId, null, null);
    }).immediate();
    reply.code(201);
    return {
      id,
      itemId: d.itemId,
      kind: d.kind,
      quantity: decimal(original),
      unitId: d.unitId,
      occurredOn: d.occurredOn,
      memberId: d.memberId ?? s.memberId,
      notes: d.notes ?? null,
      createdAt: t,
      createdByMemberId: s.memberId,
    };
  });
  app.post("/api/pantry/movements/:id/cancel", async (request) => {
    const s = scoped(context, request), { id } = request.params as { id: string };
    const { reason } = parse(movementCancellationInput, request.body);
    return context.db.transaction(() => {
      const row = context.db.prepare("SELECT * FROM pantry_movements WHERE id=? AND household_id=?").get(id, s.householdId) as MovementRow | undefined;
      if (!row) throw new ApiError(404, "not_found", "Movimento não encontrado");
      if (row.purchase_id) throw new ApiError(409, "purchase_movement", "Movimentos de compra devem ser cancelados pela própria compra");
      if (row.cancelled_at) return { id, cancelled: true, replayed: true };
      const projected = balance(context, s.householdId, row.item_id) - (row.kind === "in" || row.kind === "adjustment" ? BigInt(row.base_quantity) : -BigInt(row.base_quantity));
      if (projected < 0n) throw new ApiError(409, "insufficient_stock", "O cancelamento deixaria o saldo negativo; concilie os movimentos primeiro");
      const at = now();
      context.db.prepare("UPDATE pantry_movements SET cancelled_at=?,cancelled_by_member_id=?,cancel_reason=? WHERE id=? AND household_id=? AND cancelled_at IS NULL").run(at, s.memberId, reason, id, s.householdId);
      writeAudit(context.db, { householdId: s.householdId, targetKind: "pantry_movement", targetId: id, action: "cancelled", memberId: s.memberId, reason, occurredAt: at });
      return { id, cancelled: true, replayed: false };
    }).immediate();
  });
  app.post("/api/pantry/movements/:id/replace", async (request) => {
    const s = scoped(context, request), { id } = request.params as { id: string };
    const { reason, replacement } = parse(movementCorrectionInput, request.body);
    const item = itemOwned(context, s.householdId, replacement.itemId);
    if (!item.tracked || !item.unit_id)
      throw new ApiError(
        409,
        "untracked_item",
        "Este item não acompanha estoque e não aceita movimentos",
      );
    member(context, s.householdId, replacement.memberId);
    const original = scaled(replacement.quantity);
    const baseTarget = toBase(context, s.householdId, replacement.itemId, replacement.unitId, original, item.unit_id);
    const newId = randomUUID(), at = now();
    return context.db.transaction(() => {
      const prior = context.db.prepare("SELECT * FROM pantry_movements WHERE id=? AND household_id=?").get(id, s.householdId) as MovementRow | undefined;
      if (!prior) throw new ApiError(404, "not_found", "Movimento não encontrado");
      if (prior.purchase_id) throw new ApiError(409, "purchase_movement", "Movimentos de compra devem ser corrigidos pela própria compra");
      if (prior.cancelled_at) throw new ApiError(409, "movement_already_cancelled", "O movimento já foi cancelado");
      const priorEffect = prior.kind === "consume" || prior.kind === "loss" ? -BigInt(prior.base_quantity) : BigInt(prior.base_quantity);
      const balanceWithoutPrior = balance(context, s.householdId, prior.item_id) - priorEffect;
      const baseQuantity = replacement.kind === "adjustment" ? baseTarget - (prior.item_id === replacement.itemId ? balanceWithoutPrior : balance(context, s.householdId, replacement.itemId)) : baseTarget;
      const nextEffect = replacement.kind === "consume" || replacement.kind === "loss" ? -baseQuantity : baseQuantity;
      const priorProjected = balanceWithoutPrior;
      const nextProjected = (prior.item_id === replacement.itemId ? priorProjected : balance(context, s.householdId, replacement.itemId)) + nextEffect;
      if (priorProjected < 0n || nextProjected < 0n) throw new ApiError(409, "insufficient_stock", "A correção deixaria o saldo negativo");
      context.db.prepare("UPDATE pantry_movements SET cancelled_at=?,cancelled_by_member_id=?,cancel_reason=? WHERE id=? AND household_id=? AND cancelled_at IS NULL").run(at, s.memberId, reason, id, s.householdId);
      context.db.prepare("INSERT INTO pantry_movements (id,household_id,item_id,kind,quantity,base_quantity,unit_id,occurred_on,member_id,notes,created_at,created_by_member_id,purchase_id,cancelled_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(newId, s.householdId, replacement.itemId, replacement.kind, toSqlInteger(original), toSqlInteger(baseQuantity), replacement.unitId, replacement.occurredOn, replacement.memberId ?? s.memberId, replacement.notes ?? null, at, s.memberId, null, null);
      writeAudit(context.db, { householdId: s.householdId, targetKind: "pantry_movement", targetId: id, action: "replaced", memberId: s.memberId, reason, occurredAt: at, details: { replacementMovementId: newId, prior: { itemId: prior.item_id, kind: prior.kind, baseQuantity: prior.base_quantity } } });
      return movementDto(context.db.prepare("SELECT * FROM pantry_movements WHERE id=?").get(newId) as MovementRow);
    }).immediate();
  });
  app.post("/api/pantry/shortages", async (request, reply) => {
    const s = scoped(context, request),
      d = parse(shortageInput, request.body);
    if (d.itemId) itemOwned(context, s.householdId, d.itemId);
    member(context, s.householdId, d.memberId);
    const id = randomUUID(),
      t = now();
    context.db
      .prepare("INSERT INTO pantry_shortages (id,household_id,item_id,description,occurred_on,member_id,notes,created_at,created_by_member_id,resolved_at,resolved_by_member_id,resolved_purchase_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(
        id,
        s.householdId,
        d.itemId ?? null,
        d.description ?? null,
        d.occurredOn,
        d.memberId ?? s.memberId,
        d.notes ?? null,
        t,
        s.memberId,
        null,
        null,
        null,
      );
    reply.code(201);
    return {
      id,
      ...d,
      itemId: d.itemId ?? null,
      description: d.description ?? null,
      notes: d.notes ?? null,
      memberId: d.memberId ?? s.memberId,
      createdAt: t,
      createdByMemberId: s.memberId,
      resolvedAt: null,
      resolvedByMemberId: null,
    };
  });
  app.post("/api/pantry/shortages/:id/resolve", async (request) => {
    const s = scoped(context, request),
      { id } = request.params as { id: string },
      t = now();
    const r = context.db
      .prepare(
        "UPDATE pantry_shortages SET resolved_at=?,resolved_by_member_id=? WHERE id=? AND household_id=? AND resolved_at IS NULL",
      )
      .run(t, s.memberId, id, s.householdId);
    if (!r.changes)
      throw new ApiError(404, "not_found", "Falta aberta não encontrada");
    return { id, resolvedAt: t, resolvedByMemberId: s.memberId };
  });
  app.get("/api/pantry/shortages/history", async (request) => {
    const s = scoped(context, request);
    const rows = context.db.prepare("SELECT * FROM pantry_shortages WHERE household_id=? ORDER BY occurred_on DESC,created_at DESC").all(s.householdId) as ShortageRow[];
    return rows.map(shortageDto);
  });
  app.post("/api/pantry/shopping", async (request, reply) => {
    const s = scoped(context, request),
      d = parse(shoppingInput, request.body);
    let shortageItemId: string | null = null;
    if (d.shortageId) {
      const shortage = context.db.prepare("SELECT item_id,resolved_at FROM pantry_shortages WHERE id=? AND household_id=?").get(d.shortageId, s.householdId) as { item_id: string | null; resolved_at: string | null } | undefined;
      if (!shortage || shortage.resolved_at) throw new ApiError(400, "invalid_shortage", "Falta aberta inválida");
      shortageItemId = shortage.item_id;
      if (d.itemId && shortage.item_id && d.itemId !== shortage.item_id) throw new ApiError(400, "shortage_item_mismatch", "O item da pendência não corresponde à falta");
      const existing = context.db.prepare("SELECT * FROM pantry_shopping WHERE household_id=? AND shortage_id=? AND status='open' ORDER BY created_at LIMIT 1").get(s.householdId, d.shortageId) as ShoppingRow | undefined;
      if (existing) return shoppingDto(existing);
    }
    const itemId = d.itemId ?? shortageItemId;
    if (itemId) itemOwned(context, s.householdId, itemId);
    member(context, s.householdId, d.assignedMemberId);
    if (d.unitId) catalog(context, s.householdId, d.unitId, "unit");
    const id = randomUUID(),
      t = now(),
      amount = d.quantity ? q(d.quantity) : null;
    context.db
      .prepare(
        "INSERT INTO pantry_shopping VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        id,
        s.householdId,
        itemId ?? null,
        d.description ?? null,
        d.shortageId ?? null,
        amount,
        amount,
        d.unitId ?? null,
        d.priority,
        d.assignedMemberId ?? null,
        d.notes ?? null,
        "open",
        t,
        s.memberId,
      );
    reply.code(201);
    return {
      id,
      ...d,
      itemId: itemId ?? null,
      quantity: d.quantity ?? null,
      remainingQuantity: d.quantity ?? null,
      status: "open",
      createdAt: t,
      createdByMemberId: s.memberId,
    };
  });
  app.patch("/api/pantry/shopping/:id", async (request) => {
    const actor = scoped(context, request);
    const { id } = request.params as { id: string };
    const data = parse(shoppingPatchInput, request.body);
    const update = context.db.transaction(() => {
      const row = context.db
        .prepare("SELECT * FROM pantry_shopping WHERE id=? AND household_id=?")
        .get(id, actor.householdId) as Record<string, unknown> | undefined;
      if (!row)
        throw new ApiError(404, "not_found", "Pendência não encontrada");
      if (data.itemId) itemOwned(context, actor.householdId, data.itemId);
      if (data.unitId)
        catalog(context, actor.householdId, data.unitId, "unit");
      if (data.assignedMemberId)
        member(context, actor.householdId, data.assignedMemberId);
      if (
        data.shortageId &&
        !context.db
          .prepare(
            "SELECT id FROM pantry_shortages WHERE id=? AND household_id=?",
          )
          .get(data.shortageId, actor.householdId)
      ) {
        throw new ApiError(400, "invalid_shortage", "Falta inválida");
      }
      const nextItemId =
        data.itemId === undefined
          ? (row.item_id as string | null)
          : data.itemId;
      const nextUnitId =
        data.unitId === undefined
          ? (row.unit_id as string | null)
          : data.unitId;
      if (nextItemId && nextUnitId) {
        const item = itemOwned(context, actor.householdId, nextItemId);
        if (nextUnitId !== item.unit_id) {
          const exists = context.db
            .prepare(
              "SELECT 1 FROM pantry_conversions WHERE household_id=? AND item_id=? AND unit_id=?",
            )
            .get(actor.householdId, nextItemId, nextUnitId);
          if (!exists)
            throw new ApiError(
              400,
              "invalid_conversion",
              "Unidade sem conversão cadastrada",
            );
        }
      }
      const oldQuantity =
        row.quantity == null ? null : BigInt(row.quantity as number);
      const oldRemaining =
        row.remaining_quantity == null
          ? null
          : BigInt(row.remaining_quantity as number);
      let remaining = oldRemaining;
      const purchased =
        oldQuantity !== null && oldRemaining !== null
          ? oldQuantity - oldRemaining
          : 0n;
      if (
        purchased > 0n &&
        ((data.itemId !== undefined && data.itemId !== row.item_id) ||
          (data.unitId !== undefined && data.unitId !== row.unit_id))
      ) {
        throw new ApiError(
          409,
          "shopping_has_purchases",
          "Não é possível trocar item ou unidade após registrar compra parcial",
        );
      }
      if (data.quantity !== undefined) {
        const nextQuantity =
          data.quantity === null ? null : scaled(data.quantity);
        if (
          oldQuantity !== null &&
          oldRemaining !== null &&
          nextQuantity !== null
        ) {
          if (nextQuantity < purchased)
            throw new ApiError(
              409,
              "quantity_below_purchased",
              "A quantidade não pode ser menor que o já comprado",
            );
          remaining = nextQuantity - purchased;
        } else {
          if (purchased > 0n && nextQuantity === null) {
            throw new ApiError(
              409,
              "quantity_below_purchased",
              "Não é possível remover a quantidade após registrar compra parcial",
            );
          }
          remaining = nextQuantity;
        }
      }
      const updates: Array<[string, unknown]> = [
        ["item_id", data.itemId],
        ["description", data.description],
        ["shortage_id", data.shortageId],
        [
          "quantity",
          data.quantity === undefined
            ? undefined
            : data.quantity === null
              ? null
              : q(data.quantity),
        ],
        [
          "remaining_quantity",
          data.quantity === undefined
            ? undefined
            : remaining === null
              ? null
              : toSqlInteger(remaining),
        ],
        ["unit_id", data.unitId],
        ["priority", data.priority],
        ["assigned_member_id", data.assignedMemberId],
        ["notes", data.notes],
        [
          "status",
          data.status ??
            (data.quantity !== undefined && remaining !== null && remaining > 0n
              ? "open"
              : undefined),
        ],
      ];
      for (const [column, value] of updates) {
        if (value !== undefined)
          context.db
            .prepare(
              `UPDATE pantry_shopping SET ${column}=? WHERE id=? AND household_id=?`,
            )
            .run(value, id, actor.householdId);
      }
      return context.db
        .prepare("SELECT * FROM pantry_shopping WHERE id=? AND household_id=?")
        .get(id, actor.householdId);
    });
    const updated = update.immediate() as ShoppingRow | undefined;
    if (!updated)
      throw new ApiError(
        500,
        "update_failed",
        "Não foi possível atualizar a pendência",
      );
    return shoppingDto(updated);
  });
  app.get("/api/pantry/shopping/history", async (request) => {
    const s = scoped(context, request);
    const rows = context.db.prepare("SELECT * FROM pantry_shopping WHERE household_id=? ORDER BY created_at DESC").all(s.householdId) as ShoppingRow[];
    return rows.map(shoppingDto);
  });
  const handlePurchase = async (request: FastifyRequest, reply: import("fastify").FastifyReply) => {
    const actor = scoped(context, request);
    const correctionId = (request.params as { id?: string }).id;
    const correction = correctionId ? parse(purchaseCorrectionInput, request.body) : null;
    const correctionReason = correction?.reason;
    const correctionReconciliations = correction?.reconciliations ?? [];
    const data = correction ? correction.replacement : parse(purchaseInput, request.body);
    member(context, actor.householdId, data.buyerMemberId);
    member(context, actor.householdId, data.payerMemberId);
    catalog(context, actor.householdId, data.storeId, "store", true);
    catalog(
      context,
      actor.householdId,
      data.paymentMethodId,
      "payment_method",
      true,
    );
    catalog(
      context,
      actor.householdId,
      data.instrumentId,
      "payment_instrument",
      true,
    );

    const payloadHash = createHash("sha256")
      .update(JSON.stringify(correction ? { purchase: data, reason: correctionReason, reconciliations: correctionReconciliations } : data))
      .digest("hex");
    const purchaseId = randomUUID();
    const createdAt = now();
    const createPurchase = context.db.transaction(() => {
      const existing = context.db
        .prepare(
          "SELECT id, payload_hash FROM pantry_purchases WHERE household_id=? AND idempotency_key=?",
        )
        .get(actor.householdId, data.idempotencyKey) as
        { id: string; payload_hash: string } | undefined;
      if (existing) {
        if (existing.payload_hash !== payloadHash) {
          throw new ApiError(
            409,
            "idempotency_conflict",
            "Chave de idempotência reutilizada com dados diferentes",
          );
        }
        if (correctionId) {
          const old = context.db.prepare("SELECT replacement_purchase_id FROM pantry_purchases WHERE id=? AND household_id=?").get(correctionId, actor.householdId) as { replacement_purchase_id: string | null } | undefined;
          if (!old || old.replacement_purchase_id !== existing.id) throw new ApiError(409, "idempotency_conflict", "A chave de idempotência pertence a outra correção");
        }
        return { id: existing.id, replayed: true };
      }

      let priorItemIds: string[] = [];
      if (correctionId) {
        const reversed = reversePurchase(context, { householdId: actor.householdId, memberId: actor.memberId, purchaseId: correctionId, at: createdAt, reason: correctionReason!, replacementId: purchaseId, reconciliations: correctionReconciliations });
        priorItemIds = reversed.itemIds;
      }

      context.db
        .prepare(
          "INSERT INTO pantry_purchases (id,household_id,occurred_on,buyer_member_id,payer_member_id,store_id,total_cents,paid_on,payment_method_id,instrument_id,notes,idempotency_key,payload_hash,created_at,created_by_member_id,payment_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          purchaseId,
          actor.householdId,
          data.occurredOn,
          data.buyerMemberId ?? actor.memberId,
          data.payerMemberId ?? null,
          data.storeId ?? null,
          data.totalCents ?? null,
          data.paidOn ?? null,
          data.paymentMethodId ?? null,
          data.instrumentId ?? null,
          data.notes ?? null,
          data.idempotencyKey,
          payloadHash,
          createdAt,
          actor.memberId,
          data.paymentMethodId
            ? (context.db.prepare("SELECT payment_mode FROM catalog_entries WHERE id=? AND household_id=?").get(data.paymentMethodId, actor.householdId) as { payment_mode: string | null }).payment_mode
            : null,
        );

      for (const line of data.lines) {
        const item = line.itemId
          ? itemOwned(context, actor.householdId, line.itemId)
          : null;
        if (line.unitId)
          catalog(context, actor.householdId, line.unitId, "unit");
        let shopping: Record<string, unknown> | undefined;
        if (line.shoppingId) {
          shopping = context.db
            .prepare(
              "SELECT * FROM pantry_shopping WHERE id=? AND household_id=? AND status='open'",
            )
            .get(line.shoppingId, actor.householdId) as
            Record<string, unknown> | undefined;
          if (!shopping)
            throw new ApiError(
              400,
              "invalid_shopping",
              "Pendência não está aberta",
            );
          if (shopping.item_id && shopping.item_id !== line.itemId) {
            throw new ApiError(
              400,
              "shopping_item_mismatch",
              "Item não corresponde à pendência",
            );
          }
        }
        const chosenUnitId =
          line.unitId ??
          (shopping?.unit_id as string | undefined) ??
          (item?.unit_id as string | undefined) ??
          null;
        const stockTracked = Boolean(item?.tracked && item.unit_id);
        if (
          shopping &&
          !stockTracked &&
          chosenUnitId !== (shopping.unit_id as string | null)
        ) {
          throw new ApiError(
            400,
            "shopping_unit_mismatch",
            "A unidade da compra precisa corresponder exatamente à unidade da pendência quando o item não acompanha estoque",
          );
        }
        const originalQuantity = scaled(line.quantity);
        const baseQuantity =
          stockTracked && item && chosenUnitId
            ? toBase(
                context,
                actor.householdId,
                line.itemId!,
                chosenUnitId,
                originalQuantity,
                item.unit_id!,
              )
            : originalQuantity;
        let deductedQuantity: bigint | null = shopping ? 0n : null;
        if (shopping?.remaining_quantity != null) {
          let deducted = originalQuantity;
          if (stockTracked && item) {
            if (!shopping.unit_id) {
              // The pending quantity has no unit, so its value cannot be
              // compared with a tracked purchase in any unit.
              deducted = 0n;
            } else if (chosenUnitId) {
              deducted = fromBase(
                context,
                actor.householdId,
                line.itemId!,
                shopping.unit_id as string,
                baseQuantity,
                item.unit_id!,
              );
            }
          }
          if (BigInt(shopping.remaining_quantity as number) < deducted) {
            throw new ApiError(
              400,
              "purchase_exceeds_remaining",
              "Quantidade supera o restante da pendência",
            );
          }
          deductedQuantity = deducted;
        }

        context.db
          .prepare(
            "INSERT INTO pantry_purchase_lines (id,household_id,purchase_id,item_id,description,quantity,unit_id,line_cents,shopping_id,base_quantity,base_unit_id,shopping_deducted_quantity,shopping_previous_status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
          )
          .run(
            randomUUID(),
            actor.householdId,
            purchaseId,
            line.itemId ?? null,
            line.description ?? null,
            toSqlInteger(originalQuantity),
            chosenUnitId,
            line.lineCents ?? null,
            line.shoppingId ?? null,
            stockTracked ? toSqlInteger(baseQuantity) : null,
            stockTracked ? item?.unit_id ?? null : null,
            deductedQuantity === null ? null : toSqlInteger(deductedQuantity),
            shopping ? shopping.status : null,
          );
        if (stockTracked && item && chosenUnitId) {
          context.db
            .prepare(
            "INSERT INTO pantry_movements (id,household_id,item_id,kind,quantity,base_quantity,unit_id,occurred_on,member_id,notes,created_at,created_by_member_id,purchase_id,cancelled_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            )
            .run(
              randomUUID(),
              actor.householdId,
              line.itemId,
              "in",
              toSqlInteger(originalQuantity),
              toSqlInteger(baseQuantity),
              chosenUnitId,
              data.occurredOn,
              data.buyerMemberId ?? actor.memberId,
              null,
              createdAt,
              actor.memberId,
              purchaseId,
              null,
            );
        }
        if (line.shoppingId && shopping) {
          if (shopping.remaining_quantity == null) {
            context.db
              .prepare(
                "UPDATE pantry_shopping SET status='completed' WHERE id=? AND household_id=?",
              )
              .run(line.shoppingId, actor.householdId);
          } else {
            let deducted = originalQuantity;
            if (stockTracked && item) {
              if (!shopping.unit_id) {
                deducted = 0n;
              } else if (chosenUnitId) {
                deducted = fromBase(
                  context,
                  actor.householdId,
                  line.itemId!,
                  shopping.unit_id as string,
                  baseQuantity,
                  item.unit_id!,
                );
              }
            }
            const remaining =
              BigInt(shopping.remaining_quantity as number) - deducted;
            context.db
              .prepare(
                "UPDATE pantry_shopping SET remaining_quantity=?,status=? WHERE id=? AND household_id=?",
              )
              .run(
                toSqlInteger(remaining),
                remaining === 0n ? "completed" : "open",
                line.shoppingId,
                actor.householdId,
              );
          }
        }
      }
      for (const shortageId of data.resolveShortageIds) {
        const shortage = context.db.prepare("SELECT item_id,description FROM pantry_shortages WHERE id=? AND household_id=? AND resolved_at IS NULL").get(shortageId, actor.householdId) as { item_id: string | null; description: string | null } | undefined;
        const linkedPendings = context.db.prepare("SELECT id FROM pantry_shopping WHERE household_id=? AND shortage_id=?").all(actor.householdId, shortageId) as { id: string }[];
        const linkedIds = new Set(linkedPendings.map((pending) => pending.id));
        const matchesAcquisition = data.lines.some((line) => shortage?.item_id
          ? line.itemId === shortage.item_id
          : (line.shoppingId && linkedIds.has(line.shoppingId)) || (!!shortage?.description && line.description?.trim().toLocaleLowerCase("pt-BR") === shortage.description.trim().toLocaleLowerCase("pt-BR")));
        if (!shortage || !matchesAcquisition) throw new ApiError(400, "invalid_shortage", "A falta precisa estar aberta e vinculada ao item, descrição ou pendência desta compra");
        const result = context.db
          .prepare(
            "UPDATE pantry_shortages SET resolved_at=?,resolved_by_member_id=?,resolved_purchase_id=? WHERE id=? AND household_id=? AND resolved_at IS NULL",
          )
          .run(createdAt, actor.memberId, purchaseId, shortageId, actor.householdId);
        if (!result.changes)
          throw new ApiError(400, "invalid_shortage", "Falta aberta inválida");
      }
      if (correctionId) {
        const affected = new Set([...priorItemIds, ...data.lines.map((line) => line.itemId).filter((id): id is string => !!id)]);
        for (const itemId of affected) if (balance(context, actor.householdId, itemId) < 0n) throw new ApiError(409, "stock_reconciliation_required", `A correção deixaria o saldo de ${itemOwned(context, actor.householdId, itemId).name} negativo; concilie os movimentos antes de confirmar`);
      }
      return { id: purchaseId, replayed: false };
    });
    const result = createPurchase.immediate();
    if (!result.replayed) reply.code(201);
    const purchase = context.db
      .prepare("SELECT * FROM pantry_purchases WHERE id=? AND household_id=?")
      .get(result.id, actor.householdId);
    if (!purchase)
      throw new ApiError(
        500,
        "purchase_missing",
        "Compra confirmada não encontrada",
      );
    return {
      ...purchaseDto(context, actor.householdId, purchase as PurchaseRow),
      replayed: result.replayed,
    };
  };
  app.post("/api/pantry/purchases", handlePurchase);
  app.post("/api/pantry/purchases/:id/replace", handlePurchase);

  app.post("/api/pantry/purchases/:id/cancel", async (request) => {
    const s = scoped(context, request), { id } = request.params as { id: string };
    const { reason, reconciliations = [] } = parse(purchaseCancellationInput, request.body);
    return context.db.transaction(() => {
      const at = now();
      const result = reversePurchase(context, { householdId: s.householdId, memberId: s.memberId, purchaseId: id, at, reason, reconciliations });
      return { id, cancelled: true, replayed: result.replayed };
    }).immediate();
  });

  app.get("/api/pantry/items/:id/history", async (request) => {
    const s = scoped(context, request), { id } = request.params as { id: string };
    const filters = parse(pantryItemHistoryQuery, request.query);
    const item = itemOwned(context, s.householdId, id);
    const conditions = ["l.household_id=?", "l.item_id=?"];
    const values: unknown[] = [s.householdId, id];
    if (filters.from) { conditions.push("p.occurred_on>=?"); values.push(filters.from); }
    if (filters.to) { conditions.push("p.occurred_on<=?"); values.push(filters.to); }
    if (filters.memberId) { conditions.push("p.buyer_member_id=?"); values.push(filters.memberId); }
    if (filters.categoryId) { conditions.push("i.category_id=?"); values.push(filters.categoryId); }
    if (filters.storeId) { conditions.push("p.store_id=?"); values.push(filters.storeId); }
    const rows = context.db.prepare(`SELECT l.id line_id,l.purchase_id,l.quantity,l.unit_id,l.base_quantity,l.base_unit_id,l.line_cents,p.occurred_on,p.store_id,p.buyer_member_id,p.created_by_member_id,p.cancelled_at,p.cancel_reason FROM pantry_purchase_lines l JOIN pantry_purchases p ON p.id=l.purchase_id AND p.household_id=l.household_id JOIN pantry_items i ON i.id=l.item_id AND i.household_id=l.household_id WHERE ${conditions.join(" AND ")} ORDER BY p.occurred_on DESC,p.created_at DESC`).all(...values) as Array<{ line_id: string; purchase_id: string; quantity: number; unit_id: string | null; base_quantity: number | null; base_unit_id: string | null; line_cents: number | null; occurred_on: string; store_id: string | null; buyer_member_id: string | null; created_by_member_id: string; cancelled_at: string | null; cancel_reason: string | null }>;
    const purchases = rows.map((row) => ({ purchaseId: row.purchase_id, occurredOn: row.occurred_on, storeId: row.store_id, buyerMemberId: row.buyer_member_id, createdByMemberId: row.created_by_member_id, lineId: row.line_id, quantity: decimal(BigInt(row.quantity))!, unitId: row.unit_id, baseQuantity: row.base_quantity == null ? null : decimal(BigInt(row.base_quantity)), baseUnitId: row.base_unit_id, lineCents: row.line_cents, unitPriceCents: row.line_cents != null && row.base_quantity != null && row.base_quantity > 0 ? Math.round(row.line_cents * 1_000_000 / row.base_quantity) : null, cancelledAt: row.cancelled_at, cancellationReason: row.cancel_reason }));
    return { itemId: item.id, lastPurchase: purchases.find((purchase) => !purchase.cancelledAt) ?? null, purchases };
  });
}
