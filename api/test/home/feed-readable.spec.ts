import * as fs from 'fs';
import * as path from 'path';
import {
  bangkokDay, feedKindOf, foldFeed, planChange, platformOf, reportHeadline, shortDay, FOLD_DETAIL_LIMIT,
} from '../../src/home/feed-describe.rules';

/**
 * The Home Activity Feed says what happened, to which agency, and folds the noise (2026-11-26).
 *
 * The report, with two screenshots: a column of "Taisa · Visit Plan — edited Site Visit plan —
 * Changed: checklist", no agency on any of them, and "Call / Text" as one activity when a call and a
 * text message are two. The causes are written up at the top of feed-describe.rules.ts.
 */

const HOME = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'home', 'home.service.ts'), 'utf8');
const PAGE = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'HomePage.tsx'), 'utf8');

describe('a Call / Text plan is a Call or a Text once it is recorded', () => {
  const tpl = { workflowTemplate: 'call_appointment' };

  // 2026-11-30: the recorded wording became past tense ("Called" / "Texted") - see call-or-text.spec.ts.
  it('call and text are different kinds', () => {
    expect(feedKindOf({ ...tpl, communicationType: 'call' })).toEqual({ kind: 'call', label: 'Called', noun: 'Call' });
    expect(feedKindOf({ ...tpl, communicationType: 'text' })).toEqual({ kind: 'text', label: 'Texted', noun: 'Text' });
  });

  it('before anything is recorded or planned it stays "Call / Text" — the feed does not guess', () => {
    expect(feedKindOf(tpl)).toEqual({ kind: 'call_text', label: 'Call / Text', noun: 'Call / Text' });
  });

  it('a visit is still a visit, and a plan with nothing set is still a Site Visit', () => {
    expect(feedKindOf({ workflowTemplate: 'routine_visit' }).label).toBe('Site Visit');
    expect(feedKindOf({}).label).toBe('Site Visit');
  });

  it('the report headline names the platform', () => {
    expect(reportHeadline({ ...tpl, communicationType: 'call', communicationPlatform: 'LINE' })).toBe('Called via LINE');
    expect(reportHeadline({ ...tpl, communicationType: 'call', communicationPlatform: 'Mobile' })).toBe('Called by phone');
    expect(reportHeadline({ ...tpl, communicationType: 'text', communicationPlatform: 'WhatsApp' })).toBe('Texted via WhatsApp');
    expect(reportHeadline({ ...tpl, communicationType: 'text' })).toBe('Texted');
  });

  it('"Others" shows what the person typed, not the word Others', () => {
    expect(platformOf({ communicationPlatform: 'Others', communicationPlatformOther: 'Telegram' })).toBe('Telegram');
    expect(platformOf({ communicationPlatform: 'Others' })).toBe('Other');
    expect(platformOf({})).toBeNull();
  });
});

