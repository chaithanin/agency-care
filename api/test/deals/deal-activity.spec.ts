import { readFileSync } from 'fs';
import { join } from 'path';
import { loadDealActivity } from '../../src/deals/deal-activity';
import {
  ActivityEntry, Names, boxes, changeLine, dealLate, describeDealEvent, fieldName, foldBareEdits, followUpTitle, plainKey, remarkInWords,
} from '../../src/deals/deal-activity.rules';
import { seenTaskWhere } from '../../src/task/task-private.rules';
import { findActivity, lastReportOf, lateText } from '../../../web/src/components/deal/dealActivity';
import { Row, table } from '../management/where';

/**
 * The reports and the history at the top of a deal (owner, 2026-12-08: "Fix the interface of this
 * seller activity and report, need to show more upper in the page ... smarter, easy to see clear data").
 */
const STAGES: Record<string, string> = { first_follow_up: 'First Follow-up', negotiation: 'Negotiation', lost: 'Lost' };
const names: Names = {
  stage: (k) => STAGES[k] ?? plainKey(k), user: (id) => (({ 'u-ann': 'Ann', 'u-ben': 'Ben' }) as Row)[id] ?? null, agency: (id) => (id === 'ag1' ? 'Coral Homes' : null),
  unit: (id) => (id === 'un1' ? 'Samui B12' : null), lead: () => null, task: (id) => (id === 't1' ? 'Call the bank' : null),
};
const say = (action: string, metadata: unknown) => describeDealEvent(action, metadata, names);

describe('a change in words', () => {
  it('a move on the board, with its reason - in each shape the log has kept it', () => {
    expect(say('update', { before: { stage: 'first_follow_up' }, after: { stage: 'negotiation' } })).toMatchObject({ type: 'stage', title: 'Moved from First Follow-up to Negotiation' });
    expect(say('update', { before: { stage: 'negotiation' }, after: { stage: 'lost', lostReason: 'Too expensive' } })!.title).toBe('Moved from Negotiation to Lost: Too expensive');
    expect(say('update', { from: 'negotiation', to: 'some_old_stage' })!.title).toBe('Moved from Negotiation to Some old stage');
    expect(remarkInWords('Moved stage: negotiation → lost (reason: No budget)', names)).toBe('Moved from Negotiation to Lost: No budget');
  });

  it('an edit says what was edited, from what to what, with names for ids', () => {
    expect(changeLine('saleId', 'u-ann', 'u-ben', names)).toBe('Seller changed from Ann to Ben');
    expect(changeLine('agencyId', null, 'ag1', names)).toBe('Agency set to Coral Homes');
    expect(changeLine('cashBonus', 5000, null, names)).toBe('Cash bonus cleared (was 5,000)');
    expect(changeLine('unitIds', [], ['un1'], names)).toBe('Units set to Samui B12');
    // 02:30 on the 9th in Bangkok is still the 8th in UTC
    expect(changeLine('nextFollowUpAt', null, '2026-12-08T19:30:00.000Z', names)).toBe('Next follow-up set to 9 December 2026, 02:30');
    expect(changeLine('expireDate', null, '2026-12-08T00:00:00.000Z', names)).toBe('Hold until set to 8 December 2026');
  });

  it('an id nobody can name is left out of the sentence, never printed', () => {
    expect(changeLine('agencyId', null, 'cl9zzz', names)).toBe('Agency changed');
    expect(changeLine('saleId', 'cl9zzz', 'u-ben', names)).toBe('Seller set to Ben');
    expect(fieldName('someNewField')).toBe('Some new field');
  });

  it('several details are one entry with a line each', () => {
    const e = say('update', { changes: ['objection', 'probability'], before: { objection: 'Price' }, after: { objection: 'Location', probability: 60 } });
    expect(e).toEqual({ type: 'change', title: 'Changed 2 details', lines: ['Objection changed from Price to Location', 'Chance of closing set to 60%'] });
  });

  it('a task added: its title only for those who may see it', () => {
    expect(say('update', { action: 'add_task', taskId: 't1' })!.title).toBe('Added a task: Call the bank');
    expect(say('update', { action: 'add_task', taskId: 't-private' })!.title).toBe('Added a task');
  });

  it('a follow-up is in the history from its own record, not twice', () => {
    expect(say('update', { action: 'hold_follow_up' })).toBeNull();
  });
});

