import {
  FIRST_STATUSES, REMINDER_EVERY_MS, REMINDER_STOP_AFTER_MS, SALES_SUPPORT_SOURCE, SALES_SUPPORT_TAG, TOPIC_LABEL,
  discountText, dueRound, eventIdOf, groupByRequest, isTaken, openRequests, parseSalesSupport, pastCap, planRecipients, reminderMessage,
  reminderRef, reminderRound, requestIdOfSource, requestLink, requestMessage, salesSupportAskedBy, salesSupportDescription, salesSupportPriority,
  salesSupportTitle, salesSupportTypeName, supervisorIdsOf, takeVerdict, unitShort, unitText,
  type RequestTaskLine, type SalesSupportInput, type Staff,
} from './sales-support.rules';
import { AGENCY_TEAM_REQUEST_SOURCE } from '../task-link/task-link.rules';
import { isTeamRequestTask, groupTeamRequests, teamRequestSource } from '../task/agency-team-request.rules';

const MIN = 60_000;
const t0 = new Date('2026-12-28T03:00:00.000Z');
const at = (minutes: number) => new Date(t0.getTime() + minutes * MIN);

const staff = (id: string, name = id): Staff => ({ employeeId: id, userId: `u-${id}`, name });
const line = (id: string, requestId: string, emp: string, status = 'pending', createdAt = t0): RequestTaskLine => ({
  id, sourceId: `${requestId}:${emp}`, status, createdAt, assignedToId: emp, agencyId: 'a1',
});

const input = (over: Partial<SalesSupportInput> = {}): SalesSupportInput => ({
  requestId: 'r1', topic: 'discount', project: 'LOVEIT', building: 'A', floor: '12', room: 'A1203', quota: 'FQ', price: 3_500_000,
  requestedDiscount: 30_000, customerName: 'John Smith', message: 'Customer will pay today', agencyRef: 'AG-001', askedBy: 'Khun Agent', ...over,
});

describe('the contract with the team-request machinery', () => {
  it('its tasks are the source the Agency Requests page already lists as a Team request', () => {
    expect(SALES_SUPPORT_SOURCE).toBe(AGENCY_TEAM_REQUEST_SOURCE);
    const task = {
      id: 't1', title: 'x', status: 'pending', assignedToId: 'e1', createdAt: t0, tag: SALES_SUPPORT_TAG,
      ...teamRequestSource('r1', 'e1'),
    };
    expect(isTeamRequestTask(task)).toBe(true);
  });

  it('the people of one request are put back together by the request id, whoever they are', () => {
    const mk = (id: string, emp: string, request: string) => ({
      id, title: 'x', status: 'pending', assignedToId: emp, createdAt: t0, ...teamRequestSource(request, emp),
    });
    const groups = groupTeamRequests([mk('t1', 'e1', 'r1'), mk('t2', 'e2', 'r1'), mk('t3', 'e1', 'r2')]);
    expect(groups.map((g) => [g.id, g.tasks.length]).sort()).toEqual([['r1', 2], ['r2', 1]]);
  });

  it('the tag is not a Management category, so the Tasks page keeps the status buttons', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { managedIn } = require('../task/task-edit.rules');
    expect(managedIn({ tag: SALES_SUPPORT_TAG, type: 'auto', sourceType: SALES_SUPPORT_SOURCE, helpRequestId: null })).toBeNull();
  });

  it('names and references', () => {
    expect(eventIdOf('r1')).toBe('ssr:r1');
    expect(requestIdOfSource('r1:e9')).toBe('r1');
    expect(requestIdOfSource(null)).toBe('');
    expect(reminderRef('r1', 3)).toBe('r1:r3');
    expect(requestLink('r 1')).toBe('/advertising?tab=team&request=r%201');
  });
});

