-- Quiet hours may also hold back schedule-change notifications (SPEC §6.4). 0 = changes always come
-- (the default), 1 = not during quiet hours, like reminders.
ALTER TABLE push_subs ADD COLUMN quiet_changes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN quiet_changes INTEGER NOT NULL DEFAULT 0;
