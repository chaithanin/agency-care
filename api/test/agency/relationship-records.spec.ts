import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { AgencyService } from '../../src/agency/agency.service';
import { AgencyController } from '../../src/agency/agency.controller';
import {
  RELATIONSHIP_FIGURES, appointmentWritten, chatRecord, isRelationshipFigure, planRecord,
} from '../../src/agency/relationship-records.rules';
import { taskFigures } from '../../../web/src/utils/agencyHistory';
import { commissionRecords, recordHref, taskRecords } from '../../../web/src/utils/relationshipRecords';

/**
 * "History with us" on the agency page: each card opens the records it counts, with the report text
 * (owner, 15 Dec). Eleven of the twelve cards only switched tab and "Chats opened" opened nothing.
 *
 * These run the real `relationship` and `relationshipRecords` over a small database that APPLIES each
 * query's where, so a card and the list it opens are compared on the same rows through the filters
 * the code sends - and the list of a seller is checked against the agency history's sight rule.
 */

type Row = Record<string, any>;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (cond as Row[]).every((w) => matches(row, w));
    // SQL NOT: never true on a NULL column (common/activity-label keyedAsWhere, 2026-12-27)
    if (k === 'NOT' && cond && !Array.isArray(cond) && Object.keys(cond as Row).length === 1 && !['OR', 'AND', 'NOT'].includes(Object.keys(cond as Row)[0])) {
      const [f] = Object.keys(cond as Row);
      return row[f] !== null && row[f] !== undefined && !matches(row, cond as Row);
    }
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (typeof cond === 'object' && !Array.isArray(cond)) {
      // `equals`, case-insensitive when asked (keyedAsWhere, 2026-12-27)
      if ('equals' in (cond as Row)) { const c = cond as Row; return v !== null && v !== undefined && (c.mode === 'insensitive' ? String(v).toLowerCase() === String(c.equals).toLowerCase() : v === c.equals); }
      const ops = Object.keys(cond);
      const OPS = ['in', 'notIn', 'not', 'gte', 'gt', 'lt', 'lte', 'isNot'];
      if (ops.length && ops.every((o) => OPS.includes(o))) {
        return ops.every((o) => {
          const c = (cond as Row)[o];
          switch (o) {
            case 'in': return (c as unknown[]).includes(v);
            case 'notIn': return v !== null && v !== undefined && !(c as unknown[]).includes(v);
            case 'not': return c === null ? v != null : v != null && v !== c;
            case 'gte': return v != null && +v >= +c;
            case 'gt': return v != null && +v > +c;
            case 'lt': return v != null && +v < +c;
            case 'lte': return v != null && +v <= +c;
            case 'isNot': return c === null ? v != null : v == null || !matches(v, c);
            default: return false;
          }
        });
      }
      return matches(v ?? {}, cond);
    }
    return v === cond;
  });
}

function fakeDb(tables: Record<string, Row[]>) {
  const model = (name: string) => {
    const rows = () => tables[name] ?? [];
    return {
      findMany: jest.fn(async (q: Row = {}) => {
        const out = rows().filter((r) => matches(r, q.where));
        return typeof q.take === 'number' ? out.slice(0, q.take) : out;
      }),
      findFirst: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      findUnique: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      count: jest.fn(async (q: Row = {}) => rows().filter((r) => matches(r, q.where)).length),
      aggregate: jest.fn(async (q: Row = {}) => ({
        _sum: { amount: rows().filter((r) => matches(r, q.where)).reduce((n, r) => n + Number(r.amount ?? 0), 0) || null },
      })),
    };
  };
  const cache = new Map<string, ReturnType<typeof model>>();
  return new Proxy({}, {
    get: (_t, name: string) => {
      if (!cache.has(name)) cache.set(name, model(name));
      return cache.get(name);
    },
  }) as any;
}

