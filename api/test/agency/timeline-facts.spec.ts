import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyService } from '../../src/agency/agency.service';
import { bangkokToday } from '../../src/common/day-range';
import { channelWords, timelineFacts, timelineFrom, withTimelineDetails } from '../../src/agency/timeline-facts.rules';
import { customerReportEvents } from '../../src/agency/timeline-activity.rules';
import { maskedMetadata } from '../../src/agency/timeline-sight.rules';
import { recordDetails } from '../../src/customer-lead/record-details.rules';
import { bookingFacts, feedFrom, importOrigin, recordOrigin } from '../../src/home/feed-facts.rules';
import { factsNotShown } from '../../../web/src/utils/activityFacts';
import { filterTimelineEvents, type TimelineEvent } from '../../../web/src/utils/timelineEvents';

/**
 * An agency's History and a customer's notes say where each activity came in and what was keyed in
 * (owner, 2026-12-26: "in every activities everywhere ... we need to show what is the activities data
 * information key in ... its coming to the system from which page"). The Home feed went first
 * (test/home/feed-facts.spec.ts); the owner chose "Home feed now, rest next", and chats stay counts.
 */

type Row = Record<string, any>;
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');
const facts = (fs: { label: string; value: string }[] | undefined) => Object.fromEntries((fs ?? []).map((f) => [f.label, f.value]));

describe('where a History entry came in', () => {
  const on = (type: string, metadata: Row = {}, actor?: string) => timelineFrom({ type, actor, metadata });

  it('names the page in the menu\'s words', () => {
    expect(on('visit')).toBe('Activity Plan');
    expect(on('matrix')).toBe('Agency Matrix');
    expect(on('appointment')).toBe('Calendar');
    expect(on('office_visit')).toBe('Office Visits');
    expect(on('updated')).toBe('Agencies');
    expect(on('agency_note')).toBe('Agencies › Note');
    expect(on('phone_call')).toBe('Call Log');
    expect(on('deal_followup')).toBe('Leads › Follow-up');
    expect(on('followup')).toBe('Activity Plan › Follow-up');
    expect(on('promotion')).toBe('Agency Promotions');
    expect(on('photo')).toBe('Customer page › Photo report');
    expect(on('booking')).toBe('Leads / Booking');
    expect(on('task', { sourceType: 'appointment' })).toBe('Calendar');
    expect(on('task', { taskType: 'ai' })).toBe('Tasks (made by AI)');
  });

  it('an import, or a customer that came in online, says so', () => {
    expect(on('lead', { dataSource: 'meta_lead_ads', onlineChannel: 'instagram' })).toBe('Instagram Lead Ads');
    expect(on('lead', { dataSource: 'zoho_import' })).toBe('Import from Zoho');
    expect(on('lead', { dataSource: 'system' })).toBe('Lead Registration');
    expect(on('booking', { dataSource: 'venio_import' })).toBe('Import from Venio');
    expect(on('venio_deal')).toBe('Import from Venio');
  });

  it('respond.io and its AI Agent, unless respond.io is hidden', () => {
    expect(on('lead', { dataSource: 'respondio' })).toBe('respond.io');
    const aiNote = { recordKind: 'conversation', text: 'From respond.io AI Agent. respond.io contact id: 611208772' };
    expect(on('customer_report', aiNote)).toBe('respond.io AI Agent');
    expect(timelineFrom({ type: 'customer_report', metadata: aiNote }, false)).toBe('Customer page › General Note');
    expect(timelineFrom({ type: 'lead', metadata: { dataSource: 'respondio' } }, false)).toBe('Lead Registration');
  });

  it('a note written by a deal\'s follow-up report or an import says so', () => {
    expect(on('customer_report', { recordKind: 'conversation', recordOrigin: 'follow_up_report', text: 'Sent the price' })).toBe('Leads › Follow-up report');
    expect(on('customer_report', { recordKind: 'conversation', recordOrigin: 'import', text: 'Old note' })).toBe('Import');
  });

  it('NEGATIVE - an assignment and a conversation log say nothing: more than one page writes them', () => {
    expect(on('assigned')).toBeNull();
    expect(on('conversation')).toBeNull();
  });
});

