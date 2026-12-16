/**
 * The words the system writes into tasks it creates by itself - in English, as the whole app is
 * (owner, 2026-07-11: "every word, every report").
 *
 * Kept here, not inline, because inline is how they went wrong: the visit follow-up was written in
 * Thai straight into the database for four months after the July sweep, 251 tasks on production
 * on 2026-11-18, and showed as Thai in the agency's Tasks tab. A test reads this file and every
 * place that creates a task, so the next one cannot slip in the same way.
 *
 * Only the system's own words. A customer's or an agency's name inside a title is their data and
 * stays as it was entered.
 */
export const TASK_TEXT = {
  visitFollowUp: 'Follow up within 3 days of the visit',
  noVisit45Days: 'No visit to this agency for more than 45 days. Schedule one this week.',
  workflowStep: (instanceName: string, step: number) => `Workflow: ${instanceName} - step ${step}`,
  /** A main task's sub-task (workflow/workflow-subtasks.rules.ts). */
  workflowSubtask: (mainTitle: string, n: number, total: number) => `Main task: ${mainTitle} - sub-task ${n} of ${total}`,
} as const;

/**
 * What the same tasks said before, for the one-time translation of rows already written
 * (prisma.service.ts, ensureEnglishTaskTexts). Exact strings: only the system's own words match.
 */
export const LEGACY_TASK_TEXT = {
  visitFollowUp: '\u0e15\u0e34\u0e14\u0e15\u0e32\u0e21\u0e1c\u0e25\u0e2b\u0e25\u0e31\u0e07\u0e40\u0e02\u0e49\u0e32\u0e40\u0e22\u0e35\u0e48\u0e22\u0e21 \u0e20\u0e32\u0e22\u0e43\u0e19 3 \u0e27\u0e31\u0e19',
  noVisit45Days: 'Agency \u0e19\u0e35\u0e49\u0e44\u0e21\u0e48\u0e44\u0e14\u0e49\u0e16\u0e39\u0e01\u0e40\u0e02\u0e49\u0e32\u0e40\u0e22\u0e35\u0e48\u0e22\u0e21\u0e21\u0e32\u0e01\u0e01\u0e27\u0e48\u0e32 45 \u0e27\u0e31\u0e19 \u0e41\u0e19\u0e30\u0e19\u0e33\u0e43\u0e2b\u0e49\u0e40\u0e02\u0e49\u0e32\u0e40\u0e22\u0e35\u0e48\u0e22\u0e21\u0e20\u0e32\u0e22\u0e43\u0e19\u0e2a\u0e31\u0e1b\u0e14\u0e32\u0e2b\u0e4c\u0e19\u0e35\u0e49',
  /** " - ขั้นที่ N" at the end of a workflow task's description */
  workflowStepSuffix: ' \u2014 \u0e02\u0e31\u0e49\u0e19\u0e17\u0e35\u0e48 ',
} as const;
