import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { VisitService } from '../../src/visit/visit.service';
import { VisitWorkflowService, WORKFLOW_TEMPLATES } from '../../src/visit/visit-workflow.service';

/**
 * #call-text-redesign — regression tests for the approved "Call / Text" workflow (internal key
 * `call_appointment`): Plan → Call / Text → Report → Next Action. No GPS/check-in/check-out/photos.
 * Every change is template-scoped; call_followup and the other templates must be unaffected (§15).
 *
 * Convention: mocked PrismaService, no DB — same pattern as the other visit/* spec files.
 */

function makeVisitService(prisma: any): VisitService {
  const config = { get: (_k: string, def: any) => def } as any;
  const realtime = { emitChange: jest.fn() } as any;
  return new VisitService(prisma, config, {} as any, realtime);
}
function makeWorkflowService(prisma: any): VisitWorkflowService {
  return new VisitWorkflowService(prisma, { log: jest.fn().mockResolvedValue(undefined) } as any, { emitChange: jest.fn() } as any, { notifyEmployee: jest.fn() } as any);
}
const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;

// ── A. Template definition ────────────────────────────────────────────────────
describe('WORKFLOW_TEMPLATES.call_appointment — Call / Text structure', () => {
  it('key stays call_appointment, label is "Call / Text", 4 stages in order', () => {
    expect(WORKFLOW_TEMPLATES.call_appointment.label).toBe('Call / Text');
    expect(WORKFLOW_TEMPLATES.call_appointment.steps).toEqual(['plan', 'call_text', 'report', 'next_action']);
  });
  it('J-regression: call_followup is untouched', () => {
    expect(WORKFLOW_TEMPLATES.call_followup.label).toBe('Call Follow-up');
    expect(WORKFLOW_TEMPLATES.call_followup.steps).toEqual(['plan', 'call', 'conversation', 'outcome', 'next_action']);
  });
});

// ── B / F / H. Step derivation via computeProgress ────────────────────────────
describe('call_appointment computeProgress (via progress)', () => {
  function progress(planOverrides: Record<string, unknown>) {
    const plan = {
      id: 'vp-1', workflowTemplate: 'call_appointment', actionType: null,
      purpose: [], note: '', checklist: {}, workflowSteps: {}, outcome: null, nextActionType: null,
      checkin: null, report: null, communicationType: null,
      ...planOverrides,
    };
    const prisma = { visitPlan: { findUnique: jest.fn().mockResolvedValue(plan) }, conversationLog: { count: jest.fn().mockResolvedValue(0) } } as any;
    return makeWorkflowService(prisma).progress('vp-1');
  }
  const step = (r: any, k: string) => r.steps.find((s: any) => s.key === k)?.done;

  it('Plan complete needs Purpose>=1 + non-ws Notes + checklist>=1', async () => {
    expect(step(await progress({}), 'plan')).toBe(false);
    expect(step(await progress({ purpose: ['x'] }), 'plan')).toBe(false); // notes+checklist missing
    expect(step(await progress({ purpose: ['x'], note: '  ' , checklist: { brochure: true } }), 'plan')).toBe(false); // whitespace notes
    expect(step(await progress({ purpose: ['x'], note: 'call the owner', checklist: { brochure: true } }), 'plan')).toBe(true);
  });
  it('Call/Text (call_text) step done once a communicationType is recorded', async () => {
    expect(step(await progress({}), 'call_text')).toBe(false);
    expect(step(await progress({ communicationType: 'call' }), 'call_text')).toBe(true);
  });
  it('Report step needs Recipient + Summary + Result/Next Action (H: no photo/checkin/checkout keys in the flow)', async () => {
    expect(step(await progress({ report: { summary: 'x', conversation: 'y' } }), 'report')).toBe(false); // recipient missing
    expect(step(await progress({ report: { summary: 'x', conversation: 'y', recipientName: 'Khun A' } }), 'report')).toBe(true);
    expect(WORKFLOW_TEMPLATES.call_appointment.steps).not.toContain('checkin');
    expect(WORKFLOW_TEMPLATES.call_appointment.steps).not.toContain('checkout');
    expect(WORKFLOW_TEMPLATES.call_appointment.steps).not.toContain('activity');
  });
});

