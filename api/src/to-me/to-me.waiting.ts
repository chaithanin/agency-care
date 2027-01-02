/**
 * To me's WAITING half (owner, 2027-01-02: "waiting for my approval", "make request"): what waits for
 * this person's decision or answer now, read live from each record, so an item leaves the list the
 * moment it is decided or answered. Each source reuses the rule its own page decides by; the
 * service reads them one after another and leaves out any one that fails.
 *
 * Most approvals already open a task for the person who decides (task-link/linked-task.service.ts):
 * a general approval request, leave, a PR, an expense claim, an advertising or material request. The
 * task closes when the record is decided, so one read of those tasks covers them all — and reading
 * the records as well would show each one twice.
 */
import type { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { can } from '../common/role-access';
import { contentDays, dateDay, leaveStarts, linkedDay, unitDay } from './to-me.days';
import { APPROVAL_TASK_SOURCE } from '../approvals/approval-task-link.rules';
import { LEAVE_TASK_SOURCE } from '../leave/leave-task-link.rules';
import { PR_TASK_SOURCE } from '../pr/pr-task-link.rules';
import { EXPENSE_TASK_SOURCE } from '../expenses/expense-task-link.rules';
import { AD_TASK_SOURCE, MATERIAL_TASK_SOURCE } from '../agency-request-task/agency-request-task.rules';
import { AGENCY_TEAM_REQUEST_SOURCE, CHAT_MESSAGE_SOURCE, RECORD_MESSAGE_SOURCE } from '../task-link/task-link.rules';
import { seenBy } from '../task/task-private.rules';
import { LEAD_ROLES } from '../marketing-content/marketing-content.rules';
import { MANAGER_SLOT, approverOf, isHeld, openPlaces, positionName, positionsOf, type Holders } from '../marketing-content/marketing-team.rules';
import { userGrants } from '../auth/guards';
import { AGENCY_APPROVER_ROLES, AGENCY_AWAITING_APPROVAL } from '../agency/agency-approval.rules';
import type { ToMeItem, ToMeKind } from './to-me.rules';

interface HeldApproval {
  item: { id: string; title: string; project: string | null; ownerId: string; submittedAt: Date | null; createdAt: Date };
  /** The open position that writes it, by name; null: its writer is a person. */
  writer: string | null;
}

/**
 * The Content Planner items an open position made that wait for the Marketing manager: nobody else has
 * them (marketing-team.rules.ts approverOf). Empty for anyone who does not hold that position now.
 */
async function openPositionApprovals(db: PrismaService, user: RequestUser): Promise<HeldApproval[]> {
  const rows = await db.marketingRoleHolder.findMany({ where: { toAt: null }, select: { role: true, userId: true } });
  const holders: Holders = {};
  for (const r of rows) holders[r.role] = r.userId;
  if (holders[MANAGER_SLOT] !== user.id) return [];
  const positions = positionsOf(await db.marketingPosition.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }).catch(() => []));
  const items = await db.marketingContentItem.findMany({
    where: { status: 'waiting_approval', AND: [{ OR: [{ ownerId: user.id }, { designerId: user.id }] }, { OR: [{ approverId: user.id }, { approverId: null }] }] },
    orderBy: { submittedAt: 'desc' },
    take: WAITING_LIMIT,
    select: { id: true, title: true, project: true, ownerId: true, designerId: true, approverId: true, section: true, submittedAt: true, createdAt: true },
  });
  const out: HeldApproval[] = [];
  for (const i of items) {
    const p = openPlaces(i, holders, positions);
    // hers to decide, and never her own copy
    if (!isHeld(p) || approverOf(i, p) !== user.id || (i.ownerId === user.id && !p.write)) continue;
    out.push({ item: i, writer: p.write ? positionName(positions, p.write) : null });
  }
  return out;
}

export interface WaitingSource {
  name: string;
  read(db: PrismaService, user: RequestUser): Promise<ToMeItem[]>;
  /** The rows' own days, when `read` does not give them: read after it, for the list only (to-me.days.ts). */
  days?(db: PrismaService, rows: ToMeItem[]): Promise<ToMeItem[]>;
}

/** The most one source lists. A longer queue is still on its own page. */
export const WAITING_LIMIT = 40;

