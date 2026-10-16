/**
 * Holding reports, phase 5 (spec section 11).
 *
 * These six figures get reported upward, so the tests are mostly about DEFINITIONS. Where the spec
 * names a figure without defining it — "successful closings", "customer responses", "conversion
 * rate", "refund processing time" — the definition taken is stated here in words, so a disagreement
 * is a conversation about a sentence rather than an argument about a number.
 *
 * The three traps these guard:
 *   1. dividing by zero — a seller with no holdings has NO conversion rate, not 0%;
 *   2. counting one thing twice — a holding belongs to one row per report, never two;
 *   3. counting what is not there — an expired holding is not on hold, and an approved refund that
 *      has not been paid is money owed, not money refunded.
 */
import {
  REPORT_NAMES, agencyReport, closerPerformance, customerResponses, expiryReport, isReportName,
  overview, rate, refundReport, sellerPerformance, type ReportHolding,
} from '../../src/holding/reports.rules';
import { expiryOf } from '../../src/holding/holding.rules';

const NOW = new Date('2026-10-15T09:00:00Z');
const TODAY = '2026-10-15';

const holding = (over: Partial<ReportHolding> & { days?: number; start?: string } = {}): ReportHolding => ({
  id: over.id ?? 'h1',
  holdingNo: over.holdingNo ?? 'HU-1',
  project: over.project ?? 'Riverside',
  building: over.building ?? null,
  room: over.room ?? 'A-101',
  status: over.status ?? 'active',
  expiresAt: over.expiresAt === undefined ? expiryOf(over.start ?? '2026-10-12', over.days ?? 7) : over.expiresAt,
  holdingAmount: over.holdingAmount === undefined ? 100_000 : over.holdingAmount,
  refundable: over.refundable ?? true,
  sellerId: over.sellerId === undefined ? 'e-sell' : over.sellerId,
  closerId: over.closerId === undefined ? 'e-close' : over.closerId,
  managerId: over.managerId ?? 'e-mgr',
  agencyId: over.agencyId === undefined ? 'ag-1' : over.agencyId,
  agentName: over.agentName ?? 'Agent A',
  followUps: over.followUps ?? [],
  refunds: over.refunds ?? [],
});

const fu = (dueDay: string, result?: string | null, probability?: number | null) =>
  ({ kind: 'closing', dueDay, result: result ?? null, probability: probability ?? null });

const refund = (over: Partial<ReportHolding['refunds'][number]> = {}) => ({
  status: over.status ?? 'requested',
  requestedAt: over.requestedAt ?? new Date('2026-10-10T09:00:00Z'),
  requestedAmount: over.requestedAmount ?? 100_000,
  approvedAmount: over.approvedAmount ?? null,
  paidAt: over.paidAt ?? null,
  resolution: over.resolution ?? null,
  refundableAtRequest: over.refundableAtRequest ?? true,
});

describe('a rate is null when there is nothing to divide by', () => {
  it('not 0%, because those mean different things in a league table', () => {
    expect(rate(0, 0)).toBeNull();
    expect(rate(5, 0)).toBeNull();
  });

  it('and it keeps one decimal, so 3/10 and 1/3 are not both "33%"', () => {
    expect(rate(3, 10)).toBe(30);
    expect(rate(1, 3)).toBe(33.3);
  });

  it('a seller with holdings but no closings has 0, which is a real answer', () => {
    const rows = sellerPerformance([holding()], NOW, TODAY);
    expect(rows[0].conversionRate).toBe(0);
  });

  it('a seller with no holdings is not in the report at all', () => {
    const rows = sellerPerformance([holding({ sellerId: null })], NOW, TODAY);
    expect(rows).toEqual([]);
  });
});

