import { ReadTally } from '../../src/common/partial-read';
import { KEEP_MOST_FACTS, PEEK_FRESH_MS, ReadKeeper } from '../../src/intelligence/intelligence.dataset';
import { firstAgency, mergeSold, nameWords, onlyAgency, type AgencyHit } from '../../src/intelligence/intelligence.sold';
import { soldRoomEvidence } from '../../src/intelligence/sold-agency.reads';

/**
 * Units sold on the Management Dashboard (owner, 2026-12-27): one list - Mango's rooms and the won
 * deals Mango does not have - and the agency of a Mango room found in our records, in order.
 */

const hit = (agencyId: string | null, from: AgencyHit['from'], agentName: string | null = null, agencyName: string | null = null): AgencyHit =>
  ({ agencyId, agencyName, agentName, from });

describe('units sold: one list, each unit once', () => {
  const mango = [{ id: 'mango:P1:D1' }, { id: 'mango:P1:D2' }];
  const deals = [{ id: 'd-in-mango' }, { id: 'd-not-in-mango' }, { id: 'd-cancelled' }];
  const where = (d: { id: string }) => (d.id === 'd-in-mango' ? 'yes' : d.id === 'd-cancelled' ? 'cancelled' : 'no') as const;

  it('every room Mango sold, plus the won deals Mango does not have', () => {
    const { sales } = mergeSold(mango, deals, where);
    expect(sales.map((s) => s.id)).toEqual(['mango:P1:D1', 'mango:P1:D2', 'd-not-in-mango']);
  });

  it('a won deal Mango has is not counted again; one Mango cancelled is not a sale, and is said', () => {
    const { sales, cancelledInMango } = mergeSold(mango, deals, where);
    expect(sales.map((s) => s.id)).not.toContain('d-in-mango');
    expect(sales.map((s) => s.id)).not.toContain('d-cancelled');
    expect(cancelledInMango.map((s) => s.id)).toEqual(['d-cancelled']);
  });

  it('Mango not connected: the won deals are all there is', () => {
    expect(mergeSold([], deals, () => 'no').sales).toHaveLength(3);
  });
});

describe('the agency of a Mango room: the first source that names one', () => {
  it('our deal first, then Booking, then our customer, then the Mango report', () => {
    expect(firstAgency([null, hit('a2', 'booking'), hit('a3', 'customer'), hit(null, 'mango_report', null, 'Report Agent')])?.from).toBe('booking');
    expect(firstAgency([hit('a1', 'deal', 'Nok'), hit('a2', 'booking')])).toMatchObject({ agencyId: 'a1', agentName: 'Nok', from: 'deal' });
    expect(firstAgency([null, null, null, hit(null, 'mango_report', null, 'Report Agent')])).toMatchObject({ agencyName: 'Report Agent', from: 'mango_report' });
    expect(firstAgency([null, undefined, hit(null, 'customer')])).toBeNull();
  });

  it('the agent is lent only by a later source of the SAME agency', () => {
    expect(firstAgency([hit('a1', 'booking'), hit('a1', 'customer', 'Pim')])).toMatchObject({ agencyId: 'a1', agentName: 'Pim', from: 'booking' });
    expect(firstAgency([hit('a1', 'booking'), hit('a2', 'customer', 'Someone else')])?.agentName).toBeNull();
  });

  it('NEGATIVE - a name two customers of different agencies share gives no agency', () => {
    expect(onlyAgency([{ agencyId: 'a1' }, { agencyId: 'a2' }], 'customer')).toBeNull();
    expect(onlyAgency([{ agencyId: 'a1' }, { agencyId: null }, { agencyId: 'a1', agentName: 'Pim' }], 'customer')).toEqual(hit('a1', 'customer', 'Pim'));
    expect(onlyAgency([], 'customer_deal')).toBeNull();
  });

  it('searches the database by the longest word of the name, title left out', () => {
    expect(nameWords('Mr. John Smithson')).toEqual(['Smithson', 'John']);
    expect(nameWords('Khun Ann Li')).toEqual(['Ann']);
    expect(nameWords('')).toEqual([]);
  });
});

// ── sources 3 and 4 as read from the database ──

const ROOM = { id: 'P1:D1', maincode: 'P1', docno: 'D1', projectName: 'Unio', room: '1205', building: 'A', unitCode: 'A1205', customerName: 'Mr. John Smithson', netAmount: 3_000_000 };
const OTHER = { id: 'P1:D2', maincode: 'P1', docno: 'D2', projectName: 'Unio', room: '0801', building: 'A', unitCode: 'A0801', customerName: 'Mali Sukjai', netAmount: 2_000_000 };
const RANGE = { from: '2026-12-01', to: '2026-12-20' };

