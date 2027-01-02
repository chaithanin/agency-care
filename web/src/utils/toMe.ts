/**
 * To me's choices (owner, 2027-01-02): which kind, which days, and the words searched for. Plain
 * functions, so the panel (components/ToMe.tsx) and its tests decide alike.
 *
 *   "Please add here search filter for today tomorrow this week this month. Also approval. Change
 *    word to be For approval"
 *
 * His choices: a row is judged by the work's own day (a content item's publish day, a task's due date,
 * a leave's first day: api/src/to-me/to-me.days.ts), and by the day it came in where it has none (a
 * mention, a tag, a reply); a search box as well, over the title, the project, the person and where it
 * comes from; "For approval" on the chip and on every row.
 *
 * Days are Bangkok's (utils/today.ts), and a week runs Monday to Sunday, as My duties' This week
 * (api marketing-content.rules.ts weekStart). Late work - its own day gone by, still waiting for you -
 * is in Today, This week and This month ("late is late whatever the window", marketing-team.rules.ts
 * timeView), so picking Today never hides it. Tomorrow is only tomorrow.
 */
import { businessToday, businessYmd, monthRange, shiftYmd } from './today';
import { textMatches, type SearchValue } from './textMatch';

export type ToMeKind = 'approval' | 'request' | 'mention' | 'tag' | 'reply';

export interface ToMeItem {
  id: string;
  kind: ToMeKind;
  from: string;
  title: string;
  body: string | null;
  who: { name: string; userId?: string | null; employeeId?: string | null } | null;
  at: string;
  /** The work's own day, YYYY-MM-DD in Bangkok; null or absent where it has none (the list then goes by `at`). */
  day?: string | null;
  link: string | null;
  pending: boolean;
  noticeId?: string;
}

export interface ToMeAnswer { waiting: ToMeItem[]; notes: ToMeItem[]; count: number; waitingCount: number }

/** The kinds, in the order their chips are shown; `label` is a row's, `many` the chip's. */
export const KINDS: { key: ToMeKind; label: string; many: string; none: string; color: 'error' | 'warning' | 'info' | 'secondary' | 'success' }[] = [
  { key: 'approval', label: 'For approval', many: 'For approval', none: 'Nothing waits for your approval.', color: 'error' },
  { key: 'request', label: 'Request', many: 'Requests', none: 'No requests for you.', color: 'warning' },
  { key: 'mention', label: 'Mention', many: 'Mentions', none: 'No mentions for you.', color: 'info' },
  { key: 'tag', label: 'Tag', many: 'Tags', none: 'No tags for you.', color: 'secondary' },
  { key: 'reply', label: 'Reply', many: 'Replies', none: 'No replies for you.', color: 'success' },
];
export const KIND = Object.fromEntries(KINDS.map((k) => [k.key, k])) as Record<ToMeKind, (typeof KINDS)[number]>;
export type KindChoice = ToMeKind | 'all';
export const isKindChoice = (v: unknown): v is KindChoice => v === 'all' || KINDS.some((k) => k.key === v);

// ── the days ─────────────────────────────────────────────────────────────────────────────────────

export type ToMeWhen = 'any' | 'today' | 'tomorrow' | 'week' | 'month';
/** The date choices; `late`: late work is in it too. */
export const WHENS: { key: ToMeWhen; label: string; late: boolean }[] = [
  { key: 'any', label: 'Any day', late: false },
  { key: 'today', label: 'Today', late: true },
  { key: 'tomorrow', label: 'Tomorrow', late: false },
  { key: 'week', label: 'This week', late: true },
  { key: 'month', label: 'This month', late: true },
];
export const WHEN = Object.fromEntries(WHENS.map((w) => [w.key, w])) as Record<ToMeWhen, (typeof WHENS)[number]>;
export const isWhen = (v: unknown): v is ToMeWhen => WHENS.some((w) => w.key === v);

/** Monday of the week a day is in. */
export function mondayOf(day: string): string {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return shiftYmd(day, -((wd + 6) % 7));
}

