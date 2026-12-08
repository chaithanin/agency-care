import {
  SALE_AGENCY_BASIS, assignmentsBySeller, buildRows, disagreementsOf, isBooked, roomsByAgency,
  summaryOf,
} from './sale-agency-status.rules';

/**
 * Sale Status (owner, 2026-10-26) — how many agencies each seller looks after, and what each of
 * them has booked, answered from all three sources at once.
 *
 * The owner's three decisions, which these tests are here to hold:
 *   1. show CTN, Deal and Mango side by side and flag where they disagree
 *   2. an agency counts for EVERY seller assigned to it
 *   3. room transfer is Not verified — the system has no such concept
 */

const seller = (id: string, name: string) => ({ id, name });
const ag = (id: string, code: string, name: string, status = 'active') => ({ id, code, name, status });
const deal = (agencyId: string | null, o: Partial<Parameters<typeof buildRows>[0]['deals'][number]> = {}) => ({
  agencyId, status: 'open', isWon: false, isLost: false, value: 0, units: 0,
  at: '2026-10-01T00:00:00.000Z', stageLabel: 'Open', ...o,
});

describe('an agency counts for every seller assigned to it', () => {
  it('three sellers on one agency is three rows and ONE agency', () => {
    const rows = buildRows({
      sellers: [seller('s1', 'Ann'), seller('s2', 'Ben'), seller('s3', 'Cat')],
      agencies: [ag('a1', 'A1', 'Alpha')],
      assignments: [
        { agencyId: 'a1', employeeId: 's1', isActive: true },
        { agencyId: 'a1', employeeId: 's2', isActive: true },
        { agencyId: 'a1', employeeId: 's3', isActive: true },
      ],
      rooms: new Map(), deals: [], mango: [],
    });
    expect(rows).toHaveLength(3);
    const s = summaryOf(rows);
    expect(s.rows).toBe(3);
    expect(s.agencies).toBe(1); // reporting 3 here is the duplicate the whole file exists to avoid
    expect(s.sellers).toBe(3);
  });

  it('an inactive assignment does not count — "looks after" is present tense', () => {
    expect(assignmentsBySeller([{ agencyId: 'a1', employeeId: 's1', isActive: false }]).size).toBe(0);
  });

  it('an assignment to an agency that no longer exists is skipped, not a crash', () => {
    const rows = buildRows({
      sellers: [seller('s1', 'Ann')], agencies: [],
      assignments: [{ agencyId: 'gone', employeeId: 's1', isActive: true }],
      rooms: new Map(), deals: [], mango: [],
    });
    expect(rows).toEqual([]);
  });
});

describe('a room is its LATEST status, not a count of events', () => {
  const rooms = roomsByAgency([
    { agencyId: 'a1', project: 'Marina', roomCode: '1201', toStatus: 'Booked', occurredAt: '2026-09-01T00:00:00Z' },
    { agencyId: 'a1', project: 'Marina', roomCode: '1201', toStatus: 'Available', occurredAt: '2026-10-01T00:00:00Z' },
    { agencyId: 'a1', project: 'Marina', roomCode: '1502', toStatus: 'Booked', occurredAt: '2026-10-02T00:00:00Z' },
  ]);

  it('a room booked then released is not booked', () => {
    const list = rooms.get('a1')!;
    expect(list).toHaveLength(2);
    expect(list.find((r) => r.roomCode === '1201')!.status).toBe('Available');
  });

  it('and the room still booked is', () => {
    expect(rooms.get('a1')!.find((r) => r.roomCode === '1502')!.status).toBe('Booked');
  });

  it('events arriving out of order still resolve to the newest', () => {
    const out = roomsByAgency([
      { agencyId: 'a1', project: 'M', roomCode: '1', toStatus: 'Available', occurredAt: '2026-10-05T00:00:00Z' },
      { agencyId: 'a1', project: 'M', roomCode: '1', toStatus: 'Booked', occurredAt: '2026-10-01T00:00:00Z' },
    ]);
    expect(out.get('a1')![0].status).toBe('Available');
  });

  it('punctuation in a room code does not split one room into two', () => {
    const out = roomsByAgency([
      { agencyId: 'a1', project: 'Marina', roomCode: 'A-1201', toStatus: 'Booked', occurredAt: '2026-10-01T00:00:00Z' },
      { agencyId: 'a1', project: 'Marina', roomCode: 'A/1201', toStatus: 'Available', occurredAt: '2026-10-02T00:00:00Z' },
    ]);
    expect(out.get('a1')).toHaveLength(1);
  });

  it('an event with no agency belongs to nobody', () => {
    expect(roomsByAgency([{ agencyId: null, project: 'M', roomCode: '1', toStatus: 'Booked', occurredAt: '2026-10-01T00:00:00Z' }]).size).toBe(0);
  });

  it('only Booked means taken — Reserved and Pending deliberately do not', () => {
    expect(isBooked('Booked')).toBe(true);
    expect(isBooked('booked')).toBe(true);
    for (const s of ['Available', 'Reserved', 'Pending', 'Waiting Payment']) expect(isBooked(s)).toBe(false);
  });
});

