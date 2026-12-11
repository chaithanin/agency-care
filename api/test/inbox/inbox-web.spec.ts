import { readFileSync } from 'fs';
import { join } from 'path';
import {
  fillTemplate, findIn, arrives, firstOnOrAfter, listTime, monthWeeks, reminderChoices, replyNotice, respondIoNote, shiftMonth, spaceParams, stateOf, taskFromChat, timeline, withoutTab, wordsOf, STATES, FOLLOW_UPS, STAGES, CONTACTS, RINGS, CHANNEL_NAME,
  INBOX_PAGE,
} from '../../../web/src/utils/inbox';
import { CHANNEL_LABEL, CONTACT_TYPES, FOLLOW_UPS as SERVER_FOLLOW_UPS, INBOX_CHANNELS, LIFECYCLE, RINGS as SERVER_RINGS, SPACES, STATES as SERVER_STATES, spaceOf, waFileKind } from '../../src/inbox/inbox.rules';

/** Unified Inbox (owner, 2026-12-08): what the page works out by itself, and that it is wired in. */
/* eslint-disable @typescript-eslint/no-explicit-any */
const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const bkk = (s: string) => new Date(`${s}+07:00`);
const m = (id: string, at: string, text: string | null = 'x', x: any = {}) => ({ id, direction: 'in', type: 'text', text, sentAt: bkk(at).toISOString(), status: null, by: null, file: null, task: null, ...x }) as any;

describe('the page and the server use the same words', () => {
  it('states, follow-ups, stages and contacts', () => {
    expect(STATES.map((s) => s.key)).toEqual([...SERVER_STATES]);
    expect(FOLLOW_UPS.map((s) => s.key)).toEqual([...SERVER_FOLLOW_UPS]);
    expect(STAGES.map(([k]) => k)).toEqual([...LIFECYCLE]);
    expect(CONTACTS.map(([k]) => k)).toEqual([...CONTACT_TYPES]);
    expect(Object.keys(CHANNEL_NAME)).toEqual([...INBOX_CHANNELS, 'email']);
    expect(INBOX_CHANNELS.filter((c) => !CHANNEL_NAME[c].startsWith(CHANNEL_LABEL[c]))).toEqual([]);
  });
  it('every file the box offers to attach is one WhatsApp takes', () => {
    const accept = /const ACCEPT = '([^']+)'/.exec(web('pages', 'online-sale', 'inbox', 'Composer.tsx'))![1].split(',');
    expect(accept.filter((a) => a.includes('/') && !waFileKind(a))).toEqual([]);
    const voice = /VOICE_TYPES = \[([^\]]+)\]/.exec(web('utils', 'inbox.ts'))![1].split("'").filter((v) => v.startsWith('audio/'));
    expect(voice).toHaveLength(2);
    expect(voice.filter((v) => !waFileKind(v))).toEqual([]);
  });
});

