import type { Prisma } from '@prisma/client';
import { isWorked, workedWhere, type ProgressPlan } from './activity-progress';
import { REPORT_ONLY_KEYS, isReportOnlyType } from './report-types';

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
 * Locked business definitions (R2):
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
 * Physical Visit (history-preserving) — worked AND NOT Call/Text, but legacy null STILL counts.
 *
 * The explicit `OR [ {notIn: [...]}, {null} ]` guarantees `workflowTemplate = NULL`
 * rows are preserved regardless of Prisma/SQL `not`-vs-NULL semantics — the exact guard the R2
 * spec requires. It expands to: workflowTemplate NOT IN ('call_appointment', ...) OR workflowTemplate IS NULL.
 */
export const physicalVisitWhere = () => worked({
  OR: [
    { workflowTemplate: { notIn: NOT_PHYSICAL_TEMPLATES } },
    { workflowTemplate: null },
  ],
});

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

type PlanLike = ProgressPlan & { workflowTemplate?: string | null };

export const isCompletedActivity = (p: PlanLike) => isWorked(p);

export const isCallTextDone = (p: PlanLike) => isWorked(p) && p.workflowTemplate === CALL_TEXT_TEMPLATE;

export const isVisitAgencyDone = (p: PlanLike) => isWorked(p) && p.workflowTemplate === VISIT_AGENCY_TEMPLATE;

/**
 * Physical Visit (history-preserving), in-memory form.
 * `null !== 'call_appointment'` and `undefined !== 'call_appointment'` are both true → legacy/undefined
 * rows are kept; only call_appointment and the report-only types are excluded. Mirrors physicalVisitWhere().
 */
export const isPhysicalVisitDone = (p: PlanLike) =>
  isWorked(p) && p.workflowTemplate !== CALL_TEXT_TEMPLATE && !isReportOnlyType(p.workflowTemplate);
