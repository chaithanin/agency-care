import 'reflect-metadata';
import { buildAgencyPhoneIndex, type AgencyNumber } from '../../src/calling/agency-phone-match.rules';
import { loadAgencyPhoneIndex, linkUnlinkedCalls } from '../../src/calling/agency-phone-index';
import { sharedNumbers } from '../../src/calling/shared-numbers.rules';
import { CallingScheduler } from '../../src/calling/calling.scheduler';

/**
 * A number on several agencies links to the ONE active agency among them (owner, 2026-11-28).
 *
 * Read on production that day: 89 numbers were on more than one agency and held 163 calls unlinked.
 * In 44 of them exactly one agency was active and the rest were closed copies - 40 of the closed ones
 * made by a single import on 21 Jul 2026 - and those 44 held 79 of the calls. Two active agencies, or
 * none, still decide on nobody: that is the guess the rule was written to refuse.
 */

const n = (agencyId: string, raw: string): AgencyNumber => ({ agencyId, raw, source: 'agency_phone' });
const NUMBERS = [
  n('ACTIVE', '096 982 3602'), n('CLOSED', '0969823602'),          // one active + a closed copy
  n('A1', '081-2799372'), n('A2', '+66 81 279 9372'),              // two active
  n('X1', '091-718-8306'), n('X2', '0917188306'),                  // both closed
  n('SOLO', '02-111-2222'),                                        // on one agency only
];
const INACTIVE = ['CLOSED', 'X1', 'X2'];

describe('which agency a shared number decides on', () => {
  const index = buildAgencyPhoneIndex({ numbers: NUMBERS, inactive: INACTIVE });

  it('one active agency and a closed copy: the active one', () => {
    expect(index.match('0969823602')).toBe('ACTIVE');
  });

  it('two active agencies: nobody, as before', () => {
    expect(index.match('0812799372')).toBeNull();
  });

  it('every owner closed: nobody', () => {
    expect(index.match('0917188306')).toBeNull();
  });

  it('a number on one agency still decides on it — even a closed one', () => {
    const solo = buildAgencyPhoneIndex({ numbers: [n('GONE', '02-333-4444')], inactive: ['GONE'] });
    expect(solo.match('023334444')).toBe('GONE');
    expect(index.match('021112222')).toBe('SOLO');
  });

  it('control: without the statuses, the shared number decides on nobody, which was the old behaviour', () => {
    expect(buildAgencyPhoneIndex({ numbers: NUMBERS }).match('0969823602')).toBeNull();
  });

  it('`contested` is exactly the numbers it refuses — owners still lists every number', () => {
    expect([...index.contested.keys()].sort()).toEqual(['+66812799372', '+66917188306']);
    expect(index.owners.get('+66969823602')?.size).toBe(2);
  });
});

describe("the Call Log's shared-numbers list shows only what the rule refuses", () => {
  it('the active-plus-closed number is gone from it; the other two stay', () => {
    const index = buildAgencyPhoneIndex({ numbers: NUMBERS, inactive: INACTIVE });
    const rows = sharedNumbers({
      index, numbers: NUMBERS, unlinkedCalls: [],
      agencies: ['ACTIVE', 'CLOSED', 'A1', 'A2', 'X1', 'X2'].map((id) => ({ id, name: id, code: null })),
    });
    expect(rows.map((r) => r.key).sort()).toEqual(['+66812799372', '+66917188306']);
  });
});

/** The tables loadAgencyNumbers reads, and the call table the linker writes. */
function fakeDb(agencies: { id: string; phone: string; status?: string }[], calls: any[]) {
  const linked: { ids: string[]; agencyId: string }[] = [];
  const recorded: unknown[][] = [];
  const db: any = {
    agency: { findMany: jest.fn(async () => agencies.map((a) => ({ whatsapp: null, ...a }))) },
    agencyStaff: { findMany: jest.fn(async () => []) },
    booking: { findMany: jest.fn(async () => []) },
    holdingUnit: { findMany: jest.fn(async () => []) },
    agencyPromotion: { findMany: jest.fn(async () => []) },
    employee: { findMany: jest.fn(async () => []) },
    callHistory: {
      findMany: jest.fn(async ({ where }: any) =>
        where.id ? calls.filter((c) => where.id.in.includes(c.id) && c.agencyId === where.agencyId) : calls.filter((c) => c.agencyId === null)),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const hit = calls.filter((c) => where.id.in.includes(c.id) && c.agencyId === null);
        hit.forEach((c) => (c.agencyId = data.agencyId));
        linked.push({ ids: hit.map((c) => c.id), agencyId: data.agencyId });
        return { count: hit.length };
      }),
    },
    $executeRawUnsafe: jest.fn(async (...args: unknown[]) => { recorded.push(args); return 0; }),
  };
  return { db, linked, recorded };
}

