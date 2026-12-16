import { BadRequestException } from '@nestjs/common';
import { MeetingLogService, MEETING_LOG_CAP, officeVisitType } from '../../src/appointment/meeting-log.service';
import type { RequestUser } from '../../src/common/current-user.decorator';

/**
 * Meeting Log (owner, 2026-11-18: "Please fix this and sync data to be connected to this page").
 *
 * The tab read only `meeting_reports` (two rows on production, ever) and bounded a one-day window
 * with `lte` midnight at the start of that day. These tests run the service against a fake Prisma
 * that really evaluates the `where` it is given — so a range, a scope or a type filter that is
 * built wrong drops or keeps the rows it would drop or keep in Postgres, NULL semantics included.
 */

// ── a fake Prisma that evaluates where clauses ──────────────────────────────
const OPS = new Set(['in', 'notIn', 'not', 'gte', 'gt', 'lt', 'lte', 'has', 'hasSome', 'contains', 'startsWith', 'isNot', 'is', 'some', 'equals', 'mode']);
const num = (v: unknown) => new Date(v as string).getTime();

function matches(row: any, where: any): boolean {
  if (!where) return true;
  for (const [k, cond] of Object.entries(where)) {
    if (k === 'AND') { if (!(cond as any[]).every((c) => matches(row, c))) return false; continue; }
    if (k === 'OR') { if (!(cond as any[]).some((c) => matches(row, c))) return false; continue; }
    if (k === 'NOT') { if (matches(row, cond)) return false; continue; }
    if (!test(row?.[k], cond)) return false;
  }
  return true;
}

function test(v: any, cond: any): boolean {
  if (cond === null) return v == null;
  if (cond instanceof Date) return v != null && num(v) === cond.getTime();
  if (typeof cond !== 'object') return v === cond;
  const keys = Object.keys(cond);
  if (keys.length && keys.every((k) => OPS.has(k))) {
    for (const [op, x] of Object.entries(cond)) {
      switch (op) {
        case 'mode': break;
        case 'equals': if (!test(v, x)) return false; break;
        case 'in': if (v == null || !(x as any[]).includes(v)) return false; break;
        // SQL: NULL NOT IN (...) and NULL <> 'x' are not true — the reason the service spells out null.
        case 'notIn': if (v == null || (x as any[]).includes(v)) return false; break;
        case 'not': if (x === null ? v == null : v == null || test(v, x)) return false; break;
        case 'gte': if (v == null || num(v) < num(x)) return false; break;
        case 'gt': if (v == null || num(v) <= num(x)) return false; break;
        case 'lt': if (v == null || num(v) >= num(x)) return false; break;
        case 'lte': if (v == null || num(v) > num(x)) return false; break;
        case 'has': if (!Array.isArray(v) || !v.includes(x)) return false; break;
        case 'hasSome': if (!Array.isArray(v) || !(x as any[]).some((i) => v.includes(i))) return false; break;
        case 'contains': if (typeof v !== 'string' || !v.toLowerCase().includes(String(x).toLowerCase())) return false; break;
        case 'startsWith': if (typeof v !== 'string' || !v.startsWith(String(x))) return false; break;
        case 'isNot': if (x === null ? v == null : v != null && matches(v, x)) return false; break;
        case 'is': if (x === null ? v != null : v == null || !matches(v, x)) return false; break;
        case 'some': if (!Array.isArray(v) || !v.some((e) => matches(e, x))) return false; break;
      }
    }
    return true;
  }
  return v != null && matches(v, cond); // a relation
}

function table(rows: any[]) {
  const findMany = jest.fn(async (args: any = {}) => {
    let out = rows.filter((r) => matches(r, args.where));
    const order = Array.isArray(args.orderBy) ? args.orderBy[0] : args.orderBy;
    const key = order ? Object.keys(order)[0] : null;
    if (key) out = [...out].sort((a, b) => num(b[key]) - num(a[key]));
    return args.take ? out.slice(0, args.take) : out;
  });
  const count = jest.fn(async (args: any = {}) => rows.filter((r) => matches(r, args.where)).length);
  return { findMany, count };
}

type Data = Partial<Record<'appointment' | 'visitPlan' | 'officeVisit' | 'conversationLog' | 'agency' | 'user' | 'agencyStaff' | 'callHistory' | 'employee' | 'team', any[]>>;

