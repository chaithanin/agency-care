import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ROLES_KEY } from '../../src/auth/guards';
import { feedWhere } from '../../src/meetings/meeting-feed.rules';
import { MeetingFeedController } from '../../src/meetings/meeting-feed.controller';
import { MeetingFeedService } from '../../src/meetings/meeting-feed.service';
import { meetingWhere } from '../../src/meetings/meeting-search';
import { MeetingsModule } from '../../src/meetings/meetings.module';
import { MeetingsController } from '../../src/meetings/meetings.controller';
import { Row, matches, table } from './where';

/**
 * The Meetings side of Company News (owner, 2026-12-08: "add button that we can search and see meetings
 * also, if we click we can see feeds of our meetings of sales").
 */
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const EMPLOYEES = [
  { id: 'e-boss', userId: 'u-boss', name: 'Boss', position: 'manager', photoUrl: null, isActive: true },
  { id: 'e-ann', userId: 'u-ann', name: 'Ann', position: 'sales', photoUrl: 'ann.jpg', isActive: true },
  { id: 'e-ben', userId: 'u-ben', name: 'Ben', position: 'sales', photoUrl: null, user: { photoUrl: 'ben.jpg' }, isActive: true },
  { id: 'e-lead', userId: 'u-lead', name: 'Lead', position: 'closer', photoUrl: null, isActive: true },
  { id: 'e-asm', userId: 'u-asm', name: 'Asm', position: 'agency_support_manager', photoUrl: null, isActive: true },
];
const meeting = (id: string, date: string, who: string[], m: Row = {}): Row => ({
  id, title: id, type: 'weekly', meetingDate: d(date), startTime: '09:30', agenda: null, minutes: null, attendeeIds: who,
  deletedAt: null, createdAt: d(date), agendaItems: [], actionItems: [], ...m,
});
const MEETINGS = [
  meeting('old', '2026-11-30', ['e-ann', 'e-boss'], { minutes: 'Agreed on the new price list' }),
  meeting('new', '2026-12-07', ['e-ann', 'e-gone'], {
    agendaItems: [{ id: 'a1', text: 'Samui launch', topic: 'other', addedById: 'u-ben', agencyId: 'ag1', deletedAt: null, createdAt: d('2026-12-06') }],
    actionItems: [{ id: 'i1', text: 'Print flyers', responsibleId: 'e-ben', dueDate: d('2026-12-10'), taskId: 't-private', deletedAt: null, sortOrder: 0, createdAt: d('2026-12-07') }],
  }),
  meeting('managers-only', '2026-12-05', ['e-boss'], { type: 'other', minutes: 'Salaries and flyers' }),
  meeting('morning', '2026-12-07', ['e-ben'], { type: 'morning', startTime: '08:00' }),
  meeting('deleted', '2026-12-08', ['e-ann', 'e-boss'], { deletedAt: d('2026-12-08') }),
];

function world() {
  const filesAsked: string[][] = [];
  const prisma = {
    employee: table(EMPLOYEES),
    user: table(EMPLOYEES.map((e) => ({ id: e.userId, name: e.name, photoUrl: null }))),
    meeting: table(MEETINGS),
    agency: table([{ id: 'ag1', name: 'Coral Homes' }]),
  };
  const attachments = {
    filesFor: async (_kind: string, ids: string[]) => {
      filesAsked.push(ids);
      return new Map(ids.includes('new') ? [['new', [{ id: 'f1', name: 'plan.pdf', size: 3, contentType: 'application/pdf', path: 'secret/path', uploadedById: 'u-x' }]]] : []);
    },
  };
  return { prisma, filesAsked, svc: new MeetingFeedService(prisma as never, attachments as never) };
}
const user = (id: string, role: string) => ({ id, role, activeRole: role }) as never;
const ids = (r: { rows: Row[] }) => r.rows.map((x) => x.id);

