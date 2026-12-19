-- Daily counters (SPEC §9.1): how many notifications went out and how they ended. No per-person data:
-- one row per Kyiv date and counter name, e.g. ('2026-12-14', 'change.ok', 12).

CREATE TABLE stats_daily (
  date  TEXT NOT NULL,              -- Kyiv date, 2026-12-14
  key   TEXT NOT NULL,              -- <note kind>.<outcome>: change.ok, reminder.gone, ...
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, key)
);