// ── C. Call / Text stage (setCommunication) ───────────────────────────────────
describe('VisitService.setCommunication()', () => {
  function prismaFor(plan: any) {
    return { visitPlan: { findUnique: jest.fn().mockResolvedValue(plan), update: jest.fn().mockResolvedValue({}) } } as any;
  }
  const plan = (o: Record<string, unknown> = {}) => ({ id: 'vp-1', workflowTemplate: 'call_appointment', actionType: null, status: 'pending', agency: {}, employee: {}, checkin: null, report: null, ...o });

  it('records Call + a valid platform', async () => {
    const prisma = prismaFor(plan());
    await makeVisitService(prisma).setCommunication(MGR, 'vp-1', { communicationType: 'call', communicationPlatform: 'Mobile' });
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ communicationType: 'call', communicationPlatform: 'Mobile', communicationPlatformOther: null }) }));
  });
  it('records Text + a valid platform', async () => {
    const prisma = prismaFor(plan());
    await makeVisitService(prisma).setCommunication(MGR, 'vp-1', { communicationType: 'text', communicationPlatform: 'SMS' });
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ communicationType: 'text', communicationPlatform: 'SMS' }) }));
  });
  it('rejects a platform not valid for the chosen type (SMS is Text-only, not Call)', async () => {
    await expect(makeVisitService(prismaFor(plan())).setCommunication(MGR, 'vp-1', { communicationType: 'call', communicationPlatform: 'SMS' })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('Others requires the free-text specifier; stores it in communicationPlatformOther', async () => {
    await expect(makeVisitService(prismaFor(plan())).setCommunication(MGR, 'vp-1', { communicationType: 'call', communicationPlatform: 'Others' })).rejects.toBeInstanceOf(BadRequestException);
    const prisma = prismaFor(plan());
    await makeVisitService(prisma).setCommunication(MGR, 'vp-1', { communicationType: 'call', communicationPlatform: 'Others', communicationPlatformOther: 'Google Meet' });
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ communicationPlatform: 'Others', communicationPlatformOther: 'Google Meet' }) }));
  });
});

// ── D. Cancel Plan (reuses cancelPlan; guarded also on communicationType) ──────
describe('VisitService.cancelPlan() for Call / Text', () => {
  function prismaFor(plan: any) {
    return { visitPlan: { findUnique: jest.fn().mockResolvedValue(plan), update: jest.fn().mockResolvedValue({ ...plan, status: 'cancelled' }), delete: jest.fn() }, auditLog: { create: jest.fn().mockResolvedValue({}) }, agencyActivityMark: { upsert: jest.fn().mockResolvedValue({}) } } as any;
  }
  const plan = (o: Record<string, unknown> = {}) => ({ id: 'vp-1', employeeId: 'emp-1', agencyId: 'ag-1', planDate: new Date('2026-08-14T00:00:00.000Z'), status: 'pending', workflowTemplate: 'call_appointment', actionType: null, agency: {}, employee: {}, checkin: null, report: null, workPhotos: [], communicationType: null, ...o });

  it('requires a reason, preserves the record as cancelled, marks Matrix P ✕', async () => {
    await expect(makeVisitService(prismaFor(plan())).cancelPlan(MGR, 'vp-1', '  ')).rejects.toBeInstanceOf(BadRequestException);
    const prisma = prismaFor(plan());
    await makeVisitService(prisma).cancelPlan(MGR, 'vp-1', 'no longer needed');
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'cancelled', checkinSkippedReason: 'no longer needed' }) }));
    expect(prisma.visitPlan.delete).not.toHaveBeenCalled();
    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ agencyId_employeeId_date_activityType: expect.objectContaining({ activityType: 'plan' }) }), update: expect.objectContaining({ status: 'cancelled', reason: 'no longer needed' }) }));
  });
  it('is blocked once the Call / Text activity has been recorded', async () => {
    await expect(makeVisitService(prismaFor(plan({ communicationType: 'call' }))).cancelPlan(MGR, 'vp-1', 'too late')).rejects.toBeInstanceOf(BadRequestException);
  });
});

// ── E. Unable to Call / Text → Next Action → cancelled → Matrix C ✕ ───────────
describe('Unable to Call / Text', () => {
  function prismaFor(plan: any) {
    return { visitPlan: { findUnique: jest.fn().mockResolvedValue(plan), update: jest.fn().mockResolvedValue({ ...plan, status: 'cancelled' }) }, auditLog: { create: jest.fn().mockResolvedValue({}) }, followUpTask: { create: jest.fn().mockResolvedValue({}) }, agencyActivityMark: { upsert: jest.fn().mockResolvedValue({}) } } as any;
  }
  const plan = (o: Record<string, unknown> = {}) => ({ id: 'vp-1', employeeId: 'emp-1', agencyId: 'ag-1', planDate: new Date('2026-08-14T00:00:00.000Z'), status: 'pending', workflowTemplate: 'call_appointment', actionType: null, agency: { name: 'Ag' }, employee: {}, checkin: null, report: null, workPhotos: [], communicationType: null, checkinSkippedReason: null, ...o });

  it('callTextUnable requires a reason and stores it', async () => {
    await expect(makeVisitService(prismaFor(plan())).callTextUnable(MGR, 'vp-1', '  ')).rejects.toBeInstanceOf(BadRequestException);
    const prisma = prismaFor(plan());
    await makeVisitService(prisma).callTextUnable(MGR, 'vp-1', 'agency unreachable');
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ checkinSkippedReason: 'agency unreachable' }) }));
  });
  it('completing Next Action after Unable → status cancelled + Matrix C ✕ with the reason', async () => {
    const prisma = prismaFor(plan({ checkinSkippedReason: 'agency unreachable' }));
    await makeVisitService(prisma).callTextNextAction(MGR, 'vp-1', 'call_again', '2026-09-01');
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'cancelled' }) }));
    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ agencyId_employeeId_date_activityType: expect.objectContaining({ activityType: 'call' }) }), update: expect.objectContaining({ status: 'cancelled', reason: 'agency unreachable' }) }));
  });
});