describe('parseSalesSupport', () => {
  const good = { requestId: 'c1d2e3f4-aaaa-bbbb-cccc-000011112222', topic: 'ready_to_buy', project: ' LOVEIT ', building: 'A', floor: 12, room: 'A1203', quota: 'FQ', price: 3500000, requestedDiscount: 30000, customerName: 'John', message: 'hi', agency: 'AG-001', byUser: { id: 'u', name: 'Khun Agent', isAgency: true } };

  it('reads a good event', () => {
    const r = parseSalesSupport(good);
    expect(r).toEqual({ ok: true, value: expect.objectContaining({ topic: 'ready_to_buy', project: 'LOVEIT', floor: '12', price: 3500000, requestedDiscount: 30000, agencyRef: 'AG-001', askedBy: 'Khun Agent' }) });
  });

  it('a request is never dropped for what we do not understand: unknown topic is other, a bad discount is not stated', () => {
    const r = parseSalesSupport({ ...good, topic: 'weird', requestedDiscount: 'lots', price: 0 });
    expect(r).toEqual({ ok: true, value: expect.objectContaining({ topic: 'other', requestedDiscount: 0, price: null }) });
    expect(parseSalesSupport({ ...good, requestedDiscount: -5 })).toMatchObject({ ok: true, value: { requestedDiscount: 0 } });
  });

  it('refuses a request with no usable id (it would break the task source, which splits on ":")', () => {
    expect(parseSalesSupport({ ...good, requestId: '' })).toEqual({ ok: false, error: 'missing requestId' });
    expect(parseSalesSupport({ ...good, requestId: 'a:b' })).toMatchObject({ ok: false });
    expect(parseSalesSupport({ ...good, requestId: undefined })).toMatchObject({ ok: false });
  });

  it('keeps the message to 500 characters and tolerates a missing user', () => {
    const r = parseSalesSupport({ requestId: 'r1', message: 'x'.repeat(900) });
    expect(r.ok && r.value.message).toHaveLength(500);
    expect(r.ok && r.value.askedBy).toBeNull();
  });
});

describe('words', () => {
  it('title: Sales support — agency — project room', () => {
    expect(salesSupportTitle('ABC Property', input())).toBe('Sales support — ABC Property — LOVEIT A1203');
    expect(salesSupportTitle('', input({ project: '', room: '' }))).toBe('Sales support — Unknown agency — unit not stated');
    expect(salesSupportTitle('x'.repeat(400), input()).length).toBe(200);
  });

  it('unit, discount', () => {
    expect(unitText(input())).toBe('LOVEIT · Building A · Floor 12 · Room A1203 · Quota FQ');
    expect(unitText(input({ project: '', building: '', floor: '', room: '', quota: '' }))).toBe('Unit not stated');
    expect(unitShort(input())).toBe('LOVEIT A1203');
    expect(discountText(input())).toBe('Wants ฿30,000 off ฿3,500,000 (0.9%)');
    expect(discountText(input({ price: null }))).toBe('Wants ฿30,000');
    expect(discountText(input({ requestedDiscount: 0 }))).toBe('Discount not stated');
  });

  it('description carries topic, unit, price, discount, customer, message, who asked and who is asked', () => {
    const d = salesSupportDescription(input(), { agencyName: 'ABC Property', agencyMatched: true, sellers: ['Anna'], managers: ['Boss'], fallback: null });
    expect(d).toContain(`Sales support asked for in Booking: ${TOPIC_LABEL.discount}.`);
    expect(d).toContain('Agency: ABC Property');
    expect(d).toContain('Asked by: Khun Agent');
    expect(d).toContain('Unit: LOVEIT · Building A · Floor 12 · Room A1203 · Quota FQ');
    expect(d).toContain('List price: ฿3,500,000');
    expect(d).toContain('Wants ฿30,000 off ฿3,500,000');
    expect(d).toContain('Customer: John Smith');
    expect(d).toContain('Message: Customer will pay today');
    expect(d).toContain('Seller: Anna · Manager: Boss');
    expect(d).toContain('every 5 minutes');
    expect(d).not.toContain('not found in Agency Care');
  });

  it('description says when the agency is not ours or the managers stood in', () => {
    const base = { agencyName: 'AG-9', sellers: [], managers: ['Boss'] };
    expect(salesSupportDescription(input(), { ...base, agencyMatched: false, fallback: 'unmatched' })).toContain('(not found in Agency Care - check its code or name)');
    expect(salesSupportDescription(input(), { ...base, agencyMatched: false, fallback: 'unmatched' })).toContain('only the managers were asked');
    expect(salesSupportDescription(input(), { ...base, agencyMatched: true, fallback: 'no_seller' })).toContain('no active seller');
    expect(salesSupportDescription(input(), { ...base, agencyMatched: true, fallback: 'no_manager' })).toContain('Nobody is set as the seller');
  });

  it('priority: ready to buy is urgent, the rest high', () => {
    expect(salesSupportPriority('ready_to_buy')).toBe('urgent');
    expect(salesSupportPriority('discount')).toBe('high');
    expect(salesSupportPriority('other')).toBe('high');
  });

  it('messages', () => {
    const m = requestMessage(input({ message: 'Please call me' }), 'ABC Property');
    expect(m.title).toBe('Sales support · ABC Property');
    expect(m.body).toBe(`${TOPIC_LABEL.discount} · LOVEIT A1203\nJohn Smith · Wants ฿30,000 off ฿3,500,000 (0.9%)\n“Please call me”`);
    const r = reminderMessage(input(), 'ABC Property', 3);
    expect(r.title).toBe('⏰ Sales support still waiting (15 min) · ABC Property');
    expect(r.body).toContain('Nobody has taken it yet');
  });

  it('the page names the type and the asker for these tasks only', () => {
    expect(salesSupportTypeName(SALES_SUPPORT_TAG)).toBe('Sales support');
    expect(salesSupportTypeName('call')).toBeNull();
    expect(salesSupportAskedBy(SALES_SUPPORT_TAG, 'ABC')).toEqual({ name: 'ABC (via Booking)' });
    expect(salesSupportAskedBy('call', 'ABC')).toBeNull();
  });
});