function fakeDb(d: Data) {
  return {
    appointment: table(d.appointment ?? []),
    visitPlan: table(d.visitPlan ?? []),
    officeVisit: table(d.officeVisit ?? []),
    conversationLog: table(d.conversationLog ?? []),
    agency: table(d.agency ?? []),
    user: table(d.user ?? []),
    agencyStaff: table(d.agencyStaff ?? []),
    callHistory: table(d.callHistory ?? []),
    employee: table(d.employee ?? []),
    // Team.leaderId — who leads which team, read by the customer sight (2026-12-10)
    team: table(d.team ?? []),
  };
}

type Level = 'company' | 'team' | 'self';
function fakeVisibility(o: { level?: Level; employeeId?: string | null; teamUsers?: string[] | null; teamEmployees?: string[] | null } = {}) {
  return {
    levelFor: jest.fn().mockResolvedValue(o.level ?? 'self'),
    employeeIdFor: jest.fn().mockResolvedValue(o.employeeId ?? null),
    teamScope: jest.fn().mockResolvedValue(o.teamUsers ?? null),
    teamEmployeeIds: jest.fn().mockResolvedValue(o.teamEmployees ?? null),
  };
}

const svc = (d: Data, vis = fakeVisibility()) => {
  const db = fakeDb(d);
  return { service: new MeetingLogService(db as never, vis as never), db, vis };
};

const manager = { id: 'm1', role: 'manager', activeRole: 'manager', name: 'Boss' } as RequestUser;
const sales = (id = 'u1') => ({ id, role: 'sales', activeRole: 'sales', name: 'Seller' } as RequestUser);

// ── fixtures ────────────────────────────────────────────────────────────────
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const bkk = (ymdhm: string) => new Date(`${ymdhm}:00+07:00`);

function appt(id: string, o: Partial<any> = {}) {
  return {
    id, apptNo: `APT-${id}`, apptDate: day('2026-11-17'), startTime: bkk('2026-11-17T10:00'),
    apptType: 'showroom', meetingType: 'project_presentation', purpose: null, customerName: null,
    saleId: 'u1', closerId: null, createdById: 'u1', coSaleIds: [], contactPerson: null, deletedAt: null,
    agency: { name: 'Sunrise Realty' }, sale: { id: o.saleId ?? 'u1', name: 'Seller One' },
    report: { purpose: 'Present the new tower', attendees: 'Khun A, Khun B', result: 'Interested', nextAction: 'Send price list', topics: null, interestScore: 4, nextApptDate: null },
    ...o,
  };
}

function plan(id: string, o: Partial<any> = {}) {
  return {
    id, planDate: day('2026-11-17'), status: 'done', workflowTemplate: 'routine_visit', communicationType: null,
    communicationAt: null, actionType: null, purpose: ['visit'], outcome: null, nextActionType: 'visit_again',
    nextActionAt: null, employeeId: 'e1', agency: { name: 'Blue Bay Agency', code: 'BB1' }, employee: { id: o.employeeId ?? 'e1', name: 'Seller One' },
    checkin: { checkinAt: bkk('2026-11-17T14:00'), contactName: 'Khun C', contactPosition: 'Owner' },
    attendees: [],
    report: { purposes: ['close_sale'], summary: 'Talked about Q4', conversation: 'Will bring 2 clients', actionPlan: null, recipientName: null, interestLevel: 'high', nextVisitDate: null },
    ...o,
  };
}

function office(id: string, o: Partial<any> = {}) {
  return {
    id, visitNo: `OV-${id}`, visitAt: bkk('2026-11-17T11:00'), customerName: 'Mr. Walk', agencyId: null, newAgencyName: null,
    saleId: 'u1', saleIds: ['u1'], createdById: 'u1', closerId: null, purpose: 'agency_appointment,sign_agreement',
    location: 'office', meetingMode: null, note: null, result: 'Signed', nextAction: null, nextVisitDate: null,
    discussionTopics: [], feedback: null, agencyStaffId: null, deletedAt: null,
    ...o,
  };
}

const ids = (r: { rows: { id: string }[] }) => r.rows.map((x) => x.id).sort();
const oneDay = { from: '2026-11-17', to: '2026-11-17' };

