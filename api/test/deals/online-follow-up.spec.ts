import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import {
  CHECKLIST, NO_TICKS, PLAN_ACTION, REPORT_KEY, answered, dayOfPlan, inPlan, keepReport, locationOf, needsAppointmentAt,
  planDays, planFollowUpAt, planNextDay, planStartOf, reportAskOf, reportLine, reportOf, reportProblems, shiftDay, storedReport,
  ticksOf, ticksSoFar, withoutReport, type ReportAsk,
} from '../../src/deals/online-follow-up.rules';
import { startPlans } from '../../src/deals/online-follow-up.plans';
import { OnlineFollowUpService } from '../../src/deals/online-follow-up.service';
import { describeDealEvent } from '../../src/deals/deal-activity.rules';
import { blankReport, reportBody, reportMissing, type OnlinePlanView } from '../../../web/src/utils/followUpReport';

/**
 * The online customer's follow-up (owner, 2026-12-09, 53.jpg): 3 days in a row from the day the deal
 * gets its seller, three things to do, an appointment for Pattaya and Bangkok, and a report that needs
 * the customer's location and nationality.
 */

// 10:30 Bangkok, Friday 11 Dec 2026
const NOW = new Date('2026-12-11T03:30:00.000Z');
const TODAY = '2026-12-11';
const TH = (...codes: number[]) => String.fromCharCode(...codes);
const PATTAYA_TH = TH(0x0e1e, 0x0e31, 0x0e17, 0x0e22, 0x0e32);
const BANGKOK_TH = TH(0x0e01, 0x0e23, 0x0e38, 0x0e07, 0x0e40, 0x0e17, 0x0e1e);

