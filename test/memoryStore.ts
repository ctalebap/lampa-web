import { EMPTY_PAGE_STATE, type CheckWrite, type HistoryStore, type PageState, type StoredDay } from '../src/history/store';
import { decodeDayHours } from '../src/model';

export class MemoryStore implements HistoryStore {
  state: PageState = { ...EMPTY_PAGE_STATE };
  stored = new Map<string, StoredDay>();
  versions: CheckWrite['versions'] = [];

  async pageState() {
    return { ...this.state };
  }
  async days(dates: string[]) {
    return new Map(dates.filter((d) => this.stored.has(d)).map((d) => [d, { ...this.stored.get(d)! }]));
  }
  async write(w: CheckWrite) {
    this.state = { ...w.state };
    for (const d of w.days) this.stored.set(d.date, { ...d });
    this.versions.push(...w.versions);
  }
  hours(date: string) {
    const d = this.stored.get(date);
    return d ? decodeDayHours(d.hoursJson) : undefined;
  }
}
