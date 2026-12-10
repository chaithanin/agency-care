import { conversationOfTask, conversationsOfTasks } from '../../src/record-chat/conversation';
import { Conversation, inConversation, linesOf } from '../../src/record-chat/record-chat.rules';
import { RECORD_MESSAGE_SOURCE } from '../../src/task-link/task-link.rules';
import { matches, table } from '../management/where';

/**
 * The chat of many tasks at once, for the newest line on each row of a list (owner, 2026-12-10: "show
 * the person's latest comment on the row"). It must be the same chat the task's own page shows.
 */
describe('a line of a conversation', () => {
  it('is one `linesOf` asks the database for, and no other', () => {
    const roots: Conversation[] = [{ type: 'task', id: 't1' }, { type: 'visit_plan', id: 'p1' }, { type: 'office_visit', id: 'ov1' }];
    const lines = [null, 't1', 't2'].flatMap((taskId) => [[null, null], ['visit_plan', 'p1'], ['visit_plan', 'p2'], ['office_visit', 'ov1']]
      .map(([recordType, recordId]) => ({ taskId, recordType, recordId })));
    for (const root of roots) {
      for (const taskId of ['t1', null]) {
        for (const line of lines) expect([root, taskId, line, inConversation(line, root, taskId)]).toEqual([root, taskId, line, matches(line, linesOf(root, taskId))]);
      }
    }
  });
});

describe('the conversation of each task, all at once', () => {
  const db = {
    sellerFollowUp: table([
      { taskId: 'chained', planId: 'p-fu', rootType: 'visit_plan', rootId: 'p-root' },
      { taskId: null, planId: 'p-of-chain', rootType: 'office_visit', rootId: 'ov1' },
    ]),
    taskComment: table([{ id: 'line1', recordType: 'visit_plan', recordId: 'p-talk' }, { id: 'line2', recordType: null, recordId: null }]),
    visitPlan: table([]), task: table([]),
  };
  const TASKS = [
    { id: 'alone' },
    { id: 'private', privateOwnerId: 'e-1', visitPlanId: 'p-of-chain' },
    { id: 'chained', visitPlanId: 'p-other' },
    { id: 'from-line', sourceType: RECORD_MESSAGE_SOURCE, sourceId: 'line1', visitPlanId: 'p-other' },
    { id: 'from-a-line-of-a-task', sourceType: RECORD_MESSAGE_SOURCE, sourceId: 'line2', visitPlanId: 'p-plain' },
    { id: 'on-chained-plan', visitPlanId: 'p-of-chain' },
    { id: 'on-plan', visitPlanId: 'p-plain' },
  ];

  it('private alone; then its follow-up chain; the chat it was made from; its activity; else alone', async () => {
    const all = await conversationsOfTasks(db as never, TASKS);
    expect(Object.fromEntries(all)).toEqual({
      alone: { type: 'task', id: 'alone' },
      private: { type: 'task', id: 'private' },
      chained: { type: 'visit_plan', id: 'p-root' },
      'from-line': { type: 'visit_plan', id: 'p-talk' },
      'from-a-line-of-a-task': { type: 'visit_plan', id: 'p-plain' },
      'on-chained-plan': { type: 'office_visit', id: 'ov1' },
      'on-plan': { type: 'visit_plan', id: 'p-plain' },
    });
  });

  it('one task is asked the same way', async () => {
    for (const t of TASKS) expect([t.id, await conversationOfTask(db as never, t)]).toEqual([t.id, (await conversationsOfTasks(db as never, TASKS)).get(t.id)]);
  });
});
