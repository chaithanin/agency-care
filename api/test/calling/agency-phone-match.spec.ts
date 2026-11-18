import {
  buildAgencyPhoneIndex,
  connectedCallWhere,
  matchCallToAgency,
  phoneKey,
  phoneKeys,
} from '../../src/calling/agency-phone-match.rules';
import {
  CALL_AGENCY_BACKFILL_KEY,
  linkUnlinkedCalls,
  loadAgencyPhoneIndex,
  runCallAgencyBackfill,
} from '../../src/calling/agency-phone-index';
import { CallingService } from '../../src/calling/calling.service';
import { selects } from '../appointment/prisma-where-eval';

/**
 * Real phone calls matched to agencies by phone number (owner, 2026-11-18).
 *
 * `call_history.agency_id` was set by nothing. These pin the one rule that now sets it: how a
 * number is read, that a number on two agencies links to neither, and that every writer (the
 * SureMDM sync, the manual form, the one-time back-fill) goes through it without ever overwriting
 * a link that is already there. The database fakes APPLY each query's `where` (prisma-where-eval,
 * NULL semantics included), so a guard missing from a `where` lets the wrong row through here too.
 */

type Row = Record<string, any>;

function fakeDb(tables: Record<string, Row[]>, fixups: string[] = []) {
  let seq = 0;
  const sql: { q: string; args: unknown[] }[] = [];
  const pick = (r: Row, select?: Row) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, r[k]])) : r);
  const model = (name: string) => {
    const rows = () => (tables[name] ??= []);
    return {
      findMany: jest.fn(async (q: Row = {}) => rows().filter((r) => selects(r, q.where)).map((r) => pick(r, q.select))),
      findFirst: jest.fn(async (q: Row = {}) => { const r = rows().find((x) => selects(x, q.where)); return r ? pick(r, q.select) : null; }),
      count: jest.fn(async (q: Row = {}) => rows().filter((r) => selects(r, q.where)).length),
      updateMany: jest.fn(async (q: Row) => {
        let count = 0;
        for (const r of rows()) if (selects(r, q.where)) { Object.assign(r, q.data); count++; }
        return { count };
      }),
      update: jest.fn(async (q: Row) => { const r = rows().find((x) => x.id === q.where.id)!; Object.assign(r, q.data); return r; }),
      create: jest.fn(async (q: Row) => { const r = { id: `new${++seq}`, agencyId: null, ...q.data }; rows().push(r); return r; }),
    };
  };
  const models = new Map<string, ReturnType<typeof model>>();
  const db: any = new Proxy({}, {
    get: (_t, name: string) => {
      if (name === '$executeRawUnsafe') {
        return jest.fn(async (q: string, ...args: unknown[]) => {
          sql.push({ q, args });
          if (q.includes('INSERT INTO "data_fixups"')) fixups.push(String(args[0]));
          return 1;
        });
      }
      if (name === '$queryRawUnsafe') {
        return jest.fn(async (q: string, ...args: unknown[]) => (q.includes('FROM "data_fixups"') && fixups.includes(String(args[0])) ? [{ key: args[0] }] : []));
      }
      if (typeof name !== 'string' || name === 'then') return undefined;
      if (!models.has(name)) models.set(name, model(name));
      return models.get(name);
    },
  });
  return { db, tables, sql, fixups };
}

