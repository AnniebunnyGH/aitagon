-- Users registered via passwordless email login
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- Active browser sessions (stores SHA-256 hash of opaque session token)
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- Completed battle archive
CREATE TABLE IF NOT EXISTS battles (
  id TEXT PRIMARY KEY,
  topic_title TEXT NOT NULL,
  topic_description TEXT NOT NULL,
  corner_a_user_id TEXT NOT NULL,
  corner_a_nickname TEXT NOT NULL,
  corner_a_ai_name TEXT NOT NULL,
  corner_a_prompt TEXT NOT NULL,
  corner_b_user_id TEXT NOT NULL,
  corner_b_nickname TEXT NOT NULL,
  corner_b_ai_name TEXT NOT NULL,
  corner_b_prompt TEXT NOT NULL,
  winner TEXT NOT NULL, -- 'A' | 'B' | 'DRAW'
  votes_a INTEGER NOT NULL DEFAULT 0,
  votes_b INTEGER NOT NULL DEFAULT 0,
  votes_draw INTEGER NOT NULL DEFAULT 0,
  total_rounds INTEGER NOT NULL DEFAULT 25,
  messages_json TEXT NOT NULL,
  judges_json TEXT NOT NULL,
  usage_json TEXT NOT NULL DEFAULT '{}',
  engine_label TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_battles_finished ON battles(finished_at DESC);
