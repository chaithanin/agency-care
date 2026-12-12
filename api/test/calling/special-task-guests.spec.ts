import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as ExcelJS from 'exceljs';
import { BadRequestException } from '@nestjs/common';
import { GUEST_COUNT_MAX, readGuestCount, takesGuestCount } from '../../src/calling/call-campaign.rules';
import { foldByAgency, foldCustomer, invitationBucket, type TaskCall } from '../../src/calling/special-task.rules';
import { SpecialTaskService } from '../../src/calling/special-task.service';
import { CallingService } from '../../src/calling/calling.service';
import { GUEST_COUNT_MAX as WEB_GUEST_COUNT_MAX, takesGuestCount as webTakesGuestCount } from '../../../web/src/components/specialTask/types';

/**
 * Owner, 2026-12-10, on the Grand Opening special task: "need to show report data, how many agency
 * we invited, their name, how many people will attened under each agency".
 *
 * A headcount is recorded with a Confirmed or Interested answer, on the attempt that recorded the
 * answer (call_history.campaign_guest_count). The report groups every invited customer under one
 * agency and adds up the headcounts of the Confirmed ones.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

let n = 0;
const at = (minutesAgo: number) => new Date(Date.UTC(2026, 11, 10, 8, 0) - minutesAgo * 60_000).toISOString();
const tc = (over: Partial<TaskCall>): TaskCall => ({
  id: `c${++n}`, employeeId: 'e1', campaignTargetId: null, leadId: null, agencyId: null, direction: 'outbound',
  fromNumber: null, toNumber: null, contactName: null, status: 'completed', campaignCallStatus: 'called', campaignResponse: null,
  guestCount: null, at: at(0), ...over,
});

describe('the number of people coming', () => {
  it('is a whole number from 1 to the maximum; empty means not told', () => {
    expect(readGuestCount(3, 'confirmed')).toEqual({ value: 3 });
    expect(readGuestCount(' 12 ', 'interested')).toEqual({ value: 12 });
    expect(readGuestCount(GUEST_COUNT_MAX, 'confirmed')).toEqual({ value: GUEST_COUNT_MAX });
    for (const empty of [undefined, null, '', '  ']) expect(readGuestCount(empty, 'confirmed')).toEqual({ value: null });
    // Zero people is a Declined, not a confirmed nobody; the rest are slips of the keyboard.
    for (const bad of [0, -1, 2.5, GUEST_COUNT_MAX + 1, '3 people', '1e2', 'abc', true, {}]) {
      expect(readGuestCount(bad, 'confirmed')).toHaveProperty('error');
    }
  });

  it('goes with a Confirmed or Interested answer only', () => {
    expect(['confirmed', 'interested', 'declined', 'pending', null].map((r) => takesGuestCount(r as never))).toEqual([true, true, false, false, false]);
    expect(readGuestCount(2, 'declined')).toHaveProperty('error');
    expect(readGuestCount(2, 'pending')).toHaveProperty('error');
    expect(readGuestCount(2, null)).toHaveProperty('error');
    // Nothing to store is never refused, whatever the answer.
    expect(readGuestCount('', 'declined')).toEqual({ value: null });
  });

  it('the web form asks within the same bounds and for the same answers', () => {
    expect(WEB_GUEST_COUNT_MAX).toBe(GUEST_COUNT_MAX);
    for (const r of ['confirmed', 'interested', 'declined', 'pending', null]) expect(webTakesGuestCount(r)).toBe(takesGuestCount(r as never));
  });
});

describe('one customer\'s headcount', () => {
  it('is the newest one recorded', () => {
    const s = foldCustomer([
      tc({ campaignResponse: 'confirmed', guestCount: 4, at: at(0) }),
      tc({ campaignResponse: 'interested', guestCount: 2, at: at(60) }),
    ]);
    expect(s).toMatchObject({ result: 'confirmed', guests: 4 });
  });

  it('a reminder call that confirms again without the number keeps the earlier number', () => {
    const s = foldCustomer([
      tc({ campaignResponse: 'confirmed', at: at(0) }),
      tc({ campaignCallStatus: 'no_answer', status: 'missed', at: at(30) }),
      tc({ campaignResponse: 'confirmed', guestCount: 3, at: at(60) }),
    ]);
    expect(s.guests).toBe(3);
  });

  it('a Declined or Pending answer after it ends it', () => {
    expect(foldCustomer([
      tc({ campaignResponse: 'confirmed', at: at(0) }),
      tc({ campaignResponse: 'declined', at: at(30) }),
      tc({ campaignResponse: 'confirmed', guestCount: 3, at: at(60) }),
    ]).guests).toBeNull();
    expect(foldCustomer([tc({ campaignResponse: 'pending' }), tc({ campaignResponse: 'interested', guestCount: 2, at: at(60) })]).guests).toBeNull();
    expect(foldCustomer([]).guests).toBeNull();
  });
});

describe('where an invitation stands', () => {
  it('one word per customer, so a row adds up', () => {
    expect(invitationBucket({ result: 'confirmed', answered: true })).toBe('confirmed');
    expect(invitationBucket({ result: 'interested', answered: true })).toBe('interested');
    expect(invitationBucket({ result: 'declined', answered: true })).toBe('declined');
    expect(invitationBucket({ result: 'pending', answered: false })).toBe('pending');
    // Answered, nothing decided yet.
    expect(invitationBucket({ result: null, answered: true })).toBe('pending');
    // Never called, or nobody answered.
    expect(invitationBucket({ result: null, answered: false })).toBe('notReached');
  });
});

describe('the report by agency', () => {
  const st = (result: any, guests: number | null = null, answered = !!result) => ({ result, answered, guests });

  it('one row per agency: invitees, where each stands, and the people coming', () => {
    const r = foldByAgency([
      { agency: { agencyId: 'A1', name: 'Alpha Realty' }, listed: true, state: st('confirmed', 4) },
      { agency: { agencyId: 'A1', name: 'Alpha Realty' }, listed: true, state: st('confirmed', 2) },
      { agency: { agencyId: 'A1', name: 'Alpha Realty' }, listed: true, state: st('confirmed') },
      { agency: { agencyId: 'A1', name: 'Alpha Realty' }, listed: true, state: st('interested', 3) },
      { agency: { agencyId: 'A1', name: 'Alpha Realty' }, listed: false, state: st('declined', 9) },
      { agency: { agencyId: 'A1', name: 'Alpha Realty' }, listed: true, state: st(null, null, true) },
      { agency: { agencyId: 'A1', name: 'Alpha Realty' }, listed: true, state: st(null) },
    ]);
    expect(r.agencies).toBe(1);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toEqual({
      key: 'a:A1', agencyId: 'A1', name: 'Alpha Realty',
      invited: 7, listed: 6, confirmed: 3, interested: 1, declined: 1, pending: 1, notReached: 1,
      // Only the Confirmed count as coming; a Declined customer's old number counts nowhere.
      guests: 6, possibleGuests: 3, confirmedWithoutCount: 1,
    });
    expect(r.totals).toMatchObject({ invited: 7, guests: 6, possibleGuests: 3, confirmedWithoutCount: 1 });
  });

  it('an agency typed on the customer record is one agency however it is spelled; no agency is its own row, last', () => {
    const r = foldByAgency([
      { agency: { agencyId: null, name: null }, listed: true, state: st('confirmed', 10) },
      { agency: { agencyId: null, name: 'Beta  Homes ' }, listed: true, state: st('confirmed', 1) },
      { agency: { agencyId: null, name: 'beta homes' }, listed: true, state: st('confirmed', 1) },
      { agency: { agencyId: 'A1', name: 'Alpha' }, listed: true, state: st('confirmed', 5) },
    ]);
    expect(r.rows.map((x) => [x.key, x.name, x.invited, x.guests])).toEqual([
      ['a:A1', 'Alpha', 1, 5],
      ['n:beta homes', 'Beta  Homes', 2, 2],
      // The most people of all, and still last: "no agency" is not an agency.
      ['none', null, 1, 10],
    ]);
    expect(r.agencies).toBe(2);
    expect(r.totals.guests).toBe(17);
  });

  it('most people coming first, then most confirmed, then most invited, then by name', () => {
    const r = foldByAgency([
      { agency: { agencyId: 'Z', name: 'Zed' }, listed: true, state: st('confirmed', 2) },
      { agency: { agencyId: 'B', name: 'Bee' }, listed: true, state: st(null) },
      { agency: { agencyId: 'A', name: 'Aye' }, listed: true, state: st(null) },
      { agency: { agencyId: 'C', name: 'Cee' }, listed: true, state: st('confirmed', 5) },
    ]);
    expect(r.rows.map((x) => x.name)).toEqual(['Cee', 'Zed', 'Aye', 'Bee']);
  });

  it('nobody invited is an empty report, not an error', () => {
    expect(foldByAgency([])).toEqual({
      agencies: 0, rows: [],
      totals: { invited: 0, listed: 0, confirmed: 0, interested: 0, declined: 0, pending: 0, notReached: 0, guests: 0, possibleGuests: 0, confirmedWithoutCount: 0 },
    });
  });
});

// ── the service ──────────────────────────────────────────────────────────

interface Opts { role?: string; targets?: any[]; calls?: any[]; leads?: any[]; agencies?: any[]; callFirst?: any }

function makeSvc(o: Opts = {}) {
  const employees = [{ id: 'emp-me', name: 'Me', code: 'S001' }, { id: 'emp-bob', name: 'Bob', code: 'S002' }];
  const targets = o.targets ?? [];
  const calls = o.calls ?? [];
  const createdCalls: any[] = [];
  const updatedCalls: any[] = [];
  const audits: any[] = [];
  const inList = (v: any, where: any) => !where || !where.in || where.in.includes(v);
  const db = {
    employee: {
      findFirst: jest.fn(async () => ({ id: 'emp-me', position: null })),
      findUnique: jest.fn(async (a: any) => (employees.some((e) => e.id === a.where.id) ? { id: a.where.id, position: null } : null)),
      findMany: jest.fn(async () => employees),
    },
    callCampaign: {
      findUnique: jest.fn(async () => ({ id: 'camp1', name: 'Grand Opening', active: true, startsOn: null, endsOn: null })),
    },
    callCampaignTarget: {
      findMany: jest.fn(async (a: any) => targets.filter((t) => !t.removedAt && inList(t.assignedEmployeeId, a.where?.assignedEmployeeId))),
      findFirst: jest.fn(async (a: any) => targets.find((t) => t.id === a.where.id && !t.removedAt) ?? null),
    },
    callHistory: {
      findMany: jest.fn(async (a: any) => calls.filter((c) => inList(c.employeeId, a.where?.employeeId))),
      create: jest.fn(async (a: any) => { createdCalls.push(a.data); return { id: 'new-call', ...a.data }; }),
      findFirst: jest.fn(async () => o.callFirst ?? null),
      update: jest.fn(async (a: any) => { updatedCalls.push(a.data); return { ...o.callFirst, ...a.data }; }),
    },
    customerLead: { findMany: jest.fn(async (a: any) => (o.leads ?? []).filter((l) => a.where.id.in.includes(l.id))) },
    agency: { findMany: jest.fn(async (a: any) => (o.agencies ?? []).filter((x) => a.where.id.in.includes(x.id))) },
    user: { findMany: jest.fn(async () => [{ id: 'u-me', name: 'Me' }]) },
  };
  const calling = {
    decorate: jest.fn(async (rows: any[]) => rows.map((r) => ({
      ...r, employeeName: employees.find((e) => e.id === r.employeeId)?.name ?? null,
      matchedType: null, matchedName: null, matchedAgencyId: r.matchedAgencyId ?? null, matchedLeadId: null, campaignName: null,
    }))),
  };
  const visibility = { teamEmployeeIds: jest.fn(async () => null) };
  const audit = { log: jest.fn((...a: any[]) => { audits.push(a); }) };
  const svc = new SpecialTaskService(db as never, calling as never, visibility as never, audit as never);
  const user = { id: 'u-me', role: o.role ?? 'sales' } as never;
  return { svc, user, db, createdCalls, updatedCalls, audits };
}

const target = (over: any = {}) => ({
  id: 'T1', campaignId: 'camp1', customerLeadId: 'L1', agencyId: null, name: 'Khun A', phone: '0811111111', phoneKey: '811111111',
  assignedEmployeeId: 'emp-me', removedAt: null, ...over,
});
const row = (over: any = {}) => ({
  id: `h${++n}`, employeeId: 'emp-me', campaignId: 'camp1', campaignTargetId: 'T1', leadId: 'L1', agencyId: null,
  direction: 'outbound', fromNumber: null, toNumber: '0811111111', contactName: 'Khun A', status: 'completed',
  campaignCallStatus: 'called', campaignResponse: 'confirmed', campaignGuestCount: null, provider: 'manual', summary: null,
  startedAt: new Date(at(0)), createdAt: new Date(at(0)), updatedAt: new Date(at(0)), createdById: 'u-me', ...over,
});

describe('the service: the report by agency', () => {
  const setup = () => makeSvc({
    role: 'admin',
    targets: [
      // listed under an agency
      target({ id: 'T1', customerLeadId: null, agencyId: 'AG1', phone: '0811111111' }),
      // listed as a CRM customer whose record names the agency
      target({ id: 'T2', customerLeadId: 'L2', agencyId: null, phone: '0822222222' }),
      // a CRM customer whose agency was typed, not picked
      target({ id: 'T3', customerLeadId: 'L3', agencyId: null, phone: '0833333333' }),
      // a direct customer, never called
      target({ id: 'T4', customerLeadId: 'L4', agencyId: null, phone: '0844444444' }),
    ],
    leads: [
      { id: 'L2', agencyId: 'AG1', agencyName: null },
      { id: 'L3', agencyId: null, agencyName: 'Gamma Homes' },
      { id: 'L4', agencyId: null, agencyName: null },
    ],
    agencies: [{ id: 'AG1', name: 'Alpha Realty' }],
    calls: [
      row({ campaignTargetId: 'T1', leadId: null, toNumber: '0811111111', campaignResponse: 'confirmed', campaignGuestCount: 4 }),
      row({ campaignTargetId: 'T2', leadId: 'L2', toNumber: '0822222222', campaignResponse: 'interested', campaignGuestCount: 2 }),
      row({ campaignTargetId: 'T3', leadId: 'L3', toNumber: '0833333333', campaignResponse: 'confirmed', campaignGuestCount: 3 }),
    ],
  });

  it('resolves each customer to an agency - listed, else the CRM record, else as typed - and adds up who is coming', async () => {
    const m = setup();
    const r = await m.svc.report(m.user, 'camp1', {});
    expect(r.byAgency.agencies).toBe(2);
    expect(r.byAgency.rows.map((x) => [x.key, x.name, x.invited, x.confirmed, x.interested, x.notReached, x.guests, x.possibleGuests])).toEqual([
      ['a:AG1', 'Alpha Realty', 2, 1, 1, 0, 4, 2],
      ['n:gamma homes', 'Gamma Homes', 1, 1, 0, 0, 3, 0],
      ['none', null, 1, 0, 0, 1, 0, 0],
    ]);
    expect(r.byAgency.totals).toMatchObject({ invited: 4, guests: 7, possibleGuests: 2 });
    // Only the customers without an agency of their own are looked up.
    expect(m.db.customerLead.findMany.mock.calls[0][0].where.id.in.sort()).toEqual(['L2', 'L3', 'L4']);
    expect(r.customers.find((c) => c.targetId === 'T1')).toMatchObject({ result: 'confirmed', guests: 4 });
    expect(r.calls.find((c) => c.targetId === 'T3')).toMatchObject({ guestCount: 3 });
  });

  it('the status and result filters narrow the lists, not the agencies', async () => {
    const m = setup();
    const r = await m.svc.report(m.user, 'camp1', { result: 'interested' });
    expect(r.customers.map((c) => c.targetId)).toEqual(['T2']);
    expect(r.byAgency.totals).toMatchObject({ invited: 4, guests: 7 });
  });

  it('a call not on the list sits under the agency its number matched', async () => {
    const m = makeSvc({
      role: 'admin',
      agencies: [{ id: 'AG9', name: 'Nine Estates' }],
      calls: [row({ campaignTargetId: null, leadId: null, toNumber: '0899999999', matchedAgencyId: 'AG9', campaignGuestCount: 2 })],
    });
    const r = await m.svc.report(m.user, 'camp1', {});
    expect(r.byAgency.rows).toEqual([expect.objectContaining({ key: 'a:AG9', name: 'Nine Estates', invited: 1, listed: 0, guests: 2 })]);
  });

  it('the Excel file shows the agencies under the summary, and the headcount beside each customer', async () => {
    const m = setup();
    const { buffer } = await m.svc.exportWorkbook(m.user, 'camp1', {});
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as never);
    // The sheets keep their names and order.
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Sales performance', 'Customers', 'Call history']);
    const sum = wb.getWorksheet('Summary')!;
    const rows = sum.getSheetValues().filter(Boolean).map((v) => (v as unknown[]).slice(1));
    expect(rows).toContainEqual(['Agencies invited', 2]);
    expect(rows).toContainEqual(['People coming (Confirmed)', 7]);
    expect(rows).toContainEqual(['By agency']);
    expect(rows).toContainEqual(['Alpha Realty', 'AG1', 2, 2, 1, 1, 0, 0, 0, 4, 0, 2]);
    expect(rows).toContainEqual(['No agency (direct customers)', '', 1, 1, 0, 0, 0, 0, 1, 0, 0, 0]);
    expect(rows).toContainEqual(['Total - 2 agencies', '', 4, 4, 2, 1, 0, 0, 1, 7, 0, 2]);
    const cs = wb.getWorksheet('Customers')!;
    const head = (cs.getRow(1).values as unknown[]).slice(1);
    const col = head.indexOf('People Coming') + 1;
    expect(col).toBeGreaterThan(0);
    const byName = new Map<unknown, unknown>();
    cs.eachRow((r, i) => { if (i > 1) byName.set(r.getCell(4).value, r.getCell(col).value); });
    expect(byName.get('0811111111')).toBe(4);
    expect(byName.get('0844444444') ?? '').toBe('');
  });
});

describe('the service: recording the headcount', () => {
  it('is stored with a Confirmed answer and kept in the audit', async () => {
    const m = makeSvc({ targets: [target()] });
    await m.svc.recordAttempt(m.user, 'camp1', 'T1', { callStatus: 'called', result: 'confirmed', guestCount: '5' });
    expect(m.createdCalls[0]).toMatchObject({ campaignResponse: 'confirmed', campaignGuestCount: 5 });
    expect(m.audits[0][4].after).toMatchObject({ campaignGuestCount: 5 });
  });

  it('none sent is stored as nothing, not as zero', async () => {
    const m = makeSvc({ targets: [target()] });
    await m.svc.recordAttempt(m.user, 'camp1', 'T1', { callStatus: 'called', result: 'confirmed' });
    expect(m.createdCalls[0].campaignGuestCount).toBeNull();
  });

  it('is refused beside an answer that takes none, and out of bounds', async () => {
    const m = makeSvc({ targets: [target()] });
    for (const body of [
      { callStatus: 'called', result: 'declined', guestCount: 2 },
      { callStatus: 'no_answer', guestCount: 2 },
      { callStatus: 'called', result: 'confirmed', guestCount: 0 },
      { callStatus: 'called', result: 'confirmed', guestCount: GUEST_COUNT_MAX + 1 },
    ]) await expect(m.svc.recordAttempt(m.user, 'camp1', 'T1', body)).rejects.toBeInstanceOf(BadRequestException);
    expect(m.createdCalls).toHaveLength(0);
  });

  it('a correction checks it against the answer the attempt will hold', async () => {
    const confirmed = row({ id: 'h1', campaignResponse: 'confirmed', campaignGuestCount: 3 });
    const set = makeSvc({ callFirst: confirmed });
    await set.svc.updateAttempt(set.user, 'camp1', 'h1', { guestCount: 6 });
    expect(set.updatedCalls[0]).toEqual({ campaignGuestCount: 6 });
    expect(set.audits[0][4]).toMatchObject({ before: { campaignGuestCount: 3 }, after: { campaignGuestCount: 6 } });

    const bad = makeSvc({ callFirst: confirmed });
    await expect(bad.svc.updateAttempt(bad.user, 'camp1', 'h1', { result: 'pending', guestCount: 2 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('an answer changed to Declined drops the number it had; one without a number is left alone', async () => {
    const m = makeSvc({ callFirst: row({ id: 'h1', campaignResponse: 'confirmed', campaignGuestCount: 3 }) });
    await m.svc.updateAttempt(m.user, 'camp1', 'h1', { result: 'declined' });
    expect(m.updatedCalls[0]).toEqual({ campaignResponse: 'declined', campaignGuestCount: null });
    const plain = makeSvc({ callFirst: row({ id: 'h2', campaignResponse: 'confirmed', campaignGuestCount: null }) });
    await plain.svc.updateAttempt(plain.user, 'camp1', 'h2', { result: 'declined' });
    expect(plain.updatedCalls[0]).toEqual({ campaignResponse: 'declined' });
  });
});

describe('the Call Log tag', () => {
  const make = (call: any, campaign: any = { id: 'camp1', active: true }) => {
    const updated: any[] = [];
    const db = {
      callCampaign: { findUnique: jest.fn(async () => campaign) },
      callHistory: {
        findUnique: jest.fn(async () => call),
        update: jest.fn(async (a: any) => { updated.push(a.data); return { id: call.id, ...a.data }; }),
      },
      employee: { findFirst: jest.fn(async () => ({ id: 'emp-boss' })) },
    };
    const svc = new CallingService(db as never, {} as never);
    return { svc, updated, user: { id: 'boss', role: 'manager' } as never };
  };
  const tagged = { id: 'call1', employeeId: 'emp-anna', createdById: 'user-anna', campaignId: 'camp1', campaignResponse: 'confirmed', campaignCallStatus: 'called', campaignTargetId: 't1', campaignGuestCount: 4 };

  it('keeps the headcount while the answer still takes one in the same campaign', async () => {
    const m = make(tagged);
    await m.svc.tagCall(m.user, 'call1', { campaignId: 'camp1', campaignResponse: 'interested' });
    expect(m.updated[0]).not.toHaveProperty('campaignGuestCount');
  });

  it('drops it when the answer no longer takes one, or the call leaves the campaign', async () => {
    const declined = make(tagged);
    await declined.svc.tagCall(declined.user, 'call1', { campaignId: 'camp1', campaignResponse: 'declined' });
    expect(declined.updated[0]).toMatchObject({ campaignResponse: 'declined', campaignGuestCount: null });
    const moved = make(tagged, { id: 'camp2', active: true });
    await moved.svc.tagCall(moved.user, 'call1', { campaignId: 'camp2', campaignResponse: 'confirmed' });
    expect(moved.updated[0]).toMatchObject({ campaignId: 'camp2', campaignGuestCount: null });
    const removed = make(tagged);
    await removed.svc.tagCall(removed.user, 'call1', { campaignId: null });
    expect(removed.updated[0]).toMatchObject({ campaignId: null, campaignGuestCount: null });
  });
});

describe('the screens', () => {
  it('the page has the By agency tab and the people-coming figure; the dialog asks for the headcount', () => {
    const page = WEB('pages', 'CallCampaignsPage.tsx');
    expect(page).toContain('<Tab value="agencies"');
    expect(page).toContain('label="Agencies invited"');
    expect(page).toContain('label="People coming"');
    const dialogs = WEB('components', 'specialTask', 'SpecialTaskDialogs.tsx');
    expect(dialogs).toContain('label="People coming"');
    expect(dialogs).toContain('...(askGuests ? { guestCount } : {})');
  });
});
