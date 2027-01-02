import { textMatches } from '../../utils/textMatch';
import type { Duty } from './contentPlanner';
import { WORK_STAGES, type StageKey } from './contentStages';
import { projectMatches } from './contentProjects';

/**
 * How My duties is looked through (owner, 2027-01-02, on My duties: "Please add in view this month.
 * Also add option to view this as calendar view. Also add search filter per stage of work, or by type
 * of work, or by any keywords, so if we search we can find it"). No React here, so the rules can be
 * tested on their own.
 */

/** The stages a duty can be in: the four open stages of the Reports boxes (contentStages.ts). */
export const DUTY_STAGES = WORK_STAGES.filter((s) => !!s.statuses);

/** The stage of work a duty's item is in now; null for a status no open stage has. */
export function stageOfDuty(d: Pick<Duty, 'status'>): StageKey | null {
  return DUTY_STAGES.find((s) => s.statuses!.includes(d.status))?.key ?? null;
}

/** "none": the items with no type of work yet. */
export const NO_TYPE = 'none';

export interface DutyFilter {
  q: string; stage: string; type: string; project: string;
  /** The quick chips on (Due, For approval, Approved, For design): a duty any of them keeps. */
  quick?: readonly string[];
}

// ── the quick chips (owner, 2027-01-02, beside "Whose duties": "Option to search by filter due . For
// approval. Approved. For design.. also add option to search there"; "Due" is due today and late) ──

export const QUICK_CHIPS = [
  { key: 'due', label: 'Due', hint: 'Due today, or late' },
  { key: 'approval', label: 'For approval', hint: 'Waiting for approval' },
  { key: 'approved', label: 'Approved', hint: 'Approved, not out yet' },
  { key: 'design', label: 'For design', hint: 'Its design is what is next' },
] as const;
export type QuickKey = (typeof QUICK_CHIPS)[number]['key'];
export const isQuickKey = (v: unknown): v is QuickKey => QUICK_CHIPS.some((c) => c.key === v);

/** Every step, in the order work moves: a type of work with no steps of its own has them all (api flowOf). */
export const ALL_STEPS: readonly string[] = ['write_copy', 'design', 'send_for_approval', 'approve', 'publish'];

/**
 * Whether an item waits for its design now, by its type's own steps (api nextStep): a Draft whose
 * first step is the design, Copy ready, or Changes asked in a type with a design - it goes back to its
 * design, the "Pending creative" stage.
 */
export function waitsForDesign(status: string, steps: readonly string[]): boolean {
  if (!steps.includes('design')) return false;
  if (status === 'draft') return steps.find((k) => ALL_STEPS.includes(k)) === 'design';
  return status === 'copy_ready' || status === 'changes_asked';
}

/**
 * Whether the quick chips on keep a duty: any of them (several on is an OR); none on keeps every one.
 *   Due           due today, or late
 *   For approval  its item waits for approval, or the step is theirs to approve
 *   Approved      its item is approved (not out yet)
 *   For design    the step is their design, or the item waits for its design
 */
export function quickMatches(d: Duty, quick: readonly string[], stepsOf: (section: string | undefined) => readonly string[] = () => ALL_STEPS): boolean {
  if (!quick.length) return true;
  return quick.some((k) => {
    switch (k) {
      case 'due': return d.overdue || d.today;
      case 'approval': return d.status === 'waiting_approval' || d.kind === 'approve';
      case 'approved': return d.status === 'approved';
      case 'design': return d.kind === 'design' || waitsForDesign(d.status, stepsOf(d.section));
      default: return false;
    }
  });
}

/**
 * The duties a filter keeps. Every word of the search must be found in the duty's item title, its
 * step ("Write the copy"), its project, its type of work or its stage - in any order, as every search
 * box of the system does (utils/textMatch.ts). `stepsOf`: a type of work's steps, for For design.
 */
export function filterDuties(list: readonly Duty[], f: DutyFilter, typeName: (code: string) => string, stepsOf?: (section: string | undefined) => readonly string[]): Duty[] {
  return list.filter((d) => {
    if (f.quick?.length && !quickMatches(d, f.quick, stepsOf)) return false;
    const stage = stageOfDuty(d);
    if (f.stage && stage !== f.stage) return false;
    if (f.type === NO_TYPE ? !!d.section : f.type && d.section !== f.type) return false;
    if (!projectMatches(d.project, f.project)) return false;
    const stageLabel = DUTY_STAGES.find((s) => s.key === stage)?.label ?? '';
    return textMatches([d.title, d.label, d.project, d.section ? typeName(d.section) : '', stageLabel], f.q);
  });
}

