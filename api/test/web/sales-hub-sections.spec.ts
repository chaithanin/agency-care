import { readFileSync } from 'fs';
import { join } from 'path';
import {
  HUB_ROWS, HUB_SECTIONS, TEMPLATE_CAMPAIGNS, sectionFrom, sectionRequest, sectionRows, sectionsFor, templateCampaigns, templateRows,
} from '../../../web/src/pages/management/salesHub';
import { seesBookings } from '../../../web/src/auth/roleAccess';

/**
 * Management › Sales Team Tasks gets the team's other shelves (owner, 2026-12-15, feedback #13):
 * Files, Memo SOP, Booking, Marketing materials, Meetings, Announcements, Text templates,
 * Management request. Each is a module that already exists: its newest rows from its OWN list
 * endpoint, and a way to its OWN page. A section must never show what the person cannot already
 * open - so it is offered exactly to whom that page is offered today.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const keys = (u: { role: string; activeRole?: string } | null) => sectionsFor(u).map((s) => s.key);

const EVERYONE = ['files', 'memo-sop', 'meetings', 'announcements', 'text-templates', 'management-request'];

describe('the eight sections the owner asked for', () => {
  it('are there, in the order asked, each with the page it opens', () => {
    expect(HUB_SECTIONS.map((s) => s.label)).toEqual([
      'Files', 'Memo SOP', 'Booking', 'Marketing materials', 'Meetings', 'Announcements', 'Text templates', 'Management request',
    ]);
    expect(Object.fromEntries(HUB_SECTIONS.map((s) => [s.key, s.to]))).toEqual({
      files: '/management/documents', 'memo-sop': '/regulations', booking: '/bookings', 'marketing-materials': '/inventory',
      meetings: '/management/meetings', announcements: '/news', 'text-templates': '/promotion-messages', 'management-request': '/help-requests',
    });
  });
});

describe('who is offered which section', () => {
  it('a seller (and a team leader, who is a seller): Booking too (owner, 2026-12-16), but not Marketing materials, whose page a seller cannot open', () => {
    expect(keys({ role: 'sales', activeRole: 'sales' })).toEqual(['files', 'memo-sop', 'booking', 'meetings', 'announcements', 'text-templates', 'management-request']);
  });
  it('a closer: Booking and Marketing materials too - all eight', () => {
    expect(keys({ role: 'closer', activeRole: 'closer' })).toEqual(HUB_SECTIONS.map((s) => s.key));
  });
  it('HR or marketing: Marketing materials (their route tree has it); not Booking, whose page lets in only management and the sales team', () => {
    for (const role of ['hr', 'marketing']) {
      expect(keys({ role, activeRole: role })).toEqual(['files', 'memo-sop', 'marketing-materials', 'meetings', 'announcements', 'text-templates', 'management-request']);
    }
  });
  it('management, by either role: all eight', () => {
    for (const u of [{ role: 'manager' }, { role: 'admin' }, { role: 'super_admin' }, { role: 'sales', activeRole: 'manager' }, { role: 'manager', activeRole: 'sales' }]) {
      expect(keys(u)).toEqual(HUB_SECTIONS.map((s) => s.key));
    }
  });
  it('Booking is offered exactly to whom the Booking page lets in (seesBookings)', () => {
    for (const role of ['sales', 'closer', 'staff', 'read_only', 'manager', 'admin', 'super_admin', 'hr', 'marketing', 'support', 'agency_support']) {
      const u = { role, activeRole: role };
      expect([role, keys(u).includes('booking')]).toEqual([role, seesBookings(u)]);
    }
  });
  it('nobody signed in: nothing; an address naming a section the person may not open opens nothing', () => {
    expect(sectionsFor(null)).toEqual([]);
    expect(sectionFrom('booking', { role: 'hr', activeRole: 'hr' })).toBeNull();
    expect(sectionFrom('booking', { role: 'sales', activeRole: 'sales' })?.label).toBe('Booking');
    expect(sectionFrom('marketing-materials', { role: 'sales', activeRole: 'sales' })).toBeNull();
    expect(sectionFrom('files', { role: 'sales', activeRole: 'sales' })?.label).toBe('Files');
    expect(sectionFrom('nope', { role: 'manager' })).toBeNull();
  });

  describe('the rule matches where each page is mounted', () => {
    const APP = WEB('App.tsx');
    const managerTree = APP.slice(APP.indexOf('{isManager ? ('), APP.indexOf('        ) : ('));
    const salesTree = APP.slice(APP.indexOf('        ) : ('), APP.indexOf('        )}', APP.indexOf('        ) : (')));
    const forEveryone = APP.slice(APP.indexOf('        )}', APP.indexOf('        ) : (')));
    const route = (tree: string, path: string) => tree.includes(`<Route path="${path}" `);

    it('"everyone": a seller has the route as well as management', () => {
      for (const s of HUB_SECTIONS.filter((x) => x.who === 'everyone')) {
        expect([s.to, route(salesTree, s.to) || route(forEveryone, s.to)]).toEqual([s.to, true]);
        expect([s.to, route(managerTree, s.to) || route(forEveryone, s.to)]).toEqual([s.to, true]);
      }
    });
    it('"above_sales": only the manager route tree has it', () => {
      for (const s of HUB_SECTIONS.filter((x) => x.who === 'above_sales')) {
        expect(route(managerTree, s.to)).toBe(true);
        expect(route(salesTree, s.to) || route(forEveryone, s.to)).toBe(false);
      }
    });
    it('"sales_team": every signed-in person has the route; the page lets in management and the sales team, the same rule', () => {
      expect(HUB_SECTIONS.filter((x) => x.who === 'sales_team').map((x) => x.to)).toEqual(['/bookings']);
      expect(route(forEveryone, '/bookings')).toBe(true);
      expect(WEB('pages', 'BookingHubPage.tsx')).toContain('<ManagementOnly page="Booking" orSalesTeam');
      expect(WEB('auth', 'managementAccess.tsx')).toContain('if (orSalesTeam && can(user, SALES_TEAM_ROLES)) return <>{children}</>;');
      expect(WEB('pages', 'management', 'salesHub.ts')).toContain("(s.who === 'sales_team' && seesBookings(user))");
    });
  });
});

describe('each section reads its module\'s own list, so whose rows they are is that list\'s rule', () => {
  it('the endpoint each module page itself reads', () => {
    const today = '2026-12-15';
    expect(sectionRequest('files', today).url).toBe('/company-documents');
    expect(WEB('pages', 'management', 'DocumentsPage.tsx')).toContain("'/company-documents'");
    expect(sectionRequest('memo-sop', today).url).toBe('/regulations');
    expect(WEB('pages', 'RegulationsPage.tsx')).toContain("'/regulations'");
    expect(sectionRequest('booking', today)).toEqual({ url: '/bookings', params: { from: '2026-09-16' } });
    expect(WEB('pages', 'BookingPage.tsx')).toContain("'/bookings'");
    expect(sectionRequest('marketing-materials', today).url).toBe('/inventory/overview');
    expect(WEB('api', 'inventory.ts')).toContain("'/inventory/overview'");
    expect(sectionRequest('meetings', today)).toEqual({ url: '/meetings/feed', params: { pageSize: HUB_ROWS, page: 0 } });
    expect(WEB('components', 'news', 'MeetingFeed.tsx')).toContain("'/meetings/feed'");
    expect(sectionRequest('announcements', today).url).toBe('/announcements');
    expect(WEB('pages', 'NewsFeedPage.tsx')).toContain("'/announcements'");
    expect(sectionRequest('text-templates', today).url).toBe('/promotions');
    expect(WEB('pages', 'PromotionMessagesPage.tsx')).toContain("'/promotions'");
    expect(sectionRequest('management-request', today)).toEqual({ url: '/help-requests', params: { limit: HUB_ROWS } });
    expect(WEB('pages', 'HelpRequestsPage.tsx')).toContain("'/help-requests'");
  });

  it('the component sends exactly that, and the messages only of campaigns the promotions list gave', () => {
    const c = WEB('pages', 'management', 'SalesHubSections.tsx');
    expect(c).toContain('const sections = sectionsFor(user);');
    expect(c).toContain("const open = sectionFrom(sp.get('section'), user);");
    expect(c).toContain('await api.get<unknown>(req.url, { params: req.params })');
    expect(c).toContain('const campaigns = templateCampaigns(r.data);');
    expect(c).toMatch(/`\/promotion-messages\/promotions\/\$\{encodeURIComponent\(c\.id\)\}`, \{ params: \{ scope: 'external' \} \}/);
  });

  it('Sales Team Tasks shows them above the tasks', () => {
    const page = WEB('pages', 'management', 'SalesTasksPage.tsx');
    expect(page).toContain("import SalesHubSections from './SalesHubSections';");
    expect(page.indexOf('<SalesHubSections />')).toBeGreaterThan(0);
    expect(page.indexOf('<SalesHubSections />')).toBeLessThan(page.indexOf('<MgmtSearchBar'));
  });
});

describe('rows', () => {
  it('Files: the newest documents, each opening on the Documents page', () => {
    const rows = sectionRows('files', { rows: Array.from({ length: 7 }, (_, i) => ({ id: `d${i}`, title: `Doc ${i}`, category: 'job_description', uploadedByName: 'Nok', uploadedAt: '2026-12-01T03:00:00Z' })) });
    expect(rows).toHaveLength(HUB_ROWS);
    expect(rows[0]).toEqual({ id: 'd0', title: 'Doc 0', sub: 'Job description · Nok', when: '2026-12-01T03:00:00Z', to: '/management/documents?open=d0' });
  });

  it('Memo SOP: nothing that has only a draft; the ones not yet acknowledged say so', () => {
    const rows = sectionRows('memo-sop', [
      { id: 'r1', title: 'Draft only', currentVersion: null },
      { id: 'r2', title: 'Closing SOP', docNumber: 'SOP-7', category: 'sales_sop', currentVersion: 2, effectiveDate: '2026-12-01', isAcknowledged: false },
    ]);
    expect(rows).toEqual([{ id: 'r2', title: 'SOP-7 · Closing SOP', sub: 'Sales SOP', when: '2026-12-01', chip: 'Not acknowledged', to: '/regulations?id=r2' }]);
  });

  it('Booking and Marketing materials open their pages; the materials running low come first', () => {
    expect(sectionRows('booking', { items: [{ id: 'b1', bookingNo: 'BK-1', projectDisplay: 'Sea View', unit: 'A-12', customerName: 'Mr Lee', saleName: 'Ann', bookingDate: '2026-12-10', status: 'confirmed' }] }))
      .toEqual([{ id: 'b1', title: 'BK-1 · Sea View · A-12', sub: 'Mr Lee · Ann', when: '2026-12-10', chip: 'Confirmed', to: '/bookings' }]);
    const mats = sectionRows('marketing-materials', { items: [
      { id: 'm1', code: 'FL', name: 'Flyer', unit: 'pcs', total: 900, low: false },
      { id: 'm2', code: 'BR', name: 'Brochure', unit: 'pcs', total: 3, low: true },
    ] });
    expect(mats.map((m) => [m.id, m.sub, m.chip])).toEqual([['m2', '3 pcs in stock', 'Low stock'], ['m1', '900 pcs in stock', null]]);
  });

  it('Meetings, Announcements (published only) and Management request open the one record', () => {
    expect(sectionRows('meetings', { rows: [{ id: 'mt1', title: 'Monday', typeLabel: 'Morning meeting', meetingDate: '2026-12-15', startTime: '09:00' }] })[0])
      .toMatchObject({ title: 'Monday', sub: 'Morning meeting', time: '09:00', to: '/management/meetings/mt1' });
    expect(sectionRows('announcements', [
      { id: 'a0', title: 'My draft', status: 'draft' },
      { id: 'a1', title: 'Holiday', status: 'published', category: 'hr', isPinned: false, isRead: false, publishedAt: '2026-12-14T02:00:00Z' },
    ])).toEqual([{ id: 'a1', title: 'Holiday', sub: 'HR', when: '2026-12-14T02:00:00Z', chip: 'New', to: '/news?id=a1' }]);
    expect(sectionRows('management-request', [{ id: 'h1', subject: 'Price approval', requestNo: 'HR-9', category: 'pricing_approval', status: 'in_progress', requesterName: 'Ann', createdAt: '2026-12-14T02:00:00Z' }])[0])
      .toEqual({ id: 'h1', title: 'Price approval', sub: 'HR-9 · Pricing approval · Ann', when: '2026-12-14T02:00:00Z', chip: 'In progress', to: '/help-requests?id=h1' });
  });

  it('Text templates: only the first campaigns the person was given, their external messages, newest first, ready to copy', () => {
    const promos = [{ id: 'p1', title: 'Year-end' }, { id: 'p2', title: 'Launch' }, { id: 'p3', title: 'Old' }, { id: 'p4', title: 'Older' }];
    const campaigns = templateCampaigns(promos);
    expect(campaigns).toHaveLength(TEMPLATE_CAMPAIGNS);
    expect(templateCampaigns({ items: promos })).toEqual(campaigns);
    const rows = templateRows(campaigns, [
      { messages: [{ id: 'm1', scope: 'external', title: null, body: '\nSpecial price this week\nCall us', updatedAt: '2026-12-10T00:00:00Z' }] },
      null,
      { messages: [{ id: 'm2', scope: 'internal', title: 'Team only', body: 'x', updatedAt: '2026-12-12T00:00:00Z' }, { id: 'm3', scope: 'external', title: 'Launch text', body: 'Hello', updatedAt: '2026-12-11T00:00:00Z' }] },
    ]);
    expect(rows).toEqual([
      { id: 'm3', title: 'Launch text', sub: 'Old', when: '2026-12-11T00:00:00Z', to: '/promotion-messages', copy: 'Hello' },
      { id: 'm1', title: 'Special price this week', sub: 'Year-end', when: '2026-12-10T00:00:00Z', to: '/promotion-messages', copy: '\nSpecial price this week\nCall us' },
    ]);
  });

  it('an answer of an unexpected shape is no rows, not a broken page', () => {
    for (const k of ['files', 'memo-sop', 'booking', 'marketing-materials', 'meetings', 'announcements', 'management-request'] as const) {
      expect(sectionRows(k, null)).toEqual([]);
      expect(sectionRows(k, { unexpected: true })).toEqual([]);
    }
  });
});