describe('who is asked', () => {
  const anna = staff('anna'), ben = staff('ben'), boss = staff('boss'), lead = staff('lead'), mgr1 = staff('mgr1'), mgr2 = staff('mgr2');

  it('the seller and the seller\'s manager, each once, sellers first', () => {
    const plan = planRecipients({ agencyMatched: true, sellers: [anna, ben], supervisors: [boss, lead], fallback: [mgr1] });
    expect(plan.fallback).toBeNull();
    expect(plan.recipients.map((r) => [r.employeeId, r.roles])).toEqual([
      ['anna', ['seller']], ['ben', ['seller']], ['boss', ['manager']], ['lead', ['manager']],
    ]);
  });

  it('a manager who is also the seller gets ONE task, with both roles', () => {
    const plan = planRecipients({ agencyMatched: true, sellers: [anna], supervisors: [anna, boss], fallback: [] });
    expect(plan.recipients.map((r) => [r.employeeId, r.roles])).toEqual([['anna', ['seller', 'manager']], ['boss', ['manager']]]);
  });

  it('two managers who are one person are counted once', () => {
    const plan = planRecipients({ agencyMatched: true, sellers: [anna], supervisors: [boss, { ...boss }], fallback: [] });
    expect(plan.recipients.filter((r) => r.employeeId === 'boss')).toHaveLength(1);
  });

  it('no active seller: the managers (and nobody else)', () => {
    const plan = planRecipients({ agencyMatched: true, sellers: [], supervisors: [], fallback: [mgr1, mgr2] });
    expect(plan.fallback).toBe('no_seller');
    expect(plan.recipients.map((r) => [r.employeeId, r.roles])).toEqual([['mgr1', ['manager']], ['mgr2', ['manager']]]);
  });

  it('an agency we cannot match: the managers only', () => {
    const plan = planRecipients({ agencyMatched: false, sellers: [anna], supervisors: [boss], fallback: [mgr1] });
    expect(plan.fallback).toBe('unmatched');
    expect(plan.recipients.map((r) => r.employeeId)).toEqual(['mgr1']);
  });

  it('a seller nobody is above: the company\'s managers stand in, so a manager always sees it', () => {
    const plan = planRecipients({ agencyMatched: true, sellers: [anna], supervisors: [], fallback: [mgr1] });
    expect(plan.fallback).toBe('no_manager');
    expect(plan.recipients.map((r) => [r.employeeId, r.roles])).toEqual([['anna', ['seller']], ['mgr1', ['manager']]]);
  });

  it('nobody at all is an empty list, not an error', () => {
    expect(planRecipients({ agencyMatched: true, sellers: [], supervisors: [], fallback: [] })).toEqual({ recipients: [], fallback: 'no_seller' });
  });

  it('supervisors: whom the seller reports to, and the leader of their team - never themselves', () => {
    expect(supervisorIdsOf([
      { employeeId: 'anna', reportsToId: 'boss', teamLeaderId: 'lead' },
      { employeeId: 'ben', reportsToId: 'boss', teamLeaderId: 'ben' }, // leads their own team
    ])).toEqual(['boss', 'lead']);
    expect(supervisorIdsOf([{ employeeId: 'ben', reportsToId: null, teamLeaderId: 'ben' }])).toEqual([]);
    expect(supervisorIdsOf([{ employeeId: 'ben', reportsToId: null, teamLeaderId: null }])).toEqual([]);
  });
});

