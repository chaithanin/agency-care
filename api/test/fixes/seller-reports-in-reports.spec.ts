import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  officeVisitWritten, planWritten, planWrittenContains, readPlanConversations, searchWords, shortWritten, withoutSystemTags,
} from '../../src/common/written-report';
import { DashboardService } from '../../src/dashboard/dashboard.service';
import { ManagerReportService } from '../../src/manager-report/manager-report.service';
import { VisitRecordsService } from '../../src/office-visit/visit-records.service';
import { AppointmentController } from '../../src/appointment/appointment.controller';

/**
 * Owner, 2026-12-08, with a screenshot of the Dashboard's "Planned (38)" list:
 *   "in every report of the system we need to see the report of the seller text, what report he write
 *    about this activities, make search box of the activities"
 * and of the Manager Report:
 *   "need to be interactive, if we click the number it need to open up"
 */

type Row = Record<string, any>;
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8').replace(/\r\n/g, '\n');
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('what a seller wrote, as one text', () => {
  it('a plan: the report first, then every other box with its name', () => {
    expect(planWritten({
      note: 'Bring the brochure', outcomeNote: 'Owner was away', callNote: 'Confirmed by phone', checkinSkippedReason: 'GPS off',
      report: { summary: 'Met the manager', conversation: 'Will send two clients', problems: 'Wants 5%', actionPlan: 'Call on Friday' },
    }, 'Price · Asked for a discount')).toBe([
      'Met the manager', 'Result / next action: Will send two clients', 'Problems: Wants 5%', 'Next plan: Call on Friday',
      'Conversation: Price · Asked for a discount', 'Outcome note: Owner was away', 'No check-in: GPS off', 'Confirmation call: Confirmed by phone',
    ].join('\n'));
  });

  it('the note typed while planning stands in only when nothing was reported, and says what it is', () => {
    expect(planWritten({ note: 'Bring the brochure', report: null })).toBe('Plan note: Bring the brochure');
    expect(planWritten({ note: 'Bring the brochure', report: { summary: 'Met the manager' } })).toBe('Met the manager');
  });

  it('marks of the system are not words of a person, and nothing written is null', () => {
    expect(withoutSystemTags('[matrix] AI auto-plan [AssignmentPlan:ab-12]')).toBe('');
    expect(planWritten({ note: '[matrix]', report: { summary: '  ' } })).toBeNull();
    expect(planWritten({})).toBeNull();
    expect(officeVisitWritten({ note: null, result: '' })).toBeNull();
  });

  it('the same words in two boxes are shown once', () => {
    expect(planWritten({ outcomeNote: 'met the manager', report: { summary: 'Met the manager' } })).toBe('Met the manager');
  });

  it('an office visit: its own four boxes', () => {
    expect(officeVisitWritten({ note: 'Second visit', result: 'Booked', nextAction: 'Send contract', feedback: 'Likes the view' }))
      .toBe('Second visit\nResult: Booked\nNext action: Send contract\nFeedback: Likes the view');
  });

  it('a long text is cut and marked, a short one and none are left alone', () => {
    expect(shortWritten('a'.repeat(20), 10)).toBe(`${'a'.repeat(9)}…`);
    expect(shortWritten('short', 10)).toBe('short');
    expect(shortWritten(null, 10)).toBeNull();
  });

  it('the conversation log: the latest of each plan, and a failed read is told, not thrown', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { visitPlanId: 'p1', topic: 'New', details: null, customerNeeds: null, result: 'Agreed', nextAction: null },
      { visitPlanId: 'p1', topic: 'Old', details: null, customerNeeds: null, result: null, nextAction: null },
      { visitPlanId: 'p2', topic: ' ', details: null, customerNeeds: null, result: null, nextAction: null },
    ]);
    const out = await readPlanConversations({ conversationLog: { findMany } }, ['p1', 'p2']);
    expect([...out]).toEqual([['p1', 'New · Agreed']]);
    expect(findMany.mock.calls[0][0].orderBy).toEqual({ createdAt: 'desc' });

    const failed = jest.fn();
    expect((await readPlanConversations({ conversationLog: { findMany: async () => { throw new Error('timeout'); } } }, ['p1'], failed)).size).toBe(0);
    expect(failed).toHaveBeenCalledWith('timeout');
  });

  it('asks for no conversation log when there is no plan, and for thousands in parts', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await readPlanConversations({ conversationLog: { findMany } }, []);
    expect(findMany).not.toHaveBeenCalled();
    await readPlanConversations({ conversationLog: { findMany } }, Array.from({ length: 5001 }, (_, i) => `p${i}`));
    expect(findMany.mock.calls.map((c) => c[0].where.visitPlanId.in.length)).toEqual([5000, 1]);
  });

  it('a search is split into words, and a word is looked for in every box the text is made of', () => {
    expect(searchWords('  Wants   5% ')).toEqual(['wants', '5%']);
    expect(searchWords(undefined)).toEqual([]);
    const looked = JSON.stringify(planWrittenContains('x'));
    for (const box of ['summary', 'conversation', 'problems', 'actionPlan', 'outcomeNote', 'checkinSkippedReason', 'callNote', 'note']) {
      expect(looked).toContain(`"${box}":{"contains":"x"`);
    }
  });
});