describe('whose meetings the feed shows', () => {
  it('management: every one, newest first by day and hour', async () => {
    const { svc } = world();
    for (const who of [user('u-boss', 'manager'), user('u-x', 'admin'), user('u-y', 'super_admin'), user('u-asm', 'sales')]) {
      const r = await svc.feed(who, {});
      expect([r.everyMeeting, r.total, ids(r)]).toEqual([true, 4, ['new', 'morning', 'managers-only', 'old']]);
    }
  });

  it('anybody else: only those they attend - a team leader too', async () => {
    const { svc } = world();
    expect(await svc.feed(user('u-ann', 'sales'), {})).toMatchObject({ everyMeeting: false, total: 2 });
    expect(ids(await svc.feed(user('u-ann', 'sales'), {}))).toEqual(['new', 'old']);
    expect(ids(await svc.feed(user('u-ben', 'sales'), {}))).toEqual(['morning']);
    expect(await svc.feed(user('u-lead', 'closer'), {})).toMatchObject({ total: 0, rows: [] });
  });

  it('a search, a date or a type asks inside that, never around it', async () => {
    const { svc, filesAsked } = world();
    const ann = user('u-ann', 'sales');
    // "flyers" is in a meeting of the managers too
    expect(ids(await svc.feed(user('u-boss', 'manager'), { search: 'flyers' }))).toEqual(['new', 'managers-only']);
    filesAsked.length = 0;
    expect(await svc.feed(ann, { search: 'flyers' })).toMatchObject({ total: 1, rows: [{ id: 'new' }] });
    expect(await svc.feed(ann, { search: 'salaries' })).toMatchObject({ total: 0, rows: [] });
    expect((await svc.feed(ann, { from: '2026-12-05', to: '2026-12-05' })).total).toBe(0);
    expect((await svc.feed(ann, { type: 'other' })).total).toBe(0);
    expect(filesAsked.flat()).toEqual(['new']);
  });

  it('a login with no staff record gets none; an agency\'s own login is refused', async () => {
    const { svc } = world();
    expect(await svc.feed(user('u-nobody', 'sales'), {})).toMatchObject({ total: 0, rows: [] });
    expect(MEETINGS.filter((m) => matches(m, feedWhere({ all: false, employeeId: null })))).toEqual([]);
    await expect(svc.feed(user('u-ag', 'agency_user'), {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('is decided from the token: nothing in the question widens it', async () => {
    const { svc } = world();
    expect((await svc.feed(user('u-ann', 'sales'), { everyMeeting: 'true', all: 'true', employeeId: 'e-boss' } as never)).total).toBe(2);
    expect(Reflect.getMetadata(ROLES_KEY, MeetingFeedController.prototype.feed)).toBeUndefined();
  });
});

describe('what a meeting on the feed holds', () => {
  it('people with faces, topics, who does what by when, files', async () => {
    const [m] = (await world().svc.feed(user('u-ann', 'sales'), {})).rows;
    expect(m).toMatchObject({
      title: 'new', typeLabel: 'Weekly meeting', meetingDate: '2026-12-07', startTime: '09:30',
      attendees: [{ id: 'e-ann', name: 'Ann', photoUrl: 'ann.jpg' }, { id: 'e-gone', name: 'Former staff member' }],
      topics: [{ text: 'Samui launch', agencyName: 'Coral Homes', byName: 'Ben' }],
      actionItems: [{ text: 'Print flyers', dueDate: '2026-12-10', responsible: { name: 'Ben', photoUrl: 'ben.jpg' } }],
    });
    // what opens a file, and nothing of where it is kept
    expect(m.files).toEqual([{ id: 'f1', name: 'plan.pdf', size: 3, contentType: 'application/pdf' }]);
  });

  it('says nothing of the task an action item became: it may be private', async () => {
    expect(JSON.stringify(await world().svc.feed(user('u-ann', 'sales'), {}))).not.toContain('t-private');
  });

  it('pages, and the total is of them all', async () => {
    const { svc } = world();
    const boss = user('u-boss', 'manager');
    const r = await svc.feed(boss, { pageSize: '3', page: '1' });
    expect([r.total, ids(r)]).toEqual([4, ['old']]);
    await expect(svc.feed(boss, { type: 'party' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('finding a meeting', () => {
  const found = async (q: Row) => {
    const where = await meetingWhere(world().prisma as never, q);
    return MEETINGS.filter((m) => matches(m, where as Row)).map((m) => m.id);
  };

  it('every word, anywhere in it: people, topics, agencies, decisions, action items, type', async () => {
    expect(await found({ search: 'PRICE' })).toEqual(['old']);
    expect(await found({ search: 'coral' })).toEqual(['new']);
    expect(await found({ search: 'samui ann flyers' })).toEqual(['new']);
    expect(await found({ search: 'samui salaries' })).toEqual([]);
    expect(await found({ search: 'morning' })).toEqual(['morning']);
    // Ben was not there; he brought a topic and has something to do
    expect(await found({ search: 'ben weekly' })).toEqual(['new']);
  });

  it('by the day it was held, both ends included', async () => {
    expect(await found({ from: '2026-12-05', to: '2026-12-07' })).toEqual(['new', 'managers-only', 'morning']);
    expect(await found({ to: '2026-11-30' })).toEqual(['old']);
    expect(await found({})).not.toContain('deleted');
    await expect(found({ from: '2026-12-08', to: '2026-12-01' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('wired', () => {
  it('the feed is asked before ":id" can take its name for a meeting', () => {
    expect(Reflect.getMetadata('controllers', MeetingsModule)).toEqual([MeetingFeedController, MeetingsController]);
  });

  it('Company News has the switch beside its title, and a meeting opens', () => {
    const read = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');
    const page = read('pages', 'NewsFeedPage.tsx');
    expect(page).toContain('<MeetingFeed />');
    expect(page).toMatch(/<ToggleButton value="meetings"/);
    expect(read('components', 'news', 'MeetingFeed.tsx')).toContain('/management/meetings/${m.id}');
  });
});
