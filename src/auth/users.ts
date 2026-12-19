// Accounts (migrations/0003_users.sql). An account holds the same settings as the device cookies.

import { parseSubqueueId } from '../model';
import { parseLang, parseTheme, type Prefs } from '../prefs';
import { parseLead, quietOf } from '../schedule/reminders';

/** What an account remembers: everything in Prefs except the device's own push subscription. */
export type AccountSettings = Omit<Prefs, 'push'>;

export interface Account extends AccountSettings {
  id: string;
}

export interface UserStore {
  get(id: string): Promise<Account | null>;
  /** The account for a Google id; a new one starts with `initial` (the device's settings). */
  findOrCreate(sub: string, initial: AccountSettings, now: Date): Promise<{ account: Account; created: boolean }>;
  update(id: string, change: Partial<AccountSettings>, now: Date): Promise<void>;
  /** "Видалити акаунт": the account and every push subscription linked to it. */
  delete(id: string): Promise<void>;
}

type Row = Record<string, string | number | null>;

function fromRow(r: Row): Account {
  return {
    id: String(r.id),
    sq: parseSubqueueId(r.subqueue as string | null),
    address: (r.address as string | null) ?? null,
    lang: parseLang(r.lang as string) ?? 'uk',
    theme: parseTheme(r.theme as string) ?? 'system',
    leadMin: parseLead(String(r.lead_min)) ?? 0,
    quiet: quietOf(r.quiet_from as number | null, r.quiet_to as number | null, r.quiet_changes),
  };
}

const COLUMNS = 'id, subqueue, address, lang, theme, lead_min, quiet_from, quiet_to, quiet_changes';

/** Column values for a (partial) change, in a fixed order. */
function columns(c: Partial<AccountSettings>): [string, string | number | null][] {
  const out: [string, string | number | null][] = [];
  if (c.sq !== undefined) out.push(['subqueue', c.sq]);
  if (c.address !== undefined) out.push(['address', c.address]);
  if (c.lang !== undefined) out.push(['lang', c.lang]);
  if (c.theme !== undefined) out.push(['theme', c.theme]);
  if (c.leadMin !== undefined) out.push(['lead_min', c.leadMin]);
  if (c.quiet !== undefined) {
    out.push(['quiet_from', c.quiet?.from ?? null], ['quiet_to', c.quiet?.to ?? null], ['quiet_changes', c.quiet?.changes ? 1 : 0]);
  }
  return out;
}

export class D1UserStore implements UserStore {
  constructor(private readonly db: D1Database) {}

  async get(id: string): Promise<Account | null> {
    const row = await this.db.prepare(`SELECT ${COLUMNS} FROM users WHERE id = ?`).bind(id).first<Row>();
    return row ? fromRow(row) : null;
  }

  async findOrCreate(sub: string, initial: AccountSettings, now: Date): Promise<{ account: Account; created: boolean }> {
    const found = await this.db.prepare(`SELECT ${COLUMNS} FROM users WHERE google_sub = ?`).bind(sub).first<Row>();
    if (found) return { account: fromRow(found), created: false };
    const id = crypto.randomUUID();
    const at = now.toISOString();
    const cols = columns(initial);
    // Two first sign-ins at once: the second insert is ignored and both read the same row.
    await this.db
      .prepare(
        `INSERT INTO users (id, google_sub, created_at, updated_at, ${cols.map(([c]) => c).join(', ')})
         VALUES (?, ?, ?, ?, ${cols.map(() => '?').join(', ')}) ON CONFLICT (google_sub) DO NOTHING`,
      )
      .bind(id, sub, at, at, ...cols.map(([, v]) => v))
      .run();
    const row = await this.db.prepare(`SELECT ${COLUMNS} FROM users WHERE google_sub = ?`).bind(sub).first<Row>();
    return { account: fromRow(row!), created: String(row!.id) === id };
  }

  async update(id: string, change: Partial<AccountSettings>, now: Date): Promise<void> {
    const cols = columns(change);
    if (cols.length === 0) return;
    await this.db
      .prepare(`UPDATE users SET ${cols.map(([c]) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .bind(...cols.map(([, v]) => v), now.toISOString(), id)
      .run();
  }

  async delete(id: string): Promise<void> {
    await this.db.batch([
      this.db.prepare('DELETE FROM sent WHERE sub_id IN (SELECT id FROM push_subs WHERE user_id = ?)').bind(id),
      this.db.prepare('DELETE FROM push_subs WHERE user_id = ?').bind(id),
      this.db.prepare('DELETE FROM users WHERE id = ?').bind(id),
    ]);
  }
}
