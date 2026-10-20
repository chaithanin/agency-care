import { missingAgencyProfile, isAgencyProfileComplete } from './agency-profile.util';
import { AgencyService } from './agency.service';

// 2026-09-28: coordinates no longer block work. Everything else the gate asks for is unchanged.

/** An agency with everything filled in — each test takes this and removes one thing. */
const COMPLETE = {
  email: 'hello@example.com',
  ownerName: 'Khun A',
  isNewAgency: false,
  lastSaleDate: '2026-09-01',
  lastUnitsSold: 2,
  totalUnitsSold: 10,
  officeType: 'physical_office',
  province: 'Chonburi',
  zone: 'Pattaya',
  address: '123 Beach Road',
  latitude: 12.9,
  longitude: 100.88,
  photos: [{ url: 'a.jpg' }],
  numSalesAgents: 3,
  existingRelationship: 'no_have',
};

describe('what blocks planning a visit, a report or a deal', () => {
  it('an agency with no coordinates is complete — Sales can carry on', () => {
    const noGps = { ...COMPLETE, latitude: null, longitude: null };
    expect(missingAgencyProfile(noGps)).toEqual([]);
    expect(isAgencyProfileComplete(noGps)).toBe(true);
  });

  it('"Latitude" / "Longitude" are never in the missing list, whatever the office type', () => {
    for (const officeType of ['physical_office', 'booth', 'non_physical', '']) {
      const missing = missingAgencyProfile({ officeType, photos: [] });
      expect(missing).not.toContain('Latitude');
      expect(missing).not.toContain('Longitude');
    }
  });

  it('everything else still blocks, and says exactly what is missing', () => {
    expect(missingAgencyProfile({ ...COMPLETE, email: '' })).toEqual(['Email']);
    expect(missingAgencyProfile({ ...COMPLETE, ownerName: null })).toEqual(['Owner / Contact Person']);
    expect(missingAgencyProfile({ ...COMPLETE, address: '' })).toEqual(['Address']);
    expect(missingAgencyProfile({ ...COMPLETE, province: '' })).toEqual(['Province']);
    expect(missingAgencyProfile({ ...COMPLETE, zone: '' })).toEqual(['Zone']);
    expect(missingAgencyProfile({ ...COMPLETE, officeType: '' })).toEqual(['Office Type']);
    expect(missingAgencyProfile({ ...COMPLETE, photos: [] })).toEqual(['Agency Photos (at least 1)']);
    expect(missingAgencyProfile({ ...COMPLETE, numSalesAgents: null })).toEqual(['Number of Sales Agents']);
    expect(missingAgencyProfile({ ...COMPLETE, existingRelationship: '' })).toEqual(['Existing Project / Relationship']);
  });

  it('a new agency is not asked for sales history; an office with no address still is', () => {
    expect(missingAgencyProfile({ ...COMPLETE, isNewAgency: true, lastSaleDate: null, lastUnitsSold: null, totalUnitsSold: null })).toEqual([]);
    expect(missingAgencyProfile({ ...COMPLETE, lastSaleDate: null })).toEqual(['Last Sale Date']);
  });

  it('a non-physical office is not asked for an address (and never was for coordinates)', () => {
    expect(missingAgencyProfile({ ...COMPLETE, officeType: 'non_physical', address: '', latitude: null, longitude: null })).toEqual([]);
  });

  it('"Have" a relationship → at least one detail is still required', () => {
    expect(missingAgencyProfile({ ...COMPLETE, existingRelationship: 'have' })).toEqual(['At least one relationship detail']);
    expect(missingAgencyProfile({ ...COMPLETE, existingRelationship: 'have', facebook: 'fb.com/x' })).toEqual([]);
  });
});

// The "Get from link" button on the agency form asks the server to read a Google Maps link.
describe('reading coordinates out of a Google Maps link', () => {
  const read = (text: string) => (AgencyService as never as { extractLatLng(t: string): { lat: number; lng: number } | null }).extractLatLng(text);

  it('reads the usual shapes of link', () => {
    expect(read('https://www.google.com/maps/@12.90911,100.88434,17z')).toEqual({ lat: 12.90911, lng: 100.88434 });
    expect(read('https://maps.google.com/?q=12.90911,100.88434')).toEqual({ lat: 12.90911, lng: 100.88434 });
    expect(read('...!3d12.90911!4d100.88434...')).toEqual({ lat: 12.90911, lng: 100.88434 });
    expect(read('12.90911, 100.88434')).toEqual({ lat: 12.90911, lng: 100.88434 });
  });

  it('refuses nonsense and impossible coordinates', () => {
    expect(read('https://maps.app.goo.gl/abc123')).toBeNull(); // short link — only opening it helps
    expect(read('no numbers here')).toBeNull();
    expect(read('99.12345, 200.12345')).toBeNull();
  });
});
