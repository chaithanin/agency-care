import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyService } from '../../src/agency/agency.service';
import { bangkokToday } from '../../src/common/day-range';
import {
  appointmentState, dealInSight, isUpcoming, markShown, markState, phoneCallTitle, planState, TIMELINE_CAPS,
} from '../../src/agency/timeline-activity.rules';
import { appointmentInSight, isAgencyOfficeVisit, maskedMetadata, officeVisitInSight } from '../../src/agency/timeline-sight.rules';
import {
  TIMELINE_TYPES, eventHref, eventLabel, filterTimelineEvents, maskedLabelOf, timelineAuthor, upcomingHeading, withUpcoming,
} from '../../../web/src/utils/timelineEvents';

/**
 * The agency's Activity tab (manager, 2026-12-12): "all seller activities under each agency need to
 * show in the agency activities at the top".
 *
 * The case: Trivedi Real Estate's customer Khun Pallavi has a deal with seller Naam whose "Last
 * report" - "Note on the customer", 12 Dec 15:02 - was not on the agency's timeline, while visits
 * planned for 14 and 24 December sat at the top of it. These run the real `getTimeline` over a small
 * database that APPLIES each query's where, order and take, so the room each read has is tested too.
 */

type Row = Record<string, any>;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (cond as Row[]).every((w) => matches(row, w));
    if (k === 'NOT') return Array.isArray(cond) ? !cond.some((w) => matches(row, w)) : !matches(row, cond);
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (typeof cond === 'object' && !Array.isArray(cond)) {
      const ops = Object.keys(cond);
      const OPS = ['in', 'notIn', 'not', 'gte', 'gt', 'lt', 'lte', 'is', 'isNot'];
      if (ops.length && ops.every((o) => OPS.includes(o))) {
        return ops.every((o) => {
          const c = (cond as Row)[o];
          switch (o) {
            case 'in': return (c as unknown[]).includes(v);
            case 'notIn': return v !== null && v !== undefined && !(c as unknown[]).includes(v);
            case 'not': return c === null ? v !== null && v !== undefined : v !== null && v !== undefined && v !== c;
            case 'gte': return v != null && +v >= +c;
            case 'gt': return v != null && +v > +c;
            case 'lt': return v != null && +v < +c;
            case 'lte': return v != null && +v <= +c;
            case 'is': return c === null ? v == null : v != null && matches(v, c);
            case 'isNot': return c === null ? v != null : v == null || !matches(v, c);
            default: return false;
          }
        });
      }
      return matches(v ?? {}, cond);
    }
    return v === cond;
  });
}

function ordered(rows: Row[], orderBy: Row | Row[] | undefined): Row[] {
  const keys = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []).flatMap((o) => Object.entries(o));
  if (!keys.length) return rows;
  return [...rows].sort((a, b) => {
    for (const [k, dir] of keys) {
      const x = a[k] instanceof Date ? a[k].getTime() : a[k];
      const y = b[k] instanceof Date ? b[k].getTime() : b[k];
      if (x === y) continue;
      const s = x > y ? 1 : -1;
      return dir === 'desc' ? -s : s;
    }
    return 0;
  });
}

function fakeDb(tables: Record<string, Row[]>) {
  const model = (name: string) => {
    const rows = () => tables[name] ?? [];
    return {
      findMany: jest.fn(async (q: Row = {}) => {
        const out = ordered(rows().filter((r) => matches(r, q.where)), q.orderBy);
        return typeof q.take === 'number' ? out.slice(0, q.take) : out;
      }),
      findFirst: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      findUnique: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      count: jest.fn(async (q: Row = {}) => rows().filter((r) => matches(r, q.where)).length),
      groupBy: jest.fn(async () => []),
      aggregate: jest.fn(async () => ({})),
    };
  };
  const cache = new Map<string, ReturnType<typeof model>>();
  return new Proxy({}, {
    get: (_t, name: string) => {
      if (!cache.has(name)) cache.set(name, model(name));
      return cache.get(name);
    },
  }) as any;
}

const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;

function service(db: unknown) {
  const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  (svc as unknown as { assertAgencyAccess: () => Promise<void> }).assertAgencyAccess = async () => undefined;
  return svc;
}

