import 'reflect-metadata';
import { SYSTEM_FIELDS, stripSystemFields } from '../../src/common/sanitize';
import { BookingService } from '../../src/booking/booking.service';
import { LocationService } from '../../src/location/location.service';

/**
 * Two endpoints that spread a raw body into a Prisma update (#6 long tail, 2026-10-06).
 *
 * `stripSystemFields` was written in July for exactly this and these two were never wired to it.
 * Both had a HAND-WRITTEN delete list instead, and a hand-written list is only as good as what the
 * author remembered on the day:
 *
 *   booking.update deleted id, bookingNo, the timestamps, createdById and three display fields —
 *   and left `dataScope`, `reportEligible`, `importedByUserId`, `importBatchId` and `importedAt`
 *   settable by anyone who may edit a booking. Turning `dataScope` off 'legacy' is how imported
 *   rows would start showing up in reports, which is the hazard the July hotfix was about.
 *
 *   location.update deleted id and the timestamps, and left `isActive` settable — the soft-delete
 *   flag that `remove()` owns, so an update could un-delete a location through a side door.
 *
 * These tests drive the real services with a fake Prisma and read back the `data` that would have
 * been written, because the fix is only worth anything at that boundary.
 */

/** Captures whatever `update` is called with, and returns something shaped like a row. */
const fakePrisma = () => {
  const calls: { model: string; args: { where?: unknown; data?: Record<string, unknown> } }[] = [];
  const model = (name: string) => ({
    update: async (args: { where?: unknown; data?: Record<string, unknown> }) => {
      calls.push({ model: name, args });
      return { id: 'x', ...(args.data ?? {}) };
    },
    findUnique: async () => ({ sellingPrice: 0, discount: 0 }),
    findMany: async () => [],
    create: async (args: { data?: Record<string, unknown> }) => {
      calls.push({ model: name, args });
      return { id: 'x', ...(args.data ?? {}) };
    },
  });
  return {
    calls,
    client: {
      booking: model('booking'),
      location: model('location'),
      $transaction: async (fn: unknown) => (typeof fn === 'function' ? (fn as (c: unknown) => unknown)(undefined) : fn),
    },
  };
};

/** Everything a client should never be able to set, in one place. */
const FORBIDDEN = {
  dataScope: 'operational',
  reportEligible: true,
  importedByUserId: 'someone-else',
  importBatchId: 'batch-1',
  importedAt: '2020-01-01',
  dataSource: 'forged',
  externalRecordId: 'forged',
  venioDealNo: 'forged',
  id: 'other-id',
  createdAt: '2020-01-01',
  updatedAt: '2020-01-01',
};

describe('booking.update refuses the fields a client must not set', () => {
  const run = async (body: Record<string, unknown>) => {
    const p = fakePrisma();
    // Anything-goes stubs for the collaborators this test does not care about. A Proxy rather than a
    // hand-listed set of methods, because the constructor's shape is not what is under test and
    // guessing it wrong costs a debugging session — `isolatedModules` lets jest compile a wrong
    // arity that only `nest build` would catch.
    const anything = () => new Proxy({}, { get: () => async () => undefined }) as never;
    const svc = new BookingService(
      p.client as never, anything(), anything(), anything(), anything(), anything(),
    );
    await (svc as unknown as { update: (id: string, b: Record<string, unknown>, u?: string) => Promise<unknown> })
      .update('b1', body);
    return p.calls.find((c) => c.model === 'booking' && c.args.data)?.args.data ?? {};
  };

  it('drops every provenance and system field', async () => {
    const data = await run({ note: 'keep me', ...FORBIDDEN });
    for (const key of Object.keys(FORBIDDEN)) {
      expect(data).not.toHaveProperty(key);
    }
  });

  it('drops the server-issued booking number and the creator', async () => {
    const data = await run({ bookingNo: 'BK-FORGED', createdById: 'someone-else' });
    expect(data).not.toHaveProperty('bookingNo');
    expect(data).not.toHaveProperty('createdById');
  });

  it('drops the display-only fields that are derived on read', async () => {
    const data = await run({ agencyName: 'x', projectDisplay: 'y', saleName: 'z' });
    expect(data).not.toHaveProperty('agencyName');
    expect(data).not.toHaveProperty('projectDisplay');
    expect(data).not.toHaveProperty('saleName');
  });

  it('still writes the fields the endpoint is FOR', async () => {
    // A guard that also blocks the real edit is not a fix.
    const data = await run({ note: 'a note', customerName: 'Anna' });
    expect(data).toMatchObject({ note: 'a note', customerName: 'Anna' });
  });

  it('still coerces money and dates, which the strip must not have disturbed', async () => {
    const data = await run({ sellingPrice: '1500', discount: '', bookingDate: '2026-10-06' });
    expect(data.sellingPrice).toBe(1500);
    expect(data.discount).toBeNull();
    expect(data.bookingDate).toBeInstanceOf(Date);
  });

  it('turns an unreadable date into null rather than passing it to Prisma', async () => {
    const data = await run({ bookingDate: 'not a date' });
    expect(data.bookingDate).toBeNull();
  });
});

describe('location.update refuses to un-delete through a side door', () => {
  const run = async (body: Record<string, unknown>) => {
    const p = fakePrisma();
    const svc = new LocationService(p.client as never);
    await svc.update('l1', body);
    return p.calls.find((c) => c.model === 'location' && c.args.data)?.args.data ?? {};
  };

  it('drops isActive, which remove() owns', async () => {
    const data = await run({ name: 'Showroom', isActive: true });
    expect(data).not.toHaveProperty('isActive');
    expect(data).toMatchObject({ name: 'Showroom' });
  });

  it('drops the system fields', async () => {
    const data = await run(FORBIDDEN);
    for (const key of Object.keys(FORBIDDEN)) expect(data).not.toHaveProperty(key);
  });

  it('still writes the fields the endpoint is for', async () => {
    const data = await run({ name: 'Head Office', type: 'office', address: 'Bangkok', sortOrder: 3 });
    expect(data).toMatchObject({ name: 'Head Office', type: 'office', address: 'Bangkok', sortOrder: 3 });
  });
});

describe('the shared list itself', () => {
  it('covers the provenance columns the July hotfix was about', () => {
    for (const key of ['dataScope', 'reportEligible', 'importedByUserId', 'importBatchId', 'importedAt']) {
      expect(SYSTEM_FIELDS).toContain(key);
    }
  });

  it('leaves ordinary fields alone', () => {
    expect(stripSystemFields({ note: 'x', title: 'y' })).toEqual({ note: 'x', title: 'y' });
  });

  it('returns non-objects unchanged rather than throwing', () => {
    expect(stripSystemFields(null as never)).toBeNull();
    expect(stripSystemFields([1, 2] as never)).toEqual([1, 2]);
  });
});
