import * as fs from 'fs';
import * as path from 'path';
import { HomeService } from '../../src/home/home.service';
import {
  activityKey, foldFeed, nextPlanPiece, planChange, reportHeadline, taskPiece, type Foldable,
} from '../../src/home/feed-describe.rules';

/**
 * One activity is one card on the Home feed (owner, 2026-12-26).
 *
 * The report, with a phone screenshot of Taisa's call to Rog Property Group at 19:35: "it show every
 * time 3 activities updates on 1 activity ... it need to show 1 time with full good information
 * combination". Saving one Call report with a next action wrote the report, the plan's edits, the
 * next plan and its task, and closed the follow-up task the call answered - and each was a card:
 * "Follow Up — Rog Property Group Co.,Ltd. · Done", "5 updates to the Call plan" (listing field
 * names: "Updated report, purposes, summary, ...") and "Planned a Call plan for 28 Dec".
 */

const HOME = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'home', 'home.service.ts'), 'utf8');

type Row = Foldable & { id: string; facts?: { label: string; value: string }[]; description?: string };
const subject = (_r: Row, n: number) => `${n} updates to the Call plan`;
// 19:35 Bangkok on 26 Dec is 12:35 UTC; `s` seconds later
const at = (s: number) => new Date(Date.UTC(2026, 11, 26, 12, 35, s)).toISOString();
const ROG = 'Rog Property Group Co.,Ltd.';
const PLAN_NOUN = 'Call plan';
const key = (who: string, s: number, plan = 'X') => activityKey(who, plan, at(s));

/** The plan's audit rows as the feed makes them. */
const edit = (id: string, s: number, meta: Record<string, unknown>, who = 'u-taisa'): Row => {
  const c = planChange('update', meta, PLAN_NOUN);
  return { id, occurredAt: at(s), title: c.text, foldKey: key(who, s), changeKey: c.key, part: 'edit' };
};
const REPORT_FIELDS = ['report', 'purposes', 'summary', 'conversation', 'problems', 'actionPlan', 'nextVisitDate', 'recipientName'];

/** The screenshot, newest first: what one save of the report wrote. */
function screenshot(): Row[] {
  const doneTask = taskPiece({
    type: 'auto', status: 'done', title: `Follow Up — ${ROG}`,
    description: 'follow-up on Saturday which unit each of her client choose, and need a video',
    dueDate: '2026-12-26T00:00:00.000Z', doneAt: at(6), updatedAt: at(6), visitPlanId: 'X',
  }, 'u-taisa', null)!;
  const nextTask = taskPiece({
    type: 'auto', status: 'pending', title: `Call Again — ${ROG}`, dueDate: '2026-12-28T00:00:00.000Z', updatedAt: at(5), visitPlanId: 'Y',
  }, 'u-taisa', { originType: 'visit_plan', originId: 'X' })!;
  const nextPlan = nextPlanPiece('create', { after: { planDate: '2026-12-28' }, via: 'follow_up_of_report', of: 'X' }, 'u-taisa', at(5), PLAN_NOUN)!;
  return [
    { id: 'task-done', occurredAt: at(6), title: `Follow Up — ${ROG}`, ...doneTask },
    { id: 'task-next', occurredAt: at(5), title: `Call Again — ${ROG}`, ...nextTask },
    { id: 'au-y', occurredAt: at(5), title: 'Planned a Call plan for 28 Dec', ...nextPlan },
    edit('au-next', 4, { changes: ['nextActionType', 'status'], nextActionType: 'call_again', nextActionAt: '2026-12-28T03:00:00.000Z' }),
    edit('au-report', 3, { changes: REPORT_FIELDS }),
    { id: 'other', occurredAt: at(3), title: 'Somebody else’s work' },
    edit('au-type', 2, { changes: ['communicationType', 'communicationPlatform'] }),
    edit('au-purpose', 1, { changes: ['purpose'] }),
    {
      id: 'vr-1', occurredAt: at(0), title: 'Called by phone', part: 'report', foldKey: key('u-taisa', 0),
      description: 'Spoke with K. Ploy · She will choose the units on Saturday',
      facts: [{ label: 'Conversation', value: 'Asked for a video of each unit' }],
    },
  ];
}

