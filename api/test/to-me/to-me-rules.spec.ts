import { readFileSync } from 'fs';
import { join } from 'path';
import {
  noticeKind, noteOf, newestFirst, redCount, senderOf, NOTE_TYPES, NOTE_WHERE, TASK_REMINDER_TITLE, type ToMeItem,
} from '../../src/to-me/to-me.rules';

/**
 * To me (owner, 2027-01-02): "see place and check where the other profile mentions me or tag me or
 * make request or waiting for my approval ... or comment something under your comment", red until
 * it is dealt with. These are the notes half: which bell notices are "to me", as what, and who sent
 * them, read from the wording each sender writes.
 */
const n = (type: string, title: string, body: string | null = null) => ({ type, title, body });

describe('which bell notices are "to me", and as what', () => {
  it('an @ on a management task asks for your answer: a mention from that person', () => {
    const x = n('task_mention', '📣 Pook Saelim needs your answer on a task', 'Sea view post — @Freya can you check');
    expect(noticeKind(x)).toBe('mention');
    expect(senderOf(x)).toBe('Pook Saelim');
  });

  it('a record chat: asked for your answer is a request, tagged is a mention, a line where you wrote is a reply', () => {
    expect(noticeKind(n('record_chat', 'Thom needs your answer: Onboarding Marina Realty'))).toBe('request');
    expect(noticeKind(n('record_chat', 'Thom tagged you: Visit to Marina Realty'))).toBe('mention');
    expect(noticeKind(n('record_chat', 'Thom wrote: Visit to Marina Realty'))).toBe('reply');
    expect(senderOf(n('record_chat', 'Bee Chai wrote: A task: wrote: twice'))).toBe('Bee Chai');
  });

  it('a comment on a task you are in is a reply; a person reminding you is a request; the clock is not a person', () => {
    expect(noticeKind(n('task_comment', '💬 Comment on a task', 'Call back — done'))).toBe('reply');
    expect(noticeKind(n('task_remind', TASK_REMINDER_TITLE, 'Call back — please'))).toBe('request');
    // NEGATIVE: the time set on a task, and meeting reminders, are the same type and nobody sent them
    expect(noticeKind(n('task_remind', '⏰ It is 10:00 — Call back', 'The time set on this task has come.'))).toBeNull();
    expect(noticeKind(n('task_remind', '📅 Meeting in 15 minutes'))).toBeNull();
  });

  it('tags: a Content Planner item, a document, a meeting, a workflow', () => {
    expect(noticeKind(n('marketing', 'Freya tagged you: New year post', 'Content item · Draft'))).toBe('tag');
    expect(senderOf(n('marketing', 'Freya tagged you: New year post'))).toBe('Freya');
    expect(noticeKind(n('document_tagged', '📄 Aom tagged you on a document', 'Price list 2027'))).toBe('tag');
    expect(noticeKind(n('document_tagged', '📄 Aom asks you to acknowledge a document', 'Rules'))).toBe('request');
    expect(senderOf(n('document_tagged', '📄 Aom asks you to acknowledge a document'))).toBe('Aom');
    expect(noticeKind(n('meeting_tagged', '📅 Jason put you on a meeting', 'Weekly — Mon 10:00'))).toBe('tag');
    expect(senderOf(n('meeting_tagged', '📅 Jason put you on a meeting'))).toBe('Jason');
    expect(noticeKind(n('workflow_tagged', 'You were tagged on workflow "Launch"'))).toBe('tag');
    expect(senderOf(n('workflow_tagged', 'You were tagged on workflow "Launch"'))).toBeNull();
  });

  it('a comment on your activity, or a reply where you commented: a reply, from the name the body starts with', () => {
    const x = n('feed_comment', 'New reply on an activity you commented on', 'Irin Dee: agreed, see you there');
    expect(noticeKind(x)).toBe('reply');
    expect(senderOf(x)).toBe('Irin Dee');
  });

  it('NEGATIVE: notices nobody turned to you with are not "to me"', () => {
    // a Content Planner approval note and a due reminder are `marketing` too; approvals come live
    expect(noticeKind(n('marketing', 'Waiting for your approval: New year post'))).toBeNull();
    expect(noticeKind(n('marketing', 'Content duties overdue'))).toBeNull();
    // the clock's acknowledge reminder is `document_tagged` too
    expect(noticeKind(n('document_tagged', 'Please acknowledge: Rules'))).toBeNull();
    for (const t of ['visit_reminder', 'task_assigned', 'approval', 'deal_stage', 'employee_chat', 'announcement', 'org_summary']) {
      expect(noticeKind(n(t, 'Anything'))).toBeNull();
    }
    expect(noticeKind(n('record_chat', 'A record chat title with no verb'))).toBeNull();
  });

  it('"Somebody" and "Someone" are not people to show', () => {
    expect(senderOf(n('task_mention', '📣 Somebody needs your answer on a task'))).toBeNull();
    expect(senderOf(n('feed_comment', 'New comment on your activity', 'Someone: hi'))).toBeNull();
    expect(senderOf(n('meeting_tagged', '📅 Somebody put you on a meeting'))).toBeNull();
  });
});

