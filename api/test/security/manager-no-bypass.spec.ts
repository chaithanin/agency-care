import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard, ROLES_KEY } from '../../src/auth/guards';
import { assertMayChangeAccount, accountRank, rankOf } from '../../src/common/role-assignment';
import { UserService } from '../../src/user/user.service';
import { UserController } from '../../src/user/user.controller';
import { PeopleController } from '../../src/people/people.controller';
import { ZohoController } from '../../src/integrations/zoho/zoho.controller';
import { MetaController } from '../../src/integrations/meta/meta.controller';
import { AgencyController } from '../../src/agency/agency.controller';
import { TagController } from '../../src/tag/tag.controller';
import { LineRichMenuController } from '../../src/line-rich-menu/line-rich-menu.controller';
import { NotificationController } from '../../src/notification/notification.controller';

/**
 * A manager holds what is written for a manager, and nothing more (owner, 2026-11-30).
 *
 * RolesGuard used to end with "manager and super_admin bypass all role checks". 58 routes written
 * for administrators let a manager in only through that line - among them /users, where a manager
 * could make anyone, themselves included, a super_admin. The owner chose per group: 37 keep a
 * manager by naming it (notifications, tags, LINE rich menu, location checks, CTN/Booking retries,
 * assessment categories, AI tasks, yearly plans, user management), 20 are administrators' only
 * (Meta and Zoho connections, role migration, agency approval, impersonation, marketing sync,
 * deleting promotions and regulations). Account changes are bounded in UserService: nobody gives or
 * touches a role above their own.
 *
 * 2026-12-03 - agency approval moved out of the administrators-only group. Asked for from the
 * Agency Approvals page, where a manager saw the queue and could not decide ("manager needs to be
 * able to approve it"), and confirmed before the change. It is done the only way this file allows:
 * the two routes NAME `manager`. Nothing else in the administrators-only group moved, and the
 * bypass did not come back - both are still asserted below.
 */

type Req = { method: string; originalUrl: string; user?: { role?: string; deptCode?: string } };
const guard = (roles: string[] | undefined, user: Req['user'], method = 'GET') => {
  const reflector = { getAllAndOverride: () => roles } as unknown as Reflector;
  const ctx = {
    getHandler: () => undefined, getClass: () => undefined,
    switchToHttp: () => ({ getRequest: (): Req => ({ method, originalUrl: '/api/x', user }) }),
  } as never;
  return () => new RolesGuard(reflector).canActivate(ctx);
};

describe('RolesGuard has no manager bypass', () => {
  it('a manager is refused a route written for administrators only', () => {
    expect(guard(['admin'], { role: 'manager' })).toThrow(ForbiddenException);
    expect(guard(['admin', 'super_admin'], { role: 'manager' })).toThrow(ForbiddenException);
  });

  it('a manager passes where the route names a manager, or a role a manager holds', () => {
    expect(guard(['admin', 'manager'], { role: 'manager' })()).toBe(true);
    expect(guard(['admin', 'closer'], { role: 'manager' })()).toBe(true); // manager implies closer
  });

  it('super_admin still passes everything; admin and closer unchanged', () => {
    expect(guard(['admin'], { role: 'super_admin' })()).toBe(true);
    expect(guard(['hr'], { role: 'super_admin' })()).toBe(true);
    expect(guard(['admin'], { role: 'admin' })()).toBe(true);
    expect(guard(['admin'], { role: 'closer' })).toThrow(ForbiddenException);
  });

  it('the bypass line is gone and must not come back', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'auth', 'guards.ts'), 'utf8');
    expect(src).not.toMatch(/user\.role === 'manager'\s*\|\|\s*user\.role === 'super_admin'\)\s*return true/);
    expect(src).toMatch(/if \(user\.role === 'super_admin'\) return true;/);
  });
});

/** The roles guarding a handler: its own @Roles, else its class's - as getAllAndOverride reads them. */
const rolesOf = (cls: any, handler: string): string[] =>
  Reflect.getMetadata(ROLES_KEY, cls.prototype[handler]) ?? Reflect.getMetadata(ROLES_KEY, cls) ?? [];
const managerIn = (roles: string[]) => ['manager', 'closer', 'sales', 'staff'].some((r) => roles.includes(r));

