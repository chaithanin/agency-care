import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { RecordChatService } from '../../src/record-chat/record-chat.service';
import { RECORD_TYPES, audienceOf, keptAs, linesOf, tagsOf, textProblem } from '../../src/record-chat/record-chat.rules';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import type { Row } from '../support/memory-db';
import { bkk, planRow, save, world } from '../seller-follow-up/fixtures';

const person = (key: string, role: string, over: Row = {}) => ({ id: `u-${key}`, name: key[0].toUpperCase() + key.slice(1), role, isActive: true, ...over });
const as = (key: string, role = 'sales') => ({ id: `u-${key}`, name: key[0].toUpperCase() + key.slice(1), role, activeRole: role }) as any;
const ANNA = as('anna'), BEN = as('ben'), CAT = as('cat'), MGR = as('mgr', 'manager');

/**
 * Anna's activity p1 and her office visit ov1. Ben and Cat are other salespeople, Mgr and Boss managers,
 * Agency an outside login. Everything runs on the real services.
 */
function chatWorld(tables: Record<string, Row[]> = {}) {
  const w = world({
    user: [person('anna', 'sales'), person('ben', 'sales'), person('cat', 'sales'), person('mgr', 'manager'), person('boss', 'manager'), person('agency', 'agency_user'), person('left', 'sales', { isActive: false })],
    employee: ['anna', 'ben', 'cat', 'mgr', 'boss'].map((k) => ({ id: `e-${k}`, userId: `u-${k}`, name: k[0].toUpperCase() + k.slice(1), isActive: true, position: null, teamId: null, directReports: [] })),
    officeVisit: [{ id: 'ov1', visitNo: 'OV-1', customerName: 'Mr. Lee', agencyId: 'ag1', visitAt: bkk('2026-12-07', '11:00'), saleId: 'u-anna', saleIds: ['u-anna'], createdById: 'u-mgr', deletedAt: null }],
    taskComment: [], customerLead: [],
    ...tables,
  });
  for (const u of w.t.user) u.employee = w.t.employee.find((e) => e.userId === u.id) ?? null;
  const told: Array<{ to: string; key: string; title: string; body: string; type: string; link: string; ring?: string }> = [];
  const notify = { createInAppFor: jest.fn(async (key: string, to: string, title: string, body: string, type: string, link: string, push?: Row) => { told.push({ to, key, title, body, type, link, ring: push?.ring }); return { id: 'n' }; }) } as any;
  const management = new ManagementService(w.db as any, notify, {} as any, undefined, undefined, w.audit as any, w.svc, w.realtime as any);
  const tasks = new TaskService(w.db as any, {} as any, {} as any, w.audit as any, {} as any, notify, w.gate as any, undefined, undefined, w.svc);
  const chat = new RecordChatService(w.db as any, w.audit as any, w.realtime as any, notify, management, tasks, w.svc);
  const texts = async (who: any, type: string, id: string) => (await chat.read(who, type, id)).messages.map((m) => m.body);
  const chatTold = () => told.filter((n) => n.type === 'record_chat');
  return { ...w, chat, management, told, chatTold, texts };
}
const task = (id: string, over: Row = {}): Row => ({
  id, title: `Task ${id}`, status: 'pending', assignedToId: 'e-anna', assigneeIds: ['e-anna'], createdById: 'e-mgr', privateOwnerId: null,
  visitPlanId: null, agencyId: null, sourceType: null, sourceId: null, dueDate: null, ...over,
});

describe('the rules', () => {
  it('a line is told to the tagged, the owners and the earlier writers: each once, never the writer', () => {
    expect(audienceOf({ authorId: 'm', tagged: ['a', 'b', 'a', 'm'], owners: ['a', 'o', null], writers: ['b', 'w', 'm'] })).toEqual({ tagged: ['a', 'b'], others: ['o', 'w'] });
  });
  it('lines of an activity carry the first record; a task that belongs to nothing keeps only its own', () => {
    expect(keptAs({ type: 'visit_plan', id: 'p1' }, { type: 'task', id: 't1' })).toEqual({ taskId: 't1', recordType: 'visit_plan', recordId: 'p1' });
    expect(keptAs({ type: 'task', id: 't1' }, { type: 'task', id: 't1' })).toEqual({ taskId: 't1' });
    expect(linesOf({ type: 'task', id: 't1' }, 't1')).toEqual({ OR: [{ taskId: 't1' }] });
    expect(linesOf({ type: 'visit_plan', id: 'p1' }, 't1')).toEqual({ OR: [{ recordType: 'visit_plan', recordId: 'p1' }, { taskId: 't1' }] });
  });
  it('text and tags are cleaned', () => {
    expect(textProblem('')).toBeTruthy();
    expect(textProblem('x'.repeat(4001))).toBeTruthy();
    expect(textProblem('ok')).toBeNull();
    expect(tagsOf(['a', 'a', 5, null, ''])).toEqual(['a']);
    expect(tagsOf('a')).toEqual([]);
    expect(RECORD_TYPES).toEqual(['visit_plan', 'office_visit', 'task', 'agency_onboarding', 'marketing_content']);
  });
});

