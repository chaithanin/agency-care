import { latestPerRoom, movesOf, roomFinder, roomMove, roomOf, roomPrice, roomState } from '../../src/integrations/booking/booking-units.rules';
import { BookingUnitsService } from '../../src/integrations/booking/booking-units.service';
import { dealsNear, madeAgain, sameRoom } from '../../src/work-ledger/room-sales.rules';
import { sameSale, type MangoSaleRow } from '../../src/integrations/mango-re/mango-sales.rules';

/**
 * The rooms of Booking beside Mango's sales (2026-12-08: "connect it to Mango and to the booking system
 * to show which unit we sold, holding, cancel reservation, and by which seller, project, room, size, price").
 */

const BASE = 'https://booking.example';
const unit = (over = {}) => roomOf({ project: 'Love It', building: 'B', floor: '3', unit: '320', statusCode: 'RESERVED', status: 'Reserved', size: '32.5', price: 3_000_000, agency: 'Siam Homes', sale: 'Thomas', updatedAt: '2026-12-01T03:00:00Z', ...over }, BASE)!;

describe('a room of Booking', () => {
  it('its step in our words; waiting for payment is a reservation, not a sale', () => {
    expect(['AVAILABLE', 'HOLDING', 'RESERVED', 'BOOKED', 'SOLD', 'BLOCKED'].map(roomState)).toEqual(['available', 'on_hold', 'reserved', 'reserved', 'sold', 'other']);
  });

  it('size and price are numbers or nothing, never 0', () => {
    expect(unit()).toMatchObject({ size: 32.5, price: 3_000_000, state: 'reserved', agency: 'Siam Homes', seller: 'Thomas' });
    expect(unit({ size: '-', price: 0, agency: '-' })).toMatchObject({ size: null, price: null, agency: null });
    expect(roomPrice({ tc: 3, fq: 4, tq: 5 }, 'FQ')).toBe(4);
    expect(roomOf({ project: 'X' }, BASE)).toBeNull();
  });

  it("never reads the room's note, which may hold a customer's details", () => {
    expect(JSON.stringify(unit({ note: 'Mr Smith passport' } as never))).not.toContain('Smith');
  });
});

describe('what happened to a room', () => {
  it('held, reserved, given up, sold', () => {
    expect(roomMove('AVAILABLE', 'HOLDING')).toBe('held');
    expect(roomMove('HOLDING', 'RESERVED')).toBe('reserved');
    expect(roomMove('RESERVED', 'BOOKED')).toBeNull(); // still the same reservation
    expect(roomMove('RESERVED', 'AVAILABLE')).toBe('reservation_cancelled');
    expect(roomMove('HOLDING', 'AVAILABLE')).toBe('hold_released');
    expect(roomMove('BOOKED', 'SOLD')).toBe('sold');
    expect(roomMove('AVAILABLE', 'BLOCKED')).toBeNull();
  });

  const event = (id: string, occurredAt: string, fromStatusCode: string, toStatusCode: string, over = {}) =>
    ({ id, occurredAt, project: 'Love It', room: { code: '320', building: 'B' }, fromStatusCode, toStatusCode, ...over });

  it('a reservation given up keeps the seller and the agency it had', () => {
    const moves = movesOf([
      event('2', '2026-12-03T03:00:00Z', 'RESERVED', 'AVAILABLE'),
      event('1', '2026-12-01T03:00:00Z', 'AVAILABLE', 'RESERVED', { agency: 'Siam Homes', sale: 'Thomas' }),
      event('3', '2026-12-04T03:00:00Z', 'AVAILABLE', 'HOLDING', { sale: 'Harry' }),
    ], BASE);
    expect(moves.map((m) => [m.move, m.seller, m.agency])).toEqual([
      ['reserved', 'Thomas', 'Siam Homes'], ['reservation_cancelled', 'Thomas', 'Siam Homes'], ['held', 'Harry', null], // the next hold does not inherit them
    ]);
  });

  it('a room held twice in the week is one room on hold, at its last time', () => {
    const moves = movesOf([event('1', '2026-12-01T03:00:00Z', 'AVAILABLE', 'HOLDING'), event('2', '2026-12-02T03:00:00Z', 'HOLDING', 'AVAILABLE'), event('3', '2026-12-03T03:00:00Z', 'AVAILABLE', 'HOLDING')], BASE);
    expect(latestPerRoom(moves).map((m) => m.id)).toEqual(['3', '2']);
  });
});