function fakeDb(over: Partial<Record<string, unknown[]>> = {}) {
  const rows: Record<string, unknown[]> = {
    agencySaleCustomer: [], customerLead: [], agencySaleImport: [], booking: [], officeVisit: [], agencySale: [], agency: [], agencySaleLink: [], agencyStaff: [],
    ...over,
  };
  const calls: Record<string, number> = {};
  const db = new Proxy({}, {
    get: (_t, model: string) => ({
      findMany: jest.fn(async (a?: { where?: { id?: { in?: string[] } } }) => {
        calls[model] = (calls[model] ?? 0) + 1;
        const list = rows[model] ?? [];
        const ids = a?.where?.id?.in;
        return ids ? list.filter((r) => ids.includes((r as { id: string }).id)) : list;
      }),
    }),
  });
  return { db: db as never, calls };
}

describe('sources 3 and 4: our customer with the same name, the uploaded Mango sales report', () => {
  it('our customer record with the same name gives its agency, and the agent of their deal with that agency', async () => {
    const { db } = fakeDb({
      customerLead: [{ id: 'l1', name: 'John Smithson', firstName: null, lastName: null, agencyId: 'a1' }],
      booking: [{ id: 'b9', leadId: 'l1', customerName: 'John Smithson', agencyId: 'a1', agentName: 'Pim' }],
    });
    const ev = await soldRoomEvidence(db, [ROOM], [ROOM], RANGE, new ReadTally());
    expect(ev.get('P1:D1')).toMatchObject({ customer: { agencyId: 'a1', agentName: 'Pim', from: 'customer' }, leadIds: ['l1'] });
  });

  it('no customer record: their deal, else their office visit (with the agency staff met as the agent)', async () => {
    const deal = fakeDb({ booking: [{ id: 'b9', leadId: null, customerName: 'MR JOHN SMITHSON', agencyId: 'a2', agentName: 'Nok' }] });
    expect((await soldRoomEvidence(deal.db, [ROOM], [ROOM], RANGE, new ReadTally())).get('P1:D1')?.customer).toEqual(hit('a2', 'customer_deal', 'Nok'));
    const visit = fakeDb({
      officeVisit: [{ id: 'v1', leadId: null, customerName: 'John Smithson', agencyId: 'a3', agencyStaffId: 's1' }],
      agencyStaff: [{ id: 's1', name: 'Fon' }],
    });
    expect((await soldRoomEvidence(visit.db, [ROOM], [ROOM], RANGE, new ReadTally())).get('P1:D1')?.customer).toEqual(hit('a3', 'customer_visit', 'Fon'));
  });

  it('NEGATIVE - two customers named alike at two agencies: no agency, and the buyer is neither', async () => {
    const { db } = fakeDb({
      customerLead: [
        { id: 'l1', name: 'John Smithson', firstName: null, lastName: null, agencyId: 'a1' },
        { id: 'l2', name: 'John Smithson', firstName: null, lastName: null, agencyId: 'a2' },
      ],
    });
    const ev = (await soldRoomEvidence(db, [ROOM], [ROOM], RANGE, new ReadTally())).get('P1:D1');
    expect(ev?.customer).toBeNull();
    expect(ev?.leadIds).toEqual([]);
  });

  it('a hand link on Agency Sales ("this Mango customer is ...") wins over the name', async () => {
    const { db } = fakeDb({
      agencySaleCustomer: [{ customerKey: 'johnsmithson', customerLeadId: 'l7' }],
      customerLead: [
        { id: 'l1', name: 'John Smithson', firstName: null, lastName: null, agencyId: 'a1' },
        { id: 'l2', name: 'John Smithson', firstName: null, lastName: null, agencyId: 'a2' },
        { id: 'l7', name: 'J. Smithson', firstName: null, lastName: null, agencyId: 'a9' },
      ],
    });
    const ev = (await soldRoomEvidence(db, [ROOM], [ROOM], RANGE, new ReadTally())).get('P1:D1');
    expect(ev).toMatchObject({ customer: { agencyId: 'a9', from: 'customer' }, leadIds: ['l7'] });
  });

  it('the Mango report row of the room gives Mango\'s agent, linked to our register agency', async () => {
    const { db } = fakeDb({
      agencySaleImport: [{ id: 'imp2', project: 'Unio' }, { id: 'imp1', project: 'Unio' }],
      agencySale: [{ id: 's1', project: 'Unio', building: 'A', unit: '1205', agentCode: 'AG7', agentName: 'Siam Homes (Agency)', customerName: 'John Smithson', price: 3_000_000 }],
      agency: [{ id: 'a1', code: 'A1', name: 'Siam Homes' }],
    });
    const ev = (await soldRoomEvidence(db, [ROOM, OTHER], [ROOM, OTHER], RANGE, new ReadTally()));
    expect(ev.get('P1:D1')?.report).toEqual({ agencyId: 'a1', agencyName: 'Siam Homes', agentName: null, from: 'mango_report' });
    expect(ev.get('P1:D2')?.report).toBeNull();
  });

  it('a report agent our register does not know is still named, without an agency to open', async () => {
    const { db } = fakeDb({
      agencySaleImport: [{ id: 'imp1', project: 'Unio' }],
      agencySale: [{ id: 's1', project: 'Unio', building: 'A', unit: '1205', agentCode: 'AG8', agentName: 'New Agent Co (Agency)', customerName: 'John Smithson', price: 3_000_000 }],
    });
    expect((await soldRoomEvidence(db, [ROOM], [ROOM], RANGE, new ReadTally())).get('P1:D1')?.report)
      .toEqual({ agencyId: null, agencyName: 'New Agent Co', agentName: null, from: 'mango_report' });
  });

  it('NEGATIVE - a report row of the same room with another buyer is not this sale', async () => {
    const { db } = fakeDb({
      agencySaleImport: [{ id: 'imp1', project: 'Unio' }],
      agencySale: [{ id: 's1', project: 'Unio', building: 'A', unit: '1205', agentCode: 'AG7', agentName: 'Siam Homes', customerName: 'Somebody Else', price: 3_000_000 }],
      agency: [{ id: 'a1', code: 'A1', name: 'Siam Homes' }],
    });
    expect((await soldRoomEvidence(db, [ROOM], [ROOM], RANGE, new ReadTally())).get('P1:D1')?.report).toBeNull();
  });

  it('a handful of reads for the whole period, never one per room', async () => {
    const { db, calls } = fakeDb({ customerLead: [{ id: 'l1', name: 'John Smithson', firstName: null, lastName: null, agencyId: 'a1' }] });
    const many = Array.from({ length: 40 }, (_, i) => ({ ...ROOM, id: `P1:D${i}`, docno: `D${i}`, customerName: `Buyer Number${i}` }));
    await soldRoomEvidence(db, many, many, RANGE, new ReadTally());
    expect(Math.max(...Object.values(calls))).toBe(1);
  });

  it('a failed read is said, and the rest still answers', async () => {
    const reads = new ReadTally();
    const db = new Proxy({}, {
      get: (_t, model: string) => ({
        findMany: jest.fn(async () => {
          if (model === 'customerLead') throw new Error('down');
          return model === 'booking' ? [{ id: 'b9', leadId: null, customerName: 'John Smithson', agencyId: 'a2', agentName: null }] : [];
        }),
      }),
    }) as never;
    const ev = await soldRoomEvidence(db, [ROOM], [ROOM], RANGE, reads);
    expect(ev.get('P1:D1')?.customer).toMatchObject({ agencyId: 'a2', from: 'customer_deal' });
    expect(reads.incomplete).toBe(true);
    expect(reads.missing.join(' ')).toMatch(/buyers' names/);
  });
});

describe('the reads kept for the boxes numbers open under the mouse', () => {
  const want = { recent: false, texts: false };

  it('a box shares the read under way, and a fresh read replaces the kept one', async () => {
    let t = 0;
    const keeper = new ReadKeeper<number>(() => 1, 8, PEEK_FRESH_MS, () => t);
    const first = Promise.resolve(1);
    keeper.keep('u|a|b', want, first);
    expect(keeper.find('u|a|b', want)).toBe(first);
    t = 1000;
    const second = Promise.resolve(2);
    keeper.keep('u|a|b', want, second);
    expect(keeper.find('u|a|b', want)).toBe(second);
    expect(keeper.count).toBe(1);
  });

  it('NEGATIVE - not after it is stale, nor for another reader or period, nor one without the texts a search needs', () => {
    let t = 0;
    const keeper = new ReadKeeper<number>(() => 1, 8, PEEK_FRESH_MS, () => t);
    keeper.keep('u|a|b', want, Promise.resolve(1));
    expect(keeper.find('other|a|b', want)).toBeNull();
    expect(keeper.find('u|a|b', { recent: false, texts: true })).toBeNull();
    expect(keeper.find('u|a|b', { recent: true, texts: false })).toBeNull();
    t = PEEK_FRESH_MS;
    expect(keeper.find('u|a|b', want)).toBeNull();
  });

  it('a read with the texts serves a box without them', () => {
    const keeper = new ReadKeeper<number>(() => 1);
    const full = Promise.resolve(1);
    keeper.keep('k', { recent: true, texts: true }, full);
    expect(keeper.find('k', want)).toBe(full);
  });

  it('at most so many reads are kept, the oldest given up first', () => {
    const keeper = new ReadKeeper<number>(() => 1, 3);
    for (const k of ['a', 'b', 'c', 'd']) keeper.keep(k, want, Promise.resolve(1));
    expect(keeper.count).toBe(3);
    expect(keeper.find('a', want)).toBeNull();
    expect(keeper.find('d', want)).not.toBeNull();
  });

  it('a read that failed, or one too large, is not kept', async () => {
    const keeper = new ReadKeeper<number>((n) => n);
    const failed = Promise.reject(new Error('down'));
    failed.catch(() => undefined);
    keeper.keep('bad', want, failed);
    keeper.keep('big', want, Promise.resolve(KEEP_MOST_FACTS + 1));
    keeper.keep('ok', want, Promise.resolve(10));
    await new Promise((r) => setImmediate(r));
    expect(keeper.find('bad', want)).toBeNull();
    expect(keeper.find('big', want)).toBeNull();
    expect(keeper.find('ok', want)).not.toBeNull();
  });
});
