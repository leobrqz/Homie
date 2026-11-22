export type Quantity = string;
export interface PantryItem {
  id: string;
  name: string;
  categoryId: string | null;
  unitId: string;
  locationId: string | null;
  notes: string | null;
  tracked: boolean;
  essential: boolean;
  occasionalZeroAlert: boolean;
  lowThreshold: Quantity | null;
  targetQuantity: Quantity | null;
  archivedAt: string | null;
  balance: Quantity;
  alert: "out" | "low" | null;
  suggestedQuantity: Quantity | null;
  conversions: { unitId: string; factor: Quantity }[];
  createdAt: string;
  createdByMemberId: string;
}
export interface Shortage {
  id: string;
  itemId: string | null;
  description: string | null;
  occurredOn: string;
  memberId: string;
  notes: string | null;
  createdAt: string;
  createdByMemberId: string;
  resolvedAt: string | null;
  resolvedByMemberId: string | null;
  resolvedPurchaseId?: string | null;
}
export interface Shopping {
  id: string;
  itemId: string | null;
  description: string | null;
  shortageId: string | null;
  quantity: Quantity | null;
  remainingQuantity: Quantity | null;
  unitId: string | null;
  priority: "low" | "normal" | "high";
  assignedMemberId: string | null;
  notes: string | null;
  status: "open" | "completed" | "cancelled";
  createdAt: string;
  createdByMemberId: string;
}
export interface Movement {
  id: string;
  itemId: string;
  kind: "in" | "consume" | "loss" | "adjustment";
  quantity: Quantity;
  baseQuantity: Quantity;
  unitId: string;
  occurredOn: string;
  memberId: string;
  notes: string | null;
  createdAt: string;
  createdByMemberId: string;
  purchaseId: string | null;
  cancelledAt: string | null;
  cancelledByMemberId?: string | null;
  cancelReason?: string | null;
}
export interface PurchaseLine {
  id: string;
  itemId: string | null;
  description: string | null;
  quantity: Quantity;
  unitId: string | null;
  lineCents: number | null;
  shoppingId: string | null;
  shoppingDeductedQuantity?: Quantity | null;
  shoppingPreviousStatus?: string | null;
}
export interface Purchase {
  id: string;
  occurredOn: string;
  buyerMemberId: string;
  payerMemberId: string | null;
  storeId: string | null;
  totalCents: number | null;
  paidOn: string | null;
  paymentMethodId: string | null;
  instrumentId: string | null;
  notes: string | null;
  idempotencyKey: string;
  createdAt: string;
  createdByMemberId: string;
  lines: PurchaseLine[];
  replayed?: boolean;
  cancelledAt?: string | null;
  cancelledByMemberId?: string | null;
  cancelReason?: string | null;
  replacementPurchaseId?: string | null;
}
export interface PantryData {
  items: PantryItem[];
  shortages: Shortage[];
  shopping: Shopping[];
  purchases: Purchase[];
  movements: Movement[];
}
export interface PurchasePayload {
  occurredOn: string;
  buyerMemberId: string | null;
  payerMemberId: string | null;
  storeId: string | null;
  totalCents: number | null;
  paidOn: string | null;
  paymentMethodId: string | null;
  instrumentId: string | null;
  notes: string | null;
  idempotencyKey: string;
  resolveShortageIds: string[];
  lines: {
    itemId: string | null;
    description: string | null;
    quantity: string;
    unitId: string | null;
    lineCents: number | null;
    shoppingId: string | null;
  }[];
}
