import { createHmac } from 'crypto';
import {
  activityTotals, aggregateActivity, agencyKey, bangkokDate, bangkokMonth, bangkokMonthRange, bangkokRange, buildDecisionBody,
  classifyDelivery, closeFromIssuedQuotation, decisionEventId, discountRequestIdOf, decisionUrl, deliveryBackoffMs, isAgencyActivityType, isSaleTransition, monthlyCsv,
  parseDiscountRequest, roomCodeOf, signPayload, validateDecision, MAX_DELIVERY_ATTEMPTS,
} from './agency-activity.rules';

describe('event types', () => {
  it('knows the five agency activity types and nothing else', () => {
    for (const t of ['agency.login', 'agency.pricelist_downloaded', 'agency.quotation_issued', 'agency.quotation_downloaded', 'agency.discount_requested']) {
      expect(isAgencyActivityType(t)).toBe(true);
    }
    for (const t of ['booking.status_changed', 'booking.ping', 'agency.unknown', '', null, 1]) expect(isAgencyActivityType(t)).toBe(false);
  });
  it('a booking is a move into Booked from another status', () => {
    expect(isSaleTransition('Available', 'Booked')).toBe(true);
    expect(isSaleTransition('Booked', 'Booked')).toBe(false);
    expect(isSaleTransition('Booked', 'Available')).toBe(false);
    expect(isSaleTransition('Available', 'Reserved')).toBe(false);
  });
  it('room may be a string (agency events) or { code } (status_changed)', () => {
    expect(roomCodeOf(' 927 ')).toBe('927');
    expect(roomCodeOf({ code: 'A-12' })).toBe('A-12');
    expect(roomCodeOf(null)).toBe('');
  });
});

describe('parseDiscountRequest', () => {
  const base = {
    id: 'evt1', type: 'agency.discount_requested', requestId: 'DR-1', quotationNo: 'Q-1', project: 'MARINA', room: '927',
    quota: 'FQ', price: 3500000, requestedDiscount: 100000, customerName: 'Somchai', agency: 'AG-001',
    byUser: { id: 'u', name: 'Agency One', isAgency: true },
  };
  it('maps the contract fields', () => {
    const r = parseDiscountRequest(base);
    expect(r).toEqual({
      ok: true,
      value: {
        requestId: 'DR-1', quotationNo: 'Q-1', project: 'MARINA', roomCode: '927', quota: 'FQ', standardPrice: 3500000,
        requestedDiscount: 100000, customerName: 'Somchai', agencyRef: 'AG-001', agencyUserName: 'Agency One',
      },
    });
  });
  it('accepts numeric strings', () => {
    const r = parseDiscountRequest({ ...base, price: '3500000', requestedDiscount: '5000.5' });
    expect(r.ok && r.value.requestedDiscount).toBe(5000.5);
    expect(r.ok && r.value.standardPrice).toBe(3500000);
  });
  it('rejects a missing requestId or a bad discount without throwing', () => {
    expect(parseDiscountRequest({ ...base, requestId: '' })).toEqual({ ok: false, error: 'missing requestId' });
    expect(parseDiscountRequest({ ...base, requestedDiscount: 'abc' }).ok).toBe(false);
    expect(parseDiscountRequest({ ...base, requestedDiscount: -1 }).ok).toBe(false);
    expect(parseDiscountRequest({ ...base, price: -5 }).ok).toBe(false);
  });
  it('a missing price — or Booking\'s 0 for "room not found" — is treated as unknown', () => {
    const r = parseDiscountRequest({ ...base, price: undefined });
    expect(r.ok && r.value.standardPrice).toBeNull();
    const z = parseDiscountRequest({ ...base, price: 0 });
    expect(z.ok && z.value.standardPrice).toBeNull();
  });
  it('keeps Booking\'s "No. " quotation prefix and ignores unknown extra fields', () => {
    const r = parseDiscountRequest({ ...base, quotationNo: 'No. LV0019122612', somethingNew: true } as any);
    expect(r.ok && r.value.quotationNo).toBe('No. LV0019122612');
  });
  it('only takes the user name when the sender is an agency user', () => {
    const r = parseDiscountRequest({ ...base, byUser: { id: 'x', name: 'Staff', isAgency: false } });
    expect(r.ok && r.value.agencyUserName).toBeNull();
  });
});

