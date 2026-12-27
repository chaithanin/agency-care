/**
 * The Management Dashboard's two halves of one answer: what the service read for a reader and a period
 * (`Gathered`, before any filter), and the Dataset every figure is counted from (`narrowed`, the
 * filters applied). Split so a read can serve the small box a number opens under the mouse (owner,
 * 2026-12-27: "if our mouse standing on the numbers ... open a small box with the actual report") for a
 * short while, instead of every box reading the whole period again: a box is the same filters as its
 * number plus one narrowing, and narrowing is a filter over facts already read. Pure, but for the clock
 * the keeper reads.
 */
import { DIMS_OF, filterNotes, passes, type ParsedFilters } from './intelligence.rules';
import type { Dataset } from './intelligence.figures';
import type { SaleFact } from './intelligence.rows';
import type { OverviewAnswer } from './intelligence.contract';

/** A period's records before the filters, and what the narrowing needs to finish the notes and pickers. */
export interface Gathered<R> extends Omit<Dataset, 'filters' | 'notes' | 'choices'> {
  reader: R;
  /** The notes before the ones that depend on the filters, and those after them. */
  notesHead: string[];
  notesTail: string[];
  /** The note on the agency table being cut, when it is. */
  agencyNote: string | null;
  /** Won deals Mango has only as cancelled: left out of the units sold (intelligence.sold.ts). */
  cancelledInMango: SaleFact[];
  /** The project list's active names, offered whatever the records name. */
  projectNames: string[];
  teams: OverviewAnswer['choices']['teams'];
  agencyChoices: OverviewAnswer['choices']['agencies'];
}

const uniq = <T>(xs: readonly (T | null | undefined)[]): T[] => [...new Set(xs.filter((x): x is T => x != null && x !== ''))];
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The Dataset of one answer: every list narrowed by the filters its records can carry. */
export function narrowed<R>(g: Gathered<R>, F: ParsedFilters): Dataset {
  const activities = g.activities.filter((f) => passes(f, F, DIMS_OF[f.type]));
  const recent = g.recent.filter((f) => passes(f, F, DIMS_OF.comm));
  const followUps = g.followUps.filter((f) => passes(f, F, DIMS_OF.followUp));
  const customers = g.customers.filter((c) => passes(c, F, DIMS_OF.customer));
  const followUpDue = g.followUpDue.filter((c) => passes(c, F, DIMS_OF.customer));
  const holds = g.holds.filter((f) => passes(f, F, DIMS_OF.hold));
  const sales = g.sales.filter((f) => passes(f, F, DIMS_OF.sale));
  const mango = g.mango.filter((f) => passes(f, F, DIMS_OF.mango));
  const tasks = g.tasks.filter((f) => passes(f, F, DIMS_OF.task));
  const cancelled = g.cancelledInMango.filter((f) => passes(f, F, DIMS_OF.sale));

  const notes = [...g.notesHead];
  const rentals = sales.filter((s) => s.rental);
  if (rentals.length) {
    notes.push(`${plural(rentals.length, 'won rental deal', 'won rental deals')} (rental value ฿${Math.round(rentals.reduce((n, s) => n + s.rentalValue, 0)).toLocaleString('en-US')}) `
      + 'are counted in the units but add nothing to the sales value.');
  }
  if (cancelled.length) {
    notes.push(`${plural(cancelled.length, 'won deal of the period is', 'won deals of the period are')} cancelled in Mango, so not counted as sold: `
      + `${cancelled.map((s) => [s.project, s.unit, s.customerName].filter(Boolean).join(' ')).slice(0, 5).join('; ')}${cancelled.length > 5 ? ' ...' : ''}.`);
  }
  notes.push(...g.notesTail, ...filterNotes(F));
  if (g.agencyNote) notes.push(g.agencyNote);

  const worked = new Set([...activities, ...customers, ...holds, ...sales, ...tasks].flatMap((f) => f.people));
  const projectChoices = uniq([
    ...g.projectNames, ...customers.flatMap((c) => c.projects), ...holds.map((h) => h.project), ...sales.map((s) => s.project), ...mango.map((m) => m.project),
  ].filter((x) => x && x !== '—') as string[]);
  const byLower = new Map<string, string>();
  for (const p of projectChoices) if (!byLower.has(p.toLowerCase())) byLower.set(p.toLowerCase(), p);

  return {
    range: g.range, sees: g.sees, notes, filters: F, activities, recent, weekStart: g.weekStart, monthStart: g.monthStart, followUps, customers, followUpDue,
    holds, sales, mango, mangoConnected: g.mangoConnected, tasks, agencies: g.agencies, people: g.people, inSight: g.inSight, sellerLinks: g.sellerLinks,
    choices: {
      sellers: g.people.filter((p) => p.sells || worked.has(p.id)).map((p) => ({ id: p.id, name: p.name, teamId: p.teamId })).sort((a, b) => a.name.localeCompare(b.name)),
      teams: g.teams,
      projects: [...byLower.values()].sort((a, b) => a.localeCompare(b)),
      agencies: g.agencyChoices,
    },
  };
}

