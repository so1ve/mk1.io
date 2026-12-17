-- Discussions & inline text-selection annotations (separate from Telegram notes).
CREATE TABLE IF NOT EXISTS discussions (
	id TEXT PRIMARY KEY,
	page_key TEXT NOT NULL,
	parent_id TEXT REFERENCES discussions(id) ON DELETE CASCADE,
	kind TEXT NOT NULL CHECK (kind IN ('comment', 'annotation')),
	author_id INTEGER NOT NULL,
	author_login TEXT NOT NULL,
	author_name TEXT NOT NULL DEFAULT '',
	author_avatar TEXT NOT NULL DEFAULT '',
	author_url TEXT NOT NULL DEFAULT '',
	body_md TEXT NOT NULL,
	body_html TEXT NOT NULL,
	quote_exact TEXT,
	quote_prefix TEXT,
	quote_suffix TEXT,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_discussions_page_created
	ON discussions(page_key, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_discussions_parent
	ON discussions(parent_id);

CREATE INDEX IF NOT EXISTS idx_discussions_author_created
	ON discussions(author_id, created_at DESC);

CREATE TABLE IF NOT EXISTS discussion_reactions (
	discussion_id TEXT NOT NULL REFERENCES discussions(id) ON DELETE CASCADE,
	user_id INTEGER NOT NULL,
	emoji TEXT NOT NULL DEFAULT '+1',
	created_at INTEGER NOT NULL,
	PRIMARY KEY (discussion_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_reactions_discussion
	ON discussion_reactions(discussion_id);
