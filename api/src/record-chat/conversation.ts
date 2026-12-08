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
  const alone: Conversation = { type: 'task', id: task.id };
  if (task.privateOwnerId) return alone;
  const row = await db.sellerFollowUp.findFirst({ where: { taskId: task.id }, select: { rootType: true, rootId: true } });
  if (row) return { type: row.rootType as Conversation['type'], id: row.rootId };
  if (task.sourceType === RECORD_MESSAGE_SOURCE && task.sourceId) {
    const line = await db.taskComment.findUnique({ where: { id: task.sourceId }, select: { recordType: true, recordId: true } });
    if (line?.recordType && line.recordId) return { type: line.recordType as Conversation['type'], id: line.recordId };
  }
  return task.visitPlanId ? conversationOfPlan(db, task.visitPlanId) : alone;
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