// ── F. Report requirements ────────────────────────────────────────────────────
describe('VisitService.submitReport() — Call / Text mandatory fields', () => {
  function prismaFor(plan: any) {
    return { visitPlan: { findUnique: jest.fn().mockResolvedValue(plan) }, visitReport: { upsert: jest.fn().mockResolvedValue({}) } } as any;
  }
  const plan = { id: 'vp-1', workflowTemplate: 'call_appointment', actionType: null, employeeId: 'emp-1', agency: {}, employee: {}, checkin: null, report: null, workPhotos: [] };

  it('rejects when Recipient / Summary / Result are missing', async () => {
    await expect(makeVisitService(prismaFor(plan)).submitReport(MGR, 'vp-1', { purposes: [] } as any)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'REPORT_INCOMPLETE', missing: ['Recipient Name', 'Discussion / Summary', 'Result / Next Action'] }) });
  });
  it('accepts with all three; Issue Found is optional', async () => {
    await expect(makeVisitService(prismaFor(plan)).submitReport(MGR, 'vp-1', { purposes: [], recipientName: 'Khun A', summary: 'Discussed pricing', conversation: 'Will renew next week' } as any)).resolves.toBeDefined();
  });
});

describe('call_appointment report gate — Outcome not required (reportStatus)', () => {
  it('summary + conversation + nextAction complete without any outcome; no "Result (Outcome)" item', async () => {
    const prisma = { visitPlan: { findUnique: jest.fn().mockResolvedValue({ workflowTemplate: 'call_appointment', actionType: null, report: { summary: 'x', conversation: 'y' }, outcome: null, nextActionType: 'call_again' }) }, conversationLog: { count: jest.fn().mockResolvedValue(0) } } as any;
    const st = await makeVisitService(prisma).reportStatus('vp-1');
    expect(st.complete).toBe(true);
    expect(st.items.some((i: any) => i.key === 'result')).toBe(false);
  });
});

