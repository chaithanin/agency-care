import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ANSWER_HOURS, CLOSED_STAGES, KIND_LABEL, REQUEST_KINDS, adStepText, ageLevel, ageMs, ageText, approvalStepText, approvalSteps,
  compareRows, inSight, likePattern, matchesQuery, materialStepText, mergeActivity, normalPriority, parseStatus, stageMatches, toRow,
  urgencyOf, type ActivityEntry, type RequestRecord, type Viewer,
} from '../../src/agency-requests/agency-requests.rules';
import { AgencyRequestsService } from '../../src/agency-requests/agency-requests.service';
import {
  REQUEST_TABS, UNIFIED_KIND_LABEL, ageColor, listLine, pathForRequest, pathForTab, tabForPath, urgencyColor, workPathFor,
} from '../../../web/src/utils/agencyRequests';

/**
 * Agency Requests and Agency Approvals as one list (owner, 2026-12-10): who asked and who must
 * answer, with their faces; how long it has waited; how urgent it is; closed requests and their
 * history found by the search; and the approvals in the same place, with the same columns and the
 * same activity record.
 */

const HOUR = 3_600_000;
const NOW = new Date('2026-12-10T05:00:00.000Z');
const ago = (h: number) => new Date(NOW.getTime() - h * HOUR);
const ahead = (h: number) => new Date(NOW.getTime() + h * HOUR);

const rec = (over: Partial<RequestRecord> = {}): RequestRecord => ({
  kind: 'materials', id: 'm1', requestNo: 'MR-1', agencyId: 'ag-x', agencyName: 'World Class', agencyCode: 'WC',
  what: 'Brochure A x100', stage: 'pending', stageLabel: 'Waiting Approval', asked: true,
  askedBy: { name: 'Nok', userId: 'u-nok' }, answer: { people: [], group: 'Management' }, answerKeys: ['managers'],
  createdAt: ago(1), openedAt: ago(1), closedAt: null, priority: null, dueAt: null, dueWhat: null,
  fileCount: 0, path: '/material-requests/m1', canOpen: true, searchText: '', historyIds: ['m1'],
  ...over,
});

// ─── age ────────────────────────────────────────────────────────────────────

describe('how long it has been waiting', () => {
  it('reads as days and hours, hours and minutes, or minutes', () => {
    expect(ageText((3 * 24 + 4) * HOUR + 59_000)).toBe('3d 4h');
    expect(ageText(5 * HOUR + 20 * 60_000)).toBe('5h 20m');
    expect(ageText(12 * 60_000)).toBe('12m');
    expect(ageText(30_000)).toBe('just now');
    expect(ageText(-5)).toBe('just now');
  });

  it('counts from when somebody was asked to now - or to when it was closed', () => {
    expect(ageMs(rec({ openedAt: ago(76) }), NOW)).toBe(76 * HOUR);
    const closed = rec({ stage: 'delivered', openedAt: ago(76), closedAt: ago(70) });
    expect(ageMs(closed, NOW)).toBe(6 * HOUR);
  });

  it('is old past its kind\'s answer time, very old at twice it', () => {
    for (const kind of REQUEST_KINDS) {
      const limit = ANSWER_HOURS[kind] * HOUR;
      const r = { kind, stage: 'pending_approval', asked: true };
      const open = kind === 'approval' ? r : { ...r, stage: 'pending' };
      expect(ageLevel(open, limit - 1)).toBe('fresh');
      expect(ageLevel(open, limit)).toBe('old');
      expect(ageLevel(open, 2 * limit)).toBe('very_old');
    }
    expect(ANSWER_HOURS).toEqual({ support: 24, approval: 48, team: 48, materials: 48, advertising: 72 });
  });

  it('a closed request, or a draft nobody was sent, is never highlighted', () => {
    expect(ageLevel({ kind: 'materials', stage: 'delivered', asked: true }, 999 * HOUR)).toBe('closed');
    expect(ageLevel({ kind: 'advertising', stage: 'draft', asked: false }, 999 * HOUR)).toBe('fresh');
  });
});

// ─── urgency ────────────────────────────────────────────────────────────────

