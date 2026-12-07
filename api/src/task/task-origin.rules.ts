/**
 * Where a follow-up task came from (FR10, and the task half of FR13) — pure rules.
 *
 * ── What was already there ───────────────────────────────────────────────────
 *
 * A task could already point back at an agency, a visit plan, a deal and a workflow step, and the
 * management screens could raise one. What FR10 asks for and was missing is the other three
 * origins: a LEAD, a DEPOSIT and an ONBOARDING. A task raised from a lead kept only
 * `customerName` as free text, so it could not be listed on that lead or opened from it - which is
 * exactly FR10's acceptance ("the task links back to the originating customer/record").
 *
 * ── Why the order matters ────────────────────────────────────────────────────
 *
 * A task legitimately carries more than one of these: a task raised from a lead that belongs to an
 * agency has both. "Where did this come from" has one answer, so the origins are ranked from the
 * most specific record to the least, and the first one present wins. Agency is last because it is
 * the broadest - almost every task has one, and showing it would bury the lead the task is really
 * about.
 *
 * No Prisma and no I/O here: the service passes a task row and renders what comes back.
 */

export type OriginKind =
  | 'lead' | 'deposit' | 'onboarding' | 'deal' | 'visit' | 'workflow' | 'agency';

export interface TaskOriginFields {
  customerLeadId?: string | null;
  depositId?: string | null;
  /** The agency whose onboarding it is - an onboarding is addressed by agency id. */
  onboardingId?: string | null;
  dealId?: string | null;
  visitPlanId?: string | null;
  workflowInstanceId?: string | null;
  agencyId?: string | null;
}

export interface TaskOrigin {
  kind: OriginKind;
  id: string;
  /** Where the record opens. Relative, for the web router. */
  path: string;
  /** What the link says when no name is known yet. */
  label: string;
}

/**
 * A task made from an employee-chat message. Not one of the columns above: the conversation is in
 * the task's source pair, and only its members get the link (ManagementService.chatOrigin).
 */
export type ChatOrigin = Omit<TaskOrigin, 'kind'> & { kind: 'message' };

/** Most specific first. The first origin a task carries is the one it is "from". */
export const ORIGIN_ORDER: OriginKind[] = [
  'lead', 'deposit', 'onboarding', 'deal', 'visit', 'workflow', 'agency',
];

const FIELD: Record<OriginKind, keyof TaskOriginFields> = {
  lead: 'customerLeadId',
  deposit: 'depositId',
  onboarding: 'onboardingId',
  deal: 'dealId',
  visit: 'visitPlanId',
  workflow: 'workflowInstanceId',
  agency: 'agencyId',
};

const LABEL: Record<OriginKind, string> = {
  lead: 'Lead',
  deposit: 'Deposit',
  onboarding: 'Onboarding',
  deal: 'Deal',
  visit: 'Visit',
  workflow: 'Workflow',
  agency: 'Agency',
};

const PATH: Record<OriginKind, (id: string) => string> = {
  lead: (id) => `/customers/${id}`,
  deposit: () => '/deposits',
  onboarding: (id) => `/onboarding?agency=${id}`,
  deal: (id) => `/deals?open=${id}`,
  visit: (id) => `/visits/${id}`,
  workflow: (id) => `/workflows?instance=${id}`,
  agency: (id) => `/agencies/${id}`,
};

/** The one origin to show for a task, or null when it was raised from nothing in particular. */
export function originOf(task: TaskOriginFields): TaskOrigin | null {
  for (const kind of ORIGIN_ORDER) {
    const id = (task[FIELD[kind]] ?? '') as string;
    if (id) return { kind, id, path: PATH[kind](id), label: LABEL[kind] };
  }
  return null;
}

/** Every origin a task carries, most specific first - for a detail panel that lists them all. */
export function originsOf(task: TaskOriginFields): TaskOrigin[] {
  return ORIGIN_ORDER
    .map((kind) => {
      const id = (task[FIELD[kind]] ?? '') as string;
      return id ? { kind, id, path: PATH[kind](id), label: LABEL[kind] } : null;
    })
    .filter((o): o is TaskOrigin => o !== null);
}

/**
 * The origin ids a create/update request may set, taken from a request body.
 *
 * Only these three are accepted from the client. `dealId`, `visitPlanId`, `workflowInstanceId` and
 * `agencyId` are set by the flows that own them - a client that could name a workflow instance
 * could attach a task to somebody else's workflow.
 */
export function pickClientOrigins(body: {
  customerLeadId?: unknown; depositId?: unknown; onboardingId?: unknown;
}): { customerLeadId?: string; depositId?: string; onboardingId?: string } {
  const out: { customerLeadId?: string; depositId?: string; onboardingId?: string } = {};
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const lead = str(body.customerLeadId);
  const dep = str(body.depositId);
  const onb = str(body.onboardingId);
  if (lead) out.customerLeadId = lead;
  if (dep) out.depositId = dep;
  if (onb) out.onboardingId = onb;
  return out;
}

/**
 * FR10: "a created task appears once in the assignee's schedule, activity plan and calendar".
 *
 * The calendar already merges tasks by `dueDate`, so a task raised from a lead needs a due date to
 * appear anywhere - otherwise it exists only in the task list and the acceptance is not met. The
 * caller decides what to do about it; this says whether it is the case.
 */
export function missingDueDateWarning(task: { dueDate?: Date | string | null }): string | null {
  return task.dueDate
    ? null
    : 'This task has no due date, so it will not appear on a schedule or calendar - only in the task list.';
}