describe('the Dashboard lists carry the text', () => {
  const plan = (over: Row): Row => ({
    id: 'p1', planDate: day('2026-12-08'), planTime: null, status: 'done', outcome: null, outcomeNote: null, note: null, callNote: null,
    checkinSkippedReason: null, workflowTemplate: 'call_appointment', communicationType: 'call', plannedCommunicationType: null, actionType: null,
    agency: { id: 'a1', code: 'A001', name: 'Siam Homes' }, employee: { name: 'Harry' }, report: null, ...over,
  });
  const make = (plans: Row[], logs: Row[] = []) => new DashboardService({
    visitPlan: { findMany: async () => plans, findUnique: async () => plans[0] ?? null },
    employee: { findMany: async () => [{ id: 'e1', name: 'Harry', position: 'closer' }] },
    conversationLog: { findMany: async () => logs },
  } as never);

  it('"Planned": the report, the conversation log, what kind of activity it was and how it ended', async () => {
    const rows = await make(
      [plan({ outcome: 'success', report: { id: 'r1', summary: 'Asked for the price list' } }), plan({ id: 'p2', status: 'pending', workflowTemplate: 'routine_visit', communicationType: null })],
      [{ visitPlanId: 'p1', topic: 'Commission', details: null, customerNeeds: null, result: null, nextAction: null }],
    ).planList('planned', '2026-12-08', '2026-12-08');
    expect(rows[0]).toMatchObject({ type: 'Call Agency', outcome: 'success', reportComplete: true, written: 'Asked for the price list\nConversation: Commission' });
    expect(rows[1]).toMatchObject({ reportComplete: false, written: null });
  });

  it('the report of one plan has the words outside the report form too', async () => {
    const out = await make([plan({ outcomeNote: 'Owner away' })], [{ visitPlanId: 'p1', topic: 'Commission', details: null, customerNeeds: null, result: null, nextAction: null }]).planReport('p1');
    expect(out).toMatchObject({ outcomeNote: 'Owner away', conversationLog: 'Commission' });
    expect(await make([]).planReport('nobody')).toBeNull();
  });
});

describe('the Visits search reads what was written, and the whole history', () => {
  const MGR = { id: 'm1', role: 'manager', activeRole: 'manager' } as never;
  const SALES = { id: 'u1', role: 'sales', activeRole: 'sales', employeeId: 'e1' } as never;
  const list = (rows: Row[] = []) => ({ findMany: jest.fn().mockResolvedValue(rows) });
  const visit = (id: string, over: Row = {}): Row => ({
    id, visitNo: id, visitAt: day('2026-12-07'), visitType: null, status: 'completed', saleId: 'u1', saleIds: [], createdById: 'u1', agencyId: null,
    customerName: 'Anna', note: null, result: null, nextAction: null, feedback: null, discussionTopics: [], photos: [], ...over,
  });
  const plan = (id: string, over: Row = {}): Row => ({ id, agencyId: 'ag1', employeeId: 'e1', planDate: day('2026-12-06'), status: 'done', purpose: [], note: null, report: null, ...over });
  const make = (over: Row = {}) => ({
    officeVisit: list(), visitPlan: list(), agency: list(), agencyStaff: list(), user: list(), employee: list(), project: list(), conversationLog: list(), ...over,
  });

  it('finds a visit and a plan by words in the report, every word, across name and text', async () => {
    const db = make({
      officeVisit: list([visit('v1', { feedback: 'Wants a sea view' }), visit('v2', { feedback: 'Wants parking' })]),
      visitPlan: list([plan('p1', { report: { summary: 'Their client wants a SEA view' } }), plan('p2', { report: { summary: 'No news' } })]),
    });
    const out = await new VisitRecordsService(db as never).list(MGR, { search: 'sea wants' });
    expect(out.rows.map((r) => r.id)).toEqual(['v1', 'p1']);
    expect(out.rows[0].written).toBe('Feedback: Wants a sea view');
  });

  it('the words go into the query of both tables, so an old visit is not outside the newest 300', async () => {
    const db = make({ agency: list([{ id: 'ag7', name: 'Sea Breeze' }]) });
    await new VisitRecordsService(db as never).list(MGR, { search: 'sea view' });
    const visits = db.officeVisit.findMany.mock.calls[0][0].where.AND;
    const plans = db.visitPlan.findMany.mock.calls[0][0].where.AND;
    expect([visits.length, plans.length]).toEqual([2, 2]); // one condition for each word
    expect(visits[0].OR).toContainEqual({ feedback: { contains: 'sea', mode: 'insensitive' } });
    expect(visits[0].OR).toContainEqual({ agencyId: { in: ['ag7'] } });
    expect(visits[1].OR).toContainEqual({ agencyId: { in: [] } }); // "view" is in no agency's name
    expect(plans[0].OR).toContainEqual({ outcomeNote: { contains: 'sea', mode: 'insensitive' } });
  });

  it('a plan is found by its conversation log', async () => {
    const log = { visitPlanId: 'p1', topic: 'Commission', details: null, customerNeeds: null, result: null, nextAction: null };
    const db = make({ conversationLog: list([log]), visitPlan: list([plan('p1')]) });
    const out = await new VisitRecordsService(db as never).list(MGR, { search: 'commission' });
    expect(db.visitPlan.findMany.mock.calls[0][0].where.AND[0].OR).toContainEqual({ id: { in: ['p1'] } });
    expect(out.rows.map((r) => r.written)).toEqual(['Conversation: Commission']);
  });

  it('NEGATIVE - a search never widens who a salesperson may see', async () => {
    const db = make();
    await new VisitRecordsService(db as never).list(SALES, { search: 'sea', visitType: 'old_customer' });
    const where = db.officeVisit.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ saleId: 'u1' }, { saleIds: { has: 'u1' } }, { createdById: 'u1' }]);
    expect(where.AND).toHaveLength(2); // the word and the type, both beside the reader's own rows
    expect(db.visitPlan.findMany.mock.calls[0][0].where).toMatchObject({ employeeId: 'e1' });
  });

  it('no search asks for no names and no conversation words', async () => {
    const db = make();
    await new VisitRecordsService(db as never).list(MGR, { search: '   ' });
    expect(db.officeVisit.findMany.mock.calls[0][0].where).not.toHaveProperty('AND');
    expect(db.project.findMany).not.toHaveBeenCalled();
  });
});

