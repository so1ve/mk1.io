-- Notes published from Telegram channel (#note opt-in) or CLI.
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  tg_message_id INTEGER UNIQUE,
  media_group_id TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  body_text TEXT NOT NULL,
  body_html TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  media_json TEXT NOT NULL DEFAULT '[]',
  quote_json TEXT,
  ref_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_notes_created_at ON notes (created_at DESC);
