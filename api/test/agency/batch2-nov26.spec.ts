import { readFileSync } from 'fs';
import { join } from 'path';
import { can, capabilities, OnboardingActor } from '../../src/agency-onboarding/onboarding-permissions';

/**
 * The second batch of the owner's 2026-11-26 requests: onboarding (#13), Sale Status (#14), the
 * Booking Holding tab (#9). The Sold Deals match (#10) is pinned in deal-match.rules.spec.ts.
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const api = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('onboarding — a manager can act on every phase (owner decision, 2026-11-26)', () => {
  const manager: OnboardingActor = { userId: 'u1', role: 'manager' };
  const seller: OnboardingActor = { userId: 'u2', role: 'seller' };

  it('every phase capability, 1 to 7', () => {
    // capForPhase in agency-onboarding.service.ts — phase N is gated by exactly one of these
    for (const cap of ['editProfile', 'editCommunication', 'editVenio', 'editMarketing', 'editAgreement', 'editMaterials', 'editActivity'] as const) {
      expect([cap, can(manager, cap)]).toEqual([cap, true]);
    }
  });

  it('and the work inside a phase: documents, report, visits', () => {
    for (const cap of ['uploadDocument', 'editReport', 'editVisit'] as const) expect(can(manager, cap)).toBe(true);
  });

  it('CONTROL — the bank account stays System Admin only, even for a manager (it is where money is paid)', () => {
    expect(can(manager, 'editBank')).toBe(false);
    expect(can({ userId: 'a', role: 'system_admin' }, 'editBank')).toBe(true);
  });

  it('CONTROL — nothing widened for anybody else', () => {
    expect(can(seller, 'editMaterials')).toBe(false);
    expect(can(seller, 'editAgreement')).toBe(false);
    expect(can({ userId: 'v', role: 'viewer' }, 'editProfile')).toBe(false);
  });

  it('the page reads the same table, so its buttons follow', () => {
    expect(capabilities(manager).editMaterials).toBe(true);
    expect(api('agency-onboarding', 'agency-onboarding.service.ts')).toMatch(/case 6: return 'editMaterials'/);
  });

  it('the seven phases wrap instead of scrolling sideways, so nothing is clipped (2026-12-10)', () => {
    // The scrolling box still clipped: StepButton's negative margins were cut off at the top and
    // bottom by the box that scrolled, and its scrollbar lay across the labels. Now a wrapping grid.
    const detail = web('components', 'onboarding', 'OnboardingDetail.tsx');
    expect(detail).toContain("gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))'");
    expect(detail).toContain('<PhaseTracker d={d} current={phase}');
    expect(detail).not.toMatch(/<Stepper|<StepButton/);
    expect(detail).not.toContain("overflowX: 'auto', pb: 1");
  });
});

describe('Sale Status — every number opens its data (#14)', () => {
  const page = web('pages', 'SaleStatusPage.tsx');

  it('each summary card sets the filter that yields its rows', () => {
    for (const f of ["showRows('with')", "showRows('without')", "showRows('disagree')", "showRows('')"]) expect(page).toContain(f);
    // a card without a click would be a number that opens nothing
    const cards = (page.match(/<Card label=/g) ?? []).length;
    expect(cards).toBe(8);
    expect((page.match(/onClick=\{\(\) => showRows\(/g) ?? []).length).toBe(cards);
  });

  it('the agency figures open the records: deals filtered to the agency, its Booking and Mango tabs', () => {
    expect(page).toContain('nav(`/deals?agencyId=${encodeURIComponent(agencyId)}`)');
    expect(page).toContain("openTab(r.agencyId, 'Booking')");
    expect(page).toContain("openTab(r.agencyId, 'Mango Sales')");
  });

  it('a click inside a row does not also open the agency behind the row', () => {
    expect(page).toMatch(/onClick=\{\(e\) => \{ e\.stopPropagation\(\); onClick\(\); \}\}/);
  });

  it('the agency page opens on the asked tab — and never on one the role cannot see', () => {
    const detail = web('pages', 'AgencyDetailPage.tsx');
    expect(detail).toMatch(/if \(t === 'Mango Sales' && can\(user, MANGO_SALES_ROLES\)\) return t;/);
    expect(detail).toMatch(/if \(t === 'Booking' && can\(user, BOOKING_TAB_ROLES\)\) return t;/);
  });
});

describe('Booking → Holding reads the board (#9)', () => {
  it('the panel asks the same route the report strip and CRM 360° use', () => {
    const panel = web('components', 'BoardHoldingPanel.tsx');
    expect(panel).toContain("'/reports/period-snapshot/rows', { params: { figure: 'holding'");
    expect(web('pages', 'BookingHubPage.tsx')).toMatch(/tab === 'holding' && <><BoardHoldingPanel \/>/);
  });

  it('that route\'s holding rows come from the shared holding bucket', () => {
    expect(api('report', 'report.service.ts')).toMatch(/status: \{ in: HOLDING_STAGE_KEYS \}/);
  });
});

describe('Sold Deals — the Mango match uses the deal\'s linked project (#10)', () => {
  // Moved 2026-12-08: Sale Status now takes its Mango sales from RoomSalesService.
  it('both readers fall back to the project picked from the master list', () => {
    for (const f of [api('deals', 'deals.service.ts'), api('work-ledger', 'room-sales.service.ts')]) {
      expect(f).toMatch(/d\.projectName \|\| \(d\.projectId \? projectName(Of)?\.get\(d\.projectId\) \?\? null : null\)/);
    }
  });
});
