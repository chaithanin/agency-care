import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { PeopleService } from '../../src/people/people.service';
import { EmployeeService } from '../../src/employee/employee.service';
import { positionMoves, MASTER_FOR } from '../../src/people/position-align-fixup';

/**
 * The one staff page (owner, 2026-11-27: "edit everything in one place, no switching back and
 * forth"; one Position field, from the master list). One save → PATCH /people/employees/:id, which
 * hands each part to the writer that owns its rules.
 */
function fake(emp: any) {
  const positions: Record<string, string> = { pSales: 'SALES_EXECUTIVE', pOnline: 'ONLINE_SALE' };
  const prisma: any = {
    employee: {
      findUnique: jest.fn(async () => ({ ...emp })),
      update: jest.fn(async ({ data }: any) => Object.assign(emp, data)),
    },
    jobPosition: { findUnique: async ({ where }: any) => (positions[where.id] ? { id: where.id, code: positions[where.id] } : null) },
    department: { findUnique: async ({ where }: any) => (where.id === 'gone' ? null : { id: where.id }) },
    workZone: { findUnique: async ({ where }: any) => (where.id === 'gone' ? null : { id: where.id }) },
  };
  // the REAL guard, so the primary-admin / yourself rule is exercised
  const real = new EmployeeService({} as any, {} as any);
  const employees = {
    update: jest.fn(async () => ({})),
    checkCode: jest.fn(async (_id: string, c: string) => c.trim()),
    assertCanDisable: jest.fn((e: any, a: string, me?: string) => real.assertCanDisable(e, a, me)),
  };
  const users = {
    update: jest.fn(async () => ({})), checkEmail: jest.fn(async (_id: string, e: string) => e),
    checkMayUpdate: jest.fn(async () => ({})), // the real rule: test/security/manager-no-bypass.spec.ts
  };
  const svc = new PeopleService(prisma, { log: jest.fn(async () => undefined) } as any, employees as any, users as any);
  return { svc, prisma, employees, users, emp };
}
const admin = { id: 'a1', role: 'admin', activeRole: 'admin' } as any;
const closer = { id: 'c1', role: 'closer', activeRole: 'closer' } as any;
// a closer whose manager rights are only an EXTRA role, switched to it
const closerAsManager = { id: 'c2', role: 'closer', activeRole: 'manager', additionalRoles: ['manager'] } as any;

