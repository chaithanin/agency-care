/**
 * Holding Unit Management, phase 1 (spec 2026-10-14).
 *
 * ── The three assumptions these tests also record ────────────────────────────
 *
 * The spec arrived without answers to the three structural questions and the owner asked for the
 * work to go ahead, so each answer is written into a test as well as into the rules file:
 *
 *   1. a holding is its OWN record, pointing at a booking and a unit, with nothing about Booking
 *      changed - so undoing it means dropping a table nothing depends on;
 *   2. the holding amount is its OWN field, prefilled from `Booking.bookingFee` but stored apart,
 *      so a refund never rewrites the deal's own money;
 *   3. `agency_user` sees none of this, which is the spec's own default in section 12.
 *
 * ── What the effort goes on ──────────────────────────────────────────────────
 *
 * Dates and money. "7 days" has to mean what the customer was told, the remaining-days figure is
 * what a seller acts on, and a holding that has run out must not be counted as holding anything -
 * the summary cards are the number somebody reports upward.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  FINAL_DECISIONS, MAX_CUSTOM_HOLD_DAYS, REFUND_STATUSES, STANDARD_HOLD_DAYS,
  canViewHoldings, daysRemaining, effectiveStatus, expiryOf, extensionError, hasExpired,
  holdDurationError, isHoldingManager, isLive, isRefundStatus, lastDayOf, summarise,
  visibilityFilter, type HoldingRowForSummary,
} from '../../src/holding/holding.rules';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const at = (iso: string) => new Date(iso);

/** Drop `// …` tails, so an assertion cannot match a sentence written in a comment. */
const stripLineComments = (src: string) => src
  .split('\n')
  .map((l) => l.replace(/\/\/.*$/, ''))
  .join('\n');

/** Drop whole comment LINES, for the same reason, where a tail-strip is not enough. */
const stripCommentLines = (src: string) => src
  .split('\n')
  .filter((l) => {
    const t = l.trim();
    return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
  })
  .join('\n');

describe('the holding period means what the customer was told', () => {
  it('a 7-day hold that starts on the 1st is live through the whole of the 7th', () => {
    expect(lastDayOf('2026-10-01', 7)).toBe('2026-10-07');
    // and stops at the end of that day IN BANGKOK (owner, 2026-11-19), not at its start - and not
    // at UTC midnight, which was 07:00 the next morning in Bangkok
    expect(expiryOf('2026-10-01', 7)!.toISOString()).toBe('2026-10-07T17:00:00.000Z');
    expect(hasExpired(expiryOf('2026-10-01', 7), at('2026-10-07T16:59:00Z'))).toBe(false); // 23:59 Bangkok
    expect(hasExpired(expiryOf('2026-10-01', 7), at('2026-10-07T17:00:00Z'))).toBe(true);  // 00:00 Bangkok, the 8th
  });

  it('a 14-day hold counts the start day as day one too', () => {
    expect(lastDayOf('2026-10-01', 14)).toBe('2026-10-14');
  });

  it('crosses a month end without arithmetic of its own', () => {
    expect(lastDayOf('2026-10-28', 7)).toBe('2026-11-03');
  });

  it('refuses a period it cannot work out rather than inventing one', () => {
    expect(expiryOf('not a date', 7)).toBeNull();
    expect(expiryOf('2026-10-01', 0)).toBeNull();
    expect(expiryOf('2026-10-01', -3)).toBeNull();
    expect(lastDayOf('2026-10-01', 0)).toBeNull();
  });
});

describe('days remaining is what a seller acts on', () => {
  const expiry = expiryOf('2026-10-01', 7); // live through the 7th

  it('counts today as one of them, so 0 means today is the last day', () => {
    expect(daysRemaining(expiry, at('2026-10-07T09:00:00Z'))).toBe(0);
    expect(daysRemaining(expiry, at('2026-10-06T09:00:00Z'))).toBe(1);
    expect(daysRemaining(expiry, at('2026-10-01T09:00:00Z'))).toBe(6);
  });

  it('goes negative once it has run out, by how much', () => {
    expect(daysRemaining(expiry, at('2026-10-08T09:00:00Z'))).toBe(-1);
    expect(daysRemaining(expiry, at('2026-10-10T09:00:00Z'))).toBe(-3);
  });

  it('is null when there is nothing to count to', () => {
    expect(daysRemaining(null, at('2026-10-07T09:00:00Z'))).toBeNull();
  });
});