describe('how urgent it is - the documented rule', () => {
  it('a closed request has no urgency', () => {
    expect(urgencyOf(rec({ stage: 'delivered', priority: 'urgent' }), NOW)).toEqual({ level: null, why: 'Closed' });
  });

  it('with nothing to go on, it is normal', () => {
    expect(urgencyOf(rec(), NOW).level).toBe('normal');
  });

  it('1. the priority the requester stated, in the shared words', () => {
    expect(urgencyOf(rec({ kind: 'support', stage: 'pending', priority: 'urgent' }), NOW)).toMatchObject({ level: 'urgent' });
    expect(urgencyOf(rec({ kind: 'support', stage: 'pending', priority: 'low' }), NOW)).toMatchObject({ level: 'low' });
    expect(urgencyOf(rec({ kind: 'support', stage: 'pending', priority: 'urgent' }), NOW).why).toMatch(/as the requester set it/);
    // task priorities: medium and follow up are normal
    expect(['urgent', 'high', 'medium', 'follow_up', 'normal', 'low', 'nonsense', null].map(normalPriority))
      .toEqual(['urgent', 'high', 'normal', 'normal', 'normal', 'low', null, null]);
  });

  it('2. a date it is needed by: past it is urgent, within two days is high', () => {
    expect(urgencyOf(rec({ dueAt: ago(1), dueWhat: 'Needed by' }), NOW)).toMatchObject({ level: 'urgent', why: expect.stringMatching(/^Past its date: needed by 2026-12-10/) });
    expect(urgencyOf(rec({ dueAt: ahead(40), dueWhat: 'Needed by' }), NOW)).toMatchObject({ level: 'high' });
    expect(urgencyOf(rec({ dueAt: ahead(60), dueWhat: 'Needed by' }), NOW).level).toBe('normal');
  });

  it('3. how long it has waited against its kind\'s answer time', () => {
    expect(urgencyOf(rec({ openedAt: ago(47) }), NOW).level).toBe('normal');
    expect(urgencyOf(rec({ openedAt: ago(50) }), NOW)).toMatchObject({ level: 'high', why: expect.stringMatching(/within 2 days/) });
    expect(urgencyOf(rec({ openedAt: ago(97) }), NOW)).toMatchObject({ level: 'urgent', why: expect.stringMatching(/twice/) });
    // an advertising request has three days
    expect(urgencyOf(rec({ kind: 'advertising', stage: 'marketing', openedAt: ago(50) }), NOW).level).toBe('normal');
  });

  it('the highest of the three wins: a low priority still turns urgent when it has waited too long', () => {
    expect(urgencyOf(rec({ kind: 'team', stage: 'pending', priority: 'low', openedAt: ago(100) }), NOW).level).toBe('urgent');
    expect(urgencyOf(rec({ kind: 'team', stage: 'pending', priority: 'urgent', openedAt: ago(1) }), NOW).level).toBe('urgent');
  });

  it('a draft nobody was sent is not urgent for waiting - nobody is keeping it waiting', () => {
    expect(urgencyOf(rec({ kind: 'advertising', stage: 'draft', asked: false, openedAt: ago(500) }), NOW).level).toBe('normal');
  });

  it('the page colours only the two that matter', () => {
    expect(['urgent', 'high', 'normal', 'low', null].map((u) => urgencyColor(u as never))).toEqual(['error', 'warning', 'default', 'default', 'default']);
    expect(['very_old', 'old', 'fresh', 'closed'].map((l) => ageColor(l as never))).toEqual(['error.main', 'warning.dark', 'text.primary', 'text.secondary']);
  });
});

// ─── who may see it ─────────────────────────────────────────────────────────

describe('who sees which request (the branch\'s sight rule)', () => {
  const seller: Viewer = { all: false, agencyIds: new Set(['ag-mine']), userId: 'u-me', employeeId: 'e-me', keys: ['role:sales'] };
  const manager: Viewer = { all: true, agencyIds: new Set(), userId: 'u-boss', employeeId: null, keys: ['managers'] };

  it('a manager sees all', () => {
    expect(inSight(rec(), manager)).toBe(true);
  });

  it('anybody else: a request about an agency in their sight', () => {
    expect(inSight(rec({ agencyId: 'ag-mine' }), seller)).toBe(true);
    expect(inSight(rec({ agencyId: 'ag-x' }), seller)).toBe(false);
  });

  it('one they made, by login or by staff id', () => {
    expect(inSight(rec({ askedBy: { name: 'Me', userId: 'u-me' } }), seller)).toBe(true);
    expect(inSight(rec({ askedBy: { name: 'Me', employeeId: 'e-me' } }), seller)).toBe(true);
  });

  it('one they must answer, by name or as one of a group', () => {
    expect(inSight(rec({ answer: { people: [{ name: 'Me', employeeId: 'e-me' }], group: null }, answerKeys: [] }), seller)).toBe(true);
    expect(inSight(rec({ answer: { people: [], group: 'Sales' }, answerKeys: ['role:sales'] }), seller)).toBe(true);
    expect(inSight(rec({ answer: { people: [], group: 'Agency Support' }, answerKeys: ['fulfilment'] }), seller)).toBe(false);
  });

  it('nothing else', () => {
    expect(inSight(rec({ askedBy: { name: 'Other', userId: 'u-other' }, answer: { people: [{ name: 'X', userId: 'u-x' }], group: null } }), seller)).toBe(false);
    // a missing id never matches a missing id
    expect(inSight(rec({ askedBy: { name: 'Ghost' } }), { ...seller, employeeId: null })).toBe(false);
  });
});

