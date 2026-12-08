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

import { reportOnlyType } from './report-types';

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