describe('an activity and the task made from it are ONE conversation', () => {
  it('whichever page it is written on, both show it, and so does the next follow-up', async () => {
    const w = chatWorld();
    await save(w, { type: 'call_again', date: '2026-12-09', time: '10:00' });
    const follow = w.t.visitPlan[1].id;
    const made = w.t.task[0].id;
    await w.chat.write(MGR, 'visit_plan', 'p1', 'Ask about the deposit', []);
    await w.chat.write(ANNA, 'task', made, 'I will call at ten', []);
    await w.chat.write(MGR, 'visit_plan', follow, 'Thank you', []);
    const all = ['Ask about the deposit', 'I will call at ten', 'Thank you'];
    for (const [type, id] of [['visit_plan', 'p1'], ['visit_plan', follow], ['task', made]]) expect(await w.texts(ANNA, type, id)).toEqual(all);
    expect((await w.management.comments(ANNA, made)).map((c) => c.body)).toEqual(all); // the older task page too
  });

  it('a task somebody linked to the activity joins it; its older lines stay on the task', async () => {
    const w = chatWorld({ task: [task('t1', { assignedToId: 'e-cat', assigneeIds: ['e-cat'], visitPlanId: 'p1' })], taskComment: [{ id: 'old', taskId: 't1', recordType: null, recordId: null, authorId: 'u-mgr', body: 'Before', reminder: false, mentionIds: [], createdAt: new Date('2026-12-01') }] });
    await w.chat.write(CAT, 'task', 't1', 'Brochure is ready', []);
    expect(await w.texts(ANNA, 'visit_plan', 'p1')).toEqual(['Brochure is ready']);
    expect(await w.texts(CAT, 'task', 't1')).toEqual(['Before', 'Brochure is ready']);
  });

  it('Remind and comments written by the older task endpoint reach the activity as well', async () => {
    const w = chatWorld({ task: [task('t1', { visitPlanId: 'p1' })] });
    await w.management.remind(MGR, 't1', 'Any news?');
    expect(await w.texts(ANNA, 'visit_plan', 'p1')).toEqual(['Any news?']);
    // and show at once on an activity page that is open
    expect(w.realtime.emitChange).toHaveBeenCalledWith('record_chat', { rootType: 'visit_plan', rootId: 'p1' });
  });

  it('two activities do not share one', async () => {
    const w = chatWorld({ visitPlan: [planRow('p1'), planRow('p2')] });
    await w.chat.write(MGR, 'visit_plan', 'p1', 'one', []);
    expect(await w.texts(ANNA, 'visit_plan', 'p2')).toEqual([]);
  });
});

