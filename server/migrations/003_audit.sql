CREATE TABLE household_audit (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL,
  member_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  reason TEXT,
  details_json TEXT,
  FOREIGN KEY(member_id, household_id) REFERENCES members(id, household_id)
);
CREATE INDEX household_audit_target_idx ON household_audit(household_id, target_kind, target_id, occurred_at);
