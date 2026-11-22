ALTER TABLE pantry_purchases ADD COLUMN cancelled_at TEXT;
ALTER TABLE pantry_purchases ADD COLUMN cancelled_by_member_id TEXT;
ALTER TABLE pantry_purchases ADD COLUMN cancel_reason TEXT;
ALTER TABLE pantry_purchases ADD COLUMN replacement_purchase_id TEXT;
ALTER TABLE pantry_purchases ADD COLUMN payment_mode TEXT CHECK(payment_mode IS NULL OR payment_mode IN ('direct','invoice'));
UPDATE pantry_purchases
SET payment_mode=(SELECT payment_mode FROM catalog_entries WHERE catalog_entries.id=pantry_purchases.payment_method_id AND catalog_entries.household_id=pantry_purchases.household_id)
WHERE payment_method_id IS NOT NULL;

ALTER TABLE pantry_purchase_lines ADD COLUMN base_quantity INTEGER;
ALTER TABLE pantry_purchase_lines ADD COLUMN base_unit_id TEXT;
ALTER TABLE pantry_purchase_lines ADD COLUMN shopping_deducted_quantity INTEGER;
ALTER TABLE pantry_purchase_lines ADD COLUMN shopping_previous_status TEXT;
-- Existing rows lack immutable conversion and partial-pending snapshots. NULL marks
-- those values as unknown so correction can fail safely instead of guessing.
UPDATE pantry_purchase_lines
SET base_quantity=(SELECT MAX(m.base_quantity) FROM pantry_movements m WHERE m.household_id=pantry_purchase_lines.household_id AND m.purchase_id=pantry_purchase_lines.purchase_id AND m.item_id=pantry_purchase_lines.item_id AND m.unit_id=pantry_purchase_lines.unit_id AND m.quantity=pantry_purchase_lines.quantity AND m.cancelled_at IS NULL HAVING COUNT(*)=1),
    base_unit_id=(SELECT i.unit_id FROM pantry_items i WHERE i.id=pantry_purchase_lines.item_id AND i.household_id=pantry_purchase_lines.household_id)
WHERE item_id IS NOT NULL AND (SELECT COUNT(*) FROM pantry_movements m WHERE m.household_id=pantry_purchase_lines.household_id AND m.purchase_id=pantry_purchase_lines.purchase_id AND m.item_id=pantry_purchase_lines.item_id AND m.unit_id=pantry_purchase_lines.unit_id AND m.quantity=pantry_purchase_lines.quantity AND m.cancelled_at IS NULL)=1;
UPDATE pantry_purchase_lines
SET shopping_deducted_quantity=CASE
  WHEN (SELECT s.unit_id FROM pantry_shopping s WHERE s.id=pantry_purchase_lines.shopping_id AND s.household_id=pantry_purchase_lines.household_id)=unit_id THEN quantity
  WHEN (SELECT s.unit_id FROM pantry_shopping s WHERE s.id=pantry_purchase_lines.shopping_id AND s.household_id=pantry_purchase_lines.household_id)=base_unit_id THEN base_quantity
  ELSE NULL END
WHERE shopping_id IS NOT NULL;
-- The original confirmation endpoint accepted only open shopping rows.
UPDATE pantry_purchase_lines SET shopping_previous_status='open' WHERE shopping_id IS NOT NULL;

ALTER TABLE pantry_shortages ADD COLUMN resolved_purchase_id TEXT REFERENCES pantry_purchases(id);

ALTER TABLE pantry_movements ADD COLUMN cancelled_by_member_id TEXT;
ALTER TABLE pantry_movements ADD COLUMN cancel_reason TEXT;

CREATE INDEX pantry_purchase_lines_shopping ON pantry_purchase_lines(household_id,shopping_id);
CREATE INDEX pantry_purchases_active ON pantry_purchases(household_id,cancelled_at,occurred_on);
