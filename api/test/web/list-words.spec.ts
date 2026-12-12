import { readFileSync } from 'fs';
import { join } from 'path';
import { CALL_OR_TEXT_OPEN as SERVER_WORDS, planCategory } from '../../src/dashboard/plan-rows.rules';
import {
  CALL_OR_TEXT_OPEN, PLAN_CATEGORIES, callOrTextOpen, countByCategory, planCategoryKey, planCategoryName,
} from '../../../web/src/utils/planCategory';
import { ACTIVITY_LINES, countActivities, type ActivityKind } from '../../../web/src/utils/activityToday';
import {
  KEPT_BACK, NOT_RECORDED, assignedText, calendarDay, contactLines, leadBriefText, talksText, type LeadBrief,
} from '../../../web/src/utils/leadBrief';
import { REPORT_TYPES } from '../../../web/src/utils/reportTypes';
import { textMatches } from '../../../web/src/utils/textMatch';

/**
 * The words and counts the lists of the Dashboard, Activity Plan and CRM 360 print (2026-12-08). The
 * rules are run; the pages are read only for "is the search box there", which nothing else can say.
 */

/** Every kind of plan the table can hold, the old ones included. */
const PLANS = [
  ...REPORT_TYPES.map((t) => ({ workflowTemplate: t.template, communicationType: t.callOrText ?? null, plannedCommunicationType: null })),
  { workflowTemplate: 'call_appointment', communicationType: null, plannedCommunicationType: 'text' },
  { workflowTemplate: 'call_appointment', communicationType: null, plannedCommunicationType: null },
  { workflowTemplate: 'call_followup' }, { workflowTemplate: 'onboarding' }, { workflowTemplate: null }, {},
] as any[];

describe('the category of an activity', () => {
  it('offers the ten types in their own words, then the two that are left over', () => {
    expect(REPORT_TYPES).toHaveLength(10);
    expect(PLAN_CATEGORIES.map((c) => c.label)).toEqual([...REPORT_TYPES.map((t) => t.label), 'Call or text not chosen', 'Other or no category']);
    expect(new Set(PLAN_CATEGORIES.map((c) => c.key)).size).toBe(12);
  });

  it('every plan has exactly one, so the counts beside the choices add up to the list', () => {
    const counts = countByCategory(PLANS);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(PLANS.length);
    for (const key of Object.keys(counts)) expect(PLAN_CATEGORIES.map((c) => c.key)).toContain(key);
    for (const t of REPORT_TYPES) expect(counts[t.key]).toBeGreaterThan(0);
  });

  it('a call and a text are two categories; nothing is named "Call / Text"', () => {
    const call = { workflowTemplate: 'call_appointment', communicationType: 'call' } as any;
    const text = { workflowTemplate: 'call_appointment', communicationType: 'text' } as any;
    expect(planCategoryKey(call)).not.toBe(planCategoryKey(text));
    for (const p of PLANS) expect(planCategoryName(p)).not.toMatch(/call\s*\/\s*text/i);
  });

  it('a call or text nobody chose says so, in the server\'s words', () => {
    const open = { workflowTemplate: 'call_appointment' } as any;
    expect(CALL_OR_TEXT_OPEN).toBe(SERVER_WORDS);
    expect([callOrTextOpen(open), planCategoryName(open), planCategory(open)]).toEqual([true, SERVER_WORDS, SERVER_WORDS]);
    expect(callOrTextOpen({ ...open, plannedCommunicationType: 'call' })).toBe(false);
  });
});

describe('Total Salespeople Activity Today', () => {
  const rows = (['visit', 'visit', 'call', 'text', 'text', 'text', 'office'] as ActivityKind[]).map((kind) => ({ kind }));

  it('each number is the length of its list, and the numbers add up to the total', () => {
    const n = countActivities(rows);
    for (const l of ACTIVITY_LINES) expect([l.label, l.of(n)]).toEqual([l.label, rows.filter((r) => r.kind === l.kind).length]);
    expect(ACTIVITY_LINES.reduce((a, l) => a + l.of(n), 0)).toBe(n.total);
    expect(n.total).toBe(rows.length);
  });

  it('an answer from before the split: what it called "Call / Text" were phone calls', () => {
    const old = { visitAgency: 1, callText: 5, officeVisit: 2, total: 8 };
    expect(ACTIVITY_LINES.map((l) => l.of(old))).toEqual([1, 5, 0, 2]);
  });
});

