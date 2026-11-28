BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS account_sessions (
  token_hash TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS account_sessions_expiry ON account_sessions(expires_at);
CREATE INDEX IF NOT EXISTS account_sessions_owner ON account_sessions(owner_id, expires_at);

CREATE TABLE IF NOT EXISTS account_marks (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('favorites', 'visits', 'achievements')),
  item_id TEXT NOT NULL,
  UNIQUE (owner_id, kind, item_id)
) STRICT;
CREATE INDEX IF NOT EXISTS account_marks_order ON account_marks(owner_id, kind, seq DESC);

CREATE TABLE IF NOT EXISTS account_saves (
  owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  preset TEXT NOT NULL,
  body_count INTEGER NOT NULL,
  payload TEXT,
  request_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, id)
) STRICT;
CREATE INDEX IF NOT EXISTS account_saves_order ON account_saves(owner_id, created_at DESC, id DESC)
WHERE payload IS NOT NULL;
COMMIT;
