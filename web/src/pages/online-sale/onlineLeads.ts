import { PRESETS, presetRange, type DateRange } from '../../components/dateRangePresets';
import { formatDate } from '../../utils/format';
import { ORIGINS } from '../../utils/origin';
import { joinShown, shown } from '../../utils/shownValue';

/**
 * Online Leads: the words, the tabs and the address of the page (2026-12-08). Kept apart from the page
 * so a test can read them. The server decides what is a lead (api/src/online-sale/lead-or-message.rules.ts)
 * and counts every tab under the same filters.
 */
export type Kind = 'lead' | 'message';
export type View = 'unassigned' | 'mine' | 'due' | 'overdue' | 'all';
export type Sort = 'newest' | 'oldest' | 'urgent' | 'name';

export const SECTIONS: { key: Kind; label: string; about: string }[] = [
  { key: 'lead', label: 'Leads', about: 'People we can reach: a phone or e-mail, a lead form, a seller, a deal, a visit or an appointment.' },
  { key: 'message', label: 'Messages', about: 'People who only wrote in a chat: a name, and no phone or e-mail yet. They move to Leads as soon as one is added or a seller takes them.' },
];
export const VIEWS: { key: View; label: string }[] = [
  { key: 'unassigned', label: 'No seller yet' }, { key: 'mine', label: 'Mine' }, { key: 'due', label: 'Due' },
  { key: 'overdue', label: 'Overdue' }, { key: 'all', label: 'All' },
];
export const SORTS: { key: Sort; label: string }[] = [
  { key: 'newest', label: 'Newest first' }, { key: 'oldest', label: 'Oldest first' }, { key: 'urgent', label: 'Most urgent first' }, { key: 'name', label: 'Name A to Z' },
];
/** The same as the server's: where somebody is waiting, the most urgent first. */
export const defaultSort = (view: View): Sort => (view === 'due' || view === 'overdue' ? 'urgent' : 'newest');

const RESPOND_IO = { key: 'respondio', label: 'respond.io' };
/** Sources that bring no online leads of their own get no button; their rows still say where they came from. */
const NO_BUTTON = ['venio', 'excel', 'mango', 'created'];
export const originButtons = (showRespondIo: boolean): { key: string; label: string }[] =>
  [...ORIGINS.filter((o) => !NO_BUTTON.includes(o.key)), ...(showRespondIo ? [RESPOND_IO] : [])];
export const originLabel = (key: string): string => [...ORIGINS, RESPOND_IO].find((o) => o.key === key)?.label ?? key;

/** What the address asks for. Anything it does not say, or says wrong, is the usual. */
export interface Asked { kind: Kind; view: View; sort: Sort; origin: string; search: string; from: string; to: string; seller: string; page: number }
export function askedOf(sp: URLSearchParams): Asked {
  const get = (k: string) => sp.get(k)?.trim() ?? '';
  const view = VIEWS.find((v) => v.key === get('view'))?.key ?? 'unassigned';
  return {
    kind: get('kind') === 'message' ? 'message' : 'lead', view, sort: SORTS.find((s) => s.key === get('sort'))?.key ?? defaultSort(view),
    origin: get('origin'), search: get('search'), from: get('from'), to: get('to'), seller: get('seller'), page: Math.max(1, Math.floor(Number(get('page'))) || 1),
  };
}

/** The address after a change. A new filter starts at the first page, and a new tab in its own order. */
export function withChange(sp: URLSearchParams, change: Record<string, string>): URLSearchParams {
  const n = new URLSearchParams(sp);
  for (const [k, v] of Object.entries(change)) { if (v) n.set(k, v); else n.delete(k); }
  if (!('page' in change)) n.delete('page');
  if ('view' in change && !('sort' in change)) n.delete('sort');
  return n;
}
export const FILTERS = ['origin', 'search', 'from', 'to', 'seller'] as const;
export const anyFilter = (a: Asked): boolean => FILTERS.some((k) => !!a[k]);

/** The customer's own fields, as a row of the list has them. */
export interface LeadFields {
  phone: string | null; mobile: string | null; email: string | null; nationality: string | null; project: string | null;
  source: string | null; campaign: string | null; leadForm: string | null; respondIo: { stage: string | null } | null;
}

/**
 * What a lead's row and card say about the customer, every value that says nothing left out (owner,
 * 2026-12-29: the phone cards read "null · null" and "Interested in null"; utils/shownValue.ts).
 * `reach` and `from` are '' when there is nothing to say, the others null.
 */
export function leadLines(it: LeadFields): { reach: string; from: string; project: string | null; nationality: string | null; stage: string | null } {
  return {
    // the first number there is: a phone of "null" leaves the mobile its place
    reach: joinShown([shown(it.phone) ?? it.mobile, it.email]),
    from: joinShown([it.source, it.campaign, it.leadForm]),
    project: shown(it.project),
    nationality: shown(it.nationality),
    stage: shown(it.respondIo?.stage),
  };
}

/** The link a number opens, so the list it opens has the same filters as the number. */
export const leadsLink = (q: Partial<Record<'kind' | 'view' | 'origin' | 'from' | 'to' | 'search' | 'seller' | 'sort', string>>): string =>
  `/online-sale?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][])}`;

/** Which preset these dates are: '' for no dates, 'custom' when they are nobody's preset. */
export function presetOf(r: DateRange): string {
  if (!r.from && !r.to) return '';
  return PRESETS.find((p) => { const x = presetRange(p.key); return x.from === r.from && x.to === r.to; })?.key ?? 'custom';
}

/** A yyyy-mm-dd as a date to read. It is a day, not a moment, so the device's time zone has no say. */
export const dayLabel = (ymd: string): string => formatDate(ymd, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Minutes as people say them: 45 min, 3 h, 6 days. */
export const howLong = (min: number): string => (min < 120 ? `${min} min` : min < 2880 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`);

/** "5 min ago": how fresh something is, which a date alone does not say. */
export function ago(at: string | null | undefined, now: number = Date.now()): string {
  const t = at ? new Date(at).getTime() : NaN;
  if (!Number.isFinite(t)) return 'never';
  const min = Math.floor((now - t) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
}
