DROP INDEX finance_payments_charge;

CREATE TABLE finance_payments_v2 (
 id TEXT PRIMARY KEY, household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
 charge_id TEXT NOT NULL REFERENCES finance_charges(id), amount_cents INTEGER NOT NULL CHECK(amount_cents>=0), occurred_on TEXT NOT NULL,
 payer_member_id TEXT, payment_method_id TEXT, instrument_id TEXT, payment_mode TEXT CHECK(payment_mode IS NULL OR payment_mode IN ('direct','invoice')),
 idempotency_key TEXT NOT NULL, payload_hash TEXT NOT NULL, created_at TEXT NOT NULL, created_by_member_id TEXT NOT NULL, voided_at TEXT,
 FOREIGN KEY(payer_member_id) REFERENCES members(id), FOREIGN KEY(payment_method_id) REFERENCES catalog_entries(id), FOREIGN KEY(instrument_id) REFERENCES catalog_entries(id),
 UNIQUE(household_id,idempotency_key)
);

INSERT INTO finance_payments_v2
SELECT id,household_id,charge_id,amount_cents,occurred_on,payer_member_id,payment_method_id,instrument_id,payment_mode,idempotency_key,payload_hash,created_at,created_by_member_id,voided_at
FROM finance_payments;

DROP TABLE finance_payments;
ALTER TABLE finance_payments_v2 RENAME TO finance_payments;
CREATE INDEX finance_payments_charge ON finance_payments(household_id,charge_id,voided_at);
