import { CALL_TEXT_TEMPLATE_KEY } from '../common/call-or-text';

/**
 * Every plan a PERSON makes says what it is (owner, 2026-12-15: "Activity Plan category must be
 * required"; the report kept showing "Call or text not chosen").
 *
 * The category is the plan's workflow template - one of the ten types of report, Call Agency and Text
 * Agency being the Call / Text template plus which of the two (common/report-types.ts). The single
 * "Add plan" form sent none, and a Call / Text plan could be made without saying call or text, so
 * the report could not say what the activity was. The forms ask for both now, and the endpoints a
 * person creates plans through refuse a plan without them:
 *
 *   POST /visits/plans          one plan, or a recurring series (VisitService.createPlan)
 *   POST /visits/plans/bulk     each row of Create Visit Plans and Bulk Create (plan-spread.rules.ts)
 *   POST /agency-matrix/mark    a Matrix plan made with a template: Call / Text needs Call or Text
 *
 * Which template is allowed is each endpoint's own list (the DTO, PLAN_CATEGORIES); this only says
 * whether one was given. Plans the system makes on its own (assignment plans, auto-assign, the
 * switched-off AI planner) and the Matrix's letter marks, whose letter is their kind, are not refused:
 * see the report of 2026-12-15 for why each is left as it is. Existing plans are never touched.
 */

export const NO_PLAN_CATEGORY = 'Choose the category of the plan';
export const NO_CALL_OR_TEXT = 'Choose Call or Text for a Call / Text plan';

const filled = (v: unknown) => typeof v === 'string' && v.trim() !== '';

/** The problem with a new plan's category, or null when it says what it is. */
export function planCategoryProblem(p: { workflowTemplate?: unknown; plannedCommunicationType?: unknown }): string | null {
  if (!filled(p.workflowTemplate)) return NO_PLAN_CATEGORY;
  if (String(p.workflowTemplate).trim() === CALL_TEXT_TEMPLATE_KEY && !filled(p.plannedCommunicationType)) return NO_CALL_OR_TEXT;
  return null;
}
