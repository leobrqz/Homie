CREATE TABLE pantry_items_rebuilt (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category_id TEXT,
  unit_id TEXT,
  location_id TEXT,
  notes TEXT,
  tracked INTEGER NOT NULL CHECK(tracked IN (0,1)),
  essential INTEGER NOT NULL CHECK(essential IN (0,1)),
  occasional_zero_alert INTEGER NOT NULL CHECK(occasional_zero_alert IN (0,1)),
  low_threshold INTEGER,
  target_quantity INTEGER,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  created_by_member_id TEXT NOT NULL,
  FOREIGN KEY(category_id) REFERENCES catalog_entries(id),
  FOREIGN KEY(unit_id) REFERENCES catalog_entries(id),
  FOREIGN KEY(location_id) REFERENCES catalog_entries(id)
);

INSERT INTO pantry_items_rebuilt (
  id, household_id, name, category_id, unit_id, location_id, notes, tracked,
  essential, occasional_zero_alert, low_threshold, target_quantity, archived_at,
  created_at, created_by_member_id
)
SELECT
  id, household_id, name, category_id, unit_id, location_id, notes, tracked,
  essential, occasional_zero_alert, low_threshold, target_quantity, archived_at,
  created_at, created_by_member_id
FROM pantry_items;

DROP TABLE pantry_items;
ALTER TABLE pantry_items_rebuilt RENAME TO pantry_items;
CREATE INDEX pantry_items_household ON pantry_items(household_id, archived_at);