// ── G. Next Action — single mechanism, normal completion ──────────────────────
describe('VisitService.callTextNextAction() — normal completion', () => {
  function prismaFor(plan: any) {
    return { visitPlan: { findUnique: jest.fn().mockResolvedValue(plan), update: jest.fn().mockResolvedValue({ ...plan, status: 'done' }) }, followUpTask: { create: jest.fn().mockResolvedValue({}) }, agencyActivityMark: { upsert: jest.fn() } } as any;
  }
  const plan = (o: Record<string, unknown> = {}) => ({ id: 'vp-1', employeeId: 'emp-1', agencyId: 'ag-1', planDate: new Date('2026-08-14T00:00:00.000Z'), status: 'pending', workflowTemplate: 'call_appointment', actionType: null, agency: { name: 'Ag' }, employee: {}, checkin: null, report: null, workPhotos: [], communicationType: 'call', checkinSkippedReason: null, ...o });

  it('requires the Call/Text to be recorded first (normal path)', async () => {
    await expect(makeVisitService(prismaFor(plan({ communicationType: null }))).callTextNextAction(MGR, 'vp-1', 'call_again', '2026-09-01')).rejects.toBeInstanceOf(BadRequestException);
  });
  /**
   * FR07 (2026-10-13) added the report to this fixture. Saving Next Action writes `status: 'done'`,
   * and it used to do so after checking only that the Call / Text had been recorded - so a plan
   * whose stepper lists Report as a stage could be Completed with that stage empty. The three
   * fields are the Report step's own definition in `stepStates`.
   */
  const withReport = { report: { summary: 'Spoke to the owner', conversation: 'Agreed to send the price list', recipientName: 'Khun A' } };

  it('refuses to finalize while the report is empty', async () => {
    await expect(makeVisitService(prismaFor(plan())).callTextNextAction(MGR, 'vp-1', 'call_again', '2026-09-01'))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('names the missing report fields', async () => {
    await makeVisitService(prismaFor(plan({ report: { summary: 'Spoke to the owner' } })))
      .callTextNextAction(MGR, 'vp-1', 'call_again', '2026-09-01').then(
        () => { throw new Error('should have been refused'); },
        (e: any) => {
          expect(e.response.code).toBe('REPORT_INCOMPLETE');
          expect(e.response.missing).toEqual(['Result / Next Action', 'Recipient Name']);
        },
      );
  });

  it('the unable path is exempt - it ends at cancelled, not Completed', async () => {
    const prisma = prismaFor(plan({ checkinSkippedReason: 'No answer after three attempts' }));
    prisma.agencyActivityMark.upsert.mockResolvedValue({}); // the unable path writes an explicit C mark
    await makeVisitService(prisma).callTextNextAction(MGR, 'vp-1', 'call_again', '2026-09-01');
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'cancelled' }) }));
  });

  it('finalizes status = done and makes exactly one follow-up (no C ✕ mark)', async () => {
    const prisma = prismaFor(plan(withReport));
    const dueAt = new Date('2026-09-01T03:00:00Z');
    const followUps = { check: jest.fn(async (of: unknown) => ({ of, dueAt, set: false })), place: jest.fn(), syncPlan: jest.fn() };
    const svc = new VisitService(prisma, { get: (_k: string, d: any) => d } as any, {} as any, { emitChange: jest.fn() } as any, followUps as any);
    await svc.callTextNextAction(MGR, 'vp-1', 'call_again', '2026-09-01', '10:00');
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'done', nextActionType: 'call_again', nextActionAt: dueAt }) }));
    expect(followUps.check).toHaveBeenCalledWith(expect.objectContaining({ id: 'vp-1' }), { type: 'call_again', date: '2026-09-01', time: '10:00' }, true);
    expect(followUps.place).toHaveBeenCalledTimes(1);
    expect(prisma.followUpTask.create).not.toHaveBeenCalled(); // the follow-up service writes the one line
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled(); // completion is a synthetic C ✓, no explicit mark
  });
});

// ── I. Bypass protection ──────────────────────────────────────────────────────
describe('VisitService.updateStatus() — blocked for Call / Text', () => {
  const prismaFor = (plan: any) => ({ visitPlan: { findUnique: jest.fn().mockResolvedValue(plan), update: jest.fn() } } as any);
  it('rejects any generic status change for a call_appointment plan', async () => {
    await expect(makeVisitService(prismaFor({ id: 'vp-1', workflowTemplate: 'call_appointment', actionType: null, agency: {}, employee: {}, checkin: null, report: null, workPhotos: [] })).updateStatus(MGR, 'vp-1', { status: 'done' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });
  /**
   * FR07 (2026-10-13). This pinned "other templates keep the unrestricted behavior"; they no longer
   * do, and must not - unrestricted meant `done` with no report. What the J-regression was really
   * guarding is that the Call / Text block above did not spread to other templates as a BLANKET
   * refusal, and that still holds: an onboarding plan with a complete report goes through.
   */
  it('J-regression: another template is gated on its report, not blocked outright', async () => {
    const complete = {
      id: 'vp-1', workflowTemplate: 'onboarding', actionType: null, note: null, agency: {}, employee: {},
      checkin: null, workPhotos: [], outcome: 'success', nextActionType: 'follow_up',
      report: { summary: 'Met the owner', conversation: 'Agreed next steps' },
    };
    const prisma = prismaFor(complete);
    prisma.visitPlan.update.mockResolvedValue({});
    prisma.conversationLog = { count: jest.fn().mockResolvedValue(0) };
    prisma.auditLog = { create: jest.fn().mockResolvedValue({}) };
    await expect(makeVisitService(prisma).updateStatus(MGR, 'vp-1', { status: 'done' } as any)).resolves.toBeDefined();
  });

  it('and the same plan with an empty report is refused', async () => {
    const prisma = prismaFor({ id: 'vp-1', workflowTemplate: 'onboarding', actionType: null, note: null, agency: {}, employee: {}, checkin: null, report: null, workPhotos: [], outcome: null, nextActionType: null });
    prisma.visitPlan.update.mockResolvedValue({});
    prisma.conversationLog = { count: jest.fn().mockResolvedValue(0) };
    prisma.auditLog = { create: jest.fn().mockResolvedValue({}) };
    await expect(makeVisitService(prisma).updateStatus(MGR, 'vp-1', { status: 'done' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });
});