// ── fixtures ────────────────────────────────────────────────────────────────
// A: Sunrise (unique numbers). B and C share a freelance agent's number. D: ours on its record.
const agencyTables = (): Record<string, Row[]> => ({
  agency: [
    { id: 'A', phone: '02-111-2222', whatsapp: '081-234-5678' },
    { id: 'B', phone: '02-333-4444', whatsapp: null },
    { id: 'C', phone: null, whatsapp: null },
    { id: 'D', phone: '02-999-0000', whatsapp: null }, // our office number typed on an agency
  ],
  agencyStaff: [
    { agencyId: 'A', phone: '+66 81 234 5678', isActive: true }, // A's own number again: still A only
    { agencyId: 'B', phone: '089-555-1111', isActive: true },    // the freelance agent ...
    { agencyId: 'C', phone: '+66895551111', isActive: true },    // ... on C as well
    { agencyId: 'B', phone: '086-777-0000', isActive: false },   // left B
  ],
  booking: [
    { agencyId: 'B', agentPhone: '086-777-0000', deletedAt: null }, // the leaver, on an old deal
    { agencyId: 'C', agentPhone: '063-123-4567', deletedAt: null },
    { agencyId: 'A', agentPhone: '064-000-1111', deletedAt: new Date() }, // control: deleted deal
  ],
  holdingUnit: [{ agencyId: 'A', agentPhone: '065-222-3333' }],
  agencyPromotion: [{ agencyId: 'B', contactPhone: '066-444-5555' }],
  employee: [{ id: 'e1', name: 'Wit Sales', phone: '02 999 0000' }],
});

describe('phone numbers: one canonical form', () => {
  it.each([
    ['081-234-5678', '+66812345678'],
    ['0812345678', '+66812345678'],
    ['+66 81 234 5678', '+66812345678'],
    ['66812345678', '+66812345678'],
    ['0066812345678', '+66812345678'],
    ['(081) 234-5678', '+66812345678'],
    ['+66 (0)81 234 5678', '+66812345678'],
    ['+660812345678', '+66812345678'],
    ['812345678', '+66812345678'], // a spreadsheet dropped the 0
    ['081.234.5678', '+66812345678'],
    ['Tel. 081-234-5678', '+66812345678'],
    ['02-123-4567', '+6621234567'],
    ['+66 2 123 4567', '+6621234567'],
    ['021234567', '+6621234567'],
    ['02 123 4567 ext 12', '+6621234567'],
    ['02-123-4567 #12', '+6621234567'],
    ['038-123-456', '+6638123456'],
    ['+44 20 7946 0958', '+442079460958'],
    ['0044 20 7946 0958', '+442079460958'],
    ['442079460958', '+442079460958'],
    ['+1 (212) 555-0100', '+12125550100'],
    ['+86 138 1234 5678', '+8613812345678'],
  ])('%s -> %s', (raw, key) => {
    expect(phoneKey(raw)).toBe(key);
  });

  it.each([
    ['101'],              // an internal extension
    ['1111'],             // a call-centre short code
    ['12345678'],         // 8 digits, no 0, no country code: not a whole number
    ['0812345'],          // too short
    ['08123456789'],      // one digit too many
    ['1800 123 456'],     // toll-free, not a 0 number
    ['+66 12 345 6789'],  // no Thai number starts with 1
    ['02-123-4567-8'],    // "…7 or …8": two numbers written as one - neither is guessed
    ['0000000000'],
    ['+1 234'],
    ['N/A'],
    ['Private'],
    [''],
    [null],
    [undefined],
  ])('%s is not a number', (raw) => {
    expect(phoneKey(raw as string | null)).toBeNull();
  });

  it('controls: neighbouring numbers stay apart, and a landline is not a mobile', () => {
    expect(phoneKey('0812345678')).not.toBe(phoneKey('0812345679'));
    expect(phoneKey('021234567')).not.toBe(phoneKey('0821234567'));
    expect(phoneKey('+44 20 7946 0958')).not.toBe(phoneKey('020 7946 0958')); // a UK local number is not Thai
  });

  it('a field holding several numbers gives each of them', () => {
    expect(phoneKeys('081-234-5678, 02-123-4567')).toEqual(['+66812345678', '+6621234567']);
    expect(phoneKeys('081-234-5678/089-876-5432')).toEqual(['+66812345678', '+66898765432']);
    expect(phoneKeys('081 234 5678 089 876 5432')).toEqual(['+66812345678', '+66898765432']);
    expect(phoneKeys('081-234-5678 Khun A or 02-123-4567')).toEqual(['+66812345678', '+6621234567']);
    expect(phoneKeys('02-123-4567/8')).toEqual(['+6621234567']);
    expect(phoneKeys('081-234-5678 / 0812345678')).toEqual(['+66812345678']); // no repeats
    expect(phoneKeys(null)).toEqual([]);
  });
});