// ─── search ─────────────────────────────────────────────────────────────────

describe('the search', () => {
  it('every word, anywhere in the request\'s own fields - people, notes and the stage included', () => {
    const r = rec({ searchText: 'Boss approved it: rush order', answer: { people: [{ name: 'Kate' }], group: null } });
    expect(matchesQuery(r, 'world brochure')).toBe(true);
    expect(matchesQuery(r, 'nok kate')).toBe(true);
    expect(matchesQuery(r, 'rush')).toBe(true);
    expect(matchesQuery(r, 'materials waiting')).toBe(true);
    expect(matchesQuery(r, 'brochure nobody')).toBe(false);
    expect(matchesQuery(r, '   ')).toBe(true);
  });

  it('its own % and _ are matched as themselves in the database', () => {
    expect(likePattern(' 50%_off ')).toBe('%50\\%\\_off%');
    expect(likePattern('a\\b')).toBe('%a\\\\b%');
  });

  it('open, closed or all - anything else means open', () => {
    expect(['open', 'closed', 'all', undefined, 'x'].map(parseStatus)).toEqual(['open', 'closed', 'all', 'open', 'open']);
    for (const kind of REQUEST_KINDS) {
      for (const stage of CLOSED_STAGES[kind]) {
        expect(stageMatches(kind, stage, 'closed')).toBe(true);
        expect(stageMatches(kind, stage, 'open')).toBe(false);
        expect(stageMatches(kind, stage, 'all')).toBe(true);
      }
    }
    expect(stageMatches('approval', 'pending_approval', 'open')).toBe(true);
    expect(stageMatches('approval', 'draft', 'open')).toBe(true);
  });
});

// ─── the order ──────────────────────────────────────────────────────────────

describe('the order of the list', () => {
  it('open first, most urgent then longest waiting; closed ones most recently closed first', () => {
    const rows = [
      toRow(rec({ id: 'a', openedAt: ago(1) }), NOW),
      toRow(rec({ id: 'b', openedAt: ago(100) }), NOW), // urgent by waiting
      toRow(rec({ id: 'c', openedAt: ago(10) }), NOW),
      toRow(rec({ id: 'd', stage: 'delivered', closedAt: ago(5) }), NOW),
      toRow(rec({ id: 'e', stage: 'delivered', closedAt: ago(2) }), NOW),
    ];
    expect([...rows].sort(compareRows).map((r) => r.id)).toEqual(['b', 'c', 'a', 'e', 'd']);
  });

  it('the row the page gets leaves the access fields behind', () => {
    const row = toRow(rec({ answerKeys: ['managers'], searchText: 'secret', historyIds: ['m1'] }), NOW) as unknown as Record<string, unknown>;
    expect(row.answerKeys).toBeUndefined();
    expect(row.searchText).toBeUndefined();
    expect(row.historyIds).toBeUndefined();
    expect(row).toMatchObject({ key: 'materials:m1', open: true, ageText: '1h 0m', urgency: 'normal' });
  });
});

// ─── the activity record ────────────────────────────────────────────────────

