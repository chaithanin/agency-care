import { readFileSync } from 'fs';
import { join } from 'path';
import { ACTIVITY_LABEL, byLastActivity, latestActivity } from '../../src/deals/last-activity.rules';
import { lastActivities, workedBetween } from '../../src/deals/last-activity';
import { cardFollowUp, planOpen } from '../../src/deals/card-follow-up.rules';
import { leadSourceOf } from '../../src/deals/lead-source.rules';
import { JOURNEY_LABEL, journeyOf, parseJourneyManual } from '../../src/deals/journey.rules';
import { loadJourneys } from '../../src/deals/deal-journey';
import { loadDealActivity } from '../../src/deals/deal-activity';
import { seenTaskWhere } from '../../src/task/task-private.rules';
import { dueWords, inboxChannelOf, lateWords, recentDay, whenText } from '../../../web/src/components/deal/dealCard';
import { matches, table, type Row } from '../management/where';

/**
 * What a deal's card and window say (owner, 2026-12-10): 51.jpg (today / yesterday, the follow-up
 * and how late, where the customer came from), 58.jpg and 62.jpg (when it was last worked on, and the
 * board in that order), 59.jpg (the photo, not its file name), 54.jpg (the customer's journey).
 */

const at = (iso: string) => new Date(iso);
const NOW = at('2026-12-10T05:00:00Z'); // 12:00 in Bangkok, 10 December

describe('when a deal was last worked on (last-activity.rules.ts)', () => {
  it('the latest of what people did; the Added date when nobody has touched it since', () => {
    expect(latestActivity([
      { at: at('2026-12-08T01:00:00Z'), kind: 'edit' },
      { at: at('2026-12-09T01:00:00Z'), kind: 'visit' },
      { at: null, kind: 'call' },
      { at: at('2026-12-01T01:00:00Z'), kind: 'added' },
    ])).toEqual({ at: at('2026-12-09T01:00:00Z'), kind: 'visit', label: ACTIVITY_LABEL.visit });
    expect(latestActivity([{ at: at('2026-12-01T01:00:00Z'), kind: 'added' }])!.label).toBe('Added');
    expect(latestActivity([])).toBeNull();
  });

  it('newest first; the same moment keeps the order the cards were read in', () => {
    const card = (id: string, iso: string | null) => ({ id, lastActivity: iso ? { at: at(iso) } : null });
    const list = [card('a', '2026-12-01T00:00:00Z'), card('b', '2026-12-09T00:00:00Z'), card('c', null), card('d', '2026-12-01T00:00:00Z')];
    expect(list.sort(byLastActivity).map((c) => c.id)).toEqual(['b', 'a', 'd', 'c']);
  });
});

/** `groupBy` with `_max`, over the same in-memory rows `table` filters. */
function grouped(rows: Row[]) {
  const t = table(rows);
  return {
    ...t,
    groupBy: async ({ by: [key], where, _max }: Row) => {
      const out = new Map<string, Row>();
      for (const r of rows.filter((x) => matches(x, where))) {
        const g = out.get(r[key]) ?? { [key]: r[key], _max: {} };
        for (const f of Object.keys(_max)) if (!g._max[f] || r[f] > g._max[f]) g._max[f] = r[f];
        out.set(r[key], g);
      }
      return [...out.values()];
    },
  };
}

