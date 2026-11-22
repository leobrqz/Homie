CREATE TABLE receipts (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK(scope IN ('purchase','payment')),
  record_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK(mime_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
  size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 10485760),
  sha256 TEXT NOT NULL,
  content BLOB NOT NULL,
  created_at TEXT NOT NULL,
  created_by_member_id TEXT NOT NULL,
  removed_at TEXT,
  removed_by_member_id TEXT,
  FOREIGN KEY(created_by_member_id, household_id) REFERENCES members(id, household_id),
  FOREIGN KEY(removed_by_member_id, household_id) REFERENCES members(id, household_id)
);
CREATE INDEX receipts_record ON receipts(household_id,scope,record_id,removed_at,created_at);
CREATE UNIQUE INDEX receipts_active_dedup ON receipts(household_id,scope,record_id,sha256) WHERE removed_at IS NULL;