describe('the 3-day plan', () => {
  it('runs the day the seller is given and the next two', () => {
    expect(inPlan('2026-12-10', TODAY)).toBe(true);
    expect(inPlan('2026-12-09', TODAY)).toBe(true);
    expect(inPlan('2026-12-08', TODAY)).toBe(false);
    expect(inPlan('2026-12-12', TODAY)).toBe(false);
    expect(inPlan(null, TODAY)).toBe(false);
    expect(dayOfPlan('2026-12-10', TODAY)).toBe(2);
    expect(dayOfPlan('2026-12-30', '2027-01-01')).toBe(3);
  });

  it('a day is done when a report is written on it; one gone by without is missed', () => {
    expect(planDays('2026-12-10', TODAY, ['2026-12-10'])).toEqual([
      { day: 1, date: '2026-12-10', state: 'done' },
      { day: 2, date: '2026-12-11', state: 'due' },
      { day: 3, date: '2026-12-12', state: 'upcoming' },
    ]);
    expect(planDays('2026-12-09', TODAY, ['2026-12-11']).map((d) => d.state)).toEqual(['missed', 'missed', 'done']);
  });

  it('while a day is to come, the next follow-up is tomorrow; on day 3 it is free', () => {
    expect(planNextDay('2026-12-11', TODAY)).toBe('2026-12-12');
    expect(planNextDay('2026-12-10', TODAY)).toBe('2026-12-12');
    expect(planNextDay('2026-12-09', TODAY)).toBeNull();
    expect(planNextDay(null, TODAY)).toBeNull();
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('moves the Next follow-up to day 1, never before 09:00, and leaves one already on day 1', () => {
    expect(planFollowUpAt(null, NOW)?.toISOString()).toBe('2026-12-11T03:30:00.000Z');
    expect(planFollowUpAt(new Date('2026-12-20T03:00:00.000Z'), NOW)?.toISOString()).toBe('2026-12-11T03:30:00.000Z');
    expect(planFollowUpAt(new Date('2026-12-01T03:00:00.000Z'), NOW)?.toISOString()).toBe('2026-12-11T03:30:00.000Z');
    expect(planFollowUpAt(new Date('2026-12-11T09:00:00.000Z'), NOW)).toBeNull();
    // 06:00 Bangkok: 09:00 the same day, so the task's calendar day is day 1
    expect(planFollowUpAt(null, new Date('2026-12-10T23:00:00.000Z'))?.toISOString()).toBe('2026-12-11T02:00:00.000Z');
  });

  it('a History row is read back as its start; any other row is not a plan', () => {
    expect(planStartOf({ action: PLAN_ACTION, start: '2026-12-10', sellerId: 'u1' })).toEqual({ start: '2026-12-10', sellerId: 'u1' });
    expect(planStartOf({ action: 'add_task', start: '2026-12-10' })).toBeNull();
    expect(planStartOf({ action: PLAN_ACTION, start: 'soon' })).toBeNull();
  });
});

describe('the three ticks', () => {
  it('are the three things the owner named', () => {
    expect(CHECKLIST.map((c) => c.label)).toEqual(['Photos / videos sent', 'Appointment set', 'Investment benefits explained']);
  });
  it('only true is a tick, and a tick on any report of the plan counts', () => {
    expect(ticksOf({ photosVideos: 'yes', appointmentSet: true })).toEqual({ ...NO_TICKS, appointmentSet: true });
    expect(ticksSoFar([{ photosVideos: true }, { benefitsExplained: true }, null])).toEqual({ photosVideos: true, appointmentSet: false, benefitsExplained: true });
  });
  it('a note carries them for one deal; a client can never write them; editing the words keeps them', () => {
    const stored = { note: 'old', [REPORT_KEY]: { dealId: 'd1', photosVideos: true } };
    expect(reportOf(stored, 'd1')).toMatchObject({ photosVideos: true });
    expect(reportOf(stored, 'd2')).toBeNull();
    expect(withoutReport({ note: 'x', [REPORT_KEY]: { dealId: 'd1', appointmentSet: true } })).toEqual({ note: 'x' });
    expect(withoutReport({ note: 'x' })).toEqual({ note: 'x' });
    expect(keepReport({ note: 'new', [REPORT_KEY]: { dealId: 'd9' } }, stored)).toEqual({ note: 'new', [REPORT_KEY]: { dealId: 'd1', photosVideos: true } });
    expect(keepReport({ note: 'new' }, { note: 'plain' })).toEqual({ note: 'new' });
  });
  it('the customer record routes strip and keep them', () => {
    const src = readFileSync(join(__dirname, '../../src/customer-lead/customer-lead.service.ts'), 'utf8');
    expect(src).toContain('data: withoutReport(dto.data ?? {}),');
    expect(src).toContain('data: keepReport(dto.data, stored?.data)');
  });
});

describe('where the customer is', () => {
  it('a blank typed to get past a form is not an answer', () => {
    for (const v of ['', ' ', '-', 'N/A', 'na', 'null', 'none', '?', 'unknown']) expect(answered(v)).toBeNull();
    expect(answered('  Pattaya ')).toBe('Pattaya');
  });
  it('the newest Address record, then the city and country from Zoho', () => {
    expect(locationOf([{ data: { locationName: 'Condo', district: 'Bang Lamung', province: 'Chonburi' } }, { data: { province: 'Phuket' } }], { city: 'Moscow' }))
      .toBe('Condo, Bang Lamung, Chonburi');
    expect(locationOf([{ data: { province: 'n/a' } }], { city: 'Moscow', country: 'Russia' })).toBe('Moscow, Russia');
    expect(locationOf([], null)).toBeNull();
  });
  it('Pattaya or Bangkok, in English, short, or in Thai', () => {
    for (const v of ['Pattaya', 'jomtien, PATTAYA', 'Bangkok', 'Sukhumvit, BKK', 'Krung Thep', PATTAYA_TH, `${BANGKOK_TH} 10110`]) expect(needsAppointmentAt(v)).toBe(true);
    for (const v of ['Phuket', 'Chiang Mai', 'Moscow, Russia', 'bkkx', null]) expect(needsAppointmentAt(v)).toBe(false);
  });
});

describe('the report', () => {
  const ok: ReportAsk = {
    note: 'Sent the video of the pool', next: { date: '2026-12-12', time: '10:00' }, ticks: { ...NO_TICKS, photosVideos: true },
    location: 'Phuket', nationality: 'Russia', noAppointmentReason: null,
  };
  const facts = { planStart: '2026-12-11', hasUpcomingAppointment: false };

  it('a complete one can be saved', () => {
    expect(reportProblems(ok, facts, NOW)).toEqual([]);
  });

  it('cannot be saved without the location and the nationality', () => {
    expect(reportProblems({ ...ok, location: null, nationality: null }, facts, NOW)).toEqual(["Add the customer's location and nationality: the report cannot be saved without them."]);
    expect(reportProblems({ ...ok, nationality: null }, facts, NOW)[0]).toContain('nationality');
  });

  it('ends with a follow-up from tomorrow, the next plan day while the plan runs', () => {
    expect(reportProblems({ ...ok, next: { date: TODAY, time: '17:00' } }, facts, NOW)).toEqual(['The follow-up date must be later than today.']);
    expect(reportProblems({ ...ok, next: { date: '2026-12-12', time: '' } }, facts, NOW)[0]).toContain('Still missing: the time');
    expect(reportProblems({ ...ok, next: { date: '2026-12-14', time: '10:00' } }, facts, NOW)).toEqual(['Day 2 of the 3-day follow-up is tomorrow (2026-12-12): set the next follow-up for that day.']);
    // day 3, or no plan: any day from tomorrow
    expect(reportProblems({ ...ok, next: { date: '2026-12-14', time: '10:00' } }, { ...facts, planStart: '2026-12-09' }, NOW)).toEqual([]);
    expect(reportProblems({ ...ok, next: { date: '2026-12-14', time: '10:00' } }, { ...facts, planStart: null }, NOW)).toEqual([]);
  });

  it('Pattaya or Bangkok: an appointment from today on, or a reason', () => {
    const bkk = { ...ok, location: 'Bangkok' };
    expect(reportProblems(bkk, facts, NOW)).toEqual(['The customer is in Pattaya or Bangkok and needs an appointment: book one and tick "Appointment set", or write why there is none.']);
    expect(reportProblems({ ...bkk, noAppointmentReason: 'Abroad until March' }, facts, NOW)).toEqual([]);
    expect(reportProblems({ ...bkk, ticks: { ...bkk.ticks, appointmentSet: true } }, { ...facts, hasUpcomingAppointment: true }, NOW)).toEqual([]);
    expect(reportProblems({ ...ok, location: PATTAYA_TH }, facts, NOW)).toHaveLength(1);
  });

  it('"Appointment set" needs an appointment booked', () => {
    expect(reportProblems({ ...ok, ticks: { ...ok.ticks, appointmentSet: true } }, facts, NOW)[0]).toContain('no appointment booked');
  });

  it('a body is read without trusting it', () => {
    expect(reportAskOf({ note: '  hi ', nextFollowUp: { date: '2026-12-12T00:00:00Z', time: '09:00' }, ticks: { photosVideos: 1 }, location: '-', nationality: 'Thailand' }))
      .toEqual({ note: 'hi', next: { date: '2026-12-12', time: '09:00' }, ticks: NO_TICKS, location: null, nationality: 'Thailand', noAppointmentReason: null });
    expect(reportAskOf(null).note).toBe('');
  });

  it('what is stored, and the line in the deal History', () => {
    const at = new Date('2026-12-12T03:00:00.000Z');
    expect(storedReport('d1', ok, 1, at)).toEqual({ dealId: 'd1', photosVideos: true, appointmentSet: false, benefitsExplained: false, planDay: 1, nextFollowUpAt: at.toISOString() });
    expect(reportLine(ok.ticks, 2)).toBe('Day 2 of 3 · photos / videos sent');
    expect(reportLine(NO_TICKS, null)).toBe('nothing ticked');
    const names = { stage: (k: string) => k, user: () => null, agency: () => null, unit: () => null, lead: () => null, task: () => null };
    expect(describeDealEvent('update', { action: 'follow_up_report', line: 'Day 1 of 3 · photos / videos sent', before: { nextFollowUpAt: null }, after: { nextFollowUpAt: at.toISOString() } }, names))
      .toEqual({ type: 'change', title: 'Follow-up report saved', lines: ['Day 1 of 3 · photos / videos sent', 'Next follow-up set to 12 December 2026, 10:00'] });
    expect(describeDealEvent('update', { action: PLAN_ACTION, start: '2026-12-11' }, names)?.title).toBe('Online 3-day follow-up started (day 1: 11 December 2026)');
  });
});

describe('the screen says what the server says', () => {
  const view: OnlinePlanView = {
    online: true, dealId: 'd1', leadId: 'l1', customerName: 'Anna', onlineChannel: null, saleId: 'u1',
    plan: { start: TODAY, sellerId: 'u1', today: 1, days: [] }, checklist: [], location: null, nationality: null, missing: ['location', 'nationality'],
    needsAppointment: false, inPattayaOrBangkok: false, appointment: null, nextFollowUp: { earliest: '2026-12-12', mustBe: '2026-12-12' },
  };
  it('a new form starts on the next plan day', () => {
    expect(blankReport(view, NOW).date).toBe('2026-12-12');
  });
  it('the same cases are refused and allowed', () => {
    const base = { ...blankReport(view, NOW), note: 'Called', time: '10:00', location: 'Phuket', nationality: 'Russia' };
    const cases = [
      base, { ...base, note: '' }, { ...base, location: '' }, { ...base, nationality: '' }, { ...base, date: TODAY }, { ...base, date: '2026-12-14' },
      { ...base, time: '' }, { ...base, location: 'Pattaya' }, { ...base, location: 'Pattaya', reason: 'Abroad' },
      { ...base, ticks: { ...base.ticks, appointmentSet: true } },
    ];
    for (const f of cases) {
      const b = reportBody(f, view);
      const server = reportProblems(reportAskOf(b), { planStart: TODAY, hasUpcomingAppointment: false }, NOW);
      expect(reportMissing(f, view, NOW).length === 0).toBe(server.length === 0);
    }
  });
});

// ─── starting a plan ────────────────────────────────────────────────────────────────────────────

function world(deals: any[], leads: any[], emps: { id: string; userId: string }[] = []) {
  const updates: any[] = [];
  const logs: any[] = [];
  const prisma: any = {
    booking: {
      findMany: jest.fn(async ({ where }: any) => deals.filter((d) => where.id.in.includes(d.id))),
      update: jest.fn(async ({ where, data }: any) => { updates.push({ id: where.id, ...data }); return { ...deals.find((d) => d.id === where.id), ...data }; }),
    },
    dealStage: { findMany: jest.fn(async () => [{ key: 'open' }, { key: 'first_follow_up' }]) },
    customerLead: { findMany: jest.fn(async () => leads) },
    employee: { findMany: jest.fn(async () => emps) },
  };
  const audit: any = { log: jest.fn(async (...a: unknown[]) => { logs.push(a); }) };
  return { prisma, audit, updates, logs };
}
const deal = (over: Record<string, unknown> = {}) => ({
  id: 'd1', status: 'open', agencyId: null, customerSource: null, leadId: 'l1', saleId: 'u1', nextFollowUpAt: null, customerName: 'Anna', bookingNo: 'BK1', ...over,
});

describe('a plan starts', () => {
  it('for an open online deal with a seller: History row, Next follow-up on day 1', async () => {
    const w = world([deal()], [{ id: 'l1', leadType: 'online', ownerIds: [] }]);
    const started = await startPlans(w.prisma, w.audit, 'u-mgr', ['d1'], { now: NOW });
    expect(started.map((d) => d.id)).toEqual(['d1']);
    expect(w.updates).toEqual([{ id: 'd1', nextFollowUpAt: new Date('2026-12-11T03:30:00.000Z') }]);
    expect(w.logs[0]).toEqual(['u-mgr', 'update', 'deal', 'd1', expect.objectContaining({ action: PLAN_ACTION, start: TODAY, sellerId: 'u1' })]);
  });

  it('not for an agency deal, a deal of another source, a won deal, or one with no seller', async () => {
    const w = world([
      deal({ id: 'a', agencyId: 'ag1' }), deal({ id: 'b', customerSource: 'walk_in' }), deal({ id: 'c', status: 'won' }),
    ], [{ id: 'l1', leadType: 'online', ownerIds: [] }]);
    expect(await startPlans(w.prisma, w.audit, 'u', ['a', 'b', 'c'], { now: NOW })).toEqual([]);
    const off = world([deal()], [{ id: 'l1', leadType: 'agency', ownerIds: [] }]);
    expect(await startPlans(off.prisma, off.audit, 'u', ['d1'], { now: NOW })).toEqual([]);
    expect(off.logs).toEqual([]);
  });

  it('a deal of its own online source counts whatever the customer is', async () => {
    const w = world([deal({ customerSource: 'online' })], [{ id: 'l1', leadType: null, ownerIds: [] }]);
    expect(await startPlans(w.prisma, w.audit, 'u', ['d1'], { now: NOW })).toHaveLength(1);
  });

  it("Lead Registration's own deal: only when its seller is the customer's assigned seller", async () => {
    const mine = world([deal()], [{ id: 'l1', leadType: 'online', ownerIds: ['e1'] }], [{ id: 'e1', userId: 'u1' }]);
    expect(await startPlans(mine.prisma, mine.audit, 'u1', ['d1'], { sellerMustOwnCustomer: true, now: NOW })).toHaveLength(1);
    const registrar = world([deal({ saleId: 'u-reg' })], [{ id: 'l1', leadType: 'online', ownerIds: [] }], [{ id: 'e9', userId: 'u-reg' }]);
    expect(await startPlans(registrar.prisma, registrar.audit, 'u-reg', ['d1'], { sellerMustOwnCustomer: true, now: NOW })).toEqual([]);
  });

  it('is wired where a seller is given: a new deal, the deal dialog, the customer and Online Sale', () => {
    const deals = readFileSync(join(__dirname, '../../src/deals/deals.service.ts'), 'utf8');
    expect(deals).toContain("await this.startOnlinePlans(user, [created.id], { sellerMustOwnCustomer: !!dto._system })");
    expect(deals).toContain("if (changes.includes('saleId') && updated.saleId) {");
    const leads = readFileSync(join(__dirname, '../../src/customer-lead/customer-lead.service.ts'), 'utf8');
    expect(leads).toContain('await this.deals?.startOnlinePlans?.({ id: userId } as never, moved.map((d) => d.id))');
  });

  it("the day-0 call task is not made beside the plan's follow-up task", () => {
    const wf = readFileSync(join(__dirname, '../../src/automation/automation.service.ts'), 'utf8');
    expect(wf).toContain("const followUp = await this.prisma.task.findFirst({ where: { dealId, type: 'auto', status: { notIn: ['done', 'cancelled'] as never } }, select: { id: true } })");
  });
});

// ─── the service ────────────────────────────────────────────────────────────────────────────────

function serviceWorld(opts: { leadType?: string; nationality?: string | null; address?: string | null; appointment?: boolean; plan?: string | null; agencyId?: string | null } = {}) {
  const writes: { what: string; args: any }[] = [];
  const d = { id: 'd1', leadId: 'l1', agencyId: opts.agencyId ?? null, customerSource: null, saleId: 'u1', nextFollowUpAt: null, customerName: 'Anna', bookingNo: 'BK1' };
  const prisma: any = {
    customerLead: {
      findUnique: jest.fn(async () => ({ id: 'l1', name: 'Anna', leadType: opts.leadType ?? 'online', nationality: opts.nationality === undefined ? 'Russia' : opts.nationality, onlineChannel: 'facebook' })),
      update: jest.fn(async (args: any) => { writes.push({ what: 'lead', args }); return {}; }),
    },
    customerRecord: {
      findMany: jest.fn(async ({ where }: any) => (where.kind === 'conversation'
        ? [{ data: { note: 'day 1', [REPORT_KEY]: { dealId: 'd1', photosVideos: true } }, createdAt: new Date('2026-12-10T05:00:00.000Z') }]
        : opts.address === null ? [] : [{ kind: 'address', data: { province: opts.address ?? 'Phuket' } }])),
      create: jest.fn(async (args: any) => { writes.push({ what: `record:${args.data.kind}`, args }); return { id: `r-${args.data.kind}` }; }),
    },
    appointment: { findFirst: jest.fn(async () => (opts.appointment ? { id: 'a1', apptNo: 'AP1', apptDate: new Date('2026-12-13T00:00:00.000Z'), startTime: new Date('2026-12-13T07:00:00.000Z'), status: 'pending' } : null)) },
    auditLog: { findMany: jest.fn(async () => (opts.plan === null ? [] : [{ entityId: 'd1', metadata: { action: PLAN_ACTION, start: opts.plan ?? '2026-12-10', sellerId: 'u1' } }])) },
    booking: { update: jest.fn(async (args: any) => { writes.push({ what: 'deal', args }); return { ...d, ...args.data }; }) },
  };
  const deals: any = { dealToWorkOn: jest.fn(async () => d), syncFollowUpTask: jest.fn(async () => undefined) };
  const audit: any = { log: jest.fn(async () => undefined) };
  const wf: any = { emit: jest.fn(async () => undefined) };
  return { svc: new OnlineFollowUpService(prisma, audit, deals, wf), prisma, deals, audit, wf, writes };
}
const USER = { id: 'u1', role: 'sales', activeRole: 'sales' } as never;
const BODY = { note: 'Sent the video', nextFollowUp: { date: '2026-12-12', time: '10:00' }, ticks: { benefitsExplained: true } };

describe('OnlineFollowUpService', () => {
  it('shows the plan, the ticks so far and what is missing', async () => {
    const w = serviceWorld({ nationality: null });
    const v: any = await w.svc.view(USER, 'd1', NOW);
    expect(v.online).toBe(true);
    expect(v.plan.days.map((x: any) => x.state)).toEqual(['done', 'due', 'upcoming']);
    expect(v.checklist.find((c: any) => c.key === 'photosVideos').done).toBe(true);
    expect(v.missing).toEqual(['nationality']);
    expect(v.nextFollowUp).toEqual({ earliest: '2026-12-12', mustBe: '2026-12-12' });
    expect(v.needsAppointment).toBe(false);
  });

  it('flags a Bangkok customer with no appointment, and not one who has it', async () => {
    expect(((await serviceWorld({ address: 'Bangkok' }).svc.view(USER, 'd1', NOW)) as any).needsAppointment).toBe(true);
    expect(((await serviceWorld({ address: 'Bangkok', appointment: true }).svc.view(USER, 'd1', NOW)) as any).needsAppointment).toBe(false);
  });

  it('is nothing for a deal outside the Online Pipeline, and refuses its report', async () => {
    const w = serviceWorld({ agencyId: 'ag1' });
    expect(await w.svc.view(USER, 'd1', NOW)).toEqual({ online: false });
    await expect(w.svc.report(USER, 'd1', BODY, NOW)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('saves the report: the note with its ticks, the missing nationality and location, the next follow-up and its one task', async () => {
    const w = serviceWorld({ nationality: null, address: null });
    const r = await w.svc.report(USER, 'd1', { ...BODY, nationality: 'Germany', location: 'Phuket' }, NOW);
    expect(r).toMatchObject({ ok: true, planDay: 2 });
    expect(w.writes.map((x) => x.what)).toEqual(['lead', 'record:address', 'record:conversation', 'deal']);
    expect(w.writes[0].args.data).toEqual({ nationality: 'Germany' });
    expect(w.writes[1].args.data.data).toEqual({ locationName: 'Phuket' });
    expect(w.writes[2].args.data.data).toMatchObject({ note: 'Sent the video', [REPORT_KEY]: { dealId: 'd1', benefitsExplained: true, photosVideos: false, planDay: 2 } });
    expect(w.writes[3].args.data.nextFollowUpAt.toISOString()).toBe('2026-12-12T03:00:00.000Z');
    expect(w.deals.syncFollowUpTask).toHaveBeenCalledTimes(1);
    expect(w.audit.log).toHaveBeenCalledWith('u1', 'update', 'deal', 'd1', expect.objectContaining({ action: 'follow_up_report' }));
    expect(w.wf.emit).toHaveBeenCalledWith('activity.logged', 'lead', 'l1', expect.objectContaining({ followUpDate: '2026-12-12T03:00:00.000Z' }), 'u1');
  });

  it('refuses with every reason at once and writes nothing', async () => {
    const w = serviceWorld({ nationality: null, address: 'Pattaya' });
    const err = await w.svc.report(USER, 'd1', { ...BODY, nextFollowUp: { date: '2026-12-15', time: '10:00' } }, NOW).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse().problems).toHaveLength(3);
    expect(w.writes).toEqual([]);
  });

  it('what is recorded wins over what is typed', async () => {
    const w = serviceWorld();
    await w.svc.report(USER, 'd1', { ...BODY, nationality: 'Germany', location: 'Bangkok' }, NOW);
    expect(w.writes.map((x) => x.what)).toEqual(['record:conversation', 'deal']);
  });

  it('every route is for staff, and the deal decides which', () => {
    const src = readFileSync(join(__dirname, '../../src/deals/online-follow-up.service.ts'), 'utf8');
    expect(src.match(/@Roles\('sales', 'staff'\)/g)).toHaveLength(2);
    expect(src.match(/await this\.deals\.dealToWorkOn\(user, dealId\)/g)).toHaveLength(2);
  });
});