/** How long a read may serve the boxes a number opens under the mouse. */
export const PEEK_FRESH_MS = 120_000;
/** The rows such a box shows; the number itself opens them all. */
export const PEEK_ROWS = 6;
/** A read this large is not kept: a year of records is for the answer that asked, not for boxes. */
export const KEEP_MOST_FACTS = 40_000;

export interface Want { recent: boolean; texts: boolean }

/** How many facts a read holds, to decide whether to keep it. */
export function factCount<R>(g: Gathered<R>): number {
  return g.activities.length + g.recent.length + g.followUps.length + g.customers.length + g.followUpDue.length + g.holds.length
    + g.sales.length + g.mango.length + g.tasks.length;
}

/**
 * The reads of the last PEEK_FRESH_MS, by reader and period, for the boxes only: an answer a person
 * asked for (the page, a list, a file) always reads afresh, and keeps what it read. A read still under
 * way is shared, so a box opened while the page loads waits for the page's read rather than starting
 * its own. At most `most` reads are kept, the oldest given up first.
 */
export class ReadKeeper<G> {
  private readonly kept = new Map<string, { at: number; want: Want; got: Promise<G> }[]>();

  constructor(
    private readonly size: (g: G) => number,
    private readonly most = 8,
    private readonly freshMs = PEEK_FRESH_MS,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** A read that covers what is wanted - texts and this week's calls when they are wanted - or null. */
  find(key: string, want: Want): Promise<G> | null {
    const t = this.now();
    // the newest read that covers what is wanted
    const hit = [...(this.kept.get(key) ?? [])].reverse().find((e) => t - e.at < this.freshMs && (e.want.texts || !want.texts) && (e.want.recent || !want.recent));
    return hit?.got ?? null;
  }

  keep(key: string, want: Want, got: Promise<G>): void {
    const t = this.now();
    const entry = { at: t, want, got };
    const others = (this.kept.get(key) ?? []).filter((e) => t - e.at < this.freshMs && (e.want.texts !== want.texts || e.want.recent !== want.recent));
    this.kept.delete(key);
    this.kept.set(key, [...others, entry]);
    const drop = () => {
      const list = (this.kept.get(key) ?? []).filter((e) => e !== entry);
      if (list.length) this.kept.set(key, list); else this.kept.delete(key);
    };
    got.then((g) => { if (this.size(g) > KEEP_MOST_FACTS) drop(); }, drop);
    // the oldest period first, until no more than `most` reads are kept
    let count = [...this.kept.values()].reduce((n, l) => n + l.length, 0);
    for (const k of [...this.kept.keys()]) {
      if (count <= this.most) break;
      if (k === key) continue;
      count -= this.kept.get(k)!.length;
      this.kept.delete(k);
    }
  }

  /** How many reads are kept (for the tests). */
  get count(): number {
    return [...this.kept.values()].reduce((n, l) => n + l.length, 0);
  }
}