describe('a plan change reads as a sentence', () => {
  const noun = 'Call plan';

  it('the checklist names the ticked items', () => {
    const checklist = { brochure: true, priceList: false, promotion: false, contract: true, appointmentSet: false, marketingMaterials: false };
    expect(planChange('update', { changes: ['checklist'], checklist }, noun))
      .toEqual({ key: 'checklist', text: 'Checklist: Brochure, Contract (2 of 6)' });
  });

  it('a step, an outcome, a next action', () => {
    expect(planChange('update', { changes: ['workflowSteps'], step: 'agreement', done: true }, noun).text).toBe('Completed the Agreement step');
    expect(planChange('update', { changes: ['workflowSteps'], step: 'agreement', done: false }, noun).text).toBe('Reopened the Agreement step');
    expect(planChange('update', { changes: ['outcome'], outcome: 'follow_up', note: 'call back Friday' }, noun).text)
      .toBe('Outcome: Follow up — call back Friday');
    expect(planChange('update', { changes: ['nextActionType'], nextActionType: 'visit_again', nextActionAt: '2026-11-28T03:00:00Z' }, noun).text)
      .toBe('Next action: Visit again, due 28 Nov');
  });

  it('a changed type says from what to what, in the words on screen', () => {
    expect(planChange('update', { changes: ['workflowTemplate'], workflowTemplate: 'call_appointment', previousTemplate: 'routine_visit' }, noun).text)
      .toBe('Changed the type from Site Visit to Call / Text');
  });

  it('cancel, reschedule, check-in', () => {
    expect(planChange('update', { changes: ['status'], after: { status: 'cancelled' }, reason: 'agency closed' }, noun).text)
      .toBe('Cancelled the Call plan — agency closed');
    expect(planChange('update', { changes: ['reschedule'], newDate: '2026-12-01', reason: 'holiday' }, noun).text)
      .toBe('Rescheduled to 1 Dec — holiday');
    expect(planChange('update', { changes: ['checkin'], distanceMeters: 41.6 }, noun).text).toBe('Checked in, 42 m from the agency');
  });

  it('create and delete', () => {
    expect(planChange('create', { after: { planDate: '2026-11-27' } }, noun).text).toBe('Planned a Call plan for 27 Nov');
    expect(planChange('delete', {}, noun).text).toBe('Deleted the Call plan');
  });

  it('an unknown change still says something, in words rather than field names', () => {
    expect(planChange('update', { changes: ['purposeNote'] }, noun).text).toBe('Updated purpose note');
    expect(planChange('update', null, noun).text).toBe('Updated the Call plan');
  });
});

describe('one person editing one plan on one day is one card', () => {
  type Row = { id: string; occurredAt: string; title: string; foldKey?: string; changeKey?: string; count?: number; details?: string[] };
  const subject = (_r: Row, n: number) => `${n} updates to the Call plan`;
  const at = (min: number) => new Date(Date.UTC(2026, 10, 26, 3, 60 - min)).toISOString();

  it('the screenshot: four ticks and a type change become one card with the latest checklist', () => {
    const rows: Row[] = [
      { id: 'a5', occurredAt: at(1), title: 'Checklist: Brochure, Price List (2 of 6)', foldKey: 'K', changeKey: 'checklist' },
      { id: 'other', occurredAt: at(2), title: 'Phone call' },
      { id: 'a4', occurredAt: at(3), title: 'Checklist: Brochure (1 of 6)', foldKey: 'K', changeKey: 'checklist' },
      { id: 'a3', occurredAt: at(4), title: 'Checklist: None of 6', foldKey: 'K', changeKey: 'checklist' },
      { id: 'a2', occurredAt: at(5), title: 'Set the type to Call / Text', foldKey: 'K', changeKey: 'template' },
    ];
    const out = foldFeed(rows, subject);
    expect(out.map((r) => r.id)).toEqual(['a5', 'other']);
    expect(out[0].count).toBe(4);
    expect(out[0].title).toBe('4 updates to the Call plan');
    // oldest first, and the checklist once — its newest state
    expect(out[0].details).toEqual(['Set the type to Call / Text', 'Checklist: Brochure, Price List (2 of 6)']);
  });

  it('three ticks of one checklist read as the checklist, counted, not as "3 updates" over one line', () => {
    // seen live on the first cutover: "3 updates to the Call / Text plan" with a single bullet
    const rows: Row[] = [
      { id: 'c3', occurredAt: at(1), title: 'Checklist: Brochure, Price List, Promotion (3 of 6)', foldKey: 'K', changeKey: 'checklist' },
      { id: 'c2', occurredAt: at(2), title: 'Checklist: Brochure, Price List (2 of 6)', foldKey: 'K', changeKey: 'checklist' },
      { id: 'c1', occurredAt: at(3), title: 'Checklist: Brochure (1 of 6)', foldKey: 'K', changeKey: 'checklist' },
    ];
    const out = foldFeed(rows, subject);
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(3);
    expect(out[0].title).toBe('Checklist: Brochure, Price List, Promotion (3 of 6)');
    expect(out[0].details).toBeUndefined();
  });

  it('a single change is left exactly as it was', () => {
    const rows: Row[] = [{ id: 'x', occurredAt: at(1), title: 'Outcome: Success', foldKey: 'K', changeKey: 'outcome' }];
    const out = foldFeed(rows, subject);
    expect(out[0].title).toBe('Outcome: Success');
    expect(out[0].details).toBeUndefined();
  });

  it('a long run lists the newest and counts the rest', () => {
    const rows: Row[] = Array.from({ length: 7 }, (_, i) => ({
      id: `s${i}`, occurredAt: at(i + 1), title: `Completed the S${i} step`, foldKey: 'K', changeKey: `step:${i}`,
    }));
    const out = foldFeed(rows, subject);
    expect(out).toHaveLength(1);
    expect(out[0].details).toHaveLength(FOLD_DETAIL_LIMIT + 1);
    expect(out[0].details![0]).toBe('3 earlier changes');
    expect(out[0].details![FOLD_DETAIL_LIMIT]).toBe('Completed the S0 step');
  });

  it('the day boundary is Bangkok, not UTC', () => {
    // 23:30 Bangkok on the 26th is 16:30 UTC; 00:30 Bangkok on the 27th is 17:30 UTC
    expect(bangkokDay('2026-11-26T16:30:00Z')).toBe('2026-11-26');
    expect(bangkokDay('2026-11-26T17:30:00Z')).toBe('2026-11-27');
    expect(shortDay('2026-11-26T17:30:00Z')).toBe('27 Nov');
  });
});

