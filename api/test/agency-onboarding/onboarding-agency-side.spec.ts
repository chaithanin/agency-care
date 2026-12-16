import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { AGENCY_INBOX_PATH, UNIFIED_INBOX_PATH, agencyChatLinks } from '../../src/agency-onboarding/onboarding-agency.rules';
import { AgencyOnboardingService } from '../../src/agency-onboarding/agency-onboarding.service';
import { visible } from '../../src/inbox/inbox.rules';
import {
  agencyChatLinks as webChatLinks, giveMaterialsPath, materialPresetFrom, whatsappUrl,
} from '../../../web/src/utils/onboardingAgency';

/**
 * #44 Onboarding (owner, 15 Dec 2026): the agency's side of its onboarding - "reassigning the seller",
 * "giving materials", "the agency's info and activities" and "a link to its chats". Each one reuses
 * what was there: the seller route that had no button, the Marketing Material Request flow, the agency
 * page's cards and timeline, and the Inbox's own pages.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
type Row = Record<string, any>;

const manager = { userId: 'u-m', role: 'manager' as const, employeeId: null };
const seller = { userId: 'u-s', role: 'seller' as const, employeeId: 'e-s' };

// ─── a link to its chats ──────────────────────────────────────────────────────

describe('the agency\'s Inbox chats, as links', () => {
  it('an agency chat opens in the Agency Inbox, anything else in the Unified Inbox', () => {
    const at = new Date('2026-12-14T03:00:00Z');
    expect(agencyChatLinks([
      { id: 'c1', channel: 'line', name: 'Baan Dee group', contactType: 'agency', lastAt: at, groupKind: 'group' },
      { id: 'c 2', channel: 'whatsapp', name: null, contactType: 'customer', lastAt: at },
    ])).toEqual([
      { id: 'c1', channel: 'line', name: 'Baan Dee group', lastAt: at, group: true, space: 'agency', path: `${AGENCY_INBOX_PATH}?chat=c1` },
      { id: 'c 2', channel: 'whatsapp', name: null, lastAt: at, group: false, space: 'online', path: `${UNIFIED_INBOX_PATH}?chat=c%202` },
    ]);
    expect(agencyChatLinks(undefined)).toEqual([]);
  });

  function svcWith(inboxConversation?: Row) {
    const prisma: Row = {};
    if (inboxConversation) prisma.inboxConversation = inboxConversation;
    return new AgencyOnboardingService(prisma as never, { log: async () => {} } as never);
  }

  it('reads only the chats the Inbox shows, of this agency, newest first', async () => {
    let asked: Row | null = null;
    const svc = svcWith({ findMany: async (a: Row) => { asked = a; return [{ id: 'c1', channel: 'line', name: 'X', contactType: 'agency', lastAt: new Date(), groupKind: null }]; } });
    const res = await svc.chats('ag1');
    expect(asked!.where).toEqual({ AND: [visible(), { agencyId: 'ag1' }] });
    expect(asked!.orderBy).toEqual({ lastAt: 'desc' });
    expect(asked!.take).toBe(10);
    expect(res.inbox.map((c) => c.path)).toEqual(['/agency-inbox?chat=c1']);
  });

  it('no Inbox, or a failing one, is no chats - never a broken onboarding page', async () => {
    expect(await svcWith().chats('ag1')).toEqual({ inbox: [] });
    expect(await svcWith({ findMany: async () => { throw new Error('down'); } }).chats('ag1')).toEqual({ inbox: [] });
  });

  it('the route asks whether this person sees the onboarding first', () => {
    const c = SRC('agency-onboarding', 'agency-onboarding.controller.ts');
    const route = c.slice(c.indexOf("@Get(':agencyId/chats')"), c.indexOf("@Post(':agencyId/start')"));
    expect(route).toMatch(/await this\.svc\.assertSees\(user, agencyId\);\s+return this\.svc\.chats\(agencyId\);/);
  });

  it('LINE, LINE OA, the group chat and WhatsApp, the way the agency page links them', () => {
    const links = webChatLinks({ lineId: '@kate', lineOa: 'baandee', groupChatLink: '', whatsapp: '+66 81-234 5678' }, 'https://line.me/R/ti/g/abc');
    expect(links.map((l) => [l.kind, l.url, l.channel])).toEqual([
      ['line', 'https://line.me/R/ti/p/~kate', 'line'],
      ['lineOa', 'https://line.me/R/ti/p/@baandee', 'line'],
      // the agency's own group chat is empty, so the one recorded in Phase 2 of the onboarding
      ['lineGroup', 'https://line.me/R/ti/g/abc', 'line'],
      ['whatsapp', 'https://wa.me/66812345678', 'whatsapp'],
    ]);
    expect(webChatLinks({ groupChatLink: 'https://line.me/R/ti/g/own' }, 'https://line.me/R/ti/g/abc')[0].url).toBe('https://line.me/R/ti/g/own');
  });

  it('only http(s) links: a stored value that is not one is left out', () => {
    expect(webChatLinks({ lineId: 'javascript:alert(1)', groupChatLink: 'ask Kate', whatsapp: 'none' })).toEqual([]);
    expect(webChatLinks(null)).toEqual([]);
    expect(whatsappUrl('')).toBeNull();
  });

  it('the header shows them, and only the Inbox pages this person is offered', () => {
    const panel = WEB('components', 'onboarding', 'OnboardingAgencyPanel.tsx');
    expect(panel).toContain('`/agency-onboarding/${agencyId}/chats`');
    expect(panel).toContain("c.space === 'agency' ? seesAgencyInbox(user) : seesOnlineSale(user)");
    // an opened LINE or WhatsApp counts in the agency's "Chats opened", as on the agency page
    expect(panel).toContain('`/agencies/${agencyId}/log-communication`');
    expect(WEB('components', 'onboarding', 'OnboardingDetail.tsx')).toContain('<OnboardingChatLinks agencyId={agencyId} d={d} />');
  });
});

// ─── reassigning the seller ───────────────────────────────────────────────────

describe('reassigning the seller', () => {
  function make() {
    const state = { updates: [] as Row[], audit: [] as unknown[][] };
    const names: Record<string, string> = { 'e-old': 'Kate', 'e-new': 'Somchai' };
    const prisma = {
      agencyOnboardingPhase: {
        findUnique: async () => ({ id: 'ph1', agencyId: 'ag1', employeeId: 'e-old', checklist: {}, data: {} }),
        update: async (a: { data: Row }) => { state.updates.push(a.data); return a.data; },
      },
      employee: { findUnique: async (a: { where: { id: string } }) => (names[a.where.id] ? { name: names[a.where.id] } : null) },
    };
    const svc = new AgencyOnboardingService(prisma as never, { log: async (...a: unknown[]) => { state.audit.push(a); } } as never);
    jest.spyOn(svc, 'syncAutoTasks').mockResolvedValue(undefined);
    jest.spyOn(svc, 'detail').mockResolvedValue({ ok: true } as never);
    return { svc, state };
  }

  it('a seller cannot', async () => {
    const { svc, state } = make();
    await expect(svc.assignSeller(seller as never, 'ag1', 'e-new')).rejects.toBeInstanceOf(ForbiddenException);
    expect(state.updates).toHaveLength(0);
  });

  it('a manager can, and it is kept in the History as Assigned Seller, from one name to the other', async () => {
    const { svc, state } = make();
    await svc.assignSeller(manager as never, 'ag1', 'e-new');
    expect(state.updates).toEqual([{ employeeId: 'e-new' }]);
    expect(state.audit).toEqual([['u-m', expect.any(String), 'agency_onboarding', 'ag1',
      expect.objectContaining({ kind: 'assigned', field: 'Assigned Seller', before: 'Kate', after: 'Somchai', role: 'manager' })]]);
    expect(svc.syncAutoTasks).toHaveBeenCalledWith('ag1');
  });

  it('the button is there, for managers only, until the onboarding is completed', () => {
    const detail = WEB('components', 'onboarding', 'OnboardingDetail.tsx');
    expect(detail).toContain('{d.can?.reassign && !d.completedAt && (');
    expect(detail).toContain('<OnboardingSellerDialog agencyId={agencyId}');
    const dialog = WEB('components', 'onboarding', 'OnboardingSellerDialog.tsx');
    expect(dialog).toContain('api.patch<OnbDetail>(`/agency-onboarding/${agencyId}/seller`, { employeeId: picked.id })');
    expect(dialog).toContain("params: { position: 'sales,closer' }");
    // the route it calls is the one that checks `reassign` and logs the change
    expect(SRC('agency-onboarding', 'agency-onboarding.controller.ts')).toContain("@Patch(':agencyId/seller')");
  });
});

// ─── giving materials ─────────────────────────────────────────────────────────

describe('giving materials', () => {
  it('opens the Marketing Material Request form for the agency', () => {
    expect(giveMaterialsPath('ag 1')).toBe('/material-requests?new=1&agency=ag%201');
  });

  it('the form is opened for the agency the address names, with its name from the navigation state', () => {
    const state = { materials: { agency: { id: 'ag1', name: 'Baan Dee', code: 'A1' }, purpose: 'Onboarding: marketing package' } };
    expect(materialPresetFrom('?new=1&agency=ag1', state)).toEqual({
      agencyId: 'ag1', preset: { agency: { id: 'ag1', name: 'Baan Dee', code: 'A1' }, purpose: 'Onboarding: marketing package' },
    });
    // a copied link has no state: the page asks for the agency's name itself
    expect(materialPresetFrom('?new=1&agency=ag1', null)).toEqual({ agencyId: 'ag1', preset: null });
    // state about another agency is not trusted for this one
    expect(materialPresetFrom('?new=1&agency=ag2', state)).toEqual({ agencyId: 'ag2', preset: null });
    expect(materialPresetFrom('?agency=ag1', state)).toBeNull();
    expect(materialPresetFrom('', state)).toBeNull();
  });

  it('on Phases 4 and 6, with the agency\'s requests under it, from the material requests\' own list', () => {
    const detail = WEB('components', 'onboarding', 'OnboardingDetail.tsx');
    expect(detail).toContain('{phase === 4 && <GiveMaterialsPanel d={d} purpose="Onboarding: marketing package" />}');
    expect(detail).toContain('{phase === 6 && <GiveMaterialsPanel d={d} purpose="Onboarding: sales materials" />}');
    const panel = WEB('components', 'onboarding', 'OnboardingAgencyPanel.tsx');
    expect(panel).toContain("api.get<MaterialListRow[]>('/material-requests', { params: { agencyId: d.agency.id } })");
    expect(panel).toContain('navigate(giveMaterialsPath(d.agency.id), {');
    expect(SRC('material-request', 'material-request.controller.ts')).toContain("@Query('agencyId') agencyId?: string");
  });

  it('the request page opens the form once, then goes back to its list', () => {
    const page = WEB('pages', 'MaterialRequestsPanel.tsx');
    expect(page).toContain('materialPresetFrom(location.search, location.state)');
    expect(page).toContain("nav(pathForTab('materials'), { replace: true });");
    expect(page).toContain('preset={editing ? null : preset}');
    expect(page).toContain(': preset ? { ...BLANK, agencyId: preset.agency.id, purpose: preset.purpose } : BLANK;');
  });
});

// ─── the agency's info and activities ─────────────────────────────────────────

describe('the agency\'s info and activities', () => {
  const panel = WEB('components', 'onboarding', 'OnboardingAgencyPanel.tsx');

  it('are the agency page\'s own cards and timeline, nothing new', () => {
    for (const reused of [
      "import AgencyTimeline from '../AgencyTimeline';",
      "import AgencyLastVisitCard from '../AgencyLastVisitCard';",
      "import AgencyContactsCard from '../agency/AgencyContactsCard';",
      "import AgencyNotesCard from '../agency/AgencyNotesCard';",
      "import { agencyLinks, mapUrlOf } from '../../utils/agencyLinks';",
    ]) expect(panel).toContain(reused);
    expect(panel).toContain('<AgencyTimeline agencyId={a.id} />');
    expect(panel).toContain('to={`/agencies/${a.id}`}>Open agency page</Button>');
  });

  it('on a tab of their own', () => {
    const detail = WEB('components', 'onboarding', 'OnboardingDetail.tsx');
    expect(detail).toContain('<Tab label="Agency" />');
    expect(detail).toContain('{tab === 4 && <OnboardingAgencyPanel d={d} />}');
  });
});

// ─── checklist topics, on the pages ───────────────────────────────────────────

describe('the topics editor is reachable, for managers', () => {
  it('from the dashboard and from a phase', () => {
    expect(WEB('components', 'onboarding', 'OnboardingDashboard.tsx')).toContain('{data?.can.editChecklist && (');
    const detail = WEB('components', 'onboarding', 'OnboardingDetail.tsx');
    expect(detail).toContain('onEditTopics={d.can?.editChecklist ? () => setTopicsOpen(true) : undefined}');
  });

  it('calls the topics routes', () => {
    const dialog = WEB('components', 'onboarding', 'ChecklistTopicsDialog.tsx');
    for (const route of ["'/onboarding-checklist'", "'/onboarding-checklist/order'", '`/onboarding-checklist/${'])
      expect(dialog).toContain(route);
  });

  it('a change to the topics is in the History of the Onboarding page', () => {
    const history = WEB('utils', 'activityHistory.ts');
    expect(history).toContain("entities: ['agency_onboarding', 'onboarding_checklist']");
    expect(history).toContain("case 'onboarding_checklist': return '/onboarding';");
  });
});