const enc = encodeURIComponent;
const iso = (d: Date | null | undefined) => (d ?? new Date(0)).toISOString();
const OPEN = { notIn: ['done', 'cancelled'] as never[] };
const managementTask = (id: string) => `/management/tasks/${enc(id)}`;

/** What a linked task is, where to open it, and whether the person holding it decides it or answers it. */
export const LINKED: Record<string, { kind: ToMeKind; from: string; link: (sourceId: string, taskId: string) => string }> = {
  [APPROVAL_TASK_SOURCE]: { kind: 'approval', from: 'Approval request', link: (id) => `/approvals?request=${enc(id)}` },
  [LEAVE_TASK_SOURCE]: { kind: 'approval', from: 'Leave', link: (id) => `/leave?request=${enc(id)}` },
  [PR_TASK_SOURCE]: { kind: 'approval', from: 'Purchase request', link: (id) => `/pr/${enc(id)}` },
  [EXPENSE_TASK_SOURCE]: { kind: 'approval', from: 'Expense claim', link: (_id, task) => managementTask(task) },
  [AD_TASK_SOURCE]: { kind: 'approval', from: 'Advertising request', link: (id) => `/advertising/${enc(id)}` },
  [MATERIAL_TASK_SOURCE]: { kind: 'approval', from: 'Material request', link: (id) => `/material-requests/${enc(id)}` },
  [AGENCY_TEAM_REQUEST_SOURCE]: { kind: 'request', from: 'Agency request', link: (_id, task) => managementTask(task) },
  // a line of a chat made into a task for you — an onboarding's question to its seller is one
  [RECORD_MESSAGE_SOURCE]: { kind: 'request', from: 'Chat', link: (_id, task) => managementTask(task) },
  [CHAT_MESSAGE_SOURCE]: { kind: 'request', from: 'Chat', link: (_id, task) => managementTask(task) },
};

/**
 * A linked task as a waiting item, or null when it is not this person's to deal with: a decision
 * belongs to the person who holds the task (the people tagged on it are only told); a request to
 * everyone on it; nothing you asked of yourself.
 */
export function linkedItem(
  t: { id: string; title: string; sourceType: string | null; sourceId: string | null; helpRequestId: string | null; assignedToId: string; createdById: string | null; createdAt: Date; dueDate?: Date | null },
  me: { userId: string; employeeId: string },
  names: Map<string, string>,
  starts: ReadonlyMap<string, string> = new Map(),
): ToMeItem | null {
  if (t.createdById === me.userId) return null;
  const help = !!t.helpRequestId;
  const what = help ? { kind: 'request' as const, from: 'Help request', link: () => `/help-requests?id=${enc(t.helpRequestId!)}` } : LINKED[t.sourceType ?? ''];
  if (!what) return null;
  if (what.kind === 'approval' && t.assignedToId !== me.employeeId) return null;
  const who = t.createdById && names.get(t.createdById);
  return {
    id: `task:${t.id}`, kind: what.kind, from: what.from, title: t.title, body: null,
    who: who ? { name: who, userId: t.createdById } : null,
    at: iso(t.createdAt), link: what.link(t.sourceId ?? '', t.id), pending: true, day: linkedDay(t, starts),
  };
}

async function namesOf(db: PrismaService, userIds: (string | null | undefined)[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const rows = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.filter((r) => r.name).map((r) => [r.id, r.name as string]));
}

async function employeeOf(db: PrismaService, user: RequestUser): Promise<string | null> {
  if (user.employeeId) return user.employeeId;
  const e = await db.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
  return e?.id ?? null;
}

/** Who approves a handed-in task: the permanent role, as management.service.ts isManager reads it. */
export const isManager = (u: Pick<RequestUser, 'role' | 'activeRole'>) => ['manager', 'super_admin', 'admin'].includes(u.role ?? u.activeRole ?? '');

/**
 * Who decides an agency's discount request: `canDecideDiscount` in
 * integrations/booking/agency-activity.permissions.ts, restated because that file reaches into the
 * discount service and its outbox. The test holds the two to the same answers.
 */