describe('edits that do not say what they changed', () => {
  const e = (id: string, type: ActivityEntry['type'], minute: number, byName = 'Ann'): ActivityEntry => ({
    id, type, title: id, lines: [], text: null, at: new Date(Date.UTC(2026, 11, 8, 3, minute)), byId: `u-${byName}`, byName, byPhoto: null,
  });

  it('are one line for each run, and a report between them stays where it was', () => {
    const out = foldBareEdits([e('1', 'edits', 1), e('2', 'edits', 2), e('r', 'report', 3), e('4', 'edits', 4), e('5', 'edits', 5, 'Ben'), e('6', 'edits', 6)]);
    expect(out.map((x) => [x.type, x.title])).toEqual([
      ['edits', '3 edits (the log does not say what)'], ['report', 'r'], ['edits', '2 edits (the log does not say what)'],
    ]);
    expect([out[0].byName, out[0].lines, out[0].since]).toEqual([null, ['By Ann, Ben'], new Date(Date.UTC(2026, 11, 8, 3, 4))]);
    expect(out[2].byName).toBe('Ann');
  });

  it('one of them alone still says so', () => {
    expect(foldBareEdits([e('1', 'edits', 1)])[0].title).toBe('Edited the deal (the log does not say what)');
  });
});

describe('late', () => {
  const now = new Date('2026-12-08T03:00:00Z'); // 10:00 in Bangkok
  const late = (x: Row) => dealLate({ onHold: false, closed: false, ...x } as never, now);

  it('a follow-up from the moment it was set for, in Bangkok days', () => {
    expect(late({ nextFollowUpAt: new Date('2026-12-08T02:00:00Z') }).followUpDays).toBe(0);
    // 00:30 on the 7th in Bangkok
    expect(late({ nextFollowUpAt: new Date('2026-12-06T17:30:00Z') }).followUpDays).toBe(1);
    expect(late({ nextFollowUpAt: new Date('2026-12-08T04:00:00Z') }).followUpDays).toBeNull();
  });

  it('a hold from the day after its last day, and only while the deal is on hold', () => {
    expect(late({ onHold: true, expireDate: new Date('2026-12-08T00:00:00Z') }).holdDays).toBeNull();
    expect(late({ onHold: true, expireDate: new Date('2026-12-05T00:00:00Z') }).holdDays).toBe(3);
    expect(late({ expireDate: new Date('2026-12-05T00:00:00Z') }).holdDays).toBeNull();
  });

  it('never for a deal that is sold, won or lost', () => {
    const was = { nextFollowUpAt: new Date('2026-12-01T00:00:00Z'), onHold: true, expireDate: new Date('2026-12-01T00:00:00Z') };
    expect([late({ ...was, closed: true }), late({ ...was, soldAt: now })]).toEqual(Array(2).fill({ followUpDays: null, holdDays: null }));
  });

  it('reads as a person says it', () => {
    expect([lateText(0), lateText(1), lateText(5)]).toEqual(['Late since earlier today', 'Late by 1 day', 'Late by 5 days']);
  });
});

// ── Everything of one deal ──────────────────────────────────────────────────

const t = (h: number) => new Date(Date.UTC(2026, 11, 7, h));
const DEAL = {
  id: 'd1', leadId: 'l1', holdNote: null, holdNoteAt: null, holdNoteById: null, nextFollowUpAt: null, expireDate: null, soldAt: null,
  status: 'negotiation', subStatus: null, unitIds: ['un1'], saleId: 'u-ann', projectName: null, unit: null,
} as never;
function world(over: Row = {}) {
  return {
    officeVisit: table([
      { id: 'v1', bookingId: null, leadId: 'l1', deletedAt: null, visitNo: 2, visitAt: t(5), note: 'Came with her husband', result: 'Wants a sea view', feedback: null, problemHelp: null, nextAction: null, nextVisitDate: null, discussionTopics: [], createdById: 'u-ben', saleId: 'u-ann' },
      { id: 'v2', bookingId: null, leadId: 'another', deletedAt: null, visitAt: t(6), note: 'another customer', createdById: 'u-ben', saleId: null },
      { id: 'v3', bookingId: 'd1', leadId: null, deletedAt: t(7), visitAt: t(6), note: 'deleted visit', createdById: 'u-ben', saleId: null },
    ]),
    auditLog: table([
      { id: 'log1', entity: 'deal', entityId: 'd1', action: 'update', userId: 'u-ben', createdAt: t(3), metadata: { before: { stage: 'first_follow_up' }, after: { stage: 'negotiation' } } },
      { id: 'log2', entity: 'deal', entityId: 'd1', action: 'update', userId: 'u-left', createdAt: t(2), metadata: { action: 'add_task', taskId: 't-private' } },
      { id: 'log3', entity: 'deal', entityId: 'other', action: 'update', userId: 'u-ben', createdAt: t(9), metadata: { remark: 'another deal' } },
    ]),
    dealFollowUp: table([{ id: 'f1', bookingId: 'd1', withWhom: 'agency', channel: 'line', note: 'They will answer on Friday', byId: 'u-ben', createdAt: t(4) }]),
    customerRecord: table([]), conversationLog: table([]),
    callHistory: table([
      { id: 'c1', leadId: 'l1', direction: 'outbound', startedAt: t(1), createdAt: t(1), durationSec: 130, summary: 'Asked about payment', followUp: null, employeeId: 'e-ann', createdById: null },
      { id: 'c2', leadId: 'l1', direction: 'outbound', startedAt: t(1), createdAt: t(1), durationSec: 5, summary: null, followUp: null, employeeId: 'e-ann', createdById: null },
    ]),
    dealStage: table(Object.entries(STAGES).map(([key, label]) => ({ key, label }))),
    user: table([{ id: 'u-ann', name: 'Ann', photoUrl: 'ann.jpg' }, { id: 'u-ben', name: 'Ben', photoUrl: null }]),
    employee: table([{ id: 'e-ann', userId: 'u-ann', name: 'Ann', photoUrl: 'ann.jpg', user: null }]),
    agency: table([]), customerLead: table([]), unit: table([{ id: 'un1', project: 'Samui', room: 'B12' }]),
    task: table([{ id: 't-private', title: 'Talk to the lawyer', privateOwnerId: 'e-boss', assignedToId: 'e-boss', assigneeIds: ['e-boss'], createdById: 'u-boss' }]),
    ...over,
  } as never;
}
const viewer = (who: string) => seenTaskWhere({ userId: `u-${who}`, employeeId: `e-${who}`, reportIds: [] });