describe('Meeting Log — sources', () => {
  it('lists an appointment meeting report, a site visit, a call, a text and an office visit, each mapped from its own fields', async () => {
    const { service } = svc({
      appointment: [appt('a1')],
      visitPlan: [
        plan('p1'),
        plan('p2', { workflowTemplate: 'call_appointment', communicationType: 'call', checkin: null, communicationAt: bkk('2026-11-17T09:00'),
          report: { purposes: [], summary: 'Asked about promo', conversation: 'Call back Friday', actionPlan: null, recipientName: 'Khun D', interestLevel: null, nextVisitDate: null } }),
        plan('p3', { workflowTemplate: 'call_appointment', communicationType: 'text', checkin: null, report: null, nextActionType: null }),
      ],
      officeVisit: [office('o1', { agencyId: 'ag1' })],
      agency: [{ id: 'ag1', name: 'Sunrise Realty' }],
      user: [{ id: 'u1', name: 'Seller One' }],
    });
    const out = await service.list(manager, oneDay);
    expect(ids(out)).toEqual(['appointment:a1', 'office_visit:o1', 'visit_plan:p1', 'visit_plan:p2', 'visit_plan:p3']);

    const by = Object.fromEntries(out.rows.map((r) => [r.id, r]));
    expect(by['appointment:a1']).toMatchObject({
      type: 'appointment', typeLabel: 'Showroom meeting', agencyName: 'Sunrise Realty', attendees: 'Khun A, Khun B',
      purpose: 'Present the new tower', result: 'Interested', nextAction: 'Send price list', interest: '4/5',
      sale: { name: 'Seller One', userId: 'u1', employeeId: null },
    });
    expect(by['visit_plan:p1']).toMatchObject({
      type: 'site_visit', typeLabel: 'Site visit', attendees: 'Khun C (Owner)', purpose: 'Close sale',
      discussion: 'Talked about Q4', result: 'Will bring 2 clients', nextAction: 'Visit again',
      // VisitPlan.employeeId is an EMPLOYEE id, and is passed as one.
      sale: { name: 'Seller One', userId: null, employeeId: 'e1' },
    });
    expect(by['visit_plan:p2']).toMatchObject({ type: 'call_text', typeLabel: 'Call', attendees: 'Khun D', result: 'Call back Friday' });
    // A report-less plan has blanks, not borrowed values.
    expect(by['visit_plan:p3']).toMatchObject({ typeLabel: 'Text', result: null, nextAction: null, discussion: null });
    expect(by['office_visit:o1']).toMatchObject({
      type: 'office_visit', agencyName: 'Sunrise Realty', customerName: 'Mr. Walk', purpose: 'Agency appointment, Sign agreement',
      result: 'Signed', nextAction: null, sale: { name: 'Seller One', userId: 'u1', employeeId: null },
    });
    expect(out).toMatchObject({ total: 5, capped: false, withNextAction: 3 });
  });

  // owner, 2026-12-15 (26): each row opens its agency, so it carries the agency's id
  it("carries each source's own agency id, and null where the record has none", async () => {
    const { service, db } = svc({
      appointment: [appt('a1', { agencyId: 'ag1' }), appt('a2')],
      visitPlan: [plan('p1', { agencyId: 'ag2' })],
      officeVisit: [office('o1', { agencyId: 'ag1' }), office('o2', { newAgencyName: 'Not yet an agency' })],
      callHistory: [{ id: 'c1', agencyId: 'ag2', employeeId: null, createdById: null, direction: 'inbound', status: 'completed', contactName: null, startedAt: bkk('2026-11-17T10:30'), createdAt: bkk('2026-11-17T10:31'), durationSec: 60, summary: null, followUp: null }],
      agency: [{ id: 'ag1', name: 'Sunrise Realty' }, { id: 'ag2', name: 'Blue Bay Agency' }],
    });
    const by = Object.fromEntries((await service.list(manager, oneDay)).rows.map((r) => [r.id, r.agencyId]));
    expect(by).toEqual({
      'appointment:a1': 'ag1', 'appointment:a2': null, 'visit_plan:p1': 'ag2', 'office_visit:o1': 'ag1', 'office_visit:o2': null, 'call_history:c1': 'ag2',
    });
    // asked of the database, not borrowed from somewhere else
    for (const t of [db.appointment, db.visitPlan]) expect(t.findMany.mock.calls[0][0].select.agencyId).toBe(true);
  });

  // "Done" is made since 2026-12-08: checked in, recorded or reported, before the last step is saved.
  it('lists a plan that was made but whose last step is still open', async () => {
    const { service } = svc({ visitPlan: [plan('p1', { status: 'pending' })] });
    expect((await service.list(manager, oneDay)).rows.map((r) => r.id)).toEqual(['visit_plan:p1']);
  });

  it('leaves out plans that were not made, deleted office visits, deleted appointments and appointments with no report', async () => {
    const { service } = svc({
      appointment: [appt('a1', { report: null }), appt('a2', { deletedAt: new Date() })],
      visitPlan: [plan('p1', { status: 'pending', report: null, checkin: null, communicationType: null }), plan('p2', { status: 'cancelled' })],
      officeVisit: [office('o1', { deletedAt: new Date() })],
    });
    expect((await service.list(manager, oneDay)).rows).toEqual([]);
  });

  it('fills a report-less plan from its conversation log, and ignores the log when the plan has a report', async () => {
    const { service } = svc({
      visitPlan: [plan('p1', { report: null, nextActionType: null }), plan('p2')],
      conversationLog: [
        { id: 'l1', visitPlanId: 'p1', createdAt: new Date('2026-11-17T08:00:00Z'), topic: 'Pricing', details: 'Went through the price list', result: 'Wants a discount', nextAction: 'Ask manager', interestLevel: 'medium', nextVisitDate: null },
        { id: 'l2', visitPlanId: 'p2', createdAt: new Date('2026-11-17T08:00:00Z'), topic: 'x', details: 'x', result: 'NOT THIS', nextAction: 'NOT THIS', interestLevel: null, nextVisitDate: null },
      ],
    });
    const out = await service.list(manager, oneDay);
    const by = Object.fromEntries(out.rows.map((r) => [r.id, r]));
    expect(by['visit_plan:p1']).toMatchObject({ result: 'Wants a discount', nextAction: 'Ask manager', discussion: 'Went through the price list', interest: 'Medium' });
    expect(by['visit_plan:p2'].result).toBe('Will bring 2 clients');
  });
});

