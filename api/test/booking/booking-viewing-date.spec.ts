import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { BookingService } from '../../src/booking/booking.service';
import { BOOKING_STATEMENTS, applyBookingMigrations } from '../../src/booking/booking.migrations';
import { bookingListWhere, viewingDateOf, viewingDay } from '../../src/booking/booking-list.rules';

/**
 * #15 (owner approved the column, 2026-12-15): the viewing date on a booking. People set it on the
 * booking, it shows in the Booking table, and the table can be searched by it.
 *
 * The column is ONE nullable DATE, added with an idempotent ADD COLUMN IF NOT EXISTS and nothing
 * else: no existing column is altered or dropped, and nothing is backfilled.
 */

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

describe('the column', () => {
  it('is added, nullable, if it is not there - and nothing that exists is altered or dropped', () => {
    expect(BOOKING_STATEMENTS).toEqual(['ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "viewing_date" DATE']);
    for (const sql of BOOKING_STATEMENTS) {
      expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS/);
      expect(sql).not.toMatch(/DROP|ALTER COLUMN|NOT NULL|DEFAULT|UPDATE /i);
    }
    // the undo is written down beside it
    expect(read('api', 'src', 'booking', 'booking.migrations.ts')).toContain('ALTER TABLE "bookings" DROP COLUMN IF EXISTS "viewing_date";');
  });

  it('runs each statement and says it is ready; a failure is not swallowed here', async () => {
    const ran: string[] = [];
    const log = jest.fn();
    await applyBookingMigrations({ $executeRawUnsafe: async (sql: string) => { ran.push(sql); } }, { log } as never);
    expect(ran).toEqual(BOOKING_STATEMENTS);
    expect(log).toHaveBeenCalledWith('Booking viewing date ready');
    await expect(applyBookingMigrations({ $executeRawUnsafe: async () => { throw new Error('no'); } }, { log } as never)).rejects.toThrow('no');
  });

  it('starts with the server, last, and a failure is logged rather than stopping the start', () => {
    const svc = read('api', 'src', 'prisma', 'prisma.service.ts');
    expect(svc).toContain("import { applyBookingMigrations } from '../booking/booking.migrations';");
    expect(svc).toMatch(/await this\.ensureTargetList\(\);\n.*\n    await applyBookingMigrations\(this\)\.catch\(\(e\) => this\.logger\.warn\(`Booking viewing date NOT ready: /);
  });

  it('the schema says the same as the migration', () => {
    const schema = read('api', 'prisma', 'schema.prisma');
    const booking = schema.slice(schema.indexOf('model Booking {'), schema.indexOf('@@map("bookings")'));
    expect(booking).toMatch(/\n {2}viewingDate {8}DateTime\? @map\("viewing_date"\) @db\.Date\n/);
  });
});

describe('the rules', () => {
  it('a write: a day, cleared by empty, refused when it is not a day', () => {
    expect(viewingDateOf('')).toBeNull();
    expect(viewingDateOf(null)).toBeNull();
    expect(viewingDateOf(undefined)).toBeNull();
    expect(viewingDateOf('2026-12-03')).toEqual(day('2026-12-03'));
    // an answer read back from the server carries a time; it is the same day
    expect(viewingDateOf('2026-12-03T00:00:00.000Z')).toEqual(day('2026-12-03'));
    expect(() => viewingDateOf('2026-02-30')).toThrow(BadRequestException);
    expect(() => viewingDateOf('next week')).toThrow('The viewing date must be a real calendar date in yyyy-mm-dd form.');
  });

  it('a read: the day, or null', () => {
    expect(viewingDay({ viewingDate: day('2026-12-03') })).toBe('2026-12-03');
    expect(viewingDay({ viewingDate: null })).toBeNull();
    expect(viewingDay({})).toBeNull();
  });

  it('the search: from and to, both days in full; either end alone narrows; a non-day is ignored', () => {
    expect(bookingListWhere({ viewedFrom: '2026-12-01', viewedTo: '2026-12-10' }).viewingDate).toEqual({ gte: day('2026-12-01'), lt: day('2026-12-11') });
    expect(bookingListWhere({ viewedFrom: '2026-12-01' }).viewingDate).toEqual({ gte: day('2026-12-01') });
    expect(bookingListWhere({ viewedTo: '2026-12-10' }).viewingDate).toEqual({ lt: day('2026-12-11') });
    expect(bookingListWhere({ viewedFrom: 'soon' }).viewingDate).toBeUndefined();
    // the booking dates are their own search, and the two narrow together
    const both = bookingListWhere({ from: '2026-11-01', viewedFrom: '2026-12-01' });
    expect(both.bookingDate).toEqual({ gte: day('2026-11-01') });
    expect(both.viewingDate).toEqual({ gte: day('2026-12-01') });
  });
});

describe('the service', () => {
  const MIA = { id: 'u-mia', role: 'manager', activeRole: 'manager' } as never;
  const svc = (prisma: any) => new BookingService(prisma, { log: jest.fn(async () => undefined) } as never, { emitChange: jest.fn() } as never, {} as never, { recalculate: jest.fn() } as never);

  it('the list sends the viewing day, and the search reaches the query - the counts too', async () => {
    const findMany = jest.fn(async () => [{
      id: 'b1', bookingNo: 'B1', status: 'booking', saleId: null, closerId: null, agencyId: null, projectId: null, projectName: 'Sky', leadId: null,
      customerName: 'K', unit: null, unitIds: [], unitId: null, interestedProjects: [], sellingPrice: 1, bookingDate: day('2026-12-01'),
      createdAt: day('2026-12-01'), viewingDate: day('2026-11-28'),
    }]);
    const groupBy = jest.fn(async () => [{ status: 'booking', _count: { _all: 1 } }]);
    const prisma = { booking: { findMany, groupBy }, dealsSetting: { findUnique: jest.fn(async () => null) } };
    const s = svc(prisma);
    const r = await s.list(MIA, { viewedFrom: '2026-11-01', viewedTo: '2026-11-30' });
    expect((r.items[0] as any).viewedOn).toBe('2026-11-28');
    expect((findMany.mock.calls[0] as any[])[0].where.viewingDate).toEqual({ gte: day('2026-11-01'), lt: day('2026-12-01') });
    await s.summary(MIA, { viewedFrom: '2026-11-01', viewedTo: '2026-11-30' });
    expect((groupBy.mock.calls[0] as any[])[0].where.viewingDate).toEqual({ gte: day('2026-11-01'), lt: day('2026-12-01') });
  });

  it('an edit sets it as a day, clears it with null, and refuses a non-day before anything is written', async () => {
    const update = jest.fn(async (q: any) => ({ id: 'b1', sellingPrice: 1, discount: 0, ...q.data }));
    const prisma = { booking: { findUnique: jest.fn(async () => ({ sellingPrice: 1, discount: 0 })), update } };
    const s = svc(prisma);
    await s.update('b1', { viewingDate: '2026-12-03' }, 'u-mia', MIA);
    expect(update.mock.calls[0][0].data.viewingDate).toEqual(day('2026-12-03'));
    await s.update('b1', { viewingDate: null }, 'u-mia', MIA);
    expect(update.mock.calls[1][0].data.viewingDate).toBeNull();
    await expect(s.update('b1', { viewingDate: '2026-13-01' }, 'u-mia', MIA)).rejects.toBeInstanceOf(BadRequestException);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('a new booking carries it', () => {
    // the create path builds its row in a transaction; the line that sets the column is what matters
    expect(read('api', 'src', 'booking', 'booking.service.ts')).toContain('viewingDate: viewingDateOf(body.viewingDate),');
  });
});

describe('the Booking page', () => {
  const PAGE = read('web', 'src', 'pages', 'BookingPage.tsx');

  it('sets it in the booking form, and sends a cleared one as cleared', () => {
    expect(PAGE).toContain('label="Viewing Date"');
    expect(PAGE).toContain("viewingDate: b.viewingDate ? String(b.viewingDate).slice(0, 10) : '',");
    expect(PAGE).toContain('if (baseForm.viewingDate && !form.viewingDate) payload.viewingDate = null;');
  });

  it('shows it in the table, on a phone too', () => {
    expect(PAGE).toContain("{['Booking No.', 'Booked', 'Viewed', 'Project',");
    expect(PAGE).toContain("{b.viewedOn ? formatDate(b.viewedOn) : <Typography variant=\"caption\" color=\"text.disabled\">Not recorded</Typography>}");
    expect(PAGE).toContain("Viewed: <Box component=\"span\" color=\"text.primary\">{b.viewedOn ? formatDate(b.viewedOn) : 'Not recorded'}</Box>");
    // one more column, so the empty row spans it
    expect(PAGE).toContain('colSpan={manage ? 15 : 14}');
  });

  it('searches by it, the list and the stage counts alike', () => {
    expect(PAGE).toContain('label="Viewed from"');
    expect(PAGE).toContain("...(vwFrom ? { viewedFrom: vwFrom } : {}), ...(vwTo ? { viewedTo: vwTo } : {}),");
    expect(PAGE).toContain("api.get<Record<string, number>>('/bookings/summary', { params: dates })");
  });
});
