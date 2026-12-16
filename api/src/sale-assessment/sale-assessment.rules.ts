/**
 * Sale Assessment — the rules, with no database and no Nest in them
 * (owner, 2026-10-19 FRS "Sale Assessment & Complaint Management").
 *
 * ── The two judgements worth stating ────────────────────────────────────────
 *
 * 1. A RATING AND A COMPLAINT ARE NOT THE SAME RECORD. The FRS says so at the end and it is the
 *    thing most likely to be got wrong: 4 out of 5 is an opinion, a complaint is an event somebody
 *    must look into. Averaging them together would let a stream of mild feedback bury one serious
 *    incident, or the reverse. So a rating lives here, and a complaint lives on `HelpRequest`,
 *    which already carries priority, SLA, assignment and an event trail.
 *
 * 2. THE SUBJECT IS A CUSTOMER OR AN AGENCY, NOT A PERSON AT AN AGENCY. The owner chose that on
 *    2026-10-19, after the database turned out to hold no agent as a person: an Agency row has one
 *    free-text `contactName` and a count of sales agents. Rating free text is what produced twelve
 *    unmatched seller names and 251M baht under nobody in the Mango import, and the same mistake
 *    was not worth repeating for ratings.
 *
 * A DRAFT NEVER COUNTS. Every figure here is computed from submitted work only, and the count is
 * returned beside the average so a 5.0 from one rating cannot be read as a reputation.
 */

/** Which kind of thing is being assessed. */
export const SUBJECT_TYPES = ['customer', 'agency'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export function isSubjectType(v: unknown): v is SubjectType {
  return typeof v === 'string' && (SUBJECT_TYPES as readonly string[]).includes(v);
}

/**
 * The life of an assessment. `draft` is the seller's own working copy; everything from `submitted`
 * on is visible to a reviewer and counts towards the figures.
 */
export const ASSESSMENT_STATUSES = ['draft', 'submitted', 'under_review', 'reviewed'] as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];

/** The statuses a figure may be computed from — a draft is somebody's unfinished sentence. */
export const COUNTED_STATUSES: readonly AssessmentStatus[] = ['submitted', 'under_review', 'reviewed'];

export function isCounted(status: string | null | undefined): boolean {
  return !!status && (COUNTED_STATUSES as readonly string[]).includes(status);
}

/** Who may review one. Checked against the PERMANENT role, as everything else here is. */
export const ASSESSMENT_REVIEW_ROLES = ['admin', 'super_admin', 'manager'] as const;
/** Who may manage the headings (FR-03). */
export const CATEGORY_ADMIN_ROLES = ['admin', 'super_admin'] as const;

export function canReview(role: string | null | undefined): boolean {
  return !!role && (ASSESSMENT_REVIEW_ROLES as readonly string[]).includes(role);
}

export function canManageCategories(role: string | null | undefined): boolean {
  return !!role && (CATEGORY_ADMIN_ROLES as readonly string[]).includes(role);
}

/**
 * The standard headings (FR-03). Seeded once; an administrator may rename, reorder, retire or add.
 * `appliesTo` keeps a heading off the form where it cannot mean anything: "Payment / Commission"
 * is an agency matter.
 */
export const DEFAULT_CATEGORIES: { key: string; label: string; appliesTo: 'customer' | 'agency' | 'both'; sortOrder: number }[] = [
  { key: 'professionalism', label: 'Professionalism', appliesTo: 'both', sortOrder: 10 },
  { key: 'punctuality', label: 'Punctuality', appliesTo: 'both', sortOrder: 20 },
  { key: 'communication', label: 'Communication', appliesTo: 'both', sortOrder: 30 },
  { key: 'cooperation', label: 'Cooperation', appliesTo: 'both', sortOrder: 40 },
  { key: 'seriousness', label: 'Seriousness about buying', appliesTo: 'customer', sortOrder: 50 },
  { key: 'agreement_compliance', label: 'Agreement compliance', appliesTo: 'both', sortOrder: 60 },
  { key: 'payment_commission', label: 'Payment / Commission', appliesTo: 'agency', sortOrder: 70 },
  { key: 'other', label: 'Other', appliesTo: 'both', sortOrder: 999 },
];

export interface CategoryRow {
  key: string;
  label: string;
  appliesTo: string;
  isActive: boolean;
  sortOrder: number;
}

/** The headings to offer for one kind of subject, in the order an administrator set. */
export function categoriesFor(all: CategoryRow[], subject: SubjectType): CategoryRow[] {
  return all
    .filter((c) => c.isActive && (c.appliesTo === 'both' || c.appliesTo === subject))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
}

/** A whole number of stars, 1 to 5. Rejected on the server, not merely constrained in a picker. */
export function ratingError(rating: unknown): string | null {
  if (typeof rating !== 'number' || !Number.isFinite(rating)) return 'A rating is needed, from 1 to 5';
  if (!Number.isInteger(rating)) return 'A rating is whole stars, from 1 to 5';
  if (rating < 1 || rating > 5) return 'A rating is from 1 to 5';
  return null;
}

export interface AssessmentInput {
  subjectType?: unknown;
  subjectId?: unknown;
  category?: unknown;
  rating?: unknown;
  status?: unknown;
}

/**
 * What stops an assessment being saved at all. Separate from {@link submitError} because a DRAFT
 * is allowed to be incomplete — that is what a draft is for.
 */
