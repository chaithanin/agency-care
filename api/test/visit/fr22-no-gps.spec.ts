/**
 * FR22 — a check-in with no GPS is no longer counted as "inside the radius"
 * (owner, 2026-10-17: "แยกเป็น รอตรวจ").
 *
 * ── What it used to do ──────────────────────────────────────────────────────
 *
 * `withinRadius: gpsStatus === 'in_area' || gpsStatus === 'no_gps'`. A check-in with no
 * coordinates on either side — the phone's or the agency's — was stored as verified inside the
 * radius, so the "Successful check-ins" figure claimed a position nobody had checked. Measured on
 * production before the change: of 84 check-ins counted as inside the radius in 2026, at least 11
 * had no coordinates at all.
 *
 * ── What it does now ────────────────────────────────────────────────────────
 *
 * Only a measured distance counts. `no_gps` is neither a success nor a failure: it gets its own
 * count, its own KPI card and its own label, because the visit did happen and it is a manager's
 * job to look at it. The check-in is still never blocked — that was deliberate and is unchanged.
 *
 * The stored column is corrected for history too, so the figure means one thing on both sides of
 * today; `gps_status` identifies exactly which rows were touched, which makes it reversible.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const VISIT = SRC('visit', 'visit.service.ts');
const MIGRATION = SRC('prisma', 'prisma.service.ts');
const REPORT_PAGE = WEB('pages', 'SiteVisitReportPage.tsx');
const DETAIL_PAGE = WEB('pages', 'VisitDetailPage.tsx');
const I18N = WEB('i18n.tsx');

describe('a check-in with no GPS is not inside the radius', () => {
  it('only a measured distance sets the flag', () => {
    expect(VISIT).toContain("withinRadius: gpsStatus === 'in_area',");
    expect(VISIT).not.toContain("gpsStatus === 'in_area' || gpsStatus === 'no_gps'");
  });

  it('and the check-in is still never blocked', () => {
    // The whole point of the original design: record the truth, let a manager judge it.
    expect(VISIT).toContain('ไม่บล็อกการเช็คอินนอกรัศมี');
  });

  it('the person is told at the moment it happens', () => {
    expect(VISIT).toContain('no GPS — the position could not be checked, flagged for manager review');
  });
});

describe('no_gps is counted on its own, not folded into either side', () => {
  it('the daily summary carries its own count', () => {
    expect(VISIT).toContain("checkinNeedsReview: plans.filter((p) => p.checkin && p.checkin.gpsStatus === 'no_gps').length");
  });

  it('which means the summary has to select gpsStatus', () => {
    expect(VISIT).toContain('checkin: { select: { withinRadius: true, gpsStatus: true, photos:');
  });

  it('and so does the report list, so the KPI can be opened', () => {
    expect(VISIT).toContain('withinRadius: true, gpsStatus: true, distanceMeters: true');
  });

  it('the page has a card and a drill-down for it', () => {
    expect(REPORT_PAGE).toContain("checkinNeedsReview: (r) => !!r.checkin && r.checkin.gpsStatus === 'no_gps'");
    expect(REPORT_PAGE).toContain("label=\"No GPS\"");
    expect(REPORT_PAGE).toContain('Check-ins with no GPS — position unverified');
  });

  it('the success KPI still means what it says', () => {
    expect(REPORT_PAGE).toContain('checkinSuccess: (r) => r.checkin?.withinRadius === true');
  });
});

describe('the screen stops calling it a success', () => {
  it('the banner is informational, not green', () => {
    expect(DETAIL_PAGE).toContain("checkin.gpsStatus === 'in_area' ? 'success' : checkin.gpsStatus === 'no_gps' ? 'info' : 'warning'");
    expect(DETAIL_PAGE).not.toContain("checkin.gpsStatus === 'in_area' || checkin.gpsStatus === 'no_gps' ? 'success'");
  });

  it('and it no longer borrows the "in area" label', () => {
    expect(DETAIL_PAGE).toContain("s === 'no_gps' ? 'vd.gpsNoGps'");
    expect(DETAIL_PAGE).not.toContain("s === 'no_gps' ? 'vd.gpsInArea'");
  });

  it('the label exists in both languages', () => {
    expect(I18N).toContain("'vd.gpsNoGps': '⚪ No GPS — needs review'");
    expect(I18N).toContain("'vd.gpsNoGps': '⚪ ไม่มี GPS — รอตรวจ'");
  });
});

describe('history is corrected too, and reversibly', () => {
  it('the stored flag is brought in line with the new meaning', () => {
    expect(MIGRATION).toContain(
      `UPDATE "visit_checkins" SET "within_radius"=false WHERE "gps_status"='no_gps' AND "within_radius"=true`,
    );
  });

  it('it touches only the rows gps_status names, so it can be undone', () => {
    const i = MIGRATION.indexOf('"visit_checkins" SET "within_radius"=false');
    const stmt = MIGRATION.slice(i, i + 200);
    expect(stmt).toContain(`"gps_status"='no_gps'`);
    // never a blanket update: the condition is what makes the change reversible
    expect(stmt).not.toMatch(/SET "within_radius"=false WHERE "within_radius"=true`/);
  });

  it('and it says in the log what it did', () => {
    expect(MIGRATION).toContain('FR22: check-ins with no GPS no longer count as inside the radius');
  });
});
