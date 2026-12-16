import { readFileSync } from 'fs';
import { join } from 'path';
import {
  NO_DATES, byPeople, chosenDates, datesApply, datesParams, dayOf, isChosenDay, onDates, peopleOf, projectsOf,
} from '../../../web/src/utils/listFilters';

/**
 * #40 (owner, 2026-12-16): "From–to date search on every page; filter by project or seller", on every
 * list page that lacked one. One look everywhere: `components/FromToDates`, empty until somebody
 * chooses, so a page reads as it did until a date is picked; `PeopleFilterSelect` for sellers; a
 * plain Project select. The rules are `utils/listFilters.ts`; the server's halves are held by
 * test/fixes/date-range-every-page.spec.ts.
 */
const WEB = join(__dirname, '..', '..', '..', 'web', 'src');
const API = join(__dirname, '..', '..', 'src');
const read = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf8');

describe('the rules', () => {
  it('a day being typed, or one that does not exist, is not a day yet', () => {
    expect(isChosenDay('2026-12-16')).toBe(true);
    for (const d of ['', '0002-12-16', '0202-12-16', '2026-02-30', '2026-13-01', '16/12/2026']) expect(isChosenDay(d)).toBe(false);
  });

  it('nothing chosen is null; a backwards range says so; each end may stay open', () => {
    expect(chosenDates(NO_DATES)).toBeNull();
    expect(chosenDates({ from: '0020-01-01', to: '' })).toBeNull();
    expect(chosenDates({ from: '2026-12-10', to: '2026-12-01' })).toBe('backwards');
    expect(chosenDates({ from: '2026-12-01', to: '' })).toEqual({ from: '2026-12-01', to: '' });
    expect(chosenDates({ from: '', to: '2026-12-01' })).toEqual({ from: '', to: '2026-12-01' });
  });

  it('a day is read in Bangkok: a timestamp by its Bangkok day, a date-only value as itself', () => {
    expect(dayOf('2026-12-15T18:30:00.000Z')).toBe('2026-12-16'); // 01:30 on the 16th in Bangkok
    expect(dayOf('2026-12-15T16:59:59.000Z')).toBe('2026-12-15');
    expect(dayOf('2026-12-15')).toBe('2026-12-15');
    expect(dayOf('2026-12-15T00:00:00.000Z')).toBe('2026-12-15'); // a @db.Date column
    expect(dayOf(null)).toBeNull();
    expect(dayOf('nonsense')).toBeNull();
  });

  it('every row passes while nothing is chosen, or while the range runs backwards', () => {
    expect(onDates(null, null)).toBe(true);
    expect(onDates('2020-01-01', 'backwards')).toBe(true);
  });

  it('each end counts in full; an open end does not bound; a row with no date is out once dates are chosen', () => {
    const r = chosenDates({ from: '2026-12-01', to: '2026-12-15' });
    expect(onDates('2026-11-30T16:59:00.000Z', r)).toBe(false); // 23:59 on 30 Nov in Bangkok
    expect(onDates('2026-11-30T17:00:00.000Z', r)).toBe(true); // midnight 1 Dec in Bangkok
    expect(onDates('2026-12-15T16:59:00.000Z', r)).toBe(true);
    expect(onDates('2026-12-15T17:00:00.000Z', r)).toBe(false);
    expect(onDates(null, r)).toBe(false);
    expect(onDates('2030-01-01', chosenDates({ from: '2026-12-01', to: '' }))).toBe(true);
    expect(onDates('2000-01-01', chosenDates({ from: '', to: '2026-12-01' }))).toBe(true);
  });

  it('what is sent to the server: the ends chosen, never a backwards pair', () => {
    expect(datesParams(null)).toEqual({});
    expect(datesParams('backwards')).toEqual({});
    expect(datesParams(chosenDates({ from: '2026-12-01', to: '' }))).toEqual({ from: '2026-12-01' });
    expect(datesParams(chosenDates({ from: '2026-12-01', to: '2026-12-02' }))).toEqual({ from: '2026-12-01', to: '2026-12-02' });
    expect(datesApply(null)).toBe(false);
    expect(datesApply('backwards')).toBe(false);
    expect(datesApply(chosenDates({ from: '2026-12-01', to: '' }))).toBe(true);
  });

  it('the people and projects a list names, once each, in order; a name is kept over a blank', () => {
    const rows = [
      { p: { id: 'u2', name: 'Zed' }, proj: 'B' },
      { p: { id: 'u1', name: null }, proj: ' A ' },
      { p: { id: 'u1', name: 'Ann' }, proj: 'B' },
      { p: null, proj: null },
    ];
    expect(peopleOf(rows, (r) => r.p)).toEqual([{ id: 'u1', name: 'Ann' }, { id: 'u2', name: 'Zed' }]);
    expect(projectsOf(rows, (r) => r.proj)).toEqual(['A', 'B']);
  });

  it('a Seller filter with nobody picked lets everyone through; with somebody, only them', () => {
    expect(byPeople('u1', [])).toBe(true);
    expect(byPeople(null, [])).toBe(true);
    expect(byPeople('u1', ['u1', 'u2'])).toBe(true);
    expect(byPeople('u3', ['u1'])).toBe(false);
    expect(byPeople(null, ['u1'])).toBe(false);
  });
});