describe('one timeline for every kind', () => {
  const me = { name: 'Nok', userId: 'u-nok' };
  const boss = { name: 'Boss', userId: 'u-boss' };
  const at = (h: number) => ago(h);

  it('a step written on the trail and in the audit log shows once; oldest first', () => {
    const record: ActivityEntry[] = [
      { at: at(5), actor: me, text: 'Made the request', source: 'record' },
      { at: at(2), actor: boss, text: 'Approved it', source: 'record' },
    ];
    const log: ActivityEntry[] = [
      { at: new Date(at(5).getTime() + 300), actor: me, text: 'Created material request MR-1', source: 'log' },
      { at: new Date(at(2).getTime() + 900), actor: boss, text: 'Approved material request MR-1', source: 'log' },
      { at: at(3), actor: me, text: 'Updated material request MR-1 - changed purpose', source: 'log' },
    ];
    const comments: ActivityEntry[] = [{ at: at(1), actor: boss, text: 'Wrote: packed', source: 'comment' }];
    expect(mergeActivity(record, log, comments).map((e) => e.text)).toEqual([
      'Made the request', 'Updated material request MR-1 - changed purpose', 'Approved it', 'Wrote: packed',
    ]);
  });

  it('the same words by the same person a moment apart are one step (a team request writes one per task)', () => {
    const log: ActivityEntry[] = [1, 2, 3].map((i) => ({ at: new Date(at(1).getTime() + i * 100), actor: boss, text: 'Updated task X - status: pending to done', source: 'log' }));
    expect(mergeActivity([], log)).toHaveLength(1);
  });

  it('steps an old record kept without a time stay, in their order, at the end', () => {
    const out = mergeActivity([{ at: at(9), actor: me, text: 'Made the request', source: 'record' },
      { at: null, actor: boss, text: 'one', source: 'record' }, { at: null, actor: boss, text: 'two', source: 'record' }], []);
    expect(out.map((e) => e.text)).toEqual(['Made the request', 'one', 'two']);
  });

  it('each kind\'s steps in words', () => {
    expect(adStepText({ action: 'approved', stage: 'cmo' })).toBe('Approved the CMO approval');
    expect(adStepText({ action: 'rejected', stage: 'ceo', note: 'no budget' })).toBe('Rejected it at CEO final approval: no budget');
    expect(adStepText({ action: 'submitted', stage: 'draft' })).toBe('Sent the request for approval');
    expect(materialStepText({ action: 'deliver', note: 'to the front desk' })).toBe('Delivered the materials: to the front desk');
    expect(approvalStepText('update', { changes: ['approvalStatus: active → pending_approval'] })).toBe('Sent the agency for approval');
    expect(approvalStepText('update', { changes: ['approvalStatus: pending_approval → draft'], reason: 'No licence' })).toBe('Sent it back to the seller: No licence');
    expect(approvalStepText('approve', { changes: ['approvalStatus: pending_approval → approved'] })).toBe('Approved the agency; onboarding started');
    expect(approvalStepText('update', { changes: ['name'] })).toBeNull();
  });

  it('an approval: who sent it, who sent it back and who decided, from the audit log', () => {
    const s = approvalSteps([
      { action: 'update', userId: 'u-me', createdAt: at(30), metadata: { changes: ['approvalStatus: active → pending_approval'] } },
      { action: 'update', userId: 'u-boss', createdAt: at(20), metadata: { changes: ['approvalStatus: pending_approval → draft'], reason: 'fix' } },
      { action: 'update', userId: 'u-me', createdAt: at(10), metadata: { changes: ['approvalStatus: draft → pending_approval'] } },
      { action: 'approve', userId: 'u-boss', createdAt: at(2), metadata: { changes: ['approvalStatus: pending_approval → approved'] } },
    ]);
    expect(s.submitted).toEqual({ at: at(10), userId: 'u-me' });
    expect(s.sentBack).toEqual({ at: at(20), userId: 'u-boss', reason: 'fix' });
    expect(s.approved).toEqual({ at: at(2), userId: 'u-boss' });
  });
});

// ─── the service: the rule applied whatever the database lets through ───────

// the service reads the clock; the rows below are dated against NOW
beforeAll(() => { jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }); });
afterAll(() => { jest.useRealTimers(); });