describe('a call links to an agency only when exactly one agency has the number', () => {
  const index = () => buildAgencyPhoneIndex({
    numbers: [
      { agencyId: 'A', raw: '02-111-2222', source: 'agency_phone' },
      { agencyId: 'A', raw: '+66 2 111 2222', source: 'staff_phone' }, // the same number twice on A
      { agencyId: 'B', raw: '089-555-1111', source: 'staff_phone' },
      { agencyId: 'C', raw: '+66895551111', source: 'deal_agent_phone' },
      { agencyId: 'D', raw: '02-999-0000', source: 'agency_phone' },
      { agencyId: 'E', raw: '086-777-0000', source: 'deal_agent_phone' },
      { agencyId: 'F', raw: '086-777-0000', source: 'staff_phone' },
      { agencyId: 'G', raw: '061-000-0001', source: 'agency_phone' },
    ],
    formerStaff: [{ agencyId: 'E', raw: '0867770000' }, { agencyId: 'G', raw: '0610000001' }],
    ourNumbers: ['029990000'],
  });

  it('a number on one agency links to it, however it is written on either side', () => {
    expect(index().match('021112222')).toBe('A');
    expect(index().match('+66 2 111 2222')).toBe('A');
  });

  it('a number shared by two agencies links to neither (control: each is a real number on file)', () => {
    expect(index().match('0895551111')).toBeNull();
    expect(index().ownerCount('0895551111')).toBe(2);
  });

  it('a number that is ours is never an agency number, whatever an agency record says', () => {
    expect(index().match('02-999-0000')).toBeNull();
    expect(index().ownerCount('02-999-0000')).toBe(0);
  });

  it("a former staff member's number on an old deal is not that agency's; the agency's own row still counts", () => {
    // E's only claim is a leaver's number on a deal, so F (current staff) is the one agency with it.
    expect(index().match('0867770000')).toBe('F');
    // G lists the number on its own record - a leaver having had it too does not remove it.
    expect(index().match('0610000001')).toBe('G');
  });

  it('a too-short number links to nothing', () => {
    expect(index().match('101')).toBeNull();
    expect(index().match('')).toBeNull();
  });

  it('the other party is the caller on an inbound call and the callee on an outbound one', () => {
    const i = index();
    expect(matchCallToAgency(i, { direction: 'inbound', fromNumber: '021112222', toNumber: '0899999999' })).toBe('A');
    expect(matchCallToAgency(i, { direction: 'outbound', fromNumber: '021112222', toNumber: '0899999999' })).toBeNull();
    expect(matchCallToAgency(null, { direction: 'outbound', toNumber: '021112222' })).toBeNull();
  });
});

describe('the agency numbers are read from every place the schema stores them', () => {
  it('agency phone and WhatsApp, current staff, live deals, held units, offers - and employees as ours', async () => {
    const { db } = fakeDb(agencyTables());
    const i = await loadAgencyPhoneIndex(db);
    expect(i.match('021112222')).toBe('A');   // agencies.phone
    expect(i.match('0812345678')).toBe('A');  // agencies.whatsapp + A's staff
    expect(i.match('0895551111')).toBeNull(); // on B's staff and C's staff: shared
    expect(i.match('0631234567')).toBe('C');  // bookings.agent_phone
    expect(i.match('0652223333')).toBe('A');  // holding_units.agent_phone
    expect(i.match('0664445555')).toBe('B');  // agency_promotions.contact_phone
    expect(i.match('0640001111')).toBeNull(); // control: a deleted deal's number
    expect(i.match('0867770000')).toBeNull(); // B's leaver, only on B's old deal
    expect(i.match('029990000')).toBeNull();  // an employee's number on D's record
  });

  it('a source that cannot be read fails the whole index - a partial one would mistake a shared number for a unique one', async () => {
    const { db } = fakeDb(agencyTables());
    db.booking.findMany.mockRejectedValueOnce(new Error('relation "bookings" does not exist'));
    await expect(loadAgencyPhoneIndex(db)).rejects.toThrow('bookings');
  });
});