describe('what was keyed in on a History entry', () => {
  it('a plan: its time, how, what was planned and reported, the interest, leads, time on site and who came', () => {
    expect(facts(timelineFacts({ type: 'visit', metadata: {
      planTime: '10:30', communicationType: 'call', plannedPurpose: ['Present project'], purposes: ['Present project', 'Collect leads'],
      interestLevel: 'High', newLeads: 2, duration: 45, participants: ['Naam', 'Nok'],
    } }))).toEqual({
      Time: '10:30', Channel: 'Call', Planned: 'Present project', Reported: 'Present project, Collect leads',
      Interest: 'High', 'New leads': '2', Duration: '45 min', With: 'Naam, Nok',
    });
    // nothing reported: nothing said
    expect(timelineFacts({ type: 'visit', metadata: { newLeads: 0, purposes: [], plannedPurpose: [] } })).toEqual([]);
  });

  it('a deal: its price and viewing day, never the customer\'s phone - that is the deal\'s to show', () => {
    const f = facts(timelineFacts({ type: 'booking', metadata: {
      project: 'Sky Villa', unit: 'A-12', customer: 'Khun Pallavi', sellingPrice: 3500000, viewingDate: '2026-12-27', customerPhone: '+66 81 000 0000', note: 'Paid the fee',
    } }));
    expect(f).toEqual({ Unit: 'A-12', Price: 'THB 3,500,000', 'Viewing day': '2026-12-27', Note: 'Paid the fee' });
    expect(Object.values(f).join(' ')).not.toContain('+66');
    expect(facts(timelineFacts({ type: 'booking', metadata: { dealType: 'rental', rentMonthly: 25000, rentMonths: 12 } }))).toEqual({ Rent: 'THB 25,000 a month × 12' });
  });

  it('an edit: what each field was and is, the sentences some rows carry instead left out', () => {
    expect(timelineFacts({ type: 'updated', metadata: {
      changes: ['agencyType', 'phone', 'approvalStatus: draft → pending'], before: { agencyType: 'freelance' }, after: { agencyType: 'company' },
    } })).toEqual([{ label: 'Agency type', value: 'freelance → company' }]);
  });

  it('the other kinds', () => {
    expect(facts(timelineFacts({ type: 'appointment', metadata: { apptType: 'showroom', purpose: 'Second viewing', customerName: 'Khun Raj', project: 'Sky Villa' } })))
      .toEqual({ Type: 'showroom', Purpose: 'Second viewing', Customer: 'Khun Raj', Project: 'Sky Villa' });
    expect(facts(timelineFacts({ type: 'deal_followup', metadata: { withWhom: 'customer', channel: 'line', project: 'Sky Villa', unit: 'A-12' } })))
      .toEqual({ With: 'customer', Channel: 'LINE', Project: 'Sky Villa', Unit: 'A-12' });
    expect(facts(timelineFacts({ type: 'conversation', metadata: { result: 'Will bring two buyers', nextAction: 'Call Monday' } })))
      .toEqual({ Result: 'Will bring two buyers', 'Next step': 'Call Monday' });
    expect(facts(timelineFacts({ type: 'task', metadata: { dueDate: '2026-12-30T00:00:00.000Z', priority: 'high' } }))).toEqual({ Due: '2026-12-30', Priority: 'high' });
    expect(facts(timelineFacts({ type: 'promotion', metadata: { status: 'active', startDate: '2026-12-01', endDate: '2026-12-31' } })))
      .toEqual({ Status: 'active', Runs: '2026-12-01 → 2026-12-31' });
    expect(facts(timelineFacts({ type: 'lead', metadata: { phone: '0812345678', qualProject: 'Sky Villa', source: 'Agency', nationality: 'Thai' } })))
      .toEqual({ Phone: '0812345678', 'Interested in': 'Sky Villa', 'Came from': 'Agency', Nationality: 'Thai' });
    expect(channelWords('whatsapp')).toBe('WhatsApp');
  });

  it('NEGATIVE - another seller\'s customer gives nothing back: the masked fields are not facts', () => {
    const lead = maskedMetadata('lead', { phone: '0812345678', leadId: 'l1', qualProject: 'Sky Villa' });
    expect(facts(timelineFacts({ type: 'lead', metadata: lead }))).toEqual({ 'Interested in': 'Sky Villa' });
    const visit = maskedMetadata('office_visit', { project: 'Sky Villa', note: 'Wants the corner unit', result: 'Booked' });
    expect(facts(timelineFacts({ type: 'office_visit', metadata: visit }))).toEqual({ Project: 'Sky Villa' });
    const appt = maskedMetadata('appointment', { purpose: 'Negotiate the price', apptType: 'showroom' });
    expect(facts(timelineFacts({ type: 'appointment', metadata: appt }))).toEqual({ Type: 'showroom' });
  });

  it('the entry gets `from` always and `facts` only when there are some', () => {
    const plain = withTimelineDetails({ type: 'assigned', metadata: {} });
    expect(plain).toEqual({ type: 'assigned', metadata: {}, from: null });
    expect(withTimelineDetails({ type: 'matrix', metadata: { purpose: 'Training' } })).toMatchObject({ from: 'Agency Matrix', facts: [{ label: 'Purpose', value: 'Training' }] });
  });
});