describe('the pieces of one save are one card', () => {
  it('the screenshot: the report is the card, with the next action and the task it closed', () => {
    const out = foldFeed(screenshot(), subject);
    expect(out.map((r) => r.id)).toEqual(['vr-1', 'other']);
    const card = out[0];
    // the report's own words, not "5 updates to the Call plan"
    expect(card.title).toBe('Called by phone');
    expect(card.description).toBe('Spoke with K. Ploy · She will choose the units on Saturday');
    expect(card.facts).toEqual([{ label: 'Conversation', value: 'Asked for a video of each unit' }]);
    // it sits where the newest piece is, and has no "N updates" chip
    expect(card.occurredAt).toBe(at(6));
    expect(card.count).toBeUndefined();
    expect(card.details).toEqual([
      'Next action: Call again, due 28 Dec (Call plan made, task added)',
      'Done the Follow Up task (due 26 Dec): follow-up on Saturday which unit each of her client choose, and need a video',
    ]);
    // the field names the report says in full are not listed
    expect(card.details!.join(' ')).not.toMatch(/Updated (report|purpose|communication)/);
  });

  it('a change said in words stays on the card: a checklist, a check-in, an outcome', () => {
    const rows = screenshot();
    rows.splice(5, 0, edit('au-check', 3, { changes: ['checklist'], checklist: { brochure: true } }));
    const card = foldFeed(rows, subject)[0];
    expect(card.details![0]).toMatch(/^Checklist: /);
    expect(card.details).toHaveLength(3);
  });

  it('without its report on the feed the plan is the card, and still one card', () => {
    const rows = screenshot().filter((r) => r.part !== 'report');
    const out = foldFeed(rows, subject);
    expect(out.map((r) => r.id)).toEqual(['au-next', 'other']);
    expect(out[0].title).toBe('4 updates to the Call plan');
    // no report to say them, so what changed is named
    expect(out[0].details).toEqual([
      'Updated purpose', 'Updated communication type, communication platform',
      'Updated report, purposes, summary, conversation, problems, action plan, next visit date, recipient name',
      'Next action: Call again, due 28 Dec (Call plan made, task added)',
      'Done the Follow Up task (due 26 Dec): follow-up on Saturday which unit each of her client choose, and need a video',
    ]);
  });

  it('only the next action and what it made: the next action is the headline', () => {
    const rows = screenshot().filter((r) => ['task-next', 'au-y', 'au-next'].includes(r.id));
    const out = foldFeed(rows, subject);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe('Next action: Call again, due 28 Dec (Call plan made, task added)');
    expect(out[0].details).toBeUndefined();
  });

  it('the next plan and its task alone are one card that names the task', () => {
    const rows = screenshot().filter((r) => ['task-next', 'au-y'].includes(r.id));
    const out = foldFeed(rows, subject);
    expect(out.map((r) => r.id)).toEqual(['au-y']);
    expect(out[0].title).toBe('Planned a Call plan for 28 Dec');
    expect(out[0].details).toEqual(['Task added: Call Again, due 28 Dec']);
  });

  it('another person’s edit of the same plan is their own card (negative)', () => {
    const rows = [...screenshot()];
    rows.splice(1, 0, edit('au-nina', 5, { changes: ['note'] }, 'u-nina'));
    const out = foldFeed(rows, subject);
    expect(out.map((r) => r.id)).toEqual(['vr-1', 'au-nina', 'other']);
    expect(out[1].title).toBe('Updated note');
  });

  it('a report or a task alone is left exactly as it came', () => {
    const vr: Row = { id: 'vr-2', occurredAt: at(0), title: 'Called by phone', part: 'report', foldKey: key('u-taisa', 0, 'Z') };
    const out = foldFeed([vr], subject);
    expect(out[0]).toBe(vr);
    expect(out[0]).not.toHaveProperty('count');
  });

  it('edits alone fold as they always did', () => {
    const rows = [edit('e2', 2, { changes: ['checklist'], checklist: {} }), edit('e1', 1, { changes: ['outcome'], outcome: 'interested' })];
    const out = foldFeed(rows, subject);
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(2);
    expect(out[0].title).toBe('2 updates to the Call plan');
  });
});

