import 'reflect-metadata';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';
import {
  PARTNER_LETTERS, PARTNER_UNKNOWN_NAME, type PartnerMark, type PartnerPlan, partnerCells, partnersByAgency,
} from '../../src/agency-matrix/partner-visits.rules';

/**
 * Two people look after one agency (owner, 2026-12-22): visits are planned for the main seller only,
 * but a visit by either counts for the agency and shows on the Matrix of both. The rules are held to
 * the letter first; then the grid is driven with fakes to show the other seller's done visit on the
 * co-seller's row, read-only, and the history search left as the seller's own.
 */

const row = (agencyId: string, employeeId: string, o: Record<string, unknown> = {}) => ({
  agencyId, employeeId, role: 'main', isActive: true, assignedAt: new Date('2026-01-01T00:00:00Z'), position: 'sales', ...o,
});

describe('who the other seller is — partnersByAgency', () => {
  it('the main seller sees the co-seller, and the co-seller the main seller, each with their seat', () => {
    const rows = [row('ag-1', 'main-1'), row('ag-1', 'co-1', { role: 'co' })];
    expect(partnersByAgency(rows, 'main-1').get('ag-1')).toEqual([{ employeeId: 'co-1', seat: 'co' }]);
    expect(partnersByAgency(rows, 'co-1').get('ag-1')).toEqual([{ employeeId: 'main-1', seat: 'main' }]);
  });

  it('a support manager is never a partner, and has none on their own grid', () => {
    const rows = [row('ag-1', 'main-1'), row('ag-1', 'asm-1', { position: 'agency_support_manager' }), row('ag-1', 'biz-1', { employee: { position: 'businessman' }, position: undefined })];
    expect(partnersByAgency(rows, 'main-1').has('ag-1')).toBe(false);
    expect(partnersByAgency(rows, 'asm-1').has('ag-1')).toBe(false);
  });

  it('an agency the viewer does not sell, or sells alone, has no partners', () => {
    const rows = [row('ag-1', 'main-1'), row('ag-1', 'co-1', { role: 'co' }), row('ag-2', 'me')];
    const got = partnersByAgency(rows, 'me');
    expect(got.has('ag-1')).toBe(false);
    expect(got.has('ag-2')).toBe(false);
  });

  it('an ended row is not a partner', () => {
    const rows = [row('ag-1', 'me'), row('ag-1', 'gone', { isActive: false })];
    expect(partnersByAgency(rows, 'me').size).toBe(0);
  });

  it('three sellers: the other two, main seller first, each co-seller marked co; a lone co row reads as main', () => {
    const rows = [
      row('ag-1', 'third', { assignedAt: new Date('2026-03-01T00:00:00Z') }),
      row('ag-1', 'first', { assignedAt: new Date('2026-01-01T00:00:00Z') }),
      row('ag-1', 'me', { assignedAt: new Date('2026-02-01T00:00:00Z') }),
      row('ag-2', 'me', { role: 'co' }), row('ag-2', 'mate', { role: 'co', assignedAt: new Date('2026-05-01T00:00:00Z') }),
    ];
    const got = partnersByAgency(rows, 'me');
    // several co-sellers (owner, 2026-12-28): every seller after the main seller is a co-seller
    expect(got.get('ag-1')).toEqual([{ employeeId: 'first', seat: 'main' }, { employeeId: 'third', seat: 'co' }]);
    expect(got.get('ag-2')).toEqual([{ employeeId: 'mate', seat: 'co' }]);
  });
});