describe('a note on one of the agency\'s customers', () => {
  const people = { users: new Map([['u-naam', { id: 'u-naam', name: 'Naam' }]]), employees: new Map() };
  const ctx = { agencyLeadIds: new Set(['l1']), leadNames: new Map([['l1', 'Alal Neter']]), dealOfLead: new Map(), people };
  const ev = (data: Row, createdById: string | null = 'u-naam') =>
    customerReportEvents([{ id: 'r1', customerLeadId: 'l1', kind: 'conversation', data, createdById, createdAt: new Date('2026-12-26T03:00:00Z') }], ctx)[0];

  it('carries the note form\'s fields, and loses the empty ones an outside writer sends', () => {
    const e = ev({ description: 'From respond.io AI Agent. Buyer type: null. respond.io contact id: 611208772', callDate: '2026-12-26T10:00', nextStep: 'Follow-up', followUpDate: '2026-12-28' });
    expect(e.metadata?.text).toBe('From respond.io AI Agent. respond.io contact id: 611208772');
    expect(e.description).not.toContain('null');
    expect(facts(e.facts)).toEqual({ Date: '2026-12-26', 'Next step': 'Follow-up', 'Next follow-up': '2026-12-28' });
    expect(withTimelineDetails(e as never)).toMatchObject({ from: 'respond.io AI Agent', facts: e.facts });
  });

  it('says when a deal\'s follow-up report wrote it', () => {
    const e = ev({ note: 'Sent the price list', followUpDate: '2026-12-29', followUpReport: { dealId: 'b1' } });
    expect(e.metadata?.recordOrigin).toBe('follow_up_report');
    expect(timelineFrom(e as never)).toBe('Leads › Follow-up report');
  });
});

describe('the rules shared with the Home feed', () => {
  it('a customer\'s origin, a record written elsewhere, and a deal without its phone', () => {
    expect(importOrigin('meta_whatsapp')).toBe('WhatsApp');
    expect(importOrigin('system')).toBeNull();
    expect(recordOrigin({ followUpReport: { x: 1 } })).toBe('Leads › Follow-up report');
    expect(recordOrigin({}, { actor: 'respond.io' })).toBe('respond.io');
    expect(recordOrigin({}, { actor: 'respond.io', respondIo: false })).toBeNull();
    expect(recordOrigin({})).toBeNull();
    // the Home feed names a follow-up report too, and keeps "Customer page › General Note" otherwise
    expect(feedFrom({ kind: 'record', recordKind: 'conversation', marks: { followUpReport: { x: 1 } } })).toBe('Leads › Follow-up report');
    expect(feedFrom({ kind: 'record', recordKind: 'conversation' })).toBe('Customer page › General Note');
    expect(bookingFacts({ customerPhone: '+66 81', sellingPrice: 1 }, ['phone'])).toEqual([{ label: 'Price', value: 'THB 1' }]);
    expect(bookingFacts({ customerPhone: '+66 81' })).toEqual([{ label: 'Phone', value: '+66 81' }]);
  });
});

