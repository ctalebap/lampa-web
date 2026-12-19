// Where the schedule history lives (SPEC §4.1). D1 in production; tests use an in-memory copy.

import type { IsoDate } from '../model';

export interface StoredDay {
  date: IsoDate;
  hoursJson: string;
  publishedAt: string;
  changedAt: string;
  seenAt: string;
}

export interface PageState {
  fetchedAt: string | null;
  checkedAt: string | null;
  errorKind: 'network' | 'http' | 'parse' | null;
  errorMessage: string | null;
  sourceHash: string | null;
  etag: string | null;
  lastModified: string | null;
}

export const EMPTY_PAGE_STATE: PageState = {
  fetchedAt: null,
  checkedAt: null,
  errorKind: null,
  errorMessage: null,
  sourceHash: null,
  etag: null,
  lastModified: null,
};

/** Everything one check writes, applied atomically. */
export interface CheckWrite {
  state: PageState;
  /** Days to insert or replace. */
  days: StoredDay[];
  /** New distinct tables, appended to the history. */
  versions: { date: IsoDate; seenAt: string; hoursJson: string }[];
}

export interface HistoryStore {
  pageState(): Promise<PageState>;
  days(dates: IsoDate[]): Promise<Map<IsoDate, StoredDay>>;
  write(w: CheckWrite): Promise<void>;
}

export class D1HistoryStore implements HistoryStore {
  constructor(private readonly db: D1Database) {}

  async pageState(): Promise<PageState> {
    const row = await this.db
      .prepare(
        `SELECT fetched_at, checked_at, error_kind, error_message, source_hash, etag, last_modified
         FROM page_state WHERE id = 1`,
      )
      .first<Record<string, string | null>>();
    if (!row) return { ...EMPTY_PAGE_STATE };
    return {
      fetchedAt: row.fetched_at ?? null,
      checkedAt: row.checked_at ?? null,
      errorKind: (row.error_kind as PageState['errorKind']) ?? null,
      errorMessage: row.error_message ?? null,
      sourceHash: row.source_hash ?? null,
      etag: row.etag ?? null,
      lastModified: row.last_modified ?? null,
    };
  }

  async days(dates: IsoDate[]): Promise<Map<IsoDate, StoredDay>> {
    const out = new Map<IsoDate, StoredDay>();
    if (dates.length === 0) return out;
    const { results } = await this.db
      .prepare(
        `SELECT date, hours_json, published_at, changed_at, seen_at FROM days
         WHERE date IN (${dates.map(() => '?').join(',')})`,
      )
      .bind(...dates)
      .all<Record<string, string>>();
    for (const r of results) {
      out.set(r.date!, {
        date: r.date!,
        hoursJson: r.hours_json!,
        publishedAt: r.published_at!,
        changedAt: r.changed_at!,
        seenAt: r.seen_at!,
      });
    }
    return out;
  }

  async write(w: CheckWrite): Promise<void> {
    const s = w.state;
    const statements = [
      this.db
        .prepare(
          `INSERT INTO page_state (id, fetched_at, checked_at, error_kind, error_message, source_hash, etag, last_modified)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             fetched_at = excluded.fetched_at, checked_at = excluded.checked_at,
             error_kind = excluded.error_kind, error_message = excluded.error_message,
             source_hash = excluded.source_hash, etag = excluded.etag, last_modified = excluded.last_modified`,
        )
        .bind(s.fetchedAt, s.checkedAt, s.errorKind, s.errorMessage, s.sourceHash, s.etag, s.lastModified),
      ...w.days.map((d) =>
        this.db
          .prepare(
            `INSERT INTO days (date, hours_json, published_at, changed_at, seen_at) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (date) DO UPDATE SET
               hours_json = excluded.hours_json, changed_at = excluded.changed_at, seen_at = excluded.seen_at`,
          )
          .bind(d.date, d.hoursJson, d.publishedAt, d.changedAt, d.seenAt),
      ),
      ...w.versions.map((v) =>
        this.db
          .prepare('INSERT OR IGNORE INTO day_versions (date, seen_at, hours_json) VALUES (?, ?, ?)')
          .bind(v.date, v.seenAt, v.hoursJson),
      ),
    ];
    await this.db.batch(statements);
  }
}
