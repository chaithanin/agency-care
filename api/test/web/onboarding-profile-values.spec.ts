import { readFileSync } from 'fs';
import { join } from 'path';
import { profileValue } from '../../../web/src/utils/onboardingProfile';

/**
 * An onboarding's Section 1 shows the agency's own details and changes them there (owner, 2026-12-28:
 * "update the data and the details of the agency from here so when we update from here it will show in
 * the agency data everything is sync"). The values come from the agency record the onboarding detail
 * returns; Edit opens the agency's own Add Agency form, which saves on PATCH /agencies/:id.
 */

const ROOT = join(__dirname, '..', '..', '..');
const DETAIL = readFileSync(join(ROOT, 'web', 'src', 'components', 'onboarding', 'OnboardingDetail.tsx'), 'utf8').replace(/\r\n/g, '\n');
const PHASE1 = DETAIL.slice(DETAIL.indexOf('function Phase1'), DETAIL.indexOf('function DocumentsPanel'));

const AGENCY = {
  name: 'PT 888 PROPERTY Co., Ltd.', ownerName: 'Khun Nok', phone: '0812345678', email: 'pt888@example.test',
  officeType: 'physical_office', province: 'Chonburi', zone: 'Pattaya', photos: ['a.jpg', 'b.jpg'], numSalesAgents: 0,
  existingRelationship: 'have', facebook: 'fb.com/pt888', instagram: '', tiktok: null,
  lastSaleDate: '2026-11-02T00:00:00.000Z', lastUnitsSold: 3, totalUnitsSold: 12, address: '12 Beach Rd',
  latitude: 12.93, longitude: 100.88,
};

describe('each Agency Profile item shows what the agency record holds', () => {
  it.each([
    ['profile_name', 'PT 888 PROPERTY Co., Ltd.'],
    ['profile_owner', 'Khun Nok'],
    ['profile_phone', '0812345678'],
    ['profile_email', 'pt888@example.test'],
    ['profile_office_type', 'Physical Office'],
    ['profile_province', 'Chonburi'],
    ['profile_zone', 'Pattaya'],
    ['profile_photos', '2 photos'],
    ['profile_relationship', 'Have'],
    ['profile_last_sale_date', '2026-11-02'],
    ['profile_last_units', '3'],
    ['profile_total_units', '12'],
    ['profile_address', '12 Beach Rd'],
    ['profile_map', '12.93, 100.88'],
    ['profile_relationship_detail', 'Facebook: fb.com/pt888'],
  ])('%s → %s', (key, want) => {
    expect(profileValue(key, AGENCY)).toBe(want);
  });

  it('a zero is a value, not a gap: "0 sales agents" was keyed in', () => {
    expect(profileValue('profile_sales_agents', AGENCY)).toBe('0');
  });

  it('nothing recorded reads as nothing, never as "null" or "undefined"', () => {
    const empty = { name: '  ', email: null, photos: [], officeType: 'garage', existingRelationship: '', numSalesAgents: null };
    for (const key of ['profile_name', 'profile_email', 'profile_photos', 'profile_office_type', 'profile_relationship',
      'profile_sales_agents', 'profile_map', 'profile_relationship_detail', 'profile_unknown']) {
      expect(profileValue(key, empty)).toBeNull();
    }
  });

  it('the map falls back to the location link when there is no lat/lng', () => {
    expect(profileValue('profile_map', { locationLink: 'https://maps.example.test/x' })).toBe('https://maps.example.test/x');
  });
});

describe('Section 1 changes the agency record itself', () => {
  it('shows each value under its item', () => {
    expect(PHASE1).toContain('profileValue(i.key, d.agency');
    expect(PHASE1).toContain("{value ?? (missing ? 'Not filled in' : '—')}");
  });

  it('Edit opens the Add Agency form on the agency, for whoever may edit the profile', () => {
    expect(PHASE1).toContain('const canEdit = !!d.can?.editProfile;');
    expect(PHASE1).toContain('api.get(`/agencies/${agencyId}`)');
    expect(PHASE1).toContain('<AddAgencyDialog open editFor={editing as never}');
  });

  it('reads the onboarding again once saved, so the OK / Missing marks follow the record', () => {
    expect(PHASE1).toContain('act(() => api.get<OnbDetail>(`/agency-onboarding/${agencyId}`))');
  });

  it('the form box is plain state, not a step of the history (back-forward skill)', () => {
    expect(PHASE1).toMatch(/const \[editing, setEditing\] = useState/);
    expect(PHASE1).not.toContain('usePageState');
  });
});