describe('which cells — partnerCells', () => {
  const partners = new Map([['ag-1', [{ employeeId: 'main-1', seat: 'main' as const }]]]);
  const names = new Map([['main-1', 'Somchai']]);
  const mark = (o: Partial<PartnerMark> = {}): PartnerMark => ({
    id: 'mk-1', agencyId: 'ag-1', employeeId: 'main-1', date: '2026-12-20', activityType: 'visit', status: 'done',
    note: 'met the owner', createdAt: new Date('2026-12-20T05:00:00Z'), ...o,
  });
  const plan = (o: Partial<PartnerPlan> = {}): PartnerPlan => ({
    id: 'vp-1', agencyId: 'ag-1', employeeId: 'main-1', date: '2026-12-20', actionType: 'visit', status: 'done',
    workflowTemplate: 'routine_visit', note: null, createdAt: new Date('2026-12-19T05:00:00Z'), ...o,
  });

  it('a done visit plan of the main seller shows as their V on the co-seller\'s grid, by them, with no ids to act on', () => {
    const got = partnerCells({ partners, names, own: [], marks: [], plans: [plan()] });
    expect(got).toEqual([{
      id: 'by:vp:vp-1', agencyId: 'ag-1', date: '2026-12-20', activityType: 'visit', status: 'done',
      note: null, purpose: null, customerName: null, recordedAt: new Date('2026-12-19T05:00:00Z'),
      by: { id: 'main-1', name: 'Somchai', seat: 'main' },
    }]);
    expect(got[0]).not.toHaveProperty('visitPlanId');
    expect(got[0]).not.toHaveProperty('taskId');
  });

  it('plans are lettered as the grid letters them: a call, a report-only type, a Call / Text', () => {
    const got = partnerCells({
      partners, names, own: [], marks: [],
      plans: [
        plan({ id: 'c', actionType: 'call', workflowTemplate: null }),
        plan({ id: 'u', actionType: 'visit_us', workflowTemplate: 'agency_visits_us' }),
        plan({ id: 'ct', actionType: 'call', workflowTemplate: 'call_appointment', date: '2026-12-21' }),
        plan({ id: 'b', actionType: 'visit', workflowTemplate: 'new_customer_by_agency' }),
      ],
    });
    expect(got.map((c) => [c.id, c.date, c.activityType])).toEqual([
      ['by:vp:b', '2026-12-20', 'bring_customer'],
      ['by:vp:c', '2026-12-20', 'call'],
      ['by:vp:ct', '2026-12-21', 'call'],
      ['by:vp:u', '2026-12-20', 'visit_us'],
    ]);
  });

  it('only DONE work: a pending or cancelled plan, a planned or cancelled mark, and any P are left out', () => {
    expect(PARTNER_LETTERS).not.toContain('plan');
    const got = partnerCells({
      partners, names, own: [],
      marks: [mark({ id: 'p', status: 'planned' }), mark({ id: 'x', status: 'cancelled' }), mark({ id: 'pp', activityType: 'plan' })],
      plans: [plan({ id: 'pend', status: 'pending' }), plan({ id: 'can', status: 'cancelled' })],
    });
    expect(got).toEqual([]);
  });

  it('the viewer\'s own cell for that agency, day and letter wins — whatever its status', () => {
    const got = partnerCells({
      partners, names,
      own: [{ agencyId: 'ag-1', date: '2026-12-20', activityType: 'visit' }],
      marks: [mark()], plans: [plan()],
    });
    expect(got).toEqual([]);
    // another letter on that day is not covered by it
    const other = partnerCells({
      partners, names,
      own: [{ agencyId: 'ag-1', date: '2026-12-20', activityType: 'call' }],
      marks: [mark()], plans: [],
    });
    expect(other.map((c) => c.id)).toEqual(['by:mk:mk-1']);
  });

  it('the partner\'s mark and the plan it made are one cell — the mark, with its note', () => {
    const got = partnerCells({ partners, names, own: [], marks: [mark()], plans: [plan()] });
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ id: 'by:mk:mk-1', activityType: 'visit', note: 'met the owner' });
  });

  it('only a real pair counts: a partner\'s work at an agency where they are not this viewer\'s partner is left out', () => {
    const got = partnerCells({
      partners, names, own: [],
      marks: [mark({ agencyId: 'ag-9' }), mark({ id: 'mk-2', employeeId: 'stranger' })],
      plans: [plan({ agencyId: 'ag-9' }), plan({ id: 'vp-2', employeeId: null })],
    });
    expect(got).toEqual([]);
  });

  it('with two partners the main seller wins the cell; an unknown name still says who', () => {
    const two = new Map([['ag-1', [{ employeeId: 'main-1', seat: 'main' as const }, { employeeId: 'third', seat: null }]]]);
    const got = partnerCells({
      partners: two, names, own: [],
      marks: [mark({ id: 'mk-3', employeeId: 'third', createdAt: new Date('2026-12-20T01:00:00Z') }), mark()],
      plans: [plan({ id: 'vp-3', employeeId: 'third', date: '2026-12-21' })],
    });
    expect(got.map((c) => [c.id, c.by.id])).toEqual([['by:mk:mk-1', 'main-1'], ['by:vp:vp-3', 'third']]);
    expect(got[1].by).toEqual({ id: 'third', name: PARTNER_UNKNOWN_NAME, seat: null });
  });
});