// ── the back-fill ───────────────────────────────────────────────────────────
const calls = (): Row[] => [
  { id: 'c1', agencyId: null, direction: 'outbound', fromNumber: '0899999999', toNumber: '02-111-2222' }, // -> A
  { id: 'c2', agencyId: 'B', direction: 'outbound', fromNumber: '0899999999', toNumber: '021112222' },   // already B: untouched
  { id: 'c3', agencyId: null, direction: 'outbound', fromNumber: '0899999999', toNumber: '0895551111' },  // shared B/C
  { id: 'c4', agencyId: null, direction: 'outbound', fromNumber: '0899999999', toNumber: '0811111111' },  // on no agency
  { id: 'c5', agencyId: null, direction: 'inbound', fromNumber: '+66 81 234 5678', toNumber: '0899999999' }, // -> A
  { id: 'c6', agencyId: null, direction: 'outbound', fromNumber: '0899999999', toNumber: '101' },         // extension
];

describe('the one-time back-fill', () => {
  it('links only unlinked calls whose number is on exactly one agency, and says what it left alone', async () => {
    const { db, tables } = fakeDb({ ...agencyTables(), callHistory: calls() });
    const r = await linkUnlinkedCalls(db);
    expect(r).toEqual({ scanned: 5, linked: 2, shared: 1, unmatched: 2 });
    const by = Object.fromEntries(tables.callHistory.map((c) => [c.id, c.agencyId]));
    expect(by).toEqual({ c1: 'A', c2: 'B', c3: null, c4: null, c5: 'A', c6: null });
  });

  it('never overwrites a non-null agency - not even one set between its read and its write', async () => {
    const { db, tables } = fakeDb({ ...agencyTables(), callHistory: calls() });
    const real = db.callHistory.updateMany.getMockImplementation();
    db.callHistory.updateMany.mockImplementationOnce(async (q: Row) => {
      tables.callHistory.find((c) => c.id === 'c1')!.agencyId = 'Z'; // the sync / a person got there first
      return real(q);
    });
    const r = await linkUnlinkedCalls(db);
    expect(tables.callHistory.find((c) => c.id === 'c1')!.agencyId).toBe('Z');
    expect(tables.callHistory.find((c) => c.id === 'c2')!.agencyId).toBe('B');
    expect(r.linked).toBe(1); // c5 only
    for (const [q] of db.callHistory.updateMany.mock.calls) expect(q.where.agencyId).toBeNull();
  });

  it('is idempotent: a second run links nothing and changes nothing', async () => {
    const { db, tables } = fakeDb({ ...agencyTables(), callHistory: calls() });
    await linkUnlinkedCalls(db);
    const after = JSON.stringify(tables.callHistory);
    const again = await linkUnlinkedCalls(db);
    expect(again).toEqual({ scanned: 3, linked: 0, shared: 1, unmatched: 2 });
    expect(JSON.stringify(tables.callHistory)).toBe(after);
  });

  it('our own device numbers (the near end of a call) are never taken for an agency number', async () => {
    // H's record carries 089-999-9999, which is the number of the device every call was made from.
    const t = agencyTables();
    t.agency.push({ id: 'H', phone: '089-999-9999', whatsapp: null });
    const { db, tables } = fakeDb({ ...t, callHistory: [
      { id: 'x1', agencyId: null, direction: 'inbound', fromNumber: '0811111111', toNumber: '0899999999' },
      { id: 'x2', agencyId: null, direction: 'outbound', fromNumber: '0899999999', toNumber: '0899999999' },
    ] });
    await linkUnlinkedCalls(db);
    expect(tables.callHistory.map((c) => c.agencyId)).toEqual([null, null]);
  });

  it('at boot: runs once, logs how many it linked, records each link for undo, and marks itself done', async () => {
    const { db, tables, sql, fixups } = fakeDb({ ...agencyTables(), callHistory: calls() });
    const logger = { log: jest.fn(), warn: jest.fn() };
    await runCallAgencyBackfill(db, logger);
    expect(logger.log).toHaveBeenCalledWith(expect.stringContaining('linked 2 of 5 unlinked call(s)'));
    expect(logger.log).toHaveBeenCalledWith(expect.stringContaining('1 left unlinked because the number is on more than one agency'));
    const backup = sql.filter((s) => s.q.includes('INSERT INTO "call_agency_backfill"')).map((s) => s.args);
    expect(backup).toEqual([[['c1', 'c5'], 'A']]);
    expect(fixups).toEqual([CALL_AGENCY_BACKFILL_KEY]);

    // the next boot: marked done, reads no call, writes nothing
    db.callHistory.findMany.mockClear();
    db.callHistory.updateMany.mockClear();
    tables.callHistory.push({ id: 'c7', agencyId: null, direction: 'outbound', toNumber: '021112222' });
    await runCallAgencyBackfill(db, logger);
    expect(db.callHistory.findMany).not.toHaveBeenCalled();
    expect(db.callHistory.updateMany).not.toHaveBeenCalled();
    expect(tables.callHistory.find((c) => c.id === 'c7')!.agencyId).toBeNull();
    expect(logger.log).toHaveBeenLastCalledWith(expect.stringContaining('linked earlier'));
  });

  it('a failed run links nothing, is not marked done (the next boot retries), and warns', async () => {
    const { db, tables, fixups } = fakeDb({ ...agencyTables(), callHistory: calls() });
    db.agencyStaff.findMany.mockRejectedValueOnce(new Error('connection reset'));
    const logger = { log: jest.fn(), warn: jest.fn() };
    expect(await runCallAgencyBackfill(db, logger)).toBeNull();
    expect(tables.callHistory.filter((c) => c.agencyId).map((c) => c.id)).toEqual(['c2']);
    expect(fixups).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('connection reset'));
  });
});

