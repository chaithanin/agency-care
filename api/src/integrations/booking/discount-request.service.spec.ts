/**
 * Discount requests (AC-01..03) and the outbound decision queue, with the database mocked.
 */
import { createHmac } from 'crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { DiscountRequestService } from './discount-request.service';
import { DiscountDecisionOutboxService } from './discount-decision-outbox.service';

type Row = Record<string, any>;

function makePrisma(initial: Row[] = []) {
  const rows = new Map<string, Row>(initial.map((r) => [r.id, { ...r }]));
  const audit: Row[] = [];
  const matches = (r: Row, where: Row) => Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && 'in' in v) return (v.in as unknown[]).includes(r[k]);
    if (v && typeof v === 'object' && 'lte' in v) return r[k] != null && r[k] <= v.lte;
    return r[k] === v;
  });
  const table = {
    findUnique: jest.fn(async ({ where }: any) => {
      if (where.id) return rows.get(where.id) ?? null;
      return [...rows.values()].find((r) => r.requestId === where.requestId) ?? null;
    }),
    findUniqueOrThrow: jest.fn(async ({ where }: any) => rows.get(where.id)),
    create: jest.fn(async ({ data }: any) => {
      const row = { id: `dr${rows.size + 1}`, status: 'pending', deliveryStatus: 'none', deliveryAttempts: 0, agencyId: null, ...data };
      rows.set(row.id, row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const row = { ...rows.get(where.id), ...data };
      rows.set(where.id, row);
      return row;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      let count = 0;
      for (const r of rows.values()) if (matches(r, where)) { Object.assign(r, data); count++; }
      return { count };
    }),
  };
  const prisma: any = {
    agencyDiscountRequest: table,
    auditLog: { create: jest.fn(async ({ data }: any) => { audit.push(data); return data; }) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u-admin' }, { id: 'u-support' }]) },
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
  };
  return { prisma, rows, audit };
}

const pendingRow = (over: Row = {}) => ({
  id: 'dr1', requestId: 'DR-1', eventId: 'evt-1', status: 'pending', requestedDiscount: 30000, standardPrice: 3500000,
  deliveryStatus: 'none', deliveryAttempts: 0, decisionEventId: null, usedQuotationNo: null, ...over,
});

const config = (values: Record<string, string>) => ({ get: (k: string) => values[k] }) as any;

function makeService(initial: Row[], cfg: Record<string, string> = {}) {
  const { prisma, rows, audit } = makePrisma(initial);
  const delivery = new DiscountDecisionOutboxService(prisma, config(cfg));
  jest.spyOn(delivery, 'deliver').mockResolvedValue('delivered');
  const outbox = { emit: jest.fn().mockResolvedValue(2) };
  const realtime = { emitChange: jest.fn() };
  const svc = new DiscountRequestService(prisma, realtime as any, outbox as any, delivery);
  return { svc, prisma, rows, audit, delivery, outbox, realtime };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('ingest (AC-01)', () => {
  const input = {
    requestId: 'QT-20261219-0001', quotationNo: 'No. LV0019122612', project: 'Project LOVEIT', roomCode: 'A1203', quota: 'FQ', standardPrice: 3500000,
    requestedDiscount: 30000, customerName: 'John Smith', agencyRef: 'AG-0123', agencyUserName: 'Agency A',
  };
  const ctx = { eventId: 'qreq:QT-20261219-0001', occurredAt: new Date('2026-12-19T03:05:00Z'), agencyId: 'a1', agencyName: 'Alpha' };

  it('creates the request, audits it and notifies approvers live (in-app + toast)', async () => {
    const { svc, rows, audit, outbox, realtime } = makeService([]);
    const res = await svc.ingest(input, ctx);
    await flush();
    expect(res.created).toBe(true);
    const row = rows.get(res.id)!;
    expect(row).toMatchObject({ requestId: 'QT-20261219-0001', eventId: ctx.eventId, agencyId: 'a1', project: 'Project LOVEIT', roomCode: 'A1203', requestedAt: ctx.occurredAt });
    expect(Number(row.requestedDiscount)).toBe(30000);
    expect(audit[0]).toMatchObject({ action: 'create', entity: 'agency_discount_request', entityId: res.id });
    expect(realtime.emitChange).toHaveBeenCalledWith('agency-discount-requests');
    expect(outbox.emit).toHaveBeenCalledWith('agency_discount_requested', ['u-admin', 'u-support'], expect.objectContaining({
      refId: 'QT-20261219-0001', live: true, link: '/agency-care/discount-requests?status=pending', title: 'Discount request · Alpha',
    }));
  });

  it('is idempotent by requestId: a resend under a new event id neither duplicates nor re-notifies', async () => {
    const { svc, outbox, prisma } = makeService([]);
    const first = await svc.ingest(input, ctx);
    await flush();
    const second = await svc.ingest(input, { ...ctx, eventId: 'evt-other' });
    await flush();
    expect(second).toEqual({ created: false, id: first.id });
    expect(prisma.agencyDiscountRequest.create).toHaveBeenCalledTimes(1);
    expect(outbox.emit).toHaveBeenCalledTimes(1);
  });

  it('a resend after the agency got matched fills in the agency', async () => {
    const { svc, rows } = makeService([pendingRow({ requestId: 'QT-20261219-0001', agencyId: null })]);
    await svc.ingest(input, ctx);
    expect(rows.get('dr1')!.agencyId).toBe('a1');
  });
});

describe('decide (AC-03)', () => {
  const actor = { id: 'u1', name: 'Nok', role: 'admin' };

  it('approve: records the decision, queues delivery, audits, does not wait for Booking', async () => {
    const { svc, rows, audit, delivery } = makeService([pendingRow()], { BOOKING_BASE_URL: 'https://booking.example', BOOKING_WEBHOOK_SECRET: 's' });
    const res = await svc.decide('dr1', { decision: 'approved' }, actor);
    expect(res).toMatchObject({ status: 'approved', decidedById: 'u1', decidedByName: 'Nok', decisionEventId: 'decision:DR-1', deliveryStatus: 'pending' });
    expect(Number(rows.get('dr1')!.approvedDiscount)).toBe(30000);
    expect(audit[0]).toMatchObject({ userId: 'u1', action: 'approve', entity: 'agency_discount_request', entityId: 'dr1' });
    expect(audit[0].metadata).toMatchObject({ decision: 'approved', before: { status: 'pending' }, after: { status: 'approved', approvedDiscount: 30000 } });
    expect(delivery.deliver).toHaveBeenCalledWith('dr1');
  });

  it('reject without a reason is a 400; with a reason it is stored', async () => {
    const { svc, rows } = makeService([pendingRow()]);
    await expect(svc.decide('dr1', { decision: 'rejected' }, actor)).rejects.toBeInstanceOf(BadRequestException);
    await svc.decide('dr1', { decision: 'rejected', reason: 'Over budget' }, actor);
    expect(rows.get('dr1')).toMatchObject({ status: 'rejected', decisionReason: 'Over budget', approvedDiscount: null });
  });

  it('adjust outside Booking limits is a 400', async () => {
    const { svc } = makeService([pendingRow()]);
    await expect(svc.decide('dr1', { decision: 'adjusted', approvedDiscount: 150000 }, actor)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.decide('dr1', { decision: 'adjusted', approvedDiscount: 0 }, actor)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a decided request is a 409', async () => {
    const { svc } = makeService([pendingRow({ status: 'approved' })]);
    await expect(svc.decide('dr1', { decision: 'adjusted', approvedDiscount: 1 }, actor)).rejects.toBeInstanceOf(ConflictException);
  });

  it('two approvers at once: the second loses with a 409 and nothing is overwritten', async () => {
    const { svc, prisma, rows } = makeService([pendingRow()]);
    prisma.agencyDiscountRequest.findUnique.mockResolvedValueOnce(pendingRow()); // read while still pending…
    rows.get('dr1')!.status = 'rejected'; // …but the first approver already decided
    await expect(svc.decide('dr1', { decision: 'approved' }, actor)).rejects.toBeInstanceOf(ConflictException);
    expect(rows.get('dr1')!.status).toBe('rejected');
  });

  it('without BOOKING_BASE_URL the decision is saved but marked not delivered', async () => {
    const { svc, rows, delivery } = makeService([pendingRow()], { BOOKING_WEBHOOK_SECRET: 's' });
    await svc.decide('dr1', { decision: 'adjusted', approvedDiscount: 20000, reason: 'Max we can do' }, actor);
    expect(rows.get('dr1')).toMatchObject({ status: 'adjusted', deliveryStatus: 'not_configured', deliveryNextAt: null });
    expect(Number(rows.get('dr1')!.approvedDiscount)).toBe(20000);
    expect(delivery.deliver).not.toHaveBeenCalled();
  });
});

describe('quotation issued from a request (decided in Booking)', () => {
  it('closes a still-pending request, records the quotation, sends nothing back', async () => {
    const { svc, rows, audit, delivery } = makeService([pendingRow()], { BOOKING_BASE_URL: 'https://b', BOOKING_WEBHOOK_SECRET: 's' });
    const res = await svc.markUsedByQuotation('DR-1', { eventId: 'quo:No. 1', quotationNo: 'No. 1', discount: 20000 });
    expect(res).toEqual({ found: true, closed: true });
    expect(rows.get('dr1')).toMatchObject({ status: 'adjusted', usedQuotationNo: 'No. 1', deliveryStatus: 'decided_in_booking' });
    expect(Number(rows.get('dr1')!.approvedDiscount)).toBe(20000);
    expect(audit[0]).toMatchObject({ entity: 'agency_discount_request', entityId: 'dr1' });
    expect(delivery.deliver).not.toHaveBeenCalled();
  });
  it('an already-decided request only gets the quotation number', async () => {
    const { svc, rows } = makeService([pendingRow({ status: 'approved', approvedDiscount: 30000, deliveryStatus: 'delivered' })]);
    expect(await svc.markUsedByQuotation('DR-1', { eventId: 'q', quotationNo: 'No. 2', discount: 30000 })).toEqual({ found: true, closed: false });
    expect(rows.get('dr1')).toMatchObject({ status: 'approved', usedQuotationNo: 'No. 2', deliveryStatus: 'delivered' });
  });
  it('an unknown request id is ignored', async () => {
    const { svc } = makeService([]);
    expect(await svc.markUsedByQuotation('nope', { eventId: 'q', quotationNo: 'No. 3', discount: 1 })).toEqual({ found: false });
  });
});

describe('decision delivery to Booking', () => {
  const decided = (over: Row = {}) => pendingRow({
    status: 'adjusted', approvedDiscount: 20000, decisionReason: 'Max', decidedById: 'u1', decidedByName: 'Nok',
    decidedAt: new Date('2026-12-19T04:00:00Z'), decisionEventId: 'decision:DR-1', deliveryStatus: 'pending',
    deliveryNextAt: new Date(0), ...over,
  });
  const cfg = { BOOKING_BASE_URL: 'https://booking.example/', BOOKING_WEBHOOK_SECRET: 'shh' };
  const reply = (status: number, body: unknown = {}) => ({ status, json: async () => body });
  let fetchMock: jest.Mock;
  beforeEach(() => {
    fetchMock = jest.fn();
    (global as any).fetch = fetchMock;
  });

  it('POSTs the signed contract body with the X-AgencyCare-* headers', async () => {
    const { prisma, rows } = makePrisma([decided()]);
    fetchMock.mockResolvedValue(reply(200, { ok: true }));
    const out = new DiscountDecisionOutboxService(prisma, config(cfg));
    expect(await out.deliver('dr1')).toBe('delivered');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://booking.example/api/integrations/agency-care/discount-decisions');
    expect(JSON.parse(init.body)).toEqual({
      id: 'decision:DR-1', requestId: 'DR-1', decision: 'adjusted', approvedDiscount: 20000, reason: 'Max',
      decidedBy: { id: 'u1', name: 'Nok' }, decidedAt: '2026-12-19T04:00:00.000Z',
    });
    const ts = init.headers['X-AgencyCare-Timestamp'];
    expect(init.headers['X-AgencyCare-Event-Id']).toBe('decision:DR-1');
    expect(init.headers['X-AgencyCare-Signature']).toBe(`v1=${createHmac('sha256', 'shh').update(`${ts}.${init.body}`).digest('hex')}`);
    expect(rows.get('dr1')).toMatchObject({ deliveryStatus: 'delivered', deliveryAttempts: 1, deliveryNextAt: null });
  });

  it('409 REQUEST_NOT_PENDING → decided_in_booking, no more retries', async () => {
    const { prisma, rows } = makePrisma([decided({ deliveryAttempts: 2, deliveryStatus: 'failed' })]);
    fetchMock.mockResolvedValue(reply(409, { error: 'not pending', code: 'REQUEST_NOT_PENDING', status: 'approved' }));
    expect(await new DiscountDecisionOutboxService(prisma, config(cfg)).deliver('dr1')).toBe('decided_in_booking');
    expect(rows.get('dr1')).toMatchObject({ deliveryStatus: 'decided_in_booking', deliveryNextAt: null });
  });

  it('409 EVENT_ID_REUSED and 404 → dead_letter', async () => {
    const a = makePrisma([decided()]);
    fetchMock.mockResolvedValueOnce(reply(409, { code: 'EVENT_ID_REUSED' }));
    expect(await new DiscountDecisionOutboxService(a.prisma, config(cfg)).deliver('dr1')).toBe('dead_letter');
    const b = makePrisma([decided()]);
    fetchMock.mockResolvedValueOnce(reply(404, { code: 'REQUEST_NOT_FOUND' }));
    await new DiscountDecisionOutboxService(b.prisma, config(cfg)).deliver('dr1');
    expect(b.rows.get('dr1')).toMatchObject({ deliveryStatus: 'dead_letter', deliveryNextAt: null });
  });

  it('503 and 429 → failed with a backoff', async () => {
    for (const status of [503, 429]) {
      const a = makePrisma([decided()]);
      fetchMock.mockResolvedValueOnce(reply(status, { retryAfterSec: 30 }));
      await new DiscountDecisionOutboxService(a.prisma, config(cfg)).deliver('dr1');
      expect(a.rows.get('dr1')).toMatchObject({ deliveryStatus: 'failed', deliveryAttempts: 1, deliveryError: `HTTP ${status}` });
      expect(a.rows.get('dr1')!.deliveryNextAt.getTime()).toBeGreaterThan(Date.now());
    }
  });

  it('network errors retry until the attempt limit, then dead_letter', async () => {
    const { prisma, rows } = makePrisma([decided({ deliveryStatus: 'failed', deliveryAttempts: 9 })]);
    fetchMock.mockRejectedValue(new Error('ECONNRESET'));
    await new DiscountDecisionOutboxService(prisma, config(cfg)).deliver('dr1');
    expect(rows.get('dr1')).toMatchObject({ deliveryStatus: 'dead_letter', deliveryAttempts: 10, deliveryError: 'ECONNRESET' });
  });

  it('does nothing when not configured, or when the row is not due / already handled', async () => {
    const a = makePrisma([decided()]);
    expect(await new DiscountDecisionOutboxService(a.prisma, config({})).deliver('dr1')).toBe('not_configured');
    const b = makePrisma([decided({ deliveryStatus: 'delivered' })]);
    expect(await new DiscountDecisionOutboxService(b.prisma, config(cfg)).deliver('dr1')).toBe('skipped');
    const c = makePrisma([decided({ deliveryNextAt: new Date(Date.now() + 60_000) })]);
    expect(await new DiscountDecisionOutboxService(c.prisma, config(cfg)).deliver('dr1')).toBe('skipped');
    const d = makePrisma([decided({ deliveryStatus: 'decided_in_booking' })]);
    expect(await new DiscountDecisionOutboxService(d.prisma, config(cfg)).deliver('dr1')).toBe('skipped');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
