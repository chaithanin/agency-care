import type { ActivityEntry } from '../deals/deal-activity.rules';

/**
 * Who did what on a customer or a deal, as the seller or the closer (owner, 2026-12-15). Pure.
 *
 * A person is the seller when the deal or the customer names them as its seller, the closer when it
 * names them as its closer, and both when it names them as both. Somebody it no longer names - the
 * seller before a reassignment - goes by the role of their account, so their work does not turn
 * anonymous the day the customer changes hands. Everybody else (an administrator, reception) has no
 * role here and is shown by name only.
 */

export type WorkRole = 'seller' | 'closer';

export interface Worker { userId: string | null; name: string; photoUrl?: string | null }

export interface WorkRoles {
  sellers: Worker[];
  closers: Worker[];
  /** The role of each account, by user id. */
  accountRole: Map<string, string>;
}

const ACCOUNT: Record<string, WorkRole> = { sales: 'seller', closer: 'closer' };

export function rolesOf(userId: string | null | undefined, r: WorkRoles): WorkRole[] {
  if (!userId) return [];
  const named: WorkRole[] = [
    ...(r.sellers.some((w) => w.userId === userId) ? ['seller' as const] : []),
    ...(r.closers.some((w) => w.userId === userId) ? ['closer' as const] : []),
  ];
  if (named.length) return named;
  const own = ACCOUNT[r.accountRole.get(userId) ?? ''];
  return own ? [own] : [];
}

export type HistoryEntry<T extends ActivityEntry = ActivityEntry> = T & { roles: WorkRole[] };

export const withRoles = <T extends ActivityEntry>(entries: readonly T[], r: WorkRoles): HistoryEntry<T>[] =>
  entries.map((e) => ({ ...e, roles: rolesOf(e.byId, r) }));

export interface HistoryPerson {
  /** How the page filters by this person: the login, else the name (staff without one, an imported note). */
  key: string;
  userId: string | null;
  name: string;
  photoUrl: string | null;
  roles: WorkRole[];
  /** Entries by this person; 0 for a seller or closer with nothing recorded - which is itself an answer. */
  count: number;
  last: Date | null;
}

export const personKey = (userId: string | null | undefined, name: string | null | undefined) => userId || `name:${(name ?? '').trim()}`;

/** Sellers first, then closers, then everybody else; the busiest first in each. */
export function historyPeople(entries: readonly HistoryEntry[], r: WorkRoles): HistoryPerson[] {
  const out = new Map<string, HistoryPerson>();
  const add = (w: Worker): HistoryPerson => {
    const key = personKey(w.userId, w.name);
    const had = out.get(key);
    if (had) return had;
    const p: HistoryPerson = { key, userId: w.userId, name: w.name, photoUrl: w.photoUrl ?? null, roles: rolesOf(w.userId, r), count: 0, last: null };
    out.set(key, p);
    return p;
  };
  // an employee with no login cannot be matched by id: the list that names them gives the role
  for (const [list, role] of [[r.sellers, 'seller'], [r.closers, 'closer']] as const) {
    for (const w of list) { const p = add(w); if (!p.roles.includes(role)) p.roles = [...p.roles, role]; }
  }
  for (const e of entries) {
    if (!e.byName) continue; // the system, or a run of edits by several people
    const p = add({ userId: e.byId, name: e.byName, photoUrl: e.byPhoto });
    p.count++;
    if (!p.last || e.at > p.last) p.last = e.at;
  }
  const rank = (p: HistoryPerson) => (p.roles.includes('seller') ? 0 : p.roles.includes('closer') ? 1 : 2);
  return [...out.values()].sort((a, b) => rank(a) - rank(b) || b.count - a.count || a.name.localeCompare(b.name));
}
