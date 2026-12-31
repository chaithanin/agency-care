/**
 * What kind of activity a visit report actually was.
 *
 * Every `VisitReport` in the Activity Feed, and every one opened from it, was titled "Site Visit" —
 * a constant, with nothing read from the plan behind it. So a Call / Text report filled in through
 * the Call / Text workflow appeared in the feed as "Site Visit", and its detail modal was headed
 * "Site Visit report": a record of a phone message presented as a visit to the agency's office.
 *
 * The plan already knows. `workflowTemplate` is the authoritative kind (the Matrix sets it from its
 * own template selector, and the Dashboard and KPI both key Call/Text off `call_appointment`), with
 * `actionType` as the older single value a legacy plan carries instead. This reads the first, falls
 * back to the second, and only then calls something a site visit.
 */

import type { Prisma } from '@prisma/client';
import { REPORT_ONLY_KEYS, reportOnlyType } from './report-types';

/** The Matrix legend, which is the vocabulary people already read on screen. */
export const ACTIVITY_LABEL = {
  plan: 'Plan',
  call: 'Call / Text',
  line: 'LINE',
  visit: 'Site Visit',
  visit_us: 'Visit Us',
  bring_customer: 'Bring Customer',
  event: 'Event',
  other: 'Other',
} as const;

export type ActivityKind = keyof typeof ACTIVITY_LABEL;

/** workflowTemplate → kind. The template is chosen explicitly, so it wins. */
const BY_TEMPLATE: Record<string, ActivityKind> = {
  call_appointment: 'call',
  call_followup: 'call',
  line_followup: 'line',
  routine_visit: 'visit',
  visit_agency: 'visit',
  visit_us: 'visit_us',
  bring_customer: 'bring_customer',
  event: 'event',
  other: 'other',
};

/** actionType → kind, for a plan made before templates existed. */
const BY_ACTION: Record<string, ActivityKind> = {
  call: 'call',
  line: 'line',
  visit: 'visit',
  visit_us: 'visit_us',
  bring_customer: 'bring_customer',
  event: 'event',
  other: 'other',
};

/**
 * The kind of a plan, from the template first and the action second.
 *
 * A plan that says neither is a site visit — that is what the routine plans with no template have
 * always been, and calling them "Other" would relabel years of history to say less than it did.
 */
export function activityKindOf(plan?: {
  workflowTemplate?: string | null;
  actionType?: string | null;
} | null): ActivityKind {
  const tpl = (plan?.workflowTemplate ?? '').trim().toLowerCase();
  if (tpl && BY_TEMPLATE[tpl]) return BY_TEMPLATE[tpl];
  // A report type with no visit and no call (2026-12-08): it says which kind it counts as.
  const own = reportOnlyType(tpl);
  if (own) return own.kind;
  const act = (plan?.actionType ?? '').trim().toLowerCase();
  if (act && BY_ACTION[act]) return BY_ACTION[act];
  return 'visit';
}

/**
 * KEYED AS - the topic a plan was keyed in with: its template, else its action, else a site visit
 * (`activityKindOf`). The owner's rule for every count of visits and calls (2026-12-27, "Every keyed
 * activity, its topic"): each activity a seller keys in counts once, under the topic chosen when it
 * was keyed in, and every page counts it the same way.
 *
 * The work ledger (Seller Report, Management Dashboard, Agency Report charts) sorts its plans by this
 * in memory (work-ledger.rules `planKinds`); the Agency Score, the agency page, KPI and the Sale
 * Activity report count in SQL with `keyedAsWhere`, its Prisma form, so a Matrix C, U, B or O tick's
 * plan, a Call Follow-up or a LINE follow-up is never also counted as a visit we made.
 *
 * A report-only type (common/report-types.ts: an agency that came to us, an old customer, an
 * orientation ...) is never any of these: it counts as its own topic.
 */
export function keyedAs(plan: { workflowTemplate?: string | null; actionType?: string | null } | null | undefined,
  kinds: readonly ActivityKind[]): boolean {
  if (reportOnlyType((plan?.workflowTemplate ?? '').trim().toLowerCase())) return false;
  return kinds.includes(activityKindOf(plan));
}

/**
 * `keyedAs` in SQL: the plans whose topic is one of `kinds`, by the same two tables, ignoring case as
 * `activityKindOf` does. `NOT IN` / `NOT =` drop NULL in SQL, so "no template" and "no action" are said
 * explicitly - a plan with neither is a site visit, as it always was. Brings its own `OR`: beside
 * another one, put it inside `AND`.
 */
export function keyedAsWhere(kinds: readonly ActivityKind[]): Prisma.VisitPlanWhereInput {
  const is = (field: 'workflowTemplate' | 'actionType', v: string): Prisma.VisitPlanWhereInput =>
    ({ [field]: { equals: v, mode: 'insensitive' as const } });
  const templates = Object.keys(BY_TEMPLATE);
  const actions = Object.keys(BY_ACTION);
  // a template that decides on its own - one of the table's, or a report-only type
  const noDecidingTemplate: Prisma.VisitPlanWhereInput = {
    OR: [{ workflowTemplate: null }, { AND: [...templates, ...REPORT_ONLY_KEYS].map((t) => ({ NOT: is('workflowTemplate', t) })) }],
  };
  const parts: Prisma.VisitPlanWhereInput[] = [];
  const tpls = templates.filter((t) => kinds.includes(BY_TEMPLATE[t]));
  if (tpls.length) parts.push({ OR: tpls.map((t) => is('workflowTemplate', t)) });
  const acts = actions.filter((a) => kinds.includes(BY_ACTION[a]));
  if (acts.length) parts.push({ AND: [noDecidingTemplate, { OR: acts.map((a) => is('actionType', a)) }] });
  if (kinds.includes('visit')) {
    // the fallback: no deciding template and no action of the table (a NULL or empty one included)
    parts.push({ AND: [noDecidingTemplate, { OR: [{ actionType: null }, { AND: actions.map((a) => ({ NOT: is('actionType', a) })) }] }] });
  }
  return parts.length ? { OR: parts } : { id: { in: [] } };
}

/** The words shown on the feed card. */
export function activityLabel(plan?: {
  workflowTemplate?: string | null;
  actionType?: string | null;
} | null): string {
  // A report type is named as the person filed it - "Old Customer", not the "Other" it counts as.
  return reportOnlyType((plan?.workflowTemplate ?? '').trim().toLowerCase())?.label ?? ACTIVITY_LABEL[activityKindOf(plan)];
}

/** The words shown as the title of the report itself. */
export function activityReportTitle(plan?: {
  workflowTemplate?: string | null;
  actionType?: string | null;
} | null): string {
  return `${activityLabel(plan)} report`;
}