describe('the Activity Plan file holds what its page shows', () => {
  const build = (o: Row) => (AppointmentController.prototype as any).buildGuidedPlanWhere.call(
    Object.create(AppointmentController.prototype), 'u1', true, o,
  ).where as Row;

  it('its search reads the same words as the page: names and what was written', () => {
    const text = JSON.stringify(build({ search: 'sea view', searchReports: true }));
    for (const w of ['sea', 'view']) {
      for (const box of ['summary', 'conversation', 'outcomeNote', 'name', 'code', 'phone']) expect(text).toContain(`"${box}":{"contains":"${w}"`);
    }
  });

  it('the All Appointments list keeps its own search, by agency name', () => {
    const text = JSON.stringify(build({ search: 'sea view' }));
    expect(text).toContain('"agency":{"name":{"contains":"sea view"');
    expect(text).not.toContain('"summary"');
  });
});

describe('Manager Report: the numbers that opened nothing', () => {
  const DAYS = { from: '2026-12-01', to: '2026-12-08' };
  const service = (prisma: Row) => new ManagerReportService(prisma as never, {} as never, {} as never, {} as never);

  describe('online leads of one channel or one seller', () => {
    const make = (groups: Row[] = [], total = 0) => {
      const findMany = jest.fn().mockResolvedValue([{ id: 'l1', name: 'Anna', onlineChannel: ' facebook', createdAt: day('2026-12-07'), ownerIds: ['e1'] }]);
      const count = jest.fn().mockResolvedValue(total);
      return {
        findMany, count,
        svc: service({ customerLead: { findMany, count, groupBy: async () => groups }, employee: { findMany: async () => [{ id: 'e1', name: 'Phak' }] } }),
      };
    };

    it('the list and its total read one condition: online leads, never the imported legacy ones', async () => {
      const { svc, findMany, count } = make([], 130);
      const out = await svc.onlineLeads({ ...DAYS, employeeId: 'e1', skip: '100' });
      const where = count.mock.calls[0][0].where;
      expect(findMany.mock.calls[0][0]).toMatchObject({ where, skip: 100, take: 100 });
      expect(where).toEqual({ createdAt: expect.anything(), dataScope: { not: 'legacy' }, leadType: 'online', ownerIds: { has: 'e1' } });
      expect(out).toMatchObject({ total: 130, skip: 100, rows: [{ id: 'l1', name: 'Anna', owners: ['Phak'] }] });
    });

    it('a channel is every stored spelling the report counts under that name', async () => {
      const { svc, count } = make([{ onlineChannel: 'facebook' }, { onlineChannel: ' facebook' }, { onlineChannel: 'line' }, { onlineChannel: null }, { onlineChannel: '' }]);
      await svc.onlineLeads({ ...DAYS, channel: 'facebook' });
      await svc.onlineLeads({ ...DAYS, channel: 'unspecified' });
      await svc.onlineLeads({ ...DAYS, channel: 'tiktok' });
      expect(count.mock.calls.map((c) => c[0].where.OR)).toEqual([
        [{ onlineChannel: { in: ['facebook', ' facebook'] } }],
        [{ onlineChannel: { in: [''] } }, { onlineChannel: null }],
        [{ onlineChannel: { in: [] } }], // a channel with no lead lists nothing, not everything
      ]);
    });
  });

  describe('the visits and calls behind "vs target"', () => {
    const plan = (id: string, over: Row): Row => ({
      id, employeeId: 'e1', planDate: day('2026-12-03'), planTime: null, status: 'done', outcome: null, note: null, outcomeNote: null, callNote: null,
      checkinSkippedReason: null, workflowTemplate: 'routine_visit', actionType: null, communicationType: null, plannedCommunicationType: null,
      employee: { name: 'Phak' }, agency: { id: 'a1', code: 'A001', name: 'Siam Homes' }, report: { id: 'r', summary: 'Met', recipientName: 'Khun A' }, checkin: null, ...over,
    });
    const make = (plans: Row[]) => {
      const findMany = jest.fn().mockResolvedValue(plans);
      return { findMany, svc: service({ visitPlan: { findMany }, conversationLog: { findMany: async () => [] } }) };
    };
    const PLANS = [
      plan('visit', {}),
      plan('call', { workflowTemplate: 'call_appointment', communicationType: 'call' }),
      plan('text', { workflowTemplate: 'call_appointment', communicationType: 'text' }),
      plan('open-visit', { status: 'pending', report: null }),
      plan('open-call', { workflowTemplate: 'call_appointment', communicationType: 'call', status: 'pending', report: null }),
    ];

    it('the whole month of one seller, each kind by its own rule', async () => {
      const { svc, findMany } = make(PLANS);
      const visits = await svc.monthPlans({ period: '2026-12', employeeId: 'e1', kind: 'visits' });
      const calls = await svc.monthPlans({ period: '2026-12', employeeId: 'e1', kind: 'calls' });
      expect(visits.rows.map((r) => r.id)).toEqual(['visit']);
      expect(calls.rows.map((r) => r.id)).toEqual(['call']);
      expect(visits.rows[0]).toMatchObject({ seller: 'Phak', agency: 'A001 Siam Homes', written: 'Met', recipient: 'Khun A', reportComplete: true });
      expect(findMany.mock.calls[0][0].where).toEqual({ employeeId: 'e1', planDate: { gte: day('2026-12-01'), lt: day('2027-01-01') } });
    });

    it('NEGATIVE - no seller, no such month or kind: refused, never everybody\'s plans', async () => {
      const { svc, findMany } = make(PLANS);
      await expect(svc.monthPlans({ period: '2026-12', kind: 'visits' })).rejects.toThrow(/whose/);
      await expect(svc.monthPlans({ period: '2026-13', employeeId: 'e1', kind: 'visits' })).rejects.toThrow(/yyyy-mm/);
      await expect(svc.monthPlans({ period: '2026-12', employeeId: 'e1', kind: 'texts' })).rejects.toThrow(/visits or calls/);
      expect(findMany).not.toHaveBeenCalled();
    });
  });
});

