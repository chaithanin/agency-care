import type { ReportState } from '../common/activity-progress';

/**
 * The records behind each number on CRM 360° (owner, 2026-11-26: "make this an interactive
 * dashboard that can open the activities that show on the numbers").
 *
 * ── Why tags, and why they are written where the counting happens ──────────────
 *
 * The page shows some forty figures, each a count of office visits under some rule: with an
 * appointment, brought a customer, walk-in and new, held at Marina Office, came about Meet
 * Management, and so on. Listing "the visits behind 4" could be done on the page by filtering the
 * period's visits again — but that is a second copy of every rule, and the repo's recurring bug is
 * exactly that: two places deciding one thing, and a number that does not match its own list.
 *
 * So the service tags a visit at the very line where it increments a figure. The list behind a
 * number is the set of visits carrying that number's tag, and it cannot disagree with the number,
 * because one statement produced both.
 *
 * The response carries each visit once, and each tag as a list of indexes into that array, so an
 * all-time range with thousands of visits is not repeated forty times over.
 */

/** One visit as the drill-down list shows it. Enough to read the row and open the record. */
export interface DrillVisit {
  id: string;
  date: Date | string;
  customer: string | null;
  status: string;
  agencyId: string | null;
  agency: string | null;
  leadId: string | null;
  pic: string;
  /** The user ids of the people in `pic`, in its order, for their faces (2026-12-10). */
  picIds?: string[];
  purpose: string;
  /** What was written about the visit (common/written-report.ts), cut at `DRILL_WRITTEN_MAX`. */
  written: string | null;
  /** Is the report written, missing or not due yet (common/office-visit-progress.ts). */
  reportState: ReportState;
  /** Some of the report is written and a part it needs is still empty. */
  unfinished: boolean;
  /**
   * The visit's first photos, for the row (owner, 2026-12-26, a screenshot of these reports: "we need to
   * see and show the photos of the activities in the reporting now its not showing"). Each is a public
   * url, or `path:<object path>` for a private photo the page fetches with the reader's token through
   * `GET /visit-records/:visitId/photo` (the key web/src/utils/visitPhotos.ts photoKey gives it). Left
   * out when the visit has none; the visit itself, opened, shows every one.
   */
  photos?: string[];
  /** How many photos the visit has, all of them; with `photos`. */
  photoCount?: number;
}

/** An all-time range carries thousands of visits in one response; the visit itself has the full text. */
export const DRILL_WRITTEN_MAX = 1000;
/** The photos a row carries, for the same reason: the rest are counted, and the opened visit has them all. */
export const DRILL_PHOTO_MAX = 4;

/**
 * An office visit's photos as keys, each once. The form stores `{ url }` (public); "Add photo" on the
 * Visits page stores `{ path }` (private, 2026-12-12), and a path wins over a url on the same entry,
 * as it does on the Visits page. A blank entry is a half-finished upload and is skipped.
 */
export function officeVisitPhotoKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const p = (typeof item === 'string' ? { url: item } : item) as { path?: unknown; url?: unknown } | null;
    const path = typeof p?.path === 'string' ? p.path.trim() : '';
    const url = typeof p?.url === 'string' ? p.url.trim() : '';
    const key = path ? `path:${path}` : url;
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}

export interface DrillPayload {
  visits: DrillVisit[];
  /** tag → indexes into `visits`. */
  tags: Record<string, number[]>;
}

export class DrillTags {
  private readonly index = new Map<string, number>();
  private readonly rows: DrillVisit[] = [];
  private readonly sets = new Map<string, Set<number>>();

  /** Register a visit (once) and return its index. */
  private at(v: DrillVisit): number {
    let i = this.index.get(v.id);
    if (i === undefined) {
      i = this.rows.length;
      this.rows.push(v);
      this.index.set(v.id, i);
    }
    return i;
  }

  /** Put a visit under one or more tags. Tagging the same visit twice under one tag is harmless. */
  tag(v: DrillVisit, ...tags: string[]): void {
    const i = this.at(v);
    for (const t of tags) {
      let s = this.sets.get(t);
      if (!s) { s = new Set(); this.sets.set(t, s); }
      s.add(i);
    }
  }

  /** How many visits carry a tag — what the tests compare each figure against. */
  count(tag: string): number {
    return this.sets.get(tag)?.size ?? 0;
  }

  toJSON(): DrillPayload {
    const tags: Record<string, number[]> = {};
    for (const [t, s] of this.sets) tags[t] = [...s];
    return { visits: this.rows, tags };
  }
}

/**
 * The tag names, in one place so the page and the service spell them the same way. Each is a
 * function of the dimension values, never free text assembled at a call site.
 */
export const TAG = {
  all: 'all',
  agency: 'agency',
  direct: 'direct',
  agencyName: (name: string, side?: 'with' | 'without') => `agencyName:${name}${side ? `:${side}` : ''}`,
  purpose: (label: string) => `purpose:${label}`,
  apptLane: (lane: 'with' | 'without') => `ab:${lane}`,
  brought: (lane: 'with' | 'without', answer: 'yes' | 'no' | 'blank') => `ab:${lane}:brought:${answer}`,
  broughtKind: (lane: 'with' | 'without', kind: string) => `ab:${lane}:kind:${kind}`,
  directLane: (lane: string) => `direct:${lane}`,
  directSide: (lane: string, side: 'with' | 'without') => `direct:${lane}:${side}`,
  directKind: (lane: string, side: 'with' | 'without', kind: string) => `direct:${lane}:${side}:kind:${kind}`,
  walkinKind: (kind: string) => `direct:walkin:kind:${kind}`,
  mode: (group: string, mode: string) => `mode:${group}:${mode}`,
  newAgency: 'newAgency',
  channel: (key: string) => `channel:${key}`,
  project: (name: string) => `project:${name}`,
} as const;