const AGENCIES = [
  { id: 'ACTIVE', phone: '096 982 3602', status: 'active' },
  { id: 'CLOSED', phone: '0969823602', status: 'inactive' },
  { id: 'A1', phone: '081-2799372', status: 'active' },
  { id: 'A2', phone: '0812799372', status: 'active' },
];
const CALLS = () => [
  { id: 'c1', agencyId: null, direction: 'outbound', fromNumber: '0899999999', toNumber: '0969823602' }, // -> ACTIVE
  { id: 'c2', agencyId: null, direction: 'inbound', fromNumber: '+66 96 982 3602', toNumber: '0899999999' }, // -> ACTIVE
  { id: 'c3', agencyId: null, direction: 'outbound', fromNumber: '0899999999', toNumber: '0812799372' }, // two active: stays
  { id: 'c4', agencyId: 'CLOSED', direction: 'outbound', fromNumber: '0899999999', toNumber: '0969823602' }, // already linked: untouched
];

describe('the statuses come from the agency table', () => {
  it('an explicit `inactive` closes an agency for the rule', async () => {
    const { db } = fakeDb(AGENCIES, []);
    const i = await loadAgencyPhoneIndex(db);
    expect(db.agency.findMany).toHaveBeenCalledWith({ select: { id: true, phone: true, whatsapp: true, status: true } });
    expect(i.match('0969823602')).toBe('ACTIVE');
  });

  it('a row that does not say is not taken for closed', async () => {
    const { db } = fakeDb(AGENCIES.map(({ status, ...a }) => a), []);
    expect((await loadAgencyPhoneIndex(db)).match('0969823602')).toBeNull();
  });
});

describe('calls already waiting are linked by the new rule', () => {
  it('links the two calls on the active-plus-closed number, leaves the contested one and the linked one', async () => {
    const calls = CALLS();
    const { db } = fakeDb(AGENCIES, calls);
    const r = await linkUnlinkedCalls(db);
    expect(r).toMatchObject({ scanned: 3, linked: 2, shared: 1, unmatched: 0 });
    expect(calls.map((c) => [c.id, c.agencyId])).toEqual([['c1', 'ACTIVE'], ['c2', 'ACTIVE'], ['c3', null], ['c4', 'CLOSED']]);
  });

  it('the hourly SureMDM job runs the linker after the sync, and records each link for undo', async () => {
    const calls = CALLS();
    const { db, recorded } = fakeDb(AGENCIES, calls);
    const svc = { syncFromSureMdm: jest.fn(async () => ({ created: 0, updated: 0, devices: 1, total: 0 })) };
    const sure = { connected: true, credentialsRejected: false };
    await new CallingScheduler(svc as never, sure as never, db).hourlySync();
    expect(svc.syncFromSureMdm).toHaveBeenCalled();
    expect(calls.filter((c) => c.agencyId === 'ACTIVE').map((c) => c.id)).toEqual(['c1', 'c2']);
    const insert = recorded.find((a) => String(a[0]).includes('INSERT INTO "call_agency_backfill"'))!;
    expect(insert.slice(1)).toEqual([['c1', 'c2'], 'ACTIVE']);
  });

  it('a failed sync still links what is waiting; a disabled job does neither', async () => {
    const calls = CALLS();
    const { db } = fakeDb(AGENCIES, calls);
    const svc = { syncFromSureMdm: jest.fn(async () => { throw new Error('SureMDM 502'); }) };
    await new CallingScheduler(svc as never, { connected: true, credentialsRejected: false } as never, db).hourlySync();
    expect(calls.filter((c) => c.agencyId === 'ACTIVE')).toHaveLength(2);

    const off = CALLS();
    const d2 = fakeDb(AGENCIES, off);
    process.env.SUREMDM_SYNC_DISABLED = '1';
    try {
      await new CallingScheduler(svc as never, { connected: true } as never, d2.db).hourlySync();
    } finally {
      delete process.env.SUREMDM_SYNC_DISABLED;
    }
    expect(d2.db.callHistory.updateMany).not.toHaveBeenCalled();
  });
});