describe('a holding that has run out does not go on claiming to be active', () => {
  const expiry = expiryOf('2026-10-01', 7);

  it('shows as expired the moment it is, whatever is stored', () => {
    expect(effectiveStatus('active', expiry, at('2026-10-07T12:00:00Z'))).toBe('active');
    expect(effectiveStatus('active', expiry, at('2026-10-08T00:00:01Z'))).toBe('expired');
  });

  it('never overrides a decision somebody made', () => {
    for (const stored of ['closed', 'cancelled', 'refund_requested', 'extended']) {
      expect(effectiveStatus(stored, expiry, at('2026-10-30T00:00:00Z'))).toBe(stored);
    }
  });

  it('only a live holding is holding a unit', () => {
    expect(isLive('active', expiry, at('2026-10-05T00:00:00Z'))).toBe(true);
    expect(isLive('active', expiry, at('2026-10-09T00:00:00Z'))).toBe(false);
    expect(isLive('closed', expiry, at('2026-10-05T00:00:00Z'))).toBe(false);
  });
});

describe('how long a holding may run', () => {
  it('7 and 14 days need nobody permission', () => {
    for (const d of STANDARD_HOLD_DAYS) {
      expect(holdDurationError(d, { byManager: false })).toBeNull();
    }
  });

  it('anything else is the manager’s call', () => {
    expect(holdDurationError(10, { byManager: false })).toContain('Only a manager');
    expect(holdDurationError(10, { byManager: true, reason: 'customer is abroad until the 20th' })).toBeNull();
  });

  it('and a custom duration needs a reason, so the file says why', () => {
    expect(holdDurationError(10, { byManager: true })).toContain('reason');
    expect(holdDurationError(10, { byManager: true, reason: '   ' })).toContain('reason');
  });

  it('has an upper limit even for a manager', () => {
    expect(holdDurationError(MAX_CUSTOM_HOLD_DAYS + 1, { byManager: true, reason: 'x' })).toContain('longer than');
  });

  it('refuses zero, negatives and fractions', () => {
    for (const d of [0, -7, 7.5]) expect(holdDurationError(d, { byManager: true, reason: 'x' })).toContain('whole number');
  });
});

describe('extending a deadline', () => {
  const current = expiryOf('2026-10-01', 7)!;

  it('is a manager’s decision, with a reason', () => {
    expect(extensionError({ currentExpiry: current, newLastDay: '2026-10-14', byManager: false, reason: 'x' }))
      .toContain('Only a manager');
    expect(extensionError({ currentExpiry: current, newLastDay: '2026-10-14', byManager: true }))
      .toContain('reason');
    expect(extensionError({ currentExpiry: current, newLastDay: '2026-10-14', byManager: true, reason: 'customer asked' }))
      .toBeNull();
  });

  it('cannot move a deadline EARLIER under the name of an extension', () => {
    // taking time away from a customer who was promised it is Cancel, not Extend
    const err = extensionError({ currentExpiry: current, newLastDay: '2026-10-03', byManager: true, reason: 'x' });
    expect(err).toContain('later than the current one');
    expect(err).toContain('Cancel');
  });

  it('cannot add an unbounded amount of time at once', () => {
    expect(extensionError({ currentExpiry: current, newLastDay: '2027-06-01', byManager: true, reason: 'x' }))
      .toContain('more than');
  });

  it('refuses a date it cannot read', () => {
    expect(extensionError({ currentExpiry: current, newLastDay: 'soon', byManager: true, reason: 'x' }))
      .toContain('not a date');
  });
});