describe('1. the overview groups, and the groups add up to the list', () => {
  const rows = [
    holding({ id: 'a', project: 'Riverside', sellerId: 'e1' }),
    holding({ id: 'b', project: 'Riverside', sellerId: 'e2', status: 'closed' }),
    holding({ id: 'c', project: 'Parkview', sellerId: 'e1', status: 'cancelled' }),
  ];

  it('counts each holding once per group', () => {
    const g = overview(rows, 'project', NOW);
    expect(g.map((x) => [x.label, x.holdings])).toEqual([['Riverside', 2], ['Parkview', 1]]);
    expect(g.reduce((n, x) => n + x.holdings, 0)).toBe(rows.length);
  });

  it('only live holdings carry money into the group total', () => {
    const g = overview(rows, 'project', NOW);
    const riverside = g.find((x) => x.label === 'Riverside')!;
    expect(riverside.live).toBe(1);        // the closed one is not live
    expect(riverside.amount).toBe(100_000);
  });

  it('gives an unassigned holding its own labelled row rather than dropping it', () => {
    const g = overview([holding({ sellerId: null })], 'seller', NOW);
    expect(g[0].label).toBe('(unassigned)');
    expect(g[0].holdings).toBe(1);
  });

  it('a direct holding with no agency is labelled, not lost', () => {
    const g = overview([holding({ agencyId: null })], 'agency', NOW);
    expect(g[0].label).toBe('(direct)');
  });

  it('groups by room as project + room, so two A-101s do not merge', () => {
    const g = overview([
      holding({ project: 'Riverside', room: 'A-101' }),
      holding({ project: 'Parkview', room: 'A-101' }),
    ], 'room', NOW);
    expect(g).toHaveLength(2);
  });
});

describe('2 and 3. seller and closer performance', () => {
  const rows = [
    holding({ id: 'a', sellerId: 'e1', closerId: 'c1', status: 'closed', followUps: [fu('2026-10-13', 'spoke', 70)] }),
    holding({ id: 'b', sellerId: 'e1', closerId: 'c1', followUps: [fu('2026-10-13'), fu('2026-10-14')] }),
    holding({ id: 'c', sellerId: 'e2', closerId: null }),
  ];

  it('a holding counts once for its seller and once for its closer, never twice in either', () => {
    const sellers = sellerPerformance(rows, NOW, TODAY);
    const closers = closerPerformance(rows, NOW, TODAY);
    expect(sellers.find((r) => r.employeeId === 'e1')!.holdings).toBe(2);
    expect(closers.find((r) => r.employeeId === 'c1')!.holdings).toBe(2);
  });

  it('a holding with no closer is in no closer’s row — the report counts units ASSIGNED for closing', () => {
    const closers = closerPerformance(rows, NOW, TODAY);
    expect(closers.reduce((n, r) => n + r.holdings, 0)).toBe(2);
    expect(closers.some((r) => r.employeeId === '(no closer)')).toBe(false);
  });

  it('completed follow-ups are the ones with an outcome written', () => {
    const e1 = sellerPerformance(rows, NOW, TODAY).find((r) => r.employeeId === 'e1')!;
    expect(e1.followUpsCompleted).toBe(1);
  });

  it('overdue follow-ups are the ones whose day passed with nothing written', () => {
    const e1 = sellerPerformance(rows, NOW, TODAY).find((r) => r.employeeId === 'e1')!;
    expect(e1.followUpsOverdue).toBe(2);
  });

  it('"customer responses" means a probability was recorded — a result alone can be "no answer"', () => {
    expect(customerResponses(holding({ followUps: [fu('2026-10-13', 'no answer')] }))).toBe(0);
    expect(customerResponses(holding({ followUps: [fu('2026-10-13', 'spoke', 50)] }))).toBe(1);
  });

  it('the conversion rate is closings over holdings held', () => {
    const e1 = sellerPerformance(rows, NOW, TODAY).find((r) => r.employeeId === 'e1')!;
    expect([e1.closed, e1.holdings, e1.conversionRate]).toEqual([1, 2, 50]);
  });
});

describe('4. the agency report', () => {
  it('counts the money an agency brought in, live or not', () => {
    // an expired holding still took a payment; dropping it would understate the agency
    const r = agencyReport([
      holding({ agencyId: 'ag-1', status: 'expired', holdingAmount: 50_000 }),
      holding({ agencyId: 'ag-1', holdingAmount: 70_000 }),
    ], NOW);
    expect(r[0].amount).toBe(120_000);
  });

  it('splits by agent as well as agency, since an agency has several', () => {
    const r = agencyReport([
      holding({ agencyId: 'ag-1', agentName: 'A' }),
      holding({ agencyId: 'ag-1', agentName: 'B' }),
    ], NOW);
    expect(r).toHaveLength(2);
  });

  it('counts a refunded one as approved, because it was approved before it was paid', () => {
    const r = agencyReport([holding({ refunds: [refund({ status: 'refunded' })] })], NOW);
    expect(r[0].refundsApproved).toBe(1);
    expect(r[0].refundsRejected).toBe(0);
  });
});