export const filterOn = (f: DutyFilter) => Number(!!f.q.trim()) + Number(!!f.stage) + Number(!!f.type) + Number(!!f.project) + Number(!!f.quick?.length);

// ── the calendar ─────────────────────────────────────────────────────────────────────────────────

const addDay = (day: string, n: number) => {
  const t = new Date(`${day}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
/** Monday = 0 ... Sunday = 6: the planner's weeks run Monday to Sunday. */
const mondayIndex = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/**
 * The weeks of a calendar, Monday to Sunday, covering from..to; a day outside from..to is null, an
 * empty square. This week is one row; this month is four to six.
 */
export function calendarWeeks(from: string, to: string): (string | null)[][] {
  const weeks: (string | null)[][] = [];
  let day = addDay(from, -mondayIndex(from));
  while (day <= to) {
    const week: (string | null)[] = [];
    for (let i = 0; i < 7; i++) { week.push(day >= from && day <= to ? day : null); day = addDay(day, 1); }
    weeks.push(week);
  }
  return weeks;
}

/**
 * The duties of each day of the calendar, by the day they are due. A late duty due inside the calendar
 * is on its day (in red); one due before it began, and one with no due day, are not on any day: they
 * are listed with the calendar ("Late from before", "No due day yet"), so nothing is lost.
 */
export function calendarDays(list: readonly Duty[], from: string, to: string) {
  const byDay = new Map<string, Duty[]>();
  const before: Duty[] = [];
  const undated: Duty[] = [];
  for (const d of list) {
    if (!d.due) { undated.push(d); continue; }
    if (d.due < from) { before.push(d); continue; }
    if (d.due > to) continue;
    byDay.set(d.due, [...(byDay.get(d.due) ?? []), d]);
  }
  return { byDay, before, undated };
}

// ── a day, pressed (owner, 2027-01-02, on the week's bars: "if I click on it, it shows me what is the
// plan for this day and what is on my duty. Smart view. Every category needs a different colour") ──

/**
 * What is due on each day, late or not, and in which categories: a day's bar is one coloured piece a
 * category, the biggest first. A duty with no category is its own grey piece ('').
 */
export function dayLoad(list: readonly Duty[], days: readonly string[]) {
  return days.map((day) => {
    const of = list.filter((d) => d.due === day);
    const by = new Map<string, number>();
    for (const d of of) by.set(d.category ?? '', (by.get(d.category ?? '') ?? 0) + 1);
    const parts = [...by].map(([category, n]) => ({ category, n })).sort((a, b) => b.n - a.n || a.category.localeCompare(b.category));
    return { day, count: of.length, late: of.filter((d) => d.overdue).length, minutes: of.reduce((n, d) => n + (d.minutes ?? 0), 0), parts };
  });
}

/** The least an item of the plan needs to be shown on its day. */
export interface PlanItem {
  id: string; title: string; status: string; publishDay: string | null; publishTime?: string | null; category: string;
  owner?: { id: string } | null; designer?: { id: string } | null; approver?: { id: string } | null; tagged?: { id: string }[];
}

/**
 * The plan of a day: what goes out that day, earliest first (cancelled work is not in the plan), each
 * marked when it is this person's (they write, design, approve or are tagged on it) - for a group,
 * anyone's in it; then the repeat plans' days whose cards are not made yet.
 */
export function planOfDay<I extends PlanItem, P extends { day: string; time: string }>(items: readonly I[], planned: readonly P[], day: string, personId: string | readonly string[]) {
  const ids = typeof personId === 'string' ? [personId] : personId;
  const mine = (it: I) => [it.owner?.id, it.designer?.id, it.approver?.id, ...(it.tagged ?? []).map((t) => t.id)].some((x) => !!x && ids.includes(x));
  const out = items.filter((it) => it.publishDay === day && it.status !== 'cancelled')
    .sort((a, b) => (a.publishTime ?? '99:99').localeCompare(b.publishTime ?? '99:99') || a.title.localeCompare(b.title))
    .map((it) => ({ item: it, mine: mine(it) }));
  return { out, planned: planned.filter((p) => p.day === day).sort((a, b) => a.time.localeCompare(b.time)) };
}
