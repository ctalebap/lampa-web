-- Web Push (SPEC §4.1, §7). One row per browser that turned notifications on.

CREATE TABLE push_subs (
  id         TEXT PRIMARY KEY,     -- random UUID; also the device's `push` cookie, so it must stay secret
  endpoint   TEXT NOT NULL UNIQUE, -- the push service URL
  p256dh     TEXT NOT NULL,        -- browser public key, base64url
  auth       TEXT NOT NULL,        -- browser auth secret, base64url
  subqueue   TEXT NOT NULL,        -- 3-1
  lang       TEXT NOT NULL,        -- uk | en
  lead_min   INTEGER NOT NULL DEFAULT 0,  -- reminder lead: 0 (off), 10, 15, 30, 60
  quiet_from INTEGER,              -- quiet hours, minutes since Kyiv midnight; NULL = none
  quiet_to   INTEGER,
  user_id    TEXT,                 -- step 5 (Google sign-in)
  created_at TEXT NOT NULL,
  last_ok    TEXT                  -- last push the service accepted
);
CREATE INDEX push_subs_subqueue ON push_subs (subqueue, lead_min);

-- Reminders already sent, so each fires once even when cron runs overlap. Pruned after two days.
CREATE TABLE sent (
  sub_id    TEXT NOT NULL,
  kind      TEXT NOT NULL,         -- reminder
  date      TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  sent_at   TEXT NOT NULL,
  PRIMARY KEY (sub_id, kind, date, start_min)
);
