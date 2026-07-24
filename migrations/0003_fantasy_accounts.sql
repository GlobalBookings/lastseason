CREATE TABLE IF NOT EXISTS fantasy_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT,
  tier TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'pro')),
  pro_expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at TEXT
);

CREATE INDEX IF NOT EXISTS fantasy_users_tier
  ON fantasy_users (tier, pro_expires_at);

CREATE TABLE IF NOT EXISTS fantasy_magic_links (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS fantasy_magic_links_email
  ON fantasy_magic_links (email, created_at);

CREATE TABLE IF NOT EXISTS fantasy_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES fantasy_users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS fantasy_sessions_user
  ON fantasy_sessions (user_id, expires_at);

CREATE TABLE IF NOT EXISTS fantasy_plans (
  user_id TEXT PRIMARY KEY,
  squad_json TEXT NOT NULL DEFAULT 'null',
  watchlist_json TEXT NOT NULL DEFAULT '[]',
  names_json TEXT NOT NULL DEFAULT '[]',
  chips_json TEXT NOT NULL DEFAULT '[]',
  transfers_json TEXT NOT NULL DEFAULT '[]',
  checklist_json TEXT NOT NULL DEFAULT '[]',
  preferences_json TEXT NOT NULL DEFAULT '{}',
  client_updated_at INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES fantasy_users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fantasy_billing_events (
  stripe_event_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  amount_total INTEGER,
  currency TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES fantasy_users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS fantasy_billing_user
  ON fantasy_billing_events (user_id, created_at);