describe('the dashboard cards are counted from the rows', () => {
  const now = at('2026-10-05T09:00:00Z');
  const row = (over: Partial<HoldingRowForSummary> & { days?: number; start?: string } = {}): HoldingRowForSummary => ({
    status: over.status ?? 'active',
    expiresAt: over.expiresAt === undefined ? expiryOf(over.start ?? '2026-10-01', over.days ?? 7) : over.expiresAt,
    holdingAmount: over.holdingAmount === undefined ? 100_000 : over.holdingAmount,
    refundable: over.refundable ?? true,
    refundStatus: over.refundStatus ?? 'not_requested',
    refundAmount: over.refundAmount ?? null,
  });

  it('counts only live holdings as on hold, and only their money', () => {
    const s = summarise([
      row(),
      row({ start: '2026-09-01' }),            // ran out in September
      row({ status: 'closed' }),
      row({ status: 'cancelled' }),
    ], now);
    expect(s.onHold).toBe(1);
    expect(s.holdingAmount).toBe(100_000);
  });

  it('splits refundable from non-refundable money', () => {
    const s = summarise([row({ holdingAmount: 50_000 }), row({ refundable: false, holdingAmount: 30_000 })], now);
    expect(s.refundableAmount).toBe(50_000);
    expect(s.nonRefundableAmount).toBe(30_000);
    expect(s.holdingAmount).toBe(80_000);
  });

  it('counts today as inside "expiring in 3 days", because today is the last chance', () => {
    const s = summarise([row({ start: '2026-09-29' })], now); // last day is 5 Oct = today
    expect(s.expiringIn3Days).toBe(1);
    expect(s.expiringIn7Days).toBe(1);
  });

  it('does not call a holding that already ran out "expiring"', () => {
    const s = summarise([row({ start: '2026-09-20' })], now);
    expect(s.expiringIn3Days).toBe(0);
    expect(s.expiringIn7Days).toBe(0);
    expect(s.onHold).toBe(0);
  });

  it('counts refunds whether the holding is live or not, because the money is still owed or paid', () => {
    const s = summarise([
      row({ status: 'expired', refundStatus: 'requested' }),
      row({ refundStatus: 'under_review' }),
      row({ status: 'closed', refundStatus: 'refunded', refundAmount: 40_000 }),
    ], now);
    expect(s.refundRequests).toBe(3);
    expect(s.pendingManagerReview).toBe(2);
    expect(s.refundedAmount).toBe(40_000);
  });

  it('treats a missing amount as nothing rather than failing', () => {
    const s = summarise([row({ holdingAmount: null })], now);
    expect(s.onHold).toBe(1);
    expect(s.holdingAmount).toBe(0);
  });

  it('is all zeros for no rows', () => {
    const s = summarise([], now);
    expect(Object.values(s).every((v) => v === 0)).toBe(true);
  });
});

describe('who sees a holding (section 12)', () => {
  const actor = (role: string, employeeId: string | null = 'e1') => ({ userId: 'u1', role, employeeId });

  it('a manager, an admin and a super admin see everything', () => {
    for (const r of ['manager', 'admin', 'super_admin']) {
      expect(isHoldingManager(actor(r))).toBe(true);
      expect(visibilityFilter(actor(r))).toBe('all');
    }
  });

  it('a seller and a closer see their own', () => {
    for (const r of ['sales', 'closer', 'staff']) {
      expect(visibilityFilter(actor(r))).toBe('own');
      expect(isHoldingManager(actor(r))).toBe(false);
    }
  });

  it('an agency account sees none of it — the spec’s own default', () => {
    expect(visibilityFilter(actor('agency_user'))).toBe('none');
    expect(canViewHoldings(actor('agency_user'))).toBe(false);
  });
});

