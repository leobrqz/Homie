CREATE TABLE saved_views (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(scope IN ('history','report')),
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
  config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(member_id, household_id) REFERENCES members(id, household_id) ON DELETE CASCADE,
  UNIQUE(household_id, member_id, scope, name COLLATE NOCASE)
);
CREATE INDEX saved_views_owner_idx ON saved_views(household_id, member_id, scope, updated_at);
