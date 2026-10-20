/**
 * The refund workflow, phase 4 (spec section 7).
 *
 * ── What most of these tests are about ───────────────────────────────────────
 *
 * Section 7 step 4 ends with: "Refund approval must follow company policy and the applicable
 * customer agreement. A MANAGER MEETING MUST NOT BE USED TO DELAY A REFUND THAT IS LEGALLY OR
 * CONTRACTUALLY DUE."
 *
 * The spec wants a retention conversation before a refund is finalised - a reasonable thing to
 * want, and the same mechanism written carelessly is how a company sits on money it owes while
 * "waiting for the manager to meet the customer". So the requirement is asymmetric, and the tests
 * come at it from both sides: a refundable holding can ALWAYS be approved without a meeting, and a
 * non-refundable one needs the conversation before either answer.
 *
 * The second theme is the snapshot: what the customer was promised at the moment they asked is what
 * decides, not whatever the holding says later.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  REFUNDING_RESOLUTIONS, REFUND_APPROVER_ROLES, REFUND_NOTIFICATION_KEYS, RESOLUTIONS,
  REVIEW_SLA_DAYS, canDecideRefund, canMoveTo, completionError, isResolution, meetingBlocks,
  meetingRequiredError, meetingSatisfied, refundAmountError, rejectionError, reviewOverdueDays,
  transitionError,
} from '../../src/holding/refund.rules';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const REFUNDABLE = { refundable: true };
const NON_REFUNDABLE = { refundable: false };
const NO_MEETING = {};
const MET = { metAt: new Date('2026-10-10T10:00:00Z') };
const EXCUSED = { exceptionBy: 'e-manager', exceptionReason: 'customer refused to meet, asked for the money by email' };

describe('a refund that is due is never held up by the meeting', () => {
  it('a refundable holding can be approved with no meeting at all', () => {
    expect(meetingBlocks(REFUNDABLE, NO_MEETING, 'approve')).toBe(false);
  });

  it('and with no exception recorded either — nothing is required of the customer', () => {
    expect(meetingBlocks(REFUNDABLE, { metAt: null, exceptionBy: null, exceptionReason: null }, 'approve')).toBe(false);
  });

  it('which stays true however the meeting state is shaped', () => {
    for (const meeting of [NO_MEETING, MET, EXCUSED, { metAt: null }, { exceptionBy: 'x' }]) {
      expect(meetingBlocks(REFUNDABLE, meeting, 'approve')).toBe(false);
    }
  });

  it('the service asks the rule rather than checking the meeting itself', () => {
    const svc = SRC('holding', 'refund.service.ts');
    expect(svc).toContain('meetingBlocks(terms, meeting,');
    // no second path that could grow a different answer
    expect(svc).not.toMatch(/if\s*\(\s*!r\.metAt\s*\)/);
  });
});

describe('but a refund that is NOT due needs the conversation first', () => {
  it('a non-refundable holding cannot be approved before a meeting', () => {
    expect(meetingBlocks(NON_REFUNDABLE, NO_MEETING, 'approve')).toBe(true);
  });

  it('and can once the meeting happened', () => {
    expect(meetingBlocks(NON_REFUNDABLE, MET, 'approve')).toBe(false);
  });

  it('or once an exception is authorised AND documented', () => {
    expect(meetingBlocks(NON_REFUNDABLE, EXCUSED, 'approve')).toBe(false);
    // half an exception is not one
    expect(meetingBlocks(NON_REFUNDABLE, { exceptionBy: 'e1' }, 'approve')).toBe(true);
    expect(meetingBlocks(NON_REFUNDABLE, { exceptionReason: 'because' }, 'approve')).toBe(true);
    expect(meetingBlocks(NON_REFUNDABLE, { exceptionBy: 'e1', exceptionReason: '  ' }, 'approve')).toBe(true);
  });

  it('REJECTING always needs the conversation, refundable or not', () => {
    expect(meetingBlocks(REFUNDABLE, NO_MEETING, 'reject')).toBe(true);
    expect(meetingBlocks(NON_REFUNDABLE, NO_MEETING, 'reject')).toBe(true);
    expect(meetingBlocks(REFUNDABLE, MET, 'reject')).toBe(false);
  });

  it('and the message says what would unblock it', () => {
    expect(meetingRequiredError('reject')).toContain('record an authorised exception');
    expect(meetingRequiredError('approve')).toContain('non-refundable');
  });

  it('meetingSatisfied is what both cases read', () => {
    expect(meetingSatisfied(MET)).toBe(true);
    expect(meetingSatisfied(EXCUSED)).toBe(true);
    expect(meetingSatisfied(NO_MEETING)).toBe(false);
  });
});

describe('rejecting a refundable holding takes more than a shrug', () => {
  it('needs a manager', () => {
    expect(rejectionError(REFUNDABLE, { byRole: 'sales', reason: 'a'.repeat(30) })).toContain('Only a manager');
    expect(rejectionError(REFUNDABLE, { byRole: 'manager', reason: 'a'.repeat(30) })).toBeNull();
  });

  it('needs a reason', () => {
    expect(rejectionError(NON_REFUNDABLE, { byRole: 'manager' })).toContain('needs a reason');
  });

  it('needs a FULL reason when the terms say the money is refundable', () => {
    expect(rejectionError(REFUNDABLE, { byRole: 'manager', reason: 'no' })).toContain('full written reason');
    // the same short reason is accepted where nothing was owed
    expect(rejectionError(NON_REFUNDABLE, { byRole: 'manager', reason: 'no' })).toBeNull();
  });
});

describe('who may decide', () => {
  it('a manager, an admin or a super admin', () => {
    expect(REFUND_APPROVER_ROLES).toEqual(['admin', 'super_admin', 'manager']);
    for (const r of ['admin', 'super_admin', 'manager']) expect(canDecideRefund(r)).toBe(true);
  });

  it('nobody else, including the seller who raised it', () => {
    for (const r of ['sales', 'closer', 'staff', 'read_only', 'agency_user', undefined]) {
      expect(canDecideRefund(r)).toBe(false);
    }
  });

  it('and the service refuses each step to anyone else', () => {
    const svc = SRC('holding', 'refund.service.ts');
    expect(svc.match(/canDecideRefund\(actor\.role\)/g)?.length).toBeGreaterThanOrEqual(4);
  });
});

describe('the states only move the way the spec allows', () => {
  it('a request goes to review, or straight to a decision', () => {
    expect(canMoveTo('requested', 'under_review')).toBe(true);
    expect(canMoveTo('requested', 'approved')).toBe(true);
    expect(canMoveTo('requested', 'rejected')).toBe(true);
  });

  it('nothing is paid without being approved first', () => {
    expect(canMoveTo('requested', 'refunded')).toBe(false);
    expect(canMoveTo('under_review', 'refunded')).toBe(false);
    expect(canMoveTo('approved', 'refunded')).toBe(true);
  });

  it('a paid refund is final', () => {
    for (const to of ['requested', 'under_review', 'approved', 'rejected'] as const) {
      expect(canMoveTo('refunded', to)).toBe(false);
    }
    expect(transitionError('refunded', 'approved')).toContain('cannot be changed');
  });

  it('a rejection is not a dead end — the customer may ask again', () => {
    expect(canMoveTo('rejected', 'requested')).toBe(true);
  });

  it('and the same state twice is said plainly rather than refused obscurely', () => {
    expect(transitionError('approved', 'approved')).toContain('already approved');
  });
});

describe('the amount', () => {
  it('cannot exceed what was paid', () => {
    expect(refundAmountError(120_000, 100_000)).toContain('cannot exceed');
    expect(refundAmountError(100_000, 100_000)).toBeNull();
    expect(refundAmountError(50_000, 100_000)).toBeNull();
  });

  it('cannot be zero or negative — that is a rejection wearing the wrong label', () => {
    expect(refundAmountError(0, 100_000)).toContain('greater than zero');
    expect(refundAmountError(-5, 100_000)).toContain('greater than zero');
  });

  it('cannot be refunded when nothing was taken', () => {
    expect(refundAmountError(1_000, 0)).toContain('nothing to refund');
    expect(refundAmountError(1_000, null)).toContain('nothing to refund');
  });

  it('asks for a figure rather than assuming one', () => {
    expect(refundAmountError(null, 100_000)).toContain('How much');
  });
});

describe('completion needs the evidence, not a claim', () => {
  const full = { paidAt: '2026-10-12', method: 'bank transfer', reference: 'TRX-1', proofUrl: 'https://x/y.pdf' };

  it('accepts a complete record', () => {
    expect(completionError(full)).toBeNull();
  });

  it('refuses each missing piece by name', () => {
    expect(completionError({ ...full, paidAt: null })).toContain('When');
    expect(completionError({ ...full, method: '' })).toContain('How');
    expect(completionError({ ...full, reference: ' ' })).toContain('reference');
    expect(completionError({ ...full, proofUrl: '' })).toContain('proof');
  });
});

describe('the outcomes are the spec’s own six', () => {
  it('and nothing else is accepted', () => {
    expect([...RESOLUTIONS]).toEqual([
      'customer_keeps_holding', 'deadline_extended', 'alternative_offered',
      'refund_approved', 'refund_rejected', 'escalated',
    ]);
    expect(isResolution('refund_approved')).toBe(true);
    expect(isResolution('maybe_later')).toBe(false);
  });

  it('only one of them sends money back', () => {
    expect(REFUNDING_RESOLUTIONS).toEqual(['refund_approved']);
  });
});

describe('a refund request waiting on a manager', () => {
  it('is quiet for the first days, then says how many', () => {
    const asked = new Date('2026-10-01T09:00:00Z');
    expect(reviewOverdueDays(asked, new Date('2026-10-03T09:00:00Z'))).toBeNull();
    expect(reviewOverdueDays(asked, new Date('2026-10-04T09:00:00Z'))).toBe(REVIEW_SLA_DAYS);
    expect(reviewOverdueDays(asked, new Date('2026-10-08T09:00:00Z'))).toBe(7);
  });

  it('says nothing when there is no request', () => {
    expect(reviewOverdueDays(null, new Date())).toBeNull();
  });
});

describe('the snapshot: what the customer was promised at the time', () => {
  const svc = SRC('holding', 'refund.service.ts');

  it('the terms are copied onto the request', () => {
    expect(svc).toContain('refundableAtRequest: h.refundable');
    expect(svc).toContain('termsAtRequest: h.refundTerms');
  });

  it('and the decision reads the snapshot, never the holding’s current flag', () => {
    const i = svc.indexOf('async resolve(');
    const body = svc.slice(i, svc.indexOf('async complete(', i));
    expect(body).toContain('refundable: r.refundableAtRequest');
    expect(body).not.toContain('r.holding.refundable');
  });

  it('the migration says why the snapshot exists', () => {
    expect(SRC('prisma', 'prisma.service.ts')).toContain('SNAPSHOT');
  });
});

describe('one open request at a time', () => {
  it('a second request is refused while one is open', () => {
    expect(SRC('holding', 'refund.service.ts')).toContain('A refund request on this holding is already open');
  });
});

describe('the five notifications', () => {
  const byKey = new Map(NOTIFICATIONS.map((n) => [n.key, n]));

  it('are registered now that this phase emits them', () => {
    for (const k of REFUND_NOTIFICATION_KEYS) expect(byKey.get(k)).toBeDefined();
  });

  it('and each one has an emitter', () => {
    const emitters = SRC('holding', 'refund.service.ts') + SRC('holding', 'holding.reminders.ts');
    for (const k of REFUND_NOTIFICATION_KEYS) expect(emitters).toContain(`'${k}'`);
  });

  it('the manager-meeting message says a refundable holding is not held up', () => {
    expect(SRC('holding', 'refund.service.ts'))
      .toContain('This holding is refundable, so the refund is NOT held up by the meeting.');
  });

  it('the request message tells the manager which kind of holding it is', () => {
    expect(SRC('holding', 'refund.service.ts')).toContain('This holding is REFUNDABLE by its terms.');
  });
});
