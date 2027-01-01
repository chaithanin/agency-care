import { textMatches } from '../../utils/textMatch';
import type { ContentItem, PersonRef, Status } from './contentPlanner';
import { projectMatches } from './contentProjects';
import { DUTY_STAGES } from './dutiesLook';

/**
 * Tasks I added to teams (owner, 2027-01-02, beside Today / This week / This month on My duties:
 * "Please add here 'Tasks I added to teams': there we will be able to see the information we assign,
 * our teams; can see all, or filter by their names or creative type responsibility. Make it smart and
 * good view"). The content this person made and gave to others to write or design: what each piece
 * waits for now, from whom, by which day. No React here, so the rules can be tested on their own.
 */

export type AddedItem = Pick<ContentItem,
  'id' | 'title' | 'status' | 'category' | 'project' | 'section' | 'publishDay' | 'copyDueOn' | 'designDueOn' | 'publishedAt'
  | 'owner' | 'designer' | 'approver' | 'createdBy' | 'tagged' | 'late'>;

/** The items this person made for someone else: they made it, and somebody else writes or designs it. Cancelled ones are gone. */
export function addedBy<I extends AddedItem>(items: readonly I[], personId: string): I[] {
  return items.filter((it) => it.createdBy?.id === personId && it.status !== 'cancelled'
    && [it.owner?.id, it.designer?.id].some((id) => !!id && id !== personId));
}

/** The person each step is done by, as the Board's steps go: the writer writes and publishes, the designer designs. */
const designerOf = (it: AddedItem) => it.designer ?? it.owner;

export interface NextStep { step: string; who: PersonRef | null; due: string | null; late: boolean; done: boolean }

/** What a piece waits for now, from whom, by when; late in red; Went out when it did. */
export function nextOf(it: AddedItem): NextStep {
  const s = it.status as Status;
  if (s === 'draft') return { step: 'Copy', who: it.owner, due: it.copyDueOn, late: it.late.copy, done: false };
  if (s === 'changes_asked') return { step: 'Changes', who: it.owner, due: it.designDueOn ?? it.copyDueOn, late: it.late.copy || it.late.design, done: false };
  if (s === 'copy_ready') return { step: 'Design', who: designerOf(it), due: it.designDueOn, late: it.late.design, done: false };
  if (s === 'design_ready') return { step: 'Send for approval', who: designerOf(it), due: it.designDueOn ?? it.publishDay, late: it.late.design, done: false };
  if (s === 'waiting_approval') return { step: 'Approval', who: it.approver, due: it.publishDay, late: it.late.publish, done: false };
  if (s === 'approved') return { step: 'Publish', who: it.owner, due: it.publishDay, late: it.late.publish, done: false };
  return { step: 'Went out', who: it.owner, due: it.publishedAt ? bangkokDay(it.publishedAt) : it.publishDay, late: false, done: true };
}

const bangkokDay = (iso: string) => new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(0, 10);

/** The people the pieces went to (writers and designers), with how many each has, the most first. */
export function peopleOf(items: readonly AddedItem[], personId: string): { person: PersonRef; n: number }[] {
  const by = new Map<string, { person: PersonRef; n: number }>();
  for (const it of items) {
    const ids = new Set<string>();
    for (const p of [it.owner, it.designer]) {
      if (!p || p.id === personId || ids.has(p.id)) continue;
      ids.add(p.id);
      const had = by.get(p.id);
      if (had) had.n += 1; else by.set(p.id, { person: p, n: 1 });
    }
  }
  return [...by.values()].sort((a, b) => b.n - a.n || a.person.name.localeCompare(b.person.name));
}

export interface AddedFilter { q: string; person: string; stage: string; type: string; project: string }

/**
 * The pieces in a time, as My duties counts them: late ones (late is late whatever the time), then those
 * whose next step falls in it, by that day; with no day yet in the month only; what went out in it last.
 * Then the filters: the person it went to, its stage, its type of work, its project, and any words of
 * its title, project, type, stage, next step or people.
 */
export function addedView<I extends AddedItem>(items: readonly I[], w: { kind: string; from: string; to: string }, f: AddedFilter, typeName: (code: string) => string) {
  const rows = items.map((it) => ({ it, next: nextOf(it) }));
  const keep = rows.filter(({ it, next }) => {
    if (f.person && ![it.owner?.id, it.designer?.id].includes(f.person)) return false;
    const stage = DUTY_STAGES.find((s) => s.statuses!.includes(it.status as Status));
    if (f.stage && stage?.key !== f.stage) return false;
    if (f.type === 'none' ? !!it.section : f.type && it.section !== f.type) return false;
    if (!projectMatches(it.project, f.project)) return false;
    return textMatches([
      it.title, it.project, it.section ? typeName(it.section) : '', stage?.label, next.step, it.owner?.name, it.designer?.name, it.approver?.name,
    ], f.q);
  });
  const byDay = (a: { next: NextStep }, b: { next: NextStep }) => (a.next.due ?? '9999').localeCompare(b.next.due ?? '9999');
  const late = keep.filter((r) => !r.next.done && r.next.late).sort(byDay);
  const inside = keep.filter((r) => !r.next.done && !r.next.late && !!r.next.due && r.next.due >= w.from && r.next.due <= w.to).sort(byDay);
  const undated = w.kind === 'plan' ? keep.filter((r) => !r.next.done && !r.next.late && !r.next.due) : [];
  const out = keep.filter((r) => r.next.done && !!r.next.due && r.next.due >= w.from && r.next.due <= w.to).sort(byDay);
  return { late, inside, undated, out, count: late.length + inside.length + undated.length };
}