describe('the pages', () => {
  it('every list of activities shows the text through the one component', () => {
    for (const file of [
      ['components', 'ActivityPlanTable.tsx'], ['pages', 'VisitsPage.tsx'], ['pages', 'PlansPage.tsx'], ['pages', 'Crm360FlowPage.tsx'],
      ['pages', 'KpiPage.tsx'], ['components', 'DashboardTodayVisits.tsx'], ['components', 'PeriodSnapshotDrill.tsx'], ['pages', 'MeetingLogView.tsx'],
    ]) {
      expect([file.join('/'), /<WrittenReport\b/.test(WEB(...file))]).toEqual([file.join('/'), true]);
    }
    for (const page of ['DashboardPage.tsx', 'ManagerReportPage.tsx']) expect(WEB('pages', page)).toContain('<ActivityPlanTable');
  });

  it('the list behind a figure searches the text as well as the names', () => {
    const src = WEB('components', 'ActivityPlanTable.tsx');
    expect(src).toContain('<SearchField');
    expect(src).toMatch(/r\.agency, r\.seller, r\.recipient, r\.type, [^\n]*r\.written/);
  });

  it('a search that runs on the server waits for the word, not each letter', () => {
    for (const page of ['VisitsPage.tsx', 'MeetingLogView.tsx']) expect(WEB('pages', page)).toMatch(/useDebounced\(/);
  });
});
