CREATE TABLE ai_chats (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id),
  member_id TEXT NOT NULL REFERENCES members(id),
  title TEXT NOT NULL,
  codex_thread_id TEXT,
  workspace_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_message_at TEXT
);

CREATE INDEX ai_chats_owner ON ai_chats(household_id, member_id, updated_at DESC);

CREATE TABLE ai_chat_messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('user','assistant')),
  content TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('processing','completed','failed')),
  idempotency_key TEXT,
  in_reply_to_message_id TEXT REFERENCES ai_chat_messages(id),
  created_at TEXT NOT NULL,
  UNIQUE(chat_id, idempotency_key),
  UNIQUE(in_reply_to_message_id)
);

CREATE INDEX ai_chat_messages_order ON ai_chat_messages(chat_id, created_at, id);
