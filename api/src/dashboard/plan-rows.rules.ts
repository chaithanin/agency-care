import { PROGRESS_SELECT, isWorked, progressOf, type ProgressPlan } from '../common/activity-progress';
import { callTextState } from '../common/call-or-text';
import { ACTIVITY_LABEL, activityKindOf } from '../common/activity-label';
import { planTypeLabel } from '../common/report-types';
import { PLAN_WRITTEN_SELECT, planWritten, withoutSystemTags, type PlanWords } from '../common/written-report';

/**
 * One visit, call or text plan as the Dashboard's lists show it, and which plans each figure of
 * "Plan vs Actual" counts (2026-12-08: "it needs to show the activities: name, category, details").
 *
 * The tile and its list ask the same function, so a tile reading 19 cannot open 17 rows.
 */

// ─── Plan vs Actual ───────────────────────────────────────────────────────────────────────────

/** Outcomes where the seller went or called and it did NOT succeed. */
export const NON_SUCCESS_OUTCOMES = ['agency_closed', 'customer_not_available', 'cancelled_by_agency', 'cannot_contact'];

export const PLAN_BUCKETS = ['planned', 'visited', 'unable', 'made'] as const;
export type PlanBucket = (typeof PLAN_BUCKETS)[number];
export type BucketPlan = ProgressPlan & { outcome?: string | null };

const failed = (p: BucketPlan) => !!p.outcome && NON_SUCCESS_OUTCOMES.includes(p.outcome);

/**
 * `made` is `isWorked`, the rule every report uses: the work was done, whether or not the last button
 * was pressed or the report written. `visited` (the tile "Completed Successfully") is what was made
 * and did not fail; `unable` is what failed or was cancelled. Nothing is in both.
 */
export function inPlanBucket(bucket: PlanBucket, p: BucketPlan): boolean {
  switch (bucket) {
    case 'planned': return true;
    case 'made': return isWorked(p);
    case 'visited': return isWorked(p) && !failed(p);
    case 'unable': return p.status === 'cancelled' || (isWorked(p) && failed(p));
  }
}

/** The bucket a page asked for. Anything else is the whole list, as it always was. */
export const planBucket = (v: unknown): PlanBucket =>
  ((PLAN_BUCKETS as readonly string[]).includes(String(v)) ? v : 'planned') as PlanBucket;

export function planVsActual(plans: readonly BucketPlan[]) {
  const n = (b: PlanBucket) => plans.filter((p) => inPlanBucket(b, p)).length;
  const planned = n('planned');
  const made = n('made');
  return {
    planned, made, visitedSuccessfully: n('visited'), unableToComplete: n('unable'),
    completionPct: planned ? Math.round((made / planned) * 100) : 0,
  };
}

// ─── one row ──────────────────────────────────────────────────────────────────────────────────

/** Everything `planRow` reads. `report` is last: it holds the id of PROGRESS_SELECT and the words. */
export const PLAN_ROW_SELECT = {
  ...PROGRESS_SELECT, ...PLAN_WRITTEN_SELECT,
  id: true, planTime: true, outcome: true, actionType: true, purpose: true, requestDetails: true,
  workflowTemplate: true, plannedCommunicationType: true,
  agency: { select: { id: true, code: true, name: true } },
  employee: { select: { id: true, name: true } },
  report: { select: { ...PLAN_WRITTEN_SELECT.report.select, recipientName: true } },
} as const;

type Text = string | null | undefined;
export interface RowPlan extends PlanWords {
  id: string; planDate: Date; planTime?: Text; status: string; outcome?: Text;
  actionType?: Text; purpose?: string[] | null; requestDetails?: Text;
  workflowTemplate?: Text; communicationType?: Text; plannedCommunicationType?: Text;
  agency?: { id: string; code: string; name: string } | null;
  employee?: { id: string; name: string } | null;
  checkin?: unknown;
  report?: (NonNullable<PlanWords['report']> & { id?: string; recipientName?: Text }) | null;
}

/** "visit", "call" and the other letters of the Matrix say the kind again, which the category shows. */
const MATRIX_WORDS = ['visit', 'call', 'line', 'visit_us', 'bring_customer', 'event', 'other', 'plan'];

/** What the activity was for, as chosen on the plan: "Inform about new project". */
export function planPurpose(p: Pick<RowPlan, 'purpose' | 'actionType'>): string | null {
  const own = [...new Set((p.purpose ?? []).map((v) => v.trim()).filter(Boolean))].join(', ');
  const action = (p.actionType ?? '').trim(); // an earlier plan keeps its purposes here, joined
  const more = action && !MATRIX_WORDS.includes(action.toLowerCase()) && !own.includes(action) ? action : '';
  return [own, more].filter(Boolean).join(', ') || null;
}

/** What a Call / Text reads as until somebody says which of the two it was. Never "Call / Text". */
export const CALL_OR_TEXT_OPEN = 'Call or text not chosen';
/** Templates from before the ten types (web/src/utils/reportTypes.ts has the same words). */
const EARLIER: Record<string, string> = {
  onboarding: 'New Agency Onboarding', call_followup: 'Call Follow-up', bring_customer: 'Bring Customer', training: 'Training / Event',
};

/** The category in the words of the type selector; an older plan keeps the name of its kind. */
export function planCategory(p: Pick<RowPlan, 'workflowTemplate' | 'communicationType' | 'plannedCommunicationType' | 'actionType'>): string {
  if (callOrTextOpen(p)) return CALL_OR_TEXT_OPEN;
  const named = planTypeLabel(p) ?? EARLIER[p.workflowTemplate ?? ''];
  if (named) return named;
  const kind = activityKindOf(p);
  return kind === 'visit' ? 'Visit' : kind === 'call' ? CALL_OR_TEXT_OPEN : ACTIVITY_LABEL[kind];
}

/** A Call / Text plan on which nobody has said which of the two it is. */
export const callOrTextOpen = (p: Pick<RowPlan, 'workflowTemplate' | 'communicationType' | 'plannedCommunicationType'>) =>
  p.workflowTemplate === 'call_appointment' && callTextState(p).kind === 'call_text';

/** `talk` is the plan's conversation log (readPlanConversations); `today` the Bangkok day. */
export function planRow(p: RowPlan, talk: string | undefined, today: string) {
  const written = planWritten(p, talk);
  // the planning note is already in `written` when nothing was reported
  const note = p.report ? withoutSystemTags(p.note) : '';
  return {
    id: p.id,
    date: p.planDate.toISOString().slice(0, 10),
    time: p.planTime ?? null,
    agencyId: p.agency?.id ?? null,
    agency: `${p.agency?.code ?? ''} ${p.agency?.name ?? ''}`.trim(),
    seller: p.employee?.name ?? '',
    sellerId: p.employee?.id ?? null,
    recipient: p.report?.recipientName?.trim() || null,
    type: planCategory(p),
    callOrTextOpen: callOrTextOpen(p),
    purpose: planPurpose(p),
    details: [withoutSystemTags(p.requestDetails), note].filter(Boolean).join('\n') || null,
    status: p.status,
    outcome: p.outcome ?? null,
    reportComplete: !!p.report,
    written,
    ...progressOf(p, today),
  };
}
