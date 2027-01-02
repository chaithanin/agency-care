/**
 * The Onboarding page's Calendar view (owner, 2026-12-31: "Please add option to see as Callander view
 * or pipline view of agency onboarding … So we can easely see the information") — pure rules.
 *
 * Each onboarding the page's filters let through stands on the calendar on up to four kinds of day:
 *
 *     Follow-up     the next follow-up its activities set (an activity's "Next Follow-up")
 *     Started       the day the onboarding began (`agency_onboarding_phases.created_at`)
 *     Phase done    the day each phase's last required item was ticked or verified
 *     Completed     the day the onboarding was completed (`completed_at`)
 *
 * A follow-up whose day has passed with nothing logged since is late, and shows red. An onboarding
 * with no follow-up owed is counted under "No follow-up date", so the page can say how many have none.
 *
 * ── The follow-up owed ──────────────────────────────────────────────────────
 *
 * Every activity may set a "Next Follow-up" day. The one owed is the one set by the newest activity
 * that set one; an older one was replaced when a newer activity set another. It is done once anything
 * is logged on or after its day (the follow-up happened, whether or not it set a new day). A finished
 * onboarding owes nothing, so its follow-up is shown but never late.
 *
 * ── A phase's day ───────────────────────────────────────────────────────────
 *
 * No table keeps the day a phase was finished: a phase is done when all of its required items are,
 * and it is worked out each time (`currentPhase`). Its day is the newest time recorded on one of
 * those items: the tick of a checklist topic, the verification of a document, the last save of the
 * bank details. The agency profile's fields carry no time, so a phase whose required items have no
 * time at all is not placed. Nothing is stored for this; nothing new is asked of the database.
 *
 * No Prisma here. The service reads the rows and asks these functions where they go.
 */
import { bangkokDayOf } from './onboarding-pipeline.rules';

export const CALENDAR_KINDS = ['follow_up', 'started', 'phase_done', 'completed'] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];

type When = Date | string | null | undefined;

export interface CalendarActivity {
  type?: string | null;
  createdAt: When;
  nextFollowUp: When;
}

export interface FollowUpOwed {
  /** yyyy-mm-dd, Bangkok. */
  day: string;
  /** The activity that set it: Meeting, Call, Visit … */
  type: string | null;
  late: boolean;
}

const ms = (at: When) => (at ? new Date(at).getTime() || 0 : 0);

/**
 * The follow-up an onboarding owes, from its activities in any order, or null when it owes none.
 * `today` is the Bangkok day; `finished` = the onboarding is completed (never late then).
 */
export function followUpOwed(activities: readonly CalendarActivity[], today: string, finished = false): FollowUpOwed | null {
  const newestFirst = [...activities].sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
  const setter = newestFirst.find((a) => !!bangkokDayOf(a.nextFollowUp));
  if (!setter) return null;
  const day = bangkokDayOf(setter.nextFollowUp)!;
  // anything logged on or after the day, other than the activity that set it, is the follow-up made
  const made = newestFirst.some((a) => a !== setter && (bangkokDayOf(a.createdAt) ?? '') >= day);
  if (made) return null;
  return { day, type: setter.type ?? null, late: !finished && day < today };
}

/** A required item of an onboarding, as `buildMandatory` gives it. */
export interface PhaseItem {
  key: string;
  phase: number;
  required: boolean;
  done: boolean;
}

/**
 * The day each phase was finished: every phase whose required items are all done and at least one of
 * them has a recorded time, on the Bangkok day of the newest of those times. `stamps` holds the time
 * recorded on an item, by its key; an item with none (a profile field) is simply not dated.
 */
export function phaseDoneDays(items: readonly PhaseItem[], stamps: Readonly<Record<string, When>>): { phase: number; day: string }[] {
  const byPhase = new Map<number, PhaseItem[]>();
  for (const it of items) {
    if (!it.required) continue;
    byPhase.set(it.phase, [...(byPhase.get(it.phase) ?? []), it]);
  }
  const out: { phase: number; day: string }[] = [];
  for (const [phase, list] of [...byPhase].sort(([a], [b]) => a - b)) {
    if (!list.every((i) => i.done)) continue;
    const newest = Math.max(0, ...list.map((i) => ms(stamps[i.key])));
    if (!newest) continue;
    out.push({ phase, day: bangkokDayOf(new Date(newest))! });
  }
  return out;
}