describe('the owner’s choices, route by route', () => {
  it('administrators only: Zoho and Meta connections, role migration', () => {
    for (const h of ['connect', 'undoImport', 'disconnect']) {
      expect((ZohoController.prototype as any)[h]).toBeDefined();
      expect(managerIn(rolesOf(ZohoController, h))).toBe(false);
    }
    for (const h of ['saveToken', 'discover', 'updateAsset', 'startReceiving', 'stopReceiving', 'readLeads', 'disconnect']) {
      expect((MetaController.prototype as any)[h]).toBeDefined();
      expect(managerIn(rolesOf(MetaController, h))).toBe(false);
    }
    expect(managerIn(rolesOf(PeopleController, 'applyMigration'))).toBe(false);
  });

  it('agency approval: a manager by name since 2026-12-03 - and nobody below a manager', () => {
    for (const h of ['approveAgency', 'rejectAgency']) {
      const roles = rolesOf(AgencyController, h);
      expect(roles).toEqual(['admin', 'super_admin', 'manager']);
      // NEGATIVE - opening it to a manager did not open it to a closer, a seller or staff
      expect(['closer', 'sales', 'staff'].some((r) => roles.includes(r))).toBe(false);
      // and the guard itself agrees: a manager passes, a closer and a seller are refused
      expect(guard(roles, { role: 'manager' }, 'PATCH')()).toBe(true);
      expect(guard(roles, { role: 'closer' }, 'PATCH')).toThrow(ForbiddenException);
      expect(guard(roles, { role: 'sales' }, 'PATCH')).toThrow(ForbiddenException);
    }
  });

  it('a manager kept by name: users, tags, LINE rich menu, notification settings', () => {
    expect(Reflect.getMetadata(ROLES_KEY, UserController)).toEqual(['admin', 'manager']);
    for (const h of ['update', 'resetPassword', 'delete', 'create']) expect(rolesOf(UserController, h)).toContain('manager');
    expect(Reflect.getMetadata(ROLES_KEY, LineRichMenuController)).toContain('manager');
    for (const h of Object.getOwnPropertyNames(TagController.prototype)) {
      const roles = Reflect.getMetadata(ROLES_KEY, (TagController.prototype as any)[h]);
      if (roles) expect(managerIn(roles)).toBe(true);
    }
    const notif = Object.getOwnPropertyNames(NotificationController.prototype)
      .map((h) => Reflect.getMetadata(ROLES_KEY, (NotificationController.prototype as any)[h]))
      .filter((r: string[] | undefined) => r && r.includes('admin'));
    for (const roles of notif) expect(managerIn(roles)).toBe(true);
  });
});

describe('nobody gives or touches a role above their own', () => {
  it('rank: super_admin above admin above manager above closer above sales', () => {
    expect(rankOf('super_admin')).toBeLessThan(rankOf('admin'));
    expect(rankOf('admin')).toBeLessThan(rankOf('manager'));
    expect(rankOf('manager')).toBeLessThan(rankOf('closer'));
    expect(rankOf('closer')).toBeLessThan(rankOf('sales'));
    expect(accountRank('sales', ['admin'])).toBe(rankOf('admin')); // an additional role counts
  });

  const m = { actorId: 'm1', actorRole: 'manager' };
  it('a manager may create and change accounts up to manager', () => {
    expect(() => assertMayChangeAccount({ ...m, newRole: 'sales' })).not.toThrow();
    expect(() => assertMayChangeAccount({ ...m, newRole: 'manager' })).not.toThrow();
    expect(() => assertMayChangeAccount({ ...m, targetId: 'u2', targetRole: 'sales', newRole: 'closer' })).not.toThrow();
  });

  it('a manager may not give admin or super_admin, as a role or an additional role', () => {
    expect(() => assertMayChangeAccount({ ...m, newRole: 'super_admin' })).toThrow('above your own');
    expect(() => assertMayChangeAccount({ ...m, newRole: 'admin' })).toThrow(ForbiddenException);
    expect(() => assertMayChangeAccount({ ...m, targetId: 'u2', targetRole: 'sales', newAdditionalRoles: ['admin'] })).toThrow(ForbiddenException);
  });

  it('a manager may not change, reset or remove an administrator - including one hidden in additional roles', () => {
    expect(() => assertMayChangeAccount({ ...m, targetId: 'a1', targetRole: 'admin' })).toThrow('above your own');
    expect(() => assertMayChangeAccount({ ...m, targetId: 's1', targetRole: 'super_admin' })).toThrow(ForbiddenException);
    expect(() => assertMayChangeAccount({ ...m, targetId: 'u3', targetRole: 'sales', targetAdditionalRoles: ['admin'] })).toThrow(ForbiddenException);
  });

  it('nobody changes their own role - the self-promotion that started this', () => {
    expect(() => assertMayChangeAccount({ ...m, targetId: 'm1', targetRole: 'manager', newRole: 'super_admin' })).toThrow(ForbiddenException);
    expect(() => assertMayChangeAccount({ ...m, targetId: 'm1', targetRole: 'manager', newRole: 'manager' })).toThrow('your own role');
    expect(() => assertMayChangeAccount({ ...m, targetId: 'm1', targetRole: 'manager' })).not.toThrow(); // a name or photo is fine
  });

  it('an admin may not make a super_admin; super_admin may do anything', () => {
    expect(() => assertMayChangeAccount({ actorId: 'a1', actorRole: 'admin', newRole: 'super_admin' })).toThrow(ForbiddenException);
    expect(() => assertMayChangeAccount({ actorId: 'a1', actorRole: 'admin', newRole: 'admin' })).not.toThrow();
    expect(() => assertMayChangeAccount({ actorId: 's1', actorRole: 'super_admin', targetId: 's1', targetRole: 'super_admin', newRole: 'admin' })).not.toThrow();
  });
});

