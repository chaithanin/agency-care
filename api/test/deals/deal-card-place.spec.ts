import { readFileSync } from 'fs';
import { join } from 'path';
import { OWN_PLACE_MAP, VISIT_PLACES, agencyMapUrl, mapsSearch, visitPlaceOf } from '../../src/office-visit/visit-place.rules';
import { VISIT_LOCATIONS } from '../../src/office-visit/office-visit.service';

/**
 * The deal card as one thing, and where the visit was with a pin (owner, 2026-12-30):
 * "Please fix this to be a more nicer visual and clear as 1 thing and clear information organise view
 * professionals. Plus add Show the location of meeting example marina office or loveit showroom or
 * agency office location. Or projects location. Pin. So we can see we was also there".
 * Answers: "Picked place + pin", "Add Love It showroom", and "Its need to be easy not complicated and
 * fast adding".
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');
const api = (...p: string[]) => readFileSync(join(__dirname, '../../src', ...p), 'utf8');

describe('where a visit was (visit-place.rules)', () => {
  it('a visit with nothing else said was at Marina Office, as every visit has defaulted to', () => {
    expect(visitPlaceOf({})).toEqual({ kind: 'office', label: 'Marina Office', mapUrl: OWN_PLACE_MAP.office });
    expect(visitPlaceOf({ location: 'office' }).label).toBe('Marina Office');
    // The owner's own Google Maps link for Marina Golden Bay (2026-12-31), share tracking dropped.
    // Love It Showroom is in the same place, so it opens the same pin under its own name.
    expect(OWN_PLACE_MAP.office).toBe('https://maps.app.goo.gl/EFQZZA6zUpg585B17');
    expect(visitPlaceOf({}).mapUrl).toBe('https://maps.app.goo.gl/EFQZZA6zUpg585B17');
    expect(visitPlaceOf({ location: 'showroom' })).toEqual({
      kind: 'showroom', label: 'Love It Showroom', mapUrl: 'https://maps.app.goo.gl/EFQZZA6zUpg585B17',
    });
    // the retired Branch is still one of our places, not a project or an agency
    expect(visitPlaceOf({ location: 'branch' }).kind).toBe('office');
  });

  it('Love It Showroom is a place of its own', () => {
    expect(visitPlaceOf({ location: 'showroom' })).toEqual({ kind: 'showroom', label: 'Love It Showroom', mapUrl: OWN_PLACE_MAP.showroom });
  });

  it("the agency's office: its name, at its saved map position", () => {
    const p = visitPlaceOf({ location: 'agency' }, { agency: { name: 'Agency 033 Realty', latitude: 7.89, longitude: 98.39 } });
    expect(p.kind).toBe('agency');
    expect(p.label).toBe('Agency 033 Realty office');
    expect(p.mapUrl).toBe(mapsSearch('7.89,98.39'));
  });

  it('an agency with no saved position is found by its address; with neither there is nothing to open', () => {
    expect(agencyMapUrl({ name: 'Agency A', address: '12 Rawai Rd' })).toBe(mapsSearch('Agency A 12 Rawai Rd'));
    expect(agencyMapUrl({ name: 'Agency A', latitude: 0, longitude: 0 })).toBeNull(); // 0,0 is the sea, not a position
    expect(visitPlaceOf({ location: 'agency' }, { agency: { name: 'Agency A' } }).mapUrl).toBeNull();
    expect(visitPlaceOf({ location: 'agency' }).label).toBe('Agency office');
  });

  it('a project: the projects visited by name, the map at the first one and its area', () => {
    const p = visitPlaceOf({ location: 'project' }, { projects: [{ name: 'The Title Rawai', location: 'Rawai' }, { name: 'Wyndham' }] });
    expect(p).toEqual({ kind: 'project', label: 'The Title Rawai, Wyndham', mapUrl: mapsSearch('The Title Rawai Rawai') });
    // an appointment's project visit says so by its meeting type
    expect(visitPlaceOf({ meetingMode: 'project_visit' }, { projects: [{ name: 'Wyndham' }] }).label).toBe('Wyndham');
    // the old form typed the project's name
    expect(visitPlaceOf({ location: 'project', locationDetail: 'Love It Phuket' })).toEqual({ kind: 'project', label: 'Love It Phuket', mapUrl: mapsSearch('Love It Phuket') });
    expect(visitPlaceOf({ location: 'project' })).toEqual({ kind: 'project', label: 'Project', mapUrl: null });
  });

  it('NEGATIVE: an online meeting has no place and no pin, whatever its location says', () => {
    expect(visitPlaceOf({ meetingMode: 'online_meeting', location: 'project' }, { projects: [{ name: 'Wyndham' }] }))
      .toEqual({ kind: 'online', label: 'Online meeting', mapUrl: null });
  });

  it('the map link is an escaped Google Maps search, never a raw string', () => {
    expect(mapsSearch('A & B / C')).toBe('https://www.google.com/maps/search/?api=1&query=A%20%26%20B%20%2F%20C');
  });

  it('the server accepts every place the forms offer, and keeps the old ones', () => {
    for (const k of VISIT_PLACES) expect(VISIT_LOCATIONS).toContain(k);
    expect(VISIT_LOCATIONS).toContain('branch');
    const svc = api('office-visit', 'office-visit.service.ts');
    expect(svc).toContain("location: VISIT_LOCATIONS.includes(dto.location) ? dto.location : 'office',");
    // an edit cannot store a place create would refuse
    expect(svc).toContain('if (data.location !== undefined && !(VISIT_LOCATIONS as readonly string[]).includes(data.location)) delete data.location;');
  });
});

describe('the board sends each card its place', () => {
  const svc = api('deals', 'deals.service.ts');

  it('reads what the place needs with the visits, and one read each for agencies and projects', () => {
    expect(svc).toContain('location: true, locationDetail: true, agencyId: true,');
    expect(svc).toMatch(/this\.prisma\.agency\.findMany\(\{ where: \{ id: \{ in: placeAgencyIds \} \}, select: \{ id: true, name: true, latitude: true, longitude: true, address: true \} \}\)\)\.catch\(\(\) => \[\]\)/);
    expect(svc).toMatch(/this\.prisma\.project\.findMany\(\{ where: \{ id: \{ in: placeProjectIds \} \}, select: \{ id: true, name: true, location: true \} \}\)\)\.catch\(\(\) => \[\]\)/);
    expect(svc).toMatch(/completed: v\.status === 'completed',\s*place: placeOf\(v\),/);
  });
});

describe('picking the place is one tap', () => {
  const lists = web('api', 'officeVisits.ts');
  const add = web('components', 'AddVisitDialog.tsx');
  const old = web('components', 'OfficeVisitDialog.tsx');

  it('the same four places on both forms, Marina Office first and already chosen', () => {
    expect(lists).toMatch(/\{ key: 'office', label: 'Marina Office' \},\s*\{ key: 'showroom', label: 'Love It Showroom' \},\s*\{ key: 'agency', label: 'Agency office' \},\s*\{ key: 'project', label: 'Project' \},/);
    expect(lists).toContain("export const PICKABLE_LOCATIONS = LOCATIONS.filter((l) => l.key !== 'branch');");
    expect(add).toContain("const [place, setPlace] = useState<string>('office');");
    expect(add).toContain('{PICKABLE_LOCATIONS.map((l) => (');
    expect(old).toContain('{PICKABLE_LOCATIONS.map((l) => <ToggleButton key={l.key} value={l.key}>{l.label}</ToggleButton>)}');
  });

  it('Add information sends it, starts again at Marina Office, and asks nothing on an activity', () => {
    expect(add).toMatch(/projectId: show\('projectId'\) \? project\?\.id \?\? null : null,\s*location: place,/);
    expect(add).toContain("setUnitNo(''); setPlace('office');");
    expect(add).toMatch(/\{!asActivity && \(\s*<Stack[^>]*>\s*<Typography[^>]*>Where<\/Typography>/);
  });

  it('NEGATIVE: no extra field to type - the place is buttons only', () => {
    const where = add.slice(add.indexOf('>Where</Typography>'), add.indexOf('</ToggleButtonGroup>', add.indexOf('>Where</Typography>')));
    expect(where).not.toMatch(/TextField|Autocomplete|required/);
  });
});

describe('the card is one thing', () => {
  const page = web('pages', 'DealsPage.tsx');
  const pin = web('components', 'deal', 'VisitPlacePin.tsx');

  it('one column on every screen: no side column for the seller', () => {
    expect(page).not.toContain("gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(0, 1fr) 200px' }");
    expect(page).not.toContain('<SellerPanel');
  });

  it('the seller, where and when, the photos and the report sit in one box, in that order', () => {
    const box = page.slice(page.indexOf('<SellerFaces deal={d} names={names} />'), page.indexOf('<SellerReportText report={d.sellerReport} names={names} />'));
    expect(box).toContain('<VisitPlacePin place={d.latestVisit.place} />');
    expect(box).toMatch(/<PhotoStrip photos=\{d\.latestVisit\.photos\}/);
    expect(page.indexOf('<SellerReportText report={d.sellerReport} names={names} />')).toBeLessThan(page.indexOf('<DealFollowUp followUp={d.followUp} />'));
  });

  it('who and how much at the top; what is next at the bottom', () => {
    const top = page.indexOf("{d.value > 0 ? `${money(d.value)} · ` : ''}{d.unitCount} {d.unitCount === 1 ? 'unit' : 'units'}");
    expect(top).toBeGreaterThan(0);
    expect(top).toBeLessThan(page.indexOf('<SellerFaces deal={d} names={names} />'));
    expect(page.indexOf('<DealAdded at={d.createdAt} />')).toBeGreaterThan(page.indexOf('<DealFollowUp followUp={d.followUp} />'));
  });

  it('the faces stay large (2026-12-08) and a deal with no report says so', () => {
    expect(page).toMatch(/sx=\{\{ width: 44, height: 44,/);
    expect(page).toContain('No report yet. Open the deal to write one.');
    expect(page).toContain('<DealLastActivity last={deal.lastActivity} />');
  });

  it('the pin opens the map in a new tab, and does not open the deal as well', () => {
    expect(pin).toContain('target="_blank" rel="noopener noreferrer"');
    expect(pin).toContain('onClick={(e) => e.stopPropagation()}');
  });

  it('NEGATIVE: a place with no map link is not a link', () => {
    expect(pin).toMatch(/if \(!place\.mapUrl\) \{\s*return \(\s*<Tooltip title=\{online \? 'Held online' : 'No map link for this place yet'\}>/);
  });
});