describe('who may read and write', () => {
  it("the record's own rule: its seller, an attendee and managers; not a colleague", async () => {
    const w = chatWorld({ visitPlan: [planRow('p1', { attendees: [{ employeeId: 'e-ben' }] })] });
    for (const who of [ANNA, BEN, MGR]) await expect(w.chat.read(who, 'visit_plan', 'p1')).resolves.toBeTruthy();
    await expect(w.chat.read(CAT, 'visit_plan', 'p1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.chat.write(CAT, 'visit_plan', 'p1', 'hello', [])).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.t.taskComment).toEqual([]);
    await expect(w.chat.read(ANNA, 'office_visit', 'ov1')).resolves.toBeTruthy();
    await expect(w.chat.read(BEN, 'office_visit', 'ov1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('an outside login is refused even when somebody tags it, and is never told', async () => {
    const w = chatWorld();
    await w.chat.write(MGR, 'visit_plan', 'p1', 'look', ['u-agency', 'u-left', 'u-nobody', 'u-ben']);
    expect(w.t.taskComment[0].mentionIds).toEqual(['u-ben']);
    expect(w.chatTold().map((n) => n.to).sort()).toEqual(['u-anna', 'u-ben']);
    w.t.taskComment[0].mentionIds.push('u-agency');
    await expect(w.chat.read(as('agency', 'agency_user'), 'visit_plan', 'p1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a tag gives the chat, and only that', async () => {
    const w = chatWorld();
    await save(w, { type: 'call_again', date: '2026-12-09', time: '10:00' });
    await w.chat.write(MGR, 'visit_plan', 'p1', 'Ben, can you help?', ['u-ben']);
    const seen = await w.chat.read(BEN, 'visit_plan', 'p1');
    expect(seen.messages).toHaveLength(1);
    expect(seen.record.link).toBeNull(); // no way into the activity
    expect(seen.followUp).toBeNull(); // nor its state
    await w.chat.write(BEN, 'visit_plan', 'p1', 'Yes', []);
    await expect(w.chat.read(BEN, 'office_visit', 'ov1')).rejects.toBeInstanceOf(ForbiddenException); // and no other record
    expect(w.chatTold().find((n) => n.to === 'u-ben')!.link).toBe('/record-chat/visit_plan/p1#chat');
    expect((await w.chat.read(ANNA, 'visit_plan', 'p1')).followUp).toMatchObject({ label: 'Call Again' });
  });

  it('a deleted visit, an unknown kind and a missing record have no chat', async () => {
    const w = chatWorld();
    w.t.officeVisit[0].deletedAt = new Date();
    await expect(w.chat.read(MGR, 'office_visit', 'ov1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.chat.read(MGR, 'lead', 'x')).rejects.toBeInstanceOf(BadRequestException);
    await expect(w.chat.read(MGR, 'constructor', 'x')).rejects.toBeInstanceOf(BadRequestException);
    await expect(w.chat.read(MGR, 'visit_plan', 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe("a private task's chat stays private", () => {
  // kept by Mgr, given to Cat, about Anna's activity
  const secret = task('t-secret', { assignedToId: 'e-cat', assigneeIds: ['e-cat'], createdById: 'e-mgr', privateOwnerId: 'e-mgr', visitPlanId: 'p1' });

  it('it is not part of the activity, and another manager cannot read it', async () => {
    const w = chatWorld({ task: [{ ...secret }] });
    await w.chat.write(MGR, 'task', 't-secret', 'Between us', []);
    expect(w.t.taskComment[0]).toMatchObject({ taskId: 't-secret' });
    expect(w.t.taskComment[0].recordId).toBeUndefined();
    expect(await w.texts(ANNA, 'visit_plan', 'p1')).toEqual([]);
    expect(await w.texts(as('boss', 'manager'), 'visit_plan', 'p1')).toEqual([]);
    await expect(w.chat.read(as('boss', 'manager'), 'task', 't-secret')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.chat.read(ANNA, 'task', 't-secret')).rejects.toBeInstanceOf(ForbiddenException);
    expect(await w.texts(CAT, 'task', 't-secret')).toEqual(['Between us']);
    expect(w.chatTold().map((n) => n.to)).toEqual(['u-cat']);
  });

  it('holding it does not open the conversation of the activity, and its title is not in the log', async () => {
    const w = chatWorld({ task: [{ ...secret }] });
    await w.chat.write(ANNA, 'visit_plan', 'p1', 'open talk', []);
    await expect(w.chat.read(CAT, 'visit_plan', 'p1')).rejects.toBeInstanceOf(ForbiddenException);
    await w.chat.write(CAT, 'task', 't-secret', 'done', []);
    expect(w.audit.log.mock.calls.at(-1)).toEqual(['u-cat', 'update', 'task', 't-secret', { title: 'Private task', note: 'commented' }]);
  });
});

describe('who is told', () => {
  it("the owner, the earlier writers and the tagged; never the writer; with the phone's bell", async () => {
    const w = chatWorld();
    await w.chat.write(MGR, 'visit_plan', 'p1', 'Please call today', []);
    expect(w.chatTold()).toEqual([{ to: 'u-anna', key: 'record_chat', title: 'Mgr wrote: Siam Property', body: 'Please call today', type: 'record_chat', link: '/visits/p1#chat', ring: 'bell' }]);
    w.told.length = 0;
    await w.chat.write(ANNA, 'visit_plan', 'p1', 'Ben and Boss, see this', ['u-ben', 'u-boss', 'u-anna']);
    expect(w.chatTold().map((n) => [n.to, n.title]).sort()).toEqual([
      ['u-ben', 'Anna tagged you: Siam Property'], ['u-boss', 'Anna tagged you: Siam Property'], ['u-mgr', 'Anna wrote: Siam Property'],
    ]);
  });

  it('a comment on the task keeps the task switches, and also reaches the seller of the activity', async () => {
    const w = chatWorld({ task: [task('t1', { assignedToId: 'e-cat', assigneeIds: ['e-cat'], visitPlanId: 'p1' })] });
    await w.chat.write(MGR, 'task', 't1', 'Ready?', ['u-ben']);
    expect(w.chatTold().map((n) => [n.to, n.key, n.link]).sort()).toEqual([
      ['u-anna', 'task_nudge', '/visits/p1#chat'], ['u-ben', 'task_mention', '/management/tasks/t1#chat'], ['u-cat', 'task_nudge', '/management/tasks/t1#chat'],
    ]);
  });

  it('somebody who wrote here and may no longer read it is not sent the words', async () => {
    const w = chatWorld({ visitPlan: [planRow('p1', { attendees: [{ employeeId: 'e-ben' }] })] });
    await w.chat.write(BEN, 'visit_plan', 'p1', 'I was there', []);
    w.t.visitPlan[0].attendees = [];
    w.told.length = 0;
    await w.chat.write(MGR, 'visit_plan', 'p1', 'For Anna', []);
    expect(w.chatTold().map((n) => n.to)).toEqual(['u-anna']);
  });

  it('empty, too long and too many tags are refused before anything is written', async () => {
    const w = chatWorld();
    for (const [body, tags] of [['  ', []], ['x'.repeat(4001), []], ['x', Array.from({ length: 21 }, (_, i) => `u${i}`)]] as const) {
      await expect(w.chat.write(MGR, 'visit_plan', 'p1', body, tags)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(w.t.taskComment).toEqual([]);
    expect(w.told).toEqual([]);
  });

  it('the live update carries ids only: it goes to every open page', async () => {
    const w = chatWorld();
    await w.chat.write(MGR, 'visit_plan', 'p1', 'secret words', []);
    expect(w.realtime.emitChange).toHaveBeenCalledWith('record_chat', { rootType: 'visit_plan', rootId: 'p1' });
    expect(JSON.stringify(w.realtime.emitChange.mock.calls)).not.toContain('secret');
  });
});

describe('a task from a message', () => {
  it('is linked to the record, joins the conversation, and is made once', async () => {
    const w = chatWorld();
    await w.chat.write(ANNA, 'visit_plan', 'p1', 'Somebody should send the contract', []);
    const line = w.t.taskComment[0].id;
    const dto = { title: 'Send the contract', assignedToId: 'e-cat', visitPlanId: 'forged' } as any;
    const made: any = await w.chat.makeTask(MGR, 'visit_plan', 'p1', line, dto);
    expect(w.t.task[0]).toMatchObject({ visitPlanId: 'p1', agencyId: 'ag1', sourceType: 'record_message', sourceId: line, assignedToId: 'e-cat' });
    expect((await w.chat.read(ANNA, 'visit_plan', 'p1')).messages[0].task).toMatchObject({ id: made.id, status: 'pending' });
    expect(await w.texts(CAT, 'task', made.id)).toEqual(['Somebody should send the contract']);
    await expect(w.chat.makeTask(ANNA, 'visit_plan', 'p1', line, { title: 'again' } as any)).rejects.toBeInstanceOf(ConflictException);
  });

  it('from an office visit it joins that conversation too', async () => {
    const w = chatWorld();
    await w.chat.write(MGR, 'office_visit', 'ov1', 'Prepare the model unit', []);
    const made: any = await w.chat.makeTask(MGR, 'office_visit', 'ov1', w.t.taskComment[0].id, { title: 'Prepare it', assignedToId: 'e-cat' } as any);
    await w.chat.write(CAT, 'task', made.id, 'Ready', []);
    expect(await w.texts(ANNA, 'office_visit', 'ov1')).toEqual(['Prepare the model unit', 'Ready']);
    expect(w.chatTold().at(-1)).toBeTruthy();
    expect(w.chatTold().filter((n) => n.body === 'Ready').map((n) => [n.to, n.link]).sort()).toEqual([['u-anna', '/record-chat/office_visit/ov1#chat'], ['u-mgr', '/management/tasks/' + made.id + '#chat']]);
  });

  it('only from a message of the conversation, by somebody who may read it', async () => {
    const w = chatWorld({ visitPlan: [planRow('p1'), planRow('p2')] });
    await w.chat.write(MGR, 'visit_plan', 'p2', 'elsewhere', []);
    const line = w.t.taskComment[0].id;
    await expect(w.chat.makeTask(MGR, 'visit_plan', 'p1', line, { title: 'x' } as any)).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.chat.makeTask(BEN, 'visit_plan', 'p2', line, { title: 'x' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.t.task).toEqual([]);
  });

  it('by somebody who was only tagged it is not tied to the activity', async () => {
    const w = chatWorld();
    await w.chat.write(MGR, 'visit_plan', 'p1', 'Ben, remind me', ['u-ben']);
    await w.chat.makeTask(BEN, 'visit_plan', 'p1', w.t.taskComment[0].id, { title: 'Remind Mgr' } as any);
    expect(w.t.task[0].visitPlanId ?? null).toBeNull();
  });
});

describe('the task page', () => {
  it('an answer given on the activity answers the task: nobody is still waited for', async () => {
    const w = chatWorld({ task: [task('t1', { visitPlanId: 'p1' })] });
    const talk = () => (w.management as any).talkAbout(w.t.task[0], ['u-anna']);
    await w.management.remind(MGR, 't1', 'Any news?');
    expect(await talk()).toMatchObject({ followUps: 1, commentCount: 1, waitingFor: [expect.objectContaining({ userId: 'u-anna' })] });
    await w.chat.write(ANNA, 'visit_plan', 'p1', 'They said yes', []);
    expect((await talk()).waitingFor.map((x: Row) => x.userId)).not.toContain('u-anna');
  });
});

describe('the chat on a Content Planner item (owner, 2026-12-30: "easy to communicate on the design planner")', () => {
  const item = { id: 'mc1', title: 'Sea view launch', status: 'draft', ownerId: 'u-mgr', designerId: 'u-boss', approverId: null, createdById: 'u-mgr', publishAt: null };

  it('the planner people and the item\'s people talk on it; its designer is told, the writer of the line is not', async () => {
    const w = chatWorld({ marketingContentItem: [item] });
    await w.chat.write(MGR, 'marketing_content', 'mc1', 'Make the logo bigger please', []);
    expect(await w.texts(MGR, 'marketing_content', 'mc1')).toEqual(['Make the logo bigger please']);
    expect(w.chatTold().map((n) => n.to)).toEqual(['u-boss']);
    expect(w.chatTold()[0]).toMatchObject({ key: 'record_chat', link: '/marketing/content?item=mc1#chat', title: 'Mgr wrote: Sea view launch' });
  });

  it('NEGATIVE: a salesperson who is not on it cannot read or write it; one that is not there is not found', async () => {
    const w = chatWorld({ marketingContentItem: [item] });
    await expect(w.chat.read(ANNA, 'marketing_content', 'mc1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.chat.write(ANNA, 'marketing_content', 'mc1', 'hi', [])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.chat.read(MGR, 'marketing_content', 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a salesperson tagged on the item itself (owner, 2026-12-31) opens its chat and hears every line, as its people do', async () => {
    const w = chatWorld({ marketingContentItem: [{ ...item, taggedIds: ['u-anna'] }] });
    await w.chat.write(MGR, 'marketing_content', 'mc1', 'Logo is bigger now', []);
    expect(await w.texts(ANNA, 'marketing_content', 'mc1')).toEqual(['Logo is bigger now']);
    expect(w.chatTold().find((n) => n.to === 'u-anna')).toMatchObject({ key: 'record_chat', title: 'Mgr wrote: Sea view launch', link: '/marketing/content?item=mc1#chat' });
  });

  it('a salesperson tagged on it gets the chat (a tag gives the chat and nothing else)', async () => {
    const w = chatWorld({ marketingContentItem: [item] });
    await w.chat.write(MGR, 'marketing_content', 'mc1', '@Anna which unit is this?', ['u-anna']);
    expect(await w.texts(ANNA, 'marketing_content', 'mc1')).toEqual(['@Anna which unit is this?']);
    expect(w.chatTold().find((n) => n.to === 'u-anna')).toMatchObject({ key: 'record_chat', title: 'Mgr tagged you: Sea view launch', link: '/record-chat/marketing_content/mc1#chat' });
  });
});