const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;
const SELLER = { id: 'u-me', role: 'sales', activeRole: 'sales' } as never;
const SELLER_SIGHT = { all: false, employeeIds: ['e-me'], userIds: ['u-me'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] };

function service(db: unknown, sight: unknown = { all: true }) {
  const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  (svc as unknown as { sightSvc: unknown }).sightSvc = { assertAgency: async () => undefined, sightFor: async () => sight };
  return svc;
}

const STAGES = [
  { key: 'completed', isWon: true, isLost: false },
  { key: 'cancelled', isWon: false, isLost: true },
  { key: 'booking', isWon: false, isLost: false },
];
const plan = (id: string, status: string, workflowTemplate: string | null, over: Row = {}): Row => ({
  id, agencyId: 'ag1', planDate: new Date('2026-11-02'), planTime: null, status, workflowTemplate, purpose: [],
  report: null, checkin: null, communicationType: null, plannedCommunicationType: null, note: null,
  employee: { id: 'e-me', name: 'Naam', userId: 'u-me' }, attendees: [], ...over,
});
const deal = (id: string, status: string, over: Row = {}): Row => ({
  id, agencyId: 'ag1', deletedAt: null, status, unitCount: 1, sellingPrice: 3_000_000, discount: 0, projectName: 'Sky',
  dealType: 'sale', rentMonthly: null, rentMonths: null, createdAt: new Date('2026-11-03'), soldAt: null,
  contractDate: null, bookingDate: null, leadId: null, saleId: null, closerId: null, createdById: null, ...over,
});
const lead = (id: string, ownerIds: string[], over: Row = {}): Row => ({
  id, agencyId: 'ag1', name: `Customer ${id}`, createdAt: new Date('2026-10-01'), ownerIds, closerIds: [], teamId: null,
  primaryType: 'lead', leadType: null, status: 'active', dealStages: [], ...over,
});
const officeVisit = (id: string, over: Row = {}): Row => ({
  id, agencyId: 'ag1', deletedAt: null, visitAt: new Date('2026-11-01T03:00:00Z'), purpose: 'walk_in', status: 'completed',
  customerName: 'Walk-in buyer', saleId: null, saleIds: [], createdById: 'u-x', leadId: null, appointmentId: null,
  note: null, result: null, nextAction: null, feedback: null, photos: [], projectId: null, ...over,
});

