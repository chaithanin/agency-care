/**
 * Agency activity events on the existing Booking webhook (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md).
 * The real BookingWebhookService with an in-memory booking_events table and mocked collaborators.
 */
import { Prisma } from '@prisma/client';
import { BookingWebhookService } from './booking-webhook.service';
import { canDecideDiscount, canViewAgencyActivity } from './agency-activity.permissions';

type Row = Record<string, any>;

function setup(agencies: Row[] = [{ id: 'a1', code: 'AG-001', name: 'Alpha', status: 'active' }]) {
  const events = new Map<string, Row>();
  const prisma: any = {
    bookingEvent: {
      findUnique: jest.fn(async ({ where }: any) => events.get(where.id) ?? null),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const e = events.get(where.id);
        if (!e) throw new Error('not found');
        return e;
      }),
      create: jest.fn(async ({ data }: any) => {
        if (events.has(data.id)) throw Object.assign(new Error('dup'), { code: 'P2002' });
        const row = { agencyId: null, note: null, ...data };
        events.set(data.id, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = { ...events.get(where.id), ...data };
        events.set(where.id, row);
        return row;
      }),
    },
    agency: {
      findMany: jest.fn(async ({ where }: any) => {
        const [codes, names] = [where.OR[0].code.in, where.OR[1].name.in].map((l: string[]) => l.map((x) => x.toLowerCase()));
        return agencies.filter((a) => codes.includes(a.code.toLowerCase()) || names.includes(a.name.toLowerCase()));
      }),
      findUnique: jest.fn(async ({ where }: any) => agencies.find((a) => a.id === where.id) ?? null),
    },
  };
  const discounts = { ingest: jest.fn().mockResolvedValue({ created: true, id: 'dr1' }) };
  const activity = { notifyActivity: jest.fn() };
  const realtime = { emitChange: jest.fn() };
  const notify = { createInAppFor: jest.fn() };
  const svc = new BookingWebhookService(
    prisma, { calcScore: jest.fn() } as any, { get: () => 'a-secret' } as any, notify as any, discounts as any, activity as any, realtime as any,
  );
  return { svc, prisma, events, agencies, discounts, activity, realtime, notify };
}

const envelope = (over: Row = {}) => ({
  id: 'evt-1',
  version: 1,
  source: 'booking.chaithanin.com',
  occurredAt: '2026-12-19T03:00:00.000Z',
  agency: 'AG-001',
  byUser: { id: 'ag1', name: 'Alpha Agent', isAgency: true },
  ...over,
});

