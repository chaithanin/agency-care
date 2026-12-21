import { createHmac } from 'crypto';
import {
  activityTotals, aggregateActivity, agencyKey, bangkokDate, bangkokMonth, bangkokMonthRange, bangkokRange, buildDecisionBody,
  classifyDelivery, closeFromIssuedQuotation, decisionEventId, discountRequestIdOf, decisionUrl, deliveryBackoffMs, isAgencyActivityType, isSaleTransition, monthlyCsv,
  parseDiscountRequest, roomCodeOf, signPayload, validateDecision, MAX_DELIVERY_ATTEMPTS,
  bangkokYesterday, changePct, dailySummaryMessage, dailySummaryRefId, valueMetricsByAgency, DAILY_SUMMARY_TOP,
  isAccountEventType, suspendedAccountsByAgency,
  type QuoteRow, type SaleRow,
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
    expect(lines[1]).toBe('"2026-12","","\'=HYPERLINK(""x"")","no","2","0","0","0","0","0","0","0","0","0","","","","","","",""');
  });
});

describe('daily summary (A-01..A-07)', () => {
  const agencies = new Map(Array.from({ length: 7 }, (_, i) => [`a${i}`, { code: `AG-00${i}`, name: `Agency ${i}` }]));
  const row = (i: number, logins: number, extra: Partial<Record<string, number>> = {}) => ({
    agencyId: `a${i}`, agencyRef: `AG-00${i}`, type: 'agency.login', count: logins,
    ...extra,
  });

  it('yesterday in Bangkok time, and a stable ref per day', () => {
    // 2026-12-21 00:30 Bangkok = 2026-12-20 17:30 UTC → yesterday is 2026-12-20
    expect(bangkokYesterday(new Date('2026-12-20T17:30:00Z'))).toBe('2026-12-20');
    expect(bangkokYesterday(new Date('2026-12-21T01:30:00Z'))).toBe('2026-12-20');
    expect(dailySummaryRefId('2026-12-20')).toBe('agency-daily:2026-12-20');
  });

  it('nothing to report → no message', () => {
    expect(dailySummaryMessage('2026-12-20', [], 0)).toBeNull();
  });

  it('totals in the title, top 5 agencies, "N more", and all pending requests', () => {
    const rows = aggregateActivity(
      [
        ...Array.from({ length: 7 }, (_, i) => row(i, 7 - i)),
        { agencyId: 'a0', agencyRef: 'AG-000', type: 'agency.quotation_issued', count: 3 },
        { agencyId: 'a1', agencyRef: 'AG-001', type: 'agency.discount_requested', count: 1 },
        { agencyId: 'a0', agencyRef: 'AG-000', type: 'booking.status_changed', count: 1 },
      ],
      [],
      agencies,
    );
    const msg = dailySummaryMessage('2026-12-20', rows, 4)!;
    expect(msg.title).toBe('Agency activity 2026-12-20: 7 agencies · 3 quotations · 1 discount request · 1 booking');
    const lines = msg.body.split('\n');
    expect(lines).toHaveLength(DAILY_SUMMARY_TOP + 2);
    expect(lines[0]).toBe('Agency 0: 7 logins, 3 quotations, 1 booking');
    expect(lines[5]).toBe('and 2 more agencies');
    expect(lines[6]).toBe('4 discount requests waiting for a decision');
    expect(msg.link).toBe('/agency-care/activity?from=2026-12-20&to=2026-12-20');
  });

  it('no activity but requests still waiting → reminds and links to the pending list', () => {
    const msg = dailySummaryMessage('2026-12-20', [], 1)!;
    expect(msg.title).toBe('Agency activity 2026-12-20: 0 agencies · 0 quotations · 0 discount requests · 0 bookings');
    expect(msg.body).toBe('No agency activity yesterday.\n1 discount request waiting for a decision');
    expect(msg.link).toBe('/agency-care/discount-requests?status=pending');
  });

  it('agencies with only discount-table rows (no events) are not listed as active', () => {
    const rows = aggregateActivity([], [{ agencyId: 'a1', agencyRef: 'AG-001', status: 'pending', count: 1 }], agencies);
    expect(dailySummaryMessage('2026-12-20', rows, 0)).toBeNull();
  });
});