describe('a note in the list', () => {
  const row = { id: 'n1', type: 'record_chat', title: 'Thom tagged you: Visit', body: 'see the photos', read: false, link: '/visits/v1#chat', createdAt: new Date('2027-01-02T03:00:00Z') };

  it('is red until it is opened, opens where the notice opens, and marks that bell row read', () => {
    expect(noteOf(row)).toEqual({
      id: 'n:n1', kind: 'mention', from: 'Bell', title: 'Thom tagged you: Visit', body: 'see the photos',
      who: { name: 'Thom' }, at: '2027-01-02T03:00:00.000Z', link: '/visits/v1#chat', pending: true, noticeId: 'n1',
    });
    expect(noteOf({ ...row, read: true })!.pending).toBe(false);
    expect(noteOf({ ...row, type: 'visit_reminder' })).toBeNull();
  });

  it('the red count is what waits plus the notes not opened; newest first', () => {
    const it = (id: string, at: string, pending: boolean): ToMeItem => ({ id, kind: 'reply', from: 'Bell', title: id, body: null, who: null, at, link: null, pending });
    expect(redCount([it('w1', '2027-01-01', true), it('w2', '2027-01-01', true)], [it('a', '2027-01-02', true), it('b', '2027-01-03', false)])).toBe(3);
    expect(newestFirst([it('a', '2027-01-01T01:00:00Z', true), it('b', '2027-01-02T01:00:00Z', true)]).map((x) => x.id)).toEqual(['b', 'a']);
  });

  it('the database filter lets through every type noticeKind can name', () => {
    const inList = (NOTE_WHERE.OR[0].type as { in: string[] }).in;
    const named = new Set([...inList, ...NOTE_WHERE.OR.slice(1).map((o) => o.type as string)]);
    expect([...named].sort()).toEqual([...NOTE_TYPES].sort());
  });
});

/**
 * The names are read out of the words the senders write. If a sender's wording changes, the notice
 * stops being "to me" without anyone noticing — so the wording is pinned at the source here.
 */
describe('the senders still write the words To me reads', () => {
  const src = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

  it('management task @mentions and comments', () => {
    const s = src('management', 'management.service.ts');
    expect(s).toContain("createInAppFor('task_mention', userId, `📣 ${user.name ?? 'Somebody'} needs your answer on a task`");
    expect(s).toContain("const title = opts.reminder ? '⏰ Reminder on a task' : '💬 Comment on a task';");
    expect(s).toContain("opts.reminder ? 'task_remind' : 'task_comment', link)");
  });

  it('record chats', () => {
    const s = src('record-chat', 'record-chat.service.ts');
    expect(s).toContain('`${who} needs your answer: ${rec.title}` : named ? `${who} tagged you: ${rec.title}` : `${who} wrote: ${rec.title}`');
    expect(s).toContain("preview(text), 'record_chat', `${place.link}#chat`");
  });

  it('Content Planner tags, documents, meetings, the Home feed', () => {
    expect(src('marketing-content', 'marketing-content.service.ts')).toContain('`${who} tagged you: ${row.title}`');
    const d = src('company-documents', 'company-documents.service.ts');
    expect(d).toContain('`📄 ${by} asks you to acknowledge a document` : `📄 ${by} tagged you on a document`');
    expect(src('meetings', 'meetings.service.ts')).toContain("'meeting_tagged', p.userId, `📅 ${user.name ?? 'Somebody'} put you on a meeting`");
    const h = src('home', 'home.service.ts');
    expect(h.match(/`\$\{user\.name \?\? 'Someone'\}: \$\{text\.slice\(0, 140\)\}`,\s*'feed_comment'/g)).toHaveLength(2);
  });
});