describe('the chat', () => {
  it('a line for each day in Bangkok, and tasks where they were made', () => {
    const rows = timeline([m('1', '2026-12-07T23:50'), m('2', '2026-12-08T00:10')], [{ id: 't', createdAt: bkk('2026-12-07T23:55').toISOString() } as any]);
    expect(rows.map((r) => r.key)).toEqual(['day:2026-12-07', '1', 'task:t', 'day:2026-12-08', '2']);
  });
  it('a file is not also written out as "[image]"', () => {
    const file = (name: string) => ({ kind: 'file', name }) as any;
    expect(wordsOf(m('1', '2026-12-08T10:00', '[image]', { type: 'image', file: file('image-1.jpg') }))).toBe('');
    expect(wordsOf(m('1', '2026-12-08T10:00', '[image] this one', { file: file('image-1.jpg') }))).toBe('this one');
    expect(wordsOf(m('1', '2026-12-08T10:00', '[document] a.pdf The plan', { file: file('a.pdf') }))).toBe('The plan');
    expect(wordsOf(m('1', '2026-12-08T10:00', '[location] Kata', { type: 'location' }))).toBe('[location] Kata');
    expect(wordsOf(m('1', '2026-12-08T10:00', null, { type: 'reaction' }))).toBe('[reaction]');
  });
  it('find, and go to a date or the next day that has something', () => {
    const all = [m('1', '2026-12-01T10:00', 'Sea view'), m('2', '2026-12-05T10:00', 'sea and pool'), m('3', '2026-12-08T10:00', null)];
    expect(findIn(all, ' SEA ')).toEqual(['1', '2']);
    expect(findIn(all, '  ')).toEqual([]);
    expect(firstOnOrAfter(all, '2026-12-02')).toBe('2');
    expect(firstOnOrAfter(all, '2026-12-09')).toBeNull();
  });
  it('whose turn, why the box is closed, and the time beside a name', () => {
    expect(stateOf({ blocked: false, status: 'open', waiting: 'us' }).label).toBe('Waiting on us');
    expect(stateOf({ blocked: true, status: 'resolved', waiting: null }).label).toBe('Blocked');
    const r = (why: any) => ({ can: !why, why, until: null, files: false, templates: false, max: 1 });
    expect(replyNotice(r(null), 'line')).toBeNull();
    expect(replyNotice(r('window'), 'whatsapp')).toContain('approved template');
    expect(replyNotice(r('window'), 'instagram')).toContain('until they write again');
    expect(replyNotice(r('respondio'), 'whatsapp')).toContain('Answer the customer there');
    const now = bkk('2026-12-08T09:00');
    expect([listTime('2026-12-08T01:05:00Z', now), listTime('2026-12-07T16:59:00Z', now), listTime('2026-12-01T05:00:00Z', now), listTime('2025-12-01T05:00:00Z', now)]).toEqual(['08:05', 'Yesterday', '1 Dec', '1 Dec 2025']);
  });
});

describe('chats from respond.io', () => {
  it('a tab that gets them is not called "not connected"', () => {
    expect([arrives({ connected: false, respondIo: true }), arrives({ connected: true, respondIo: false }), arrives({ connected: false, respondIo: false })]).toEqual([true, true, false]);
  });
  it('a channel whose first chat came after the tabs were read is noticed; the sums are not channels', () => {
    const tab = (key: string, x: object = {}) => ({ key, connected: false, respondIo: false, ...x }) as any;
    const tabs = [tab('whatsapp:1', { connected: true }), tab('facebook', { respondIo: true }), tab('instagram')];
    expect(withoutTab(tabs, { all: 9, whatsapp: 3, 'whatsapp:1': 2, 'whatsapp:respondio:5': 1, facebook: 2, instagram: 1, tiktok: 3, line: 0 })).toEqual(['instagram', 'tiktok', 'whatsapp:respondio:5']);
    expect(web('pages', 'online-sale', 'inbox', 'ListView.tsx')).toContain('withoutTab(setup.channels, data.counts.channels)');
  });
  it('the page says when it last read them, and what is still to come', () => {
    expect(respondIoNote(null)).toBeNull();
    expect(respondIoNote({ readAt: '2020-01-02T03:00:00Z', unread: 0 })).toBe('Chats from respond.io arrive every 15 minutes. Last read: 2 Jan 2020.');
    expect(respondIoNote({ readAt: '2020-01-02T03:00:00Z', unread: 2279 })).toContain('Older chats are still coming in: 2,279 contacts to go.');
  });
});

describe('tasks, reminders, templates', () => {
  const chat = { name: 'Ann', channel: 'whatsapp', lastText: 'Is it free?' } as any;
  it('several messages: the first words somebody wrote make the title, all of them the details', () => {
    const t = taskFromChat(chat, [{ from: 'Ann', at: '8 Dec', text: '[image]' }, { from: 'Ann', at: '8 Dec', text: 'The door is broken\nPlease come' }]);
    expect(t.title).toBe('The door is broken');
    expect(t.details).toBe('Ann, 8 Dec:\n[image]\n\nAnn, 8 Dec:\nThe door is broken\nPlease come');
    expect(taskFromChat(chat, [{ from: 'Ann', at: '8 Dec', text: '[image]' }, { from: 'Ann', at: '8 Dec', text: '[video]' }]).title).toBe('Ann: 2 messages');
    expect(taskFromChat(chat, []).title).toBe('Follow up: Ann');
    expect(taskFromChat(chat, Array.from({ length: 50 }, () => ({ from: 'Ann', at: 'x', text: 'y'.repeat(500) }))).details.length).toBeLessThanOrEqual(4000);
  });
  it('quick reminders are always still to come', () => {
    expect(reminderChoices(bkk('2026-12-08T10:00')).map((c) => `${c.label} ${c.date} ${c.time}`)).toEqual([
      'In 1 hour 2026-12-08 11:00', 'Today 17:00 2026-12-08 17:00', 'Tomorrow 09:00 2026-12-09 09:00', 'Monday 09:00 2026-12-14 09:00',
    ]);
    expect(reminderChoices(bkk('2026-12-13T23:30')).map((c) => `${c.label} ${c.date} ${c.time}`)).toEqual(['Tomorrow 09:00 2026-12-14 09:00']); // nothing rings at 00:30
    expect(reminderChoices(bkk('2026-12-14T10:00')).at(-1)!.date).toBe('2026-12-21');
  });
  it('the box and the server agree on when a reminder rings, and that is when the job looks', () => {
    expect(RINGS).toEqual(SERVER_RINGS);
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'task', 'task.service.ts'), 'utf8');
    expect(src).toMatch(/@Cron\('\*\/5 7-21 \* \* \*'[^)]*\)\s+@CatchCron\(\)\s+async taskTimeCron/);
  });
  it('an empty blank stays visible', () => {
    expect(fillTemplate('Hi {{1}}, {{ 2 }}', ['1', '2'], ['Ann', ' '])).toBe('Hi Ann, {{ 2 }}');
  });
});