type Row = Record<string, unknown>;
function fakeDb(data: {
  me?: Row | null; ads?: Row[]; materials?: Row[]; help?: Row[]; tasks?: Row[]; approvals?: Row[]; sightAgencies?: string[];
  auditHits?: { entity: string; entityId: string }[];
}) {
  const calls: { model: string; args: unknown }[] = [];
  const log = (model: string) => (args: unknown) => { calls.push({ model, args }); };
  const db = {
    calls,
    employee: {
      findFirst: async (args: unknown) => { log('employee.findFirst')(args); return data.me ?? null; },
      findMany: async () => [],
    },
    customerLead: { findMany: async () => [] },
    agency: {
      findMany: async (args: { select?: Row }) => {
        log('agency.findMany')(args);
        if (args.select && 'approvalStatus' in args.select) return data.approvals ?? [];
        if (args.select && Object.keys(args.select).length === 1) return (data.sightAgencies ?? []).map((id) => ({ id }));
        return [{ id: 'ag-mine', name: 'Mine Co', code: 'M1' }, { id: 'ag-x', name: 'Other Co', code: 'X1' }];
      },
    },
    user: { findMany: async () => [{ id: 'u-me', name: 'Me' }, { id: 'u-other', name: 'Other' }, { id: 'u-boss', name: 'Boss' }] },
    team: { findMany: async () => [] },
    attachment: { groupBy: async () => [] },
    auditLog: { findMany: async () => [] },
    advertisingRequest: { findMany: async (args: unknown) => { log('advertisingRequest.findMany')(args); return data.ads ?? []; } },
    materialRequest: { findMany: async (args: unknown) => { log('materialRequest.findMany')(args); return data.materials ?? []; } },
    helpRequest: { findMany: async (args: unknown) => { log('helpRequest.findMany')(args); return data.help ?? []; } },
    task: {
      findMany: async (args: { include?: unknown }) => { log('task.findMany')(args); return args.include ? data.tasks ?? [] : []; },
    },
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes('"audit_logs" a')) return data.auditHits ?? [];
      return [];
    },
  };
  return db;
}

const sightOf = (all: boolean) => ({
  sightFor: async () => (all ? { all: true } : { all: false, employeeIds: ['e-me'], userIds: ['u-me'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] }),
});
const SELLER = { id: 'u-me', name: 'Me', email: 'me@x', role: 'sales', activeRole: 'sales', additionalRoles: [], isImpersonated: false } as never;
const BOSS = { id: 'u-boss', name: 'Boss', email: 'b@x', role: 'manager', activeRole: 'manager', additionalRoles: [], isImpersonated: false } as never;

const ad = (id: string, over: Row = {}): Row => ({
  id, requestNo: `AD-${id}`, agencyId: 'ag-x', campaignName: `Campaign ${id}`, campaignType: null, objective: null, stage: 'marketing',
  approvals: [], rejectReason: null, createdById: 'u-other', createdAt: ago(10), updatedAt: ago(1), periodFrom: null, periodTo: null, ...over,
});