function db(extra: Record<string, Row[]> = {}) {
  return fakeDb({
    dealStage: STAGES,
    booking: [
      deal('b-won-mine', 'completed', { unitCount: 2, saleId: 'u-me', leadId: 'l-mine', contractDate: new Date('2026-11-20') }),
      deal('b-won-other', 'completed', { saleId: 'u-other', leadId: 'l-other' }),
      deal('b-open', 'booking'),
      deal('b-lost', 'cancelled'),                                         // control: lost, on neither list
      deal('b-deleted', 'completed', { deletedAt: new Date('2026-11-04') }), // control: deleted
    ],
    dealFollowUp: [
      { bookingId: 'b-won-mine', note: 'Transfer booked for January', createdAt: new Date('2026-11-21') },
      { bookingId: 'b-won-other', note: 'Private: price agreed', createdAt: new Date('2026-11-21') },
    ],
    customerLead: [lead('l-mine', ['e-me']), lead('l-other', ['e-other']), lead('l-elsewhere', ['e-me'], { agencyId: 'ag2' })],
    customerRecord: [
      { customerLeadId: 'l-mine', kind: 'note', data: { note: 'Wants a sea view' }, createdAt: new Date('2026-11-05') },
      { customerLeadId: 'l-other', kind: 'note', data: { note: 'Budget 5M, not to share' }, createdAt: new Date('2026-11-05') },
    ],
    officeVisit: [
      officeVisit('ov-agency', { purpose: 'agency_meeting', result: 'Agreed a co-broke', customerName: 'Agency team' }),
      officeVisit('ov-other', { leadId: 'l-other', result: 'Signed the reservation' }),
      officeVisit('ov-from-appt', { appointmentId: 'a-gallery' }),
      officeVisit('ov-deleted', { deletedAt: new Date('2026-11-05') }), // control
    ],
    appointment: [
      { id: 'a-legacy', agencyId: 'ag1', deletedAt: null, status: 'completed', apptDate: new Date('2026-10-10'), saleId: 'u-me',
        createdById: 'u-me', customerName: 'Old form', purpose: 'Project tour', notes: null,
        report: { purpose: null, result: 'Liked tower B', nextAction: 'Send prices', remarks: null } },
      { id: 'a-gallery', agencyId: 'ag1', deletedAt: null, status: 'checked_in', apptDate: new Date('2026-10-11'), saleId: null, createdById: 'u-x' },
      { id: 'a-pending', agencyId: 'ag1', deletedAt: null, status: 'pending', apptDate: new Date('2026-12-01'), saleId: null, createdById: 'u-x' },
    ],
    visitPlan: [
      plan('p-visit', 'done', 'routine_visit', { report: { id: 'r1', summary: 'Met the owner, 3 agents', conversation: null, problems: null, actionPlan: null } }),
      plan('p-legacy', 'done', null),
      plan('p-call', 'done', 'call_appointment', { communicationType: 'call', callNote: 'Confirmed Friday' }),
      plan('p-pending', 'pending', 'call_appointment'),  // control: not made
      plan('p-cancel', 'cancelled', 'routine_visit'),    // control
    ],
    conversationLog: [{ visitPlanId: 'p-legacy', topic: 'Commission', details: 'Asked for 3%', customerNeeds: null, result: null, nextAction: null, createdAt: new Date('2026-11-02') }],
    callHistory: [
      { id: 'c-agency', agencyId: 'ag1', leadId: null, direction: 'outbound', status: 'completed', durationSec: 95, employeeId: 'e-me',
        contactName: 'Khun Somchai', summary: 'Talked about the launch', followUp: null, startedAt: new Date('2026-11-03T04:00:00Z'), createdAt: new Date('2026-11-03T04:00:00Z') },
      { id: 'c-other', agencyId: 'ag1', leadId: 'l-other', direction: 'outbound', status: 'completed', durationSec: 60, employeeId: 'e-other',
        contactName: 'Customer l-other', summary: 'Discount asked', followUp: null, startedAt: new Date('2026-11-04T04:00:00Z'), createdAt: new Date('2026-11-04T04:00:00Z') },
      { id: 'c-missed', agencyId: 'ag1', leadId: null, direction: 'outbound', status: 'missed', durationSec: 0, createdAt: new Date('2026-11-05') }, // control
      { id: 'c-in', agencyId: 'ag1', leadId: null, direction: 'inbound', status: 'completed', durationSec: 30, createdAt: new Date('2026-11-05') },  // control
    ],
    auditLog: [
      { id: 'au1', entity: 'agency', entityId: 'ag1', action: 'communication', userId: 'u-me', createdAt: new Date('2026-11-06T02:00:00Z'), metadata: { channel: 'line' } },
      { id: 'au2', entity: 'agency', entityId: 'ag1', action: 'communication', userId: 'u-me', createdAt: new Date('2026-11-07T02:00:00Z'), metadata: { channel: 'whatsapp' } },
      { id: 'au3', entity: 'agency', entityId: 'ag2', action: 'communication', createdAt: new Date('2026-11-07'), metadata: {} }, // control
    ],
    employee: [{ id: 'e-me', name: 'Naam', userId: 'u-me' }, { id: 'e-other', name: 'Ploy', userId: 'u-other' }],
    user: [{ id: 'u-me', name: 'Naam' }, { id: 'u-other', name: 'Ploy' }],
    ...extra,
  });
}

