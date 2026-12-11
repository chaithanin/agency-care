import { readFileSync } from 'fs';
import { join } from 'path';
import { refusalMsg } from '../../../web/src/api/refusal';

/**
 * A refusal must reach the person it refuses (2026-10-11).
 *
 * Found by sweeping the production 403s after #99 and #100. Three callers of
 * `GET /agencies/:id/staff` ended in `.catch(() => setX([]))`, so the server's own sentence -
 * "You can only access agencies assigned to you" - was thrown away and the user got an empty
 * dropdown with nothing to explain it. 25 refusals in 7 days, still happening on the current
 * revision.
 *
 * The 403 itself is CORRECT and is not changed here: `assertAgencyAccess` allows a salesperson only
 * the agencies assigned to them. What was wrong is that a deal is visible through its lead while
 * its agency may belong to somebody else, so the two deliberate rules disagree about this one list
 * - and the disagreement was invisible.
 *
 * `AgencyDetailPage` was the worst of the three: it rendered "No staff recorded for this agency",
 * which is a claim about the AGENCY when the truth was a fact about the READER.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const err = (status: number, message?: unknown) => ({ response: { status, data: message === undefined ? {} : { message } } });

describe('refusalMsg: a 403 is an answer, not a failure', () => {
  it("returns the server's own wording", () => {
    expect(refusalMsg(err(403, 'You can only access agencies assigned to you')))
      .toBe('You can only access agencies assigned to you');
  });

  it('joins a validation-style array', () => {
    expect(refusalMsg(err(403, ['no access', 'not your team']))).toBe('no access, not your team');
  });

  it('a 403 with no message still reads as a refusal, never "An error occurred"', () => {
    // The whole point: the fallback has to be useful, or showing it is no better than hiding it.
    expect(refusalMsg(err(403))).toBe('You do not have access to this.');
    expect(refusalMsg(err(403, []))).toBe('You do not have access to this.');
    // `errMsg` would say "An error occurred" here, which is why this helper exists at all.
    expect(refusalMsg(err(403))).not.toMatch(/An error occurred/);
  });

  it('anything that is NOT a refusal returns null, so real errors stay errors', () => {
    for (const s of [400, 401, 404, 409, 422, 500, 502, 503]) {
      expect(refusalMsg(err(s, 'boom'))).toBeNull();
    }
  });

  it('a network failure with no response is not a refusal', () => {
    expect(refusalMsg(new Error('Network Error'))).toBeNull();
    expect(refusalMsg(undefined)).toBeNull();
    expect(refusalMsg(null)).toBeNull();
    expect(refusalMsg({})).toBeNull();
  });

  it('401 is NOT treated as a refusal - that is the session expiring, handled elsewhere', () => {
    expect(refusalMsg(err(401, 'Unauthorized'))).toBeNull();
  });
});

describe('every caller of the agency staff list shows the refusal', () => {
  // One case per caller found in the log sweep. The assertion is deliberately about the SWALLOW:
  // re-introducing `.catch(() => setX([]))` is the regression, and it is silent by nature.
  const cases: [string, string[], string][] = [
    ['the deal Agent field', ['pages', 'DealsPage.tsx'], 'setStaffRefusal(refusalMsg(e))'],
    // moved out of AgencyDetailPage on 2026-11-26 when it gained add / edit (same rule, new file)
    ['the agency Staff tab', ['components', 'agency', 'AgencyStaffTab.tsx'], 'setRefusal(refusalMsg(e))'],
    ['the visit Agent field', ['components', 'AddVisitDialog.tsx'], 'setAgentRefusal(refusalMsg(e))'],
  ];

  it.each(cases)('%s captures the refusal', (_what, parts, expected) => {
    expect(WEB(...parts)).toContain(expected);
  });

  it.each(cases)('%s no longer swallows it', (_what, parts) => {
    const src = WEB(...parts);
    const staffFetch = src.slice(src.indexOf('/staff`'));
    const nextHundred = staffFetch.slice(0, 400);
    expect(nextHundred).not.toContain('.catch(() => set');
  });

  it('the deal field stays typeable, so a refusal does not block the work', () => {
    const src = WEB('pages', 'DealsPage.tsx');
    expect(src).toContain('You can still type the name.');
    expect(src).toContain('freeSolo');
  });

  it('the agency tab no longer claims the agency has no staff when the reader was refused', () => {
    const src = WEB('components', 'agency', 'AgencyStaffTab.tsx');
    const refusalAt = src.indexOf('if (refusal)');
    const emptyAt = src.indexOf('No staff recorded for this agency');
    expect(refusalAt).toBeGreaterThan(-1);
    // Order matters: the refusal branch must come FIRST, or the untrue sentence wins.
    expect(refusalAt).toBeLessThan(emptyAt);
  });
});

describe('the rule itself is unchanged', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

  it('a salesperson still reaches only their own agencies', () => {
    // This fix makes the refusal visible. It must not make it stop happening.
    // Owner, 2026-12-10: "own" is now the shared sight (common/customer-sight.ts) - assigned to them,
    // on a deal of theirs, or their team's if they lead it - and the closer role no longer opens every
    // agency. The refusal is the shared NOT_YOUR_AGENCY sentence.
    const src = SRC('agency', 'agency.service.ts');
    expect(src).toContain('await this.sight.assertAgency(user, agencyId);');
    expect(src).not.toContain("['manager', 'super_admin', 'admin', 'closer'].includes(role)");
    expect(SRC('common', 'customer-sight.ts')).toContain('throw new ForbiddenException(NOT_YOUR_AGENCY)');
  });
});
