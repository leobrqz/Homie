CREATE TABLE ai_tool_calls (
  household_id TEXT NOT NULL REFERENCES households(id),
  idempotency_key TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members(id),
  action_name TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','completed')),
  status_code INTEGER,
  response_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(household_id, idempotency_key)
);

CREATE INDEX ai_tool_calls_created ON ai_tool_calls(household_id, created_at);
