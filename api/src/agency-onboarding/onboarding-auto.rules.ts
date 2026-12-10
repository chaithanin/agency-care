/**
 * A new agency reaches the Onboarding page by itself, with its seller and its tasks — pure rules
 * (owner, 2026-11-17: "All new agency that we uploading to our new system must to come
 * automaticaly to this page - and auto assigned their seller to complete all steps of the
 * onboarding to auto generate the task").
 *
 * ── What was already there, and why none of it worked ───────────────────────
 *
 * Three separate pieces of this had been written, and each stopped short of the page:
 *
 *   1. `AssignmentService.assign` called `onboarding.start()` when a seller was given a new
 *      agency — on the OLD `OnboardingService`, which writes `agency_onboardings`, a table no
 *      screen reads. Same trap as the 09:00 reminder that sent nothing for weeks. And it only
 *      fired for `pipelineStage` new/prospect/onboarding, while the column DEFAULTS to `active`,
 *      so for an agency added through the ordinary form it never ran at all.
 *
 *   2. `AgencyService.approveAgency` created four onboarding tasks on approval — with an
 *      `agencyId` and no `onboardingId`, and without creating the onboarding itself. Four tasks
 *      about an onboarding that did not exist.
 *
 *   3. An agency created directly, or by bulk upload, got neither.
 *
 * So the pieces are joined rather than re-invented: ONE entry point (`autoStart`), one seller
 * rule, one task list — the four tasks approval was already creating, now linked to the
 * onboarding they are about.
 *
 * No Prisma here. The service reads rows and asks these functions what to do with them.
 */

export interface AutoTaskSpec {
  key: string;
  /** Shown as `[Onboarding] <title> — <agency name>`, the wording approval has always used. */
  title: string;
  tag: string;
  priority: 'high' | 'medium';
  /** Counted from the day the seller receives the onboarding, not from when the agency was made. */
  dueInDays: number;
}

/**
 * The work a new agency generates. Unchanged from what `approveAgency` created inline, so nobody
 * who was used to those four sees a different list — they just arrive on every route in now, and
 * carry the onboarding they belong to.
 */
export const ONBOARDING_AUTO_TASKS: readonly AutoTaskSpec[] = [
  { key: 'intro_visit', title: 'First introductory visit', tag: 'visit', priority: 'high', dueInDays: 7 },
  { key: 'materials', title: 'Send project materials/catalog', tag: 'delivery', priority: 'medium', dueInDays: 3 },
  { key: 'followup_call', title: 'Follow-up call 1 week after Approve', tag: 'call', priority: 'medium', dueInDays: 14 },
  { key: 'orientation', title: 'Schedule customer Orientation', tag: 'orientation', priority: 'medium', dueInDays: 21 },
];

/** What every automatic onboarding task's title starts with - now, and before they were linked. */
export const AUTO_TASK_TITLE_PREFIX = '[Onboarding]';

export const autoTaskTitle = (spec: AutoTaskSpec, agencyName: string) =>
  `${AUTO_TASK_TITLE_PREFIX} ${spec.title} — ${agencyName}`;

/**
 * Which tasks are an agency's automatic onboarding tasks, as a Prisma `where`.
 *
 * Two shapes, because they were written by two versions of the code:
 *
 *     since 2026-11-17   linked: `onboardingId` = the agency
 *     before             raised by `approveAgency` with an agency and NOTHING else
 *
 * The first version of the "has this onboarding had its tasks?" question asked only for the
 * linked shape. To it, every agency approved before that day had never had its tasks - so the
 * next time its seller changed, it was given a second set of four with fresh due dates. Found in
 * review the day it shipped.
 *
 * The older shape is recognised by what it is: automatic, on this agency, unlinked, and titled
 * the way these four have always been titled. `type: 'auto'` alone is not enough - the assignment
 * plan raises automatic "Visit Scheduled" tasks on agencies too.
 */