describe('everything of one deal', () => {
  it('what the sellers wrote and what changed, newest first, with who and when', async () => {
    const a = await loadDealActivity(world(), DEAL, viewer('ann'), null);
    expect(a.entries.map((e) => [e.title, e.type, e.byName])).toEqual([
      ['Office visit 2', 'report', 'Ann'],
      ['Follow-up with the agency by LINE', 'report', 'Ben'],
      ['Moved from First Follow-up to Negotiation', 'stage', 'Ben'],
      ['Added a task', 'change', 'Former staff member'],
      ['Call out, 2 min', 'report', 'Ann'],
    ]);
    expect(a.entries[0]).toMatchObject({ byPhoto: 'ann.jpg', at: t(5) });
    expect(a.entries[0].text).toContain('Came with her husband');
    expect(a.entries[0].text).toContain('Wants a sea view');
    expect(a).toMatchObject({ reports: 3, cut: false, missing: [], units: ['Samui B12'] });
  });

  it('a private task is named only to those who may see it', async () => {
    const title = async (who: string) => (await loadDealActivity(world(), DEAL, viewer(who), null)).entries.find((e) => e.id === 'log2')!.title;
    expect([await title('ann'), await title('boss')]).toEqual(['Added a task', 'Added a task: Talk to the lawyer']);
  });

  it('a source that cannot be read is named, and the others stand', async () => {
    const a = await loadDealActivity(world({ callHistory: { findMany: async () => { throw new Error('down'); } } }), DEAL, viewer('ann'), null);
    expect(a.missing).toEqual(['calls']);
    expect(a.entries).toHaveLength(4);
  });
});

describe('finding something in it', () => {
  const e = (id: string, type: ActivityEntry['type'], text: string | null, byName: string) => ({
    id, type, title: id, lines: [], text, at: '2026-12-07T05:00:00.000Z', byId: null, byName, byPhoto: null,
  });
  const all = [e('Moved to Lost', 'stage', null, 'Ben'), e('Office visit', 'report', 'Wants a sea view', 'Ann'), e('Call out', 'report', 'Asked about payment', 'Ann')];
  const found = (q: string, show: 'all' | 'reports' | 'changes' = 'all') => findActivity(all, q, show).map((x) => x.id);

  it('every word, over the text, the title, who and the date', () => {
    expect(found('ann SEA')).toEqual(['Office visit']);
    expect(found('ann ben')).toEqual([]);
    expect(found('2026')).toHaveLength(3);
    expect([found('', 'reports'), found('', 'changes')]).toEqual([['Office visit', 'Call out'], ['Moved to Lost']]);
    expect(lastReportOf(all)!.id).toBe('Office visit');
    expect(lastReportOf([all[0]])).toBeNull();
  });
});

describe('small pieces', () => {
  it('boxes that were filled in, and a follow-up as a title', () => {
    expect(boxes([['', 'Said yes'], ['Next', ''], ['Topics', ['price', 'view']]])).toBe('Said yes\nTopics: price, view');
    expect(boxes([['Next', null]])).toBeNull();
    expect(followUpTitle({ withWhom: 'customer', channel: 'other' })).toBe('Follow-up with the customer');
  });
});

describe('the dialog', () => {
  const page = readFileSync(join(__dirname, '../../../web/src/pages/DealsPage.tsx'), 'utf8');

  it('key facts, then the reports and history; payments and commission below, folded', () => {
    const order = [...page.matchAll(/<DealKeyFacts|<DealHistory|>Related tasks|<Folded .*title="\w+"/g)].map((m) => /title="(\w+)"/.exec(m[0])?.[1] ?? m[0]);
    expect(order).toEqual(['<DealKeyFacts', '<DealHistory', '>Related tasks', 'Payments', 'Commission']);
  });
});
