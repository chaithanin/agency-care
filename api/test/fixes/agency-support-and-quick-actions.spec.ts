import { readFileSync } from 'fs';
import { join } from 'path';
import {
  REQUEST_TABS, SUPPORT_CAP, SUPPORT_CATEGORY, isOpenRequest, pathForRequest, pathForTab, tabForPath,
} from '../../../web/src/utils/agencyRequests';
import { CLOSED_STAGES, KIND_LABEL } from '../../src/agency-requests/agency-requests.rules';
import { KIND_CAP } from '../../src/agency-requests/agency-requests.service';
import { HELP_CATEGORIES } from '../../src/help-request/help-request.service';
import { CallingService } from '../../src/calling/calling.service';

/**
 * Two asks of 2026-12-05 about agencies:
 *
 *   "Add another topic data here as General request support"  (the Agency Requests page)
 *   "add button on each agency to be able to assign task or visit or call, can press easily and
 *    create activities"  (the agency lists)
 */
const WEB = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');

describe('General Request Support on Agency Requests', () => {
  it('is a help request category the server accepts', () => {
    expect(SUPPORT_CATEGORY).toBe('general_support');
    expect(HELP_CATEGORIES).toContain('general_support');
    // the request form names it
    expect(WEB('components', 'RequestHelpDialog.tsx')).toContain("general_support: 'General Request Support'");
  });

  it('has its own tab, and the tab is the URL', () => {
    expect(REQUEST_TABS.map((t) => t.key)).toContain('support');
    expect(pathForTab('support')).toBe('/advertising?tab=support');
    expect(tabForPath('/advertising', '?tab=support')).toBe('support');
    // a request path still wins over the query
    expect(tabForPath('/advertising/x1', '?tab=support')).toBe('advertising');
  });

  it('a support request opens on Help Requests, where it is accepted and closed', () => {
    expect(pathForRequest('support', 'h1')).toBe('/help-requests?id=h1');
    expect(WEB('pages', 'HelpRequestsPage.tsx')).toContain("sp.get('id')");
  });

  // the All list is the server's since 2026-12-10 (api/src/agency-requests, test/agency-requests)
  it('is in the All list with the other kinds, open until done', () => {
    expect(KIND_LABEL.support).toBe('General support');
    expect(CLOSED_STAGES.support).toEqual(['completed', 'cancelled', 'rejected']);
    for (const stage of CLOSED_STAGES.support) expect(isOpenRequest('support', stage)).toBe(false);
    expect(isOpenRequest('support', 'pending')).toBe(true);
    expect(isOpenRequest('support', 'waiting')).toBe(true);
  });

  it('All reads the same requests as the tab: this category, and at least as many as the tab shows', () => {
    const svc = readFileSync(join(__dirname, '../../src/agency-requests/agency-requests.service.ts'), 'utf8');
    expect(svc).toContain("const SUPPORT_CATEGORY = 'general_support';");
    expect(svc).toContain('[{ category: SUPPORT_CATEGORY, status: this.stageWhere(\'support\', opts.status) }]');
    expect(KIND_CAP).toBeGreaterThanOrEqual(SUPPORT_CAP);
  });

  it('the page has the tab, loads support requests into All, and the panel can ask for one', () => {
    const page = WEB('pages', 'AgencyRequestsPage.tsx');
    expect(page).toContain("{tab === 'support' && <GeneralSupportPanel />}");
    expect(page).toContain('agencyRequestsApi.list({ status, q: q || undefined, from: from || undefined, to: to || undefined })');
    const panel = WEB('pages', 'GeneralSupportPanel.tsx');
    // #40 (2026-12-16): the From–To days chosen on the panel go with the same request
    expect(panel).toContain("api.get<SupportListRow[]>('/help-requests', { params: { category: SUPPORT_CATEGORY, limit: SUPPORT_CAP, ...JSON.parse(daysKey) } })");
    expect(panel).toMatch(/<RequestHelpDialog[\s\S]{0,200}defaultCategory=\{SUPPORT_CATEGORY\} pickAgency/);
    // the request form sends the agency picked in it
    expect(WEB('components', 'RequestHelpDialog.tsx')).toContain('...(pickAgency && !context.agencyId && agency ? { agencyId: agency.id } : {}),');
  });
});

describe('task, visit and call on every agency', () => {
  const QA = WEB('components', 'agency', 'AgencyQuickActions.tsx');

  it('three buttons: the task form on the agency, Add Visit on the agency, and a call', () => {
    expect(QA).toMatch(/<AddTaskDialog[\s\S]{0,120}agencyId=\{agency\.id\}/);
    expect(QA).toContain('<AddVisitDialog open={open === \'visit\'} agencyId={agency.id}');
    expect(QA).toContain("{open === 'call' && <AgencyCallDialog");
  });

  it('a call dials the number and is saved against the agency', () => {
    expect(QA).toContain('href={number.trim() ? `tel:${number.trim()}` : undefined}');
    expect(QA).toMatch(/api\.post\('\/calls', \{[\s\S]{0,120}agencyId: agency\.id/);
  });

  it('is on both agency lists, rows and phone cards', () => {
    for (const page of ['AgenciesPage.tsx', 'SalesAgencyListPage.tsx']) {
      const src = WEB('pages', page);
      expect(src.match(/<AgencyQuickActions agency=\{\{ id: a\.id, name: a\.name, phone: a\.phone \}\}/g)?.length).toBe(2);
    }
  });

  describe('the call keeps what was said', () => {
    const run = async (dto: Record<string, unknown>) => {
      let data: any = null;
      const prisma: any = {
        employee: { findFirst: async () => ({ id: 'e1' }) },
        callHistory: { create: async (q: any) => { data = q.data; return { id: 'c1', ...q.data }; } },
      };
      const svc = new CallingService(prisma, {} as any);
      await svc.log({ id: 'u1', role: 'sales' } as any, dto);
      return data;
    };

    it('a hand-logged call stores the note as its summary, on the agency it was made to', async () => {
      const d = await run({ agencyId: 'a1', toNumber: '0812345678', status: 'completed', durationSec: 120, note: '  Will send two customers Saturday  ', provider: 'manual' });
      expect(d).toMatchObject({ agencyId: 'a1', employeeId: 'e1', status: 'completed', durationSec: 120, summary: 'Will send two customers Saturday', provider: 'manual' });
    });

    it('no note, no summary; and a provider call never takes one from the body', async () => {
      expect((await run({ agencyId: 'a1', status: 'missed' })).summary).toBeUndefined();
      expect((await run({ agencyId: 'a1', provider: 'twilio', note: 'x' })).summary).toBeUndefined();
    });

    it('a long note is cut to 2000 characters', async () => {
      expect((await run({ agencyId: 'a1', note: 'y'.repeat(2500) })).summary).toHaveLength(2000);
    });
  });
});
