CREATE TABLE households (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(trim(name)) > 0),
  timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
  created_at TEXT NOT NULL
);

CREATE TABLE members (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(length(trim(name)) > 0),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(id, household_id)
);
CREATE INDEX members_household_idx ON members(household_id, archived_at);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  username TEXT NOT NULL COLLATE NOCASE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','member')),
  created_at TEXT NOT NULL,
  UNIQUE(username), UNIQUE(member_id),
  FOREIGN KEY(member_id, household_id) REFERENCES members(id, household_id) ON DELETE CASCADE
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY(member_id, household_id) REFERENCES members(id, household_id) ON DELETE CASCADE
);
CREATE INDEX sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES accounts(id),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  FOREIGN KEY(member_id, household_id) REFERENCES members(id, household_id) ON DELETE CASCADE
);
CREATE INDEX invites_expiry_idx ON invites(expires_at, used_at);

CREATE TABLE catalog_entries (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('category','tag','unit','location','store','payment_method','payment_instrument')),
  name TEXT NOT NULL CHECK(length(trim(name)) > 0),
  archived_at TEXT,
  holder_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  last4 TEXT CHECK(last4 IS NULL OR (length(last4)=4 AND last4 GLOB '[0-9][0-9][0-9][0-9]')),
  payment_mode TEXT CHECK(payment_mode IS NULL OR payment_mode IN ('direct','invoice')),
  created_at TEXT NOT NULL,
  UNIQUE(household_id, kind, name COLLATE NOCASE)
);
CREATE INDEX catalog_household_idx ON catalog_entries(household_id, kind, archived_at);