describe('every card lists exactly what it counts', () => {
  it.each([
    ['won', 'dealsWon'],
    ['open', 'openDeals'],
    ['customers', 'customersBrought'],
    ['visitedUs', 'theyVisitedUs'],
    ['visits', 'visitsWeMade'],
    ['calls', 'callsWeMade'],
    ['chats', 'chatsOpened'],
  ] as const)('%s: as many rows as the figure %s', async (figure, field) => {
    const svc = service(db());
    const r: any = await svc.relationship(MGR, 'ag1');
    const list = await svc.relationshipRecords(MGR, 'ag1', figure);
    expect(r[field]).toBeGreaterThan(0); // the case is not vacuous
    expect(list.total).toBe(r[field]);
    expect(list.rows).toHaveLength(r[field]);
    expect(list.truncated).toBe(false);
    expect(list.basis).toEqual(expect.any(String));
  });

  it('units sold is the units on the won deals listed', async () => {
    const svc = service(db());
    const r: any = await svc.relationship(MGR, 'ag1');
    const list = await svc.relationshipRecords(MGR, 'ag1', 'won');
    expect(list.rows.reduce((n, x) => n + (x.units ?? 0), 0)).toBe(r.unitsSold);
    expect(list.rows.map((x) => x.id).sort()).toEqual(['b-won-mine', 'b-won-other']);
  });

  it('"They visited us": an appointment that made an office visit is listed once, as the visit', async () => {
    const list = await service(db()).relationshipRecords(MGR, 'ag1', 'visitedUs');
    expect(list.rows.map((x) => x.id).sort()).toEqual(['a-legacy', 'ov-agency', 'ov-from-appt', 'ov-other']);
  });

  it('calls are the Call / Text activities and the connected outgoing phone calls', async () => {
    const list = await service(db()).relationshipRecords(MGR, 'ag1', 'calls');
    expect(list.rows.map((x) => `${x.source}:${x.id}`).sort()).toEqual(['phone_call:c-agency', 'phone_call:c-other', 'plan:p-call']);
  });

  it('"Chats opened" finally opens something: who opened which chat, and when', async () => {
    const list = await service(db()).relationshipRecords(MGR, 'ag1', 'chats');
    expect(list.rows.map((x) => x.title)).toEqual(['WhatsApp opened from the agency page', 'LINE opened from the agency page']);
    expect(list.rows[0].who).toEqual([{ name: 'Naam', userId: 'u-me' }]);
  });
});

describe('with the report text', () => {
  it('a visit carries its report, a legacy visit its conversation, a call its confirmation note', async () => {
    const svc = service(db());
    const visits = await svc.relationshipRecords(MGR, 'ag1', 'visits');
    expect(visits.rows.find((x) => x.id === 'p-visit')?.report).toBe('Met the owner, 3 agents');
    expect(visits.rows.find((x) => x.id === 'p-legacy')?.report).toContain('Asked for 3%');
    const calls = await svc.relationshipRecords(MGR, 'ag1', 'calls');
    expect(calls.rows.find((x) => x.id === 'p-call')?.report).toContain('Confirmed Friday');
    expect(calls.rows.find((x) => x.id === 'c-agency')?.report).toBe('Talked about the launch');
  });

  it('an office visit its result, an appointment its meeting report, a customer the latest note, a deal its latest follow-up', async () => {
    const svc = service(db());
    const came = await svc.relationshipRecords(MGR, 'ag1', 'visitedUs');
    expect(came.rows.find((x) => x.id === 'ov-other')?.report).toContain('Signed the reservation');
    expect(came.rows.find((x) => x.id === 'a-legacy')?.report).toBe('Result: Liked tower B\nNext action: Send prices');
    const customers = await svc.relationshipRecords(MGR, 'ag1', 'customers');
    expect(customers.rows.find((x) => x.id === 'l-mine')?.report).toBe('Wants a sea view');
    const won = await svc.relationshipRecords(MGR, 'ag1', 'won');
    expect(won.rows.find((x) => x.id === 'b-won-mine')?.report).toBe('Transfer booked for January');
  });
});

