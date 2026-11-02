import 'reflect-metadata';
import { SchedulingService } from '../../src/scheduling/scheduling.service';

/**
 * #my-day-labels — the My Day response must expose each visit's raw `workflowTemplate` so the UI can
 * label a completed visit by its workflow (routine_visit → "Visited", call_appointment → "Called").
 * Additive/backward-compatible: no new query, no change to filtering/sorting/status/date logic.
 */

function make(prisma: any): SchedulingService {
  // This test looks at one person's own day, so the shared "whose work may I see" rule resolves to
  // the caller — the same answer it gives a plain salesperson. See common/work-visibility.ts.
  const visibility = { resolveTarget: async (u: { id: string }) => ({ userId: u.id }) } as any;
  return new SchedulingService(prisma, {} as any, visibility);
}

const agency = (name: string) => ({ name, zone: null, latitude: null, longitude: null, phone: null });

function prismaFor(plans: any[]) {
  return {
    employee: { findUnique: jest.fn().mockResolvedValue({ id: 'emp-1', name: 'E', code: 'E1', position: 'sales' }) },
    visitPlan: {
      findMany: jest.fn().mockResolvedValue(plans),
      count: jest.fn().mockResolvedValue(0),
    },
    dailySchedule: { findUnique: jest.fn().mockResolvedValue(null) },
    monthlyPlan: { findUnique: jest.fn().mockResolvedValue(null) },
    agencyAssignment: { count: jest.fn().mockResolvedValue(0) },
  } as any;
}

describe('#my-day-labels — SchedulingService.myDay exposes workflowTemplate', () => {
  it('each visit item carries its raw workflowTemplate (routine_visit / call_appointment / null)', async () => {
    const plans = [
      { id: 'vp-va', status: 'done', workflowTemplate: 'routine_visit', agency: agency('A1'), checkin: { id: 'c1', checkOutAt: new Date('2026-08-17T02:00:00Z') } },
      { id: 'vp-ct', status: 'done', workflowTemplate: 'call_appointment', agency: agency('A2'), checkin: null },
      { id: 'vp-legacy', status: 'pending', workflowTemplate: null, agency: agency('A3'), checkin: null },
    ];
    const res: any = await make(prismaFor(plans)).myDay('user-1', '2026-08-17');

    const va = res.visits.find((v: any) => v.visitPlanId === 'vp-va');
    const ct = res.visits.find((v: any) => v.visitPlanId === 'vp-ct');
    const legacy = res.visits.find((v: any) => v.visitPlanId === 'vp-legacy');

    // Visit Agency completed → routine_visit; checked out.
    expect(va.workflowTemplate).toBe('routine_visit');
    expect(va.status).toBe('done');
    expect(va.checkedOut).toBe(true);

    // Call / Text completed → call_appointment; no check-in.
    expect(ct.workflowTemplate).toBe('call_appointment');
    expect(ct.status).toBe('done');
    expect(ct.checkedOut).toBe(false);
    expect(ct.checkedIn).toBe(false);

    // Legacy plan with no template → null (backward-compatible, never crashes the label logic).
    expect(legacy.workflowTemplate).toBeNull();
  });
});