describe('the reads behind it (last-activity.ts)', () => {
  const db = {
    auditLog: grouped([
      { entity: 'deal', entityId: 'd1', userId: 'u1', createdAt: at('2026-12-05T00:00:00Z') },
      // the system's own rows are not somebody working on the deal
      { entity: 'deal', entityId: 'd1', userId: null, createdAt: at('2026-12-09T23:00:00Z') },
      { entity: 'customer_lead', entityId: 'L2', userId: 'u1', createdAt: at('2026-12-08T03:00:00Z') },
    ]),
    customerRecord: grouped([{ customerLeadId: 'L1', createdAt: at('2026-12-07T00:00:00Z') }]),
    officeVisit: grouped([{ bookingId: null, leadId: 'L1', deletedAt: null, createdAt: at('2026-12-06T00:00:00Z') }]),
    conversationLog: grouped([]), callHistory: grouped([]), dealFollowUp: grouped([]),
  } as never;
  const deals = [
    { id: 'd1', leadId: 'L1', createdAt: at('2026-11-01T00:00:00Z'), stageChangedAt: at('2026-11-02T00:00:00Z'), holdNoteAt: null },
    { id: 'd2', leadId: 'L2', createdAt: at('2026-11-01T00:00:00Z'), stageChangedAt: null, holdNoteAt: null },
    { id: 'd3', leadId: null, createdAt: at('2026-11-03T00:00:00Z'), stageChangedAt: null, holdNoteAt: null },
  ];

  it('per deal, from its own rows and its customer\'s; a read that fails is left out, not the board', async () => {
    const last = await lastActivities(db, deals);
    expect(last.get('d1')).toMatchObject({ kind: 'record', at: at('2026-12-07T00:00:00Z') });
    expect(last.get('d2')).toMatchObject({ kind: 'customer' });
    expect(last.get('d3')).toMatchObject({ kind: 'added' });
    expect((await lastActivities({} as never, deals)).get('d1')).toMatchObject({ kind: 'stage' });
  });

  it('"worked on" in a range names the deals and customers from the same sources', async () => {
    const w = await workedBetween(db, { gte: at('2026-12-07T17:00:00Z'), lt: at('2026-12-08T17:00:00Z') });
    expect(w).toEqual({ dealsWorked: [], leadsWorked: ['L2'], cut: false });
    const wide = await workedBetween(db, { gte: at('2026-12-01T00:00:00Z'), lt: at('2026-12-31T00:00:00Z') });
    expect(wide.dealsWorked).toEqual(['d1']);
    expect(wide.leadsWorked.sort()).toEqual(['L1', 'L2']);
  });
});

describe('the follow-up on the card (card-follow-up.rules.ts)', () => {
  it('the earliest open one wherever it was written, and where', () => {
    const f = cardFollowUp([
      { at: at('2026-12-12T03:00:00Z'), source: 'deal' },
      { at: at('2026-12-11T03:00:00Z'), source: 'visit' },
      { at: null, source: 'customer' },
    ], NOW, false)!;
    expect(f).toMatchObject({ source: 'visit', from: 'Next plan of the last visit', overdue: false, lateDays: null, lateHours: null });
  });

  it('how late: Bangkok days, or hours for one due earlier today', () => {
    expect(cardFollowUp([{ at: at('2026-12-07T03:00:00Z'), source: 'deal' }], NOW, false)).toMatchObject({ overdue: true, lateDays: 3 });
    expect(cardFollowUp([{ at: at('2026-12-10T01:00:00Z'), source: 'customer' }], NOW, false)).toMatchObject({ overdue: true, lateDays: 0, lateHours: 4 });
  });

  it('a won or lost deal owes nobody a follow-up; a done or cancelled plan is not owed', () => {
    expect(cardFollowUp([{ at: at('2026-12-07T03:00:00Z'), source: 'deal' }], NOW, true)).toBeNull();
    expect(cardFollowUp([], NOW, false)).toBeNull();
    expect([planOpen(null), planOpen('planned'), planOpen('in_progress'), planOpen('done'), planOpen('cancelled')]).toEqual([true, true, true, false, false]);
  });

  it('reads as a person says it, the lateness first', () => {
    expect(lateWords({ overdue: true, lateDays: 3, lateHours: 72 })).toBe('3 days late');
    expect(lateWords({ overdue: true, lateDays: 1, lateHours: 30 })).toBe('1 day late');
    expect(lateWords({ overdue: true, lateDays: 0, lateHours: 5 })).toBe('5 hours late');
    expect(lateWords({ overdue: true, lateDays: 0, lateHours: 0 })).toBe('Late');
    expect(lateWords({ overdue: false, lateDays: null, lateHours: null })).toBeNull();
    expect(dueWords({ at: '2026-12-10T07:00:00Z', overdue: false }, NOW)).toBe('Due today, 14:00');
    expect(dueWords({ at: '2026-12-11T03:00:00Z', overdue: false }, NOW)).toBe('Due tomorrow, 10:00');
    expect(dueWords({ at: '2026-12-15T03:00:00Z', overdue: false }, NOW)).toBe('Due 15 Dec, 10:00');
  });
});