describe('a visit’s check-in is a piece of its card (2026-12-27: its photos are on the card)', () => {
  const checkin = (s: number, who = 'u-taisa'): Row => ({
    id: 'ci-1', occurredAt: at(s), title: 'Checked in for a Site Visit', photos: ['https://cdn/checkin.jpg'],
    part: 'checkin', foldKey: key(who, s), line: 'Checked in for a Site Visit — 40 m from the agency', media: [{ kind: 'plan', id: 'X' }],
  } as Row);
  const report: Row = {
    id: 'vr-1', occurredAt: at(9), title: 'Visited the agency', part: 'report', foldKey: key('u-taisa', 9),
    media: [{ kind: 'plan', id: 'X' }],
  };

  it('the report and its check-in are one card that says it checked in, with both records’ photos', () => {
    const out = foldFeed([report, checkin(0)], subject) as Row[];
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'vr-1', title: 'Visited the agency', details: ['Checked in for a Site Visit — 40 m from the agency'] });
    expect(out[0].media).toEqual([{ kind: 'plan', id: 'X' }, { kind: 'plan', id: 'X' }]);
  });

  it('a check-in alone stays its own card, as it was', () => {
    const c = checkin(0);
    expect(foldFeed([c], subject)).toEqual([c]);
  });

  it('somebody else’s check-in stays apart', () => {
    expect(foldFeed([report, checkin(0, 'u-harry')], subject).map((r) => r.id)).toEqual(['vr-1', 'ci-1']);
  });
});

describe('which tasks and plans are pieces of an activity', () => {
  const done = { type: 'auto', status: 'done', title: `Follow Up — ${ROG}`, dueDate: '2026-12-26', doneAt: at(6), updatedAt: at(6), visitPlanId: 'X' };

  it('a task a person handed out is its own news, not a piece (negative)', () => {
    expect(taskPiece({ ...done, type: 'manual' }, 'u-taisa', null)).toBeNull();
    expect(taskPiece({ ...done, type: 'ai' }, 'u-taisa', null)).toBeNull();
  });

  it('a done task belongs to the plan whose report closed it, on the day it was closed', () => {
    expect(taskPiece(done, 'u-taisa', null)?.foldKey).toBe(activityKey('u-taisa', 'X', at(0)));
    // closed the next day: not the same activity card
    const nextDay = new Date(Date.UTC(2026, 11, 26, 17, 30)).toISOString(); // 00:30 Bangkok on the 27th
    expect(taskPiece({ ...done, doneAt: nextDay }, 'u-taisa', null)?.foldKey).not.toBe(activityKey('u-taisa', 'X', at(0)));
  });

  it('the words the follow-up writes when the report had none are not repeated', () => {
    const line = taskPiece({ ...done, description: `The follow-up set on the report about ${ROG}.` }, 'u-taisa', null)!.line;
    expect(line).toBe('Done the Follow Up task (due 26 Dec)');
  });

  it('an open task is a piece only when its follow-up names the plan it came from', () => {
    const open = { ...done, status: 'pending', title: `Call Again — ${ROG}`, doneAt: null, visitPlanId: 'Y' };
    expect(taskPiece(open, 'u-taisa', null)).toBeNull();
    expect(taskPiece(open, 'u-taisa', { originType: 'office_visit', originId: 'ov1' })).toBeNull();
    expect(taskPiece(open, 'u-taisa', { originType: 'visit_plan', originId: 'X' })?.foldKey).toBe(activityKey('u-taisa', 'X', at(0)));
  });

  it('a plan is the next one only when the follow-up of a report wrote it', () => {
    expect(nextPlanPiece('create', { after: { planDate: '2026-12-28' } }, 'u-taisa', at(5), PLAN_NOUN)).toBeNull();
    expect(nextPlanPiece('delete', { via: 'follow_up_of_report', of: 'X' }, 'u-taisa', at(5), PLAN_NOUN)).toBeNull();
    expect(nextPlanPiece('update', { after: { planDate: '2026-12-29' }, via: 'follow_up_of_report', of: 'X' }, 'u-taisa', at(5), PLAN_NOUN))
      .toMatchObject({ part: 'next_plan', line: 'Moved the next Call plan to 29 Dec', brief: 'Call plan moved' });
  });
});