describe('a seller sees the rows, not another seller\'s customer\'s words (timeline-sight)', () => {
  const asSeller = () => service(db(), SELLER_SIGHT);

  it('customers: both are listed and counted; the other seller\'s has no note and no link', async () => {
    const list = await asSeller().relationshipRecords(SELLER, 'ag1', 'customers');
    expect(list.total).toBe(2);
    const mine = list.rows.find((x) => x.id === 'l-mine')!;
    const other = list.rows.find((x) => x.id === 'l-other')!;
    expect(mine).toMatchObject({ report: 'Wants a sea view' });
    expect(mine.masked).toBeUndefined();
    expect(other).toMatchObject({ title: 'Customer l-other', report: null, masked: true, maskedLabel: "Another seller's customer" });
    expect(recordHref(other as never)).toBeNull();
    expect(recordHref(mine as never)).toBe('/customers/l-mine');
  });

  it('deals: the other seller\'s deal keeps its row and loses its follow-up', async () => {
    const list = await asSeller().relationshipRecords(SELLER, 'ag1', 'won');
    expect(list.rows.find((x) => x.id === 'b-won-mine')).toMatchObject({ report: 'Transfer booked for January' });
    expect(list.rows.find((x) => x.id === 'b-won-other')).toMatchObject({ report: null, masked: true });
    expect(JSON.stringify(list)).not.toContain('price agreed');
  });

  it('office visits: one about the agency itself is the agency\'s; one about another seller\'s customer is held back', async () => {
    const list = await asSeller().relationshipRecords(SELLER, 'ag1', 'visitedUs');
    expect(list.rows.find((x) => x.id === 'ov-agency')).toMatchObject({ report: expect.stringContaining('Agreed a co-broke') });
    expect(list.rows.find((x) => x.id === 'ov-other')).toMatchObject({ report: null, masked: true });
    expect(list.rows.find((x) => x.id === 'a-legacy')?.report).toContain('Liked tower B'); // their own appointment
  });

  it('phone calls: a call about another seller\'s customer is counted, without the name or what was said', async () => {
    const list = await asSeller().relationshipRecords(SELLER, 'ag1', 'calls');
    expect(list.total).toBe(3);
    expect(list.rows.find((x) => x.id === 'c-agency')).toMatchObject({ report: 'Talked about the launch', title: 'Phone call to Khun Somchai' });
    expect(list.rows.find((x) => x.id === 'c-other')).toMatchObject({ report: null, masked: true, title: 'Phone call' });
    expect(JSON.stringify(list)).not.toContain('Discount asked');
  });

  it('a company viewer sees every word', async () => {
    const list = await service(db()).relationshipRecords(MGR, 'ag1', 'calls');
    expect(list.rows.find((x) => x.id === 'c-other')).toMatchObject({ report: 'Discount asked' });
    expect(list.rows.some((x) => x.masked)).toBe(false);
  });

  it('opening the list asks the same question as opening the agency', async () => {
    const svc = service(db(), SELLER_SIGHT);
    const assertAgency = jest.fn(async () => { throw new Error('not yours'); });
    (svc as unknown as { sightSvc: { assertAgency: unknown } }).sightSvc.assertAgency = assertAgency;
    await expect(svc.relationshipRecords(SELLER, 'ag9', 'visits')).rejects.toThrow('not yours');
    expect(assertAgency).toHaveBeenCalledWith(SELLER, 'ag9');
  });
});