describe('today and yesterday, in Bangkok', () => {
  it('names the two most recent days, and the date otherwise', () => {
    expect(recentDay('2026-12-10T01:00:00Z', NOW)).toBe('Today');
    expect(recentDay('2026-12-09T17:30:00Z', NOW)).toBe('Today'); // 00:30 on 10 December in Bangkok, still the 9th in UTC
    expect(recentDay('2026-12-09T16:30:00Z', NOW)).toBe('Yesterday'); // 23:30 on the 9th in Bangkok
    expect(recentDay('2026-12-09T03:00:00Z', NOW)).toBe('Yesterday');
    expect(recentDay('2026-12-08T03:00:00Z', NOW)).toBeNull();
    expect(whenText('2026-12-10T01:00:00Z', NOW)).toBe('Today, 08:00');
    expect(whenText('2026-12-09T03:00:00Z', NOW)).toBe('Yesterday, 10:00');
    expect(whenText('2026-12-01T03:00:00Z', NOW)).toBe('01 Dec, 10:00');
  });
});

describe('where the customer came from (lead-source.rules.ts)', () => {
  it('manual, automatic or imported, on the customer list\'s own origins, and the channel', () => {
    expect(leadSourceOf({ dataSource: 'system', onlineChannel: 'line_official' }, true)).toEqual({
      mode: 'manual', modeLabel: 'Added by hand', origin: 'created', originLabel: 'Created in Agency Care', channel: 'line_official',
    });
    expect(leadSourceOf({ dataSource: 'meta_lead_ads', onlineChannel: 'instagram' }, true)).toMatchObject({ mode: 'auto', origin: 'ig_lead_ads', channel: 'instagram' });
    expect(leadSourceOf({ dataSource: 'meta_whatsapp', onlineChannel: null }, true)).toMatchObject({ mode: 'auto', channel: 'whatsapp' });
    expect(leadSourceOf({ dataSource: 'zoho_import', onlineChannel: 'facebook' }, true)).toMatchObject({ mode: 'auto', originLabel: 'Zoho', channel: 'facebook' });
    expect(leadSourceOf({ dataSource: 'venio_import', onlineChannel: null }, true)).toMatchObject({ mode: 'import', originLabel: 'Venio', channel: null });
    expect(leadSourceOf(null, true)).toBeNull();
  });

  it('respond.io is named only while it is shown; "other" is no channel', () => {
    expect(leadSourceOf({ dataSource: 'respondio', onlineChannel: 'whatsapp' }, true)).toMatchObject({ mode: 'auto', originLabel: 'respond.io' });
    expect(leadSourceOf({ dataSource: 'respondio', onlineChannel: 'whatsapp' }, false)).toMatchObject({ mode: 'manual', origin: 'created' });
    expect(leadSourceOf({ dataSource: 'zoho_import', onlineChannel: 'other' }, true)!.channel).toBeNull();
  });

  it('the channel\'s icon is the Inbox\'s', () => {
    expect([inboxChannelOf('line_official'), inboxChannelOf('facebook'), inboxChannelOf('google_ads'), inboxChannelOf(null)]).toEqual(['line', 'facebook', null, null]);
  });
});

