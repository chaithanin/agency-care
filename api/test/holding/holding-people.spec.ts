import { readFileSync } from 'fs';
import { join } from 'path';
import { holdingPeople, idsToResolve, toEmployeeId } from '../../src/holding/holding-people.rules';
import { HoldingService } from '../../src/holding/holding.service';

/**
 * Who a holding belongs to.
 *
 * A deal's seller and closer are USER ids; a holding's are EMPLOYEE ids. "Send for Holding" wrote
 * the first into the second. The row saved, and then the seller could not open their own holding,
 * the names were blank and no reminder reached anybody. Found in review before any holding had
 * been created from a deal.
 *
 * What is pinned: whatever arrives, an employee id is what gets stored - or nothing.
 */

// Somchai sells, Nok closes. Each has a staff record and a login account, with different ids.
const STAFF = [
  { id: 'emp-somchai', userId: 'usr-somchai' },
  { id: 'emp-nok', userId: 'usr-nok' },
  { id: 'emp-no-login', userId: null },
];

describe('one id, resolved', () => {
  it('an employee id is kept', () => {
    expect(toEmployeeId('emp-somchai', STAFF)).toBe('emp-somchai');
  });

  it('a user id becomes the employee it logs in as', () => {
    expect(toEmployeeId('usr-somchai', STAFF)).toBe('emp-somchai');
  });

  it('an id that is nobody is nothing, not itself', () => {
    // Storing it would look assigned while matching no staff record anywhere.
    expect(toEmployeeId('usr-left-the-company', STAFF)).toBeNull();
    expect(toEmployeeId('', STAFF)).toBeNull();
    expect(toEmployeeId('   ', STAFF)).toBeNull();
    expect(toEmployeeId(null, STAFF)).toBeNull();
    expect(toEmployeeId(undefined, STAFF)).toBeNull();
  });

  it('an employee with no login is not matched by an empty user id', () => {
    expect(toEmployeeId(null, STAFF)).toBeNull();
    expect(toEmployeeId('emp-no-login', STAFF)).toBe('emp-no-login');
  });

  it('an employee id wins over a user id that happens to be the same string', () => {
    const odd = [{ id: 'same', userId: 'x' }, { id: 'other', userId: 'same' }];
    expect(toEmployeeId('same', odd)).toBe('same');
  });
});

describe('who a new holding belongs to', () => {
  const deal = { saleId: 'usr-somchai', closerId: 'usr-nok' };

  it('from a deal: the deal\'s seller and closer, as employees', () => {
    expect(holdingPeople({}, deal, STAFF, 'emp-manager'))
      .toEqual({ sellerId: 'emp-somchai', closerId: 'emp-nok', managerId: null });
  });

  it('the deal\'s seller comes before whoever is typing', () => {
    // A manager sending somebody else's deal for holding is not the seller of it.
    expect(holdingPeople({}, deal, STAFF, 'emp-manager').sellerId).toBe('emp-somchai');
    // Control: with no deal seller, it IS the person typing.
    expect(holdingPeople({}, { saleId: null, closerId: null }, STAFF, 'emp-manager').sellerId).toBe('emp-manager');
  });

  it('the person typing is never assumed to be the closer', () => {
    expect(holdingPeople({}, { saleId: null, closerId: null }, STAFF, 'emp-manager').closerId).toBeNull();
  });

  it('somebody named outright wins over the deal', () => {
    expect(holdingPeople({ sellerId: 'emp-nok' }, deal, STAFF, 'emp-manager').sellerId).toBe('emp-nok');
  });

  it('a stale page still sending the deal\'s USER ids is put right, not stored', () => {
    // The bundle that shipped the bug stays in open tabs until they are reloaded.
    expect(holdingPeople({ sellerId: 'usr-somchai', closerId: 'usr-nok' }, null, STAFF, 'emp-manager'))
      .toEqual({ sellerId: 'emp-somchai', closerId: 'emp-nok', managerId: null });
  });

  it('a named id that is nobody falls through to the next choice', () => {
    expect(holdingPeople({ sellerId: 'ghost' }, deal, STAFF, 'emp-manager').sellerId).toBe('emp-somchai');
    expect(holdingPeople({ sellerId: 'ghost' }, null, STAFF, 'emp-manager').sellerId).toBe('emp-manager');
    expect(holdingPeople({ sellerId: 'ghost' }, null, STAFF, null).sellerId).toBeNull();
  });

  it('no deal and nobody named: the person typing, as before', () => {
    expect(holdingPeople({}, null, [], 'emp-manager')).toEqual({ sellerId: 'emp-manager', closerId: null, managerId: null });
  });

  it('the manager is resolved the same way', () => {
    expect(holdingPeople({ managerId: 'usr-nok' }, null, STAFF).managerId).toBe('emp-nok');
    expect(holdingPeople({ managerId: 'ghost' }, null, STAFF).managerId).toBeNull();
  });

  it('every id is looked up in one go, each once', () => {
    expect(idsToResolve({ sellerId: 'a', closerId: 'b', managerId: 'a' }, { saleId: 'c', closerId: 'b' }).sort())
      .toEqual(['a', 'b', 'c']);
    expect(idsToResolve({}, null)).toEqual([]);
    expect(idsToResolve({ sellerId: ' ' }, { saleId: null })).toEqual([]);
  });
});