describe('UserService enforces it before anything is written', () => {
  const users: Record<string, { id: string; role: string; additionalRoles: string[]; email: string; name: string }> = {
    m1: { id: 'm1', role: 'manager', additionalRoles: [], email: 'm@x', name: 'M' },
    a1: { id: 'a1', role: 'admin', additionalRoles: [], email: 'a@x', name: 'A' },
    s9: { id: 's9', role: 'sales', additionalRoles: [], email: 's@x', name: 'S' },
  };
  const make = () => {
    const writes: string[] = [];
    const prisma: any = {
      user: {
        findUnique: jest.fn(async ({ where }: any) => (where.id ? users[where.id] ?? null : null)),
        update: jest.fn(async ({ where }: any) => { writes.push(`update ${where.id}`); return users[where.id]; }),
        create: jest.fn(async ({ data }: any) => { writes.push(`create ${data.role}`); return { id: 'n1', ...data }; }),
        delete: jest.fn(async ({ where }: any) => { writes.push(`delete ${where.id}`); return users[where.id]; }),
      },
      employee: { updateMany: jest.fn(async () => ({ count: 0 })) },
    };
    const audit = { log: jest.fn(async () => undefined) };
    const svc = new UserService(prisma, audit as never, {} as never);
    return { svc, writes };
  };

  it('a manager making themselves super_admin is refused, and nothing is written', async () => {
    const { svc, writes } = make();
    await expect(svc.update('m1', { role: 'super_admin' } as never, 'm1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes).toEqual([]);
  });

  it('a manager cannot reset an administrator’s password or delete one', async () => {
    const { svc, writes } = make();
    await expect(svc.resetPassword('a1', { password: 'x123456' } as never, 'm1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.delete('a1', 'm1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes).toEqual([]);
  });

  it('a manager creating a super_admin is refused; creating a seller works', async () => {
    const { svc, writes } = make();
    await expect(svc.create({ email: 'z@x', name: 'Z', password: 'x123456', role: 'super_admin' } as never, 'm1')).rejects.toBeInstanceOf(ForbiddenException);
    await svc.create({ email: 'y@x', name: 'Y', password: 'x123456', role: 'sales' } as never, 'm1');
    expect(writes).toEqual(['create sales']);
  });

  it('a manager can still change a seller', async () => {
    const { svc, writes } = make();
    await svc.update('s9', { role: 'closer' } as never, 'm1');
    expect(writes).toContain('update s9');
  });
});

describe('the People master writes roles too, and is held to the same rule', () => {
  const svc = readFileSync(join(__dirname, '..', '..', 'src', 'people', 'people.service.ts'), 'utf8');
  it('creating a person checks the role given before the account is created', () => {
    const check = svc.indexOf("assertMayChangeAccount({ actorId: user.id, actorRole: user.role, newRole: dto.systemRole ?? 'sales'");
    const create = svc.indexOf('tx.user.create(');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(create);
  });
  it('editing a person’s roles goes through UserService.update, which checks', () => {
    expect(svc).toContain('await this.users.update(userId, login as never, user.id)');
  });
});
