CREATE TABLE finance_cash_entries (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  title TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
  occurred_on TEXT NOT NULL,
  member_id TEXT,
  category_id TEXT,
  payment_method_id TEXT,
  idempotency_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by_member_id TEXT NOT NULL REFERENCES members(id),
  voided_at TEXT,
  voided_by_member_id TEXT REFERENCES members(id),
  void_reason TEXT,
  FOREIGN KEY(member_id) REFERENCES members(id),
  FOREIGN KEY(category_id) REFERENCES catalog_entries(id),
  FOREIGN KEY(payment_method_id) REFERENCES catalog_entries(id),
  UNIQUE(household_id,idempotency_key),
  CHECK((voided_at IS NULL AND voided_by_member_id IS NULL AND void_reason IS NULL) OR (voided_at IS NOT NULL AND voided_by_member_id IS NOT NULL AND void_reason IS NOT NULL))
);
CREATE INDEX finance_cash_entries_period ON finance_cash_entries(household_id,occurred_on,voided_at);