describe('the list, for somebody who is not a manager', () => {
  const ads = [
    ad('mine-agency', { agencyId: 'ag-mine' }),
    ad('made-by-me', { createdById: 'u-me' }),
    ad('stranger'),
    ad('closed-mine', { createdById: 'u-me', stage: 'completed', approvals: [{ action: 'completed', byId: 'u-boss', byName: 'Boss' }] }),
  ];

  it('asks the database for their agencies and their own, and keeps to the rule even when it gets more', async () => {
    const db = fakeDb({ me: { id: 'e-me', position: 'sales', teamId: null }, ads, sightAgencies: ['ag-mine'] });
    const svc = new AgencyRequestsService(db as never, sightOf(false) as never);
    const out = await svc.list(SELLER, { kind: 'advertising' });
    expect(out.rows.map((r) => r.id).sort()).toEqual(['made-by-me', 'mine-agency']);
    const where = (db.calls.find((c) => c.model === 'advertisingRequest.findMany')!.args as { where: { AND: Row[] } }).where;
    expect(where.AND).toContainEqual({ OR: [{ agencyId: { in: ['ag-mine'] } }, { createdById: 'u-me' }] });
    // open by default: the closed stages are left out
    expect(where.AND).toContainEqual({ stage: { notIn: ['completed', 'rejected'] } });
  });

  it('closed ones are there when asked for, with who answered', async () => {
    const db = fakeDb({ me: { id: 'e-me', position: 'sales', teamId: null }, ads, sightAgencies: ['ag-mine'] });
    const svc = new AgencyRequestsService(db as never, sightOf(false) as never);
    const out = await svc.list(SELLER, { kind: 'advertising', status: 'closed' });
    expect(out.rows.map((r) => r.id)).toEqual(['closed-mine']);
    expect(out.rows[0]).toMatchObject({ open: false, urgency: null, ageLevel: 'closed', answer: { people: [{ name: 'Boss', userId: 'u-boss' }] } });
  });

  it('who asked and who must answer come with the row, the age and urgency too', async () => {
    const db = fakeDb({ me: { id: 'e-me', position: 'sales', teamId: null }, ads, sightAgencies: ['ag-mine'] });
    const svc = new AgencyRequestsService(db as never, sightOf(false) as never);
    const row = (await svc.list(SELLER, { kind: 'advertising' })).rows.find((r) => r.id === 'made-by-me')!;
    expect(row).toMatchObject({
      askedBy: { name: 'Me', userId: 'u-me' }, answer: { group: 'Management' }, ageText: '10h 0m', ageLevel: 'fresh', urgency: 'normal',
      stageLabel: 'Marketing Manager review', canOpen: true, path: '/advertising/made-by-me',
    });
  });

  it('a request they must answer as one of a group is theirs to see; one for somebody else is not', async () => {
    const help = (id: string, over: Row): Row => ({
      id, requestNo: `HR-${id}`, requesterId: 'u-other', category: 'general_support', priority: 'normal', recipientType: 'user',
      recipientRole: null, recipientTeamId: null, recipientUserId: null, subject: `Help ${id}`, description: null, attachments: [],
      agencyId: 'ag-x', status: 'pending', acceptedById: null, completedAt: null, rejectReason: null, slaDueAt: null,
      createdAt: ago(3), updatedAt: ago(3), ...over,
    });
    const db = fakeDb({
      me: { id: 'e-me', position: 'sales', teamId: null }, sightAgencies: [],
      help: [help('to-sales', { recipientType: 'role', recipientRole: 'sales' }), help('to-kate', { recipientUserId: 'u-kate' })],
    });
    const svc = new AgencyRequestsService(db as never, sightOf(false) as never);
    const out = await svc.list(SELLER, { kind: 'support' });
    expect(out.rows.map((r) => r.id)).toEqual(['to-sales']);
    expect(out.rows[0].answer).toEqual({ people: [], group: 'Sales' });
  });

  it('a team request they are on is theirs; whole requests are read, so its status counts everybody', async () => {
    const task = (id: string, over: Row): Row => ({
      id, title: 'Check the agreement', description: null, status: 'pending', type: 'manual', tag: null, priority: 'medium',
      dueDate: null, createdAt: ago(5), updatedAt: ago(5), doneAt: null, reason: null, createdById: 'e-other', assignedToId: 'e-x',
      assigneeIds: [], sourceType: 'agency_team_request', sourceId: `r1:${id}`, isRecurring: false, agencyId: 'ag-x',
      assignedTo: { id: 'e-x', name: 'X', userId: 'u-x' }, ...over,
    });
    const db = fakeDb({
      me: { id: 'e-me', position: 'sales', teamId: null }, sightAgencies: [],
      tasks: [
        task('t1', { assignedToId: 'e-me', sourceId: 'r1:e-me', assignedTo: { id: 'e-me', name: 'Me', userId: 'u-me' } }),
        task('t2', { sourceId: 'r1:e-x', status: 'done', doneAt: ago(1) }),
        task('t3', { sourceId: 'r2:e-x', title: 'Not mine' }),
      ],
    });
    const svc = new AgencyRequestsService(db as never, sightOf(false) as never);
    const out = await svc.list(SELLER, { kind: 'team' });
    expect(out.rows.map((r) => r.id)).toEqual(['r1']);
    expect(out.rows[0]).toMatchObject({ stage: 'in_progress', stageLabel: 'In progress · 1 of 2 done', answer: { people: [{ name: 'Me', employeeId: 'e-me' }] } });
  });

  it('the search finds a request by its history - but only among the rows they may see', async () => {
    const db = fakeDb({
      me: { id: 'e-me', position: 'sales', teamId: null }, ads, sightAgencies: ['ag-mine'],
      // the audit log matches the stranger's request too: it must not come back
      auditHits: [{ entity: 'advertising_request', entityId: 'closed-mine' }, { entity: 'advertising_request', entityId: 'stranger' }],
    });
    const svc = new AgencyRequestsService(db as never, sightOf(false) as never);
    const out = await svc.list(SELLER, { kind: 'advertising', status: 'all', q: 'budget cut' });
    expect(out.rows.map((r) => r.id)).toEqual(['closed-mine']);
    expect(out.rows[0].historyMatch).toBe(true);
  });
});