describe('agency activity events', () => {
  it('agency.login → stored with empty room/status columns, matched, processed, notifier called once', async () => {
    const { svc, events, activity, realtime } = setup();
    const res = await svc.handle(envelope({ type: 'agency.login' }) as any);
    expect(res).toEqual({ ok: true, eventId: 'evt-1', duplicate: false, status: 'processed', agencyId: 'a1', note: undefined });
    expect(events.get('evt-1')).toMatchObject({ type: 'agency.login', project: '', roomCode: '', fromStatus: '', toStatus: '', agencyRef: 'AG-001', status: 'processed', agencyId: 'a1' });
    expect(activity.notifyActivity).toHaveBeenCalledWith('agency.login', 'evt-1', expect.any(Object), 'Alpha');
    expect(realtime.emitChange).toHaveBeenCalledWith('agency-activity');
  });

  it('idempotent by id: a replay is a duplicate and does nothing', async () => {
    const { svc, activity, prisma } = setup();
    await svc.handle(envelope({ type: 'agency.pricelist_downloaded', project: 'MARINA' }) as any);
    const again = await svc.handle(envelope({ type: 'agency.pricelist_downloaded', project: 'MARINA' }) as any);
    expect(again).toMatchObject({ duplicate: true, status: 'processed', agencyId: 'a1' });
    expect(prisma.bookingEvent.create).toHaveBeenCalledTimes(1);
    expect(activity.notifyActivity).toHaveBeenCalledTimes(1);
  });

  it('a concurrent duplicate (primary key clash) is reported as a duplicate, not an error', async () => {
    const { svc, prisma, events } = setup();
    events.set('evt-1', { id: 'evt-1', status: 'processed', agencyId: 'a1' });
    prisma.bookingEvent.findUnique.mockResolvedValueOnce(null); // raced past the first check
    // Prisma's own error class is what the service checks for
    prisma.bookingEvent.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    const res = await svc.handle(envelope({ type: 'agency.login' }) as any);
    expect(res).toMatchObject({ duplicate: true, status: 'processed' });
  });

  it('quotation events keep project / room / price / quota columns', async () => {
    const { svc, events } = setup();
    await svc.handle(envelope({ type: 'agency.quotation_issued', quotationNo: 'Q-1', project: 'MARINA', room: '927', quota: 'FQ', price: 3500000, discount: 0, customerName: 'Somchai' }) as any);
    const row = events.get('evt-1')!;
    expect(row).toMatchObject({ project: 'MARINA', roomCode: '927', quota: 'FQ' });
    expect(Number(row.price)).toBe(3500000);
  });

  it('agency matching: by code, then name, then the agency user name; unmatched otherwise', async () => {
    const { svc } = setup();
    expect((await svc.handle(envelope({ id: 'e1', type: 'agency.login', agency: 'alpha' }) as any)).agencyId).toBe('a1');
    expect((await svc.handle(envelope({ id: 'e2', type: 'agency.login', agency: '', byUser: { id: 'x', name: 'Alpha', isAgency: true } }) as any)).agencyId).toBe('a1');
    const miss = await svc.handle(envelope({ id: 'e3', type: 'agency.login', agency: 'Nobody', byUser: { id: 'x', name: 'Alpha', isAgency: false } }) as any);
    expect(miss).toMatchObject({ status: 'unmatched', agencyId: null, note: 'no agency with code/name "Nobody"' });
  });

  it('agency.discount_requested → creates the request (even when the agency is unmatched)', async () => {
    const { svc, discounts } = setup();
    const res = await svc.handle(envelope({
      type: 'agency.discount_requested', agency: 'Unknown', requestId: 'DR-1', quotationNo: 'Q-1', project: 'MARINA', room: '927',
      quota: 'FQ', price: 3500000, requestedDiscount: 100000, customerName: 'Somchai',
    }) as any);
    expect(res.status).toBe('unmatched');
    expect(discounts.ingest).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'DR-1', requestedDiscount: 100000, standardPrice: 3500000, roomCode: '927' }),
      { eventId: 'evt-1', occurredAt: new Date('2026-12-19T03:00:00.000Z'), agencyId: null, agencyName: null },
    );
  });

  it('an invalid discount request is stored as failed — never a 500', async () => {
    const { svc, discounts, events } = setup();
    const res = await svc.handle(envelope({ type: 'agency.discount_requested', requestedDiscount: 5 }) as any);
    expect(res).toMatchObject({ status: 'failed', note: 'invalid discount request: missing requestId' });
    expect(discounts.ingest).not.toHaveBeenCalled();
    expect(events.get('evt-1')!.status).toBe('failed');
  });

  it('a failure while creating the request is handed back, so Booking sends it again and it is not lost', async () => {
    const { svc, discounts, events } = setup();
    discounts.ingest.mockRejectedValueOnce(new Error('db down'));
    const event = envelope({ type: 'agency.discount_requested', requestId: 'DR-1', requestedDiscount: 5 }) as any;
    await expect(svc.handle(event)).rejects.toThrow('db down'); // the controller answers 500
    expect(events.get('evt-1')!.status).toBe('received');
    const again = await svc.handle(event);
    expect(again).toMatchObject({ duplicate: true, status: 'processed', agencyId: 'a1' });
    expect(discounts.ingest).toHaveBeenCalledTimes(2);
  });

  it('reprocessing by hand still marks a failure instead of throwing', async () => {
    const { svc, discounts, events } = setup();
    discounts.ingest.mockRejectedValue(new Error('db down'));
    await expect(svc.handle(envelope({ type: 'agency.discount_requested', requestId: 'DR-1', requestedDiscount: 5 }) as any)).rejects.toThrow();
    expect(await svc.process('evt-1')).toMatchObject({ status: 'failed', note: 'db down' });
    expect(events.get('evt-1')!.status).toBe('failed');
  });

  it('unknown types are stored as ignored', async () => {
    const { svc, events, activity } = setup();
    const res = await svc.handle(envelope({ type: 'agency.something_new', foo: 1 }) as any);
    expect(res).toMatchObject({ status: 'ignored', duplicate: false });
    expect(events.get('evt-1')).toMatchObject({ type: 'agency.something_new', status: 'ignored', payload: expect.objectContaining({ foo: 1 }) });
    expect(activity.notifyActivity).not.toHaveBeenCalled();
  });

  it('reprocess of an unmatched activity event does not notify again', async () => {
    const { svc, activity, events } = setup();
    await svc.handle(envelope({ type: 'agency.login', agency: 'Later' }) as any);
    expect(activity.notifyActivity).toHaveBeenCalledTimes(1);
    events.set('evt-1', { ...events.get('evt-1'), agencyRef: 'AG-001' });
    const res = await svc.process('evt-1');
    expect(res.status).toBe('processed');
    expect(activity.notifyActivity).toHaveBeenCalledTimes(1);
  });

  it('a bad occurredAt falls back to the receive time', async () => {
    const { svc, events } = setup();
    await svc.handle(envelope({ type: 'agency.login', occurredAt: 'nope' }) as any);
    expect(events.get('evt-1')!.occurredAt).toBeInstanceOf(Date);
    expect(isNaN(events.get('evt-1')!.occurredAt.getTime())).toBe(false);
  });
});