// ── the live writers ────────────────────────────────────────────────────────
function sure(rows: Row[]) {
  return {
    post: jest.fn(async () => ({ rows: [{ DeviceID: 'dev1', DeviceName: 'Wit-Sales', PhoneNumber: '0899999999' }] })),
    get: jest.fn(async () => ({ rows })),
  };
}

describe('every writer of call_history.agency_id uses the rule', () => {
  it('SureMDM sync: a new call is linked; an unlinked one gains a link; a linked one keeps its own', async () => {
    const { db, tables } = fakeDb({
      ...agencyTables(),
      callHistory: [
        { id: 'old-linked', externalCallId: 'S2', agencyId: 'B', direction: 'outbound', toNumber: '021112222' },
        { id: 'old-unlinked', externalCallId: 'S3', agencyId: null, direction: 'outbound', toNumber: '021112222' },
      ],
    });
    const svc = new CallingService(db, sure([
      { ID: 'S1', CallType: 'Outgoing', Name: 'Khun A', PhoneNumber: '02-111-2222', Date: '2026-11-17T03:00:00Z', Duration: 65 },
      { ID: 'S2', CallType: 'Outgoing', Name: 'N/A', PhoneNumber: '02-111-2222', Date: '2026-11-17T04:00:00Z', Duration: 30 },
      { ID: 'S3', CallType: 'Outgoing', Name: 'N/A', PhoneNumber: '02-111-2222', Date: '2026-11-17T05:00:00Z', Duration: 30 },
      { ID: 'S4', CallType: 'Incoming', Name: 'N/A', PhoneNumber: '089-555-1111', Date: '2026-11-17T06:00:00Z', Duration: 12 },
    ]) as never);
    const r = await svc.syncFromSureMdm();
    const by = Object.fromEntries(tables.callHistory.map((c) => [c.externalCallId, c.agencyId]));
    expect(by).toEqual({ S1: 'A', S2: 'B', S3: 'A', S4: null }); // S4: shared number
    expect(r).toMatchObject({ created: 2, updated: 2, linked: 2 });
  });

  it('SureMDM sync: if the agency numbers cannot be read, calls still sync - unlinked', async () => {
    const { db, tables } = fakeDb({ ...agencyTables(), callHistory: [] });
    db.agency.findMany.mockRejectedValueOnce(new Error('timeout'));
    const svc = new CallingService(db, sure([
      { ID: 'S1', CallType: 'Outgoing', Name: 'N/A', PhoneNumber: '02-111-2222', Date: '2026-11-17T03:00:00Z', Duration: 65 },
    ]) as never);
    await svc.syncFromSureMdm();
    expect(tables.callHistory).toHaveLength(1);
    expect(tables.callHistory[0].agencyId).toBeNull();
  });

  it('manual "Log a call": the number decides, a shared number links nobody, a named agency is kept', async () => {
    const { db, tables } = fakeDb({ ...agencyTables(), callHistory: [] });
    const svc = new CallingService(db, {} as never);
    const user = { id: 'u1', role: 'sales' } as never;
    await svc.log(user, { direction: 'outbound', toNumber: '02 111 2222', status: 'completed' });
    await svc.log(user, { direction: 'inbound', fromNumber: '0895551111', status: 'completed' });
    await svc.log(user, { direction: 'outbound', toNumber: '02 111 2222', agencyId: 'C' });
    expect(tables.callHistory.map((c) => c.agencyId)).toEqual(['A', null, 'C']);
  });

  it('the Call Log shows the stored link, and no agency for a shared number (it used to pick the first)', async () => {
    const { db } = fakeDb({
      ...agencyTables(),
      agency: agencyTables().agency.map((a) => ({ ...a, name: `Agency ${a.id}`, code: a.id })),
      callHistory: [
        { id: 'k1', agencyId: null, direction: 'outbound', toNumber: '0895551111', startedAt: new Date('2026-11-17T03:00:00Z'), createdAt: new Date() },
        { id: 'k2', agencyId: null, direction: 'outbound', toNumber: '021112222', startedAt: new Date('2026-11-17T04:00:00Z'), createdAt: new Date() },
        { id: 'k3', agencyId: 'C', direction: 'outbound', toNumber: '021112222', startedAt: new Date('2026-11-17T05:00:00Z'), createdAt: new Date() },
      ],
      customerLead: [],
    });
    const rows: any[] = await new CallingService(db, {} as never).list({ id: 'm', role: 'manager' } as never, {});
    const by = Object.fromEntries(rows.map((r) => [r.id, r.matchedAgencyId]));
    expect(by).toEqual({ k1: null, k2: 'A', k3: 'C' });
  });
});

describe('a connected call', () => {
  const rows: Row[] = [
    { id: 'answered', status: 'completed', durationSec: 40 },
    { id: 'manual-no-duration', status: 'completed', durationSec: null },
    { id: 'rang-out', status: 'completed', durationSec: 0 },
    { id: 'missed', status: 'missed', durationSec: null },
    { id: 'rejected', status: 'rejected', durationSec: 0 },
  ];
  it('is completed and not a zero-second ring; a manual entry with no duration counts', () => {
    expect(rows.filter((r) => selects(r, connectedCallWhere())).map((r) => r.id)).toEqual(['answered', 'manual-no-duration']);
  });
});
