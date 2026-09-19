import type { Prisma } from '@prisma/client';

/**
 * #reporting-R2 — shared, history-preserving reporting predicates for VisitPlan-based guided activities.
 *
 * All lenses derive ONLY from `VisitPlan.status` + the RAW `VisitPlan.workflowTemplate` column.
 * NEVER use templateFor()/actionType/visitType/purposes/notes to classify a record — those infer,
 * and templateFor() defaults legacy (null) records to 'routine_visit', which would misclassify history.
 *
 * Locked business definitions (R2):
 *   Completed Activity        = status 'done'                                (any template, incl. legacy null)
 *   Call / Text               = status 'done' AND workflowTemplate = 'call_appointment'
 *   Visit Agency (strict)     = status 'done' AND workflowTemplate = 'routine_visit'
 *   Physical Visit (hist-safe)= status 'done' AND NOT Call/Text, but KEEP legacy null
 *       → routine_visit counts, call_appointment does NOT, workflowTemplate=NULL STILL counts.
 *       → NEVER collapse to workflowTemplate='routine_visit' (that would drop legacy null = restate history).
 */

export const CALL_TEXT_TEMPLATE = 'call_appointment';
export const VISIT_AGENCY_TEMPLATE = 'routine_visit';

// ── Prisma `where` fragments (spread into a VisitPlan where; sibling keys AND together) ──

/** Completed Activity — any done VisitPlan. */
export const completedActivityWhere = (): Prisma.VisitPlanWhereInput => ({ status: 'done' });

/** Call / Text — done AND workflowTemplate = call_appointment. */
export const callTextWhere = (): Prisma.VisitPlanWhereInput => ({
  status: 'done',
  workflowTemplate: CALL_TEXT_TEMPLATE,
});

/** Visit Agency (strict template) — done AND workflowTemplate = routine_visit. */
export const visitAgencyWhere = (): Prisma.VisitPlanWhereInput => ({
  status: 'done',
  workflowTemplate: VISIT_AGENCY_TEMPLATE,
});

/**
 * Physical Visit (history-preserving) — done AND NOT Call/Text, but legacy null STILL counts.
 *
 * The explicit `OR [ {not: call_appointment}, {null} ]` guarantees `workflowTemplate = NULL`
 * rows are preserved regardless of Prisma/SQL `not`-vs-NULL semantics — the exact guard the R2
 * spec requires. It expands to: workflowTemplate <> 'call_appointment' OR workflowTemplate IS NULL.
 *
 * Callers must NOT already use a top-level `OR` in the same where object (none of the R2 call sites do).
 */
export const physicalVisitWhere = (): Prisma.VisitPlanWhereInput => ({
  status: 'done',
  OR: [
    { workflowTemplate: { not: CALL_TEXT_TEMPLATE } },
    { workflowTemplate: null },
  ],
});

// ── In-memory predicates (for code paths that filter already-fetched VisitPlan rows) ──

type PlanLike = { status?: string | null; workflowTemplate?: string | null };

export const isCompletedActivity = (p: PlanLike) => p.status === 'done';

export const isCallTextDone = (p: PlanLike) =>
  p.status === 'done' && p.workflowTemplate === CALL_TEXT_TEMPLATE;

export const isVisitAgencyDone = (p: PlanLike) =>
  p.status === 'done' && p.workflowTemplate === VISIT_AGENCY_TEMPLATE;

/**
 * Physical Visit (history-preserving), in-memory form.
 * `null !== 'call_appointment'` and `undefined !== 'call_appointment'` are both true → legacy/undefined
 * rows are kept; only call_appointment is excluded. Mirrors physicalVisitWhere().
 */
export const isPhysicalVisitDone = (p: PlanLike) =>
  p.status === 'done' && p.workflowTemplate !== CALL_TEXT_TEMPLATE;