/** The days a choice covers, in Bangkok; null for Any day. */
export function whenDays(when: ToMeWhen, now: Date = new Date()): { from: string; to: string } | null {
  const today = businessToday(now);
  switch (when) {
    case 'today': return { from: today, to: today };
    case 'tomorrow': { const t = shiftYmd(today, 1); return { from: t, to: t }; }
    case 'week': { const mon = mondayOf(today); return { from: mon, to: shiftYmd(mon, 6) }; }
    case 'month': return monthRange(today);
    default: return null;
  }
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** The work's own day, when the row has one. */
export const ownDay = (it: Pick<ToMeItem, 'day'>): string | null => (typeof it.day === 'string' && YMD.test(it.day) ? it.day : null);
/** The day a row is judged by: its own, else the Bangkok day it came in. */
export const rowDay = (it: Pick<ToMeItem, 'day' | 'at'>): string => ownDay(it) ?? businessYmd(it.at);
/** Still waiting for you, and its own day has gone by. A row with no day of its own is never late. */
export const isLate = (it: Pick<ToMeItem, 'day' | 'pending'>, today: string): boolean => {
  const d = ownDay(it);
  return it.pending && !!d && d < today;
};

/** Whether a row is in a date choice. */
export function onWhen(it: ToMeItem, when: ToMeWhen, now: Date = new Date()): boolean {
  const days = whenDays(when, now);
  if (!days) return true;
  const d = rowDay(it);
  if (d >= days.from && d <= days.to) return true;
  return WHEN[when].late && isLate(it, businessToday(now));
}

// ── the search ───────────────────────────────────────────────────────────────────────────────────

/** What the search box looks through: the title, the project (or a note's text), the person, and where it comes from. */
export const searchValues = (it: ToMeItem): SearchValue[] => [it.title, it.body, it.who?.name, it.from];
/** Every word of the search somewhere in the row (utils/textMatch.ts, the one rule of every search box). */
export const matchesSearch = (it: ToMeItem, q: string): boolean => textMatches(searchValues(it), q);

// ── together ─────────────────────────────────────────────────────────────────────────────────────

export interface ToMeChoice { kind: KindChoice; when: ToMeWhen; q: string }

/** The rows the date and the search leave, of every kind: what the chips count. */
export function narrowed(rows: ToMeItem[], c: Pick<ToMeChoice, 'when' | 'q'>, now: Date = new Date()): ToMeItem[] {
  return rows.filter((it) => onWhen(it, c.when, now) && matchesSearch(it, c.q));
}

/** The rows shown: the kind chip, the date and the search, together. */
export function shownRows(rows: ToMeItem[], c: ToMeChoice, now: Date = new Date()): ToMeItem[] {
  return narrowed(rows, c, now).filter((it) => c.kind === 'all' || it.kind === c.kind);
}

/** Each chip's red count, following the date and the search. */
export function redCounts(rows: ToMeItem[], c: Pick<ToMeChoice, 'when' | 'q'>, now: Date = new Date()): Record<KindChoice, number> {
  const out: Record<KindChoice, number> = { all: 0, approval: 0, request: 0, mention: 0, tag: 0, reply: 0 };
  for (const it of narrowed(rows, c, now)) {
    if (!it.pending) continue;
    out.all += 1;
    out[it.kind] += 1;
  }
  return out;
}

/** True while the date or the search leaves something out. */
export const isNarrowed = (c: Pick<ToMeChoice, 'when' | 'q'>): boolean => c.when !== 'any' || c.q.trim().length > 0;

// ── the words ────────────────────────────────────────────────────────────────────────────────────

/** "3 Jan" for a YYYY-MM-DD, read as the day it names (not moved by the device's zone). */
export function dayText(day: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
}

/** Days between two YYYY-MM-DD. */
const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/**
 * A row's own day, on its right: "Today", "Tomorrow", "5 Jan", "Late · 31 Dec"; null when it has none.
 * The year only for a day more than half a year away, so a phone's line keeps room for where it is from.
 */
export function rowDayTag(it: ToMeItem, today: string): { text: string; late: boolean } | null {
  const d = ownDay(it);
  if (!d) return null;
  const plain = dayText(d, daysApart(d, today) > 180 ? { day: 'numeric', month: 'short', year: 'numeric' } : undefined);
  if (isLate(it, today)) return { text: `Late · ${plain}`, late: true };
  if (d === today) return { text: 'Today', late: false };
  if (d === shiftYmd(today, 1)) return { text: 'Tomorrow', late: false };
  return { text: plain, late: false };
}

/** The days a choice covers, in words: "Sun 3 Jan", "28 Dec – 3 Jan", "1 – 31 Jan"; "" for Any day. */
export function whenRangeText(when: ToMeWhen, now: Date = new Date()): string {
  const d = whenDays(when, now);
  if (!d) return '';
  if (d.from === d.to) return dayText(d.from, { weekday: 'short', day: 'numeric', month: 'short' });
  return d.from.slice(0, 7) === d.to.slice(0, 7) ? `${Number(d.from.slice(8))} – ${dayText(d.to)}` : `${dayText(d.from)} – ${dayText(d.to)}`;
}

/** What a choice covers, under the search box and in the day menu: "28 Dec – 3 Jan · late included"; "Every day" for Any day. */
export function whenCaption(when: ToMeWhen, now: Date = new Date()): string {
  if (when === 'any') return 'Every day';
  return `${whenRangeText(when, now)}${WHEN[when].late ? ' · late included' : ''}`;
}

/** What an empty list says: which kind, and the date and the search when they leave everything out. */
export function emptyText(c: ToMeChoice): string {
  if (!isNarrowed(c)) return c.kind === 'all' ? 'Nobody is waiting for you.' : KIND[c.kind].none;
  const q = c.q.trim();
  return `Nothing${c.kind !== 'all' ? ` in ${KIND[c.kind].many}` : ''}${q ? ` matches “${q}”` : ''}${c.when !== 'any' ? ` for ${WHEN[c.when].label.toLowerCase()}` : ''}.`;
}
