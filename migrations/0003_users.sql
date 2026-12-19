-- Optional Google sign-in (SPEC §8). Only Google's account id is kept: no e-mail, name or picture.
-- The settings mirror the device cookies (§6.4), so every signed-in device shows the same.

CREATE TABLE users (
  id         TEXT PRIMARY KEY,       -- random UUID, inside the signed session cookie
  google_sub TEXT NOT NULL UNIQUE,   -- Google's account id
  subqueue   TEXT,                   -- NULL until an address is chosen
  address    TEXT,                   -- the chosen address label
  lang       TEXT NOT NULL DEFAULT 'uk',
  theme      TEXT NOT NULL DEFAULT 'system',
  lead_min   INTEGER NOT NULL DEFAULT 0,
  quiet_from INTEGER,
  quiet_to   INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX push_subs_user ON push_subs (user_id);