// ── the whole feed, with the rows the database holds after that save ─────────────────────────────

type Rec = Record<string, any>;
const MANAGER = { id: 'u-viewer', role: 'manager' } as never;
const TAISA = { name: 'Taisa', userId: 'u-taisa', user: { photoUrl: 'taisa.jpg' } };
const PLAN_X = {
  id: 'X', planDate: new Date('2026-12-26T00:00:00Z'), workflowTemplate: 'call_appointment', actionType: null,
  communicationType: 'call', plannedCommunicationType: 'call', communicationPlatform: 'phone', communicationPlatformOther: null,
  createdById: 'u-taisa', note: null, agency: { name: ROG }, employee: TAISA,
};
const PLAN_Y = { ...PLAN_X, id: 'Y', planDate: new Date('2026-12-28T00:00:00Z'), communicationType: null, note: 'Follow-up: Call Again' };
const audit = (id: string, s: number, entityId: string, action: string, metadata: Rec, userId = 'u-taisa', name = 'Taisa') =>
  ({ id, entity: 'visit_plan', entityId, action, userId, createdAt: new Date(at(s)), metadata, user: { name, photoUrl: null } });

function service() {
  const asked: { model: string; op: string; args: Rec }[] = [];
  const answer: Record<string, (a: Rec) => unknown> = {
    'task.findMany': () => [
      { id: 'tdone', title: `Follow Up — ${ROG}`, description: 'follow-up on Saturday which unit each of her client choose, and need a video',
        status: 'done', type: 'auto', sourceType: 'seller_follow_up', sourceId: 'fu0', visitPlanId: 'X', dueDate: new Date('2026-12-26T00:00:00Z'),
        createdById: 'u-taisa', assignedToId: 'e-taisa', doneAt: new Date(at(6)), updatedAt: new Date(at(6)), assignedTo: TAISA, agency: { name: ROG } },
      { id: 'tnext', title: `Call Again — ${ROG}`, description: 'Send the video of each unit', status: 'pending', type: 'auto',
        sourceType: 'seller_follow_up', sourceId: 'fu1', visitPlanId: 'Y', dueDate: new Date('2026-12-28T00:00:00Z'),
        createdById: 'u-taisa', assignedToId: 'e-taisa', doneAt: null, updatedAt: new Date(at(5)), assignedTo: TAISA, agency: { name: ROG } },
      // handed out by a person: its own card, even about the same plan
      { id: 'tboss', title: 'Prepare the contract', status: 'pending', type: 'manual', visitPlanId: 'X', dueDate: null,
        createdById: 'u-nina', assignedToId: 'e-taisa', doneAt: null, updatedAt: new Date(at(4)), assignedTo: TAISA, agency: { name: ROG } },
    ],
    'sellerFollowUp.findMany': (a) => [{ id: 'fu1', originType: 'visit_plan', originId: 'X' }].filter((f) => a.where.id.in.includes(f.id)),
    'visitReport.findMany': () => [{
      id: 'r1', visitPlanId: 'X', createdAt: new Date(at(0)), summary: 'She will choose the units on Saturday', recipientName: 'K. Ploy',
      purposes: ['Follow up'], conversation: 'Asked for a video of each unit', problems: null, actionPlan: 'Send the video', interestLevel: null,
      newLeads: null, nextVisitDate: new Date('2026-12-28T00:00:00Z'), visitPlan: PLAN_X,
    }],
    'auditLog.findMany': (a) => (a.where?.action === 'create' ? [] : [
      audit('a6', 5, 'Y', 'create', { after: { planDate: '2026-12-28', planTime: '10:00', nextAction: 'call_again' }, via: 'follow_up_of_report', of: 'X' }),
      audit('a5', 4, 'X', 'update', { changes: ['nextActionType', 'status'], nextActionType: 'call_again', nextActionAt: '2026-12-28T03:00:00.000Z', via: 'report' }),
      audit('a4', 3, 'X', 'update', { changes: REPORT_FIELDS, note: 'report saved' }),
      audit('a3', 2, 'X', 'update', { changes: ['communicationType', 'communicationPlatform'] }),
      audit('a2', 1, 'X', 'update', { changes: ['purpose'] }),
      // a manager's note on the same plan, the same evening: their own card
      audit('a1', 7, 'X', 'update', { changes: ['note'] }, 'u-nina', 'Nina'),
    ]),
    'visitPlan.findMany': (a) => [PLAN_X, PLAN_Y].filter((p) => a.where?.id?.in?.includes(p.id)),
    'user.findMany': () => [],
    'employee.findMany': () => [],
  };
  const prisma = new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => async (args: Rec) => {
        asked.push({ model, op, args });
        const f = answer[`${model}.${op}`];
        return f ? f(args) : op === 'count' ? 0 : op.endsWith('Many') ? [] : null;
      },
    }),
  });
  return { svc: new HomeService(prisma as never, {} as never, {} as never), asked };
}