// ── through the real getTimeline ─────────────────────────────────────────────────────────────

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
      const OPS = ['in', 'notIn', 'not', 'gte', 'gt', 'lt', 'lte', 'is', 'isNot', 'has', 'hasSome'];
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
            case 'has': return Array.isArray(v) && v.includes(c);
            case 'hasSome': return Array.isArray(v) && (c as unknown[]).some((x) => v.includes(x));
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

function fakeDb(tables: Record<string, Row[]>) {
  const model = (name: string) => {
    const rows = () => tables[name] ?? [];
    return {
      findMany: jest.fn(async (q: Row = {}) => {
        const out = rows().filter((r) => matches(r, q.where));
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
  return new Proxy({}, { get: (_t, name: string) => { if (!cache.has(name)) cache.set(name, model(name)); return cache.get(name); } }) as any;
}

function service(db: unknown) {
  const svc = new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  (svc as unknown as { assertAgencyAccess: () => Promise<void> }).assertAgencyAccess = async () => undefined;
  return svc;
}

const TODAY = bangkokToday();
const day = (offset: number) => { const d = new Date(`${TODAY}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + offset); return d; };
const NAAM = { id: 'e-naam', name: 'Naam', code: 'S-07', userId: 'u-naam' };
const NOK_EMP = { id: 'e-nok', name: 'Nok', code: 'S-09', userId: 'u-nok', isActive: true };
const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;
const NOK = { id: 'u-nok', role: 'sales', activeRole: 'sales', employeeId: 'e-nok', name: 'Nok' } as never;

function trivedi() {
  return fakeDb({
    agency: [{ id: 'ag-trivedi', name: 'Trivedi Real Estate', code: 'AG-TRV', createdAt: new Date('2026-01-01') }],
    user: [{ id: 'u-naam', name: 'Naam' }, { id: 'u-nok', name: 'Nok' }, { id: 'u-rio', name: 'respond.io' }],
    employee: [NAAM, NOK_EMP],
    team: [],
    visitPlan: [{
      id: 'p1', agencyId: 'ag-trivedi', employeeId: NAAM.id, planDate: day(-1), planTime: '10:30', status: 'done',
      workflowTemplate: 'call_appointment', actionType: null, communicationType: 'call', plannedCommunicationType: null,
      employee: NAAM, report: { visitType: null, purposes: ['Present project'], interestLevel: 'High', newLeads: 2, summary: 'Two buyers next week' },
      checkin: null, workPhotos: [], attendees: [], purpose: ['Present project'], note: null, createdAt: day(-1),
    }],
    booking: [{
      id: 'b1', agencyId: 'ag-trivedi', leadId: 'l-naam', deletedAt: null, customerName: 'Khun Raj', projectName: 'Sky Villa', unit: 'A-12', status: 'booking',
      sellingPrice: 3500000, viewingDate: new Date('2026-12-27T00:00:00Z'), customerPhone: '+66 81 000 0000', dataSource: 'system', dealType: 'sale',
      saleId: 'u-naam', closerId: null, createdById: 'u-naam', createdAt: day(-2),
    }],
    customerLead: [
      { id: 'l-naam', agencyId: 'ag-trivedi', name: 'Khun Raj', primaryType: 'lead', phone: '0811111111', dataSource: 'respondio', qualProject: 'Sky Villa', ownerIds: ['e-naam'], closerIds: [], teamId: null, createdAt: day(-3) },
      { id: 'l-nok', agencyId: 'ag-trivedi', name: 'Khun Nida', primaryType: 'lead', phone: '0822222222', dataSource: 'system', qualProject: 'Sea View', ownerIds: ['e-nok'], closerIds: [], teamId: null, createdAt: day(-4) },
    ],
    customerRecord: [
      { id: 'r-ai', customerLeadId: 'l-naam', kind: 'conversation', data: { description: 'From respond.io AI Agent. Buyer type: null. respond.io contact id: 611208772', followUpDate: '2026-12-28' }, createdById: 'u-rio', createdAt: day(-1) },
    ],
    officeVisit: [
      { id: 'ov1', agencyId: 'ag-trivedi', agencyIds: ['ag-trivedi'], leadId: 'l-naam', saleId: 'u-naam', purpose: 'walk_in', customerName: 'Khun Raj', note: 'Wants the corner unit', result: 'Booked', status: 'completed', photos: [], projectId: null, visitAt: day(-2) },
    ],
  });
}

describe('through the real History', () => {
  const byType = (t: any, type: string) => t.events.filter((e: any) => e.type === type);

  it('a manager sees where each entry came in and what was keyed in on it', async () => {
    const t = (await service(trivedi()).getTimeline('ag-trivedi', undefined, MGR)) as any;
    const [visit] = byType(t, 'visit');
    expect(visit.from).toBe('Activity Plan');
    expect(facts(visit.facts)).toMatchObject({ Time: '10:30', Channel: 'Call', Planned: 'Present project', Interest: 'High', 'New leads': '2' });
    const [deal] = byType(t, 'booking');
    expect(deal.from).toBe('Leads / Booking');
    expect(facts(deal.facts)).toEqual({ Unit: 'A-12', Price: 'THB 3,500,000', 'Viewing day': '2026-12-27' });
    const raj = byType(t, 'lead').find((e: any) => e.metadata.leadId === 'l-naam');
    expect(raj.from).toBe('respond.io');
    expect(facts(raj.facts)).toMatchObject({ Phone: '0811111111', 'Interested in': 'Sky Villa' });
    const [note] = byType(t, 'customer_report');
    expect(note).toMatchObject({ from: 'respond.io AI Agent' });
    expect(note.description).toBe('Note on the customer · Khun Raj: From respond.io AI Agent. respond.io contact id: 611208772');
    expect(facts(note.facts)).toEqual({ 'Next follow-up': '2026-12-28' });
  });

  it('NEGATIVE - a seller looking at another seller\'s customer gets no phone and no visit note back as facts', async () => {
    const t = (await service(trivedi()).getTimeline('ag-trivedi', undefined, NOK)) as any;
    const raj = byType(t, 'lead').find((e: any) => e.metadata.name === 'Khun Raj');
    expect(raj.metadata.masked).toBe(true);
    expect(facts(raj.facts)).toEqual({ 'Interested in': 'Sky Villa' });
    const nida = byType(t, 'lead').find((e: any) => e.metadata.leadId === 'l-nok');
    expect(facts(nida.facts)).toMatchObject({ Phone: '0822222222' });
    const visits = byType(t, 'office_visit');
    for (const v of visits) expect(JSON.stringify(v.facts ?? [])).not.toMatch(/corner unit|Booked/);
    // and no note on another seller's customer at all
    expect(byType(t, 'customer_report')).toEqual([]);
  });

  it('NEGATIVE - with respond.io hidden, the History names the pages instead', async () => {
    const was = process.env.RESPONDIO_HIDDEN;
    process.env.RESPONDIO_HIDDEN = 'true';
    try {
      const t = (await service(trivedi()).getTimeline('ag-trivedi', undefined, MGR)) as any;
      expect(JSON.stringify(t.events.map((e: any) => e.from))).not.toContain('respond.io');
      expect(byType(t, 'customer_report')[0].from).toBe('Customer page › General Note');
    } finally {
      if (was === undefined) delete process.env.RESPONDIO_HIDDEN; else process.env.RESPONDIO_HIDDEN = was;
    }
  });
});

describe('a record on the customer\'s page', () => {
  it('a note sent with Details shows them, without its empty fields, and its other fields as facts', () => {
    const d = recordDetails('conversation', { description: 'From respond.io AI Agent. Buyer type: null. respond.io contact id: 611208772', callOutcome: 'Asked for prices', followUpDate: '2026-12-28' }, 'respond.io');
    expect(d).toEqual({
      from: 'respond.io AI Agent',
      text: 'From respond.io AI Agent. respond.io contact id: 611208772',
      facts: [{ label: 'Outcome', value: 'Asked for prices' }, { label: 'Next follow-up', value: '2026-12-28' }],
    });
  });

  it('a typed note keeps its words as typed and says nothing about where: it was written here', () => {
    expect(recordDetails('conversation', { note: 'Budget: -\nCall after 5', channel: 'call' }, 'Naam')).toEqual({ from: null, text: 'Budget: -\nCall after 5' });
  });

  it('a follow-up report from the Leads board, and other kinds, say where they came from only', () => {
    expect(recordDetails('conversation', { note: 'Sent the price list', followUpReport: { dealId: 'b1' } }, 'Naam').from).toBe('Leads › Follow-up report');
    expect(recordDetails('deal', { dealName: 'Sky Villa A-12' }, 'respond.io')).toEqual({ from: 'respond.io' });
    expect(recordDetails('deal', { dealName: 'Sky Villa A-12' }, 'respond.io', false)).toEqual({ from: null });
  });

  it('the records list sends them', () => {
    const svc = read('api', 'src', 'customer-lead', 'customer-lead.service.ts');
    const start = svc.indexOf('async listRecords(');
    const body = svc.slice(start, svc.indexOf('\n  }\n', start));
    expect(body).toContain('...recordDetails(r.kind, r.data, createdByName, respondIo)');
    expect(body).toContain('const respondIo = !respondIoHidden();');
  });
});

describe('on screen', () => {
  it('a fact the entry already says is not said again', () => {
    const fs = [{ label: 'New leads', value: '2' }, { label: 'Duration', value: '30 min' }, { label: 'Interest', value: 'High' }, { label: 'Time', value: '10:30' }];
    expect(factsNotShown(fs, ['Done · Call Agency · 2 lead(s) · 30 min on site'])).toEqual([{ label: 'Interest', value: 'High' }, { label: 'Time', value: '10:30' }]);
    // "2" is not said by a date
    expect(factsNotShown([{ label: 'New leads', value: '2' }], ['2026-12-26'])).toEqual([{ label: 'New leads', value: '2' }]);
    expect(factsNotShown(fs, [])).toEqual(fs);
    expect(factsNotShown(undefined, ['x'])).toEqual([]);
    expect(factsNotShown([{ label: 'Rent', value: 'THB 1 (a+b)' }], ['thb 1 (a+b) paid'])).toEqual([]);
  });

  it('the History search finds an entry by where it came in and by a fact', () => {
    const e: TimelineEvent = { type: 'booking', date: '2026-12-26', metadata: { status: 'booking' }, from: 'Import from Venio', facts: [{ label: 'Viewing day', value: '2026-12-27' }] };
    expect(filterTimelineEvents([e], 'venio')).toHaveLength(1);
    expect(filterTimelineEvents([e], 'viewing 2026-12-27')).toHaveLength(1);
    expect(filterTimelineEvents([e], 'zoho')).toHaveLength(0);
  });

  it('both History views show where it came in and the facts not already on the row', () => {
    const dialog = read('web', 'src', 'pages', 'AgenciesPage.tsx');
    expect(dialog).toContain('<ActivityFrom from={ev.from} />');
    expect(dialog).toContain('facts={factsNotShown(ev.facts, [');
    const page = read('web', 'src', 'components', 'AgencyTimeline.tsx');
    expect(page).toContain('<ActivityFrom from={e.from} />');
    expect(page).toContain('const facts = factsNotShown(e.facts, [title, detail, planned.join');
    expect(page).toContain('facts={factsNotShown(e.facts, [title, detail])}');
  });

  it('the General Note tab lists a note sent with Details too, read-only, with where it came from', () => {
    const recs = read('web', 'src', 'components', 'CustomerRecords.tsx');
    expect(recs).toContain('const notes = rows.filter((r) => shownText(r).length > 0);');
    expect(recs).toContain("onClick={editable ? () => openNoteEdit(r) : undefined}");
    expect(recs).toContain('{editable && <Tooltip title="Edit note">');
    expect(recs).toContain('<ActivityFrom from={r.from} />');
    // NEGATIVE - the typed-notes-only filter is gone
    expect(recs).not.toContain("return typeof n === 'string' && n.trim().length > 0;");
  });

  it('NEGATIVE - no words of a chat are read for any of it', () => {
    for (const f of [['api', 'src', 'agency', 'timeline-facts.rules.ts'], ['api', 'src', 'customer-lead', 'record-details.rules.ts']]) {
      expect(read(...f)).not.toMatch(/respondIoMessage|inboxMessage|inbox_messages|respondio_messages|waMessage/);
    }
  });
});
