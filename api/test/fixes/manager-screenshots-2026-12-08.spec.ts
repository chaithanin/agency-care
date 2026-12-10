import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AcquisitionService } from '../../src/acquisition/acquisition.service';
import { bangkokToday } from '../../src/common/day-range';
import { DashboardService } from '../../src/dashboard/dashboard.service';
import {
  SELLER_REPORT_MAX, conversationText, loadSellerReports, newestReport, noteText, shortenReport, visitReportText,
} from '../../src/deals/seller-report';
import { ManagerReportService } from '../../src/manager-report/manager-report.service';
import { MISSED_CALL_STATUSES } from '../../src/manager-report/manager-report.rules';

/**
 * Seven screenshots from the sales manager, 2026-12-08. The two about the type of a report are in
 * test/visit/report-types.spec.ts and test/office-visit/visit-types.spec.ts; the other five are here:
 *
 *   the pipeline card      "please show the seller report here, it need to be visible"
 *   the Dashboard card     "to be not 'lead' we need to write 'Customer'"
 *   Holding Deals          "add holding date, holding date finish, and add how many days is overdue"
 *   Manager Report, Calls  "interactive when we click on the number it need to take us there"
 *   the agency lists       "running numbers of the data from 12345, so we can total in the search"
 */

type Row = Record<string, any>;
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const day = (offset: number) => new Date(Date.parse(bangkokToday()) + offset * 86_400_000);

describe('Holding Deals: when it began, when it ends, how far past that it is', () => {
  const deal = (id: string, over: Row = {}): Row => ({
    id, bookingNo: `BK-${id}`, dealName: null, customerName: id, customerPhone: null, agencyId: null, projectName: null, roomType: null, unit: null,
    building: null, floor: null, sellingPrice: 1, bookingFee: null, quotaCategory: null, bookingDate: day(-40), saleId: null, closerId: null,
    expireDate: null, stageChangedAt: day(-2), createdAt: day(-60), projectId: null, unitIds: [], unitId: null, ...over,
  });
  const run = async (rows: Row[], extra: Row = {}) => {
    const findMany = jest.fn().mockResolvedValue(rows);
    const none = { findMany: async () => [] };
    const db = { booking: { findMany }, agency: none, user: none, project: none, unit: none, leadStatusHistory: none, employee: none, ...extra };
    return { list: await new DashboardService(db as never).holdingList(), findMany };
  };
  const key = (offset: number) => day(offset).toISOString().slice(0, 10);

  it('the finish date gives the days overdue, today, or the days left', async () => {
    const { list } = await run([
      deal('late', { expireDate: day(-5) }), deal('today', { expireDate: day(0) }), deal('later', { expireDate: day(12) }), deal('open'),
    ]);
    const by = Object.fromEntries(list.map((r) => [r.id, r]));
    expect(by.late).toMatchObject({ holdTo: key(-5), state: 'overdue', days: -5 });
    expect(by.today).toMatchObject({ holdTo: key(0), state: 'today', days: 0 });
    expect(by.later).toMatchObject({ holdTo: key(12), days: 12 });
    expect(by.open).toMatchObject({ holdTo: null, state: 'none', days: null });
  });

  it('it began the day it entered the column, from the stage history when there is one', async () => {
    const { list } = await run([deal('a'), deal('b')], {
      leadStatusHistory: { findMany: async () => [{ bookingId: 'a', oldStage: 'proposal', newStage: 'holding_reservation', changedAt: day(-30) }] },
    });
    const by = Object.fromEntries(list.map((r) => [r.id, r]));
    expect(by.a).toMatchObject({ holdFrom: key(-30), daysHeld: 30 });
    expect(by.b).toMatchObject({ holdFrom: key(-2), daysHeld: 2 }); // no history: the deal's own stage date
  });

  it('the most overdue first, then the nearest finish, then the holds with no finish date, oldest first', async () => {
    const { list } = await run([
      deal('open-new', { stageChangedAt: day(-1) }), deal('in-9', { expireDate: day(9) }), deal('late-2', { expireDate: day(-2) }),
      deal('open-old', { stageChangedAt: day(-50) }), deal('late-20', { expireDate: day(-20) }), deal('in-1', { expireDate: day(1) }),
    ]);
    expect(list.map((r) => r.id)).toEqual(['late-20', 'late-2', 'in-1', 'in-9', 'open-old', 'open-new']);
  });

  it('a deleted deal is not on hold, on the card or in its list', async () => {
    const { findMany } = await run([]);
    expect(findMany.mock.calls[0][0].where).toMatchObject({ deletedAt: null });
  });
});

