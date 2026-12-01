import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PrService } from '../../src/pr/pr.service';
import { PR_APPROVER_ROLES } from '../../src/pr/pr-workflow';

/**
 * A salesperson can pick the PR approver (owner, 2026-11-19).
 *
 * The PR form filled its Responsible and Approver dropdowns from `/employees?limit=200` and
 * `/users?limit=200`, both admin-only, and swallowed the refusal - so for a salesperson writing a PR
 * both dropdowns were empty with no message. (The `/employees` canary in admin-only-lists.spec did
 * not catch it: its pattern matches `'/employees'` exactly, not with a query string.)
 *
 *   Responsible -> /employees/options (any signed-in user; active staff, id/name/code)
 *   Approver    -> /pr/approver-options (new): active users who hold an approver role, either as
 *                  their role or as one they can switch to - from the SAME list the approval checks.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');
const code = (src: string) => src.split('\n').filter((l) => {
  const t = l.trim();
  return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('{/*'));
}).join('\n');

describe('the approver list', () => {
  const run = async () => {
    const findMany = jest.fn(async () => [{ id: 'u-mgr', name: 'Mali' }]);
    const svc = new PrService({ user: { findMany } } as never, {} as never, {} as never);
    const out = await svc.approverOptions();
    return { out, args: (findMany.mock.calls[0] as any)[0] };
  };

  it('is the people who can approve: manager, super admin, admin, closer', () => {
    expect([...PR_APPROVER_ROLES].sort()).toEqual(['admin', 'closer', 'manager', 'super_admin']);
  });

  it('active accounts only', async () => {
    expect((await run()).args.where.isActive).toBe(true);
  });

  it('by their role OR a role they can switch to', async () => {
    const { args } = await run();
    expect(args.where.OR).toEqual([
      { role: { in: [...PR_APPROVER_ROLES] } },
      { additionalRoles: { hasSome: [...PR_APPROVER_ROLES] } },
    ]);
  });

  it('id and name only in the answer - no email, no role (the roles are read for the rank rule, 2026-12-01)', async () => {
    const { out, args } = await run();
    expect(args.select).toEqual({ id: true, name: true, role: true, activeRole: true, additionalRoles: true });
    expect(out).toEqual([{ id: 'u-mgr', name: 'Mali' }]);
  });
});

describe('one list for the picker and the approval', () => {
  const svc = code(read('api', 'src', 'pr', 'pr.service.ts'));
  it('the approval check reads PR_APPROVER_ROLES', () => {
    // 2026-11-19: through canApprovePr (pr-workflow.ts), which reads PR_APPROVER_ROLES over every
    // role held - see pr-approve-either-role.spec.ts
    // 2026-12-01: through decisionRefusal -> prDecisionRefusal, which asks canApprovePr first
    const i = svc.indexOf("['approved', 'rejected', 'cancelled'].includes(newStatus)");
    expect(i).toBeGreaterThan(-1);
    expect(svc.slice(i, i + 250)).toContain('this.decisionRefusal(');
    const wf = read('api', 'src', 'pr', 'pr-workflow.ts');
    expect(wf).toMatch(/export function canApprovePr[\s\S]*PR_APPROVER_ROLES/);
    expect(wf).toMatch(/export function prDecisionRefusal[\s\S]*canApprovePr\(actor\)/);
  });
  it('control: no second hand-written copy of the list is left in the service', () => {
    expect(svc).not.toContain("['manager', 'super_admin', 'admin', 'closer']");
  });
});

describe('the route', () => {
  const ctl = code(read('api', 'src', 'pr', 'pr.controller.ts'));
  it('is open to every signed-in user', () => {
    const lines = ctl.split('\n');
    const i = lines.findIndex((l) => l.includes("@Get('approver-options')"));
    expect(i).toBeGreaterThan(-1);
    expect(lines.slice(i, i + 3).join('\n')).toContain('@Roles()');
  });
  it("is declared before ':id', or ':id' would answer it", () => {
    expect(ctl.indexOf("@Get('approver-options')")).toBeLessThan(ctl.indexOf("@Get(':id')"));
  });
});

describe('the PR form', () => {
  const form = code(read('web', 'src', 'pages', 'PrFormPage.tsx'));
  it('asks for the lists every role may read', () => {
    expect(form).toContain("'/employees/options'");
    expect(form).toContain("'/pr/approver-options'");
  });
  it('no longer asks for the admin-only lists', () => {
    expect(form).not.toMatch(/'\/employees\?/);
    expect(form).not.toMatch(/'\/users\?/);
  });
  it('says so when a list fails instead of showing an empty dropdown', () => {
    expect(form).toContain('setPickerError');
    expect(form).toMatch(/pickerError &&/);
    expect(form).not.toContain('catch { /* ignore */ }');
  });
  it('an edit still shows the person already on the PR when they are not in the list', () => {
    expect(form).toContain('(cannot approve now)');
    expect(form).toContain('(no longer listed)');
  });
});