describe('the feed is wired to the rules', () => {
  it('plan rows get the agency from the plan, not from metadata that never had it', () => {
    expect(HOME).toMatch(/const planMap = new Map/);
    expect(HOME).toMatch(/customerName: plan\?\.agency\?\.name/);
  });

  it('an office visit edit names who came and when, in a sentence (32 live rows had no name)', () => {
    expect(HOME).toMatch(/const ovMap = new Map/);
    expect(HOME).toMatch(/\[ov\.customerName, ovAgency\]\.filter\(Boolean\)\.join\(' · '\)/);
    // the verbs moved to feed-detail.rules.ts (2026-12-27): the card and the detail window share them
    const RULES = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'home', 'feed-detail.rules.ts'), 'utf8');
    expect(RULES).toMatch(/update: 'updated'/);
    expect(RULES).not.toMatch(/update: 'edited'/);
    expect(HOME).toMatch(/title: auditTitle\(a\.action, a\.entity\)/);
  });

  it('the constant "Site Visit plan" label is gone', () => {
    expect(HOME).not.toMatch(/visit_plan: 'Site Visit plan'/);
  });

  it('folding happens before the limit', () => {
    const fold = HOME.indexOf('const folded = foldFeed(');
    const slice = HOME.indexOf('folded.slice(0, limit)');
    expect(fold).toBeGreaterThan(-1);
    expect(slice).toBeGreaterThan(fold);
  });

  it('"call" and "text" are filters the server understands', () => {
    expect(HOME).toMatch(/\['activity', 'call', 'text'\]\.includes\(type\)/);
    expect(HOME).toMatch(/p\.kind === type/);
    expect(PAGE).toMatch(/'Call', 'Text'/);
  });

  it('the card shows the person large, the kind as a coloured chip, and bigger photos', () => {
    expect(PAGE).toMatch(/width: \{ xs: 48, sm: 60 \}/);
    expect(PAGE).toMatch(/label=\{k\.label\}/);
    // `wrap`: three 96px tiles pushed a 375px phone 13px sideways before it was added
    expect(PAGE).toMatch(/<PhotoStrip photos=\{p\.photos\} label=\{p\.title\} size=\{96\} wrap \/>/);
    expect(PAGE).not.toMatch(/🏢/);
  });
});