// ── the grid, driven with fakes ───────────────────────────────────────────────────────────────

const SELLER = { id: 'u-co', role: 'sales', activeRole: 'sales', employeeId: 'co-1', name: 'Co' } as any;
const DAY = '2026-12-20';
const D = new Date(`${DAY}T00:00:00.000Z`);

function ownMark(o: Record<string, unknown> = {}) {
  return {
    id: 'own-1', agencyId: 'ag-1', employeeId: 'co-1', date: D, activityType: 'call', status: 'done', note: null,
    reason: null, purpose: null, customerName: null, tags: [], latitude: null, longitude: null, photoUrl: null,
    substituteForId: null, preCheck: null, createdAt: new Date('2026-12-20T03:00:00Z'), ...o,
  };
}

/**
 * agencyActivityMark / visitPlan answer by `employeeId`: the viewer's own read asks for one id, the
 * partner read for a list.
 */
function db(opts: { own?: any[]; partnerMarks?: any[]; partnerPlans?: any[]; sellerRows?: any[] } = {}) {
  const byEmployee = (rows: any[], where: any) => rows.filter((r) =>
    (typeof where.employeeId === 'string' ? r.employeeId === where.employeeId : where.employeeId.in.includes(r.employeeId))
    && (!where.status || where.status === r.status || (where.status.not && where.status.not !== r.status)));
  const marks = [...(opts.own ?? []), ...(opts.partnerMarks ?? [])];
  const plans = opts.partnerPlans ?? [];
  return {
    employee: {
      findUnique: jest.fn().mockResolvedValue({ id: 'co-1', name: 'Co', code: 'C1', userId: null }),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([{ id: 'main-1', name: 'Somchai' }]),
    },
    agency: { findMany: jest.fn().mockResolvedValue([{ id: 'ag-1', code: 'A1', name: 'Asian Capital', phone: null }]) },
    agencyAssignment: {
      findMany: jest.fn(({ where }: any) => Promise.resolve(where?.agencyId
        ? (opts.sellerRows ?? [
          { agencyId: 'ag-1', employeeId: 'main-1', role: 'main', isActive: true, assignedAt: new Date('2026-01-01'), employee: { position: 'sales' } },
          { agencyId: 'ag-1', employeeId: 'co-1', role: 'co', isActive: true, assignedAt: new Date('2026-02-01'), employee: { position: 'sales' } },
        ])
        : [{ agency: { id: 'ag-1', code: 'A1', name: 'Asian Capital', phone: null } }])),
      count: jest.fn().mockResolvedValue(1),
      findFirst: jest.fn().mockResolvedValue({ employeeId: 'main-1' }),
    },
    agencyActivityMark: { findMany: jest.fn(({ where }: any) => Promise.resolve(byEmployee(marks, where))) },
    visitPlan: { findMany: jest.fn(({ where }: any) => Promise.resolve(byEmployee(plans, where))) },
    appointment: { findMany: jest.fn().mockResolvedValue([]) },
    task: { findMany: jest.fn().mockResolvedValue([]) },
    taskAssignee: { findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}

function make(prisma: any) {
  const visibility = { levelFor: jest.fn(async () => 'self'), teamEmployeeIds: jest.fn(async () => null) } as any;
  const svc = new AgencyMatrixService(prisma, {} as any, { emitChange: jest.fn() } as any, visibility);
  jest.spyOn(svc as any, 'workingDays').mockResolvedValue([DAY]);
  return svc;
}

const mainVisit = {
  id: 'vp-main', agencyId: 'ag-1', employeeId: 'main-1', planDate: D, actionType: 'visit', status: 'done',
  workflowTemplate: 'routine_visit', note: 'site check', createdAt: new Date('2026-12-19T03:00:00Z'),
};

describe('the co-seller\'s grid', () => {
  it('shows the main seller\'s done visit on the agency row, read-only and by them, beside the co-seller\'s own cells', async () => {
    const svc = make(db({ own: [ownMark()], partnerPlans: [mainVisit] }));
    const res: any = await svc.getMatrix(SELLER, { start: DAY, days: 1 });
    const v = res.marks.find((m: any) => m.activityType === 'visit');
    expect(v).toMatchObject({
      id: 'by:vp:vp-main', agencyId: 'ag-1', date: DAY, status: 'done', note: 'site check',
      by: { id: 'main-1', name: 'Somchai', seat: 'main' }, visitPlanId: null, taskId: null, unplanned: false, tags: [],
    });
    // the co-seller's own call is still theirs, untouched
    const c = res.marks.find((m: any) => m.activityType === 'call');
    expect(c.id).toBe('own-1');
    expect(c.by).toBeUndefined();
    // the header's count is the seller's own: the call had no plan, the partner's visit is not counted
    expect(res.unplannedCount).toBe(1);
  });

  it('does not cover the co-seller\'s own V on that day', async () => {
    const svc = make(db({ own: [ownMark({ id: 'own-v', activityType: 'visit', status: 'planned' })], partnerPlans: [mainVisit] }));
    const res: any = await svc.getMatrix(SELLER, { start: DAY, days: 1 });
    expect(res.marks.filter((m: any) => m.activityType === 'visit').map((m: any) => m.id)).toEqual(['own-v']);
  });

  it('a support manager on the agency is never shown as the other seller', async () => {
    const prisma = db({
      partnerPlans: [{ ...mainVisit, employeeId: 'asm-1' }],
      sellerRows: [
        { agencyId: 'ag-1', employeeId: 'co-1', role: 'main', isActive: true, assignedAt: new Date('2026-01-01'), employee: { position: 'sales' } },
        { agencyId: 'ag-1', employeeId: 'asm-1', role: 'main', isActive: true, assignedAt: new Date('2026-01-01'), employee: { position: 'agency_support_manager' } },
      ],
    });
    const res: any = await make(prisma).getMatrix(SELLER, { start: DAY, days: 1 });
    expect(res.marks).toEqual([]);
    expect(prisma.visitPlan.findMany).toHaveBeenCalledTimes(1); // only the seller's own read
  });

  it('a failing partner read leaves the grid with the seller\'s own cells', async () => {
    const prisma = db({ own: [ownMark()] });
    prisma.employee.findMany.mockRejectedValue(new Error('down'));
    const res: any = await make(prisma).getMatrix(SELLER, { start: DAY, days: 1 });
    expect(res.marks.map((m: any) => m.id)).toEqual(['own-1']);
  });

  it('the history search stays the seller\'s own record', async () => {
    const svc = make(db({ own: [ownMark()], partnerPlans: [mainVisit] }));
    const res = await svc.history(SELLER, { from: DAY, to: DAY });
    expect(res.rows.map((r) => r.id)).toEqual(['own-1']);
  });
});

describe('the default grid a manager opens on', () => {
  it('is a seller\'s, never a support manager\'s', async () => {
    const prisma = db();
    const svc = make(prisma);
    await (svc as any).defaultEmployeeId();
    const where = prisma.agencyAssignment.findFirst.mock.calls[0][0].where;
    expect(where.isActive).toBe(true);
    expect(where.employee.position.notIn).toEqual(expect.arrayContaining(['agency_support_manager', 'businessman']));
  });
});