describe('the seller report on a pipeline card', () => {
  const at = (s: string) => new Date(`2026-12-0${s}T03:00:00Z`);
  const db = (over: Row = {}) => ({
    dealFollowUp: { findMany: async () => [] }, customerRecord: { findMany: async () => [] }, conversationLog: { findMany: async () => [] }, ...over,
  }) as never;
  const visit = (over: Row = {}) => ({ visitAt: at('1'), bookingId: null, leadId: 'l1', saleId: 'u1', createdById: 'u0', result: null, note: null, feedback: null, ...over });

  it('is the newest thing the seller wrote, wherever it was written', async () => {
    const out = await loadSellerReports(db({
      dealFollowUp: { findMany: async () => [{ bookingId: 'd1', note: 'Deposit on Friday', byId: 'u2', createdAt: at('4') }] },
      customerRecord: { findMany: async () => [{ customerLeadId: 'l1', data: { note: 'Asked for the floor plan' }, createdById: 'u3', createdAt: at('3') }] },
      conversationLog: { findMany: async () => [{ customerLeadId: 'l2', topic: 'Price', details: 'Wants 5% off', result: 'Sent to manager', authorId: 'u4', createdAt: at('5') }] },
    }), [{ id: 'd1', leadId: 'l1' }, { id: 'd2', leadId: 'l1' }, { id: 'd3', leadId: 'l2' }, { id: 'd4', leadId: null }], [visit({ result: 'Liked the unit' })]);
    expect(out.get('d1')).toMatchObject({ kind: 'follow_up', text: 'Deposit on Friday', byId: 'u2' });
    expect(out.get('d2')).toMatchObject({ kind: 'note', text: 'Asked for the floor plan' }); // the follow-up is the other deal's
    expect(out.get('d3')).toMatchObject({ kind: 'conversation', text: 'Sent to manager · Wants 5% off' });
    expect(out.has('d4')).toBe(false);
  });

  it('a record nobody wrote on is not a report, however new it is', async () => {
    const out = await loadSellerReports(db(), [{ id: 'd1', leadId: 'l1' }], [visit({ visitAt: at('6') }), visit({ note: 'Came with family' })]);
    expect(out.get('d1')).toMatchObject({ kind: 'visit', text: 'Came with family', at: at('1') });
    expect(newestReport([{ kind: 'note', text: '', at: at('9'), byId: null }, null])).toBeNull();
  });

  it('why the deal is still on hold counts too', async () => {
    const out = await loadSellerReports(db(), [{ id: 'd1', leadId: 'l1', holdNote: 'Waiting for the bank', holdNoteAt: at('7'), holdNoteById: 'u5' }], [visit({ note: 'x' })]);
    expect(out.get('d1')).toMatchObject({ kind: 'hold', text: 'Waiting for the bank', byId: 'u5' });
  });

  it('one table that cannot be read leaves the others, and says so', async () => {
    const failed = jest.fn();
    const out = await loadSellerReports(
      db({ customerRecord: { findMany: async () => { throw new Error('timeout'); } } }), [{ id: 'd1', leadId: 'l1' }], [visit({ note: 'Came back' })], failed,
    );
    expect(out.get('d1')?.text).toBe('Came back');
    expect(failed).toHaveBeenCalledWith('timeout');
  });

  it('the words: our result before the note, a logged call by its outcome, a long text cut', () => {
    expect(visitReportText({ result: ' Booked ', note: 'n', feedback: 'f' })).toBe('Booked');
    expect(visitReportText({ result: ' ', note: '', feedback: 'Too far' })).toBe('Too far');
    expect(noteText({ callOutcome: 'No answer', description: 'Try tomorrow' })).toBe('No answer · Try tomorrow');
    expect(noteText(null)).toBe('');
    expect(conversationText({ topic: 'Price' })).toBe('Price');
    expect(shortenReport('a'.repeat(SELLER_REPORT_MAX + 50))).toHaveLength(SELLER_REPORT_MAX);
    expect(shortenReport('short')).toBe('short');
  });

  it('the New Agency pipeline has one as well, and the rows behind it stay off the list', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'a1', agencyName: 'A', contacts: [{ contactDate: at('2'), notes: 'Will sign' }], siteVisits: [{ visitedAt: at('3'), createdAt: at('1'), report: 'Office is ready' }] },
      { id: 'a2', agencyName: 'B', contacts: [], siteVisits: [] },
    ]);
    const rows = await new AcquisitionService({ agencyLead: { findMany } } as never).list({});
    expect(rows[0].latestReport).toMatchObject({ kind: 'visit', text: 'Office is ready' });
    expect(rows[1].latestReport).toBeNull();
    expect(rows[0]).not.toHaveProperty('contacts');
    expect(rows[0]).not.toHaveProperty('siteVisits');
  });
});