/** The documents a required item stands for (onboarding-catalogue `buildMandatory`), by item key. */
export const DOC_OF_ITEM: Readonly<Record<string, string>> = {
  doc_company_registration: 'company_registration',
  doc_owner_id: 'owner_id',
  doc_bank_book: 'bank_book',
  doc_commission_auth: 'commission_auth',
  doc_authorization_letter: 'authorization_letter',
};

/** The time recorded on each item that has one: the checklist's ticks, the documents' verification, the bank's last save. */
export function itemStamps(input: {
  checklist: Readonly<Record<string, { done?: boolean; at?: string } | null | undefined>>;
  docs: readonly { docKey: string; verifiedAt: When }[];
  bankSavedAt: When;
}): Record<string, When> {
  const out: Record<string, When> = {};
  for (const [key, v] of Object.entries(input.checklist)) if (v?.done && v.at) out[key] = v.at;
  for (const [item, doc] of Object.entries(DOC_OF_ITEM)) {
    const d = input.docs.find((x) => x.docKey === doc);
    if (d?.verifiedAt) out[item] = d.verifiedAt;
  }
  if (input.bankSavedAt) out.bank_details = input.bankSavedAt;
  return out;
}

/** What an entry says about the onboarding it belongs to. */
export interface CalendarOnboarding {
  agencyId: string;
  agencyName: string;
  agencyCode: string;
  status: string;
  phase: number;
  employeeId: string | null;
  employeeName: string;
}

export interface CalendarEntry extends CalendarOnboarding {
  /** `<agencyId>:<kind>[:<phase>]` — one per agency, kind and phase. */
  id: string;
  kind: CalendarKind;
  /** yyyy-mm-dd, Bangkok. */
  day: string;
  /** 'Follow-up', 'Started', 'Phase 2 done', 'Completed'. */
  label: string;
  /** The phase finished, for a Phase done entry. */
  donePhase?: number;
  donePhaseName?: string;
  /** For a follow-up: the activity that set it. */
  activityType?: string | null;
  late: boolean;
}

export const KIND_ORDER: Record<CalendarKind, number> = { follow_up: 0, started: 1, phase_done: 2, completed: 3 };

/** One onboarding's entries, in day order (and within a day: follow-up, started, phases, completed). */
export function calendarEntries(
  o: CalendarOnboarding,
  dates: {
    startedAt: When;
    completedAt: When;
    phasesDone: readonly { phase: number; day: string }[];
    followUp: FollowUpOwed | null;
  },
  phaseName: (no: number) => string = () => '',
): CalendarEntry[] {
  const out: CalendarEntry[] = [];
  const add = (kind: CalendarKind, day: string | null, extra: Partial<CalendarEntry> & { label: string }) => {
    if (!day) return;
    out.push({ ...o, id: `${o.agencyId}:${kind}${extra.donePhase ? `:${extra.donePhase}` : ''}`, kind, day, late: false, ...extra });
  };
  if (dates.followUp) {
    add('follow_up', dates.followUp.day, { label: 'Follow-up', activityType: dates.followUp.type, late: dates.followUp.late });
  }
  add('started', bangkokDayOf(dates.startedAt), { label: 'Started' });
  for (const p of dates.phasesDone) {
    add('phase_done', p.day, { label: `Phase ${p.phase} done`, donePhase: p.phase, donePhaseName: phaseName(p.phase) });
  }
  add('completed', bangkokDayOf(dates.completedAt), { label: 'Completed' });
  return sortEntries(out);
}

/** Day order; within a day, follow-ups first (late ones before the rest), then by kind, phase and agency. */
export function sortEntries<E extends Pick<CalendarEntry, 'day' | 'kind' | 'late' | 'agencyName'> & { donePhase?: number }>(entries: readonly E[]): E[] {
  return [...entries].sort((a, b) =>
    a.day.localeCompare(b.day)
    || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    || Number(b.late) - Number(a.late)
    || (a.donePhase ?? 0) - (b.donePhase ?? 0)
    || a.agencyName.localeCompare(b.agencyName));
}
