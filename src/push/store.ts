// Push subscriptions and the reminders already sent (migrations/0002_push.sql).

import type { IsoDate, SubqueueId } from '../model';
import { parseSubqueueId } from '../model';
import type { LeadTime, QuietHours } from '../schedule/reminders';
import { parseLead, quietOf } from '../schedule/reminders';
import type { Lang } from '../text';
import type { PushTarget } from './webpush';

/** What a subscription follows; copied from the device's settings cookies. */
export interface PushSettings {
  subqueue: SubqueueId;
  lang: Lang;
  leadMin: LeadTime;
  quiet: QuietHours | null;
}

export interface PushSub extends PushTarget, PushSettings {
  id: string;
}

export interface ReminderClaim {
  sq: SubqueueId;
  lead: LeadTime;
  date: IsoDate;
  start: number;
  /** Kyiv minute of the reminder moment, for quiet hours. */
  minute: number;
}

export interface PushStore {
  get(id: string): Promise<PushSub | null>;
  getMany(ids: string[]): Promise<PushSub[]>;
  /**
   * Saves a browser subscription and returns its id. The row named by `preferId` (the device's cookie) is
   * reused, so a renewed endpoint replaces the old one; otherwise a known endpoint keeps its row.
   */
  save(target: PushTarget, settings: PushSettings, preferId: string | null, now: Date): Promise<string>;
  update(id: string, settings: Partial<PushSettings>): Promise<void>;
  /** Signed-in devices: every subscription of the account follows its settings (SPEC §8). */
  updateForUser(userId: string, settings: Partial<PushSettings>): Promise<void>;
  /** Ties a device's subscription to an account, or unties it on sign-out (null). */
  link(id: string, userId: string | null): Promise<void>;
  delete(id: string): Promise<void>;
  /**
   * The subscriptions a schedule change goes to: all of the subqueue's, except those whose quiet hours hold
   * back changes too and cover `minute` (Kyiv minute of day).
   */
  idsForChange(sq: SubqueueId, minute: number): Promise<string[]>;
  /** Marks a reminder as sent for every matching subscription outside quiet hours; returns those ids. */
  claimReminder(c: ReminderClaim, now: Date): Promise<string[]>;
  markOk(ids: string[], now: Date): Promise<void>;
  pruneSent(before: IsoDate): Promise<void>;
}

type Row = Record<string, string | number | null>;

function fromRow(r: Row): PushSub {
  return {
    id: String(r.id),
    endpoint: String(r.endpoint),
    p256dh: String(r.p256dh),
    auth: String(r.auth),
    subqueue: parseSubqueueId(String(r.subqueue)) ?? '1-1',
    lang: r.lang === 'en' ? 'en' : 'uk',
    leadMin: parseLead(String(r.lead_min)) ?? 0,
    quiet: quietOf(r.quiet_from as number | null, r.quiet_to as number | null, r.quiet_changes),
  };
}

const COLUMNS = 'id, endpoint, p256dh, auth, subqueue, lang, lead_min, quiet_from, quiet_to, quiet_changes';

/**
 * "The row's quiet hours cover minute ?2", as in isQuiet(): from < to is a window within the day, from > to
 * wraps past midnight.
 */
const QUIET_AT = `(quiet_from IS NOT NULL AND quiet_to IS NOT NULL AND (
             (quiet_from < quiet_to AND ?2 >= quiet_from AND ?2 < quiet_to) OR
             (quiet_from > quiet_to AND (?2 >= quiet_from OR ?2 < quiet_to))))`;

export class D1PushStore implements PushStore {
  constructor(private readonly db: D1Database) {}

  async get(id: string): Promise<PushSub | null> {
    const row = await this.db.prepare(`SELECT ${COLUMNS} FROM push_subs WHERE id = ?`).bind(id).first<Row>();
    return row ? fromRow(row) : null;
  }

  async getMany(ids: string[]): Promise<PushSub[]> {
    if (ids.length === 0) return [];
    const marks = ids.map(() => '?').join(',');
    const { results } = await this.db.prepare(`SELECT ${COLUMNS} FROM push_subs WHERE id IN (${marks})`).bind(...ids).all<Row>();
    return results.map(fromRow);
  }