describe('Meeting Log — a one-day window is the whole Bangkok day', () => {
  it('includes 06:30 and 23:00 Bangkok on the day and excludes 00:30 the next day (control)', async () => {
    const { service } = svc({
      appointment: [appt('a-in'), appt('a-next', { apptDate: day('2026-11-18') })],
      visitPlan: [plan('p-in'), plan('p-next', { planDate: day('2026-11-18') })],
      officeVisit: [
        office('o-early', { visitAt: bkk('2026-11-17T06:30') }), // 23:30 UTC on the 16th
        office('o-late', { visitAt: bkk('2026-11-17T23:00') }),
        office('o-next', { visitAt: bkk('2026-11-18T00:30') }), // still the 17th in UTC
      ],
    });
    const out = await service.list(manager, oneDay);
    expect(ids(out)).toEqual(['appointment:a-in', 'office_visit:o-early', 'office_visit:o-late', 'visit_plan:p-in']);
    expect(out.rows.find((r) => r.id === 'office_visit:o-late')!.day).toBe('2026-11-17');
  });

  it('the control day on its own returns exactly the rows the first window left out', async () => {
    const { service } = svc({
      appointment: [appt('a-next', { apptDate: day('2026-11-18') })],
      officeVisit: [office('o-late', { visitAt: bkk('2026-11-17T23:00') }), office('o-next', { visitAt: bkk('2026-11-18T00:30') })],
    });
    expect(ids(await service.list(manager, { from: '2026-11-18', to: '2026-11-18' }))).toEqual(['appointment:a-next', 'office_visit:o-next']);
  });

  it('refuses a backwards or unreal range instead of answering with an empty list', async () => {
    const { service } = svc({});
    await expect(service.list(manager, { from: '2026-11-18', to: '2026-11-17' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.list(manager, { from: '2026-02-30', to: '2026-03-01' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists newest first: later day first, later clock time first within a day', async () => {
    const { service } = svc({
      visitPlan: [plan('p16', { planDate: day('2026-11-16') })],
      officeVisit: [office('o-am', { visitAt: bkk('2026-11-17T09:00') }), office('o-pm', { visitAt: bkk('2026-11-17T16:00') })],
    });
    const out = await service.list(manager, { from: '2026-11-16', to: '2026-11-17' });
    expect(out.rows.map((r) => r.id)).toEqual(['office_visit:o-pm', 'office_visit:o-am', 'visit_plan:p16']);
  });
});

describe('Meeting Log — who sees what', () => {
  const data = (): Data => ({
    appointment: [appt('a-mine'), appt('a-other', { saleId: 'u2', createdById: 'u2' }), appt('a-cosale', { saleId: 'u2', createdById: 'u2', coSaleIds: ['u1'] })],
    visitPlan: [
      plan('p-mine'),
      plan('p-other', { employeeId: 'e2' }),
      plan('p-attended', { employeeId: 'e2', attendees: [{ employeeId: 'e1', employee: { name: 'Seller One' } }] }),
      plan('p-team', { employeeId: 'e3' }),
    ],
    officeVisit: [
      office('o-mine'),
      office('o-other', { saleId: 'u2', saleIds: ['u2'], createdById: 'u2' }),
      office('o-assigned', { saleId: 'u2', saleIds: ['u2', 'u1'], createdById: 'u2' }),
      office('o-team', { saleId: 'u3', saleIds: ['u3'], createdById: 'u3' }),
    ],
  });

  it('a salesperson sees only their own: user ids for appointments and office visits, their employee id for plans', async () => {
    const { service } = svc(data(), fakeVisibility({ level: 'self', employeeId: 'e1' }));
    expect(ids(await service.list(sales('u1'), oneDay))).toEqual([
      'appointment:a-cosale', 'appointment:a-mine', 'office_visit:o-assigned', 'office_visit:o-mine', 'visit_plan:p-attended', 'visit_plan:p-mine',
    ]);
  });

  it('a salesperson with no employee record still gets their office visits and appointments, and no plans', async () => {
    const { service, db } = svc(data(), fakeVisibility({ level: 'self', employeeId: null }));
    expect(ids(await service.list(sales('u1'), oneDay))).toEqual(['appointment:a-cosale', 'appointment:a-mine', 'office_visit:o-assigned', 'office_visit:o-mine']);
    expect(db.visitPlan.findMany).not.toHaveBeenCalled();
  });

  it('management sees everything — by the permanent role or by the active one', async () => {
    for (const user of [manager, { ...sales('u9'), activeRole: 'admin' } as RequestUser, { ...sales('u9'), role: 'super_admin' } as RequestUser]) {
      const { service, vis } = svc(data(), fakeVisibility({ level: 'self' }));
      expect((await service.list(user, oneDay)).rows).toHaveLength(11);
      expect(vis.levelFor).not.toHaveBeenCalled();
    }
  });

  // Rewritten 2026-12-10 (owner: "every seller can only see this customer and agency list"): the
  // team is opened by being the leader SET ON it (Team.leaderId), read through the shared customer
  // sight. The closer role or position alone no longer opens the team somebody belongs to.
  const team = { employee: [
    { id: 'e1', userId: 'u1', teamId: 't1', isActive: true },
    { id: 'e3', userId: 'u3', teamId: 't1', isActive: true },
  ] };
  it('the leader set on a team sees that team, not the whole company', async () => {
    const { service } = svc({ ...data(), ...team, team: [{ id: 't1', leaderId: 'e1', isActive: true }] }, fakeVisibility({ employeeId: 'e1' }));
    const out = ids(await service.list({ ...sales('u1'), role: 'closer', activeRole: 'closer' } as RequestUser, oneDay));
    expect(out).toContain('office_visit:o-team');
    expect(out).toContain('visit_plan:p-team');
    expect(out).not.toContain('office_visit:o-other');
    expect(out).not.toContain('visit_plan:p-other');
  });

  it('a closer who does not lead the team sees their own rows only', async () => {
    const { service } = svc({ ...data(), ...team, team: [{ id: 't1', leaderId: 'e9', isActive: true }] }, fakeVisibility({ employeeId: 'e1' }));
    const out = ids(await service.list({ ...sales('u1'), role: 'closer', activeRole: 'closer' } as RequestUser, oneDay));
    expect(out).not.toContain('office_visit:o-team');
    expect(out).toContain('visit_plan:p-mine');
  });
});

describe('Meeting Log — type filter and search', () => {
  const data = (): Data => ({
    appointment: [appt('a1')],
    visitPlan: [plan('p-site'), plan('p-legacy', { workflowTemplate: null }), plan('p-call', { workflowTemplate: 'call_appointment', communicationType: 'call' })],
    officeVisit: [
      office('o-walkin', { meetingMode: null }),
      office('o-gallery', { meetingMode: 'marina_office' }),
      office('o-online', { meetingMode: 'online_meeting' }),
      office('o-project', { location: 'project' }),
      office('o-gproject', { meetingMode: 'project_visit', location: 'office' }),
    ],
  });

  it.each([
    ['call_text', ['visit_plan:p-call']],
    // a legacy plan with no template is a physical visit (reporting-metrics R2), never dropped
    ['site_visit', ['visit_plan:p-legacy', 'visit_plan:p-site']],
    ['appointment', ['appointment:a1']],
    // the walk-in has meetingMode NULL — it must survive the "not online" test
    ['office_visit', ['office_visit:o-gallery', 'office_visit:o-walkin']],
    ['project_visit', ['office_visit:o-gproject', 'office_visit:o-project']],
    ['online_meeting', ['office_visit:o-online']],
  ])('type=%s returns only that type', async (type, expected) => {
    const { service } = svc(data());
    const out = await service.list(manager, { ...oneDay, type });
    expect(ids(out)).toEqual(expected);
    expect(out.rows.every((r) => r.type === type)).toBe(true);
  });

  it('the database filter and the label agree for every office visit', async () => {
    const { service } = svc(data());
    const out = await service.list(manager, oneDay);
    for (const r of out.rows.filter((x) => x.source === 'office_visit')) {
      const v = data().officeVisit!.find((o) => `office_visit:${o.id}` === r.id);
      expect(r.type).toBe(officeVisitType(v));
    }
  });

  it('refuses an unknown type', async () => {
    await expect(svc({}).service.list(manager, { ...oneDay, type: 'lunch' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('search matches the agency name on every source, and the customer name', async () => {
    const { service } = svc({
      appointment: [appt('a1'), appt('a2', { agency: { name: 'Other' } })],
      visitPlan: [plan('p1', { agency: { name: 'Sunrise East', code: 'SE' } }), plan('p2')],
      officeVisit: [office('o1', { agencyId: 'ag1', customerName: 'x' }), office('o2', { customerName: 'Sunrise family' }), office('o3', { customerName: 'Nobody' })],
      agency: [{ id: 'ag1', name: 'Sunrise Realty' }],
    });
    expect(ids(await service.list(manager, { ...oneDay, search: 'sunrise' }))).toEqual(['appointment:a1', 'office_visit:o1', 'office_visit:o2', 'visit_plan:p1']);
  });

  // 2026-12-08: "we need to see the report of the seller text ... make search box of the activities"
  it('search matches what was written on every source, and who wrote it; every word must be found', async () => {
    const report = (o: object) => ({ purposes: [], summary: null, conversation: null, problems: null, actionPlan: null, recipientName: null, interestLevel: null, nextVisitDate: null, ...o });
    const { service } = svc({
      appointment: [appt('a1', { report: { ...appt('x').report, result: 'Wants a sea view' } }), appt('a2')],
      visitPlan: [
        plan('p1', { report: report({ problems: 'No sea view left' }) }), plan('p2'),
        plan('p3', { report: null }), plan('p4', { report: report({ summary: 'sea only' }) }),
      ],
      officeVisit: [office('o1', { feedback: 'Sea VIEW please' }), office('o2')],
      conversationLog: [{ visitPlanId: 'p3', topic: 'Sea view units', details: null, result: null, nextAction: null, createdAt: bkk('2026-11-17T15:00') }],
      user: [{ id: 'u1', name: 'Seller One' }],
    });
    const found = ['appointment:a1', 'office_visit:o1', 'visit_plan:p1', 'visit_plan:p3'];
    expect(ids(await service.list(manager, { ...oneDay, search: 'view sea' }))).toEqual(found);
    expect(ids(await service.list(manager, { ...oneDay, search: 'seller one sea view' }))).toEqual(found);
    // the matched words are on the row: "Problems" had no place in the log before
    const out = await service.list(manager, { ...oneDay, search: 'no sea' });
    expect(out.rows.map((r) => r.discussion)).toEqual(['Problems: No sea view left']);
  });
});

describe('Meeting Log — empty sources and the cap', () => {
  it('every source empty is an empty list, not an error', async () => {
    const out = await svc({}).service.list(manager, oneDay);
    expect(out).toMatchObject({ rows: [], total: 0, capped: false, withNextAction: 0 });
  });

  it('one source empty does not hide the others', async () => {
    const out = await svc({ officeVisit: [office('o1')] }).service.list(manager, oneDay);
    expect(ids(out)).toEqual(['office_visit:o1']);
  });

  it('a capped list says so, counts the real total, and gives no With Next Action figure', async () => {
    const many = Array.from({ length: MEETING_LOG_CAP + 1 }, (_, i) => office(`o${String(i).padStart(4, '0')}`, { nextAction: i % 2 ? 'Call' : null }));
    const out = await svc({ officeVisit: many, visitPlan: [plan('p1')] }).service.list(manager, oneDay);
    expect(out.rows).toHaveLength(MEETING_LOG_CAP);
    expect(out).toMatchObject({ capped: true, total: MEETING_LOG_CAP + 2, withNextAction: null });
  });
});

// ── phone calls (owner, 2026-11-18: "Match real phone calls to agencies by phone number") ────
function call(id: string, o: Partial<any> = {}) {
  return {
    id, agencyId: 'ag1', employeeId: 'e1', createdById: null, direction: 'outbound', status: 'completed',
    contactName: 'Khun A', startedAt: bkk('2026-11-17T10:30'), createdAt: bkk('2026-11-17T10:31'),
    durationSec: 185, summary: null, followUp: null,
    ...o,
  };
}

describe('Meeting Log — phone calls linked to an agency', () => {
  const base = (): Data => ({
    agency: [{ id: 'ag1', name: 'Sunrise Realty' }],
    employee: [{ id: 'e1', name: 'Seller One' }, { id: 'e2', name: 'Seller Two' }, { id: 'e3', name: 'Seller Three' }],
    user: [{ id: 'u1', name: 'Seller One' }],
  });

  it('lists a linked, connected call as "Phone call": agency, staff member, time, and duration as the result - no purpose invented', async () => {
    const { service } = svc({ ...base(), callHistory: [call('c1')] });
    const out = await service.list(manager, oneDay);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({
      id: 'call_history:c1', source: 'call_history', type: 'phone_call', typeLabel: 'Phone call',
      day: '2026-11-17', agencyName: 'Sunrise Realty', attendees: 'Khun A',
      // CallHistory.employeeId is an EMPLOYEE id, and is passed as one.
      sale: { name: 'Seller One', userId: null, employeeId: 'e1' },
      purpose: null, discussion: null, result: 'Outgoing call · 3m 5s', nextAction: null, interest: null,
    });
    expect(new Date(out.rows[0].at!).toISOString()).toBe(bkk('2026-11-17T10:30').toISOString());
  });

  it('leaves out calls with no agency, calls that never connected, and missed calls (controls beside one that is listed)', async () => {
    const { service } = svc({ ...base(), callHistory: [
      call('c-in', { direction: 'inbound' }),
      call('c-manual', { durationSec: null, employeeId: null, createdById: 'u1' }),
      call('c-unlinked', { agencyId: null }),
      call('c-ring', { durationSec: 0 }),
      call('c-missed', { status: 'missed', direction: 'inbound', durationSec: null }),
    ] });
    const out = await service.list(manager, oneDay);
    expect(ids(out)).toEqual(['call_history:c-in', 'call_history:c-manual']);
    const by = Object.fromEntries(out.rows.map((r) => [r.id, r]));
    expect(by['call_history:c-in'].result).toBe('Incoming call · 3m 5s');
    // A manual entry with no employee record is shown under the USER who typed it, with no duration.
    expect(by['call_history:c-manual']).toMatchObject({ result: 'Outgoing call', sale: { name: 'Seller One', userId: 'u1', employeeId: null } });
  });

  it('the AI summary and follow-up, when a call has them, are its discussion and next action', async () => {
    const { service } = svc({ ...base(), callHistory: [call('c1', { summary: 'Asked for the new price list', followUp: 'Send prices' })] });
    expect((await service.list(manager, oneDay)).rows[0]).toMatchObject({ discussion: 'Asked for the new price list', nextAction: 'Send prices', purpose: null });
  });

  it('the Bangkok day: 23:00 on the day is in, 00:30 the next day is not', async () => {
    const { service } = svc({ ...base(), callHistory: [
      call('c-late', { startedAt: bkk('2026-11-17T23:00') }),
      call('c-next', { startedAt: bkk('2026-11-18T00:30') }),
    ] });
    expect(ids(await service.list(manager, oneDay))).toEqual(['call_history:c-late']);
    expect(ids(await service.list(manager, { from: '2026-11-18', to: '2026-11-18' }))).toEqual(['call_history:c-next']);
  });

  const scoped = (): Data => ({ ...base(), callHistory: [
    call('c-mine'),
    call('c-other', { employeeId: 'e2' }),
    call('c-team', { employeeId: 'e3' }),
    call('c-typed', { employeeId: null, createdById: 'u1' }),
  ] });

  it('a salesperson sees only their own calls: their employee id, or a manual entry they typed', async () => {
    const { service } = svc(scoped(), fakeVisibility({ level: 'self', employeeId: 'e1' }));
    expect(ids(await service.list(sales('u1'), oneDay))).toEqual(['call_history:c-mine', 'call_history:c-typed']);
  });

  it('the leader set on a team sees that team\'s calls, not the whole company (2026-12-10)', async () => {
    const { service } = svc({
      ...scoped(),
      employee: [{ id: 'e1', userId: 'u1', teamId: 't1', isActive: true }, { id: 'e3', userId: 'u3', teamId: 't1', isActive: true }],
      team: [{ id: 't1', leaderId: 'e1', isActive: true }],
    }, fakeVisibility({ employeeId: 'e1' }));
    const out = ids(await service.list({ ...sales('u1'), role: 'closer', activeRole: 'closer' } as RequestUser, oneDay));
    expect(out).toEqual(['call_history:c-mine', 'call_history:c-team', 'call_history:c-typed']);
  });

  it('management sees every call', async () => {
    const { service } = svc(scoped(), fakeVisibility({ level: 'self' }));
    expect((await service.list(manager, oneDay)).rows).toHaveLength(4);
  });

  it('type=phone_call returns only calls, and another type returns none of them', async () => {
    const { service, db } = svc({ ...base(), callHistory: [call('c1')], officeVisit: [office('o1')] });
    expect(ids(await service.list(manager, { ...oneDay, type: 'phone_call' }))).toEqual(['call_history:c1']);
    db.callHistory.findMany.mockClear();
    expect(ids(await service.list(manager, { ...oneDay, type: 'office_visit' }))).toEqual(['office_visit:o1']);
    expect(db.callHistory.findMany).not.toHaveBeenCalled();
  });

  it('search matches the agency name and the contact name', async () => {
    const { service } = svc({
      ...base(),
      agency: [{ id: 'ag1', name: 'Sunrise Realty' }, { id: 'ag2', name: 'Blue Bay' }],
      callHistory: [call('c1'), call('c2', { agencyId: 'ag2', contactName: 'Khun Sunrise' }), call('c3', { agencyId: 'ag2', contactName: 'Nobody' })],
    });
    expect(ids(await service.list(manager, { ...oneDay, search: 'sunrise' }))).toEqual(['call_history:c1', 'call_history:c2']);
  });

  it('calls count toward the cap, and a capped total counts them for real', async () => {
    const many = Array.from({ length: MEETING_LOG_CAP + 1 }, (_, i) => call(`c${String(i).padStart(4, '0')}`));
    const out = await svc({ ...base(), callHistory: many, officeVisit: [office('o1')] }).service.list(manager, oneDay);
    expect(out.rows).toHaveLength(MEETING_LOG_CAP);
    expect(out).toMatchObject({ capped: true, total: MEETING_LOG_CAP + 2, withNextAction: null });
  });
});
