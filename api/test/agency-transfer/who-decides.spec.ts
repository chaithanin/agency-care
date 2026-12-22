import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { AgencyTransferService } from '../../src/agency-transfer/agency-transfer.service';
import { ADMIN_ROLES, can } from '../../src/common/role-access';

/**
 * Who may approve, reject and see every agency transfer (2026-11-18).
 *
 * Flagged as "uses the active role, which the rest of the code base was moved off". That was
 * wrong: common/role-access.ts records the owner's rule (17-19 Oct) that for a PERMISSION either
 * role grants it, because `switchRole` only accepts a role the account holds. Five other services
 * read both roles the same way. Changing this one to the permanent role alone would have stopped a
 * salesperson who also holds manager from approving a transfer.
 *
 * So the behaviour is pinned here, and the service asks the shared rule instead of keeping a copy.
 */

type Row = Record<string, any>;
const u = (role: string, activeRole = role, id = 'u1') => ({ id, role, activeRole }) as never;

function world() {
  const decided: Row[] = [];
  const pending = { id: 'tr1', agencyId: 'ag1', kind: 'share', status: 'pending', toEmployeeId: 'emp-new', requestedById: 'u-req' };
  const prisma = {
    agencyTransferRequest: {
      findUnique: async () => ({ ...pending }),
      findMany: async ({ where }: { where: Row }) => { decided.push({ listWhere: where }); return []; },
      update: async ({ data }: { data: Row }) => { decided.push(data); return {}; },
    },
    employee: { findFirst: async () => ({ id: 'emp-me' }), findUnique: async () => ({ position: 'sales' }) },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({
      agencyAssignment: { findMany: async () => [], updateMany: async () => ({}), upsert: async () => ({}) },
      agencyTransferRequest: { update: async ({ data }: { data: Row }) => { decided.push(data); return {}; } },
    }),
  };
  const svc = new AgencyTransferService(prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never, {} as never);
  return { svc, decided };
}

describe('approving and rejecting a transfer', () => {
  it('management by the permanent role', async () => {
    for (const role of ['manager', 'super_admin', 'admin']) {
      await expect(world().svc.approve(u(role), 'tr1')).resolves.toEqual({ ok: true });
    }
  });

  it('an admin viewing the system as sales is still management', async () => {
    await expect(world().svc.approve(u('admin', 'sales'), 'tr1')).resolves.toEqual({ ok: true });
  });

  it('a salesperson who also holds manager, and has switched to it, may decide', async () => {
    // The switcher accepts only [role, ...additionalRoles], so this activeRole was given to them.
    await expect(world().svc.reject(u('sales', 'manager'), 'tr1')).resolves.toEqual({ ok: true });
  });

  it('nobody else', async () => {
    for (const role of ['sales', 'closer', 'hr', 'marketing', 'staff']) {
      const w = world();
      await expect(w.svc.approve(u(role), 'tr1')).rejects.toThrow(new BadRequestException('Only a manager can approve'));
      await expect(w.svc.reject(u(role), 'tr1')).rejects.toThrow('Only a manager can reject');
      expect(w.decided).toEqual([]);
    }
  });
});

describe('seeing transfers', () => {
  it('management sees every request', async () => {
    const w = world();
    await w.svc.list(u('admin', 'sales'));
    expect(w.decided[0].listWhere).toEqual({});
  });

  it('anybody else sees the ones they asked for, or that move an agency to or from them', async () => {
    const w = world();
    await w.svc.list(u('sales', 'sales', 'u-me'));
    expect(w.decided[0].listWhere.OR).toEqual([
      { requestedById: 'u-me' }, { toEmployeeId: 'emp-me' }, { fromEmployeeId: 'emp-me' },
      // and the ones on an agency they look after now, main or co-seller (2026-12-22)
      { agency: { assignments: { some: { employeeId: 'emp-me', isActive: true } } } },
    ]);
  });
});

describe('one rule, not a copy', () => {
  it('the service asks the shared rule', () => {
    const s = readFileSync(join(__dirname, '../../src/agency-transfer/agency-transfer.service.ts'), 'utf8');
    expect(s).toContain('return can(user, ADMIN_ROLES);');
    expect(s).not.toContain('roles.includes(user.activeRole)');
  });

  it('and the shared rule is the one the owner set: either role grants a permission', () => {
    expect(can({ role: 'sales', activeRole: 'manager' }, ADMIN_ROLES)).toBe(true);
    expect(can({ role: 'admin', activeRole: 'sales' }, ADMIN_ROLES)).toBe(true);
    expect(can({ role: 'sales', activeRole: 'sales' }, ADMIN_ROLES)).toBe(false);
    expect(can({ role: 'closer', activeRole: 'closer' }, ADMIN_ROLES)).toBe(false);
  });
});
