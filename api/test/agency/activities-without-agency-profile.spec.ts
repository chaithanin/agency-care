import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';
import { missingAgencyProfile } from '../../src/agency/agency-profile.util';

/**
 * The owner, 2027-01-02, with an Office Visit that would not save ("Please complete Agency
 * Information before creating activities — missing: Last Sale Date, Last Units Sold, Total Units
 * Sold, Office Type, Agency Photos (at least 1), Number of Sales Agents, Existing Project /
 * Relationship"):
 *
 *   "I can't save this visit, BCS system ask me to fill missing information, but I have no that
 *    information, that agency didn't sale for us. Please fix it remove the restrictions of those
 *    questions we cannot log the data to the system"
 *
 * So no activity waits for the agency's profile: an office visit, a Matrix cell (Plan, Call, LINE,
 * Visit, …) or a deal. The profile is still asked for where it belongs - the agency's own page and
 * its onboarding - and adding a NEW agency keeps its own rule (agency.service.ts create).
 */
const src = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const OFFICE_VISIT = src('office-visit', 'office-visit.service.ts');
const MATRIX = src('agency-matrix', 'agency-matrix.service.ts');
const DEALS = src('deals', 'deals.service.ts');
const AGENCY = src('agency', 'agency.service.ts');

describe('an activity is saved whatever the agency\'s profile still lacks', () => {
  it.each([
    ['office visits', OFFICE_VISIT],
    ['Matrix activities', MATRIX],
    ['deals', DEALS],
  ])('%s: no profile check, no "complete Agency Information first"', (_what, s) => {
    expect(s).not.toContain('AGENCY_PROFILE_INCOMPLETE');
    expect(s).not.toContain('Please complete Agency Information before creating activities');
    expect(s).not.toContain('missingAgencyProfile(');
    expect(s).not.toContain('AGENCY_PROFILE_REQUIRED');
  });

  it('the Matrix page does not stop on it either', () => {
    const page = web('pages', 'AgencyMatrixPage.tsx');
    expect(page).not.toContain('profile-status');
    expect(page).not.toContain('Please complete Agency Information before creating activities');
    // the agency's details stay one tap away in the dialog
    expect(page).toContain('aria-label="View / edit agency details" onClick={() => setAgencyInfo(cell.agency.id)}');
  });

  it('a Call marked on the Matrix for an agency that has not sold yet is saved', async () => {
    // the agency of the screenshot: no sales, no office type, no photos, no agents, no relationship
    const thin = { id: 'ag-1', name: 'Devin Thai Co., Ltd.', province: 'Chonburi', zone: 'Pattaya', ownerName: 'K. Devin', phone: '0812345678' };
    expect(missingAgencyProfile(thin as never).length).toBeGreaterThan(0);
    const prisma = {
      agency: { findUnique: jest.fn().mockResolvedValue(thin) },
      agencyActivityMark: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({ id: 'mk-1' }) },
      visitPlan: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), update: jest.fn() },
      visitCheckin: { findFirst: jest.fn().mockResolvedValue(null) },
    } as any;
    const svc = new AgencyMatrixService(prisma, { save: jest.fn() } as any, { emitChange: jest.fn() } as any);
    jest.spyOn(svc as any, 'resolveEmployeeId').mockResolvedValue('emp-1');
    jest.spyOn(svc as any, 'syncVisitPlan').mockResolvedValue(null);
    const user = { id: 'u-1', role: 'sales', activeRole: 'sales' };
    await expect((svc as any).upsertMark(user, { agencyId: 'ag-1', employeeId: 'emp-1', date: '2099-01-15', activityType: 'call', status: 'done' }))
      .resolves.toBeDefined();
    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalled();
  });
});

describe('what stays', () => {
  it('adding a new agency keeps its own rule, with "fill it in later" for the New Agency visit', () => {
    expect(AGENCY).toContain("if (!opts.profileLater && process.env.AGENCY_PROFILE_REQUIRED !== 'off') {");
  });

  it('the list of details asked for is unchanged, still read by the agency page and the onboarding', () => {
    expect(src('agency-onboarding', 'onboarding-catalogue.ts')).toContain('missingAgencyProfile(agency)');
    for (const field of ['Last Sale Date', 'Office Type', 'Number of Sales Agents']) {
      expect(src('agency', 'agency-profile.util.ts')).toContain(field);
    }
  });
});