describe('the list, for a manager', () => {
  it('every request, and the database is not narrowed', async () => {
    const db = fakeDb({ me: null, ads: [ad('a'), ad('b', { createdById: 'u-me' })] });
    const svc = new AgencyRequestsService(db as never, sightOf(true) as never);
    const out = await svc.list(BOSS, { kind: 'advertising' });
    expect(out.rows).toHaveLength(2);
    const where = (db.calls.find((c) => c.model === 'advertisingRequest.findMany')!.args as { where: { AND: Row[] } }).where;
    expect(where.AND.some((w) => 'OR' in w)).toBe(false);
  });

  it('every team request the Team Requests tab lists is in All, each under its own status (owner, 2026-12-28)', async () => {
    // the four on Nina's Team Requests tab: two pending, one done, one cancelled
    const task = (req: string, over: Row): Row => ({
      id: `t-${req}`, title: req, description: null, status: 'pending', type: 'manual', tag: null, priority: 'medium',
      dueDate: null, createdAt: ago(5), updatedAt: ago(5), doneAt: null, reason: null, createdById: 'e-boss', assignedToId: 'e-x',
      assigneeIds: [], sourceType: 'agency_team_request', sourceId: `${req}:e-x`, isRecurring: false, agencyId: 'ag-x',
      assignedTo: { id: 'e-x', name: 'X', userId: 'u-x' }, ...over,
    });
    const db = fakeDb({
      me: null,
      tasks: [
        task('test', { createdAt: ago(0.1) }),
        task('siam-royal', {}),
        task('solid-partners', { status: 'cancelled', reason: 'Not needed' }),
        task('agency-request-test', { status: 'done', doneAt: ago(1) }),
      ],
    });
    const svc = new AgencyRequestsService(db as never, sightOf(true) as never);
    const ids = async (status: string) => (await svc.list(BOSS, { status })).rows.filter((r) => r.kind === 'team').map((r) => r.id).sort();
    expect(await ids('all')).toEqual(['agency-request-test', 'siam-royal', 'solid-partners', 'test']);
    expect(await ids('open')).toEqual(['siam-royal', 'test']);
    expect(await ids('closed')).toEqual(['agency-request-test', 'solid-partners']);
    // open ones first in the whole list, then the closed ones
    const all = (await svc.list(BOSS, { status: 'all' })).rows.filter((r) => r.kind === 'team');
    expect(all.map((r) => r.open)).toEqual([true, true, false, false]);
  });

  it('an agency waiting for approval is a row like any request: who sent it, Management to answer, its age', async () => {
    const db = fakeDb({
      me: null,
      approvals: [{ id: 'ag-new', code: 'N1', name: 'New Co', zone: 'Pattaya', approvalStatus: 'pending_approval', createdAt: ago(200), updatedAt: ago(60),
        addedBy: { id: 'e-me', name: 'Me', userId: 'u-me' } }],
    });
    (db as unknown as { $queryRaw: unknown }).$queryRaw = async (strings: TemplateStringsArray) => (strings.join('?').includes(`"entity" = 'agency'`)
      ? [{ entityId: 'ag-new', userId: 'u-me', action: 'update', createdAt: ago(60), metadata: { changes: ['approvalStatus: active → pending_approval'] } }]
      : []);
    const svc = new AgencyRequestsService(db as never, sightOf(true) as never);
    const [row] = (await svc.list(BOSS, { kind: 'approval' })).rows;
    expect(row).toMatchObject({
      kind: 'approval', agencyName: 'New Co', stageLabel: 'Waiting for approval', askedBy: { name: 'Me', userId: 'u-me' },
      answer: { people: [], group: 'Management' }, ageText: '2d 12h', ageLevel: 'old', urgency: 'high',
    });
  });

  it('one kind failing does not hide the others, and is named', async () => {
    const db = fakeDb({ me: null, ads: [ad('a')] });
    (db as unknown as { materialRequest: unknown }).materialRequest = { findMany: async () => { throw new Error('down'); } };
    const svc = new AgencyRequestsService(db as never, sightOf(true) as never);
    const out = await svc.list(BOSS, {});
    expect(out.failed.map((f) => f.kind)).toEqual(['materials']);
    expect(out.rows.map((r) => r.id)).toContain('a');
  });
});