export function autoTaskWhere(agencyId: string) {
  return {
    type: 'auto' as const,
    // Not the plan task, nor a question from the chat (onboarding-work.rules.ts): both carry the
    // onboarding too, but they are linked by their source and are not one of these four.
    sourceType: null,
    OR: [
      { onboardingId: agencyId },
      { agencyId, onboardingId: null, title: { startsWith: AUTO_TASK_TITLE_PREFIX } },
    ],
  };
}

/** The ones still in the older shape - to be linked, so the onboarding can list and open them. */
export function unlinkedAutoTaskIds(existing: { id: string; onboardingId?: string | null }[]): string[] {
  return existing.filter((t) => !t.onboardingId).map((t) => t.id);
}

/**
 * The due DAY for a task, as a day string.
 *
 * `Task.dueDate` is a date-only column. Adding days to `new Date()` and letting Postgres truncate
 * it — what the inline version did — lands on the wrong day for anything created between 00:00
 * and 06:59 in Bangkok, when the UTC date is still yesterday. So the arithmetic starts from the
 * business day and never touches a clock.
 */
export function dueDay(businessToday: string, dueInDays: number): string {
  const d = new Date(`${businessToday}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + Math.max(0, Math.floor(dueInDays)));
  return d.toISOString().slice(0, 10);
}

export interface AgencyForOnboarding {
  approvalStatus?: string | null;
  dataScope?: string | null;
  pipelineStage?: string | null;
  addedById?: string | null;
}

/** Why an agency was not put on the Onboarding page, in words a log can carry. */
export type SkipReason = 'legacy' | 'awaiting_approval';

/**
 * Should creating (or approving, or uploading) this agency start an onboarding?
 *
 *   legacy             carried over from the previous system. It has been trading with the
 *                      company for years; onboarding it would bury the page under history.
 *   awaiting_approval  a draft, or one submitted and not yet approved. Approval is the moment it
 *                      enters — `approveAgency` moves it to `pipelineStage: onboarding` — so the
 *                      onboarding starts THERE, not while a manager may still send it back.
 */
export function autoStartSkip(agency: AgencyForOnboarding): SkipReason | null {
  if (agency.dataScope === 'legacy') return 'legacy';
  if (agency.approvalStatus === 'draft' || agency.approvalStatus === 'pending_approval') return 'awaiting_approval';
  return null;
}

/**
 * Does a reason to skip still count, given what is already on the page?
 *
 * `autoStartSkip` answers "should the system OPEN an onboarding for this agency?". It was also
 * being asked about onboardings that were already open - and for those the answer is nobody's to
 * give: a person opened it, from the Onboarding page, for a legacy agency or one still awaiting
 * approval. Skipping there meant an onboarding somebody started by hand never got its seat
 * filled when the agency was later given a seller, by any of the five ways that happens. Both
 * open onboardings on production were legacy agencies in exactly that state (2026-11-18).
 *
 *   no onboarding        the reason stands - the system does not open one
 *   a FINISHED one       the reason stands - it is not touched
 *   an OPEN one          the reason is about opening, and it is open: carry on and fill the seat
 */
export function skipStillApplies(existing: { completedAt?: Date | string | null } | null | undefined): boolean {
  return !existing || !!existing.completedAt;
}

/**
 * Who the onboarding belongs to: the seller the agency is assigned to, else whoever added it.
 *
 * The same order `approveAgency` used for its tasks, kept so that an approval produces the same
 * owner it always did. Employee ids — `Task.assignedToId` and `AgencyOnboardingPhase.employeeId`
 * are both employee ids, not user ids, and mixing the two has shipped a bug here before.
 */
export function sellerFor(
  agency: Pick<AgencyForOnboarding, 'addedById'>,
  activeAssignmentEmployeeIds: (string | null | undefined)[],
): string | null {
  return activeAssignmentEmployeeIds.find((id): id is string => !!id) ?? agency.addedById ?? null;
}

/** The stages that mean "this agency is new", for a seller assigned to one made before this rule. */
export const NEW_AGENCY_STAGES = ['new', 'prospect', 'onboarding'];

/**
 * Does a seller arriving on this agency call for the onboarding to be (re)looked at?
 *
 *   an OPEN onboarding    yes - it may have an empty seat to fill, or tasks to raise
 *   a FINISHED one        no
 *   none, and new         yes - it gets one
 *   none, and not new     no - reassigning a five-year-old agency must not open an onboarding
 *
 * One rule for one agency and for five hundred. The single-agency path used to carry this inline,
 * which is how every bulk path came to be without it.
 */
export function needsAutoStart(
  row: { completedAt?: Date | string | null } | null | undefined,
  pipelineStage: string | null | undefined,
): boolean {
  if (row) return !row.completedAt;
  return NEW_AGENCY_STAGES.includes(String(pipelineStage ?? ''));
}

/**
 * Who an open onboarding should belong to after the agency is TRANSFERRED - or null to leave it.
 *
 * The question the owner left open on 2026-11-17 was whether a transfer should move the
 * onboarding too, given that the system cannot tell a seller who was put there by hand from one
 * filled in automatically. It does not need to. What it can tell is whether the onboarding's
 * seller is one of the people the agency was just taken FROM:
 *
 *   the outgoing seller        moves to the new one, with the open tasks - the agency is no
 *                              longer theirs, and an onboarding left with them is work nobody
 *                              will do
 *   anybody else               stays. A manager chose them for the onboarding specifically
 *                              (an account manager who is not the agency's seller); a transfer
 *                              of the agency is not a decision about them
 *   nobody                     the existing rule fills the empty seat (`onSellersAssigned`)
 *   a finished onboarding      is not touched
 *
 * Only a TRANSFER does this. A share adds a second seller and takes the agency from nobody.
 */
export function transferredOnboardingSeller(
  row: { employeeId?: string | null; completedAt?: Date | string | null } | null | undefined,
  outgoing: (string | null | undefined)[],
  incoming: string,
): string | null {
  if (!row || row.completedAt || !row.employeeId) return null;
  if (row.employeeId === incoming) return null;
  return outgoing.includes(row.employeeId) ? incoming : null;
}

export interface AutoTaskRow {
  id: string;
  status: string;
  assignedToId: string;
}

const OPEN = (t: AutoTaskRow) => t.status !== 'done' && t.status !== 'cancelled';

/**
 * What to do about an onboarding's automatic tasks.
 *
 *   create   the onboarding has a seller and has never had its tasks
 *   move     ids of open tasks sitting with somebody who is no longer the seller
 *
 * "Never had its tasks" is asked of ALL of them, done and cancelled included — not just the open
 * ones. Otherwise finishing the four and then reassigning the seller would hand the new person a
 * fresh set of work that was already done.
 *
 * The seller and the tasks' owner are two fields that mean one thing, which is why `move` exists:
 * without it, reassigning an onboarding leaves its tasks with the person who no longer has it.
 *
 * A FINISHED onboarding changes nothing. The first draft cancelled whatever was still open, and
 * that was wrong: the paperwork can be complete on day five while "Schedule customer Orientation"
 * is not due until day twenty-one. Those are real things somebody still has to do, and cancelling
 * them because a different checklist was ticked would delete work without telling anyone.
 */
export function autoTaskPlan(
  onboarding: { employeeId?: string | null; completedAt?: Date | string | null },
  existing: AutoTaskRow[],
): { create: boolean; move: string[] } {
  if (onboarding.completedAt) return { create: false, move: [] };
  const seller = onboarding.employeeId ?? null;
  if (!seller) return { create: false, move: [] };
  return {
    create: existing.length === 0,
    move: existing.filter(OPEN).filter((t) => t.assignedToId !== seller).map((t) => t.id),
  };
}