  async save(target: PushTarget, s: PushSettings, preferId: string | null, now: Date): Promise<string> {
    const byEndpoint = await this.db.prepare('SELECT id FROM push_subs WHERE endpoint = ?').bind(target.endpoint).first<{ id: string }>();
    const preferred = preferId ? await this.get(preferId) : null;
    const id = preferred?.id ?? byEndpoint?.id ?? crypto.randomUUID();
    const statements: D1PreparedStatement[] = [];
    if (byEndpoint && byEndpoint.id !== id) {
      statements.push(this.db.prepare('DELETE FROM push_subs WHERE id = ?').bind(byEndpoint.id));
    }
    statements.push(
      this.db
        .prepare(
          `INSERT INTO push_subs (id, endpoint, p256dh, auth, subqueue, lang, lead_min, quiet_from, quiet_to, quiet_changes, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
           ON CONFLICT (id) DO UPDATE SET endpoint = ?2, p256dh = ?3, auth = ?4, subqueue = ?5, lang = ?6,
             lead_min = ?7, quiet_from = ?8, quiet_to = ?9, quiet_changes = ?10`,
        )
        .bind(id, target.endpoint, target.p256dh, target.auth, s.subqueue, s.lang, s.leadMin, s.quiet?.from ?? null, s.quiet?.to ?? null, s.quiet?.changes ? 1 : 0, now.toISOString()),
    );
    await this.db.batch(statements);
    return id;
  }

  async update(id: string, s: Partial<PushSettings>): Promise<void> {
    await this.updateWhere('id', id, s);
  }

  async updateForUser(userId: string, s: Partial<PushSettings>): Promise<void> {
    await this.updateWhere('user_id', userId, s);
  }

  async link(id: string, userId: string | null): Promise<void> {
    await this.db.prepare('UPDATE push_subs SET user_id = ? WHERE id = ?').bind(userId, id).run();
  }

  private async updateWhere(column: 'id' | 'user_id', value: string, s: Partial<PushSettings>): Promise<void> {
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (s.subqueue) sets.push('subqueue = ?'), values.push(s.subqueue);
    if (s.lang) sets.push('lang = ?'), values.push(s.lang);
    if (s.leadMin !== undefined) sets.push('lead_min = ?'), values.push(s.leadMin);
    if (s.quiet !== undefined) {
      sets.push('quiet_from = ?', 'quiet_to = ?', 'quiet_changes = ?');
      values.push(s.quiet?.from ?? null, s.quiet?.to ?? null, s.quiet?.changes ? 1 : 0);
    }
    if (sets.length === 0) return;
    await this.db.prepare(`UPDATE push_subs SET ${sets.join(', ')} WHERE ${column} = ?`).bind(...values, value).run();
  }

  async delete(id: string): Promise<void> {
    await this.db.batch([
      this.db.prepare('DELETE FROM push_subs WHERE id = ?').bind(id),
      this.db.prepare('DELETE FROM sent WHERE sub_id = ?').bind(id),
    ]);
  }

  async idsForChange(sq: SubqueueId, minute: number): Promise<string[]> {
    const { results } = await this.db
      .prepare(
        `SELECT id FROM push_subs
         WHERE subqueue = ?1
           AND NOT (quiet_changes = 1 AND ${QUIET_AT})`,
      )
      .bind(sq, minute)
      .all<{ id: string }>();
    return results.map((r) => r.id);
  }

  async claimReminder(c: ReminderClaim, now: Date): Promise<string[]> {
    const { results } = await this.db
      .prepare(
        `INSERT INTO sent (sub_id, kind, date, start_min, sent_at)
         SELECT id, 'reminder', ?1, ?2, ?3 FROM push_subs
         WHERE subqueue = ?4 AND lead_min = ?5
           AND NOT ${QUIET_AT.replaceAll('?2', '?6')}
         ON CONFLICT DO NOTHING
         RETURNING sub_id`,
      )
      .bind(c.date, c.start, now.toISOString(), c.sq, c.lead, c.minute)
      .all<{ sub_id: string }>();
    return results.map((r) => r.sub_id);
  }

  async markOk(ids: string[], now: Date): Promise<void> {
    if (ids.length === 0) return;
    const marks = ids.map(() => '?').join(',');
    await this.db.prepare(`UPDATE push_subs SET last_ok = ? WHERE id IN (${marks})`).bind(now.toISOString(), ...ids).run();
  }

  async pruneSent(before: IsoDate): Promise<void> {
    await this.db.prepare('DELETE FROM sent WHERE date < ?').bind(before).run();
  }
}
