import type { PrismaClient } from '@prisma/client';
import { NOT_PRIVATE } from '../task/task-private.rules';
import { RECORD_MESSAGE_SOURCE } from '../task-link/task-link.rules';
import type { Conversation } from './record-chat.rules';

/**
 * Which conversation a record belongs to, read from the database. Plain functions, not a service: the task
 * page (ManagementService) asks the same question, and the chat module itself imports that service.
 */
type Db = Pick<PrismaClient, 'sellerFollowUp' | 'taskComment' | 'visitPlan' | 'task'>;

export interface TaskForChat {
  id: string;
  privateOwnerId?: string | null;
  visitPlanId?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
}

export async function conversationOfPlan(db: Db, planId: string): Promise<Conversation> {
  const row = await db.sellerFollowUp.findFirst({ where: { planId }, select: { rootType: true, rootId: true } });
  return row ? { type: row.rootType as Conversation['type'], id: row.rootId } : { type: 'visit_plan', id: planId };
}

/** A task kept private talks to nobody but itself, whatever it is linked to. */
export async function conversationOfTask(db: Db, task: TaskForChat): Promise<Conversation> {
  return (await conversationsOfTasks(db, [task])).get(task.id)!;
}

/**
 * The conversation of each of these tasks, in a few reads for all of them: a list shows the newest line
 * of each row's chat (management/task-extras.service.ts). The one rule for a single task too, in order:
 * private - alone; a follow-up made for it - that chain; a task made from a line of a chat - that chat;
 * the activity it belongs to - the activity's; otherwise alone.
 */
export async function conversationsOfTasks(db: Db, tasks: TaskForChat[]): Promise<Map<string, Conversation>> {
  const out = new Map<string, Conversation>(tasks.map((t) => [t.id, { type: 'task', id: t.id }]));
  const asRoot = (r: { rootType: string; rootId: string }): Conversation => ({ type: r.rootType as Conversation['type'], id: r.rootId });
  let open = tasks.filter((t) => !t.privateOwnerId);
  if (!open.length) return out;

  const chains = await db.sellerFollowUp.findMany({ where: { taskId: { in: open.map((t) => t.id) } }, select: { taskId: true, rootType: true, rootId: true } });
  const chained = new Set<string>();
  for (const c of chains) if (c.taskId && !chained.has(c.taskId)) { chained.add(c.taskId); out.set(c.taskId, asRoot(c)); }
  open = open.filter((t) => !chained.has(t.id));

  const fromLine = open.filter((t) => t.sourceType === RECORD_MESSAGE_SOURCE && t.sourceId);
  if (fromLine.length) {
    const lines = await db.taskComment.findMany({ where: { id: { in: fromLine.map((t) => t.sourceId!) } }, select: { id: true, recordType: true, recordId: true } });
    for (const t of fromLine) {
      const line = lines.find((l) => l.id === t.sourceId);
      if (line?.recordType && line.recordId) out.set(t.id, { type: line.recordType as Conversation['type'], id: line.recordId });
    }
    open = open.filter((t) => out.get(t.id)!.type === 'task');
  }

  const onPlan = open.filter((t) => t.visitPlanId);
  if (onPlan.length) {
    const planChains = await db.sellerFollowUp.findMany({ where: { planId: { in: onPlan.map((t) => t.visitPlanId!) } }, select: { planId: true, rootType: true, rootId: true } });
    for (const t of onPlan) {
      const c = planChains.find((x) => x.planId === t.visitPlanId);
      out.set(t.id, c ? asRoot(c) : { type: 'visit_plan', id: t.visitPlanId! });
    }
  }
  return out;
}

/** The activities and the tasks of a conversation, for who may read it and where each person opens it. */
export async function recordsOf(db: Db, root: Conversation) {
  if (root.type === 'task') return { plans: [], tasks: [] };
  const rows = await db.sellerFollowUp.findMany({ where: { rootType: root.type, rootId: root.id }, select: { planId: true, taskId: true, originType: true, originId: true }, take: 100 });
  const planIds = [...new Set([
    ...(root.type === 'visit_plan' ? [root.id] : []), ...rows.flatMap((r) => [r.planId, r.originType === 'visit_plan' ? r.originId : null]),
  ])].filter((v): v is string => !!v);
  const taskIds = rows.map((r) => r.taskId).filter((v): v is string => !!v);
  const lines = await db.taskComment.findMany({ where: { recordType: root.type, recordId: root.id }, select: { id: true }, orderBy: { createdAt: 'desc' }, take: 300 });
  const [plans, tasks] = await Promise.all([
    planIds.length
      ? db.visitPlan.findMany({ where: { id: { in: planIds } }, select: { id: true, employeeId: true, attendees: { select: { employeeId: true } } }, orderBy: { planDate: 'desc' } })
      : Promise.resolve([]),
    db.task.findMany({
      where: {
        ...NOT_PRIVATE, // a private task is in no conversation but its own
        OR: [
          ...(planIds.length ? [{ visitPlanId: { in: planIds } }] : []),
          ...(taskIds.length ? [{ id: { in: taskIds } }] : []),
          { sourceType: RECORD_MESSAGE_SOURCE, sourceId: { in: lines.map((l) => l.id) } },
        ],
      },
      select: { id: true, assignedToId: true, assigneeIds: true },
      orderBy: { createdAt: 'desc' }, take: 100,
    }),
  ]);
  return { plans, tasks };
}
