import { ForbiddenException } from '@nestjs/common';
import { TEMPLATE_REFUSED, WorkflowController } from '../../src/workflow/workflow.controller';

/**
 * Workflow templates: managers only (owner, 2026-11-18). Creating, changing, deleting a template and
 * "Save as template" need manager / admin / super_admin by EITHER role (common/role-access.ts `can`).
 * Listing templates and starting a workflow stay open to everyone.
 *
 * The real controller over a stub service: what reaches the service is what gets written.
 */

type U = { id: string; role?: string | null; activeRole?: string | null };

const SALES: U = { id: 'u-sales', role: 'sales', activeRole: 'sales' };
const CLOSER: U = { id: 'u-closer', role: 'closer', activeRole: 'closer' };
const MANAGER: U = { id: 'u-mgr', role: 'manager', activeRole: 'manager' };
// a salesperson who also holds manager and has switched to it — allowed by the active role
const SALES_ACTING_MANAGER: U = { id: 'u-sm', role: 'sales', activeRole: 'manager' };
// control: an admin viewing as sales is still an admin — allowed by the permanent role
const ADMIN_AS_SALES: U = { id: 'u-adm', role: 'admin', activeRole: 'sales' };
const SUPER: U = { id: 'u-sup', role: 'super_admin', activeRole: 'super_admin' };

function make() {
  const svc = {
    listTemplates: jest.fn(async () => []),
    createTemplate: jest.fn(async () => ({ id: 'tpl-1' })),
    updateTemplate: jest.fn(async () => ({ id: 'tpl-1' })),
    deleteTemplate: jest.fn(async () => ({ id: 'tpl-1' })),
    saveInstanceAsTemplate: jest.fn(async () => ({ id: 'tpl-2' })),
    createInstance: jest.fn(async () => ({ id: 'wf-1' })),
    listInstances: jest.fn(async () => []),
  };
  return { svc, ctl: new WorkflowController(svc as never) };
}

const TPL = { name: 'Onboard', steps: [{ title: 'Call' }] };

/** Every template-keeping endpoint, called as `user`. */
const keepers = (ctl: WorkflowController, user: U) => [
  () => ctl.createTemplate({ user } as never, TPL),
  () => ctl.updateTemplate({ user } as never, 'tpl-1', { name: 'Renamed' }),
  () => ctl.deleteTemplate({ user } as never, 'tpl-1'),
  () => ctl.saveAsTemplate({ user } as never, 'wf-1', { name: 'Again' }),
];

describe('workflow templates: managers only', () => {
  it.each([['a salesperson', SALES], ['a closer', CLOSER]])('%s is refused create / edit / delete / save-as-template with a plain 403', async (_l, user) => {
    const { svc, ctl } = make();
    for (const call of keepers(ctl, user)) {
      let err: unknown;
      try { await call(); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).getStatus()).toBe(403);
      expect((err as ForbiddenException).message).toBe(TEMPLATE_REFUSED);
    }
    expect(svc.createTemplate).not.toHaveBeenCalled();
    expect(svc.updateTemplate).not.toHaveBeenCalled();
    expect(svc.deleteTemplate).not.toHaveBeenCalled();
    expect(svc.saveInstanceAsTemplate).not.toHaveBeenCalled();
  });

  it.each([
    ['a manager', MANAGER],
    ['a salesperson acting as manager (active role)', SALES_ACTING_MANAGER],
    ['an admin viewing as sales (permanent role) - the control', ADMIN_AS_SALES],
    ['a super admin', SUPER],
  ])('%s may keep templates', async (_l, user) => {
    const { svc, ctl } = make();
    for (const call of keepers(ctl, user)) await expect(call()).resolves.toBeDefined();
    expect(svc.createTemplate).toHaveBeenCalledWith(user.id, TPL);
    // the acting user rides along for the History line (2026-12-01)
    expect(svc.updateTemplate).toHaveBeenCalledWith('tpl-1', { name: 'Renamed' }, user.id);
    expect(svc.deleteTemplate).toHaveBeenCalledWith('tpl-1', user.id);
    expect(svc.saveInstanceAsTemplate).toHaveBeenCalledWith(user.id, 'wf-1', { name: 'Again' });
  });

  it('a salesperson may still list templates and start a workflow from one', async () => {
    const { svc, ctl } = make();
    await expect(ctl.templates()).resolves.toEqual([]);
    await expect(ctl.createInstance({ user: SALES } as never, { templateId: 'tpl-1', assigneeIds: ['e-ann'] })).resolves.toEqual({ id: 'wf-1' });
    // the account goes along since 2026-12-16: a main task's sub-tasks follow the rule of every task
    expect(svc.createInstance).toHaveBeenCalledWith('u-sales', { templateId: 'tpl-1', assigneeIds: ['e-ann'] }, SALES);
  });

  it('the refusal is English and says who may', () => {
    expect(TEMPLATE_REFUSED).toMatch(/^[\x20-\x7E]+$/);
    expect(TEMPLATE_REFUSED).toMatch(/manager or admin/);
  });
});