describe('5. the refund report', () => {
  it('approved-but-unpaid is OUTSTANDING money, not refunded money', () => {
    const r = refundReport([holding({ refunds: [refund({ status: 'approved', approvedAmount: 80_000 })] })], NOW);
    expect(r.outstandingAmount).toBe(80_000);
    expect(r.refundedAmount).toBe(0);
    expect(r.completed).toBe(0);
  });

  it('a paid one is refunded money and no longer outstanding', () => {
    const r = refundReport([holding({
      refunds: [refund({ status: 'refunded', approvedAmount: 80_000, paidAt: new Date('2026-10-14T00:00:00Z') })],
    })], NOW);
    expect(r.refundedAmount).toBe(80_000);
    expect(r.outstandingAmount).toBe(0);
    expect(r.completed).toBe(1);
  });

  it('processing time is request to payment, over the completed ones only', () => {
    const r = refundReport([holding({
      refunds: [
        refund({ status: 'refunded', requestedAt: new Date('2026-10-01T00:00:00Z'), paidAt: new Date('2026-10-05T00:00:00Z'), approvedAmount: 1 }),
        refund({ status: 'requested' }), // open, so it is not in the average
      ],
    })], NOW);
    expect(r.averageProcessingDays).toBe(4);
  });

  it('has no processing time at all when nothing has been paid', () => {
    const r = refundReport([holding({ refunds: [refund({ status: 'requested' })] })], NOW);
    expect(r.averageProcessingDays).toBeNull();
  });

  it('reports the longest a request has been waiting, which is the one that matters', () => {
    const r = refundReport([
      holding({ refunds: [refund({ status: 'requested', requestedAt: new Date('2026-10-01T09:00:00Z') })] }),
      holding({ refunds: [refund({ status: 'under_review', requestedAt: new Date('2026-10-13T09:00:00Z') })] }),
    ], NOW);
    expect(r.awaitingReview).toBe(2);
    expect(r.longestOpenDays).toBe(14);
  });

  it('splits refundable from non-refundable money by the holding’s terms', () => {
    const r = refundReport([
      holding({ refundable: true, holdingAmount: 60_000 }),
      holding({ refundable: false, holdingAmount: 40_000 }),
    ], NOW);
    expect([r.refundableAmount, r.nonRefundableAmount]).toEqual([60_000, 40_000]);
  });
});

describe('6. the expiry and follow-up report', () => {
  it('leaves out a holding with nothing wrong with it', () => {
    const rows = expiryReport([holding({ start: '2026-10-14', days: 14 })], NOW, TODAY);
    expect(rows).toEqual([]);
  });

  it('lists one in its last days, and says which day', () => {
    const rows = expiryReport([holding({ start: '2026-10-12', days: 7 })], NOW, TODAY); // last day 18 Oct
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toContain('3 days left');
    expect(rows[0].needsManager).toBe(false);
  });

  it('calls the last day the last day rather than "0 days left"', () => {
    const rows = expiryReport([holding({ start: '2026-10-09', days: 7 })], NOW, TODAY); // last day 15 Oct
    expect(rows[0].reason).toContain('last day');
  });

  it('flags an expired one for a manager', () => {
    const rows = expiryReport([holding({ start: '2026-10-01', days: 7 })], NOW, TODAY);
    expect(rows[0].needsManager).toBe(true);
    expect(rows[0].reason).toContain('expired with no decision');
  });

  it('flags two missed follow-ups, and an open refund, with the reason on the row', () => {
    const rows = expiryReport([holding({
      followUps: [fu('2026-10-13'), fu('2026-10-14')],
      refunds: [refund({ status: 'under_review' })],
    })], NOW, TODAY);
    expect(rows[0].needsManager).toBe(true);
    expect(rows[0].reason).toContain('refund is waiting');
    expect(rows[0].reason).toContain('2 follow-ups');
  });

  it('puts the most urgent first', () => {
    const rows = expiryReport([
      holding({ id: 'later', holdingNo: 'HU-2', start: '2026-10-13', days: 5 }),
      holding({ id: 'gone', holdingNo: 'HU-1', start: '2026-10-01', days: 7 }),
    ], NOW, TODAY);
    expect(rows[0].holdingNo).toBe('HU-1');
  });
});

describe('the report names', () => {
  it('are the six of section 11', () => {
    expect([...REPORT_NAMES]).toEqual(['overview', 'seller', 'closer', 'agency', 'refund', 'expiry']);
  });

  it('and anything else is refused by name', () => {
    expect(isReportName('refund')).toBe(true);
    expect(isReportName('everything')).toBe(false);
  });
});
