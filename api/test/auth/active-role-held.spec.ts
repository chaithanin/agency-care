import * as fs from 'fs';
import * as path from 'path';
import { can, effectiveRole } from '../../src/common/role-access';
import { APPROVER_ROLES } from '../../src/approvals/approvals.rules';

/**
 * "k.win should see all staff and sees only his own data" (owner, 2026-10-22).
 *
 * His account is `role: admin`, `additionalRoles: []`. The permission layer is built on one stated
 * invariant — `common/role-access.ts` says it in its own header — that `switchRole` only accepts
 * `[role, ...additionalRoles]`, "so activeRole can never be a role the person was not given".
 *
 * The column defaults to `sales`, and setting it from the account's real role AT CREATION came
 * later than the first accounts. So an account made before that line can hold `role = admin` with
 * `active_role = sales`: a combination the switcher cannot produce, that the invariant says is
 * impossible, and that no screen in the system displays.
 *
 * Where a gate reads the switched role FIRST, such an account is read as a salesperson.
 */
const SRC = path.join(__dirname, '..', '..', 'src');
const read = (p: string) => fs.readFileSync(path.join(SRC, p), 'utf8');

describe('an account is read as a role it was never given', () => {
  const win = { role: 'admin', activeRole: 'sales' };

  it('either role grants, so the shared rule gets it right', () => {
    expect(can(win, ['admin', 'super_admin', 'closer'])).toBe(true);
    expect(effectiveRole(win)).toBe('admin');
  });

  it('but a gate that reads the switched role alone does not', () => {
    // this is the shape the approvals queue had: activeRole ?? role
    const naive = (u: typeof win) => ['admin', 'super_admin', 'closer'].includes(u.activeRole ?? u.role);
    expect(naive(win)).toBe(false);
  });
});

describe('the approvals queue asks both roles', () => {
  const controller = read('approvals/approvals.controller.ts');

  it('uses the shared rule rather than the switched role', () => {
    // 2026-11-18: the gate became a value, because a request ADDRESSED to someone is theirs to
    // decide whatever their role (test/approvals/approval-request-tags.spec.ts). Same shared rule.
    // 2026-11-28: each kind of item now follows its own module's rule (decides()), still with both
    // roles - can() for the lists, canApprovePr for PRs, effectiveRole for documents.
    // 2026-12-01: expenses take the Expenses page's own roles (a manager included); which claim
    // each may decide is the expense rule, item by item (test/expenses/approver-rank.spec.ts)
    expect(controller).toMatch(/case 'expense': return can\(user, EXPENSE_MANAGER_ROLES\)/);
    // 2026-12-01: leave follows its own rule, which reads every role held (leave-approval.rules.ts)
    expect(controller).toMatch(/case 'leave': return canApproveLeave\(user\)/);
    expect(controller).toMatch(/decides\(req\.user, module\)/);
    expect(controller).not.toMatch(/req\.user\.activeRole \?\? req\.user\.role \?\? 'sales'/);
  });

  it('decides with the more privileged of the two when one string is needed', () => {
    // an expense is decided as `expenseActor(req.user)`, which reads it the same way
    expect(controller).toMatch(/role: effectiveRole\(u\)/);
    expect(controller).toMatch(/this\.expenses\.decide\(expenseActor\(req\.user\)/);
    expect(controller).not.toMatch(/role: req\.user\.activeRole \?\? req\.user\.role/);
  });

  it('and who may approve has NOT changed — only which role is consulted', () => {
    expect([...APPROVER_ROLES].sort()).toEqual(['admin', 'closer', 'super_admin']);
  });
});

describe('the impossible state is repaired at startup', () => {
  const prisma = read('prisma/prisma.service.ts');
  const step = prisma.slice(prisma.indexOf('private async ensureActiveRoleIsHeld'));

  it('runs as part of the startup migrations', () => {
    expect(prisma).toMatch(/await this\.ensureActiveRoleIsHeld\(\);/);
  });

  it('only touches rows where the switched role is not one the account holds', () => {
    expect(step).toMatch(/WHERE "active_role" <> "role"/);
    expect(step).toMatch(/AND NOT \("active_role"::text = ANY\("additional_roles"\)\)/);
  });

  it('leaves a deliberate switch alone — an admin who also holds sales keeps it', () => {
    // the repair is defined by "not a held role", so holding it is the whole exemption
    expect(step).toContain('additional_roles');
  });

  it('sets it to the permanent role, which is the only value that is certainly held', () => {
    expect(step).toMatch(/SET "active_role" = "role"/);
  });

  it('says how many it repaired, because a silent data fix is one nobody can check', () => {
    expect(step).toMatch(/active_role repaired on \$\{fixed\} account\(s\)/);
  });

  it('announces itself like every other startup step', () => {
    expect(step).toMatch(/Active role matches a held role ready/);
  });
});

describe('and the state is visible, so this cannot hide again', () => {
  const page = fs.readFileSync(
    path.join(SRC, '..', '..', 'web', 'src', 'pages', 'UsersPage.tsx'), 'utf8');

  it('the admin user list carries the switched role', () => {
    expect(read('user/user.service.ts')).toMatch(/activeRole: true,/);
  });

  it('a row whose two roles disagree says so', () => {
    expect(page).toMatch(/u\.activeRole && u\.activeRole !== u\.role/);
    expect(page).toMatch(/viewing as \$\{roleLabel\[u\.activeRole\] \?\? u\.activeRole\}/);
  });

  it('and says nothing when they agree, which is almost every row', () => {
    expect(page).toMatch(/u\.activeRole !== u\.role && \(/);
  });
});