describe('the same room in two systems', () => {
  const rooms = roomFinder([unit(), unit({ building: 'C' }), unit({ unit: '411', building: 'B' }), unit({ project: 'Other Park', unit: '900', building: null })]);

  it("Mango's building and number, or a deal's typed unit, find the one room", () => {
    expect(rooms.of('Love It', 'B', '320')).toMatchObject({ building: 'B', room: '320' });
    expect(rooms.typed('Love It', 'B411')).toMatchObject({ room: '411' });
    expect(rooms.of('Love It', null, '411')).toMatchObject({ building: 'B' });
  });

  it('NEGATIVE - two rooms with the number, or another project, find nothing', () => {
    expect(rooms.of('Love It', null, '320')).toBeNull(); // B and C both have a 320
    expect(rooms.of('Love It', 'B', '900')).toBeNull();
    expect(rooms.of('Love It', 'B', null)).toBeNull();
  });

  it('a hold on the deal board and in Booking is one hold', () => {
    expect(sameRoom({ project: 'Love It', unit: 'B320' }, { project: 'Love It', building: 'B', room: '320' })).toBe(true);
    expect(sameRoom({ project: 'Love It', unit: 'B321' }, { project: 'Love It', building: 'B', room: '320' })).toBe(false);
    expect(sameRoom({ project: 'Love It', unit: null }, { project: 'Love It', building: 'B', room: '320' })).toBe(false);
  });

  it('only deals that could be about the rooms are matched', () => {
    const deals = [{ id: 1, unit: 'B320' }, { id: 2, unit: 'A1' }, { id: 3, unit: null, bookingNo: 'CT-77' }, { id: 4, unit: null }];
    expect(dealsNear(deals as never, [{ room: '320', contractNumber: 'CT-77' }]).map((d: any) => d.id)).toEqual([1, 3]);
  });
});

const sale = (over: Partial<MangoSaleRow>): MangoSaleRow => ({
  maincode: 'M', docno: '1', unitCode: 'U1', customerCode: 'C1', cancelled: false, bookDate: new Date('2026-11-01'), cancelDate: null, netAmount: 100, ...over,
} as MangoSaleRow);

describe('a contract made again', () => {
  it('a cancellation and a sale of one room to one customer are marked; another customer is a new sale', () => {
    expect([...madeAgain([sale({}), sale({ docno: '2', cancelled: true })])].sort()).toEqual(['M|1', 'M|2']);
    expect(madeAgain([sale({}), sale({ docno: '2', cancelled: true, customerCode: 'C2' })]).size).toBe(0);
    expect(madeAgain([sale({}), sale({ docno: '2' })]).size).toBe(0);
  });
});

describe('a sale Mango has not changed is not written again', () => {
  it('the same fields are the same sale, whatever our own columns hold', () => {
    const stored = { ...sale({}), id: 'x', syncedAt: new Date(), bookDate: new Date('2026-11-01') } as never;
    expect(sameSale(stored, sale({}))).toBe(true);
    expect(sameSale(stored, sale({ cancelled: true }))).toBe(false);
    expect(sameSale(stored, sale({ cancelDate: new Date('2026-11-05') }))).toBe(false);
    expect(sameSale(stored, sale({ netAmount: 101 }))).toBe(false);
  });
});

describe('reading Booking', () => {
  const env = global.fetch;
  afterEach(() => { global.fetch = env; });
  const service = (key = 'k') => new BookingUnitsService({ get: (n: string) => (n === 'BOOKING_API_KEY' ? key : BASE) } as never);
  const answer = (status: number, body: unknown) => { global.fetch = jest.fn(async () => ({ ok: status < 400, status, json: async () => body })) as never; };

  it('reads once for several opens', async () => {
    answer(200, { data: [{ project: 'Love It', unit: '320', statusCode: 'HOLDING' }], pages: 1 });
    const s = service();
    expect((await s.rooms()).rows).toHaveLength(1);
    await s.rooms();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('a refused read is said in words, never shown as no rooms', async () => {
    answer(403, {});
    expect(await service().rooms()).toMatchObject({ connected: true, error: expect.stringContaining('read:units'), rows: [] });
    expect(await service().moves(new Date(0), new Date())).toMatchObject({ error: expect.stringContaining('read:events') });
  });

  it('without a key it is not connected, and nothing is asked', async () => {
    answer(200, {});
    expect(await service('').rooms()).toEqual({ connected: false, error: null, readAt: null, rows: [] });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