describe('the customer\'s journey (journey.rules.ts)', () => {
  const visit = (iso: string, meetingMode: string | null, projects: string[] = [], visitType: string | null = null) => ({ at: at(iso), meetingMode, visitType, projects });

  it('read from the records: online, an appointment to come, the office, the project seen and which', () => {
    const j = journeyOf({
      online: true,
      visits: [visit('2026-12-03T03:00:00Z', 'marina_office'), visit('2026-12-05T03:00:00Z', 'project_visit', ['Lumina', 'Aqua'])],
      appointments: [{ startTime: at('2026-12-12T03:00:00Z'), status: 'confirmed', meetingMode: 'project_visit', projects: ['Lumina'] }],
      manual: null,
    }, NOW);
    expect(j.steps.filter((s) => s.reached).map((s) => s.key)).toEqual(['talking_online', 'waiting_appointment', 'met_office', 'seen_project']);
    expect(j.current).toEqual({ key: 'seen_project', label: JOURNEY_LABEL.seen_project, detail: 'Lumina, Aqua' });
    expect(j.steps.find((s) => s.key === 'waiting_appointment')!.detail).toBe('12 December 2026, 10:00 · Lumina');
  });

  it('an arrived appointment counts as met; a cancelled or past one is not waited for', () => {
    const j = journeyOf({
      online: false,
      visits: [],
      appointments: [
        { startTime: at('2026-12-04T03:00:00Z'), status: 'completed', meetingMode: 'project_visit', projects: ['Coral'] },
        { startTime: at('2026-12-20T03:00:00Z'), status: 'cancelled', meetingMode: null, projects: [] },
        { startTime: at('2026-12-09T03:00:00Z'), status: 'pending', meetingMode: null, projects: [] },
      ],
      manual: null,
    }, NOW);
    expect(j.steps.filter((s) => s.reached).map((s) => s.key)).toEqual(['seen_project']);
    expect(j.current!.detail).toBe('Coral');
  });

  it('what a person said is the furthest step; nothing known is said as nothing', () => {
    expect(journeyOf({ online: true, visits: [], appointments: [], manual: 'waiting_to_buy' }, NOW).current!.key).toBe('waiting_to_buy');
    expect(journeyOf({ online: false, visits: [], appointments: [], manual: 'made up' }, NOW)).toMatchObject({ current: null, manual: null });
    expect(parseJourneyManual('deciding')).toBe('deciding');
    expect(parseJourneyManual('')).toBeNull();
    expect(parseJourneyManual(null)).toBeNull();
    expect(() => parseJourneyManual('bought')).toThrow(/Journey must be one of/);
  });

  it('per deal, from its visits, its customer\'s appointments and the projects\' names', async () => {
    const db = {
      officeVisit: table([{ id: 'v1', bookingId: 'd1', leadId: null, deletedAt: null, visitAt: at('2026-12-05T03:00:00Z'), meetingMode: 'project_visit', visitType: null, visitProjectIds: ['p1'], projectId: null }]),
      appointment: table([{ leadId: 'L1', deletedAt: null, startTime: at('2026-12-11T03:00:00Z'), status: 'pending', meetingMode: null, projectIds: ['p2'], projectId: null, projectName: null }]),
      project: table([{ id: 'p1', name: 'Lumina' }, { id: 'p2', name: 'Aqua' }]),
    } as never;
    const j = (await loadJourneys(db, [{ id: 'd1', leadId: 'L1', customerSource: 'online', journeyStatus: null }], () => null, NOW)).get('d1')!;
    expect(j.current).toMatchObject({ key: 'seen_project', detail: 'Lumina' });
    expect(j.steps.find((s) => s.key === 'waiting_appointment')!.detail).toContain('Aqua');
    // a database without these tables: a shorter journey, not an error
    expect((await loadJourneys({} as never, [{ id: 'd1', leadId: null }], () => null, NOW)).get('d1')!.current).toBeNull();
  });
});

