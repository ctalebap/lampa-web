import type { Account, AccountSettings, UserStore } from '../src/auth/users';
import type { MemoryPushStore } from './memoryPushStore';

/** The same rules as D1UserStore, in memory; deleting an account removes its linked subscriptions. */
export class MemoryUserStore implements UserStore {
  accounts = new Map<string, Account & { sub: string }>();
  private next = 1;
  constructor(private readonly push: MemoryPushStore) {}

  async get(id: string) {
    const a = this.accounts.get(id);
    if (!a) return null;
    const { sub: _sub, ...account } = a;
    return account;
  }
  async findOrCreate(sub: string, initial: AccountSettings) {
    const found = [...this.accounts.values()].find((a) => a.sub === sub);
    if (found) return { account: (await this.get(found.id))!, created: false };
    const id = `aaaaaaaa-0000-4000-8000-${String(this.next++).padStart(12, '0')}`;
    this.accounts.set(id, { id, sub, ...initial });
    return { account: (await this.get(id))!, created: true };
  }
  async update(id: string, change: Partial<AccountSettings>) {
    const a = this.accounts.get(id);
    if (a) this.accounts.set(id, { ...a, ...change });
  }
  async delete(id: string) {
    for (const [subId, u] of [...this.push.users]) if (u === id) await this.push.delete(subId);
    this.accounts.delete(id);
  }
}
