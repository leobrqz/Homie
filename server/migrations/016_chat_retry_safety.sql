ALTER TABLE ai_chat_messages
  ADD COLUMN retry_safe INTEGER NOT NULL DEFAULT 0 CHECK(retry_safe IN (0, 1));