describe('Manager Report: a phone figure opens the calls it counted', () => {
  const call = (id: string, over: Row = {}): Row => ({
    id, createdAt: new Date('2026-12-08T03:00:00Z'), startedAt: new Date('2026-12-08T02:00:00Z'), employeeId: 'e1', contactName: null, toNumber: '081',
    fromNumber: null, direction: 'outbound', status: 'completed', durationSec: 60, leadId: null, agencyId: null, campaignId: null, ...over,
  });
  const make = (rows: Row[] = [], total = rows.length) => {
    const findMany = jest.fn().mockResolvedValue(rows);
    const count = jest.fn().mockResolvedValue(total);
    const prisma = {
      callHistory: { findMany, count }, employee: { findMany: async () => [{ id: 'e1', name: 'Phak' }] },
      customerLead: { findMany: async () => [{ id: 'l1', name: 'Ms. Anna' }] }, agency: { findMany: async () => [] },
    };
    return { svc: new ManagerReportService(prisma as never, {} as never, {} as never, {} as never), findMany, count };
  };
  const DAYS = { from: '2026-12-01', to: '2026-12-08' };
  // a manager: the whole company's calls (owner, 2026-12-10 - anybody else reads their own or their team's)
  const BOSS = { id: 'boss', role: 'manager' } as never;

  it('the list and its total read one condition, and each kind has its own', async () => {
    for (const [kind, extra] of [
      ['all', {}], ['outbound', { direction: { not: 'inbound' } }], ['missed', { status: { in: [...MISSED_CALL_STATUSES] } }],
    ] as const) {
      const { svc, findMany, count } = make();
      await svc.callLog(BOSS, { ...DAYS, kind, employeeId: 'e1' });
      const where = count.mock.calls[0][0].where;
      expect(findMany.mock.calls[0][0].where).toEqual(where);
      expect(where).toEqual({ startedAt: expect.anything(), employeeId: 'e1', ...extra });
    }
  });

  it('names who called and whom, and carries the next page', async () => {
    const { svc, findMany } = make([call('c1', { leadId: 'l1' }), call('c2')], 205);
    const out = await svc.callLog(BOSS, { ...DAYS, kind: 'missed', skip: '100' });
    expect(out).toMatchObject({ kind: 'missed', total: 205, skip: 100 });
    expect(out.rows.map((r) => [r.seller, r.contact])).toEqual([['Phak', 'Ms. Anna'], ['Phak', '081']]);
    expect(findMany.mock.calls[0][0]).toMatchObject({ skip: 100, take: 100 });
  });

  it('refuses a kind it does not know, and reads a bad page number as the first page', async () => {
    const { svc, findMany } = make();
    await expect(svc.callLog(BOSS, { ...DAYS, kind: 'constructor' })).rejects.toThrow(/all, outbound or missed/);
    await svc.callLog(BOSS, { ...DAYS, skip: '-5' });
    await svc.callLog(BOSS, { ...DAYS, skip: 'abc' });
    expect(findMany.mock.calls.map((c) => c[0].skip)).toEqual([0, 0]);
  });
});

describe('the words and the numbers on the pages', () => {
  it('the Dashboard card says Customer', () => {
    const src = WEB('pages', 'DashboardPage.tsx');
    expect(src).toContain('>New Customer Registered<');
    expect(src).not.toContain('>New Lead Registered<');
    expect(src).not.toContain('No new leads in this range');
  });

  it('every agency list numbers its rows', () => {
    for (const page of [
      'AgenciesPage', 'FocusListPage', 'AgencyAcquisitionPage', 'AgencyScorePage', 'AgencySalesPage', 'MangoCommissionPage', 'SalesAgencyListPage',
    ]) {
      const src = WEB('pages', `${page}.tsx`);
      expect([page, /from '\.\.\/components\/RowNo'/.test(src)]).toEqual([page, true]);
    }
  });
});
