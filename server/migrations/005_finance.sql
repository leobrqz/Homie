CREATE TABLE finance_series (
 id TEXT PRIMARY KEY, household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
 title TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('bill','invoice')), category_id TEXT,
 periodicity_months INTEGER NOT NULL CHECK(periodicity_months BETWEEN 1 AND 120), starts_on TEXT NOT NULL,
 ends_on TEXT, paused_at TEXT, due_day INTEGER NOT NULL CHECK(due_day BETWEEN 1 AND 31), due_offset_months INTEGER NOT NULL DEFAULT 0,
 expected_cents INTEGER CHECK(expected_cents IS NULL OR expected_cents>=0), alert_days INTEGER NOT NULL DEFAULT 3 CHECK(alert_days>=0),
 assigned_member_id TEXT, instrument_id TEXT, created_at TEXT NOT NULL, created_by_member_id TEXT NOT NULL,
 FOREIGN KEY(category_id) REFERENCES catalog_entries(id), FOREIGN KEY(assigned_member_id) REFERENCES members(id), FOREIGN KEY(instrument_id) REFERENCES catalog_entries(id)
);
CREATE INDEX finance_series_household ON finance_series(household_id,paused_at);
CREATE TABLE finance_charges (
 id TEXT PRIMARY KEY, household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
 title TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('bill','expense','invoice')), series_id TEXT REFERENCES finance_series(id),
 competence TEXT NOT NULL CHECK(competence GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'), due_on TEXT NOT NULL,
 expected_cents INTEGER CHECK(expected_cents IS NULL OR expected_cents>=0), billed_cents INTEGER CHECK(billed_cents IS NULL OR billed_cents>=0),
 waived_at TEXT, alert_days INTEGER NOT NULL DEFAULT 3 CHECK(alert_days>=0), category_id TEXT, assigned_member_id TEXT, instrument_id TEXT,
 created_at TEXT NOT NULL, created_by_member_id TEXT NOT NULL, UNIQUE(household_id,series_id,competence),
 FOREIGN KEY(category_id) REFERENCES catalog_entries(id), FOREIGN KEY(assigned_member_id) REFERENCES members(id), FOREIGN KEY(instrument_id) REFERENCES catalog_entries(id)
);
CREATE INDEX finance_charges_household ON finance_charges(household_id,competence,due_on);
CREATE TABLE finance_payments (
 id TEXT PRIMARY KEY, household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
 charge_id TEXT NOT NULL REFERENCES finance_charges(id), amount_cents INTEGER NOT NULL CHECK(amount_cents>0), occurred_on TEXT NOT NULL,
 payer_member_id TEXT, payment_method_id TEXT, instrument_id TEXT, payment_mode TEXT CHECK(payment_mode IS NULL OR payment_mode IN ('direct','invoice')),
 idempotency_key TEXT NOT NULL, payload_hash TEXT NOT NULL, created_at TEXT NOT NULL, created_by_member_id TEXT NOT NULL, voided_at TEXT,
 FOREIGN KEY(payer_member_id) REFERENCES members(id), FOREIGN KEY(payment_method_id) REFERENCES catalog_entries(id), FOREIGN KEY(instrument_id) REFERENCES catalog_entries(id),
 UNIQUE(household_id,idempotency_key)
);
CREATE INDEX finance_payments_charge ON finance_payments(household_id,charge_id,voided_at);
CREATE TABLE finance_invoice_lines (
 id TEXT PRIMARY KEY, household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
 charge_id TEXT NOT NULL REFERENCES finance_charges(id), purchase_id TEXT, kind TEXT NOT NULL CHECK(kind IN ('purchase','charge','external')),
 description TEXT NOT NULL, amount_cents INTEGER NOT NULL, category_id TEXT, installment_number INTEGER, installment_count INTEGER,
 created_at TEXT NOT NULL, created_by_member_id TEXT NOT NULL, voided_at TEXT, voided_by_member_id TEXT,
 CHECK((installment_number IS NULL AND installment_count IS NULL) OR (installment_number>0 AND installment_count>=installment_number)),
 FOREIGN KEY(category_id) REFERENCES catalog_entries(id), FOREIGN KEY(voided_by_member_id) REFERENCES members(id)
);
CREATE UNIQUE INDEX finance_invoice_purchase_installment_unique ON finance_invoice_lines(household_id,purchase_id,installment_number) WHERE purchase_id IS NOT NULL AND installment_number IS NOT NULL AND voided_at IS NULL;
CREATE UNIQUE INDEX finance_invoice_purchase_full_unique ON finance_invoice_lines(household_id,purchase_id) WHERE purchase_id IS NOT NULL AND installment_number IS NULL AND voided_at IS NULL;
CREATE INDEX finance_invoice_lines_charge ON finance_invoice_lines(household_id,charge_id,voided_at);
