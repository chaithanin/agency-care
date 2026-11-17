import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MAX_CUSTOM_HOLD_DAYS, STANDARD_HOLD_DAYS, holdDurationError,
} from '../../src/holding/holding.rules';

/**
 * Send for Holding, from the deal (owner, 2026-11-17, asked twice).
 *
 * ── Why this button is the only way in ──────────────────────────────────────
 *
 * `POST /holdings` has existed since the Holding Units module was built, and `holdings.create()`
 * has existed in the web API client — and NOTHING called it. /holdings is a read-only screen with
 * follow-ups, refunds and six reports, all of them reporting on rows that no screen could make.
 *
 * It was written once, then parked: the owner asked to hide the Holding Unit Information menu in
 * the message after the one that asked for this button, so creating holdings nobody could then
 * open would have been a worse answer than waiting. The instruction was repeated, so it ships.
 *
 * ── What the dialog may and may not decide ──────────────────────────────────
 *
 * The duration rule belongs to the server (`holding.rules.ts`): 7 or 14 for anyone, anything else
 * a manager's call with a written reason, capped at 90 days. The dialog states that rule and hides
 * what a non-manager cannot use, but never enforces it — so the test below checks the two agree
 * rather than checking the dialog in isolation.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const DIALOG = WEB('components', 'SendToHoldingDialog.tsx');
const DEALS = WEB('pages', 'DealsPage.tsx');
const CLIENT = WEB('api', 'holdings.ts');

describe('the dialog and the server agree about the duration', () => {
  it('the standard durations are the same list on both sides', () => {
    // Written out in the dialog so it can be shown without a round trip; a drift here means the
    // dialog offers a duration the server refuses, which reads as the app being broken.
    expect(DIALOG).toContain(`const STANDARD_HOLD_DAYS = [${STANDARD_HOLD_DAYS.join(', ')}];`);
    expect(DIALOG).toContain(`const MAX_CUSTOM_HOLD_DAYS = ${MAX_CUSTOM_HOLD_DAYS};`);
  });

  it('and the server still refuses what the dialog says it will', () => {
    // The rule itself, asserted here so the mirrored constants above are anchored to behaviour
    // rather than to each other.
    for (const d of STANDARD_HOLD_DAYS) {
      expect(holdDurationError(d, { byManager: false })).toBeNull();
    }
    expect(holdDurationError(10, { byManager: false })).toMatch(/only a manager/i);
    expect(holdDurationError(10, { byManager: true })).toMatch(/needs a reason/i);
    expect(holdDurationError(10, { byManager: true, reason: 'Customer abroad' })).toBeNull();
    expect(holdDurationError(MAX_CUSTOM_HOLD_DAYS + 1, { byManager: true, reason: 'x' })).toMatch(/cannot run longer/i);
  });

  it('the custom option is offered only to the roles the server calls managers', () => {
    expect(DIALOG).toContain("const HOLDING_MANAGER_ROLES = ['admin', 'super_admin', 'manager'];");
    expect(DIALOG).toContain('{isHoldingManager && <MenuItem value="custom">');
  });
});

describe('what the holding is created from', () => {
  it('carries the links that make it findable from the deal, the customer and the agency', () => {
    for (const field of ['bookingId: deal.id', 'customerLeadId: deal.leadId', 'agencyId: deal.agencyId']) {
      expect(DIALOG).toContain(field);
    }
  });

  it('does NOT send the seller or the closer - the server reads them off the deal', () => {
    // This file used to assert that the dialog sent `sellerId: deal.saleId`. That line was the
    // bug: a deal's saleId is a login-account id and a holding's sellerId is a staff-record id.
    // The assertion pinned the mistake in place; it is turned round rather than deleted.
    const code = DIALOG.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(code).not.toContain('sellerId');
    expect(code).not.toContain('closerId');
    expect(code).not.toContain('deal.saleId');
    // Control: the link the server resolves them from is still sent.
    expect(code).toContain('bookingId: deal.id');
  });

  it('sends the real unit id when the deal has picked one', () => {
    // `POST /holdings` has always accepted `unitId`; nothing could ever supply it, because a deal
    // could not say which unit it was for until the unit picker shipped. The holding and the unit
    // master now point at the same row instead of at two strings that happen to match.
    expect(DIALOG).toContain('unitId: dealUnits.find((u) => u.room === room.trim())!.id');
  });

  it('the room is a choice when the deal has units, and typed only when it has none', () => {
    expect(DIALOG).toContain('{dealUnits.length > 0 ? (');
    expect(DIALOG).toContain('This deal has no unit picked yet');
    // Control: the free-text branch still exists, so deals that predate the picker are not refused.
    expect(DIALOG).toContain('onChange={(e) => setRoom(e.target.value)}');
  });

  it('a failed unit lookup falls back to typing rather than blocking the holding', () => {
    expect(DIALOG).toContain('.catch(() => { if (!dropped) setDealUnits([]); });');
  });
});

describe('the button', () => {
  it('is on the deal dialog and hidden from an external agency account', () => {
    // `visibilityFilter` returns 'none' for agency_user and the server refuses; offering a button
    // that always fails is worse than not offering it.
    expect(DEALS).toContain('Send for Holding');
    expect(DEALS).toContain("const isAgencyUser = user?.role === 'agency_user';");
    expect(DEALS).toContain('{d && !d.soldAt && !isAgencyUser && (');
  });

  it('is not offered on a deal that is already sold', () => {
    // A sold deal's unit is sold. Holding it would be a contradiction the server would then have
    // to refuse.
    expect(DEALS).toContain('!d.soldAt');
  });

  it('passes the deal\'s picked units through', () => {
    expect(DEALS).toContain('unitIds: form.unitIds ?? [],');
  });
});

describe('the client call it was built on', () => {
  it('exists, and is no longer dead code', () => {
    expect(CLIENT).toContain("create: (body: Record<string, unknown>) => api.post<Holding>('/holdings', body)");
    expect(DIALOG).toContain('await holdings.create({');
  });
});