describe('one save, each part through its own writer', () => {
  it('profile → Employees writer, work → here, login → Users writer', async () => {
    const t = fake({ id: 'e1', userId: 'u1', positionId: 'pSales', position: 'sales', user: { email: 'x@y.z' } });
    await t.svc.updateEmployeeProfile(admin, 'e1', {
      name: 'Osman', phone: '080', lineUserId: 'Uabc', code: 'OS-1', inTraining: true,
      positionId: 'pOnline', departmentId: 'd1', reportsToId: 'e9',
      email: 'osman', systemRole: 'staff', additionalRoles: ['manager'], isActive: false,
    } as any);
    expect(t.employees.checkCode).toHaveBeenCalledWith('e1', 'OS-1');
    expect(t.users.checkEmail).toHaveBeenCalledWith('u1', 'osman'); // checked BEFORE any write
    expect(t.employees.update).toHaveBeenCalledWith('e1', { code: 'OS-1', name: 'Osman', phone: '080', lineUserId: 'Uabc', inTraining: true }, 'a1');
    expect(t.emp).toMatchObject({ positionId: 'pOnline', position: 'online_sale', departmentId: 'd1', reportsToId: 'e9' });
    expect(t.emp.isActive).toBeUndefined(); // Active goes through the account, which carries it over
    expect(t.users.update).toHaveBeenCalledWith('u1', { email: 'osman', role: 'staff', additionalRoles: ['manager'], isActive: false }, 'a1');
  });

  it('a person with no login: Active is written on the staff record; an email is refused', async () => {
    const t = fake({ id: 'e1', userId: null, positionId: null, position: 'sales', user: null });
    await t.svc.updateEmployeeProfile(admin, 'e1', { isActive: false } as any);
    expect(t.emp.isActive).toBe(false);
    expect(t.users.update).not.toHaveBeenCalled();
    await expect(t.svc.updateEmployeeProfile(admin, 'e1', { email: 'x@y.z' } as any)).rejects.toThrow(/no login account/);
  });

  it('linking an account: the link is made first and the login fields go to THAT account', async () => {
    const t = fake({ id: 'e1', userId: null, positionId: null, position: 'sales', user: null });
    await t.svc.updateEmployeeProfile(admin, 'e1', { existingUserId: 'u7', systemRole: 'staff' } as any);
    expect(t.employees.update).toHaveBeenCalledWith('e1', { userId: 'u7' }, 'a1');
    expect(t.users.update).toHaveBeenCalledWith('u7', { role: 'staff' }, 'a1');
  });

  it('unlinking a login: the account is let go, its login fields are not touched', async () => {
    const t = fake({ id: 'e1', userId: 'u1', positionId: null, position: 'sales', user: { email: 'x@y.z' } });
    await t.svc.updateEmployeeProfile(admin, 'e1', { existingUserId: '', isActive: true } as any);
    expect(t.employees.update).toHaveBeenCalledWith('e1', { userId: '' }, 'a1');
    expect(t.users.update).not.toHaveBeenCalled();
    expect(t.emp.isActive).toBe(true);
  });

  it('the rights side (login, roles, department) is for managers and administrators by PERMANENT role', async () => {
    const t = fake({ id: 'e1', userId: 'u1', positionId: 'pSales', position: 'sales', user: { email: 'x@y.z' } });
    const rights = [{ systemRole: 'admin' }, { email: 'a@b.c' }, { additionalRoles: ['admin'] }, { existingUserId: 'u2' },
      { departmentId: 'dHR' }]; // a department grants rights: HR → hr, Marketing → marketing
    for (const body of rights) {
      await expect(t.svc.updateEmployeeProfile(closer, 'e1', body as any)).rejects.toThrow(ForbiddenException);
      // an EXTRA manager role, switched to, is not enough — or they could make themselves super_admin
      await expect(t.svc.updateEmployeeProfile(closerAsManager, 'e1', body as any)).rejects.toThrow(ForbiddenException);
    }
    expect(t.employees.update).not.toHaveBeenCalled();
    expect(t.users.update).not.toHaveBeenCalled();
    // the profile stays open to a closer, as it was on the Employees page
    await t.svc.updateEmployeeProfile(closer, 'e1', { phone: '081' } as any);
    expect(t.employees.update).toHaveBeenCalledWith('e1', { phone: '081' }, 'c1');
  });

  it('switching off: never the primary admin, never yourself — checked before any write', async () => {
    const primary = process.env.SEED_ADMIN_EMAIL || 'admin@example.com';
    const t = fake({ id: 'e1', userId: 'u1', positionId: null, position: 'sales', user: { email: primary } });
    await expect(t.svc.updateEmployeeProfile(admin, 'e1', { isActive: false } as any)).rejects.toThrow(/primary admin/);
    const me = fake({ id: 'e2', userId: 'a1', positionId: null, position: 'sales', user: { email: 'me@x.y' } });
    await expect(me.svc.updateEmployeeProfile(admin, 'e2', { isActive: false } as any)).rejects.toThrow(/your own account/);
    expect(t.users.update).not.toHaveBeenCalled();
    expect(me.users.update).not.toHaveBeenCalled();
  });

  it('a department or position deleted meanwhile is refused BEFORE the profile is saved', async () => {
    const t = fake({ id: 'e1', userId: 'u1', positionId: null, position: 'sales', user: { email: 'x@y.z' } });
    await expect(t.svc.updateEmployeeProfile(admin, 'e1', { phone: '1', departmentId: 'gone' } as any)).rejects.toThrow(/no longer exists/);
    await expect(t.svc.updateEmployeeProfile(admin, 'e1', { phone: '1', positionId: 'nope' } as any)).rejects.toThrow(/no longer exists/);
    await expect(t.svc.updateEmployeeProfile(admin, 'e1', { phone: '1', zoneId: 'gone' } as any)).rejects.toThrow(/no longer exists/);
    expect(t.employees.update).not.toHaveBeenCalled();
  });

  it('reporting to oneself is refused before anything is written', async () => {
    const t = fake({ id: 'e1', userId: 'u1', positionId: null, position: 'sales', user: { email: 'x@y.z' } });
    await expect(t.svc.updateEmployeeProfile(admin, 'e1', { reportsToId: 'e1', phone: '1' } as any)).rejects.toThrow(/themselves/);
    expect(t.employees.update).not.toHaveBeenCalled();
  });
});

