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
      findFirst: jest.fn(async ({ where }: any) => {
        const [byCode, byName] = where.OR;
        const ref = String(byCode.code.equals).toLowerCase();
        return agencies.find((a) => a.code.toLowerCase() === ref || a.name.toLowerCase() === String(byName.name.equals).toLowerCase()) ?? null;
      }),
    },
  };
  const discounts = { ingest: jest.fn().mockResolvedValue({ created: true, id: 'dr1' }) };
  const activity = { notifyActivity: jest.fn() };
  const realtime = { emitChange: jest.fn() };
  const svc = new BookingWebhookService(prisma, { calcScore: jest.fn() } as any, discounts as any, activity as any, realtime as any);
  return { svc, prisma, events, discounts, activity, realtime };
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
  it('agency.account_suspended → stored and matched, no notification (C-07)', async () => {
    const { svc, events, activity, discounts } = setup();
    const res = await svc.handle(envelope({ id: 'acsus:ag1:1', type: 'agency.account_suspended', by: { id: 'boss', name: 'Boss' }, reason: 'On hold' }) as any);
    expect(res).toMatchObject({ status: 'processed', agencyId: 'a1' });
    expect(events.get('acsus:ag1:1')).toMatchObject({ type: 'agency.account_suspended', agencyRef: 'AG-001', status: 'processed' });
    expect(activity.notifyActivity).not.toHaveBeenCalled();
    expect(discounts.ingest).not.toHaveBeenCalled();
  });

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

  it('a failure while creating the request marks the event failed instead of throwing', async () => {
    const { svc, discounts } = setup();
    discounts.ingest.mockRejectedValueOnce(new Error('db down'));
    const res = await svc.handle(envelope({ type: 'agency.discount_requested', requestId: 'DR-1', requestedDiscount: 5 }) as any);
    expect(res).toMatchObject({ status: 'failed', note: 'db down' });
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