describe('the vocabulary the spec fixes', () => {
  it('the refund statuses are the six the spec lists', () => {
    expect([...REFUND_STATUSES]).toEqual(['not_requested', 'requested', 'under_review', 'approved', 'rejected', 'refunded']);
    expect(isRefundStatus('refunded')).toBe(true);
    expect(isRefundStatus('paid')).toBe(false);
  });

  it('the final decisions are the five the spec lists', () => {
    expect(FINAL_DECISIONS).toEqual(['closed', 'extended', 'cancelled', 'refund_requested', 'expired']);
  });
});

describe('the three assumptions are in the code, not just in a message', () => {
  const rules = SRC('holding', 'holding.rules.ts');
  const service = SRC('holding', 'holding.service.ts');
  const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');

  it('1 — a holding is its own record and Booking is untouched', () => {
    expect(schema).toContain('model HoldingUnit');
    expect(schema).toContain('bookingId       String?   @map("booking_id")');
    // No RELATION back into Booking, so nothing about that model changes. Comments are stripped
    // first: the field comment says where the amount is prefilled from, and an earlier version of
    // this test matched that sentence and failed against correct code.
    const block = stripLineComments(
      schema.slice(schema.indexOf('model HoldingUnit'), schema.indexOf('@@map("holding_units")')),
    );
    expect(block).not.toContain('Booking');
    expect(block).not.toContain('@relation');
  });

  it('2 — the holding amount is its own field, prefilled not shared', () => {
    expect(schema).toContain('holding_amount');
    // typed amount first, the deal's booking fee second - the same read now also says who the
    // holding belongs to, so the variable is `deal` rather than `bk`
    expect(service).toContain('const holdingAmount = dto.holdingAmount ?? deal?.bookingFee ?? null;');
    // and nothing writes back into the booking
    expect(service).not.toContain('booking.update');
  });

  it('3 — an agency account is refused by name, not handed an empty list', () => {
    expect(service.match(/not available to agency accounts/g)?.length).toBeGreaterThanOrEqual(2);
    expect(rules).toContain("a.role === 'agency_user'");
  });

  it('the unit inventory is left as the authority on availability', () => {
    expect(service).not.toContain('unit.update');
    expect(rules).toContain('UNIT INVENTORY STAYS THE AUTHORITY');
  });

  it('a holding keeps its own history: deleting the deal does not delete it', () => {
    const mig = SRC('prisma', 'prisma.service.ts');
    // Anchored on the DEFINITION, not the first mention of the name. `indexOf('ensureHoldingUnits')`
    // found the `await this.ensureHoldingUnits()` call instead, and only reached the SQL because the
    // two happened to sit within 4000 characters of each other — so adding an unrelated migration
    // beside the call site made this test fail while the holding tables were untouched (2026-10-30).
    const i = mig.indexOf('private async ensureHoldingUnits');
    expect(i).toBeGreaterThan(-1);
    // Bounded by the NEXT method rather than by a character count, so the "exactly one foreign key"
    // assertion below counts this migration's statements and not whatever happens to follow it.
    const next = mig.indexOf('\n  private ', i + 1);
    const body = mig.slice(i, next > i ? next : undefined);
    expect(body).toContain('CREATE TABLE IF NOT EXISTS "holding_units"');
    // the only foreign key in the pair is the extension's own parent
    expect(body.match(/REFERENCES/g) ?? []).toHaveLength(1);
    expect(body).toContain('REFERENCES "holding_units"("id") ON DELETE CASCADE');
  });

  it('the summary route cannot be read as an id', () => {
    // Comment lines go first: the note above the route quotes `@Get(':id')`, and matching that
    // quote made an earlier version of this test read the order backwards.
    const ctl = stripCommentLines(SRC('holding', 'holding.controller.ts'));
    expect(ctl.indexOf("@Get('summary')")).toBeLessThan(ctl.indexOf("@Get(':id')"));
  });

  it('a refund cannot be recorded through the plain decision endpoint', () => {
    // the refund workflow is a later phase and has to capture the reason and tell a manager
    expect(service).toContain("const allowed = ['closed', 'cancelled', 'expired']");
  });
});