describe('validateDecision (AC-03)', () => {
  const pending = { status: 'pending', requestedDiscount: 100000, standardPrice: 3500000 };

  it('approve = the requested amount', () => {
    expect(validateDecision(pending, { decision: 'approved' })).toEqual({ ok: true, value: { status: 'approved', approvedDiscount: 100000, reason: null } });
  });
  it('reject needs a reason', () => {
    expect(validateDecision(pending, { decision: 'rejected' })).toEqual({ ok: false, error: 'reason is required when rejecting' });
    expect(validateDecision(pending, { decision: 'rejected', reason: '   ' }).ok).toBe(false);
    expect(validateDecision(pending, { decision: 'rejected', reason: ' Over budget ' })).toEqual({ ok: true, value: { status: 'rejected', approvedDiscount: null, reason: 'Over budget' } });
  });
  it('adjust: a whole number within Booking\'s 1..100,000 and not above the standard price — may exceed the request', () => {
    expect(validateDecision(pending, { decision: 'adjusted', approvedDiscount: 1 }).ok).toBe(true);
    expect(validateDecision(pending, { decision: 'adjusted', approvedDiscount: 100000 }).ok).toBe(true);
    expect(validateDecision({ ...pending, requestedDiscount: 30000 }, { decision: 'adjusted', approvedDiscount: 50000 }).ok).toBe(true);
    expect(validateDecision(pending, { decision: 'adjusted', approvedDiscount: 0 }).ok).toBe(false);
    expect(validateDecision(pending, { decision: 'adjusted', approvedDiscount: 100001 }).ok).toBe(false);
    expect(validateDecision(pending, { decision: 'adjusted', approvedDiscount: 500.5 }).ok).toBe(false);
    expect(validateDecision({ ...pending, standardPrice: 50000 }, { decision: 'adjusted', approvedDiscount: 50001 }).ok).toBe(false);
    expect(validateDecision(pending, { decision: 'adjusted', approvedDiscount: -1 }).ok).toBe(false);
    expect(validateDecision(pending, { decision: 'adjusted' }).ok).toBe(false);
    expect(validateDecision(pending, { decision: 'adjusted', approvedDiscount: 'x' }).ok).toBe(false);
    expect(validateDecision(pending, { decision: 'adjusted', approvedDiscount: '80000' })).toEqual({ ok: true, value: { status: 'adjusted', approvedDiscount: 80000, reason: null } });
  });
  it('adjust without a known standard price only checks Booking\'s limits', () => {
    expect(validateDecision({ ...pending, standardPrice: null }, { decision: 'adjusted', approvedDiscount: 99999 }).ok).toBe(true);
  });
  it('an unknown decision is a bad request', () => {
    expect(validateDecision(pending, { decision: 'maybe' }).ok).toBe(false);
    expect(validateDecision(pending, {}).ok).toBe(false);
  });
  it('a decided request cannot be decided again (conflict)', () => {
    expect(validateDecision({ ...pending, status: 'approved' }, { decision: 'rejected', reason: 'x' })).toEqual({ ok: false, conflict: true, error: 'request is already approved' });
  });
  it('caps the reason length', () => {
    expect(validateDecision(pending, { decision: 'rejected', reason: 'x'.repeat(1001) }).ok).toBe(false);
  });
});

