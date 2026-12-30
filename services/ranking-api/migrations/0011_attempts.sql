-- Attempts, the day's scoreboard and "you against Horte" (3.4.0, docs/MARCADOR.md).
-- Only adds tables and one nullable column: no existing row changes, and the previous Worker keeps
-- working with it applied. The new Worker needs it: apply it BEFORE deploying.

-- One fight per (daily, day, mode, device). Rows older than 8 days are deleted in small batches.
CREATE TABLE IF NOT EXISTS attempts (
  game_id TEXT NOT NULL,
  play_date TEXT NOT NULL,
  mode TEXT NOT NULL,
  device_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  instagram TEXT,                  -- NULL = anonymous
  opened_at INTEGER NOT NULL,      -- ms
  closed_at INTEGER,
  result TEXT,                     -- NULL while open
  turns INTEGER,
  rivals_down INTEGER,
  alive_count INTEGER,
  counted INTEGER NOT NULL DEFAULT 1,  -- 0 = Horte's daily fight
  open_token TEXT NOT NULL,        -- random per request: makes each fight count once
  close_token TEXT,
  PRIMARY KEY (game_id, play_date, mode, device_id),
  CHECK (mode IN ('daily', 'lloron')),
  CHECK (result IS NULL OR result IN ('won', 'lost', 'left'))
) WITHOUT ROWID;

CREATE UNIQUE INDEX IF NOT EXISTS uq_attempts_instagram
  ON attempts (game_id, play_date, mode, instagram) WHERE instagram IS NOT NULL;

-- Fights still open, by start time: the scoreboard reads only the last 2 hours of it.
CREATE INDEX IF NOT EXISTS idx_attempts_open
  ON attempts (opened_at, play_date, game_id, mode) WHERE result IS NULL AND counted = 1;

-- Scoreboard counters: one row per day, plus play_date = 'all' for the all-time ones.
CREATE TABLE IF NOT EXISTS battle_counters (
  game_id TEXT NOT NULL,
  play_date TEXT NOT NULL,
  mode TEXT NOT NULL,
  started INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  lefts INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  best_turns INTEGER,
  perfect INTEGER NOT NULL DEFAULT 0,
  newcomers INTEGER NOT NULL DEFAULT 0,  -- fights that were their player's first one of that day and mode
  PRIMARY KEY (game_id, play_date, mode)
) WITHOUT ROWID;

-- Counted attempts per UTC day (cap for anonymous ones).
CREATE TABLE IF NOT EXISTS attempt_quota (
  day TEXT PRIMARY KEY NOT NULL,
  n INTEGER NOT NULL
) WITHOUT ROWID;

-- Horte's daily fight. Never deleted.
CREATE TABLE IF NOT EXISTS horte_days (
  game_id TEXT NOT NULL,
  play_date TEXT NOT NULL,
  opened_at INTEGER NOT NULL,
  result TEXT,
  turns INTEGER,
  rivals_down INTEGER,
  alive_count INTEGER,
  published_at TEXT,
  settled_token TEXT,              -- set once, when the fight is added to the counters
  better INTEGER,
  better_at INTEGER,
  PRIMARY KEY (game_id, play_date)
) WITHOUT ROWID;

-- Fights not yet added to the counters (almost always none or a few).
CREATE INDEX IF NOT EXISTS idx_horte_unsettled
  ON horte_days (play_date, game_id) WHERE settled_token IS NULL;

-- 1 = the win had an attempt. NULL on every earlier win. Never returned by any endpoint.
ALTER TABLE daily_wins ADD COLUMN verified INTEGER;
