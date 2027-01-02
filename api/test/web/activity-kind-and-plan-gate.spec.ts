import * as fs from 'fs';
import * as path from 'path';

/**
 * Two things reported on 2026-10-26, both with screenshots.
 *
 * 1. A **Call / Text Report** appeared in the Activity Feed as **Site Visit**, and the report
 *    behind it was headed **Site Visit report**. `home.service.ts` titled every visit report with a
 *    constant, reading nothing from the plan — which has known the kind all along.
 *
 * 2. Clicking a Matrix cell to make a **plan** answered "Please complete Agency Information before
 *    creating activities" and would not continue: 7 fields missing on one agency, 8 on another.
 *    Several of those fields — the photos, the number of sales agents, the existing relationship —
 *    are things somebody learns *by visiting*, so gating the plan on them is a loop with no exit.
 */
const api = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);

const HELPER = fs.readFileSync(api('common', 'activity-label.ts'), 'utf8');
const HOME = fs.readFileSync(api('home', 'home.service.ts'), 'utf8');
const MATRIX = fs.readFileSync(web('pages', 'AgencyMatrixPage.tsx'), 'utf8');
const PROFILE = fs.readFileSync(api('agency', 'agency-profile.util.ts'), 'utf8');

describe('a report is titled by what it actually was', () => {
  // 2026-11-26: the feed now goes one step further and tells a Call from a Text, so the card and the
  // dialog read the plan through `reportHeadline` (feed-describe.rules.ts), which itself starts from
  // `activityKindOf` here. The rule held below is unchanged: ask the plan, never a constant.
  it('the feed card asks the plan instead of saying "Site Visit"', () => {
    expect(HOME).toMatch(/title: reportHeadline\(r\.visitPlan\)/);
    expect(HOME).not.toMatch(/title: 'Site Visit',/);
  });

  it('and so does the report opened from it', () => {
    expect(HOME).toMatch(/title: `\$\{reportHeadline\(r\.visitPlan\)\} report`/);
    expect(HOME).not.toMatch(/title: 'Site Visit report'/);
  });

  it('the report query actually reads the fields the label needs', () => {
    // selecting a narrower set than the helper reads is how this silently goes back to a constant
    const vr = HOME.slice(HOME.indexOf('      vr: async () => {'), HOME.indexOf('      bk: async () => {'));
    expect(vr).toMatch(/workflowTemplate: true/);
    expect(vr).toMatch(/actionType: true/);
    expect(vr).toMatch(/communicationType: true/);
    expect(vr).toMatch(/communicationPlatform: true/);
  });

  it('there is one place that decides the kind, not one per screen', () => {
    expect(HELPER).toMatch(/export function activityKindOf/);
    expect(HELPER).toMatch(/call_appointment: 'call'/);
  });
});

describe('no activity is gated on the agency being complete', () => {
  // A plan went through from 2026-10-26; every other activity from 2027-01-02 (owner: "I can't save
  // this visit ... that agency didn't sale for us. Please fix it remove the restrictions").
  it('the Matrix dialog neither asks for the profile nor stops on it', () => {
    expect(MATRIX).not.toMatch(/needsProfile|profileBlocked|profile-status/);
    expect(MATRIX).not.toContain('Please complete Agency Information before creating activities');
  });

  it('the required list is unchanged — this is about when it is asked, not what it asks', () => {
    for (const field of ['Owner / Contact Person', 'Last Sale Date', 'Office Type', 'Province', 'Zone']) {
      expect(PROFILE).toContain(field);
    }
  });

  it('and the server never enforced it on creation, so nothing there had to change', () => {
    // GET :id/profile-status only reports; no create path calls isAgencyProfileComplete
    const files = ['agency/agency.service.ts', 'agency-matrix/agency-matrix.service.ts'];
    for (const f of files) {
      const src = fs.readFileSync(api(...f.split('/')), 'utf8');
      expect(src).not.toMatch(/isAgencyProfileComplete\(/);
    }
  });
});