describe('HomeService.feed: one card per activity', () => {
  it('the save behind the screenshot is one card: the report, its next action and the task it closed', async () => {
    const { svc } = service();
    const feed = await svc.feed(MANAGER, {});
    expect(feed.map((p: Rec) => p.id)).toEqual(['au-a1', 'vr-r1', 'task-tboss']);
    const card = feed[1];
    expect(card.title).toBe(reportHeadline(PLAN_X));
    expect(card.actor).toBe('Taisa');
    expect(card.customerName).toBe(ROG);
    expect(card.description).toBe('Spoke with K. Ploy · She will choose the units on Saturday');
    expect(card.facts.map((f: Rec) => f.label)).toEqual(expect.arrayContaining(['Conversation', 'Action plan']));
    expect(card.details).toEqual([
      'Next action: Call again, due 28 Dec (Call plan made, task added)',
      'Done the Follow Up task (due 26 Dec): follow-up on Saturday which unit each of her client choose, and need a video',
    ]);
    expect(new Date(card.occurredAt).toISOString()).toBe(at(6));
    // no "N updates" chip, and the folding's bookkeeping does not reach the page
    for (const k of ['count', 'part', 'brief', 'foldKey', 'changeKey', 'line', 'assign']) expect(card).not.toHaveProperty(k);
  });

  it('the open follow-up task is matched to its activity in one read', async () => {
    const { svc, asked } = service();
    await svc.feed(MANAGER, {});
    const reads = asked.filter((x) => x.model === 'sellerFollowUp');
    expect(reads).toHaveLength(1);
    expect(reads[0].args.where.id.in).toEqual(['fu1']);
  });
});

describe('the feed is wired to the one-card rule', () => {
  it('every piece of a save carries the activity key', () => {
    expect(HOME).toMatch(/part: 'report'/);
    expect(HOME).toMatch(/nextPlanPiece\(a\.action, meta, a\.userId/);
    expect(HOME).toMatch(/taskPiece\(t, t\.assignedTo\?\.userId/);
    expect(HOME).toMatch(/foldKey: activityKey\(a\.userId, a\.entityId, a\.createdAt\)/);
    // the old per-plan key, which left the report and the next plan out, is gone
    expect(HOME).not.toMatch(/foldKey: `plan\|/);
  });

  it('a lookup that fails leaves the cards apart, never the feed without them', () => {
    expect(HOME).toMatch(/sellerFollowUp\.findMany[\s\S]{0,200}\.catch\(\(\) => \[\]/);
  });
});
