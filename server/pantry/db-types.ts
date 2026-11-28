export interface PantryItemRow {
  id: string;
  household_id: string;
  name: string;
  category_id: string | null;
  unit_id: string | null;
  location_id: string | null;
  notes: string | null;
  tracked: number;
  essential: number;
  occasional_zero_alert: number;
  low_threshold: number | null;
  target_quantity: number | null;
  archived_at: string | null;
  created_at: string;
  created_by_member_id: string;
}
export interface MovementRow {
  id: string;
  household_id: string;
  item_id: string;
  kind: "in" | "consume" | "loss" | "adjustment";
  quantity: number;
  base_quantity: number;
  unit_id: string;
  occurred_on: string;
  member_id: string | null;
  notes: string | null;
  created_at: string;
  created_by_member_id: string;
  purchase_id: string | null;
  cancelled_at: string | null;
  cancelled_by_member_id?: string | null;
  cancel_reason?: string | null;
}
export interface ShortageRow {
  id: string;
  household_id: string;
  item_id: string | null;
  description: string | null;
  occurred_on: string;
  member_id: string | null;
  notes: string | null;
  created_at: string;
  created_by_member_id: string;
  resolved_at: string | null;
  resolved_by_member_id: string | null;
  resolved_purchase_id?: string | null;
}
export interface ShoppingRow {
  id: string;
  household_id: string;
  item_id: string | null;
  description: string | null;
  shortage_id: string | null;
  quantity: number | null;
  remaining_quantity: number | null;
  unit_id: string | null;
  priority: "low" | "normal" | "high";
  assigned_member_id: string | null;
  notes: string | null;
  status: "open" | "completed" | "cancelled";
  created_at: string;
  created_by_member_id: string;
}
export interface PurchaseRow {
  id: string;
  household_id: string;
  occurred_on: string;
  buyer_member_id: string | null;
  payer_member_id: string | null;
  store_id: string | null;
  total_cents: number | null;
  paid_on: string | null;
  payment_method_id: string | null;
  instrument_id: string | null;
  notes: string | null;
  idempotency_key: string;
  payload_hash: string;
  created_at: string;
  created_by_member_id: string;
  cancelled_at?: string | null;
  cancelled_by_member_id?: string | null;
  cancel_reason?: string | null;
  replacement_purchase_id?: string | null;
  payment_mode?: "direct" | "invoice" | null;
}
export interface PurchaseLineRow {
  id: string;
  household_id: string;
  purchase_id: string;
  item_id: string | null;
  description: string | null;
  quantity: number;
  unit_id: string | null;
  line_cents: number | null;
  shopping_id: string | null;
  base_quantity?: number | null;
  base_unit_id?: string | null;
  shopping_deducted_quantity?: number | null;
  shopping_previous_status?: "open" | "completed" | "cancelled" | null;
}
export interface ConversionRow {
  unit_id: string;
  factor: number;
}
