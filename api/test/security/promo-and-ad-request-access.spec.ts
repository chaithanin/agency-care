import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BookingController } from '../../src/booking/booking.controller';
import { AdvertisingService } from '../../src/advertising/advertising.service';
import { ROLES_KEY, RolesGuard } from '../../src/auth/guards';

/**
 * Two reads/writes that asked nothing about who was calling (2026-11-18). Both were found while
 * fixing the thing next to them, and both are the same shape: a screen limits something to some
 * people, and the route behind it did not.
 *
 *   PATCH /bookings/units/:id/promo   the page shows the hot-deal star to four roles; any
 *                                     signed-in account could set it
 *   GET   /advertising-requests/:id   the LIST shows you your own; the single request answered
 *                                     anybody who had, or guessed, an id
 */

type Row = Record<string, any>;

// ─── the hot-deal star ────────────────────────────────────────────────────────

describe('PATCH /bookings/units/:id/promo', () => {
  const guard = new RolesGuard(new Reflector());
  const may = (handler: unknown, user: Row | undefined, method = 'PATCH') => {
    const ctx = {
      getHandler: () => handler, getClass: () => BookingController,
      switchToHttp: () => ({ getRequest: () => ({ user, method }) }),
    } as never;
    try { return guard.canActivate(ctx); } catch (e) { if (e instanceof ForbiddenException) return false; throw e; }
  };
  const promo = BookingController.prototype.setUnitPromo;

  it('is limited to the roles that manage the price list', () => {
    expect(Reflect.getMetadata(ROLES_KEY, promo)).toEqual(['admin', 'super_admin', 'manager', 'marketing']);
  });

  it('the same roles as every other unit write - edit, delete, import', () => {
    for (const other of ['updateUnit', 'deleteUnit', 'importUnits'] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, promo)).toEqual(Reflect.getMetadata(ROLES_KEY, BookingController.prototype[other]));
    }
  });

  it('lets them through, and a Marketing-department staff account with them', () => {
    for (const role of ['admin', 'super_admin', 'manager', 'marketing']) expect(may(promo, { role })).toBe(true);
    expect(may(promo, { role: 'staff', deptCode: 'MARKETING' })).toBe(true);
  });

  it('and nobody else', () => {
    for (const role of ['sales', 'closer', 'hr', 'staff', 'agency_user', 'read_only']) expect(may(promo, { role })).toBe(false);
    expect(may(promo, undefined)).toBe(false);
  });

  it('control: reading the units is still open to a salesperson', () => {
    expect(Reflect.getMetadata(ROLES_KEY, BookingController.prototype.units)).toBeUndefined();
    expect(may(BookingController.prototype.units, { role: 'sales' }, 'GET')).toBe(true);
  });

  it('the page offers the star to the same people the server now accepts', () => {
    const page = readFileSync(join(__dirname, '../../../web/src/pages/PriceListPage.tsx'), 'utf8');
    expect(page).toContain("const canManage = ['admin', 'super_admin', 'manager', 'marketing'].includes(user?.role ?? '');");
    const star = page.indexOf('onClick={() => togglePromo(u)}');
    expect(star).toBeGreaterThan(0);
    // the nearest condition above the star is `canManage`
    expect(page.slice(0, star).lastIndexOf('{canManage ? (')).toBeGreaterThan(page.slice(0, star).lastIndexOf('<TableRow'));
  });
});

// ─── one advertising request ──────────────────────────────────────────────────

function ads(requests: Row[] = [{ id: 'r1', requestNo: 'AD-1', agencyId: 'ag1', stage: 'approved', createdById: 'u-anna', budgetRequested: 15000, feeAmount: 3000 }]) {
  const asked = { agency: 0, entries: 0 };
  const prisma = {
    advertisingRequest: { findUnique: async ({ where }: { where: Row }) => requests.find((r) => r.id === where.id) ?? null },
    agency: { findUnique: async () => { asked.agency++; return { id: 'ag1', name: 'World Class', code: 'C1' }; } },
    advertisingEntry: { findMany: async () => { asked.entries++; return []; } },
  };
  return { svc: new AdvertisingService(prisma as never, {} as never), asked };
}
const user = (id: string, role: string) => ({ id, role, activeRole: role }) as never;

describe('GET /advertising-requests/:id', () => {
  it('whoever wrote the request reads it', async () => {
    await expect(ads().svc.get(user('u-anna', 'sales'), 'r1')).resolves.toMatchObject({ requestNo: 'AD-1', budgetRequested: 15000, agency: { name: 'World Class' } });
  });

  it('management reads any request', async () => {
    for (const role of ['manager', 'super_admin', 'admin']) {
      await expect(ads().svc.get(user('u-mgr', role), 'r1')).resolves.toMatchObject({ requestNo: 'AD-1' });
    }
  });

  it('anybody else is told it does not exist - the budget and the fee are not theirs to read', async () => {
    for (const role of ['sales', 'closer', 'marketing', 'staff', 'agency_user']) {
      const w = ads();
      await expect(w.svc.get(user('u-bob', role), 'r1')).rejects.toBeInstanceOf(NotFoundException);
      // and nothing more is looked up on their behalf
      expect(w.asked).toEqual({ agency: 0, entries: 0 });
    }
  });

  it('a refusal and a request that is not there are the SAME answer', async () => {
    const refused = await ads().svc.get(user('u-bob', 'sales'), 'r1').catch((e) => e);
    const missing = await ads().svc.get(user('u-bob', 'sales'), 'nope').catch((e) => e);
    expect(refused.message).toBe(missing.message);
    expect(refused.getStatus()).toBe(missing.getStatus());
  });

  it('a request with no creator is management\'s only - a caller with no id does not match it', async () => {
    const w = ads([{ id: 'r1', requestNo: 'AD-1', agencyId: 'ag1', stage: 'draft', createdById: null }]);
    await expect(w.svc.get({ id: undefined, role: 'sales' } as never, 'r1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.svc.get(user('u-mgr', 'manager'), 'r1')).resolves.toMatchObject({ requestNo: 'AD-1' });
  });

  it('management is EITHER role, as everywhere on the server (common/role-access.ts)', async () => {
    // An admin looking at the system "as sales" is still an admin.
    await expect(ads().svc.get({ id: 'u-adm', role: 'admin', activeRole: 'sales' } as never, 'r1')).resolves.toMatchObject({ requestNo: 'AD-1' });
    // A salesperson who also holds manager and has switched to it is management too. This test
    // said the opposite when #354 wrote it; the switcher only accepts a role the account holds,
    // and the owner's rule is that either role grants a permission (review of 2026-11-18).
    await expect(ads().svc.get({ id: 'u-bob', role: 'sales', activeRole: 'manager' } as never, 'r1')).resolves.toMatchObject({ requestNo: 'AD-1' });
    // control: by both roles a salesperson
    await expect(ads().svc.get({ id: 'u-bob', role: 'sales', activeRole: 'sales' } as never, 'r1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('the route passes the caller through', () => {
    const c = readFileSync(join(__dirname, '../../src/advertising/advertising.controller.ts'), 'utf8');
    expect(c).toContain("get(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.get(user, id); }");
  });

  it('the single request and the list now agree on whose it is', () => {
    const s = readFileSync(join(__dirname, '../../src/advertising/advertising.service.ts'), 'utf8');
    // the list: your own unless management
    expect(s).toContain("if (!this.isMgr(user) || q.scope === 'mine') where.createdById = user.id;");
    // the one request: the same two conditions
    expect(s).toContain('if (!r || (!ownsAdRequest(user.id, r) && !this.isMgr(user))) throw new NotFoundException');
  });
});