export function decidesDiscount(user?: { role?: string; deptCode?: string } | null): boolean {
  if (!user) return false;
  if (user.role === 'manager' || user.role === 'super_admin') return true;
  const grants = userGrants(user);
  return grants.includes('admin') || grants.includes('closer');
}

export const WAITING_SOURCES: WaitingSource[] = [
  {
    // approval requests, leave, PRs, expense claims, advertising and material requests, help
    // requests, agency requests to staff, chat lines made into a task for you
    name: 'linked tasks',
    async read(db, user) {
      const employeeId = await employeeOf(db, user);
      if (!employeeId) return [];
      const tasks = await db.task.findMany({
        where: {
          status: OPEN,
          OR: [{ assignedToId: employeeId }, { assigneeIds: { has: employeeId } }],
          AND: [{ OR: [{ sourceType: { in: Object.keys(LINKED) } }, { helpRequestId: { not: null } }] }],
        },
        orderBy: { createdAt: 'desc' },
        take: WAITING_LIMIT,
        select: { id: true, title: true, sourceType: true, sourceId: true, helpRequestId: true, assignedToId: true, createdById: true, createdAt: true, dueDate: true },
      });
      const names = await namesOf(db, tasks.map((t) => t.createdById));
      const starts = await leaveStarts(db, tasks);
      return tasks.map((t) => linkedItem(t, { userId: user.id, employeeId }, names, starts)).filter((x): x is ToMeItem => !!x);
    },
  },
  {
    // a task handed in for approval ("Waiting for approval"): every manager is told (management.service.ts
    // submit). Not the linked tasks above - they close with their record - and not your own work.
    name: 'tasks handed in for approval',
    async read(db, user) {
      if (!isManager(user)) return [];
      const employeeId = await employeeOf(db, user);
      const tasks = await db.task.findMany({
        where: {
          status: 'submitted',
          helpRequestId: null,
          ...(employeeId ? { assignedToId: { not: employeeId } } : {}),
          AND: [{ OR: [{ sourceType: null }, { sourceType: { notIn: Object.keys(LINKED) } }] }, await seenBy(db, user.id)],
        },
        orderBy: { submittedAt: 'desc' },
        take: WAITING_LIMIT,
        select: { id: true, title: true, submittedAt: true, createdAt: true, dueDate: true, assignedTo: { select: { id: true, name: true } } },
      });
      return tasks.map((t): ToMeItem => ({
        id: `task:${t.id}`, kind: 'approval', from: 'Task', title: t.title, body: 'Handed in for approval',
        who: t.assignedTo?.name ? { name: t.assignedTo.name, employeeId: t.assignedTo.id } : null,
        at: iso(t.submittedAt ?? t.createdAt), link: managementTask(t.id), pending: true, day: dateDay(t.dueDate),
      }));
    },
  },
  {
    // a Content Planner item waiting for approval: its approver, or any manager when none is chosen
    // (owner, 2027-01-02), never the person who writes it (marketing-content.rules.ts mayAct)
    name: 'content items for approval',
    days: contentDays,
    async read(db, user) {
      const lead = can(user, LEAD_ROLES);
      const items = await db.marketingContentItem.findMany({
        where: { status: 'waiting_approval', ownerId: { not: user.id }, OR: [{ approverId: user.id }, ...(lead ? [{ approverId: null }] : [])] },
        orderBy: { submittedAt: 'desc' },
        take: WAITING_LIMIT,
        select: { id: true, title: true, project: true, ownerId: true, submittedAt: true, createdAt: true },
      });
      // the Marketing manager approves an open position's work (owner, 2027-01-02: "But yes she need to
      // approve it"). It is stored on her id, so the read above leaves it out; a failure here never
      // takes the rest of her approvals with it
      const held = await openPositionApprovals(db, user).catch(() => [] as HeldApproval[]);
      const seen = new Set(items.map((i) => i.id));
      const more = held.filter((h) => !seen.has(h.item.id));
      const names = await namesOf(db, [...items.map((i) => i.ownerId), ...more.filter((h) => !h.writer).map((h) => h.item.ownerId)]);
      const line = (i: { id: string; title: string; project: string | null; submittedAt: Date | null; createdAt: Date }, who: ToMeItem['who']): ToMeItem => ({
        id: `content:${i.id}`, kind: 'approval', from: 'Content Planner', title: i.title, body: i.project || null, who,
        at: iso(i.submittedAt ?? i.createdAt), link: `/marketing/content?item=${enc(i.id)}`, pending: true,
      });
      const byOwner = (ownerId: string) => { const who = names.get(ownerId); return who ? { name: who, userId: ownerId } : null; };
      const mine = items.map((i) => line(i, byOwner(i.ownerId)));
      if (!more.length) return mine;
      return [
        ...mine,
        // its writer is the open position ("Video Creation (open)"), not her
        ...more.map((h) => line(h.item, h.writer ? { name: `${h.writer} (open)`, userId: null } : byOwner(h.item.ownerId))),
      ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, WAITING_LIMIT);
    },
  },
  {
    // a unit request given to you as its closer, until the appointment is set (unit-request.service.ts)
    name: 'unit requests',
    async read(db, user) {
      const rows = await db.unitRequest.findMany({
        where: { closerId: user.id, status: 'closer_review' },
        orderBy: { createdAt: 'desc' },
        take: WAITING_LIMIT,
        select: { id: true, project: true, room: true, customerName: true, agencyName: true, requestedById: true, createdAt: true, appointmentAt: true, followUpAt: true },
      });
      const names = await namesOf(db, rows.map((r) => r.requestedById));
      return rows.map((r): ToMeItem => {
        const who = r.requestedById ? names.get(r.requestedById) : undefined;
        return {
          id: `unit:${r.id}`, kind: 'request', from: 'Unit request',
          title: [r.project, r.room].filter(Boolean).join(' ') || 'A unit request',
          body: [r.customerName, r.agencyName].filter(Boolean).join(' · ') || null,
          who: who ? { name: who, userId: r.requestedById } : null,
          at: iso(r.createdAt), link: '/price-list?tab=requests', pending: true, day: unitDay(r),
        };
      });
    },
  },
  {
    // an agency's discount request from Booking: whoever may decide it (agency-activity.permissions.ts)
    name: 'discount requests',
    async read(db, user) {
      if (!decidesDiscount(user as { role?: string; deptCode?: string })) return [];
      const rows = await db.agencyDiscountRequest.findMany({
        where: { status: 'pending' },
        orderBy: { requestedAt: 'desc' },
        take: WAITING_LIMIT,
        select: { id: true, project: true, roomCode: true, customerName: true, requestedDiscount: true, agencyUserName: true, requestedAt: true },
      });
      return rows.map((r): ToMeItem => ({
        id: `discount:${r.id}`, kind: 'approval', from: 'Discount request',
        title: `Discount ${Number(r.requestedDiscount).toLocaleString('en-US')} THB · ${[r.project, r.roomCode].filter(Boolean).join(' ')}`.trim(),
        // the agency's person, from Booking: not our staff, so a name and no face
        body: [r.customerName, r.agencyUserName ? `asked by ${r.agencyUserName}` : null].filter(Boolean).join(' · ') || null,
        who: null,
        at: iso(r.requestedAt), link: '/agency-care/discount-requests?status=pending', pending: true,
      }));
    },
  },
  {
    // a new agency a seller sent for approval (agency-approval.rules.ts)
    name: 'new agencies for approval',
    async read(db, user) {
      if (!can(user, AGENCY_APPROVER_ROLES)) return [];
      const rows = await db.agency.findMany({
        where: { approvalStatus: AGENCY_AWAITING_APPROVAL },
        orderBy: { createdAt: 'desc' },
        take: WAITING_LIMIT,
        select: { id: true, name: true, addedById: true, createdAt: true },
      });
      const ids = [...new Set(rows.map((r) => r.addedById).filter((x): x is string => !!x))];
      const staff = ids.length ? await db.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
      const name = new Map(staff.map((s) => [s.id, s.name]));
      return rows.map((r): ToMeItem => {
        const who = r.addedById ? name.get(r.addedById) : undefined;
        return {
          id: `agency:${r.id}`, kind: 'approval', from: 'New agency', title: r.name, body: 'Sent for approval',
          who: who ? { name: who, employeeId: r.addedById } : null,
          at: iso(r.createdAt), link: '/agency-approvals', pending: true,
        };
      });
    },
  },
];