export function saveError(input: AssessmentInput, offered: CategoryRow[]): string | null {
  if (!isSubjectType(input.subjectType)) return 'Choose whether this is a customer or an agency';
  if (typeof input.subjectId !== 'string' || !input.subjectId.trim()) {
    return 'Choose who is being assessed';
  }
  const rating = ratingError(input.rating);
  if (rating) return rating;
  const key = typeof input.category === 'string' ? input.category : '';
  if (!key) return 'Choose an assessment heading';
  const allowed = categoriesFor(offered, input.subjectType).map((c) => c.key);
  if (!allowed.includes(key)) {
    // Named rather than silently dropped: a heading that does not apply to this subject is a sign
    // the form and the server disagree, which is worth seeing.
    return `"${key}" is not an assessment heading for a ${input.subjectType}`;
  }
  if (input.status !== undefined && !ASSESSMENT_STATUSES.includes(input.status as AssessmentStatus)) {
    return 'That is not an assessment status';
  }
  return null;
}

/** What stops a draft being sent for review. */
export function submitError(row: { status?: string | null; rating?: number | null; category?: string | null }): string | null {
  if (row.status && row.status !== 'draft') return 'This assessment has already been sent';
  const rating = ratingError(row.rating ?? undefined);
  if (rating) return rating;
  if (!row.category) return 'Choose an assessment heading before sending';
  return null;
}

/**
 * Who may change an assessment that exists.
 *
 * A seller owns their own draft. Once it is sent it is somebody else's evidence, so only a reviewer
 * may touch it — and a seller may never edit one that has been reviewed, which is the record of a
 * decision.
 */
export function editError(
  actor: { userId: string; role?: string | null },
  row: { saleOwnerId: string; status: string },
): string | null {
  const mine = row.saleOwnerId === actor.userId;
  if (canReview(actor.role)) return null;
  if (!mine) return 'You can only change your own assessments';
  if (row.status !== 'draft') return 'This assessment has been sent and can no longer be changed';
  return null;
}

/**
 * Who may READ one. A seller sees their own; a reviewer sees everything.
 *
 * Deliberately not "everyone sees everything": an unreviewed complaint or a low rating about a
 * named party is exactly what the FRS §8.8 says not to show around.
 */
export function visibilityFilter(actor: { userId: string; role?: string | null }): { saleOwnerId?: string } {
  return canReview(actor.role) ? {} : { saleOwnerId: actor.userId };
}

/**
 * The sellers a reviewer narrowed the list to, from `?saleOwnerId=` (#40, 2026-12-16): one id as
 * before, or several joined by commas, as the page's Seller filter sends them. Undefined when none
 * are named. Only ever applied for a reviewer (see the service): a seller is already narrowed to
 * themselves by `visibilityFilter`, and this never widens that.
 */
export function sellersWhere(saleOwnerId: string | null | undefined): { saleOwnerId: { in: string[] } } | undefined {
  const ids = [...new Set(String(saleOwnerId ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
  return ids.length ? { saleOwnerId: { in: ids } } : undefined;
}

export interface RatedRow {
  rating: number | null;
  status: string;
  subjectType?: string;
  subjectId?: string;
  category?: string;
}

export interface Average {
  average: number | null;
  count: number;
}

/**
 * The average, and the number it came from.
 *
 * The count travels WITH the average everywhere, because "5.0" from a single rating and "4.6" from
 * forty are not the same statement, and a dashboard that shows only the first number invites the
 * wrong conclusion about an agency (the FRS closes on exactly this point). `null` when there is
 * nothing to average — never 0, which would read as a bad score rather than no score.
 */
export function averageRating(rows: RatedRow[]): Average {
  const counted = rows.filter((r) => isCounted(r.status) && typeof r.rating === 'number');
  if (!counted.length) return { average: null, count: 0 };
  const sum = counted.reduce((n, r) => n + (r.rating as number), 0);
  return { average: Math.round((sum / counted.length) * 100) / 100, count: counted.length };
}

/** The same, per subject — what the dashboard lists. */
export function averageBySubject(rows: RatedRow[]): { subjectType: string; subjectId: string; average: number | null; count: number }[] {
  const groups = new Map<string, RatedRow[]>();
  for (const r of rows) {
    if (!r.subjectType || !r.subjectId) continue;
    const key = `${r.subjectType}:${r.subjectId}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([key, rs]) => {
      const [subjectType, subjectId] = key.split(':');
      return { subjectType, subjectId, ...averageRating(rs) };
    })
    .filter((g) => g.count > 0)
    .sort((a, b) => (a.average ?? 0) - (b.average ?? 0) || b.count - a.count);
}

/** The same, per heading — "what do people keep marking down?" */
export function averageByCategory(rows: RatedRow[]): { category: string; average: number | null; count: number }[] {
  const groups = new Map<string, RatedRow[]>();
  for (const r of rows) {
    if (!r.category) continue;
    groups.set(r.category, [...(groups.get(r.category) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([category, rs]) => ({ category, ...averageRating(rs) }))
    .filter((g) => g.count > 0)
    .sort((a, b) => (a.average ?? 0) - (b.average ?? 0));
}

/** The dashboard's own tiles (FRS §5), each from the rows it claims to count. */
export function dashboardTotals(rows: RatedRow[]): {
  total: number;
  pendingReview: number;
  average: number | null;
  ratedCount: number;
} {
  const { average, count } = averageRating(rows);
  return {
    // every assessment, drafts included: it answers "how much work is in here"
    total: rows.length,
    pendingReview: rows.filter((r) => r.status === 'submitted' || r.status === 'under_review').length,
    average,
    ratedCount: count,
  };
}