describe('a photo in the deal\'s history is shown, not named (59.jpg)', () => {
  const DEAL = {
    id: 'd1', leadId: 'l1', holdNote: null, holdNoteAt: null, holdNoteById: null, nextFollowUpAt: null, expireDate: null, soldAt: null,
    status: 'open', subStatus: null, unitIds: [], saleId: null, projectName: null, unit: null,
  } as never;
  const t = (h: number) => new Date(Date.UTC(2026, 11, 7, h));
  const world = {
    officeVisit: table([
      { id: 'v1', bookingId: 'd1', leadId: null, deletedAt: null, visitNo: 3, visitAt: t(5), note: 'Liked the pool', result: null, feedback: null, problemHelp: null, nextAction: null, nextVisitDate: null, discussionTopics: [], createdById: 'u1', saleId: null, photos: ['https://x/a.jpg', { url: 'https://x/b.jpg' }] },
      { id: 'v2', bookingId: 'd1', leadId: null, deletedAt: null, visitNo: 4, visitAt: t(6), note: null, result: null, feedback: null, problemHelp: null, nextAction: null, nextVisitDate: null, discussionTopics: [], createdById: 'u1', saleId: null, photos: ['https://x/c.jpg'] },
    ]),
    customerRecord: table([{ id: 'r1', customerLeadId: 'l1', kind: 'photo', data: { path: 'leads/l1/Mr.Dylan-FL-1.jpg', name: 'Mr.Dylan-FL-1.jpg' }, createdById: 'u1', createdAt: t(4) }]),
    auditLog: table([]), dealFollowUp: table([]), conversationLog: table([]), callHistory: table([]),
    dealStage: table([]), user: table([{ id: 'u1', name: 'Ann', photoUrl: null }]), employee: table([]),
    agency: table([]), customerLead: table([]), unit: table([]), task: table([]),
  } as never;

  it('the visit carries its photos; a visit with only photos still appears; a customer photo is its record', async () => {
    const a = await loadDealActivity(world, DEAL, seenTaskWhere({ userId: 'u1', employeeId: null, reportIds: [] } as never), null);
    const byId = new Map(a.entries.map((e) => [e.id, e]));
    expect(byId.get('visit-v1')).toMatchObject({ type: 'report', photos: ['https://x/a.jpg', 'https://x/b.jpg'] });
    expect(byId.get('visit-v2')).toMatchObject({ type: 'record', title: 'Office visit 4: photos', photos: ['https://x/c.jpg'] });
    expect(byId.get('record-r1')).toMatchObject({ type: 'record', title: 'Photo added', photoRecordId: 'r1' });
    expect(a.entries.some((e) => e.title.includes('.jpg'))).toBe(false);
  });

  it('the history shows them with the components that already show photos', () => {
    const ui = readFileSync(join(__dirname, '../../../web/src/components/deal/DealHistory.tsx'), 'utf8');
    expect(ui).toContain('<PhotoStrip photos={e.photos}');
    expect(ui).toContain('<AuthPhoto recordId={recordId}');
  });
});

describe('the card and the deal window use them', () => {
  const web = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');

  it('the card: added, follow-up, source, journey; the seller panel: last worked on', () => {
    const page = web('pages', 'DealsPage.tsx');
    for (const tag of ['<DealAdded at={d.createdAt} />', '<DealFollowUp followUp={d.followUp} />', '<DealSourceBadge source={d.leadSource} />', '<DealJourneyChip journey={d.journey} />', '<DealLastActivity last={deal.lastActivity} />']) {
      expect(page).toContain(tag);
    }
    expect(page).toContain('<DealJourney dealId={id} journey={data.journey} onSaved={load} />');
  });

  it('the server orders each column by the last activity and sends the facts', () => {
    const svc = readFileSync(join(__dirname, '../../src/deals/deals.service.ts'), 'utf8');
    expect(svc).toContain('for (const list of byStage.values()) list.sort(byLastActivity);');
    expect(svc).toMatch(/followUp: followUpOf\(d\),\s*\/\*\*[^*]*\*\/\s*lastActivity: lastActivity\.get\(d\.id\) \?\? null,/);
    // the journey step a person says waits for its column; nothing writes it yet
    expect(svc).not.toContain("set('journeyStatus'");
  });

  it('no new column until the owner approves it: the journey picker is held back', () => {
    const boot = readFileSync(join(__dirname, '../../src/prisma/prisma.service.ts'), 'utf8');
    expect(boot).not.toContain('journey_status');
    const schema = readFileSync(join(__dirname, '../../prisma/schema.prisma'), 'utf8');
    expect(schema).not.toMatch(/^\s*journeyStatus\s+String/m);
    const ui = web('components', 'deal', 'DealJourney.tsx');
    expect(ui).not.toContain('journeyStatus');
    expect(ui).not.toContain('<TextField');
  });
});