describe('outbound decision to Booking', () => {
  const decidedAt = new Date('2026-12-19T03:00:00.000Z');
  it('decision id is stable per request', () => {
    expect(decisionEventId('DR-1')).toBe('decision:DR-1');
    expect(decisionEventId('DR-1')).toBe(decisionEventId('DR-1'));
  });
  it('body follows the contract — approvedDiscount only when adjusted, reason only when given', () => {
    const common = { decisionEventId: 'decision:DR-1', requestId: 'DR-1', decidedById: 'u1', decidedByName: 'Nok', decidedAt };
    expect(buildDecisionBody({ ...common, status: 'adjusted', approvedDiscount: 80000, reason: null })).toEqual({
      id: 'decision:DR-1', requestId: 'DR-1', decision: 'adjusted', approvedDiscount: 80000,
      decidedBy: { id: 'u1', name: 'Nok' }, decidedAt: '2026-12-19T03:00:00.000Z',
    });
    expect(buildDecisionBody({ ...common, status: 'approved', approvedDiscount: 100000, reason: null })).toEqual({
      id: 'decision:DR-1', requestId: 'DR-1', decision: 'approved',
      decidedBy: { id: 'u1', name: 'Nok' }, decidedAt: '2026-12-19T03:00:00.000Z',
    });
    expect(buildDecisionBody({ ...common, status: 'rejected', approvedDiscount: null, reason: 'Over budget' })).toEqual({
      id: 'decision:DR-1', requestId: 'DR-1', decision: 'rejected', reason: 'Over budget',
      decidedBy: { id: 'u1', name: 'Nok' }, decidedAt: '2026-12-19T03:00:00.000Z',
    });
  });
  it('signs exactly like the inbound webhook: v1=<hex HMAC-SHA256(secret, "<ts>.<raw body>")>', () => {
    const body = '{"id":"decision:DR-1"}';
    const { timestamp, signature } = signPayload('s3cret', body, 1789012345_678);
    expect(timestamp).toBe('1789012345');
    const expected = createHmac('sha256', 's3cret').update(`1789012345.${body}`).digest('hex');
    expect(signature).toBe(`v1=${expected}`);
  });
  it('builds the endpoint URL from BOOKING_BASE_URL with or without a trailing slash', () => {
    expect(decisionUrl('https://booking.chaithanin.com/')).toBe('https://booking.chaithanin.com/api/integrations/agency-care/discount-decisions');
    expect(decisionUrl(' https://b.example ')).toBe('https://b.example/api/integrations/agency-care/discount-decisions');
  });
  it('classifies Booking answers', () => {
    expect(classifyDelivery(200).status).toBe('delivered');
    expect(classifyDelivery(204).status).toBe('delivered');
    expect(classifyDelivery(404, 'REQUEST_NOT_FOUND').status).toBe('dead_letter');
    // decided on Booking's own approval screen first: stop, and say so — not a delivery failure
    expect(classifyDelivery(409, 'REQUEST_NOT_PENDING').status).toBe('decided_in_booking');
    expect(classifyDelivery(409).status).toBe('decided_in_booking');
    expect(classifyDelivery(409, 'EVENT_ID_REUSED').status).toBe('dead_letter');
    expect(classifyDelivery(503).status).toBe('retry');
    expect(classifyDelivery(500).status).toBe('retry');
    expect(classifyDelivery(429).status).toBe('retry'); // Booking rate-limits repeated bad signatures
    expect(classifyDelivery(400).status).toBe('dead_letter');
    expect(classifyDelivery(401).status).toBe('dead_letter');
    expect(classifyDelivery(null, null, 'ECONNREFUSED')).toEqual({ status: 'retry', note: 'ECONNREFUSED' });
  });
  it('a quotation issued from a request closes a still-pending request on our side', () => {
    expect(closeFromIssuedQuotation({ status: 'pending', requestedDiscount: 30000 }, { quotationNo: 'No. 1', discount: 30000 }))
      .toEqual({ usedQuotationNo: 'No. 1', close: { status: 'approved', approvedDiscount: 30000 } });
    expect(closeFromIssuedQuotation({ status: 'pending', requestedDiscount: 30000 }, { quotationNo: 'No. 1', discount: 20000 }))
      .toEqual({ usedQuotationNo: 'No. 1', close: { status: 'adjusted', approvedDiscount: 20000 } });
    expect(closeFromIssuedQuotation({ status: 'adjusted', requestedDiscount: 30000 }, { quotationNo: 'No. 1', discount: 20000 }))
      .toEqual({ usedQuotationNo: 'No. 1' });
    expect(discountRequestIdOf({ id: 'x', type: 'agency.quotation_issued', discountRequestId: null })).toBeNull();
    expect(discountRequestIdOf({ id: 'x', type: 'agency.quotation_issued', discountRequestId: 'QT-1' })).toBe('QT-1');
  });
  it('backs off 1, 2, 4 … minutes, capped at an hour', () => {
    expect(deliveryBackoffMs(1)).toBe(60_000);
    expect(deliveryBackoffMs(2)).toBe(120_000);
    expect(deliveryBackoffMs(3)).toBe(240_000);
    expect(deliveryBackoffMs(MAX_DELIVERY_ATTEMPTS)).toBe(3_600_000);
  });
});