// Dates relative to the real Bangkok today, so the split is tested whatever day it runs.
const TODAY = bangkokToday();
const day = (offset: number) => {
  const d = new Date(`${TODAY}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d;
};
const at = (offset: number, hhmm = '08:02') => new Date(`${day(offset).toISOString().slice(0, 10)}T${hhmm}:00.000Z`);

const NAAM = { id: 'e-naam', name: 'Naam', code: 'S-07', userId: 'u-naam' };
const plan = (id: string, offset: number, status: string, over: Row = {}): Row => ({
  id, agencyId: 'ag-trivedi', employeeId: NAAM.id, planDate: day(offset), planTime: null, status,
  workflowTemplate: null, actionType: null, communicationType: null, plannedCommunicationType: null,
  employee: NAAM, report: null, checkin: null, workPhotos: [], attendees: [], purpose: [],
  note: null, outcomeNote: null, callNote: null, checkinSkippedReason: null, createdAt: day(offset), ...over,
});

/** Trivedi Real Estate, its customers and deals, with controls from another agency. */
function trivedi(extra: Record<string, Row[]> = {}) {
  return fakeDb({
    agency: [{ id: 'ag-trivedi', name: 'Trivedi Real Estate', code: 'AG-TRV', createdAt: new Date('2026-01-01') }],
    user: [{ id: 'u-naam', name: 'Naam' }, { id: 'u-mgr', name: 'Manager Mai' }],
    employee: [NAAM],
    customerLead: [
      { id: 'l-own', agencyId: 'ag-trivedi', name: 'Khun Somchai', createdAt: new Date('2026-11-01') },
      // Khun Pallavi is registered to another agency - her deal is with Trivedi
      { id: 'l-pallavi', agencyId: 'ag-other', name: 'Khun Pallavi', createdAt: new Date('2026-11-02') },
      { id: 'l-stranger', agencyId: 'ag-other', name: 'Khun Stranger', createdAt: new Date('2026-11-03') },
    ],
    booking: [
      { id: 'b-pallavi', agencyId: 'ag-trivedi', leadId: 'l-pallavi', deletedAt: null, customerName: 'Khun Pallavi', projectName: 'Sky Villa', unit: 'A-12', status: 'booking', createdAt: new Date('2026-11-05') },
      // the agency's own customer also has a deal with it: one record, found both ways, listed once
      { id: 'b-own', agencyId: 'ag-trivedi', leadId: 'l-own', deletedAt: null, customerName: 'Khun Somchai', projectName: null, unit: null, status: 'booking', createdAt: new Date('2026-11-06') },
      { id: 'b-del', agencyId: 'ag-trivedi', leadId: 'l-stranger', deletedAt: new Date('2026-11-07'), customerName: 'Khun Stranger', status: 'booking', createdAt: new Date('2026-11-07') },
    ],
    customerRecord: [
      { id: 'r-pallavi', customerLeadId: 'l-pallavi', kind: 'note', data: { note: 'Customer wants the corner unit, will decide after the site visit' }, createdById: 'u-naam', createdAt: at(0, '08:02') },
      { id: 'r-own', customerLeadId: 'l-own', kind: 'conversation', data: { callOutcome: 'Interested', description: 'Asked for the price list' }, createdById: 'u-naam', createdAt: at(-2) },
      { id: 'r-empty', customerLeadId: 'l-own', kind: 'note', data: {}, createdById: 'u-naam', createdAt: at(-3) },             // nothing written: not a report
      { id: 'r-task', customerLeadId: 'l-own', kind: 'task', data: { note: 'not a report' }, createdById: 'u-naam', createdAt: at(-3) }, // another kind
      { id: 'r-stranger', customerLeadId: 'l-stranger', kind: 'note', data: { note: 'deleted deal only' }, createdById: 'u-naam', createdAt: at(-1) }, // control
    ],
    visitPlan: [
      plan('p-done', -1, 'done', { workflowTemplate: 'routine_visit' }),
      plan('p-call', -2, 'done', { workflowTemplate: 'call_appointment', communicationType: 'call' }),
      plan('p-text', -3, 'done', { workflowTemplate: 'call_appointment', plannedCommunicationType: 'text', communicationType: 'text' }),
      plan('p-matrix-c', -4, 'done', { actionType: 'call' }),                 // a Matrix C tick: no template
      plan('p-missed', -5, 'pending'),                                         // its day passed: history, as a missed plan
      plan('p-today-open', 0, 'pending'),                                      // today, still waiting: ahead
      plan('p-today-done', 0, 'done'),                                         // today, done: history
      plan('p-14', 2, 'pending', { workflowTemplate: 'routine_visit' }),       // "Visit - Pending · Site visit" on the 14th
      plan('p-24', 12, 'pending', { workflowTemplate: 'routine_visit' }),
      plan('p-ahead-cancelled', 5, 'cancelled'),                               // a future date: ahead whatever it says
    ],
    callHistory: [
      { id: 'c1', agencyId: 'ag-trivedi', leadId: null, employeeId: NAAM.id, direction: 'outbound', status: 'completed', durationSec: 190, startedAt: at(-1, '03:00'), createdAt: at(-1, '03:05'), summary: 'Confirmed Saturday visit', followUp: null, contactName: 'Khun Raj' },
      { id: 'c2', agencyId: null, leadId: 'l-pallavi', employeeId: NAAM.id, direction: 'inbound', status: 'completed', durationSec: 30, startedAt: null, createdAt: at(-2, '04:00'), summary: null, followUp: null, contactName: null },
      { id: 'c-other', agencyId: 'ag-other', leadId: null, employeeId: NAAM.id, direction: 'outbound', status: 'completed', durationSec: 10, startedAt: at(-1), createdAt: at(-1) }, // control
    ],
    agencyNote: [{ id: 'n1', agencyId: 'ag-trivedi', body: 'Owner prefers LINE before noon', createdById: 'u-mgr', createdByName: 'Manager Mai', createdAt: at(-6) }],
    auditLog: [
      { entity: 'agency', entityId: 'ag-trivedi', action: 'update', createdAt: at(-6), user: { name: 'Manager Mai' }, metadata: { note: 'added a note', noteId: 'n1' } },
      { entity: 'agency', entityId: 'ag-trivedi', action: 'update', createdAt: at(-7), user: { name: 'Manager Mai' }, metadata: { changes: ['phone'] } },
    ],
    dealFollowUp: [
      { id: 'f1', bookingId: 'b-pallavi', withWhom: 'customer', channel: 'line', note: 'Sent the floor plan', byId: 'u-naam', createdAt: at(-1, '06:00') },
      { id: 'f-del', bookingId: 'b-del', withWhom: 'customer', channel: null, note: 'deleted deal', byId: 'u-naam', createdAt: at(-1) }, // control
    ],
    agencyActivityMark: [
      { id: 'm-line', agencyId: 'ag-trivedi', employeeId: NAAM.id, date: day(-3), activityType: 'line', status: 'done', note: null, purpose: null, customerName: null, reason: null },
      { id: 'm-visit-note', agencyId: 'ag-trivedi', employeeId: NAAM.id, date: day(-1), activityType: 'visit', status: 'done', note: 'Met the new manager', purpose: null, customerName: null, reason: null },
      { id: 'm-visit-bare', agencyId: 'ag-trivedi', employeeId: NAAM.id, date: day(-1), activityType: 'visit', status: 'done', note: '[matrix]', purpose: null, customerName: null, reason: null }, // its plan is there already
      { id: 'm-appt', agencyId: 'ag-trivedi', employeeId: NAAM.id, date: day(-2), activityType: 'visit_us', status: 'done', note: '[appointment]', purpose: null, customerName: null, reason: null }, // the appointment's shadow
      { id: 'm-event-ahead', agencyId: 'ag-trivedi', employeeId: NAAM.id, date: day(3), activityType: 'event', status: 'planned', note: 'Launch party', purpose: null, customerName: null, reason: null },
    ],
    appointment: [
      { id: 'a-past', agencyId: 'ag-trivedi', deletedAt: null, status: 'completed', apptDate: day(-8), apptType: 'showroom', sale: { id: 'u-naam', name: 'Naam' }, projectName: 'Sky Villa' },
      { id: 'a-ahead', agencyId: 'ag-trivedi', deletedAt: null, status: 'confirmed', apptDate: day(4), apptType: 'showroom', sale: { id: 'u-naam', name: 'Naam' }, projectName: 'Sky Villa' },
    ],
    ...extra,
  });
}

const timeline = async (filters?: Record<string, string>, extra?: Record<string, Row[]>) =>
  (await service(trivedi(extra)).getTimeline('ag-trivedi', filters, MGR)) as any;
const ids = (events: any[], type: string, key: string) => events.filter((e) => e.type === type).map((e) => e.metadata?.[key]);

describe('Khun Pallavi: the seller\'s notes on the agency\'s customers are on its timeline', () => {
  it('a note on a customer whose DEAL is with the agency appears, with who wrote it and when', async () => {
    const t = await timeline();
    const note = t.events.find((e: any) => e.metadata?.recordId === 'r-pallavi');
    expect(note).toBeDefined();
    expect(note.type).toBe('customer_report');
    expect(note.actor).toBe('Naam');
    expect(note.date).toBe(at(0, '08:02').toISOString());
    expect(note.metadata).toMatchObject({ leadName: 'Khun Pallavi', via: 'deal', project: 'Sky Villa', unit: 'A-12', authorUserId: 'u-naam' });
    expect(eventLabel(note)).toMatchObject({ title: 'Note on the customer · Khun Pallavi' });
    expect(eventLabel(note).detail).toContain('corner unit');
    expect(eventHref(note)).toBe('/customers/l-pallavi');
  });

  it('a note on a customer registered to the agency appears too - once, though it is found both ways', async () => {
    const t = await timeline();
    expect(ids(t.events, 'customer_report', 'recordId').sort()).toEqual(['r-own', 'r-pallavi']);
    expect(t.events.find((e: any) => e.metadata?.recordId === 'r-own').metadata.via).toBe('lead');
  });

  it('NEGATIVE - an empty note, another kind of record, and a customer of a deleted deal are not shown', async () => {
    const t = await timeline();
    const recs = ids(t.events, 'customer_report', 'recordId');
    for (const id of ['r-empty', 'r-task', 'r-stranger']) expect(recs).not.toContain(id);
  });

  it('phone calls with the agency or its customers, the notes on the agency and the deal follow-ups are there', async () => {
    const t = await timeline();
    expect(ids(t.events, 'phone_call', 'callId').sort()).toEqual(['c1', 'c2']);
    const c1 = t.events.find((e: any) => e.metadata?.callId === 'c1');
    expect(c1).toMatchObject({ actor: 'Naam', date: at(-1, '03:00').toISOString() }); // when it was made
    expect(eventLabel(c1).title).toBe('Call out, 3 min');
    expect(eventLabel(c1).detail).toContain('Confirmed Saturday visit');
    const note = t.events.find((e: any) => e.type === 'agency_note');
    expect(note).toMatchObject({ actor: 'Manager Mai', metadata: { text: 'Owner prefers LINE before noon' } });
    expect(ids(t.events, 'deal_followup', 'followUpId')).toEqual(['f1']);
    expect(eventLabel(t.events.find((e: any) => e.type === 'deal_followup')).title).toBe('Follow-up with the customer by LINE');
  });

  it('the note\'s bare "Updated" entry is gone - the note says it with its words; other edits stay', async () => {
    const t = await timeline();
    const updated = t.events.filter((e: any) => e.type === 'updated');
    expect(updated).toHaveLength(1);
    expect(updated[0].metadata.changes).toEqual(['phone']);
  });

  it('Matrix: an L tick (never a plan) and a tick\'s own note are shown; a bare tick and the appointment\'s shadow are not', async () => {
    const t = await timeline();
    expect(ids(t.events, 'matrix', 'markId').sort()).toEqual(['m-line', 'm-visit-note']);
    const line = t.events.find((e: any) => e.metadata?.markId === 'm-line');
    expect(eventLabel(line).title).toBe('Matrix L · LINE');
    expect(eventLabel(t.events.find((e: any) => e.metadata?.markId === 'm-visit-note')).detail).toContain('Met the new manager');
  });
});

describe('Upcoming is kept apart from what happened', () => {
  it('plans after today, and today\'s that are still waiting, are Upcoming - soonest first; the history has none of them', async () => {
    const t = await timeline();
    const ahead = t.upcoming.map((e: any) => e.metadata?.planId ?? e.metadata?.markId ?? e.metadata?.status);
    expect(t.upcoming.filter((e: any) => e.type === 'visit').map((e: any) => e.metadata.planId))
      .toEqual(['p-today-open', 'p-14', 'p-ahead-cancelled', 'p-24']);
    expect(ahead).toContain('m-event-ahead');
    expect(t.upcoming.some((e: any) => e.type === 'appointment')).toBe(true);
    const past = ids(t.events, 'visit', 'planId');
    for (const id of ['p-today-open', 'p-14', 'p-24', 'p-ahead-cancelled']) expect(past).not.toContain(id);
    expect(past).toEqual(expect.arrayContaining(['p-done', 'p-call', 'p-text', 'p-matrix-c', 'p-missed', 'p-today-done']));
    // newest first, and nothing in the history is after today
    const end = day(1).getTime();
    expect(t.events.every((e: any) => new Date(e.date).getTime() < end)).toBe(true);
    const times = t.events.map((e: any) => new Date(e.date).getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(t.upcoming.every((e: any) => e.upcoming === true)).toBe(true);
  });

  it('plans ahead do not use up the room of the plans that were made', async () => {
    const past = Array.from({ length: TIMELINE_CAPS.pastPlans }, (_, i) => plan(`old${i}`, -(i + 1), 'done'));
    const ahead = Array.from({ length: 30 }, (_, i) => plan(`new${i}`, i + 1, 'pending'));
    const t = await timeline(undefined, { visitPlan: [...ahead, ...past] });
    expect(t.events.filter((e: any) => e.type === 'visit')).toHaveLength(TIMELINE_CAPS.pastPlans);
    expect(t.upcoming.filter((e: any) => e.type === 'visit')).toHaveLength(30);
  });

  it('the filters apply to Upcoming too', async () => {
    const t = await timeline({ type: 'appointment' });
    expect(t.events.every((e: any) => e.type === 'appointment')).toBe(true);
    expect(t.upcoming.map((e: any) => e.type)).toEqual(['appointment']);
    const until = await timeline({ to: day(3).toISOString().slice(0, 10) });
    expect(until.upcoming.some((e: any) => e.metadata?.planId === 'p-24')).toBe(false);
    expect(until.upcoming.some((e: any) => e.metadata?.planId === 'p-14')).toBe(true);
  });

  it('the type and Responsible filters reach the new entries', async () => {
    const t = await timeline({ type: 'customer_report,phone_call' });
    expect(new Set(t.events.map((e: any) => e.type))).toEqual(new Set(['customer_report', 'phone_call']));
    const mine = await timeline({ employeeId: NAAM.id });
    expect(mine.events.every((e: any) => e.actor === 'Naam')).toBe(true);
    expect(mine.events.some((e: any) => e.type === 'customer_report')).toBe(true);
    expect(mine.events.some((e: any) => e.type === 'agency_note')).toBe(false); // written by the manager
    const project = await timeline({ project: 'Sky Villa' });
    expect(project.events.some((e: any) => e.metadata?.recordId === 'r-pallavi')).toBe(true);
    expect(project.projects).toContain('Sky Villa');
  });

  it('the rule itself', () => {
    expect(isUpcoming('2026-12-14', '2026-12-12', 'open')).toBe(true);
    expect(isUpcoming('2026-12-14', '2026-12-12', 'closed')).toBe(true);    // cancelled, but next week: not above today
    expect(isUpcoming('2026-12-14', '2026-12-12', 'happened')).toBe(false); // worked early: it happened
    expect(isUpcoming('2026-12-12', '2026-12-12', 'open')).toBe(true);
    expect(isUpcoming('2026-12-12', '2026-12-12', 'closed')).toBe(false);
    expect(isUpcoming('2026-12-11', '2026-12-12', 'open')).toBe(false);     // missed: history
    expect(isUpcoming(null, '2026-12-12', 'open')).toBe(false);
    expect(planState({ status: 'pending', report: { id: 'r' } })).toBe('happened');
    expect(planState({ status: 'postponed' })).toBe('closed');
    expect(planState({ status: 'pending' })).toBe('open');
    expect(appointmentState('checked_in')).toBe('happened');
    expect(appointmentState('no_show')).toBe('closed');
    expect(appointmentState('confirmed')).toBe('open');
    expect(markState('planned')).toBe('open');
  });
});

describe('a plan is labelled by what it was', () => {
  it('a Call Agency plan reads as a call, a Text Agency plan as a text, a Matrix C as "Call" - none as a site visit', async () => {
    const t = await timeline();
    const by = (id: string) => t.events.find((e: any) => e.metadata?.planId === id);
    expect(by('p-call').metadata).toMatchObject({ kind: 'call', kindLabel: 'Call Agency', workflowTemplate: 'call_appointment' });
    expect(eventLabel(by('p-call')).title).toBe('Call Agency — Completed');
    expect(by('p-text').metadata).toMatchObject({ kind: 'text', kindLabel: 'Text Agency' });
    expect(by('p-matrix-c').metadata).toMatchObject({ kind: 'call', kindLabel: 'Call', actionType: 'call' });
    expect(eventLabel(by('p-matrix-c')).title).toBe('Call — Completed');
    for (const id of ['p-call', 'p-text', 'p-matrix-c']) {
      expect(by(id).description).not.toContain('Visit agency');
      expect(eventLabel(by(id)).detail).not.toContain('Site visit');
    }
    expect(by('p-done').metadata).toMatchObject({ kind: 'visit', kindLabel: 'We Visit the Agency Office' });
    expect(by('p-missed').metadata).toMatchObject({ kind: 'visit', kindLabel: 'Site visit' }); // says nothing: a site visit, as always
  });

  it('an answer from before still reads (no kindLabel): the old words', () => {
    expect(eventLabel({ type: 'visit', date: 'x', metadata: { status: 'done' } }).title).toBe('Visit — Completed');
    expect(eventLabel({ type: 'visit', date: 'x', metadata: { status: 'done' } }).detail).toContain('Site visit');
  });
});

describe('the page', () => {
  const ui = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'AgencyTimeline.tsx'), 'utf8').replace(/\r\n/g, '\n');

  it('reads Upcoming apart, closed until asked for, with a count, searched like the rest', () => {
    expect(ui).toContain('setUpcoming(r.data?.upcoming ?? []);');
    expect(ui).toContain('const [showUpcoming, setShowUpcoming] = useState(false);');
    expect(ui).toContain('const shownUpcoming = useMemo(() => filterTimelineEvents(upcoming, query), [upcoming, query]);');
    expect(ui).toContain('{upcomingHeading(shownUpcoming.length)}');
    expect(ui).toContain('<Collapse in={showUpcoming} unmountOnExit>');
    expect(upcomingHeading(3)).toBe('3 upcoming plans');
    expect(upcomingHeading(1)).toBe('1 upcoming plan');
  });

  it('every entry shows who did it with their face', () => {
    expect(ui).toContain('<Avatar src={staffPhotoFor(faces, who)}');
    expect(timelineAuthor({ type: 'phone_call', date: 'x', actor: 'Naam', metadata: { authorEmployeeId: 'e-naam', authorUserId: 'u-naam' } }))
      .toEqual({ name: 'Naam', employeeId: 'e-naam', userId: 'u-naam' });
    expect(timelineAuthor({ type: 'created', date: 'x', actor: 'System' })).toBeNull();
  });

  it('the new kinds have filter chips, and the search reads their words but not their ids', () => {
    const keys = TIMELINE_TYPES.map((t) => t.key);
    for (const k of ['customer_report', 'phone_call', 'agency_note', 'deal_followup', 'matrix']) expect(keys).toContain(k);
    const note = { type: 'customer_report', date: 'x', actor: 'Naam', metadata: { recordId: 'r-xyz', leadId: 'l-xyz', leadName: 'Khun Pallavi', text: 'corner unit' } };
    expect(filterTimelineEvents([note], 'pallavi corner')).toHaveLength(1);
    expect(filterTimelineEvents([note], 'r-xyz')).toHaveLength(0);
  });
});

describe('the dialogs that list everything in one column still show the plans ahead', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

  it('the agency list\'s History and both Reports page dialogs read `upcoming` as well as `events`', () => {
    const list = WEB('pages', 'AgenciesPage.tsx');
    const reports = WEB('pages', 'ReportsPage.tsx');
    expect(list).toContain('.then((r) => setEvents(withUpcoming<TimelineEvent>(r.data)))');
    expect(reports).toContain('.then((r) => setEvents(withUpcoming(r.data)))');
    expect(reports).toContain("api.get(`/agencies/${agencyId}/timeline`).then((r) => setEvents(withUpcoming(r.data))).catch(() => {}),");
    // nobody reads the history alone into a one-column list any more
    expect(reports).not.toContain('setEvents(r.data?.events ?? [])');
    expect(list).not.toContain('r.data?.events');
  });

  it('in the order they always had: newest first, the plans ahead at the top', async () => {
    const t = await timeline();
    const merged = withUpcoming(t);
    expect(merged).toHaveLength(t.events.length + t.upcoming.length);
    const times = merged.map((e) => new Date(e.date).getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(merged[0].metadata?.planId).toBe('p-24');
    expect(withUpcoming({ events: [{ type: 'x', date: '2026-12-01' }] })).toHaveLength(1); // an older answer
    expect(withUpcoming(null)).toEqual([]);
  });
});

describe('customer sight: opening an agency does not open its customers (owner, 2026-12-10)', () => {
  // Nok is a seller with Trivedi assigned; Naam is the seller of Khun Somchai and Khun Pallavi.
  const NOK = { id: 'u-nok', role: 'sales', activeRole: 'sales', employeeId: 'e-nok', name: 'Nok' } as never;
  const NOK_EMP = { id: 'e-nok', name: 'Nok', code: 'S-09', userId: 'u-nok', isActive: true };
  const leads = [
    { id: 'l-own', agencyId: 'ag-trivedi', name: 'Khun Somchai', ownerIds: ['e-naam'], closerIds: [], teamId: null, createdAt: new Date('2026-11-01') },
    { id: 'l-pallavi', agencyId: 'ag-other', name: 'Khun Pallavi', ownerIds: ['e-naam'], closerIds: [], teamId: null, createdAt: new Date('2026-11-02') },
    { id: 'l-nok', agencyId: 'ag-trivedi', name: 'Khun Nida', ownerIds: ['e-nok'], closerIds: [], teamId: null, createdAt: new Date('2026-11-04') },
  ];
  const deals = (pallaviCloser: string | null) => [
    { id: 'b-pallavi', agencyId: 'ag-trivedi', leadId: 'l-pallavi', deletedAt: null, customerName: 'Khun Pallavi', projectName: 'Sky Villa', unit: 'A-12', status: 'booking', saleId: 'u-naam', closerId: pallaviCloser, createdById: 'u-naam', createdAt: new Date('2026-11-05') },
    { id: 'b-own', agencyId: 'ag-trivedi', leadId: 'l-own', deletedAt: null, customerName: 'Khun Somchai', projectName: null, unit: null, status: 'booking', saleId: 'u-naam', closerId: null, createdById: 'u-naam', createdAt: new Date('2026-11-06') },
    // a deal with no customer record, Nok's own: its follow-up is hers
    { id: 'b-nok', agencyId: 'ag-trivedi', leadId: null, deletedAt: null, customerName: 'Walk-in', projectName: null, unit: null, status: 'booking', saleId: 'u-nok', closerId: null, createdById: 'u-nok', createdAt: new Date('2026-11-07') },
  ];
  const extra = (pallaviCloser: string | null = null) => ({
    employee: [NAAM, NOK_EMP],
    user: [{ id: 'u-naam', name: 'Naam' }, { id: 'u-mgr', name: 'Manager Mai' }, { id: 'u-nok', name: 'Nok' }],
    team: [],
    customerLead: leads,
    booking: deals(pallaviCloser),
    customerRecord: [
      { id: 'r-pallavi', customerLeadId: 'l-pallavi', kind: 'note', data: { note: 'Customer wants the corner unit' }, createdById: 'u-naam', createdAt: at(0, '08:02') },
      { id: 'r-own', customerLeadId: 'l-own', kind: 'conversation', data: { description: 'Asked for the price list' }, createdById: 'u-naam', createdAt: at(-2) },
      { id: 'r-nok', customerLeadId: 'l-nok', kind: 'note', data: { note: 'Nida will come on Sunday' }, createdById: 'u-nok', createdAt: at(-1) },
    ],
    callHistory: [
      { id: 'c-agency', agencyId: 'ag-trivedi', leadId: null, employeeId: NAAM.id, direction: 'outbound', status: 'completed', durationSec: 190, startedAt: at(-1, '03:00'), createdAt: at(-1, '03:05') },
      { id: 'c-somchai', agencyId: 'ag-trivedi', leadId: 'l-own', employeeId: NAAM.id, direction: 'outbound', status: 'completed', durationSec: 60, startedAt: at(-1, '04:00'), createdAt: at(-1, '04:00') },
      { id: 'c-pallavi', agencyId: null, leadId: 'l-pallavi', employeeId: NAAM.id, direction: 'inbound', status: 'completed', durationSec: 30, startedAt: null, createdAt: at(-2, '04:00') },
      { id: 'c-nida', agencyId: null, leadId: 'l-nok', employeeId: 'e-nok', direction: 'outbound', status: 'completed', durationSec: 30, startedAt: at(-2), createdAt: at(-2) },
    ],
    dealFollowUp: [
      { id: 'f-pallavi', bookingId: 'b-pallavi', withWhom: 'customer', channel: 'line', note: 'Sent the floor plan', byId: 'u-naam', createdAt: at(-1, '06:00') },
      { id: 'f-own', bookingId: 'b-own', withWhom: 'customer', channel: null, note: 'Price list sent', byId: 'u-naam', createdAt: at(-1, '07:00') },
      { id: 'f-nok', bookingId: 'b-nok', withWhom: 'agency', channel: null, note: 'Walk-in paperwork', byId: 'u-nok', createdAt: at(-1, '08:00') },
    ],
  });
  const view = async (user: unknown, pallaviCloser: string | null = null) =>
    (await service(trivedi(extra(pallaviCloser))).getTimeline('ag-trivedi', undefined, user as never)) as any;
  const shown = (t: any) => ({
    notes: ids(t.events, 'customer_report', 'recordId').sort(),
    calls: ids(t.events, 'phone_call', 'callId').sort(),
    followUps: ids(t.events, 'deal_followup', 'followUpId').sort(),
  });

  it('a seller sees the notes, calls and follow-ups of their own customers only - not another seller\'s customer of the same agency', async () => {
    const t = await view(NOK);
    expect(shown(t)).toEqual({ notes: ['r-nok'], calls: ['c-agency', 'c-nida'], followUps: ['f-nok'] });
    const words = JSON.stringify(t);
    for (const secret of ['corner unit', 'price list', 'Sent the floor plan']) expect(words.toLowerCase()).not.toContain(secret.toLowerCase());
  });

  it('what belongs to the agency alone stays: its notes, its Matrix ticks, a call about no customer', async () => {
    const t = await view(NOK);
    expect(t.events.some((e: any) => e.type === 'agency_note')).toBe(true);
    expect(ids(t.events, 'matrix', 'markId')).toEqual(expect.arrayContaining(['m-line', 'm-visit-note']));
    expect(ids(t.events, 'phone_call', 'callId')).toContain('c-agency');
  });

  it('added to Khun Pallavi\'s deal, the seller sees her note, her call and the deal\'s follow-up - still not Khun Somchai\'s', async () => {
    const t = await view(NOK, 'u-nok');
    expect(shown(t)).toEqual({ notes: ['r-nok', 'r-pallavi'], calls: ['c-agency', 'c-nida', 'c-pallavi'], followUps: ['f-nok', 'f-pallavi'] });
  });

  it('a manager sees all of it', async () => {
    const t = await view(MGR);
    expect(shown(t)).toEqual({
      notes: ['r-nok', 'r-own', 'r-pallavi'],
      calls: ['c-agency', 'c-nida', 'c-pallavi', 'c-somchai'],
      followUps: ['f-nok', 'f-own', 'f-pallavi'],
    });
  });

  it('the deal rule: its customer in sight, or the viewer on it; a company viewer always', () => {
    const seller = { all: false as const, employeeIds: ['e-nok'], userIds: ['u-nok'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] };
    expect(dealInSight(seller, { leadId: 'l-x', saleId: 'u-naam' }, new Set(['l-x']))).toBe(true);
    expect(dealInSight(seller, { leadId: 'l-x', saleId: 'u-naam' }, new Set())).toBe(false);
    expect(dealInSight(seller, { leadId: null, closerId: 'u-nok' }, new Set())).toBe(true);
    expect(dealInSight(seller, { leadId: null, createdById: 'u-other' }, new Set())).toBe(false);
    expect(dealInSight({ all: true }, { leadId: null }, new Set())).toBe(true);
  });

  // The entries the history showed before 2026-12-12 (leads, lead photos, customer office visits,
  // appointments): another seller's customer keeps the entry and loses its phone, note, photos and
  // link (timeline-sight.rules) - as on the agency's Customers brought tab.
  const ov = (id: string, over: Row): Row => ({
    id, agencyId: 'ag-trivedi', deletedAt: null, leadId: null, saleId: null, saleIds: [], createdById: 'u-mgr',
    purpose: 'walk_in', customerName: 'Guest', note: null, result: null, status: 'completed', photos: [], visitAt: at(-4), projectId: null, ...over,
  });
  const older = (somchaiCloser: string | null = null) => {
    const base = extra();
    return {
      ...base,
      customerLead: leads.map((l) => ({ ...l, phone: `08-${l.id}` })),
      booking: deals(null).map((d) => (d.id === 'b-own' ? { ...d, closerId: somchaiCloser } : d)),
      customerRecord: [
        ...base.customerRecord,
        { id: 'ph-own', customerLeadId: 'l-own', kind: 'photo', data: { name: 'somchai-passport.jpg' }, createdById: 'u-naam', createdAt: at(-3) },
        { id: 'ph-nok', customerLeadId: 'l-nok', kind: 'photo', data: { name: 'nida.jpg' }, createdById: 'u-nok', createdAt: at(-3) },
      ],
      officeVisit: [
        ov('ov-somchai', { leadId: 'l-own', saleId: 'u-naam', saleIds: ['u-naam'], createdById: 'u-naam', customerName: 'Khun Somchai', note: 'Budget 12M, wants a sea view', result: 'Interested', photos: [{ url: 'https://x/somchai.jpg' }] }),
        ov('ov-nida', { leadId: 'l-nok', saleId: 'u-nok', saleIds: ['u-nok'], createdById: 'u-nok', customerName: 'Khun Nida', note: 'Nida brought her husband', photos: [{ url: 'https://x/nida.jpg' }] }),
        ov('ov-agency', { saleId: 'u-naam', saleIds: ['u-naam'], createdById: 'u-naam', purpose: 'agency_meeting', customerName: 'Trivedi staff', note: 'Agency staff training' }),
        ov('ov-recorded-by-nok', { saleId: 'u-other', createdById: 'u-nok', customerName: 'Walk-in guest', note: 'Recorded by Nok' }),
      ],
      appointment: [
        { id: 'a-naam', agencyId: 'ag-trivedi', deletedAt: null, status: 'completed', apptDate: day(-8), apptType: 'showroom', purpose: 'Second viewing, price talk', customerName: 'Khun Somchai', sale: { id: 'u-naam', name: 'Naam' }, saleId: 'u-naam', createdById: 'u-naam', projectName: 'Sky Villa' },
        { id: 'a-nok', agencyId: 'ag-trivedi', deletedAt: null, status: 'completed', apptDate: day(-9), apptType: 'showroom', purpose: 'First viewing', customerName: 'Khun Nida', sale: { id: 'u-nok', name: 'Nok' }, saleId: 'u-nok', createdById: 'u-nok', projectName: 'Sky Villa' },
      ],
    };
  };
  const viewOlder = async (user: unknown, somchaiCloser: string | null = null) =>
    (await service(trivedi(older(somchaiCloser))).getTimeline('ag-trivedi', undefined, user as never)) as any;
  const entry = (t: any, type: string, customerName: string) => t.events.find((e: any) => e.type === type && e.metadata?.customerName === customerName);
  const leadEntry = (t: any, name: string) => t.events.find((e: any) => e.type === 'lead' && e.metadata?.name === name);

  it('older entries: another seller\'s lead stays, with no phone and no link; the seller\'s own lead is whole', async () => {
    const t = await viewOlder(NOK);
    expect(leadEntry(t, 'Khun Somchai').metadata).toMatchObject({ name: 'Khun Somchai', phone: null, leadId: null, masked: true, maskedLabel: "Another seller's customer" });
    const nida = leadEntry(t, 'Khun Nida');
    expect(nida.metadata).toMatchObject({ leadId: 'l-nok', phone: '08-l-nok' });
    expect(nida.metadata.masked).toBeUndefined();
  });

  it('older entries: another seller\'s customer\'s photos, office-visit note, result, photos and link, and appointment purpose are held back', async () => {
    const t = await viewOlder(NOK);
    expect(ids(t.events, 'photo', 'leadId')).toEqual(['l-nok']);
    const somchaiVisit = entry(t, 'office_visit', 'Khun Somchai');
    expect(somchaiVisit.metadata).toMatchObject({ visitId: null, note: null, result: null, photos: [], photoCount: 0, masked: true, customerName: 'Khun Somchai' });
    expect(somchaiVisit.description).not.toContain('📷');
    expect(eventHref(somchaiVisit)).toBeNull();
    expect(entry(t, 'appointment', 'Khun Somchai').metadata).toMatchObject({ purpose: null, masked: true });
    const words = JSON.stringify(t);
    for (const secret of ['08-l-own', 'Budget 12M', 'somchai.jpg', 'somchai-passport', 'Second viewing']) expect(words).not.toContain(secret);
  });

  it('older entries: the seller\'s own customer, a visit about the agency itself and a visit the seller recorded stay whole', async () => {
    const t = await viewOlder(NOK);
    expect(entry(t, 'office_visit', 'Khun Nida').metadata).toMatchObject({ visitId: 'ov-nida', note: 'Nida brought her husband', photoCount: 1 });
    expect(entry(t, 'office_visit', 'Trivedi staff').metadata).toMatchObject({ visitId: 'ov-agency', note: 'Agency staff training' });
    expect(entry(t, 'office_visit', 'Walk-in guest').metadata).toMatchObject({ visitId: 'ov-recorded-by-nok', note: 'Recorded by Nok' });
    const nidaAppt = entry(t, 'appointment', 'Khun Nida');
    expect(nidaAppt.metadata).toMatchObject({ purpose: 'First viewing' });
    expect(nidaAppt.metadata.masked).toBeUndefined();
  });

  it('older entries: added to Khun Somchai\'s deal, the seller sees his lead, photos and visit whole', async () => {
    const t = await viewOlder(NOK, 'u-nok');
    expect(leadEntry(t, 'Khun Somchai').metadata).toMatchObject({ leadId: 'l-own', phone: '08-l-own' });
    expect(ids(t.events, 'photo', 'leadId').sort()).toEqual(['l-nok', 'l-own']);
    expect(entry(t, 'office_visit', 'Khun Somchai').metadata).toMatchObject({ visitId: 'ov-somchai', note: 'Budget 12M, wants a sea view' });
  });

  it('older entries: a manager sees every one of them whole', async () => {
    const t = await viewOlder(MGR);
    expect(t.events.filter((e: any) => e.metadata?.masked)).toEqual([]);
    expect(ids(t.events, 'photo', 'leadId').sort()).toEqual(['l-nok', 'l-own']);
    expect(JSON.stringify(t)).toContain('Budget 12M');
  });

  it('the rules: an office visit by its customer or the people on it, an agency visit always; an appointment by its sale or maker', () => {
    const seller = { all: false as const, employeeIds: ['e-nok'], userIds: ['u-nok'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] };
    expect(officeVisitInSight(seller, { leadId: 'l-x', saleId: 'u-naam' }, new Set(['l-x']))).toBe(true);
    expect(officeVisitInSight(seller, { leadId: 'l-x', saleId: 'u-naam' }, new Set())).toBe(false);
    expect(officeVisitInSight(seller, { leadId: 'l-x', saleIds: ['u-naam', 'u-nok'] }, new Set())).toBe(true);
    expect(officeVisitInSight(seller, { purpose: 'agency_meeting', saleId: 'u-naam' }, new Set())).toBe(true);
    expect(officeVisitInSight(seller, { purpose: 'new_agency' }, new Set())).toBe(true);
    expect(officeVisitInSight({ all: true }, { leadId: 'l-x' }, new Set())).toBe(true);
    expect(isAgencyOfficeVisit('walk_in')).toBe(false);
    expect(appointmentInSight(seller, { saleId: 'u-naam', createdById: 'u-nok' })).toBe(true);
    expect(appointmentInSight(seller, { saleId: 'u-naam', createdById: 'u-naam' })).toBe(false);
    expect(appointmentInSight({ all: true }, {})).toBe(true);
    expect(maskedMetadata('lead', { name: 'A', phone: '1', leadId: 'l' })).toEqual({ name: 'A', phone: null, leadId: null, masked: true, maskedLabel: "Another seller's customer" });
    // a kind that is not a customer's keeps everything and is not marked
    expect(maskedMetadata('promotion', { title: 'X' })).toEqual({ title: 'X' });
  });

  it('the page marks a held-back entry with the Customers brought words', () => {
    const src = readFileSync(join(__dirname, '../../../web/src/components/AgencyTimeline.tsx'), 'utf8');
    expect(src).toMatch(/e\.metadata\?\.masked/);
    expect(src).toMatch(/maskedLabelOf\(e\)/);
    expect(maskedLabelOf({ type: 'lead', date: '', metadata: { masked: true } } as any)).toBe("Another seller's customer");
    expect(maskedLabelOf({ type: 'lead', date: '', metadata: { masked: true, maskedLabel: 'X' } } as any)).toBe('X');
  });
});

describe('the rules for what is shown', () => {
  it('a Matrix tick is shown for an L or E, or for what a person wrote on it', () => {
    const m = { id: 'm', employeeId: 'e', date: new Date(), status: 'done' };
    expect(markShown({ ...m, activityType: 'line' })).toBe(true);
    expect(markShown({ ...m, activityType: 'event' })).toBe(true);
    expect(markShown({ ...m, activityType: 'visit' })).toBe(false);
    expect(markShown({ ...m, activityType: 'visit', note: '[appointment]' })).toBe(false);
    expect(markShown({ ...m, activityType: 'call', note: ' [matrix] ' })).toBe(false);
    expect(markShown({ ...m, activityType: 'call', customerName: 'Khun A' })).toBe(true);
  });

  it('a phone call says which way it went and how long', () => {
    expect(phoneCallTitle({ direction: 'outbound', status: 'completed', durationSec: 190 })).toBe('Call out, 3 min');
    expect(phoneCallTitle({ direction: 'inbound', status: 'completed', durationSec: null })).toBe('Call in');
    expect(phoneCallTitle({ direction: 'inbound', status: 'missed' })).toBe('Missed call in');
  });

  it('the endpoint\'s access rule is unchanged: the agency-access check comes first', () => {
    const svc = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.service.ts'), 'utf8');
    const start = svc.indexOf('async getTimeline(');
    expect(svc.slice(start, start + 400)).toContain('await this.assertAgencyAccess(agencyId, user);');
  });
});
