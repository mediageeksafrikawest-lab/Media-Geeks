-- Media Geeks: first database tables.

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO settings (key, value) VALUES ('daily_cap_usd', '10');

CREATE TABLE IF NOT EXISTS projects (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  aspect      TEXT NOT NULL DEFAULT '16:9' CHECK (aspect IN ('16:9', '9:16')),
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS songs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  r2_key      TEXT NOT NULL,
  duration_s  REAL,
  bpm         REAL,
  analysis    TEXT,          -- JSON: beats, sections, picked range
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shots (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  section     TEXT,
  position    INTEGER NOT NULL DEFAULT 0,
  kind        TEXT,          -- performance, story, b-roll
  prompt      TEXT,
  picked_take INTEGER,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS takes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  shot_id     INTEGER NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
  job_id      INTEGER REFERENCES jobs(id),
  r2_key      TEXT,
  quality     TEXT NOT NULL DEFAULT 'draft' CHECK (quality IN ('draft', 'final')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS jobs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER REFERENCES users(id),
  project_id    INTEGER REFERENCES projects(id),
  model         TEXT NOT NULL,
  fal_request_id TEXT,
  status        TEXT NOT NULL DEFAULT 'queued',
  input         TEXT,         -- JSON
  result        TEXT,         -- JSON
  quoted_usd    REAL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at   TEXT
);

CREATE TABLE IF NOT EXISTS spend_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id      INTEGER REFERENCES jobs(id),
  user_id     INTEGER REFERENCES users(id),
  project_id  INTEGER REFERENCES projects(id),
  model       TEXT NOT NULL,
  seconds     REAL,
  resolution  TEXT,
  usd         REAL NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS spend_day ON spend_log(created_at);