describe('value metrics (B-01..B-09)', () => {
  const d = (s: string) => new Date(s);
  const quote = (over: Partial<QuoteRow>): QuoteRow => ({
    agencyId: 'a1', agencyRef: 'AG-001', quotationNo: 'Q1', project: 'Project LOVEIT', roomCode: 'A101',
    price: 3_000_000, discount: null, occurredAt: d('2026-12-05T03:00:00Z'), ...over,
  });
  const sale = (over: Partial<SaleRow>): SaleRow => ({
    agencyId: 'a1', agencyRef: 'AG-001', project: 'Project LOVEIT', roomCode: 'A101', occurredAt: d('2026-12-10T03:00:00Z'), ...over,
  });

  it('quotation value counts each quotation once, net of its discount', () => {
    const q = [quote({}), quote({}), quote({ quotationNo: 'Q2', roomCode: 'A102', price: 2_000_000, discount: 50_000 })];
    const { byAgency, totals } = valueMetricsByAgency({ quotesInMonth: q, quotesForMatch: q, sales: [], discounts: [] });
    expect(byAgency.get('id:a1')).toMatchObject({ quotationValue: 4_950_000, conversionPct: 0, bookingsFromQuotes: 0 });
    expect(totals.quotationValue).toBe(4_950_000);
  });

  it('a booking counts as from a quotation only for the same agency, same room, within 30 days before', () => {
    const inWindow = quote({ quotationNo: 'Q1', occurredAt: d('2026-11-15T03:00:00Z'), price: 3_000_000 });
    const latest = quote({ quotationNo: 'Q3', occurredAt: d('2026-12-08T03:00:00Z'), price: 3_000_000, discount: 30_000 });
    const tooOld = quote({ quotationNo: 'Q0', roomCode: 'B201', occurredAt: d('2026-10-01T03:00:00Z') });
    const otherAgency = quote({ agencyId: 'a2', agencyRef: 'AG-002', quotationNo: 'X1', roomCode: 'C301' });
    const after = quote({ quotationNo: 'Q9', roomCode: 'D401', occurredAt: d('2026-12-20T03:00:00Z') });
    const r = valueMetricsByAgency({
      quotesInMonth: [latest, otherAgency, after],
      quotesForMatch: [inWindow, latest, tooOld, otherAgency, after],
      sales: [
        sale({}), // A101 → latest quotation (Q3) wins
        sale({ roomCode: 'B201' }), // quotation older than 30 days
        sale({ roomCode: 'C301' }), // quoted by another agency
        sale({ roomCode: 'D401', occurredAt: d('2026-12-15T03:00:00Z') }), // quoted after the booking
        sale({ roomCode: 'a101', project: '' }), // case-insensitive room, project unknown → still matches
      ],
      discounts: [],
    });
    expect(r.byAgency.get('id:a1')).toMatchObject({ bookingsFromQuotes: 2, bookingValue: 5_940_000 });
    // 2 bookings from quotes ÷ 2 quotations issued by a1 in the month
    expect(r.byAgency.get('id:a1')!.conversionPct).toBe(100);
    expect(r.byAgency.get('id:a2')).toMatchObject({ bookingsFromQuotes: 0, conversionPct: 0 });
    expect(r.totals).toMatchObject({ bookingsFromQuotes: 2, conversionPct: 66.7 });
  });

  it('discounts: requested sums all, approved uses the adjusted figure, % only where the price is known', () => {
    const r = valueMetricsByAgency({
      quotesInMonth: [], quotesForMatch: [], sales: [],
      discounts: [
        { agencyId: 'a1', agencyRef: 'AG-001', status: 'approved', requestedDiscount: 30_000, approvedDiscount: 30_000, standardPrice: 3_000_000 },
        { agencyId: 'a1', agencyRef: 'AG-001', status: 'adjusted', requestedDiscount: 50_000, approvedDiscount: 20_000, standardPrice: 2_000_000 },
        { agencyId: 'a1', agencyRef: 'AG-001', status: 'rejected', requestedDiscount: 99_000, approvedDiscount: null, standardPrice: 1_000_000 },
        { agencyId: 'a1', agencyRef: 'AG-001', status: 'pending', requestedDiscount: 10_000, approvedDiscount: null, standardPrice: null },
        { agencyId: 'a1', agencyRef: 'AG-001', status: 'approved', requestedDiscount: 5_000, approvedDiscount: null, standardPrice: null },
      ],
    });
    expect(r.byAgency.get('id:a1')).toMatchObject({ requestedDiscount: 194_000, approvedDiscount: 55_000, avgDiscountPct: 1, conversionPct: null });
  });

  it('change vs last month', () => {
    expect(changePct(150, 100)).toBe(50);
    expect(changePct(2, 3)).toBe(-33.3);
    expect(changePct(5, 0)).toBeNull();
  });
});

describe('suspended Booking accounts (C-07, C-08)', () => {
  const ev = (type: string, uid: string, at: string, over: Record<string, unknown> = {}) => ({
    type, agencyId: 'a1', agencyRef: 'AG-001', occurredAt: new Date(at),
    payload: { byUser: { id: uid, name: uid.toUpperCase() }, by: { name: 'Boss' }, reason: type.endsWith('suspended') ? 'On hold' : null },
    ...over,
  });

  it('account events are not activity', () => {
    expect(isAccountEventType('agency.account_suspended')).toBe(true);
    expect(isAccountEventType('agency.login')).toBe(false);
    expect(isAgencyActivityType('agency.account_suspended')).toBe(false);
  });

  it('uses the latest event per account, whatever order they arrive in', () => {
    const map = suspendedAccountsByAgency([
      ev('agency.account_suspended', 'u1', '2026-12-01T00:00:00Z'),
      ev('agency.account_reactivated', 'u1', '2026-12-05T00:00:00Z'),
      ev('agency.account_suspended', 'u2', '2026-12-10T00:00:00Z'),
      ev('agency.account_reactivated', 'u3', '2026-12-02T00:00:00Z'),
      ev('agency.account_suspended', 'u3', '2026-12-20T00:00:00Z'),
      ev('agency.account_suspended', 'u4', '2026-12-20T00:00:00Z', { agencyId: null, agencyRef: 'Unknown Co' }),
      ev('agency.login', 'u5', '2026-12-20T00:00:00Z'),
    ]);
    expect(map.get('id:a1')!.map((a) => a.userId).sort()).toEqual(['u2', 'u3']);
    expect(map.get('id:a1')!.find((a) => a.userId === 'u2')).toMatchObject({ name: 'U2', reason: 'On hold', by: 'Boss', since: new Date('2026-12-10T00:00:00Z') });
    expect(map.get('ref:unknown co')).toHaveLength(1);
  });
});
