import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { PerformanceWeekService, WEEK_FIGURES, noteText } from '../../src/home/performance-week.service';
import { WEEK_FIGURES as CARD, weekFigureOf } from '../../../web/src/utils/weekFigures';

/**
 * "Please fix this in agency care system to be able to click and see data" (owner, 2026-12-07, with a
 * screenshot of "Your Performance This Week": General Note 53, Activity 0, New Customer 84, Deal 0,
 * Task 6 - five numbers, none of which opened).
 *
 * What is held down here: the list is the figure (one `where` for both), a list never shows somebody
 * records the customer and deal pages would refuse them, and Deal counts the deals on the board.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const at = new Date('2026-12-07T03:00:00Z');

/** A database that answers with one row everywhere and remembers what it was asked. */
function fakeDb(over: Record<string, unknown> = {}) {
  const asked: Record<string, { count?: any; findMany?: any }> = {};
  const table = (name: string, rows: unknown[], total = rows.length) => ({
    count: jest.fn(async (a: any) => { (asked[name] ??= {}).count = a.where; return total; }),
    findMany: jest.fn(async (a: any) => { (asked[name] ??= {}).findMany = a; return rows; }),
  });
  const db = {
    employee: {
      findFirst: jest.fn(async () => ({ id: 'emp1' })),
      findMany: jest.fn(async () => [{ id: 'emp1', name: 'Anna' }]),
    },
    user: { findMany: jest.fn(async () => [{ id: 'u1', name: 'Anna' }]) },
    // the deal sight's own read (common/customer-sight.ts): no team led
    team: { findMany: jest.fn(async () => []) },
    customerRecord: table('customerRecord', [{ id: 'r1', customerLeadId: 'l1', data: { note: ' Wants a sea view ' }, createdById: 'u1', createdAt: at }], 53),
    customerLead: table('customerLead', [{
      id: 'l1', name: 'Test Customer', leadType: 'walk_in', onlineChannel: null, agencyName: null,
      interestedProjects: ['Love It'], ownerIds: ['emp1'], createdAt: at,
    }], 84),
    booking: table('booking', [{
      id: 'd1', bookingNo: 'BK-1', dealName: null, customerName: 'Test Customer', status: 'first_follow_up',
      projectName: 'Love It', interestedProjects: [], unit: null, saleId: 'u1', createdAt: at,
    }], 7),
    dealStage: { findMany: jest.fn(async () => [{ key: 'first_follow_up', label: '1st Follow Up' }]) },
    visitReport: table('visitReport', [{
      id: 'v1', summary: 'Left the new price list', createdAt: at, visitPlanId: 'p1',
      visitPlan: { workflowTemplate: 'routine_visit', agency: { name: 'Test Agency' } },
    }]),
    task: table('task', [{ id: 't1', title: 'Send the contract', status: 'in_progress', customerName: null, updatedAt: at, agency: { name: 'Test Agency' } }], 6),
    ...over,
  };
  return { svc: new PerformanceWeekService(db as never), db, asked };
}

const manager = { id: 'm1', role: 'manager', activeRole: 'manager' } as never;
const seller = { id: 'u1', role: 'sales', activeRole: 'sales' } as never;
const TABLE: Record<string, string> = { conversation: 'customerRecord', activity: 'visitReport', newCustomer: 'customerLead', deal: 'booking', task: 'task' };

/** The window starts "now", so two calls differ by milliseconds: compare everything else. */
const withoutClock = (w: any) => JSON.parse(JSON.stringify(w, (k, v) => (k === 'gte' ? 'since' : v)));

beforeEach(() => { jest.useFakeTimers({ now: new Date('2026-12-07T09:00:00Z') }); });
afterEach(() => { jest.useRealTimers(); });