describe('the three sources, and what counts as a disagreement', () => {
  it('timing differences are NOT findings — that is the nature of the three', () => {
    expect(disagreementsOf(1, 1, 1)).toEqual([]);
  });

  it('booked in CTN with no won deal here', () => {
    expect(disagreementsOf(1, 0, 0)).toContain('Booked in CTN with no won deal here');
  });

  it('won here with no room booked', () => {
    expect(disagreementsOf(0, 1, 0)).toContain('Won deal here with no room booked in CTN');
  });

  it('sold in Mango with nothing anywhere else', () => {
    expect(disagreementsOf(0, 0, 1)).toContain('Sold in Mango with nothing here or in CTN');
  });

  it('booked and won but the contract has not been signed', () => {
    expect(disagreementsOf(1, 1, 0)).toContain('Booked and won, but no Mango contract yet');
  });
});

describe('what goes in a row', () => {
  const rows = buildRows({
    sellers: [seller('s1', 'Ann')],
    agencies: [ag('a1', 'A1', 'Alpha')],
    assignments: [{ agencyId: 'a1', employeeId: 's1', isActive: true }],
    rooms: roomsByAgency([
      { agencyId: 'a1', project: 'Marina', roomCode: '1502', toStatus: 'Booked', occurredAt: '2026-10-02T00:00:00Z' },
    ]),
    deals: [
      deal('a1', { isWon: true, value: 5_000_000, units: 1, stageLabel: 'Sold', at: '2026-10-03T00:00:00.000Z' }),
      deal('a1', { isLost: true, stageLabel: 'Lost' }),
      deal('a1'),
      deal(null, { isWon: true, value: 9_000_000 }), // a direct sale: no agency, no seller here
    ],
    mango: [{ agencyId: 'a1', units: 1, value: 4_900_000, at: '2026-10-05T00:00:00.000Z', cancelled: false }],
  });

  it('counts the pipeline without the direct sale', () => {
    expect(rows[0].deal).toMatchObject({ total: 3, open: 1, won: 1, lost: 1, value: 5_000_000, units: 1 });
  });

  it('carries the latest of each side', () => {
    expect(rows[0].deal.latestStage).toBe('Sold');
    expect(rows[0].ctn.booked).toBe(1);
    expect(rows[0].mango.sales).toBe(1);
  });

  it('agrees when all three have something', () => {
    expect(rows[0].disagreement).toEqual([]);
  });

  it('a cancelled Mango contract is not a sale', () => {
    const r = buildRows({
      sellers: [seller('s1', 'Ann')], agencies: [ag('a1', 'A1', 'Alpha')],
      assignments: [{ agencyId: 'a1', employeeId: 's1', isActive: true }],
      rooms: new Map(), deals: [],
      mango: [{ agencyId: 'a1', units: 1, value: 1, at: '2026-10-01T00:00:00.000Z', cancelled: true }],
    });
    expect(r[0].mango.sales).toBe(0);
  });

  it('says room transfer is not verified, because this system has no such thing', () => {
    expect(rows[0].transferEligibility).toBe('not_verified');
    expect(SALE_AGENCY_BASIS.transfer).toMatch(/no transfer record, rule or API/);
  });
});

describe('the summary', () => {
  it('counts agencies distinctly and says the rows do not', () => {
    const rows = buildRows({
      sellers: [seller('s1', 'Ann'), seller('s2', 'Ben')],
      agencies: [ag('a1', 'A1', 'Alpha'), ag('a2', 'A2', 'Beta')],
      assignments: [
        { agencyId: 'a1', employeeId: 's1', isActive: true },
        { agencyId: 'a1', employeeId: 's2', isActive: true },
        { agencyId: 'a2', employeeId: 's2', isActive: true },
      ],
      rooms: roomsByAgency([
        { agencyId: 'a1', project: 'M', roomCode: '1', toStatus: 'Booked', occurredAt: '2026-10-01T00:00:00Z' },
      ]),
      deals: [], mango: [],
    });
    const s = summaryOf(rows);
    expect(s).toMatchObject({ rows: 3, agencies: 2, agenciesWithBooking: 1, agenciesWithoutBooking: 1 });
    expect(SALE_AGENCY_BASIS.counting).toMatch(/add up to more than the number of agencies/);
  });

  // 2026-12-08, "not correct data": an agency with a Mango contract was "without", and an agency of
  // three sellers had its rooms added up three times.
  it('a sale in any of the three sources is a sale, and each agency is added up once', () => {
    const rows = buildRows({
      sellers: [seller('s1', 'Ann'), seller('s2', 'Ben')],
      agencies: [ag('a1', 'A1', 'Alpha'), ag('a2', 'A2', 'Beta'), ag('a3', 'A3', 'Gamma'), ag('a4', 'A4', 'Delta')],
      assignments: ['s1', 's2'].flatMap((employeeId) => ['a1', 'a2', 'a3', 'a4'].map((agencyId) => ({ agencyId, employeeId, isActive: true }))),
      rooms: roomsByAgency([
        { agencyId: 'a1', project: 'Marina', roomCode: '1', toStatus: 'Booked', occurredAt: '2026-11-01' },
        { agencyId: 'a4', project: 'Marina', roomCode: '2', toStatus: 'Pending', occurredAt: '2026-11-01' },
      ]),
      deals: [deal('a2', { isWon: true, value: 5, units: 1 })],
      mango: [{ agencyId: 'a3', units: 1, value: 2_000_000, at: '2026-11-02', cancelled: false }],
    });
    expect(summaryOf(rows)).toMatchObject({
      agencies: 4, agenciesWithBooking: 3, agenciesWithoutBooking: 1, roomsBooked: 1, roomsHeld: 1, mangoSales: 1, mangoValue: 2_000_000,
    });
  });
});
