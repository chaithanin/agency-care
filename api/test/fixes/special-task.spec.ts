import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as ExcelJS from 'exceljs';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  CALL_STATUSES, attemptStatus, customerKey, foldCustomer, foldSpecialTask, indexTargets, isPendingFollowUp, mayRecordAttempt,
  phoneKey, phoneStatusFor, readCallStatus, readTargetRow, specialTaskLevel, NO_ACCESS_MESSAGE,
  type TaskCall, type TaskTarget,
} from '../../src/calling/special-task.rules';
import { SpecialTaskService, CALL_TARGET_ENTITY } from '../../src/calling/special-task.service';
import { CALL_STATUSES as WEB_STATUSES, parsePastedRows, readResponse as webReadResponse } from '../../../web/src/utils/callCampaigns';

/**
 * Owner's spec, 2026-12-06: "Special Task - Grand Opening LOVE IT SHOWROOM". Sales call customers to
 * invite them to the Grand Opening; every attempt is kept; the dashboard and the per-salesperson
 * report count each customer once; filters; Excel; Admin / Management / Sales Manager / Sales levels.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

let n = 0;
const at = (minutesAgo: number) => new Date(Date.UTC(2026, 11, 6, 8, 0) - minutesAgo * 60_000).toISOString();
const tc = (over: Partial<TaskCall>): TaskCall => ({
  id: `c${++n}`, employeeId: 'e1', campaignTargetId: null, leadId: null, agencyId: null, direction: 'outbound',
  fromNumber: null, toNumber: null, contactName: null, status: 'completed', campaignCallStatus: null, campaignResponse: null,
  at: at(0), ...over,
});
const tt = (over: Partial<TaskTarget>): TaskTarget => ({
  id: `t${++n}`, customerLeadId: null, agencyId: null, name: 'Customer', phone: null, assignedEmployeeId: 'e1', ...over,
});

describe('the call statuses', () => {
  it('are the spec\'s five, the same on the server and the web', () => {
    expect(CALL_STATUSES.map((s) => s.label)).toEqual(['Called', 'No Answer', 'Busy', 'Invalid Number', 'Call Back']);
    expect(WEB_STATUSES).toEqual(CALL_STATUSES);
  });

  it('an unknown status is not stored', () => {
    expect(readCallStatus(' busy ')).toBe('busy');
    expect(readCallStatus('Busy')).toBeNull();
    expect(readCallStatus(undefined)).toBeNull();
  });

  it('how an attempt went: its own status, else an old "call back" answer, else the phone\'s', () => {
    expect(attemptStatus({ campaignCallStatus: 'busy', status: 'completed' })).toBe('busy');
    expect(attemptStatus({ campaignResponse: 'call_back', status: 'missed' })).toBe('call_back');
    expect(attemptStatus({ status: 'completed' })).toBe('called');
    expect(attemptStatus({ status: 'missed' })).toBe('no_answer');
    expect(attemptStatus({ status: 'failed' })).toBeNull();
  });

  it('a recorded attempt is filed on the Call Log under the matching phone status', () => {
    expect(phoneStatusFor('called')).toBe('completed');
    expect(phoneStatusFor('call_back')).toBe('completed');
    expect(phoneStatusFor('no_answer')).toBe('missed');
    expect(phoneStatusFor('busy')).toBe('missed');
    expect(phoneStatusFor('invalid_number')).toBe('failed');
  });

  it('the web reads the old answers the way the server does', () => {
    expect(['yes', 'maybe', 'no', 'call_back', 'confirmed', 'x'].map(webReadResponse))
      .toEqual(['confirmed', 'interested', 'declined', 'pending', 'confirmed', null]);
  });
});

describe('which customer an attempt was for', () => {
  it('one phone number, however it is written', () => {
    expect(phoneKey('+66 81-234-5678')).toBe(phoneKey('0812345678'));
    expect(phoneKey('1234')).toBeNull();
  });

  it('the listed customer it names, else the one with the same CRM customer, number or agency; else its own key', () => {
    const a = tt({ id: 'ta', customerLeadId: 'L1', phone: '0811111111' });
    const b = tt({ id: 'tb', agencyId: 'AG1', phone: '0822222222' });
    const ix = indexTargets([a, b]);
    expect(customerKey(tc({ campaignTargetId: 'tb' }), ix)).toBe('t:tb');
    expect(customerKey(tc({ leadId: 'L1' }), ix)).toBe('t:ta');
    expect(customerKey(tc({ toNumber: '+66 82 222 2222' }), ix)).toBe('t:tb');
    expect(customerKey(tc({ direction: 'inbound', fromNumber: '0811111111' }), ix)).toBe('t:ta');
    expect(customerKey(tc({ agencyId: 'AG1' }), ix)).toBe('t:tb');
    expect(customerKey(tc({ leadId: 'L9' }), ix)).toBe('lead:L9');
    expect(customerKey(tc({ toNumber: '0899999999' }), ix)).toBe('number:899999999');
    expect(customerKey(tc({ contactName: ' Khun Somchai ' }), ix)).toBe('name:khun somchai');
  });

  it('two listed people at one agency: a call to the agency names neither', () => {
    const ix = indexTargets([tt({ id: 'x1', agencyId: 'AG' }), tt({ id: 'x2', agencyId: 'AG' })]);
    expect(customerKey(tc({ agencyId: 'AG' }), ix)).toBe('agency:AG');
  });
});

describe('one customer\'s attempts', () => {
  it('the result is the newest attempt that recorded one - a later "no answer" does not wipe it out', () => {
    const s = foldCustomer([
      tc({ campaignCallStatus: 'no_answer', at: at(0) }),
      tc({ campaignCallStatus: 'called', campaignResponse: 'interested', at: at(60) }),
      tc({ campaignCallStatus: 'busy', at: at(120) }),
    ]);
    expect(s).toMatchObject({ attempts: 3, lastStatus: 'no_answer', result: 'interested', answered: true, firstAt: at(120), lastAt: at(0) });
  });

  it('pending follow-up: contacted, nothing final, and the number is not invalid', () => {
    expect(isPendingFollowUp(foldCustomer([]))).toBe(false);
    expect(isPendingFollowUp(foldCustomer([tc({ campaignCallStatus: 'busy' })]))).toBe(true);
    expect(isPendingFollowUp(foldCustomer([tc({ campaignCallStatus: 'called', campaignResponse: 'pending' })]))).toBe(true);
    expect(isPendingFollowUp(foldCustomer([tc({ campaignCallStatus: 'called', campaignResponse: 'declined' })]))).toBe(false);
    expect(isPendingFollowUp(foldCustomer([tc({ campaignCallStatus: 'invalid_number' })]))).toBe(false);
  });
});

describe('the dashboard and the sales performance report', () => {
  // Anna has three customers, Bob one. Anna calls A three times (busy, no answer, then confirmed),
  // B once (invalid number). Bob calls D (call back, pending). A call from Anna's phone to an
  // unlisted number is tagged to the event too.
  const A = tt({ id: 'A', assignedEmployeeId: 'anna', phone: '0810000001' });
  const B = tt({ id: 'B', assignedEmployeeId: 'anna', phone: '0810000002' });
  const C = tt({ id: 'C', assignedEmployeeId: 'anna', phone: '0810000003' });
  const D = tt({ id: 'D', assignedEmployeeId: 'bob', phone: '0810000004' });
  const calls = [
    tc({ employeeId: 'anna', campaignTargetId: 'A', campaignCallStatus: 'called', campaignResponse: 'confirmed', at: at(0) }),
    tc({ employeeId: 'anna', toNumber: '0899999999', status: 'completed', at: at(5) }),
    tc({ employeeId: 'bob', campaignTargetId: 'D', campaignCallStatus: 'call_back', campaignResponse: 'pending', at: at(10) }),
    tc({ employeeId: 'anna', campaignTargetId: 'B', campaignCallStatus: 'invalid_number', at: at(20) }),
    tc({ employeeId: 'anna', toNumber: '081-000-0001', status: 'missed', at: at(30) }), // A, from the phone
    tc({ employeeId: 'anna', campaignTargetId: 'A', campaignCallStatus: 'busy', at: at(40) }),
  ];
  const r = foldSpecialTask([A, B, C, D], calls);

  it('each customer counts once, however many times they were called', () => {
    expect(r.totals).toEqual({
      assigned: 4, contacted: 4, attempts: 6, successful: 3, confirmed: 1, interested: 0, declined: 0, pending: 2,
      notContacted: 1, unlisted: 1, completionPct: 50,
    });
  });

  it('per salesperson: their own attempts; completion asks whether their customers were reached', () => {
    const anna = r.people.find((p) => p.employeeId === 'anna')!;
    const bob = r.people.find((p) => p.employeeId === 'bob')!;
    expect(anna).toMatchObject({ assigned: 3, contacted: 3, attempts: 5, successful: 2, confirmed: 1, pending: 1, notContacted: 1, completionPct: 33.3 });
    expect(bob).toMatchObject({ assigned: 1, contacted: 1, attempts: 1, successful: 1, pending: 1, completionPct: 100 });
    expect(r.people[0].employeeId).toBe('anna'); // most customers first
  });

  it('every attempt is kept and knows its customer', () => {
    expect(r.keyOf.size).toBe(6);
    expect([...r.keyOf.values()].filter((k) => k === 't:A')).toHaveLength(3);
    expect(r.customers.find((c) => c.key === 't:C')!.state.attempts).toBe(0);
  });
});

describe('who may do what (spec section 7)', () => {
  it('admin / manager full; management positions read all; a closer their team; sales their own; anyone else nothing', () => {
    expect(specialTaskLevel({ role: 'admin' }, null)).toBe('admin');
    expect(specialTaskLevel({ role: 'super_admin' }, null)).toBe('admin');
    expect(specialTaskLevel({ role: 'manager' }, 'sales')).toBe('admin');
    expect(specialTaskLevel({ role: 'staff' }, 'agency_support_manager')).toBe('all');
    expect(specialTaskLevel({ role: 'sales' }, 'businessman')).toBe('all');
    expect(specialTaskLevel({ role: 'closer' }, null)).toBe('team');
    expect(specialTaskLevel({ role: 'staff' }, 'closer')).toBe('team');
    expect(specialTaskLevel({ role: 'sales' }, null)).toBe('own');
    expect(specialTaskLevel({ role: 'staff' }, 'online_sale')).toBe('own');
    for (const role of ['hr', 'marketing', 'staff', 'read_only']) expect(specialTaskLevel({ role }, null)).toBe('none');
    expect(specialTaskLevel({ role: 'agency_user' }, 'sales')).toBe('none');
    expect(specialTaskLevel(null, null)).toBe('none');
  });

  it('an attempt is recorded by an admin, or by the salesperson the customer is assigned to', () => {
    expect(mayRecordAttempt('admin', { assignedEmployeeId: 'x' }, null)).toBe(true);
    expect(mayRecordAttempt('own', { assignedEmployeeId: 'me' }, 'me')).toBe(true);
    expect(mayRecordAttempt('own', { assignedEmployeeId: 'other' }, 'me')).toBe(false);
    expect(mayRecordAttempt('team', { assignedEmployeeId: 'teammate' }, 'me')).toBe(false);
    expect(mayRecordAttempt('all', { assignedEmployeeId: 'me' }, 'me')).toBe(false);
    expect(mayRecordAttempt('own', { assignedEmployeeId: null }, null)).toBe(false);
  });
});

describe('a pasted customer list', () => {
  it('lines from Excel (tabs) or typed with commas', () => {
    expect(parsePastedRows('Somchai, 0812345678, S012\n\nSuda\t0898765432\tSuda Rak\n')).toEqual([
      { name: 'Somchai', phone: '0812345678', employee: 'S012' },
      { name: 'Suda', phone: '0898765432', employee: 'Suda Rak' },
    ]);
  });

  it('needs a name and a phone number unless it is a CRM customer or an agency', () => {
    expect(readTargetRow({ name: 'Somchai', phone: '081 234 5678' })).toMatchObject({ name: 'Somchai', phone: '081 234 5678' });
    expect(readTargetRow({ phone: '0812345678' })).toEqual({ error: 'No name' });
    expect(readTargetRow({ name: 'Somchai' })).toEqual({ error: 'No phone number' });
    expect(readTargetRow({ name: 'Somchai', phone: '123' })).toEqual({ error: 'Not a phone number: 123' });
    expect(readTargetRow({ customerLeadId: 'L1' })).toMatchObject({ customerLeadId: 'L1' });
  });
});

// ── the service ──────────────────────────────────────────────────────────────

interface Opts {
  role?: string; position?: string | null; me?: string | null; team?: string[] | null;
  campaign?: any; targets?: any[]; calls?: any[]; employees?: any[]; leads?: any[]; callFirst?: any;
}

function makeSvc(o: Opts = {}) {
  const me = o.me === undefined ? 'emp-me' : o.me;
  const employees = o.employees ?? [{ id: 'emp-me', name: 'Me', code: 'S001' }, { id: 'emp-bob', name: 'Bob', code: 'S002' }];
  const targets = o.targets ?? [];
  const calls = o.calls ?? [];
  const createdCalls: any[] = [];
  const createdTargets: any[] = [];
  const updatedCalls: any[] = [];
  const audits: any[] = [];
  const inList = (v: any, where: any) => !where || !where.in || where.in.includes(v);
  const db = {
    employee: {
      findFirst: jest.fn(async () => (me ? { id: me, position: o.position ?? null } : null)),
      findUnique: jest.fn(async (a: any) => (employees.some((e) => e.id === a.where.id) ? { id: a.where.id, position: o.position ?? null } : null)),
      findMany: jest.fn(async () => employees),
    },
    callCampaign: {
      findUnique: jest.fn(async () => (o.campaign === undefined ? { id: 'camp1', name: 'Grand Opening - LOVE IT SHOWROOM', active: true, startsOn: null, endsOn: null } : o.campaign)),
    },
    callCampaignTarget: {
      findMany: jest.fn(async (a: any) => targets.filter((t) => !t.removedAt && inList(t.assignedEmployeeId, a.where?.assignedEmployeeId))),
      findFirst: jest.fn(async (a: any) => targets.find((t) => t.id === a.where.id && !t.removedAt) ?? null),
      createMany: jest.fn(async (a: any) => { createdTargets.push(...a.data); return { count: a.data.length }; }),
      update: jest.fn(async (a: any) => ({ ...targets.find((t) => t.id === a.where.id), ...a.data })),
    },
    callHistory: {
      findMany: jest.fn(async (a: any) => calls.filter((c) => inList(c.employeeId, a.where?.employeeId))),
      create: jest.fn(async (a: any) => { createdCalls.push(a.data); return { id: 'new-call', ...a.data }; }),
      findFirst: jest.fn(async () => o.callFirst ?? null),
      update: jest.fn(async (a: any) => { updatedCalls.push(a.data); return { ...o.callFirst, ...a.data }; }),
    },
    customerLead: { findMany: jest.fn(async () => o.leads ?? []) },
    agency: { findMany: jest.fn(async () => []) },
    user: { findMany: jest.fn(async () => [{ id: 'u-me', name: 'Me' }]) },
  };
  const calling = {
    decorate: jest.fn(async (rows: any[]) => rows.map((r) => ({
      ...r, employeeName: employees.find((e) => e.id === r.employeeId)?.name ?? null,
      matchedType: null, matchedName: null, matchedAgencyId: null, matchedLeadId: null, campaignName: null,
    }))),
  };
  const visibility = { teamEmployeeIds: jest.fn(async () => (o.team === undefined ? null : o.team)) };
  const audit = { log: jest.fn((...a: any[]) => { audits.push(a); }) };
  const svc = new SpecialTaskService(db as never, calling as never, visibility as never, audit as never);
  const user = { id: 'u-me', role: o.role ?? 'sales' } as never;
  return { svc, user, db, createdCalls, createdTargets, updatedCalls, audits };
}

const target = (over: any = {}) => ({
  id: 'T1', campaignId: 'camp1', customerLeadId: 'L1', agencyId: null, name: 'Khun A', phone: '0811111111', phoneKey: '811111111',
  assignedEmployeeId: 'emp-me', removedAt: null, ...over,
});
const row = (over: any = {}) => ({
  id: `h${++n}`, employeeId: 'emp-me', campaignId: 'camp1', campaignTargetId: 'T1', leadId: 'L1', agencyId: null,
  direction: 'outbound', fromNumber: null, toNumber: '0811111111', contactName: 'Khun A', status: 'completed',
  campaignCallStatus: 'called', campaignResponse: 'confirmed', provider: 'manual', summary: 'Will bring family',
  startedAt: new Date(at(0)), createdAt: new Date(at(0)), updatedAt: new Date(at(0)), createdById: 'u-me', ...over,
});

describe('the service: who sees what', () => {
  it('anyone outside sales and management is refused', async () => {
    const { svc, user } = makeSvc({ role: 'hr' });
    await expect(svc.report(user, 'camp1', {})).rejects.toThrow(NO_ACCESS_MESSAGE);
    await expect(svc.report(user, 'camp1', {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a salesperson reads only their own customers and calls, and asking for someone else changes nothing', async () => {
    const { svc, user, db } = makeSvc({ targets: [target(), target({ id: 'T2', assignedEmployeeId: 'emp-bob', customerLeadId: 'L2', phone: '0822222222' })] });
    const r = await svc.report(user, 'camp1', { employeeId: 'emp-bob' });
    expect(db.callCampaignTarget.findMany.mock.calls[0][0].where.assignedEmployeeId).toEqual({ in: ['emp-me'] });
    expect(db.callHistory.findMany.mock.calls[0][0].where.employeeId).toEqual({ in: ['emp-me'] });
    expect(r.customers.map((c) => c.targetId)).toEqual(['T1']);
    expect(r.access).toMatchObject({ level: 'own', mayManage: false, mayRecord: true });
  });

  it('a team lead reads their team, and is refused someone outside it', async () => {
    const { svc, user } = makeSvc({ role: 'closer', team: ['emp-me', 'emp-bob'] });
    await expect(svc.report(user, 'camp1', { employeeId: 'emp-zed' })).rejects.toBeInstanceOf(ForbiddenException);
    const r = await svc.report(user, 'camp1', { employeeId: 'emp-bob' });
    expect(r.access.level).toBe('team');
  });

  it('management reads everyone but cannot record or correct', async () => {
    const m = makeSvc({ role: 'staff', position: 'businessman', targets: [target()], calls: [row()] });
    const r = await m.svc.report(m.user, 'camp1', {});
    expect(r.access).toMatchObject({ level: 'all', mayManage: false, mayRecord: false });
    expect(r.customers[0].mayRecord).toBe(false);
    expect(r.calls[0].mayEdit).toBe(false);
    await expect(m.svc.recordAttempt(m.user, 'camp1', 'T1', { callStatus: 'called' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('the status and result filters narrow the lists, not the figures', async () => {
    const m = makeSvc({
      role: 'admin',
      targets: [target(), target({ id: 'T2', customerLeadId: 'L2', phone: '0822222222' })],
      calls: [row(), row({ campaignTargetId: 'T2', leadId: 'L2', toNumber: '0822222222', campaignCallStatus: 'busy', campaignResponse: null })],
    });
    const r = await m.svc.report(m.user, 'camp1', { result: 'confirmed' });
    expect(r.totals).toMatchObject({ assigned: 2, contacted: 2, confirmed: 1, pending: 1 });
    expect(r.customers.map((c) => c.targetId)).toEqual(['T1']);
    expect(r.calls).toHaveLength(1);
    await expect(m.svc.report(m.user, 'camp1', { callStatus: 'shouted' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('the service: recording attempts', () => {
  it('a salesperson records an attempt on their own customer: a call on the Call Log, naming the customer', async () => {
    const m = makeSvc({ targets: [target()] });
    await m.svc.recordAttempt(m.user, 'camp1', 'T1', { callStatus: 'no_answer', result: '', remark: '  rang twice ', employeeId: 'emp-bob' });
    expect(m.createdCalls[0]).toMatchObject({
      campaignId: 'camp1', campaignTargetId: 'T1', campaignCallStatus: 'no_answer', campaignResponse: null,
      status: 'missed', provider: 'manual', direction: 'outbound', toNumber: '0811111111', leadId: 'L1',
      employeeId: 'emp-me', summary: 'rang twice', createdById: 'u-me',
    });
    expect(m.audits[0].slice(1, 3)).toEqual(['create', 'call_history']);
    // The audit row carries the codes, never the customer's name or number.
    expect(JSON.stringify(m.audits[0])).not.toMatch(/Khun A|0811111111/);
  });

  it('not on someone else\'s customer, not without a status, not in the future, not once the event is closed', async () => {
    const other = makeSvc({ targets: [target({ assignedEmployeeId: 'emp-bob' })] });
    await expect(other.svc.recordAttempt(other.user, 'camp1', 'T1', { callStatus: 'called' })).rejects.toBeInstanceOf(ForbiddenException);
    const mine = makeSvc({ targets: [target()] });
    await expect(mine.svc.recordAttempt(mine.user, 'camp1', 'T1', {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(mine.svc.recordAttempt(mine.user, 'camp1', 'T1', { callStatus: 'called', result: 'yes please' })).rejects.toBeInstanceOf(BadRequestException);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    await expect(mine.svc.recordAttempt(mine.user, 'camp1', 'T1', { callStatus: 'called', calledAt: tomorrow })).rejects.toBeInstanceOf(BadRequestException);
    const closed = makeSvc({ targets: [target()], campaign: { id: 'camp1', name: 'x', active: false, startsOn: null, endsOn: null } });
    await expect(closed.svc.recordAttempt(closed.user, 'camp1', 'T1', { callStatus: 'called' })).rejects.toBeInstanceOf(BadRequestException);
    expect(mine.createdCalls).toHaveLength(0);
  });

  it('an admin may record for the assigned salesperson or anyone named', async () => {
    const m = makeSvc({ role: 'manager', targets: [target({ assignedEmployeeId: 'emp-bob' })] });
    await m.svc.recordAttempt(m.user, 'camp1', 'T1', { callStatus: 'called', result: 'interested' });
    expect(m.createdCalls[0]).toMatchObject({ employeeId: 'emp-bob', campaignResponse: 'interested', status: 'completed' });
  });

  it('an attempt is corrected by whoever made it; a call from the phone keeps the phone\'s time and status', async () => {
    const phoneCall = row({ provider: 'suremdm', createdById: null, employeeId: 'emp-me', status: 'completed' });
    const m = makeSvc({ callFirst: phoneCall });
    await m.svc.updateAttempt(m.user, 'camp1', phoneCall.id, { callStatus: 'busy', result: 'pending', calledAt: at(500) });
    expect(m.updatedCalls[0]).toEqual({ campaignCallStatus: 'busy', campaignResponse: 'pending' });
    const bob = makeSvc({ callFirst: row({ employeeId: 'emp-bob', createdById: 'u-bob' }) });
    await expect(bob.svc.updateAttempt(bob.user, 'camp1', 'x', { result: 'declined' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a salesperson links their call only to a customer of their own', async () => {
    const theirs = makeSvc({ callFirst: row({ campaignTargetId: null }), targets: [target({ assignedEmployeeId: 'emp-bob' })] });
    await expect(theirs.svc.updateAttempt(theirs.user, 'camp1', 'x', { targetId: 'T1' })).rejects.toBeInstanceOf(ForbiddenException);
    const mine = makeSvc({ callFirst: row({ campaignTargetId: null }), targets: [target()] });
    await mine.svc.updateAttempt(mine.user, 'camp1', 'x', { targetId: 'T1' });
    expect(mine.updatedCalls[0]).toEqual({ campaignTargetId: 'T1' });
  });
});

describe('the service: the customer list', () => {
  it('only an admin changes it', async () => {
    const m = makeSvc({ role: 'sales' });
    await expect(m.svc.addTargets(m.user, 'camp1', { rows: [{ name: 'A', phone: '0811111111' }] })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(m.svc.updateTarget(m.user, 'camp1', 'T1', { removed: true })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('adds pasted rows once each, with the salesperson by code, and says what it skipped', async () => {
    const m = makeSvc({ role: 'admin', targets: [target({ phoneKey: '811111111' })] });
    const r = await m.svc.addTargets(m.user, 'camp1', {
      rows: [
        { name: 'New One', phone: '0833333333', employee: 's002' },
        { name: 'Same number again', phone: '+66 83 333 3333' }, // duplicate within the paste
        { name: 'Already listed', phone: '081-111-1111' },       // duplicate of the list
        { name: 'No phone' },
        { name: 'Ghost seller', phone: '0844444444', employee: 'S999' },
      ] as never,
    });
    expect(r).toEqual({
      added: 1, duplicates: 2, skippedCount: 2,
      skipped: [{ row: 4, reason: 'No phone number' }, { row: 5, reason: 'Salesperson not found: S999' }],
    });
    expect(m.createdTargets[0]).toMatchObject({ name: 'New One', phoneKey: '833333333', assignedEmployeeId: 'emp-bob', createdById: 'u-me' });
    expect(m.audits[0].slice(1, 4)).toEqual(['create', CALL_TARGET_ENTITY, 'camp1']);
  });

  it('a CRM customer is added under its CRM name and number', async () => {
    const m = makeSvc({ role: 'admin', leads: [{ id: 'L7', name: 'Khun Seven', phone: null, mobile: '0877777777' }] });
    await m.svc.addTargets(m.user, 'camp1', { rows: [{ customerLeadId: 'L7' }], assignedEmployeeId: 'emp-me' });
    expect(m.createdTargets[0]).toMatchObject({ customerLeadId: 'L7', name: 'Khun Seven', phone: '0877777777', assignedEmployeeId: 'emp-me' });
  });
});

describe('the Excel file', () => {
  it('has the summary, sales performance, customers and the full call history, in Bangkok time', async () => {
    const m = makeSvc({ role: 'admin', targets: [target()], calls: [row({ startedAt: new Date('2026-12-06T07:00:00Z') })] });
    const { name, buffer } = await m.svc.exportWorkbook(m.user, 'camp1', {});
    expect(name).toBe('Grand-Opening-LOVE-IT-SHOWROOM.xlsx');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as never);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Sales performance', 'Customers', 'Call history']);
    const ch = wb.getWorksheet('Call history')!;
    expect((ch.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Event ID', 'Customer ID', 'Customer Name', 'Customer Phone', 'Sales Employee ID', 'Sales Employee Name',
      'Call Date and Time', 'Call Status', 'Invitation Result', 'Remark', 'Recorded / from the phone', 'Created By', 'Created At', 'Updated At',
    ]);
    const r2 = ch.getRow(2);
    expect(r2.getCell(8).value).toBe('Called');
    expect(r2.getCell(9).value).toBe('Confirmed');
    // 07:00 UTC is 14:00 in Bangkok, and Excel shows the wall clock.
    expect((r2.getCell(7).value as Date).toISOString()).toBe('2026-12-06T14:00:00.000Z');
  });
});

describe('the screens', () => {
  it('the page offers every filter of the spec and the Excel file', () => {
    const page = WEB('pages', 'CallCampaignsPage.tsx');
    for (const label of ['label="Sales employee"', 'label="Calls from"', 'label="Call status"', 'label="Invitation result"']) expect(page).toContain(label);
    expect(page).toContain("api.get(`/calls/campaigns/${current.id}/export`, { params, responseType: 'blob' })");
  });

  it('the dashboard shows the spec\'s figures', () => {
    const page = WEB('pages', 'CallCampaignsPage.tsx');
    for (const label of ['Customers assigned', 'Customers contacted', 'Call attempts', 'Successful contacts', 'Confirmed', 'Interested', 'Declined', 'Pending follow-ups', 'Contact completion']) {
      expect(page).toContain(`label="${label}"`);
    }
  });

  it('the special task routes are registered', () => {
    const mod = readFileSync(join(__dirname, '..', '..', 'src', 'calling', 'calling.module.ts'), 'utf8');
    expect(mod).toContain('controllers: [CallingController, SpecialTaskController]');
    expect(mod).toContain('SpecialTaskService]');
  });
});