describe('Asia/Bangkok date boundaries', () => {
  it('today in Bangkok flips at 17:00 UTC', () => {
    expect(bangkokDate(new Date('2026-12-19T16:59:59.999Z'))).toBe('2026-12-19');
    expect(bangkokDate(new Date('2026-12-19T17:00:00.000Z'))).toBe('2026-12-20');
    expect(bangkokMonth(new Date('2026-12-31T17:00:00.000Z'))).toBe('2027-01');
  });
  it('a Bangkok day is [prev day 17:00Z, day 17:00Z)', () => {
    const r = bangkokRange('2026-12-19');
    expect(r).toEqual({ ok: true, start: new Date('2026-12-18T17:00:00.000Z'), end: new Date('2026-12-19T17:00:00.000Z'), days: 1 });
  });
  it('a range is inclusive of both days', () => {
    const r = bangkokRange('2026-12-01', '2026-12-31');
    expect(r.ok && r.days).toBe(31);
    expect(r.ok && r.end.toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });
  it('rejects bad or reversed dates', () => {
    expect(bangkokRange('2026-02-30').ok).toBe(false);
    expect(bangkokRange('19/12/2026').ok).toBe(false);
    expect(bangkokRange('2026-12-19', '2026-12-18').ok).toBe(false);
  });
  it('a Bangkok month, including the year change', () => {
    expect(bangkokMonthRange('2026-12')).toEqual({ ok: true, start: new Date('2026-11-30T17:00:00.000Z'), end: new Date('2026-12-31T17:00:00.000Z') });
    expect(bangkokMonthRange('2026-02')).toEqual({ ok: true, start: new Date('2026-01-31T17:00:00.000Z'), end: new Date('2026-02-28T17:00:00.000Z') });
    expect(bangkokMonthRange('2026-13').ok).toBe(false);
    expect(bangkokMonthRange('2026-1').ok).toBe(false);
  });
});

describe('aggregateActivity (AC-04, AC-07)', () => {
  const agencies = new Map([['a1', { code: 'AG-001', name: 'Alpha' }], ['a2', { code: 'AG-002', name: 'Beta' }]]);
  const t = (s: string) => new Date(s);

  it('sums per agency, merges refs of the same matched agency, keeps unmatched refs apart', () => {
    const rows = aggregateActivity(
      [
        { agencyId: 'a1', agencyRef: 'AG-001', type: 'agency.login', count: 2, first: t('2026-12-19T02:00:00Z'), last: t('2026-12-19T05:00:00Z') },
        { agencyId: 'a1', agencyRef: 'Alpha', type: 'agency.login', count: 1, first: t('2026-12-19T01:00:00Z'), last: t('2026-12-19T03:00:00Z') },
        { agencyId: 'a1', agencyRef: 'AG-001', type: 'agency.quotation_issued', count: 3, first: null, last: t('2026-12-19T06:00:00Z') },
        { agencyId: 'a1', agencyRef: 'AG-001', type: 'agency.discount_requested', count: 1 },
        { agencyId: 'a1', agencyRef: 'AG-001', type: 'booking.status_changed', count: 1, last: t('2026-12-19T07:00:00Z') },
        { agencyId: 'a2', agencyRef: 'AG-002', type: 'agency.pricelist_downloaded', count: 4 },
        { agencyId: null, agencyRef: 'New Agency', type: 'agency.login', count: 1 },
        { agencyId: null, agencyRef: 'new agency ', type: 'agency.quotation_downloaded', count: 2 },
        { agencyId: 'a2', agencyRef: 'AG-002', type: 'something.else', count: 99 },
      ],
      [
        { agencyId: 'a1', agencyRef: 'AG-001', status: 'approved', count: 1 },
        { agencyId: 'a1', agencyRef: 'AG-001', status: 'pending', count: 2 },
        { agencyId: 'a2', agencyRef: 'AG-002', status: 'rejected', count: 1 },
        { agencyId: 'a2', agencyRef: 'AG-002', status: 'weird', count: 5 },
      ],
      agencies,
    );
    expect(rows.map((r) => r.key)).toEqual(['id:a1', 'id:a2', 'ref:new agency']);
    const [alpha, beta, unmatched] = rows;
    expect(alpha).toMatchObject({
      agencyCode: 'AG-001', agencyName: 'Alpha', matched: true, logins: 3, quotationsIssued: 3, discountRequests: 1, bookings: 1,
      firstLoginAt: t('2026-12-19T01:00:00Z'), lastLoginAt: t('2026-12-19T05:00:00Z'), lastActivityAt: t('2026-12-19T07:00:00Z'),
      discount: { pending: 2, approved: 1, adjusted: 0, rejected: 0 },
    });
    expect(beta).toMatchObject({ priceListDownloads: 4, discount: { pending: 0, approved: 0, adjusted: 0, rejected: 1 } });
    expect(unmatched).toMatchObject({ agencyId: null, matched: false, agencyName: 'New Agency', logins: 1, quotationsDownloaded: 2 });

    const totals = activityTotals(rows);
    expect(totals).toMatchObject({ agencies: 3, logins: 4, priceListDownloads: 4, quotationsIssued: 3, quotationsDownloaded: 2, discountRequests: 1, bookings: 1 });
    expect(totals.discount).toEqual({ pending: 2, approved: 1, adjusted: 0, rejected: 1 });
  });

  it('an agency with only discount rows still shows up', () => {
    const rows = aggregateActivity([], [{ agencyId: 'a2', agencyRef: 'AG-002', status: 'adjusted', count: 1 }], agencies);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agencyName: 'Beta', discount: { adjusted: 1 } });
  });

  it('agency key', () => {
    expect(agencyKey('a1', 'x')).toBe('id:a1');
    expect(agencyKey(null, ' Foo ')).toBe('ref:foo');
    expect(agencyKey(null, null)).toBe('ref:-');
  });
});

describe('monthlyCsv', () => {
  it('has a BOM, a header, one line per agency, and neutralises formula-looking names', () => {
    const rows = aggregateActivity(
      [{ agencyId: null, agencyRef: '=HYPERLINK("x")', type: 'agency.login', count: 2 }],
      [],
      new Map(),
    );
    const csv = monthlyCsv('2026-12', rows);
    expect(csv.startsWith('\uFEFF"Month","Agency Code","Agency"')).toBe(true);
    const lines = csv.replace('\uFEFF', '').trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('"2026-12","","\'=HYPERLINK(""x"")","no","2","0","0","0","0","0","0","0","0","0"');
  });
});
