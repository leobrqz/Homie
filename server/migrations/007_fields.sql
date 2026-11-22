CREATE TABLE custom_fields (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK(scope IN ('item','purchase','task','charge')),
  label TEXT NOT NULL CHECK(length(trim(label)) > 0),
  kind TEXT NOT NULL CHECK(kind IN ('text','number','date','select','boolean')),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  created_by_member_id TEXT NOT NULL,
  UNIQUE(id, household_id),
  FOREIGN KEY(created_by_member_id, household_id) REFERENCES members(id, household_id)
);
CREATE INDEX custom_fields_scope_idx ON custom_fields(household_id, scope, archived_at);

CREATE TABLE custom_field_options (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  field_id TEXT NOT NULL,
  label TEXT NOT NULL CHECK(length(trim(label)) > 0),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(id, household_id, field_id),
  FOREIGN KEY(field_id, household_id) REFERENCES custom_fields(id, household_id) ON DELETE CASCADE
);
CREATE INDEX custom_field_options_field_idx ON custom_field_options(household_id, field_id, archived_at);
CREATE UNIQUE INDEX custom_field_options_active_label_idx ON custom_field_options(household_id, field_id, label COLLATE NOCASE) WHERE archived_at IS NULL;

CREATE TABLE custom_field_values (
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  field_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(scope IN ('item','purchase','task','charge')),
  record_id TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by_member_id TEXT NOT NULL,
  PRIMARY KEY(household_id, field_id, scope, record_id),
  FOREIGN KEY(field_id, household_id) REFERENCES custom_fields(id, household_id) ON DELETE CASCADE,
  FOREIGN KEY(updated_by_member_id, household_id) REFERENCES members(id, household_id)
);
CREATE INDEX custom_field_values_record_idx ON custom_field_values(household_id, scope, record_id);


CREATE UNIQUE INDEX custom_fields_active_label_idx ON custom_fields(household_id, scope, label COLLATE NOCASE) WHERE archived_at IS NULL;


