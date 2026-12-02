import type { RouteContext } from "../core/context.js";
import type { PantryItemView } from "../../shared/pantry.js";
import { decimal } from "./quantity.js";
import type {
  MovementRow,
  PantryItemRow,
  PurchaseLineRow,
  PurchaseRow,
  ShoppingRow,
  ShortageRow,
} from "./db-types.js";

export function itemDto(
  context: RouteContext,
  householdId: string,
  row: PantryItemRow,
): PantryItemView {
  const balanceRow = context.db
    .prepare(
      "SELECT COALESCE(SUM(CASE WHEN kind='in' THEN base_quantity WHEN kind='adjustment' THEN base_quantity ELSE -base_quantity END),0) value FROM pantry_movements WHERE household_id=? AND item_id=? AND cancelled_at IS NULL",
    )
    .get(householdId, row.id) as { value: number };
  const balance = row.tracked ? BigInt(balanceRow.value) : null;
  const threshold =
    row.low_threshold === null ? null : BigInt(row.low_threshold);
  const target =
    row.target_quantity === null ? null : BigInt(row.target_quantity);
  const out = balance !== null && balance <= 0n;
  const low = balance !== null && !out && threshold !== null && balance <= threshold;
  const conversions = context.db
    .prepare(
      "SELECT unit_id, factor FROM pantry_conversions WHERE household_id=? AND item_id=?",
    )
    .all(householdId, row.id) as { unit_id: string; factor: number }[];
  const tagIds = context.db
    .prepare("SELECT tag_id FROM pantry_item_tags WHERE item_id=? ORDER BY tag_id")
    .all(row.id) as { tag_id: string }[];
  return {
    id: row.id,
    name: row.name,
    categoryId: row.category_id,
    tagIds: tagIds.map(({ tag_id }) => tag_id),
    unitId: row.unit_id,
    locationId: row.location_id,
    notes: row.notes,
    tracked: Boolean(row.tracked),
    essential: Boolean(row.essential),
    occasionalZeroAlert: Boolean(row.occasional_zero_alert),
    lowThreshold: decimal(threshold),
    targetQuantity: decimal(target),
    archivedAt: row.archived_at,
    balance: balance === null ? null : decimal(balance)!,
    alert:
      row.tracked &&
      ((out && (row.essential || row.occasional_zero_alert)) || low)
        ? out
          ? "out"
          : "low"
        : null,
    suggestedQuantity:
      balance !== null && target !== null && target > balance
        ? decimal(target - balance)
        : null,
    conversions: conversions.map((item) => ({
      unitId: item.unit_id,
      factor: decimal(BigInt(item.factor))!,
    })),
    createdAt: row.created_at,
    createdByMemberId: row.created_by_member_id,
  };
}
export function movementDto(row: MovementRow) {
  return {
    id: row.id,
    itemId: row.item_id,
    kind: row.kind,
    quantity: decimal(BigInt(row.quantity))!,
    baseQuantity: decimal(BigInt(row.base_quantity))!,
    unitId: row.unit_id,
    occurredOn: row.occurred_on,
    memberId: row.member_id,
    notes: row.notes,
    createdAt: row.created_at,
    createdByMemberId: row.created_by_member_id,
    purchaseId: row.purchase_id,
    cancelledAt: row.cancelled_at,
    cancelledByMemberId: row.cancelled_by_member_id ?? null,
    cancelReason: row.cancel_reason ?? null,
  };
}
export function shortageDto(row: ShortageRow) {
  return {
    id: row.id,
    itemId: row.item_id,
    description: row.description,
    occurredOn: row.occurred_on,
    memberId: row.member_id,
    notes: row.notes,
    createdAt: row.created_at,
    createdByMemberId: row.created_by_member_id,
    resolvedAt: row.resolved_at,
    resolvedByMemberId: row.resolved_by_member_id,
    resolvedPurchaseId: row.resolved_purchase_id ?? null,
  };
}
export function shoppingDto(row: ShoppingRow) {
  return {
    id: row.id,
    itemId: row.item_id,
    description: row.description,
    shortageId: row.shortage_id,
    quantity: row.quantity === null ? null : decimal(BigInt(row.quantity)),
    remainingQuantity:
      row.remaining_quantity === null
        ? null
        : decimal(BigInt(row.remaining_quantity)),
    unitId: row.unit_id,
    priority: row.priority,
    assignedMemberId: row.assigned_member_id,
    notes: row.notes,
    status: row.status,
    createdAt: row.created_at,
    createdByMemberId: row.created_by_member_id,
  };
}
export function purchaseDto(
  context: RouteContext,
  householdId: string,
  row: PurchaseRow,
) {
  const lines = context.db
    .prepare(
      "SELECT * FROM pantry_purchase_lines WHERE purchase_id=? AND household_id=?",
    )
    .all(row.id, householdId) as PurchaseLineRow[];
  return {
    id: row.id,
    occurredOn: row.occurred_on,
    buyerMemberId: row.buyer_member_id,
    payerMemberId: row.payer_member_id,
    storeId: row.store_id,
    totalCents: row.total_cents,
    paidOn: row.paid_on,
    paymentMethodId: row.payment_method_id,
    instrumentId: row.instrument_id,
    paymentMode: row.payment_mode ?? null,
    notes: row.notes,
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at,
    createdByMemberId: row.created_by_member_id,
    cancelledAt: row.cancelled_at ?? null,
    cancelledByMemberId: row.cancelled_by_member_id ?? null,
    cancelReason: row.cancel_reason ?? null,
    replacementPurchaseId: row.replacement_purchase_id ?? null,
    lines: lines.map((line) => ({
      id: line.id,
      itemId: line.item_id,
      description: line.description,
      quantity: decimal(BigInt(line.quantity))!,
      unitId: line.unit_id,
      lineCents: line.line_cents,
      shoppingId: line.shopping_id,
      baseQuantity: line.base_quantity == null ? null : decimal(BigInt(line.base_quantity)),
      baseUnitId: line.base_unit_id ?? null,
      shoppingDeductedQuantity: line.shopping_deducted_quantity == null ? null : decimal(BigInt(line.shopping_deducted_quantity)),
      shoppingPreviousStatus: line.shopping_previous_status ?? null,
    })),
  };
}