describe('one request\'s activity', () => {
  it('a request somebody may neither see in the list nor open is not found', async () => {
    const db = fakeDb({ me: { id: 'e-me', position: 'sales', teamId: null }, ads: [ad('stranger')], sightAgencies: [] });
    const svc = new AgencyRequestsService(db as never, sightOf(false) as never);
    await expect(svc.activity(SELLER, 'advertising', 'stranger')).rejects.toThrow('Request not found');
    await expect(svc.activity(SELLER, 'nonsense', 'x')).rejects.toThrow('Request not found');
  });
});

// ─── the page ───────────────────────────────────────────────────────────────

describe('one page, two menu entries', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');

  it('Agency Approvals is a tab of Agency Requests, and its address lands on it', () => {
    expect(REQUEST_TABS.map((t) => t.key)).toEqual(['all', 'approvals', 'team', 'advertising', 'materials', 'support']);
    expect(tabForPath('/agency-approvals')).toBe('approvals');
    expect(tabForPath('/agency-approvals/')).toBe('approvals');
    expect(pathForTab('approvals')).toBe('/agency-approvals');
    expect(tabForPath('/advertising', '?tab=approvals')).toBe('approvals');
    const app = WEB('App.tsx');
    expect(app).toContain('<Route path="/agency-approvals" element={<AgencyRequestsPage />} />');
    expect(app).not.toContain('<AgencyApprovalsPage />');
    expect(WEB('pages', 'AgencyRequestsPage.tsx')).toContain("{tab === 'approvals' && <AgencyApprovalsPage />}");
  });

  it('the menu keeps both entries, side by side', () => {
    const layout = WEB('components', 'Layout.tsx');
    const requests = layout.indexOf("{ to: '/advertising', label: 'Agency Requests'");
    const approvals = layout.indexOf("{ to: '/agency-approvals', label: 'Agency Approvals'");
    expect(requests).toBeGreaterThan(0);
    expect(approvals).toBeGreaterThan(requests);
    expect(layout.slice(requests, approvals).match(/\{ to: '/g)).toHaveLength(1);
  });

  it('a row opens where it is worked on through the one function, and the server agrees on where that is', () => {
    expect(workPathFor({ kind: 'approval', id: 'ag1' })).toBe('/agency-approvals');
    for (const kind of ['team', 'advertising', 'materials', 'support'] as const) {
      expect(workPathFor({ kind, id: 'x1' })).toBe(pathForRequest(kind, 'x1'));
    }
    const svc = readFileSync(join(__dirname, '../../src/agency-requests/agency-requests.service.ts'), 'utf8');
    expect(svc).toContain('path: `/advertising/${r.id}`');
    expect(svc).toContain('path: `/material-requests/${r.id}`');
    expect(svc).toContain('path: `/help-requests?id=${encodeURIComponent(r.id)}`');
    expect(svc).toContain('path: `/advertising?tab=team&request=${encodeURIComponent(g.id)}`');
  });

  it('the requests and the approvals draw the same columns with the same cells, and open the same record', () => {
    for (const page of [WEB('pages', 'AgencyRequestsPage.tsx'), WEB('pages', 'AgencyApprovalsPage.tsx')]) {
      for (const cell of ['<AskedByCell person={r.askedBy} />', '<AnswerCell r={r} />', '<AgeCell r={r} />', '<UrgencyCell r={r} />', 'color={stageColor(r)}']) {
        expect(page).toContain(cell);
      }
      expect(page).toContain('<RequestActivityDrawer target={opened}');
      expect(page).toContain('onClick={() => setOpened(r)}');
    }
    // and a request's own dialog shows that record too
    expect(WEB('pages', 'AdvertisingRequestsPage.tsx')).toContain('<RequestActivitySection kind="advertising" id={req.id}');
    expect(WEB('pages', 'MaterialRequestsPanel.tsx')).toContain('<RequestActivitySection kind="materials" id={req.id}');
  });

  it('the kinds are named the same on both sides', () => {
    expect(UNIFIED_KIND_LABEL).toEqual(KIND_LABEL);
  });

  it('the line above the list says how many wait too long, and when a kind came back full', () => {
    const r = (open: boolean, ageLevel: string) => ({ open, ageLevel }) as never;
    expect(listLine([r(true, 'old'), r(true, 'fresh'), r(false, 'closed')])).toBe('3 requests · 2 still open · 1 waiting longer than they should');
    expect(listLine([r(true, 'fresh')], ['materials'])).toBe('1 request · 1 still open · showing the newest of materials');
  });
});
