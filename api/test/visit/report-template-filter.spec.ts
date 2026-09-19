import 'reflect-metadata';
import { VisitService } from '../../src/visit/visit.service';

/**
 * #reporting-R1 — Site Visit Report template awareness.
 *
 * Locks down getReportList()'s new, additive `workflowTemplate` filter. The filter keys ONLY on the
 * real VisitPlan.workflowTemplate column (never actionType / visitType / purposes / inference), honors
 * exactly the two currently-redesigned templates (routine_visit → "Visit Agency", call_appointment →
 * "Call / Text"), and — because appointment-sourced rows carry no workflowTemplate — suppresses those
 * rows whenever a specific template is selected while preserving them for "All".
 *
 * Convention: VisitService with a mocked PrismaService (no DB) — same pattern as
 * test/visit/report-completeness.spec.ts / create-plan-workflow-template.spec.ts.
 */

function makeVisitService(prisma: any): VisitService {
  const config = { get: (_k: string, def: any) => def } as any;
  const storage = {} as any;
  const realtime = { emitChange: jest.fn() } as any;
  return new VisitService(prisma, config, storage, realtime);
}

const MANAGER = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;

// Fixture VisitPlans covering the four report populations R1 must keep distinct:
//   A routine_visit (Visit Agency)      — actionType 'visit'
//   B call_appointment (Call / Text)    — actionType 'call'
//   C legacy Call Follow-up             — actionType 'call', NO workflowTemplate
//   D legacy Site Visit                 — actionType 'visit', NO workflowTemplate
function plan(id: string, actionType: string, workflowTemplate: string | null) {
  return {
    id, actionType, workflowTemplate,
    planDate: new Date('2026-08-14'),
    status: 'done',
    note: null,
    agency: { id: `ag-${id}`, code: `AG${id}`, name: `Agency ${id}`, zone: null, province: 'BKK', level: 'A', type: 'corporate' },
    employee: { id: `emp-${id}`, code: `E${id}`, name: `Sale ${id}`, teamId: null },
    checkin: null,
    report: null,
    workPhotos: [],
    tasks: [],
    posmTransactions: [],
  };
}
const ALL_PLANS = [
  plan('A', 'visit', 'routine_visit'),
  plan('B', 'call', 'call_appointment'),
  plan('C', 'call', null),
  plan('D', 'visit', null),
];

const APPT = {
  id: 'appt-1', apptDate: new Date('2026-08-14'), status: 'completed',
  checkInAt: new Date('2026-08-14T03:00:00Z'), checkOutAt: null,
  customerName: 'Walk-in', purpose: 'demo', notes: null,
  agency: { id: 'ag-appt', code: 'AGX', name: 'Appt Agency', zone: null, province: 'BKK', level: 'B', type: 'individual' },
  sale: { id: 'emp-appt', name: 'Sale Appt' },
  receptionName: null, contactPhone: null,
};

function makePrisma() {
  let capturedWhere: any = null;
  const prisma = {
    // Mimics Prisma: when where.workflowTemplate is set, return only matching plans.
    visitPlan: {
      findMany: jest.fn(async ({ where }: any) => {
        capturedWhere = where;
        return where.workflowTemplate !== undefined
          ? ALL_PLANS.filter((p) => p.workflowTemplate === where.workflowTemplate)
          : ALL_PLANS;
      }),
    },
    employee: { findMany: jest.fn().mockResolvedValue([]) },
    conversationLog: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    appointment: { findMany: jest.fn().mockResolvedValue([APPT]) },
  } as any;
  return { prisma, getWhere: () => capturedWhere };
}

describe('getReportList() — #reporting-R1 template filter', () => {
  it('"All" (no template): where.workflowTemplate is unset; appointment rows are preserved; all plans returned', async () => {
    const { prisma, getWhere } = makePrisma();
    const rows = await makeVisitService(prisma).getReportList(MANAGER, {});
    expect(getWhere().workflowTemplate).toBeUndefined();
    expect(prisma.appointment.findMany).toHaveBeenCalledTimes(1);
    const ids = rows.map((r: any) => r.id);
    expect(ids).toEqual(expect.arrayContaining(['A', 'B', 'C', 'D', 'appt-appt-1']));
    expect(rows.some((r: any) => r.sourceType === 'appointment')).toBe(true);
  });

  it('"Visit Agency" filters to routine_visit ONLY, via the real workflowTemplate column', async () => {
    const { prisma, getWhere } = makePrisma();
    const rows = await makeVisitService(prisma).getReportList(MANAGER, { workflowTemplate: 'routine_visit' });
    expect(getWhere().workflowTemplate).toBe('routine_visit');
    const ids = rows.map((r: any) => r.id);
    expect(ids).toEqual(['A']);
    // legacy Site Visit (D: actionType 'visit', no template) is NOT swept in by actionType
    expect(ids).not.toContain('D');
  });

  it('"Call / Text" filters to call_appointment ONLY; a legacy actionType=call record is NOT classified as Call / Text', async () => {
    const { prisma, getWhere } = makePrisma();
    const rows = await makeVisitService(prisma).getReportList(MANAGER, { workflowTemplate: 'call_appointment' });
    expect(getWhere().workflowTemplate).toBe('call_appointment');
    const ids = rows.map((r: any) => r.id);
    expect(ids).toEqual(['B']);
    // legacy Call Follow-up (C: actionType 'call', no template) must be excluded
    expect(ids).not.toContain('C');
  });

  it('a specific template selection suppresses appointment-sourced rows (they carry no template)', async () => {
    const { prisma } = makePrisma();
    const rows = await makeVisitService(prisma).getReportList(MANAGER, { workflowTemplate: 'routine_visit' });
    expect(prisma.appointment.findMany).not.toHaveBeenCalled();
    expect(rows.some((r: any) => r.sourceType === 'appointment')).toBe(false);
  });

  it('an out-of-scope / unknown template value is ignored and behaves as "All" (never zeroes the report)', async () => {
    // 'onboarding' is a real template key but NOT one of the two R1-supported filters → treated as All.
    const { prisma, getWhere } = makePrisma();
    const rows = await makeVisitService(prisma).getReportList(MANAGER, { workflowTemplate: 'onboarding' });
    expect(getWhere().workflowTemplate).toBeUndefined();
    expect(prisma.appointment.findMany).toHaveBeenCalledTimes(1);
    expect(rows.map((r: any) => r.id)).toEqual(expect.arrayContaining(['A', 'B', 'C', 'D', 'appt-appt-1']));

    const { prisma: p2, getWhere: w2 } = makePrisma();
    await makeVisitService(p2).getReportList(MANAGER, { workflowTemplate: 'garbage' });
    expect(w2().workflowTemplate).toBeUndefined();
  });
});