/** The pages given a From–To by #40, the date it reads, and how it filters. */
const PAGES: { file: string[]; what: string; server: boolean }[] = [
  { file: ['pages', 'PaymentsPage.tsx'], what: 'Next due', server: false },
  { file: ['pages', 'DepositTrackingPage.tsx'], what: 'Deposit date', server: false },
  { file: ['pages', 'LeadsRegistrationReportPage.tsx'], what: 'Registered', server: false },
  { file: ['pages', 'HelpRequestsPage.tsx'], what: 'Made', server: true },
  { file: ['pages', 'GeneralSupportPanel.tsx'], what: 'Opened', server: true },
  { file: ['pages', 'MaterialRequestsPanel.tsx'], what: 'Made', server: true },
  { file: ['pages', 'AgencyApprovalsPage.tsx'], what: 'Sent', server: true },
  { file: ['pages', 'AgencyTransfersPage.tsx'], what: 'Requested', server: true },
  { file: ['pages', 'SaleAssessmentPage.tsx'], what: 'Assessed', server: true },
  { file: ['pages', 'PromotionsPage.tsx'], what: 'Running', server: true },
  { file: ['pages', 'NewsFeedPage.tsx'], what: 'Published', server: true },
];

describe('every page uses the one From–To', () => {
  it.each(PAGES.map((p) => [p.file.join('/'), p] as const))('%s', (_name, p) => {
    const src = read(...p.file);
    expect(src).toContain("import FromToDates from '../components/FromToDates';");
    expect(src).toContain(`<FromToDates what="${p.what}" value={dates}`);
    expect(src).toContain("backwards={range === 'backwards'}");
    expect(src).toMatch(/from '\.\.\/utils\/listFilters';/);
    // no date boxes of its own beside the shared ones
    expect(src).not.toMatch(/type="date" label="From"/);
    if (p.server) {
      // a capped list: the dates go to the server, so they reach past the rows already read
      expect(src).toContain('datesParams(range)');
    } else {
      // the whole list is already in the browser
      expect(src).toContain('onDates(');
    }
  });

  it('the shared box is the one Agencies → Scores uses, and still says when From is after To', () => {
    const box = read('components', 'FromToDates.tsx');
    expect(box).toContain('From is after To.');
    expect(box).toContain("aria-label=\"Clear the dates\"");
  });
});

describe('a Seller filter never shows a seller more than their own', () => {
  it('Payments, Deposits and the Leads report: management only, over the rows the server already sent', () => {
    for (const f of ['PaymentsPage.tsx', 'DepositTrackingPage.tsx', 'LeadsRegistrationReportPage.tsx']) {
      const src = read('pages', f);
      expect(src).toContain('const management = useIsManagement();');
      expect(src).toMatch(/\{management && \(\s*<PeopleFilterSelect /);
    }
    expect(read('pages', 'PaymentsPage.tsx')).toContain('byPeople(r.sellerId, management ? sellers : [])');
    expect(read('pages', 'DepositTrackingPage.tsx')).toContain('byPeople(d.lead?.assignedTo?.id, management ? reps : [])');
    expect(read('pages', 'LeadsRegistrationReportPage.tsx')).toContain('const picked = management ? owners : NOBODY;');
  });

  it('Sale Assessment: a reviewer only, and the server applies it only for a reviewer', () => {
    const src = read('pages', 'SaleAssessmentPage.tsx');
    expect(src).toContain("...(isReviewer && sellers.length ? { saleOwnerId: sellers.join(',') } : {})");
    expect(src).toMatch(/\{isReviewer && \(\s*<PeopleFilterSelect /);
    const svc = readFileSync(join(API, 'sale-assessment', 'sale-assessment.service.ts'), 'utf8');
    expect(svc.split('q.saleOwnerId && canReview(this.actorRole(user)) ? sellersWhere(q.saleOwnerId) : {}')).toHaveLength(3);
  });

  it('Booking: management picks sellers; everybody may pick a project; the server ANDs its sight on top', () => {
    const src = read('pages', 'BookingPage.tsx');
    expect(src).toContain("...(bkProject ? { project: bkProject } : {}), ...(manage && bkSellers.length ? { sellers: bkSellers.join(',') } : {}),");
    expect(src).toMatch(/\{manage && \(\s*<PeopleFilterSelect label="Seller"/);
    expect(src).toContain('<TextField select size="small" label="Project" value={bkProject}');
    const svc = readFileSync(join(API, 'booking', 'booking.service.ts'), 'utf8');
    expect(svc.split('if (inSight) andAlso(where, inSight);')).toHaveLength(3);
    expect(svc).not.toContain('if (inSight) where.AND = [inSight];');
  });
});

describe('the counts follow the list', () => {
  it('Payments: the tiles add up the deals shown', () => {
    expect(read('pages', 'PaymentsPage.tsx')).toContain('const totals = useMemo(() => shown.reduce(');
  });

  it('the Leads report: the figures count the leads the dates and owners leave', () => {
    const src = read('pages', 'LeadsRegistrationReportPage.tsx');
    expect(src).toContain('const total = inScope.length;');
    expect(src).toContain('const byState = inScope.filter((l) =>');
  });

  it('Help Requests: the counters are asked for the same dates as the list', () => {
    expect(read('pages', 'HelpRequestsPage.tsx'))
      .toContain("api.get('/help-requests/dashboard', { params: { ...days, ...(categoryFilter ? { category: categoryFilter } : {}) } })");
  });

  it('Promotions: the project and the dates are kept in the address and cleared with the rest', () => {
    const src = read('pages', 'PromotionsPage.tsx');
    expect(src).toContain("['status', 'category', 'search', 'from', 'to', 'project'].forEach((k) => n.delete(k));");
    expect(src).toContain('if (projectId) params.projectId = projectId;');
  });
});
