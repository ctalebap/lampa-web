import type { PushSettings, PushStore, PushSub, ReminderClaim } from '../src/push/store';
import type { PushTarget } from '../src/push/webpush';
import { isQuiet } from '../src/schedule/reminders';

/** The same rules as D1PushStore, in memory. */
export class MemoryPushStore implements PushStore {
  subs = new Map<string, PushSub>();
  sent = new Set<string>();
  ok = new Map<string, string>();
  private next = 1;

  async get(id: string) {
    const s = this.subs.get(id);
    return s ? { ...s } : null;
  }
  async getMany(ids: string[]) {
    return ids.flatMap((id) => (this.subs.has(id) ? [{ ...this.subs.get(id)! }] : []));
  }
  async save(t: PushTarget, s: PushSettings, preferId: string | null, _now: Date) {
    const byEndpoint = [...this.subs.values()].find((x) => x.endpoint === t.endpoint);
    const id = (preferId && this.subs.has(preferId) ? preferId : null) ?? byEndpoint?.id ?? `00000000-0000-4000-8000-${String(this.next++).padStart(12, '0')}`;
    if (byEndpoint && byEndpoint.id !== id) this.subs.delete(byEndpoint.id);
    this.subs.set(id, { id, ...t, ...s });
    return id;
  }
  async update(id: string, s: Partial<PushSettings>) {
    const x = this.subs.get(id);
    if (x) this.subs.set(id, { ...x, ...s });
  }
  users = new Map<string, string | null>();
  async updateForUser(userId: string, s: Partial<PushSettings>) {
    for (const [id, u] of this.users) if (u === userId) await this.update(id, s);
  }
  async link(id: string, userId: string | null) {
    if (this.subs.has(id)) this.users.set(id, userId);
  }
  async delete(id: string) {
    this.users.delete(id);
    this.subs.delete(id);
  }
  async idsForChange(sq: string, minute: number) {
    return [...this.subs.values()]
      .filter((s) => s.subqueue === sq && !(s.quiet?.changes && isQuiet(s.quiet, minute)))
      .map((s) => s.id);
  }
  async claimReminder(c: ReminderClaim) {
    const ids: string[] = [];
    for (const s of this.subs.values()) {
      if (s.subqueue !== c.sq || s.leadMin !== c.lead || isQuiet(s.quiet, c.minute)) continue;
      const key = `${s.id}|reminder|${c.date}|${c.start}`;
      if (this.sent.has(key)) continue;
      this.sent.add(key);
      ids.push(s.id);
    }
    return ids;
  }
  async markOk(ids: string[], now: Date) {
    for (const id of ids) this.ok.set(id, now.toISOString());
  }
  async pruneSent() {}
}
