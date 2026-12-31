/**
 * agency.sales_support_requested on the Booking webhook (docs/SALES_SUPPORT_REQUESTS.md): the event is stored,
 * the agency matched, the request handed to the sales-support service, and a failure answers 500 so Booking retries.
 */
import { BookingWebhookService } from './booking-webhook.service';

type Row = Record<string, any>;

function setup(agencies: Row[] = [{ id: 'a1', code: 'AG-001', name: 'Alpha', status: 'active' }]) {
  const events = new Map<string, Row>();
  const prisma: any = {
    bookingEvent: {
      findUnique: jest.fn(async ({ where }: any) => events.get(where.id) ?? null),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => events.get(where.id)),
      create: jest.fn(async ({ data }: any) => {
        if (events.has(data.id)) throw Object.assign(new Error('dup'), { code: 'P2002' });
        const row = { agencyId: null, note: null, ...data };
        events.set(data.id, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => { const row = { ...events.get(where.id), ...data }; events.set(where.id, row); return row; }),
    },
    agency: {
      findMany: jest.fn(async ({ where }: any) => {
        const [codes, names] = [where.OR[0].code.in, where.OR[1].name.in].map((l: string[]) => l.map((x) => x.toLowerCase()));
        return agencies.filter((a) => codes.includes(a.code.toLowerCase()) || names.includes(a.name.toLowerCase()));
      }),
      findUnique: jest.fn(async ({ where }: any) => agencies.find((a) => a.id === where.id) ?? null),
    },
  };
  const salesSupport = { ingest: jest.fn().mockResolvedValue({ created: 3, people: 3, taken: false, fallback: null }) };
  const activity = { notifyActivity: jest.fn() };
  const svc = new BookingWebhookService(
    prisma, { calcScore: jest.fn() } as any, { get: () => 'a-secret' } as any, { createInAppFor: jest.fn() } as any,
    { ingest: jest.fn() } as any, activity as any, { emitChange: jest.fn() } as any, salesSupport as any,
  );
  return { svc, events, salesSupport, activity, prisma };
}

const ssr = (over: Row = {}) => ({
  id: 'ssr:req-1', type: 'agency.sales_support_requested', version: 1, source: 'booking.chaithanin.com', occurredAt: '2026-12-28T03:00:00.000Z',
  agency: 'AG-001', byUser: { id: 'ag1', name: 'Alpha Agent', isAgency: true }, requestId: 'req-1', topic: 'discount', project: 'LOVEIT',
  building: 'A', floor: '12', room: 'A1203', quota: 'FQ', price: 3500000, requestedDiscount: 30000, customerName: 'John', message: 'please', ...over,
});

describe('agency.sales_support_requested', () => {
  it('is stored, matched to the agency and handed over; a replay is a duplicate and hands nothing over', async () => {
    const { svc, events, salesSupport, activity } = setup();
    const res = await svc.handle(ssr() as any);
    expect(res).toMatchObject({ ok: true, eventId: 'ssr:req-1', duplicate: false, status: 'processed', agencyId: 'a1' });
    expect(events.get('ssr:req-1')).toMatchObject({ type: 'agency.sales_support_requested', status: 'processed', agencyId: 'a1' });
    expect(salesSupport.ingest).toHaveBeenCalledTimes(1);
    expect(salesSupport.ingest.mock.calls[0][0]).toMatchObject({ requestId: 'req-1', topic: 'discount', room: 'A1203', requestedDiscount: 30000 });
    expect(salesSupport.ingest.mock.calls[0][1]).toMatchObject({ eventId: 'ssr:req-1', agency: { id: 'a1', name: 'Alpha' } });
    expect(activity.notifyActivity).not.toHaveBeenCalled(); // not an activity-report event

    const again = await svc.handle(ssr() as any);
    expect(again).toMatchObject({ duplicate: true, status: 'processed' });
    expect(salesSupport.ingest).toHaveBeenCalledTimes(1);
  });

  it('an agency we cannot match is still handed over (managers are asked) and shows as unmatched', async () => {
    const { svc, events, salesSupport } = setup();
    const res = await svc.handle(ssr({ agency: 'NOBODY', byUser: { id: 'x', name: 'Nobody Co', isAgency: true } }) as any);
    expect(res).toMatchObject({ ok: true, duplicate: false, status: 'unmatched', agencyId: null });
    expect(salesSupport.ingest.mock.calls[0][1].agency).toBeNull();
    expect(events.get('ssr:req-1')).toMatchObject({ status: 'unmatched' });
  });

  it('a failure to hand it over throws (the controller answers 500, Booking retries) and the event stays received', async () => {
    const { svc, events, salesSupport } = setup();
    salesSupport.ingest.mockRejectedValueOnce(new Error('db down'));
    await expect(svc.handle(ssr() as any)).rejects.toThrow('db down');
    expect(events.get('ssr:req-1')).toMatchObject({ status: 'received' });
    // the retry is processed, not treated as a duplicate
    const retry = await svc.handle(ssr() as any);
    expect(retry).toMatchObject({ status: 'processed' });
    expect(salesSupport.ingest).toHaveBeenCalledTimes(2);
  });

  it('a body with no usable requestId is stored as failed (200: retrying it can never help)', async () => {
    const { svc, events, salesSupport } = setup();
    const res = await svc.handle(ssr({ requestId: '' }) as any);
    expect(res).toMatchObject({ ok: true, status: 'failed' });
    expect(events.get('ssr:req-1')).toMatchObject({ status: 'failed' });
    expect(salesSupport.ingest).not.toHaveBeenCalled();
  });
});