describe('the calendar', () => {
  it('whole weeks from Monday, with the month inside them', () => {
    const dec = monthWeeks('2026-12');
    expect([dec[0][0], dec.at(-1)![6], dec.length]).toEqual(['2026-11-30', '2027-01-03', 5]);
    expect(monthWeeks('2027-02').flat()).toHaveLength(28); // starts on a Monday, 28 days
    for (const month of ['2026-05', '2026-08', '2028-02']) expect(monthWeeks(month).flat().filter((d) => d.startsWith(month)).length).toBe(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate());
    expect([shiftMonth('2026-12', 1), shiftMonth('2026-01', -1)]).toEqual(['2027-01', '2025-12']);
  });
});

describe('it can be reached, by the right people', () => {
  it('the route has the Online Sale guard, the menu is in Online Sale', () => {
    expect(web('App.tsx')).toContain('<Route path="/online-sale/inbox" element={<OnlineSaleOnly><InboxPage /></OnlineSaleOnly>} />');
    const layout = web('components', 'Layout.tsx');
    const items = layout.slice(layout.indexOf('const onlineSaleItems'), layout.indexOf('const marketingItems'));
    expect(items).toContain("{ to: '/online-sale/inbox', label: 'Unified Inbox'");
  });
  it('the Agency Inbox (2026-12-10): its own route and guard, in the Agency group and on the sales menu', () => {
    expect(web('App.tsx')).toContain('<Route path="/agency-inbox" element={<AgencyInboxOnly><InboxPage key="agency" space="agency" /></AgencyInboxOnly>} />');
    const layout = web('components', 'Layout.tsx');
    expect(layout.slice(layout.indexOf("{ key: 'agencies'"), layout.indexOf("{ key: 'activity'"))).toContain("{ to: '/agency-inbox', label: 'Agency Inbox'");
    expect(layout.slice(layout.indexOf('const salesNav'), layout.indexOf('const staffNav'))).toContain("{ to: '/agency-inbox', label: 'Agency Inbox', icon: <ForumRoundedIcon />, hidden: !seesAgencyInbox(user) }");
  });
  it('the page names its inbox the way the server reads it; the Unified Inbox asks as it always did', () => {
    expect(Object.keys(INBOX_PAGE)).toEqual([...SPACES]);
    for (const space of SPACES) expect(spaceOf(spaceParams(space).space)).toBe(space);
    expect(spaceParams('online')).toEqual({});
    // every view of the page that lists chats says which inbox
    for (const file of ['ListView.tsx', 'PipelineView.tsx', 'FollowUpCalendar.tsx', 'InboxHistoryDialog.tsx', 'AddCardDialog.tsx']) {
      expect([file, web('pages', 'online-sale', 'inbox', file).includes('spaceParams(space)')]).toEqual([file, true]);
    }
  });
  it('a message coming in does not write over a task form that is being filled in', () => {
    expect(web('pages', 'online-sale', 'inbox', 'ChatPane.tsx')).toMatch(/const seed = useMemo\([\s\S]{0,500}\[taskFrom\]\)/);
  });
});