describe('the list is the figure', () => {
  it.each(WEEK_FIGURES)('%s: the card, the title and the rows read the same where', async (figure) => {
    for (const who of [manager, seller]) {
      const card = fakeDb(); const list = fakeDb();
      const counts = await card.svc.counts(who);
      const answer = await list.svc.rows(who, figure);
      expect(answer.total).toBe(counts[figure]);
      const asked = list.asked[TABLE[figure]];
      expect(withoutClock(asked.count)).toEqual(withoutClock(card.asked[TABLE[figure]].count));
      expect(withoutClock(asked.findMany.where)).toEqual(withoutClock(asked.count));
    }
  });

  it('a week is the last 7 days', async () => {
    const { svc, asked } = fakeDb();
    await svc.counts(manager);
    expect(asked.customerLead.count.createdAt.gte).toEqual(new Date('2026-11-30T09:00:00Z'));
  });

  it('an unknown figure is refused, not answered with some other list', async () => {
    await expect(fakeDb().svc.rows(manager, 'salary')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('whose records', () => {
  it('managers and admins: everyone\'s notes, customers and deals', async () => {
    for (const role of ['manager', 'admin', 'super_admin']) {
      const { svc, asked } = fakeDb();
      await svc.counts({ id: 'm1', role, activeRole: 'sales' } as never); // the role switcher does not shrink it
      expect(asked.customerRecord.count).not.toHaveProperty('createdById');
      expect(asked.customerLead.count).not.toHaveProperty('OR');
      expect(asked.booking.count).not.toHaveProperty('OR');
      expect(asked.booking.count).not.toHaveProperty('AND');
    }
  });

  it.each(['sales', 'closer', 'staff', 'read_only', 'agency_user', 'hr', 'marketing'])('%s: only their own', async (role) => {
    const { svc, asked } = fakeDb();
    await svc.counts({ id: 'u1', role, activeRole: role } as never);
    expect(asked.customerRecord.count.createdById).toBe('u1');
    expect(asked.customerLead.count.OR).toEqual([{ ownerIds: { has: 'emp1' } }, { closerIds: { has: 'emp1' } }]);
    // the deals board's rule since 2026-12-10 (deals/deal-sight.ts): the deals they are on, and those of
    // the customers in their sight - in an AND, so nothing beside it can widen it
    expect(asked.booking.count.AND[0].OR).toEqual(expect.arrayContaining([
      { saleId: { in: ['u1'] } }, { closerId: { in: ['u1'] } }, { createdById: { in: ['u1'] } },
    ]));
  });

  it('a login with no employee record gets no customers, tasks or reports rather than all of them', async () => {
    const { svc, asked } = fakeDb({ employee: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) } });
    await svc.counts(seller);
    expect(asked.customerLead.count.OR).toEqual([{ ownerIds: { has: '__none__' } }, { closerIds: { has: '__none__' } }]);
    expect(asked.visitReport.count.visitPlan).toEqual({ employeeId: '__none__' });
    expect(asked.task.count.OR).toEqual([{ assignedToId: '__none__' }, { assigneeIds: { has: '__none__' } }]);
  });

  it('activity and tasks are the reader\'s own for everybody, and the answer says so', async () => {
    expect((await fakeDb().svc.rows(manager, 'task')).everyone).toBe(false);
    expect((await fakeDb().svc.rows(manager, 'activity')).everyone).toBe(false);
    expect((await fakeDb().svc.rows(manager, 'newCustomer')).everyone).toBe(true);
    expect((await fakeDb().svc.rows(seller, 'newCustomer')).everyone).toBe(false);
  });
});

describe('Deal counts the deals on the board', () => {
  it('not the old per-customer Deal tab, which left the figure at 0', async () => {
    const { svc, db, asked } = fakeDb();
    expect((await svc.counts(manager)).deal).toBe(7);
    expect(db.customerRecord.count).toHaveBeenCalledTimes(1); // the notes, nothing else
    expect(asked.booking.count).toMatchObject({ deletedAt: null, dataScope: { not: 'legacy' } });
  });
});

describe('every row says what it is and opens its record', () => {
  const only = async (figure: string, who = manager) => (await fakeDb().svc.rows(who, figure)).rows[0];

  it('a note: the customer, the words, the writer', async () => {
    expect(await only('conversation')).toEqual({
      id: 'r1', title: 'Test Customer', detail: 'Wants a sea view', who: 'Anna', at, link: '/customers/l1?tab=General%20Note',
    });
  });
  it('a new customer', async () => {
    expect(await only('newCustomer')).toMatchObject({ title: 'Test Customer', detail: 'Walk in · Love It', who: 'Anna', link: '/customers/l1' });
  });
  it('a deal: its stage by the name on the board', async () => {
    expect(await only('deal')).toMatchObject({ title: 'Test Customer', detail: '1st Follow Up · Love It', who: 'Anna', link: '/deals?open=d1' });
  });
  it('an activity and a task', async () => {
    expect(await only('activity')).toMatchObject({ title: 'Test Agency', link: '/visits/p1' });
    expect((await only('activity')).detail).toContain('Left the new price list');
    expect(await only('task')).toMatchObject({ title: 'Send the contract', detail: 'In progress · Test Agency', link: '/management/tasks/t1' });
  });
  it('their own list does not repeat their own name on every row', async () => {
    expect((await only('newCustomer', seller)).who).toBe('');
  });
  it('a note whose customer is gone is still listed, without a link that would fail', async () => {
    const { svc } = fakeDb({ customerLead: { count: jest.fn(), findMany: jest.fn(async () => []) } });
    expect((await svc.rows(manager, 'conversation')).rows[0]).toMatchObject({ title: 'Customer no longer in the system', link: null });
  });
  it('a logged conversation with no note still reads as something', () => {
    expect(noteText({ description: 'Asked for the price list' })).toBe('Asked for the price list');
    expect(noteText({ conversationType: 'Call', qualification: 'Still Interest' })).toBe('Call · Still Interest');
    expect(noteText(null)).toBe('');
  });
});

describe('the card', () => {
  const PAGE = WEB('pages', 'HomePage.tsx');
  const DIALOG = WEB('components', 'home', 'WeekFigureDialog.tsx');

  it('asks for exactly the figures the server answers', () => {
    expect(Object.keys(CARD).sort()).toEqual([...WEEK_FIGURES].sort());
    for (const f of WEEK_FIGURES) expect(PAGE).toContain(`{ key: '${f}', icon:`);
  });
  it('every row opens its list, a 0 included', () => {
    expect(PAGE).toContain('<DrillDown key={key} onClick={() => openWeek(key)}');
    expect(PAGE).toContain('<WeekFigureDialog figure={weekFigure} onClose={closeWeek} />');
  });
  it('the open list is in the address, added as an entry, so Back returns to it', () => {
    expect(PAGE).toContain("next.set('week', f); setParams(next, { state: { weekOpened: true } });");
    expect(weekFigureOf('deal')).toBe('deal');
    for (const bad of [null, '', 'salary', 'toString', '__proto__']) expect(weekFigureOf(bad)).toBeNull();
  });
  it('rows are links, and a failed load says so instead of showing an empty list', () => {
    expect(DIALOG).toContain('<ListItemButton component={RouterLink} to={r.link}>');
    expect(DIALOG).toContain('<LoadError');
  });
});