describe('one rule each, shared', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
  it('the staff code and the login email each have ONE check, used by both writers', () => {
    const emp = SRC('employee', 'employee.service.ts');
    expect(emp).toContain('rest.code = await this.checkCode(id, rest.code);');
    expect(emp.match(/Employee code \$\{code\} is already in use/g)?.length).toBe(1);
    const usr = SRC('user', 'user.service.ts');
    expect(usr).toContain('await this.checkEmail(id, dto.email)');
    // the update path has no copy of its own any more (create keeps its own, untouched here)
    const update = usr.slice(usr.indexOf('  async update(id: string, dto: UpdateUserDto'));
    expect(update.slice(0, update.indexOf('\n  }\n'))).not.toContain('@agencycare.local');
  });

  it('the Employees route: Active switches the login too, behind the same guard as the row toggle', () => {
    const emp = SRC('employee', 'employee.service.ts');
    expect(emp).toContain('data: { isActive: rest.isActive } });');
    expect(emp).toContain("if (dto.isActive === false) this.assertCanDisable(emp, 'disable', actorId);");
  });

  it('the Employees route cannot change the login either (email, linked account)', () => {
    const c = SRC('employee', 'employee.controller.ts');
    expect(c).toContain('if ((dto.email !== undefined || dto.userId !== undefined) && !isLoginEditor(user)) {');
    expect(c).toContain('return this.service.update(id, dto, user.id);');
  });
});

describe('one Position field: the two position fields made to agree once', () => {
  const ids = new Map<string, string>([...Object.values(MASTER_FOR), 'HR_OFFICER', 'CLOSING_MANAGER'].map((c) => [c, `id_${c}`]));
  it("the rules' field wins; rows that already agree are left alone", () => {
    const moves = positionMoves([
      { id: 'osman', position: 'online_sale', positionId: 'id_SALES_EXECUTIVE', code: 'SALES_EXECUTIVE' }, // disagree → Online Sale
      { id: 'ann', position: 'closer', positionId: null, code: null },                                     // none → Closer
      { id: 'bo', position: 'sales', positionId: null, code: null },                                       // none counts as sales: agree
      { id: 'hr', position: 'sales', positionId: 'id_HR_OFFICER', code: 'HR_OFFICER' },                    // maps to sales: agree
      { id: 'cm', position: 'closer', positionId: 'id_CLOSING_MANAGER', code: 'CLOSING_MANAGER' },         // maps to closer: agree
    ], ids);
    expect(moves).toEqual([
      { id: 'osman', from: 'id_SALES_EXECUTIVE', to: 'id_ONLINE_SALE' },
      { id: 'ann', from: null, to: 'id_CLOSER' },
    ]);
  });

  it('runs once, after the master list is seeded, with an undo table', () => {
    const fix = readFileSync(join(__dirname, '..', '..', 'src', 'people', 'position-align-fixup.ts'), 'utf8');
    expect(fix).toContain("export const POSITION_ALIGN_KEY = 'position-align-v1';");
    expect(fix).toContain("POSITION_ALIGN_UNDO_TABLE = 'position_align_undo'");
    const prisma = readFileSync(join(__dirname, '..', '..', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    const seedEnd = prisma.indexOf("cuid('pos', i), pos.code, pos.name, pos.dept");
    expect(prisma.indexOf('await runPositionAlign(this, this.logger);')).toBeGreaterThan(seedEnd);
  });
});

describe('the web: one place', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  it('the Employees page edits through the one dialog; /users lands on its accounts tab', () => {
    const page = WEB('pages', 'EmployeesPage.tsx');
    expect(page).toContain('<StaffEditDialog staff={edit as StaffRow | null}');
    expect(page).not.toContain('api.patch(`/employees/${edit.id}`');
    expect(page).toContain("{tab === 'accounts' ? <UsersPage embedded /> : <StaffList />}");
    expect(WEB('App.tsx')).toContain('<Route path="/users" element={<Navigate to="/employees?tab=accounts" replace />} />');
    // the accounts tab shows only accounts with no staff profile — nobody is edited in two places
    expect(WEB('pages', 'UsersPage.tsx')).toContain('const base = embedded ? rows.filter((u) => !u.employee) : rows;');
  });

  it('the dialog: diff-only save, permanent-role gate, the old view-as guards, current position always shown', () => {
    const d = WEB('components', 'StaffEditDialog.tsx');
    expect(d).toContain('api.patch(`/people/employees/${staff.id}`, body)');
    expect(d).toContain('const loginEditor = !!me && LOGIN_EDITORS.includes(me.role);');
    expect(d).toContain('IMPERSONATORS.includes(me.role) && !me.isImpersonated && staff?.user?.id !== me.id');
    expect(d).toContain('(p) => p.id === f?.positionId ||');
  });
});