describe('the small rules', () => {
  it('the figure names are checked', () => {
    expect(RELATIONSHIP_FIGURES).toEqual(['won', 'open', 'customers', 'visitedUs', 'visits', 'calls', 'chats']);
    expect(isRelationshipFigure('chats')).toBe(true);
    expect(isRelationshipFigure('everything')).toBe(false);
  });

  it('a plan\'s own note is the plan, not a report', () => {
    const r = planRecord({ id: 'p', planDate: new Date('2026-11-02'), note: 'Bring brochures' }, { kind: 'visit', who: [] });
    expect(r.report).toBeNull();
  });

  it('an appointment without a meeting report reads its purpose and notes', () => {
    expect(appointmentWritten({ purpose: 'Tour', notes: 'Two buyers' }, null)).toBe('Tour\nTwo buyers');
    expect(appointmentWritten({ purpose: null, notes: null }, null)).toBeNull();
  });

  it('a chat names its channel', () => {
    expect(chatRecord({ id: 'a', createdAt: new Date(), metadata: { channel: 'line_oa' } }, null).title).toBe('LINE OA opened from the agency page');
  });
});

describe('the counted-on-the-page figures list from the same answers', () => {
  const today = '2026-12-15';
  const tasks = [
    { id: 't1', title: 'Send contract', status: 'done', doneAt: '2026-12-01', description: 'Signed copy back' },
    { id: 't2', title: 'Call back', status: 'pending', dueDate: '2026-12-10' },
    { id: 't3', title: 'Visit', status: 'in_progress', dueDate: '2026-12-20' },
    { id: 't4', title: 'Old', status: 'cancelled' },
  ];

  it('tasks done and pending: the rows the figures count', () => {
    const f = taskFigures(tasks as never, today);
    expect(taskRecords(tasks as never, 'tasksDone', today)).toHaveLength(f.done);
    const pending = taskRecords(tasks as never, 'tasksPending', today);
    expect(pending).toHaveLength(f.pending);
    expect(pending[0]).toMatchObject({ id: 't2', type: 'Overdue task' });
    expect(taskRecords(tasks as never, 'tasksDone', today)[0]).toMatchObject({ report: 'Signed copy back', date: '2026-12-01' });
  });

  it('commission: every entry, its amount and its remarks', () => {
    const rows = commissionRecords([
      { id: 'c1', type: 'commission', amount: '12000', periodDate: '2026-11-30T00:00:00.000Z', description: 'Sky 512' },
      { id: 'c2', type: 'bonus', amount: 3000, periodDate: '2026-12-01' },
    ]);
    expect(rows.reduce((n, r) => n + (r.value ?? 0), 0)).toBe(15000);
    expect(rows[0]).toMatchObject({ type: 'Commission', report: 'Sky 512', date: '2026-11-30' });
    expect(rows[1]).toMatchObject({ type: 'Bonus', report: null });
  });
});

describe('wiring', () => {
  const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');

  it('an unknown figure is a 400, not an empty list', () => {
    const ctl = new AgencyController({ relationshipRecords: jest.fn() } as never, {} as never, {} as never, {} as never);
    expect(() => ctl.relationshipRecords({ id: 'u' } as never, 'ag1', 'everything')).toThrow(BadRequestException);
  });

  it('every card of the page opens its records dialog; Chats opened too', () => {
    const page = read('web', 'src', 'pages', 'AgencyDetailPage.tsx');
    expect(page).toContain('<RelationshipRecordsDialog agencyId={agencyId} open={opened} tasks={taskRows}');
    for (const f of ['won', 'open', 'customers', 'visitedUs', 'visits', 'calls', 'chats', 'tasksDone', 'tasksPending', 'commission']) {
      expect(page).toContain(`figure: '${f}'`);
    }
    // a card no longer opens nothing
    expect(page).not.toContain('so it opens nothing');
    const dialog = read('web', 'src', 'components', 'agency', 'RelationshipRecordsDialog.tsx');
    expect(dialog).toContain('`/agencies/${agencyId}/relationship/records`');
    expect(dialog).toContain('`/agencies/${agencyId}/commissions`');
    // the masked row says whose it is and has no words
    expect(dialog).toContain("r.maskedLabel ?? \"Another seller's customer\"");
  });
});