describe('what is known about a lead', () => {
  const brief = (b: Partial<LeadBrief> = {}): LeadBrief => ({
    nationality: null, purpose: null, assigned: { how: 'not_recorded', by: null, at: null }, restricted: false,
    contact: { contacted: false, firstAt: null, lastAt: null }, discussed: [], discussedTotal: 0, next: null, deal: null, ...b,
  });
  const words = (b: LeadBrief) => leadBriefText(b).filter(Boolean).join(' | ');

  it('says "not recorded" and never guesses who assigned it', () => {
    expect(assignedText(brief().assigned)).toBe('Automatic or manual: not recorded');
    expect(assignedText({ how: 'automatic', by: 'Zoho', at: null })).toBe('Automatic, from Zoho');
    expect(assignedText({ how: 'by_person', by: 'Daniel', at: null })).toBe('Manual, by Daniel');
    expect(assignedText({ how: 'nobody', by: null, at: null })).toBe('Not assigned to a seller yet');
    // the online-lead rules (2026-12-10): on arrival nobody's name; a proposal applied by a manager names them
    expect(assignedText({ how: 'automatic', by: null, at: null, rule: 'Russian-speaking' })).toBe('Automatic, by the online rules');
    expect(assignedText({ how: 'automatic', by: 'Nina', at: null, rule: 'Russian-speaking' })).toBe('Automatic, applied by Nina');
    expect(words(brief())).toContain(NOT_RECORDED);
    expect(words(brief())).toContain('Not contacted yet');
  });

  it('a customer the reader may not open is "kept back", never "not contacted"', () => {
    const kept = words(brief({ restricted: true, contact: null }));
    expect(kept).toContain(KEPT_BACK);
    expect(kept).not.toMatch(/contacted/i);
  });

  it('the first and the last contact; one line when there was one', () => {
    const a = '2026-12-02T03:05:00.000Z', b = '2026-12-07T09:40:00.000Z';
    expect(contactLines({ contacted: true, firstAt: a, lastAt: b })).toEqual([expect.stringMatching(/^First .*2026/), expect.stringMatching(/^Last .*2026/)]);
    expect(contactLines({ contacted: true, firstAt: a, lastAt: a })).toHaveLength(1);
    expect(contactLines({ contacted: false, firstAt: null, lastAt: null })).toEqual([]);
  });

  it('says how many talks are not in the list', () => {
    const t = { at: '2026-12-07T09:40:00.000Z', how: 'Call', by: 'Kim', text: 'Wants a sea view' };
    expect(talksText({ discussed: [t], discussedTotal: 1 })).not.toContain('more');
    expect(talksText({ discussed: [t], discussedTotal: 4 })).toContain('+ 3 more on the customer page');
  });

  it('the search finds every word a reader sees, in any order', () => {
    const b = brief({
      nationality: 'Polish', purpose: 'Investment', contact: { contacted: true, firstAt: null, lastAt: '2026-12-07T09:40:00.000Z' },
      discussed: [{ at: '2026-12-07T09:40:00.000Z', how: 'Call', by: 'Kim', text: 'Wants a sea view' }], discussedTotal: 1,
      next: { kind: 'task', id: 't1', date: '2026-12-10', time: '14:00', what: 'Send the quotation', who: 'Kim', overdue: false, others: 0 },
      deal: { id: 'd1', bookingNo: 'BK-12', stage: 'Negotiation', others: 0 },
    });
    for (const q of ['view SEA', 'polish investment', 'quotation kim', 'negotiation bk-12']) expect([q, textMatches(leadBriefText(b), q)]).toEqual([q, true]);
    expect(textMatches(leadBriefText(b), 'polish mountain')).toBe(false);
  });

  it('the next step opens its day on the Activity Calendar, and that page reads the day', () => {
    expect(calendarDay('2026-12-10')).toBe('/appointments?view=calendar&date=2026-12-10');
    const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AppointmentPage.tsx'), 'utf8');
    expect(page).toMatch(/get\('date'\)/);
  });
});

describe('a search box in every list the Dashboard and CRM 360 open', () => {
  const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
  const web = (...p: string[]) => strip(readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8'));
  const part = (src: string, from: string, to = '\n}\n') => {
    const at = src.indexOf(from);
    expect([from, at > -1]).toEqual([from, true]);
    return src.slice(at, src.indexOf(to, at));
  };

  it('the lists with a file of their own', () => {
    for (const f of ['DashboardTodayVisits', 'ActivityPlanTable', 'BookingQuotationsPanel', 'dashboard/AgencyTable', 'dashboard/NewCustomersDialog']) {
      expect([f, web('components', ...`${f}.tsx`.split('/')).includes('<SearchField')]).toEqual([f, true]);
    }
    expect(web('components', 'dashboard', 'ActivityTodayDialog.tsx')).toContain('<ActivityPlanTable');
  });

  it('the dialogs of the Dashboard: each holds a searchable list', () => {
    const page = web('pages', 'DashboardPage.tsx');
    for (const d of ['compDrill', 'planDrill', 'agencyDrill', 'sellerDrill', 'holdDrill']) {
      expect([d, /<SearchField|<ActivityPlanTable|<AgencyTable/.test(part(page, `<ListDialog open={!!${d}}`, '</ListDialog>'))]).toEqual([d, true]);
    }
  });

  it('CRM 360: the visits, the customers of a stage, the holding deals and the tables of the page', () => {
    const page = web('pages', 'Crm360FlowPage.tsx');
    for (const f of ['export function PicVisitModal(', 'function ActivityTable(', 'function DetailTable(', 'function HoldingTable(', 'function LeadListModal(']) {
      expect([f, part(page, f).includes('<SearchField')]).toEqual([f, true]);
    }
  });

  it('a visit of CRM 360 shows what the seller wrote and its mark, and a chosen figure can be narrowed to the missing reports', () => {
    const page = web('pages', 'Crm360FlowPage.tsx');
    expect(part(page, 'function VisitLine(')).toMatch(/<VisitMark v=\{v\} \/>[\s\S]*<WrittenReport text=\{v\.written\}/);
    expect(part(page, 'export function PicVisitModal(')).toContain('Report missing (${missing})');
  });
});
