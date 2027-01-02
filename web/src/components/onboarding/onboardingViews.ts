/**
 * The Onboarding page's three views (owner, 2026-12-31: "Please add option to see as Callander view
 * or pipline view of agency onboarding … So we can easely see the information") - the parts a test
 * can reach without a browser.
 *
 *   Cards     the page as it was: one card per onboarding (the default)
 *   Pipeline  New Acquisition's board itself, Not started included, driven by this page's filters
 *             (NewAgencyPipeline with `embed`: its own Search, Seller and Added since are not drawn)
 *   Calendar  each onboarding on its follow-up, start, phase-finished and completion days
 *             (api/src/agency-onboarding/onboarding-calendar.rules.ts)
 *
 * The view picked is the page's state (Back returns to it) and is remembered on this device.
 */

export const ONB_VIEWS = ['cards', 'pipeline', 'calendar'] as const;
export type OnbView = (typeof ONB_VIEWS)[number];
export const ONB_VIEW_LABEL: Record<OnbView, string> = { cards: 'Cards', pipeline: 'Pipeline', calendar: 'Calendar' };

/** Where this device keeps the view last picked. */
export const VIEW_STORE_KEY = 'onboarding_view';

/** The view a value names, or null when it names none (an old link, a typo, nothing at all). */
export function onbViewOf(v: unknown): OnbView | null {
  return typeof v === 'string' && (ONB_VIEWS as readonly string[]).includes(v) ? (v as OnbView) : null;
}

/** The view this device last picked, or Cards. Storage that cannot be read (private mode) is Cards. */
export function storedView(store: Pick<Storage, 'getItem'> | null | undefined = safeStorage()): OnbView {
  try { return onbViewOf(store?.getItem(VIEW_STORE_KEY)) ?? 'cards'; } catch { return 'cards'; }
}

export function rememberView(view: OnbView, store: Pick<Storage, 'setItem'> | null | undefined = safeStorage()) {
  try { store?.setItem(VIEW_STORE_KEY, view); } catch { /* a full or blocked storage keeps nothing */ }
}

function safeStorage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}

/** The page's filters as the Pipeline and Calendar requests send them: only those set, trimmed. */
export interface PageFilters { q?: string; status?: string; phase?: string; from?: string; to?: string }
export function filterParams(f: PageFilters): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ['q', 'status', 'phase', 'from', 'to'] as const) {
    const v = f[k]?.trim();
    if (v) out[k] = v;
  }
  return out;
}

// ── the calendar ─────────────────────────────────────────────────────────────

export const CAL_KINDS = ['follow_up', 'started', 'phase_done', 'completed'] as const;
export type CalKind = (typeof CAL_KINDS)[number];

/** An entry as `GET /agency-onboarding/calendar` gives it. */
export interface OnbCalEntry {
  id: string;
  kind: CalKind;
  /** yyyy-mm-dd, Bangkok. */
  day: string;
  label: string;
  late: boolean;
  agencyId: string;
  agencyName: string;
  agencyCode: string;
  status: string;
  phase: number;
  employeeId: string | null;
  employeeName: string;
  donePhase?: number;
  donePhaseName?: string;
  activityType?: string | null;
}

export interface OnbCalOnboarding {
  agencyId: string;
  agencyName: string;
  agencyCode: string;
  status: string;
  phase: number;
  employeeId: string | null;
  employeeName: string;
}

export interface OnbCalData {
  today: string;
  /** How many onboardings the page's filters let through. */
  onboardings: number;
  entries: OnbCalEntry[];
  /** Onboardings that owe no follow-up: no Next Follow-up set, or the one set was made. */
  noFollowUp: OnbCalOnboarding[];
}

type ChipColor = 'default' | 'primary' | 'success' | 'warning' | 'error' | 'info';

/** The legend, in order. A late follow-up is red whatever else it is. */
export const LEGEND: { key: CalKind | 'late'; label: string; color: ChipColor }[] = [
  { key: 'follow_up', label: 'Follow-up', color: 'warning' },
  { key: 'late', label: 'Late follow-up', color: 'error' },
  { key: 'started', label: 'Started', color: 'default' },
  { key: 'phase_done', label: 'Phase done', color: 'primary' },
  { key: 'completed', label: 'Completed', color: 'success' },
];

const KIND_COLOR: Record<CalKind, ChipColor> = { follow_up: 'warning', started: 'default', phase_done: 'primary', completed: 'success' };

export const entryColor = (e: Pick<OnbCalEntry, 'kind' | 'late'>): ChipColor => (e.late ? 'error' : KIND_COLOR[e.kind]);

/**
 * The short word in front of the agency's name on a day of the month. A late follow-up says so in
 * words as well as in red: in the dark theme the theme's red and its follow-up orange are one colour.
 */
export function entryChipLabel(e: Pick<OnbCalEntry, 'kind' | 'agencyName' | 'donePhase' | 'late'>): string {
  if (e.late) return `Late · ${e.agencyName}`;
  if (e.kind === 'phase_done') return `P${e.donePhase ?? '?'} · ${e.agencyName}`;
  if (e.kind === 'started') return `Start · ${e.agencyName}`;
  if (e.kind === 'completed') return `Done · ${e.agencyName}`;
  return e.agencyName;
}

/** The line about an entry: what happens or happened that day, and whose it is. */
export function entrySummary(e: OnbCalEntry): string {
  const what = e.kind === 'follow_up'
    ? `${e.late ? 'Late follow-up' : 'Follow-up'}${e.activityType ? ` (after a ${e.activityType})` : ''}`
    : e.kind === 'phase_done'
      ? `Phase ${e.donePhase}${e.donePhaseName ? ` ${e.donePhaseName}` : ''} done`
      : e.kind === 'started' ? 'Onboarding started' : 'Onboarding completed';
  return [what, e.employeeName ? `Seller: ${e.employeeName}` : 'No seller'].join(' · ');
}

/** The entries of the legend's kinds still switched on (a late follow-up is switched by Late follow-up). */
export function shownEntries(entries: readonly OnbCalEntry[], hidden: readonly string[]): OnbCalEntry[] {
  const off = new Set(hidden);
  return entries.filter((e) => !off.has(e.late ? 'late' : e.kind));
}

/** Monday of the week a day falls in, yyyy-mm-dd. */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * 86_400_000).toISOString().slice(0, 10);
}

export function shiftDay(day: string, by: number): string {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() + by * 86_400_000).toISOString().slice(0, 10);
}

/** The seven days of the week that starts on `monday`. */
export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => shiftDay(monday, i));
}

/** The days of a month (yyyy-mm) that have entries, in order, each with its entries: the phone's list. */
export function agendaDays<E extends { day: string }>(entries: readonly E[], month: string): { day: string; entries: E[] }[] {
  const byDay = new Map<string, E[]>();
  for (const e of entries) {
    if (!e.day.startsWith(`${month}-`)) continue;
    byDay.set(e.day, [...(byDay.get(e.day) ?? []), e]);
  }
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => ({ day, entries: list }));
}

/** The late follow-ups, oldest first: the ones most overdue lead. */
export const lateEntries = (entries: readonly OnbCalEntry[]) =>
  entries.filter((e) => e.late).sort((a, b) => a.day.localeCompare(b.day) || a.agencyName.localeCompare(b.agencyName));

/** "Mon 29 Dec" for a yyyy-mm-dd day, read as the day it names (not shifted by the device's zone). */
export function dayText(day: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
}
