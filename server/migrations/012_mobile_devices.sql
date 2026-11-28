CREATE TABLE mobile_devices (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX mobile_devices_active ON mobile_devices(revoked_at, created_at);
