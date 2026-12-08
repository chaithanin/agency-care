/**
 * Which lead forms to read at Meta, and when (2026-12-08). Pure functions; the service does the calls.
 *
 * Why this exists: until today every form of every enabled Page was read every 15 minutes. Two Pages
 * have 210 and 186 forms, most of them years old, so each cost some 800 calls an hour. After 11 hours
 * (27 Nov 2026, 18:38 UTC) Meta began to answer 80005, "too many leadgen api calls to this Page
 * account", and since every run went on calling, the limit rarely cleared.
 *
 * Meta counts these calls per Page over 24 hours and says that calling on after a refusal makes the
 * wait longer. So: a form in use is read every run, a quiet one in rotation, and a refused Page is
 * left alone for a growing time.
 *
 * Nothing is skipped by reading less often, because each form keeps its own mark (`readThrough`:
 * every lead before this moment was taken in) and the next read starts there, however long ago it is.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** The scheduled run. Intervals below are met a little early rather than one whole run late. */
export const RUN_EVERY_MS = 15 * MIN;
const SLACK_MS = 5 * MIN;

/** The list of a Page's forms: one call per 100 forms, and it says which forms gained a lead. */
export const LIST_EVERY_MS = 30 * MIN;
/** A form that could collect a lead but has not lately. */
export const QUIET_EVERY_MS = 6 * HOUR;
/** An archived form, or a draft. */
export const RESTING_EVERY_MS = DAY;
/** A form that failed for a reason of its own (not the call limit). */
export const RETRY_FAILED_MS = HOUR;
/** A form with a lead, or made, this recently is in use. */
export const IN_USE_FOR_MS = 30 * DAY;
/** Forms out of the rotation read per Page and run, so that a backlog is not one burst of calls. */
export const FORMS_PER_RUN = 40;
/** 100 leads each. A form with more than 20,000 waiting is reported as not read, not half read. */
export const MAX_LEAD_PAGES = 200;
/** Meta may hand a lead over some minutes after it was made; the unique lead id makes overlap free. */
export const OVERLAP_MS = HOUR;
/** A Page's first read goes back this far; nothing is ever read further back than MAX_BACK_MS. */
export const FIRST_READ_MS = 7 * DAY;
export const MAX_BACK_MS = 90 * DAY;
/** This long after something was due, the Meta Leads page says so. */
export const LATE_AFTER_MS = 3 * HOUR;

export interface FormState {
  formId: string;
  name: string | null;
  status: string | null;
  /** when the form was made, at Meta */
  metaCreatedAt: Date | null;
  /** Meta's lead count in the last listing, and what it was when the form was last read */
  leadsCount: number | null;
  leadsCountRead: number | null;
  lastLeadAt: Date | null;
  readThrough: Date | null;
  readAt: Date | null;
  failedAt: Date | null;
  error: string | null;
  firstSeenAt: Date;
}

export interface PageState {
  readFrom: Date;
  listedAt: Date | null;
  retryAt: Date | null;
  error: string | null;
  createdAt: Date;
}

/** Meta's "slow down" answers: for the app (4), the user (17), the Page (32, 80001), lead forms (80005). */
const CALL_LIMIT = new Set([4, 17, 32, 613, 80001, 80005]);
export const isCallLimit = (code: number | null | undefined) => code != null && CALL_LIMIT.has(code);

/** Meta's count changed since the form was read. A hint to read sooner, never a reason not to read. */
const countMoved = (f: FormState) => f.leadsCount != null && f.leadsCountRead != null && f.leadsCount !== f.leadsCountRead;

const within = (d: Date | null, ms: number, now: Date) => !!d && now.getTime() - d.getTime() < ms;

export const inUse = (f: FormState, now: Date) => countMoved(f) || within(f.lastLeadAt, IN_USE_FOR_MS, now) || within(f.metaCreatedAt, IN_USE_FOR_MS, now);

export function readEvery(f: FormState, now: Date): number {
  if (inUse(f, now)) return RUN_EVERY_MS;
  return f.status === 'ACTIVE' ? QUIET_EVERY_MS : RESTING_EVERY_MS;
}

/** The mark is behind the last read: a lead failed to be taken in, or an administrator reads back. */
const owes = (f: FormState) => !!f.readAt && !!f.readThrough && f.readThrough.getTime() < f.readAt.getTime();

/** `byHand`: a person asked for new leads now, so a form in use does not wait for its next turn. */
export function isDue(f: FormState, now: Date, byHand = false): boolean {
  if (within(f.failedAt, RETRY_FAILED_MS - SLACK_MS, now)) return false;
  if (!f.readAt || owes(f) || countMoved(f) || (byHand && inUse(f, now))) return true;
  return now.getTime() - f.readAt.getTime() >= readEvery(f, now) - SLACK_MS;
}