describe('the queue of sales credited to nobody stays about sales', () => {
  // The trunk's Booking Events page, its daily message and its counts read the same table. A login
  // under a name we do not know is not a unit sold.
  it('counts, lists and retries booking.status_changed only', async () => {
    const { svc, prisma } = setup();
    prisma.bookingEvent.groupBy = jest.fn().mockResolvedValue([]);
    prisma.bookingEvent.findFirst = jest.fn().mockResolvedValue(null);
    prisma.bookingEvent.findMany = jest.fn().mockResolvedValue([]);
    await svc.summary();
    expect(prisma.bookingEvent.groupBy).toHaveBeenCalledWith(expect.objectContaining({ by: ['status'], where: { type: 'booking.status_changed' } }));
    await svc.listAttention();
    await svc.reprocessUnmatched();
    for (const [args] of prisma.bookingEvent.findMany.mock.calls) expect(args.where.type).toBe('booking.status_changed');
  });

  it('activity under a corrected name joins its agency, with its discount requests, and tells nobody', async () => {
    const { svc, prisma, activity, realtime } = setup();
    prisma.bookingEvent.groupBy = jest.fn().mockResolvedValue([{ agencyRef: 'AG-001' }, { agencyRef: 'Still unknown' }]);
    prisma.bookingEvent.updateMany = jest.fn().mockResolvedValue({ count: 12 });
    prisma.agencyDiscountRequest = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
    prisma.$transaction = jest.fn((ops: Promise<unknown>[]) => Promise.all(ops));
    expect(await svc.rematchActivity()).toBe(12);
    expect(prisma.bookingEvent.updateMany).toHaveBeenCalledTimes(1);
    const [{ where, data }] = prisma.bookingEvent.updateMany.mock.calls[0];
    expect(where).toMatchObject({ status: 'unmatched', agencyRef: 'AG-001' });
    expect(where.type.in).not.toContain('booking.status_changed'); // a sale is credited one by one, never in bulk
    expect(data).toMatchObject({ status: 'processed', agencyId: 'a1' });
    expect(prisma.agencyDiscountRequest.updateMany).toHaveBeenCalledWith({ where: { agencyId: null, agencyRef: 'AG-001' }, data: { agencyId: 'a1' } });
    expect(activity.notifyActivity).not.toHaveBeenCalled();
    expect(realtime.emitChange).toHaveBeenCalledWith('agency-activity');
  });
});

describe('who can see / decide (AC-03 permission)', () => {
  it('admin and closer (and manager / super_admin) can view and decide', () => {
    for (const role of ['admin', 'closer', 'manager', 'super_admin']) {
      expect(canViewAgencyActivity({ role })).toBe(true);
      expect(canDecideDiscount({ role })).toBe(true);
    }
  });
  it('Agency Support department can view but not decide', () => {
    expect(canViewAgencyActivity({ role: 'staff', deptCode: 'AGENCY_SUPPORT' })).toBe(true);
    expect(canDecideDiscount({ role: 'staff', deptCode: 'AGENCY_SUPPORT' })).toBe(false);
  });
  it('sales / staff / agency users cannot', () => {
    for (const role of ['sales', 'staff', 'read_only', 'agency_user', 'hr']) {
      expect(canViewAgencyActivity({ role })).toBe(false);
      expect(canDecideDiscount({ role })).toBe(false);
    }
    expect(canViewAgencyActivity(null)).toBe(false);
  });
});
