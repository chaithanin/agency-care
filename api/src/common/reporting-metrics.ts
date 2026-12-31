import type { Prisma } from '@prisma/client';
import { isWorked, workedWhere, type ProgressPlan } from './activity-progress';
import { REPORT_ONLY_KEYS } from './report-types';
import { keyedAs, keyedAsWhere } from './activity-label';

/**
 * #reporting-R2 — shared, history-preserving reporting predicates for VisitPlan-based guided activities.
 *
 * All lenses derive ONLY from whether the plan was WORKED + the RAW `VisitPlan.workflowTemplate` column.
 * NEVER use templateFor()/actionType/visitType/purposes/notes to classify a record — those infer,
 * and templateFor() defaults legacy (null) records to 'routine_visit', which would misclassify history.
 *
 * MOVED 2026-12-08: "completed" was status 'done', which waits for the seller's last step (Next
 * Action). A visit checked in and reported that morning therefore counted as nothing in the KPI, the
 * Sales Dashboard, the agency page and the Manager Report. It is now `isWorked`
 * (common/activity-progress.ts): done, or reported, or checked in, or the call recorded. The written
 * report is a separate mark on the row, never a condition for the count.
 *
 * MOVED 2026-12-27 (owner: "Every keyed activity, its topic" - each activity a seller keys in counts
 * once, under the topic chosen when keying it, the same on every page): a VISIT WE MADE and a
 * CALL / TEXT WE MADE are now the topic the plan was keyed in with (common/activity-label `keyedAs`:
 * its template, else its action, else a site visit) - the work ledger's rule, so the Agency Score,
 * the agency page, KPI and the Sale Activity report count what the Seller Report and the Management
 * Dashboard count. Before, every worked plan that was not a `call_appointment` was a visit: a Matrix
 * C, U, B or O tick's plan (no template, its action says what it was), a Call Follow-up, a LINE
 * follow-up, a Visit Us or Bring Customer plan all read as a visit to the agency's office. Legacy
 * history is kept: a plan with no template and no action is still a site visit, as it always was.
 * `callTextWhere` / `notCallTextWhere` (the Meeting Log's two halves of one list) are unchanged.
 *
 * Locked business definitions (R2, the two visit / call lines superseded as above):
 *   Completed Activity        = worked                                       (any template, incl. legacy null)
 *   Call / Text               = worked AND workflowTemplate = 'call_appointment'
 *   Visit Agency (strict)     = worked AND workflowTemplate = 'routine_visit'
 *   Physical Visit (hist-safe)= worked AND NOT Call/Text, but KEEP legacy null
 *       → routine_visit counts, call_appointment does NOT, workflowTemplate=NULL STILL counts.
 *       → NEVER collapse to workflowTemplate='routine_visit' (that would drop legacy null = restate history).
 *       → a report-only type (2026-12-08, common/report-types.ts: an agency that came to us, an old
 *         customer, an orientation ...) is NOT one either: nobody went to the agency's office.
 */

export const CALL_TEXT_TEMPLATE = 'call_appointment';
export const VISIT_AGENCY_TEMPLATE = 'routine_visit';
/** Every type that is not a visit to the agency's office. */
export const NOT_PHYSICAL_TEMPLATES: string[] = [CALL_TEXT_TEMPLATE, ...REPORT_ONLY_KEYS];

// ── Prisma `where` fragments (spread into a VisitPlan where that has no `AND` of its own) ──

const worked = (...more: Prisma.VisitPlanWhereInput[]): Prisma.VisitPlanWhereInput => ({ AND: [workedWhere(), ...more] });

/** Completed Activity — any plan that was worked. */
export const completedActivityWhere = () => worked();

/** Call / Text — worked AND workflowTemplate = call_appointment. */
export const callTextWhere = () => worked({ workflowTemplate: CALL_TEXT_TEMPLATE });

/** Visit Agency (strict template) — worked AND workflowTemplate = routine_visit. */
export const visitAgencyWhere = () => worked({ workflowTemplate: VISIT_AGENCY_TEMPLATE });

/**
 * A VISIT WE MADE - worked AND keyed as a visit (2026-12-27, see above): a Visit Agency plan, or a
 * plan with no deciding template whose action is a visit, none or not one of the table's. Legacy
 * null (no template, no action) STILL counts, and a report-only type never does.
 */
export const physicalVisitWhere = () => worked(keyedAsWhere(['visit']));

/**
 * A Call / Text WE MADE (2026-12-27): worked AND keyed as a call or a LINE / text - a Call / Text plan,
 * a Call or LINE Follow-up, a Matrix C tick's plan. What the Agency Score and the agency page count as
 * "Calls / texts" beside the phone log. Not `callTextWhere`, which stays the Call / Text template only.
 */
export const keyedCallTextWhere = () => worked(keyedAsWhere(['call', 'line']));

/**
 * Everything except the report-only types, whatever its status, legacy null included. For the counts
 * that were "every plan" before those types existed (2026-12-08): they stay what they were, and an
 * orientation or an agency that came to us is not added to them as a visit we made. It brings its own
 * `OR`, so beside another one put it inside `AND`.
 */
export const notReportOnlyWhere = (): Prisma.VisitPlanWhereInput => ({
  OR: [{ workflowTemplate: { notIn: REPORT_ONLY_KEYS } }, { workflowTemplate: null }],
});

/**
 * Every worked plan that is not a Call / Text, legacy null included. For a LIST that shows the plans
 * in two halves and must lose none of them (the Meeting Log); a count of visits is `physicalVisitWhere`.
 */
export const notCallTextWhere = () => worked({
  OR: [{ workflowTemplate: { not: CALL_TEXT_TEMPLATE } }, { workflowTemplate: null }],
});

// ── In-memory predicates (for code paths that filter already-fetched VisitPlan rows) ──
// The query must select `report`, `checkin` and `communicationType` as well as the status: a row
// without them reads as "not worked" until its last step is saved. PROGRESS_SELECT lists them.

type PlanLike = ProgressPlan & { workflowTemplate?: string | null; actionType?: string | null };

export const isCompletedActivity = (p: PlanLike) => isWorked(p);

export const isCallTextDone = (p: PlanLike) => isWorked(p) && p.workflowTemplate === CALL_TEXT_TEMPLATE;

export const isVisitAgencyDone = (p: PlanLike) => isWorked(p) && p.workflowTemplate === VISIT_AGENCY_TEMPLATE;

/**
 * A visit we made, in memory: mirrors physicalVisitWhere(). The row needs its `actionType` too (a
 * Matrix tick's plan has no template; its action says what it was).
 */
export const isPhysicalVisitDone = (p: PlanLike) => isWorked(p) && keyedAs(p, ['visit']);

/** A Call / Text we made, in memory: mirrors keyedCallTextWhere(). */
export const isKeyedCallTextDone = (p: PlanLike) => isWorked(p) && keyedAs(p, ['call', 'line']);