export const listIsDue = (p: Pick<PageState, 'listedAt'>, now: Date) => !within(p.listedAt, LIST_EVERY_MS - SLACK_MS, now);

/**
 * The forms to read now, the most overdue for its own interval first. A run that Meta cuts short
 * therefore continues where it stopped; before, the same first forms were read each time and the
 * last ones hardly ever. Forms in use are never held back by `limit`. One that failed by itself goes
 * last, because a timeout ends the Page's run and must not do so before the others were read.
 */
export function formsToRead<F extends FormState>(forms: F[], now: Date, { limit, byHand = false }: { limit: number | null; byHand?: boolean }): { pick: F[]; left: number } {
  const urgency = (f: F) => (!f.readAt || owes(f) ? Number.MAX_VALUE : (now.getTime() - f.readAt.getTime()) / readEvery(f, now));
  const due = forms
    .filter((f) => isDue(f, now, byHand))
    .map((f) => ({ f, used: inUse(f, now), u: urgency(f) }))
    .sort((a, b) => Number(!!a.f.failedAt) - Number(!!b.f.failedAt) || b.u - a.u || Number(b.used) - Number(a.used) || (a.f.readAt?.getTime() ?? 0) - (b.f.readAt?.getTime() ?? 0));
  let others = 0;
  const pick = due.filter((d) => {
    if (d.used || limit == null) return true;
    others += 1;
    return others <= limit;
  });
  return { pick: pick.map((d) => d.f), left: due.length - pick.length };
}

/**
 * Where a form's read starts. Its own mark, NOT its newest stored lead: the webhook can store today's
 * lead while last week's still waits behind a refusal, and a form without any lead used to be read 7
 * days back, which lost whatever came before that in a longer refusal. A form never read starts where
 * the Page's reading began.
 */
export function readSince(f: Pick<FormState, 'readThrough'>, p: Pick<PageState, 'readFrom'>, now: Date): Date {
  const from = f.readThrough ? f.readThrough.getTime() - OVERLAP_MS : p.readFrom.getTime();
  return new Date(Math.max(from, now.getTime() - MAX_BACK_MS));
}

const WAITS_MS = [HOUR, 2 * HOUR, 4 * HOUR, 6 * HOUR];

/**
 * How long to leave a refused Page alone: 1, 2, 4, then 6 hours while it goes on refusing, or longer
 * when Meta names a longer time. At most a day, which is the period Meta counts over.
 */
export function waitAfterRefusal(refusalsBefore: number, metaSaysMinutes?: number | null): number {
  const own = WAITS_MS[Math.min(Math.max(refusalsBefore, 0), WAITS_MS.length - 1)];
  return Math.min(Math.max(own, (metaSaysMinutes ?? 0) * MIN), DAY);
}

export interface PageHealth {
  /** ok | waiting (refused, not long yet) | late (not fully read for hours) | new (not read yet) */
  state: 'ok' | 'waiting' | 'late' | 'new';
  /** `late` only: leads made after this may not be here */
  unreadSince: Date | null;
  forms: number;
  lateForms: number;
  retryAt: Date | null;
  error: string | null;
}

/** What the Meta Leads page says about one enabled Page. */
export function pageHealth(p: PageState | null, forms: FormState[], now: Date): PageHealth {
  if (!p) return { state: 'new', unreadSince: null, forms: 0, lateForms: 0, retryAt: null, error: null };
  const late = forms.filter((f) => !within(f.readAt ?? f.firstSeenAt, readEvery(f, now) + LATE_AFTER_MS, now));
  const listLate = !within(p.listedAt ?? p.createdAt, LIST_EVERY_MS + LATE_AFTER_MS, now);
  const retryAt = p.retryAt && p.retryAt > now ? p.retryAt : null;
  const since = [
    ...late.map((f) => f.readThrough ?? p.readFrom),
    ...(listLate ? [p.listedAt ?? p.readFrom] : []),
  ].sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  return {
    state: since ? 'late' : retryAt ? 'waiting' : 'ok',
    unreadSince: since,
    forms: forms.length,
    lateForms: late.length,
    retryAt,
    error: p.error ?? late.find((f) => f.error)?.error ?? null,
  };
}

/**
 * `X-Business-Use-Case-Usage`: {"<page id>":[{"type":"leadgen","call_count":100,…,
 * "estimated_time_to_regain_access":45}]}. The longest wait it names, in minutes; null without one.
 */
export function minutesToRegainAccess(header: string | null | undefined): number | null {
  if (!header) return null;
  try {
    const all = Object.values(JSON.parse(header) as Record<string, unknown>).flat() as { estimated_time_to_regain_access?: unknown }[];
    const mins = all.map((u) => Number(u?.estimated_time_to_regain_access)).filter((n) => Number.isFinite(n) && n > 0);
    return mins.length ? Math.max(...mins) : null;
  } catch {
    return null;
  }
}
