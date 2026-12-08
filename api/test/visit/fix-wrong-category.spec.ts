import 'reflect-metadata';
import { VisitWorkflowService } from '../../src/visit/visit-workflow.service';

/**
 * #fix-wrong-category — correcting a Category that was filed wrongly (owner, 2026-10-30, circled on
 * a printed Management Activity Report: "+ fix wrong category").
 *
 * Two separate defects sat behind that circle.
 *
 * 1. The lock was only in the browser. `WorkflowTemplateSelector` disabled itself once any step
 *    past Plan was done, and `setTemplate` accepted anything from anybody — so the rule bound the
 *    user following the UI and nobody else. These tests drive the SERVICE, which is where a rule
 *    has to live to be one.
 *
 * 2. The lock had no exit. A wrong Category is invisible until the work is written up, which is
 *    exactly when the selector closed — and it was shut to managers too. So the rows worth
 *    correcting were precisely the rows nobody could correct. A manager is no longer blocked.
 *
 * The switch itself destroys nothing: the check-in, the report and the communication record all
 * stay on the plan, so a wrong correction costs another correction and nothing else.
 */

const STEPS_DONE = { steps: [{ key: 'plan', done: true }, { key: 'report', done: true }] };
const STEPS_FRESH = { steps: [{ key: 'plan', done: false }, { key: 'report', done: false }] };

function make(plan: any = { id: 'vp-1', employeeId: 'e1', workflowTemplate: 'call_appointment' }) {
  const audit = { log: jest.fn() };
  const prisma = {
    visitPlan: {
      findUnique: jest.fn().mockResolvedValue(plan),
      update: jest.fn().mockResolvedValue({ ...plan, workflowTemplate: 'routine_visit' }),
    },
    visitReport: { findUnique: jest.fn().mockResolvedValue(null) },
    employee: { findUnique: jest.fn().mockResolvedValue({ id: 'e1' }) },
  } as any;
  const svc = new VisitWorkflowService(prisma, audit as any, { emitChange: jest.fn() } as any, {} as any, {} as any);
  // progress() and settleAndProgress() each do their own wide read; neither is what is under test.
  (svc as any).settleAndProgress = jest.fn().mockResolvedValue({ ok: true });
  return { svc, prisma, audit };
}
const user = (role: string) => ({ id: 'u1', role, activeRole: role }) as any;

describe('a salesperson may correct a Category only before the work starts', () => {
  it('allowed while nothing past Plan is done', async () => {
    const { svc, prisma } = make();
    (svc as any).progress = jest.fn().mockResolvedValue(STEPS_FRESH);
    await svc.setTemplate(user('sales'), 'vp-1', 'routine_visit');
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ workflowTemplate: 'routine_visit' }) }),
    );
  });

  it('refused once a later step is done, and says who can do it instead', async () => {
    const { svc, prisma } = make();
    (svc as any).progress = jest.fn().mockResolvedValue(STEPS_DONE);
    await expect(svc.setTemplate(user('sales'), 'vp-1', 'routine_visit')).rejects.toThrow(/ask a manager/i);
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });

  it('and only on their own plan', async () => {
    const { svc, prisma } = make({ id: 'vp-1', employeeId: 'somebody-else', workflowTemplate: 'call_appointment' });
    (svc as any).progress = jest.fn().mockResolvedValue(STEPS_FRESH);
    await expect(svc.setTemplate(user('sales'), 'vp-1', 'routine_visit')).rejects.toThrow(/not your task/i);
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });
});

describe('a manager may correct it at any point — this is the whole point of the change', () => {
  it.each(['manager', 'admin', 'super_admin'])('%s is not stopped by progress', async (role) => {
    const { svc, prisma } = make();
    // If the manager branch ever starts consulting progress, this throws rather than passing.
    (svc as any).progress = jest.fn().mockRejectedValue(new Error('progress must not gate a manager'));
    await svc.setTemplate(user(role), 'vp-1', 'routine_visit');
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ workflowTemplate: 'routine_visit' }) }),
    );
  });

  it('a role that is neither sales nor manager is still held to the progress rule', async () => {
    // closer/hr/marketing/support are "above sales" in the UI helper but are not managers here;
    // the API list is the narrow one, so they must not inherit the override.
    const { svc } = make();
    (svc as any).progress = jest.fn().mockResolvedValue(STEPS_DONE);
    await expect(svc.setTemplate(user('closer'), 'vp-1', 'routine_visit')).rejects.toThrow(/ask a manager/i);
  });

  it('reads the permanent role, not the role switcher', async () => {
    // A manager viewing as sales is still a manager — the server decides from `role`.
    const { svc, prisma } = make();
    (svc as any).progress = jest.fn().mockRejectedValue(new Error('progress must not gate a manager'));
    await svc.setTemplate({ id: 'u1', role: 'manager', activeRole: 'sales' } as any, 'vp-1', 'routine_visit');
    expect(prisma.visitPlan.update).toHaveBeenCalled();
  });
});

describe('a correction is recorded, including what it used to say', () => {
  it('keeps the previous Category in the audit entry', async () => {
    const { svc, audit } = make({ id: 'vp-1', workflowTemplate: 'call_appointment' });
    (svc as any).progress = jest.fn().mockResolvedValue(STEPS_FRESH);
    await svc.setTemplate(user('manager'), 'vp-1', 'routine_visit');
    expect(audit.log).toHaveBeenCalledWith('u1', 'update', 'visit_plan', 'vp-1', expect.objectContaining({
      workflowTemplate: 'routine_visit',
      // without this, a management report that changed what it says about a day leaves no trace
      previousTemplate: 'call_appointment',
      correctedByManager: true,
    }));
  });
});

describe('what it refuses outright', () => {
  it('an unknown template', async () => {
    const { svc } = make();
    await expect(svc.setTemplate(user('manager'), 'vp-1', 'not_a_template')).rejects.toThrow(/Invalid template/);
  });

  it('a plan that does not exist', async () => {
    const { svc, prisma } = make();
    prisma.visitPlan.findUnique.mockResolvedValue(null);
    await expect(svc.setTemplate(user('manager'), 'vp-1', 'routine_visit')).rejects.toThrow(/not found/i);
  });
});