describe('what the service actually stores', () => {
  type Row = Record<string, any>;

  function make(opts: { deal?: Row | null } = {}) {
    const created: Row[] = [];
    const staffQueries: Row[] = [];
    const planned: unknown[] = [];
    const prisma = {
      holdingUnit: {
        count: async () => 0,
        create: async ({ data }: { data: Row }) => { created.push(data); return { id: 'h1', status: 'active', ...data }; },
      },
      booking: {
        // Honours `select`, as the real client does. A fake that handed back the whole row let a
        // mutant that stopped asking for the deal's seller and closer pass every test here.
        findUnique: async ({ select }: { select: Row }) => {
          const row: Row | null = opts.deal === undefined ? { bookingFee: 50000, saleId: 'usr-somchai', closerId: 'usr-nok', note: 'not asked for' } : opts.deal;
          return row && Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]));
        },
      },
      employee: {
        findMany: async ({ where }: { where: Row }) => {
          if (where.OR) {
            staffQueries.push(where);
            const ids: string[] = where.OR[0].id.in;
            return STAFF.filter((s) => ids.includes(s.id) || (s.userId && ids.includes(s.userId)));
          }
          return [];
        },
      },
      agency: { findMany: async () => [] },
      holdingFollowUp: { createMany: async (a: unknown) => { planned.push(a); return { count: 0 }; }, findMany: async () => [] },
    };
    const service = new HoldingService(
      prisma as never, { log: async () => {} } as never,
      { emit: async () => {}, userIdsForEmployees: async () => [] } as never,
    );
    return { service, created, staffQueries };
  }

  const actor = { userId: 'usr-manager', role: 'manager', employeeId: 'emp-manager' };
  const dto = { project: 'The Title', room: 'A-1204', buyerName: 'Mr. Chen', startDate: '2026-11-18', holdDays: 7 };

  it('a holding raised from a deal stores the deal\'s people as EMPLOYEE ids', async () => {
    const { service, created } = make();
    await service.create(actor as never, { ...dto, bookingId: 'deal-1' });
    expect(created).toHaveLength(1);
    expect(created[0].sellerId).toBe('emp-somchai');
    expect(created[0].closerId).toBe('emp-nok');
    // and never the user ids, in any of the three columns
    for (const col of ['sellerId', 'closerId', 'managerId']) {
      expect(String(created[0][col])).not.toMatch(/^usr-/);
    }
  });

  it('the old dialog\'s request - user ids in the body - stores employee ids too', async () => {
    const { service, created } = make();
    await service.create(actor as never, { ...dto, bookingId: 'deal-1', sellerId: 'usr-somchai', closerId: 'usr-nok' });
    expect(created[0].sellerId).toBe('emp-somchai');
    expect(created[0].closerId).toBe('emp-nok');
  });

  it('staff are looked up by employee id AND by user id, in one query', async () => {
    const { service, staffQueries } = make();
    await service.create(actor as never, { ...dto, bookingId: 'deal-1' });
    expect(staffQueries).toHaveLength(1);
    expect(Object.keys(staffQueries[0].OR[0])).toEqual(['id']);
    expect(Object.keys(staffQueries[0].OR[1])).toEqual(['userId']);
  });

  it('typed in on the Holdings page with no deal: the person typing, and no lookup at all', async () => {
    const { service, created, staffQueries } = make({ deal: null });
    await service.create(actor as never, dto);
    expect(created[0].sellerId).toBe('emp-manager');
    expect(created[0].closerId).toBeNull();
    expect(staffQueries).toHaveLength(0);
  });

  it('the holding amount still comes from the deal when none was typed', async () => {
    // The same read now serves two purposes; this is the one it had before.
    const { service, created } = make();
    await service.create(actor as never, { ...dto, bookingId: 'deal-1' });
    expect(created[0].holdingAmount).toBe(50000);
    const second = make();
    await second.service.create(actor as never, { ...dto, bookingId: 'deal-1', holdingAmount: 20000 });
    expect(second.created[0].holdingAmount).toBe(20000);
  });
});

describe('the dialog', () => {
  const DIALOG = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'SendToHoldingDialog.tsx'), 'utf8');
  const code = DIALOG.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

  it('sends neither id, and no longer even asks the deal for them', () => {
    expect(code).not.toContain('sellerId');
    expect(code).not.toContain('closerId');
    expect(code).not.toContain('saleId');
    expect(code).toContain('bookingId: deal.id');
  });
});
