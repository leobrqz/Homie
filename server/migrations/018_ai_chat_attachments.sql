ALTER TABLE ai_chat_messages ADD COLUMN attachment_fingerprint TEXT;

CREATE TABLE ai_chat_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES ai_chat_messages(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
  sha256 TEXT NOT NULL,
  content BLOB NOT NULL,
  transcript_text TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(message_id, position)
);
CREATE INDEX ai_chat_attachments_message ON ai_chat_attachments(message_id, position);