describe('taken', () => {
  it('open while every task is still in its first status', () => {
    expect(isTaken(['pending', 'pending'])).toBe(false);
    expect(isTaken(['pending', 'overdue'])).toBe(false);
    expect(FIRST_STATUSES).toEqual(['pending', 'overdue']);
  });

  it('taken the moment ANY one of them has left it - started, done, or cancelled', () => {
    for (const s of ['in_progress', 'done', 'cancelled', 'waiting', 'submitted']) expect(isTaken(['pending', s])).toBe(true);
  });

  it('nothing at all is not taken', () => {
    expect(isTaken([])).toBe(false);
  });

  it('takeVerdict: take, already mine, or taken by somebody else', () => {
    const open = [line('t1', 'r1', 'anna'), line('t2', 'r1', 'boss')];
    expect(takeVerdict('anna', open)).toEqual({ kind: 'take', taskId: 't1' });
    expect(takeVerdict('nobody', open)).toBeNull();
    const mine = [line('t1', 'r1', 'anna', 'in_progress'), line('t2', 'r1', 'boss')];
    expect(takeVerdict('anna', mine)).toEqual({ kind: 'mine', taskId: 't1' });
    expect(takeVerdict('boss', mine)).toEqual({ kind: 'taken', taskId: 't2', by: 'anna' });
  });
});

describe('reminder rounds', () => {
  it('round n = floor(age / 5 min); 0 in the first five minutes', () => {
    expect(REMINDER_EVERY_MS).toBe(5 * MIN);
    expect(reminderRound(t0, at(0))).toBe(0);
    expect(reminderRound(t0, new Date(t0.getTime() + 5 * MIN - 1))).toBe(0);
    expect(reminderRound(t0, at(5))).toBe(1);
    expect(reminderRound(t0, at(14.9))).toBe(2);
    expect(reminderRound(t0, at(15))).toBe(3);
    expect(reminderRound(t0, at(-3))).toBe(0); // a clock a little behind never goes negative
  });

  it('a reminder is due from round 1 and not before', () => {
    expect(dueRound(t0, at(4))).toBeNull();
    expect(dueRound(t0, at(5))).toBe(1);
    expect(dueRound(t0, at(7))).toBe(1); // every minute of round 1 asks for round 1, and the outbox swallows the repeats
    expect(dueRound(t0, at(10))).toBe(2);
  });

  it('after a long outage the current round is sent, not one for each round missed', () => {
    expect(dueRound(t0, at(125))).toBe(25);
  });

  it('stops after 24 hours', () => {
    expect(REMINDER_STOP_AFTER_MS).toBe(24 * 60 * MIN);
    expect(pastCap(t0, at(24 * 60))).toBe(false);
    expect(dueRound(t0, at(24 * 60))).toBe(288);
    expect(pastCap(t0, at(24 * 60 + 1))).toBe(true);
    expect(dueRound(t0, at(24 * 60 + 1))).toBeNull();
  });

  it('the reference differs by round, so the outbox lets each round through once', () => {
    expect(new Set([1, 2, 3].map((n) => reminderRef('r1', n))).size).toBe(3);
    expect(reminderRef('r1', 2)).toBe(reminderRef('r1', 2));
  });
});

describe('open requests', () => {
  it('groups the tasks of a request, finds when it was made, and its round', () => {
    const lines = [
      line('t1', 'r1', 'anna', 'pending', at(0)), line('t2', 'r1', 'boss', 'pending', at(0.1)),
      line('t3', 'r2', 'anna', 'pending', at(6)),
    ];
    const open = openRequests(lines, at(12));
    expect(open.map((o) => [o.requestId, o.tasks.length, o.round])).toEqual([['r2', 1, 1], ['r1', 2, 2]]);
    expect(open.find((o) => o.requestId === 'r1')!.createdAt).toEqual(at(0));
  });

  it('a request taken by anybody is not open - for everybody on it', () => {
    const lines = [line('t1', 'r1', 'anna', 'in_progress'), line('t2', 'r1', 'boss', 'pending')];
    expect(openRequests(lines, at(12))).toEqual([]);
  });

  it('a request past 24 hours is not open', () => {
    expect(openRequests([line('t1', 'r1', 'anna')], at(24 * 60 + 5))).toEqual([]);
  });

  it('tasks of no request are ignored', () => {
    expect(groupByRequest([{ sourceId: null, createdAt: t0 }])).toEqual([]);
  });
});
