import { type AgencyNumber, type AgencyNumberSource, type AgencyPhoneIndex, otherPartyNumber, phoneKey } from './agency-phone-match.rules';

/**
 * Numbers on more than one agency (owner, 2026-11-19: "make the list of duplicate numbers").
 *
 * The call rule links a call to an agency only when exactly ONE agency has the number. When two or
 * more do, the call stays unlinked on purpose (155 calls at the 2026-11-19 back-fill). This is the
 * list the team fixes them from: each shared number, which agencies have it and in which field,
 * and how many unlinked calls are waiting on it. Once a number is left on one agency, the next
 * hourly sync links those calls by itself.
 */
export interface SharedNumberRow {
  /** the number as an agency record writes it (the first one seen) */
  number: string;
  key: string;
  agencies: { agencyId: string; name: string; code: string | null; fields: AgencyNumberSource[] }[];
  /** unlinked calls whose other party is this number */
  calls: number;
  lastCallAt: string | null;
}

type Call = { direction?: string | null; fromNumber?: string | null; toNumber?: string | null; startedAt?: Date | string | null };

export function sharedNumbers(input: {
  index: AgencyPhoneIndex;
  numbers: readonly AgencyNumber[];
  unlinkedCalls: readonly Call[];
  agencies: readonly { id: string; name: string; code: string | null }[];
}): SharedNumberRow[] {
  const shared = new Map<string, Set<string>>();
  // the numbers the rule refuses to decide on - a closed copy beside one active agency is decided
  for (const [k, owners] of input.index.contested) shared.set(k, new Set(owners));
  if (!shared.size) return [];

  const agencyById = new Map(input.agencies.map((a) => [a.id, a]));
  const display = new Map<string, string>();
  const fields = new Map<string, Map<string, Set<AgencyNumberSource>>>(); // key -> agency -> fields
  for (const n of input.numbers) {
    const k = phoneKey(n.raw);
    if (!k || !shared.get(k)?.has(n.agencyId)) continue;
    if (!display.has(k)) display.set(k, String(n.raw).trim());
    const byAgency = fields.get(k) ?? new Map<string, Set<AgencyNumberSource>>();
    const set = byAgency.get(n.agencyId) ?? new Set<AgencyNumberSource>();
    set.add(n.source);
    byAgency.set(n.agencyId, set);
    fields.set(k, byAgency);
  }

  const calls = new Map<string, { n: number; last: number }>();
  for (const c of input.unlinkedCalls) {
    const k = phoneKey(otherPartyNumber(c));
    if (!k || !shared.has(k)) continue;
    const at = c.startedAt ? new Date(c.startedAt).getTime() : 0;
    const cur = calls.get(k) ?? { n: 0, last: 0 };
    calls.set(k, { n: cur.n + 1, last: Math.max(cur.last, at) });
  }

  const rows: SharedNumberRow[] = [...shared.entries()].map(([k, owners]) => ({
    number: display.get(k) ?? k,
    key: k,
    agencies: [...owners].map((id) => {
      const a = agencyById.get(id);
      return { agencyId: id, name: a?.name ?? 'Unknown agency', code: a?.code ?? null, fields: [...(fields.get(k)?.get(id) ?? [])].sort() };
    }).sort((x, y) => x.name.localeCompare(y.name)),
    calls: calls.get(k)?.n ?? 0,
    lastCallAt: calls.get(k)?.last ? new Date(calls.get(k)!.last).toISOString() : null,
  }));
  // the numbers holding up the most calls first; then by number so the order is stable
  return rows.sort((a, b) => (b.calls - a.calls) || a.key.localeCompare(b.key));
}
