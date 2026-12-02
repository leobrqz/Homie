import { z } from "zod";

const id = z.string().min(1).max(100);
const civilDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, "Data inválida");
const qty = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/);
const nullableId = id.nullable().optional();
const pantryItemConversions = z.array(
  z.object({ unitId: id, factor: qty.refine((v) => Number(v) > 0) }),
);
export const pantryItemInput = z.object({
  name: z.string().trim().min(1).max(160),
  categoryId: id.nullable().optional(),
  tagIds: z.array(id).max(50).refine((ids) => new Set(ids).size === ids.length).optional(),
  unitId: id.nullable().optional(),
  locationId: nullableId,
  notes: z.string().max(2000).nullable().optional(),
  tracked: z.boolean().optional(),
  essential: z.boolean().optional(),
  occasionalZeroAlert: z.boolean().optional(),
  lowThreshold: qty.nullable().optional(),
  targetQuantity: qty.nullable().optional(),
  archivedAt: civilDate.nullable().optional(),
  conversions: pantryItemConversions.optional(),
});
export const pantryItemPatchInput = pantryItemInput.partial();
export const movementInput = z
  .object({
    itemId: id,
    kind: z.enum(["in", "consume", "loss", "adjustment"]),
    quantity: qty,
    unitId: id,
    occurredOn: civilDate,
    memberId: nullableId,
    notes: z.string().max(2000).nullable().optional(),
  })
  .superRefine((value, context) => {
    if (value.kind !== "adjustment" && Number(value.quantity) <= 0)
      context.addIssue({
        code: "custom",
        message: "Quantidade deve ser maior que zero",
      });
    if (value.kind === "adjustment" && !value.notes?.trim())
      context.addIssue({ code: "custom", message: "Ajuste exige motivo" });
  });
export const shortageInput = z
  .object({
    itemId: nullableId,
    description: z.string().trim().min(1).max(300).optional(),
    occurredOn: civilDate,
    memberId: nullableId,
    notes: z.string().max(2000).nullable().optional(),
  })
  .refine((v) => !!v.itemId || !!v.description);
const shoppingFields = z.object({
  itemId: nullableId,
  description: z.string().trim().min(1).max(300).optional(),
  shortageId: nullableId,
  quantity: qty.nullable().optional(),
  unitId: nullableId,
  priority: z.enum(["low", "normal", "high"]).default("normal"),
  assignedMemberId: nullableId,
  notes: z.string().max(2000).nullable().optional(),
});
export const shoppingInput = shoppingFields.refine(
  (v) => !!v.itemId || !!v.description,
);
export const shoppingPatchInput = shoppingFields
  .partial()
  .extend({ status: z.enum(["open", "completed", "cancelled"]).optional() });
export const purchaseInput = z.object({
  occurredOn: civilDate,
  buyerMemberId: nullableId,
  payerMemberId: nullableId,
  storeId: nullableId,
  totalCents: z.number().int().nonnegative().nullable().optional(),
  paidOn: civilDate.nullable().optional(),
  paymentMethodId: nullableId,
  instrumentId: nullableId,
  notes: z.string().max(2000).nullable().optional(),
  idempotencyKey: id,
  resolveShortageIds: z.array(id).default([]),
  lines: z
    .array(
      z.object({
        itemId: nullableId,
        description: z.string().max(300).nullable().optional(),
        quantity: qty.refine(
          (value) => Number(value) > 0,
          "Quantidade deve ser maior que zero",
        ),
        unitId: nullableId,
        lineCents: z.number().int().nonnegative().nullable().optional(),
        shoppingId: nullableId,
      }),
    )
    .min(1),
});
export const purchaseCancellationInput = z.object({
  reason: z.string().trim().min(1).max(1000),
  reconciliations: z.array(z.object({ lineId: id, shoppingDeductedQuantity: qty })).optional(),
});
export const movementCancellationInput = purchaseCancellationInput;
export const movementCorrectionInput = z.object({
  reason: z.string().trim().min(1).max(1000),
  replacement: movementInput,
});
export const purchaseCorrectionInput = z.object({
  reason: z.string().trim().min(1).max(1000),
  replacement: purchaseInput,
  reconciliations: z.array(z.object({ lineId: id, shoppingDeductedQuantity: qty })).optional(),
});
export const pantryItemHistoryQuery = z.object({
  from: civilDate.optional(),
  to: civilDate.optional(),
  memberId: id.optional(),
  categoryId: id.optional(),
  storeId: id.optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, "Período inválido");
export type PantryItemInput = z.infer<typeof pantryItemInput>;
export type MovementInput = z.infer<typeof movementInput>;
export type ShortageInput = z.infer<typeof shortageInput>;
export type ShoppingInput = z.infer<typeof shoppingInput>;
export type PurchaseInput = z.infer<typeof purchaseInput>;
export type PurchaseCancellationInput = z.infer<typeof purchaseCancellationInput>;
export type PurchaseCorrectionInput = z.infer<typeof purchaseCorrectionInput>;
export type MovementCorrectionInput = z.infer<typeof movementCorrectionInput>;
export type PantryItemHistoryQuery = z.infer<typeof pantryItemHistoryQuery>;
export interface PantryItemHistory {
  itemId: string;
  lastPurchase: PantryItemPurchaseHistory | null;
  purchases: PantryItemPurchaseHistory[];
}
export interface PantryItemPurchaseHistory {
  purchaseId: string;
  occurredOn: string;
  storeId: string | null;
  buyerMemberId: string | null;
  createdByMemberId: string;
  lineId: string;
  quantity: string;
  unitId: string | null;
  baseQuantity: string | null;
  baseUnitId: string | null;
  lineCents: number | null;
  unitPriceCents: number | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
}
export interface PantryItemView {
  id: string;
  name: string;
  categoryId: string | null;
  tagIds: string[];
  unitId: string | null;
  locationId: string | null;
  notes: string | null;
  tracked: boolean;
  essential: boolean;
  occasionalZeroAlert: boolean;
  lowThreshold: string | null;
  targetQuantity: string | null;
  archivedAt: string | null;
  balance: string | null;
  alert: "out" | "low" | null;
  suggestedQuantity: string | null;
  conversions: { unitId: string; factor: string }[];
  createdAt: string;
  createdByMemberId: string;
}
