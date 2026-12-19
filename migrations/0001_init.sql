-- Schedule history (SPEC §4.1). Times are ISO-8601 UTC instants; dates are Kyiv calendar dates.

-- One row per date that has ever had an hours table. The page shows one date at a time and
-- replaces it in the evening, so this table is the only record of a day once the page moves on.
CREATE TABLE days (
  date         TEXT PRIMARY KEY,   -- 2026-11-30
  hours_json   TEXT NOT NULL,      -- {"1-1":[[480,540]],"3-1":[[540,750]]}; {} = published, no outages
  published_at TEXT NOT NULL,      -- first time a table was seen for this date
  changed_at   TEXT NOT NULL,      -- last time hours_json changed
  seen_at      TEXT NOT NULL       -- last time the page showed this table
);

-- Every distinct table a date has had, in order. For change notifications and publication-time hints.
CREATE TABLE day_versions (
  date       TEXT NOT NULL,
  seen_at    TEXT NOT NULL,
  hours_json TEXT NOT NULL,
  PRIMARY KEY (date, seen_at)
);

-- The state of the last check. Exactly one row, id = 1.
CREATE TABLE page_state (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  fetched_at    TEXT,              -- last successful check
  checked_at    TEXT,              -- last attempt
  error_kind    TEXT,              -- network | http | parse; NULL after a success
  error_message TEXT,
  source_hash   TEXT,              -- SHA-256 of the normalised article text
  etag          TEXT,              -- for conditional requests
  last_modified TEXT
);
