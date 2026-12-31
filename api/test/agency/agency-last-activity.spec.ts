import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyService } from '../../src/agency/agency.service';
import { AgencyController } from '../../src/agency/agency.controller';
import { ROLES_KEY } from '../../src/auth/guards';
import {
  LATEST_NOTE_MAX, callOrText, lastActivityOf, lastKindOfPlan, latestNoteOf, planKind, planKindLabel,
} from '../../src/agency/last-activity.rules';
import {
  LAST_ACTIVITY_FILTERS, daysSince, matchesLastActivity, noteByline, sinceLabel,
} from '../../../web/src/utils/agencyLastActivity';

/**
 * Each agency's last activity on the agency list (manager, 2026-12-12: "need to show last visit
 * date, last call date, and the text the seller entered, and filter by category (visit, call, sold,
 * text) so we can see each agency's last activity and whether our team cares for it").
 *
 *  - the last visit / call / text are read by ONE classification (last-activity.rules), so a Matrix C
 *    is a call and a Call / Text plan sent as a message is a text; the counts beside them are untouched;
 *  - what a seller last wrote comes from one query for every agency (`latestNotes`);
 *  - the list shows them compact, sorts and filters by them.
 */

type Row = Record<string, any>;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (cond as Row[]).every((w) => matches(row, w));
    // SQL NOT: never true on a NULL column (common/activity-label keyedAsWhere, 2026-12-27)
    if (k === 'NOT' && cond && !Array.isArray(cond) && Object.keys(cond as Row).length === 1 && !['OR', 'AND', 'NOT'].includes(Object.keys(cond as Row)[0])) {
      const [f] = Object.keys(cond as Row);
      return row[f] !== null && row[f] !== undefined && !matches(row, cond as Row);
    }
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (typeof cond === 'object' && !Array.isArray(cond)) {
      // `equals`, case-insensitive when asked (keyedAsWhere, 2026-12-27)
      if ('equals' in (cond as Row)) { const c = cond as Row; return v !== null && v !== undefined && (c.mode === 'insensitive' ? String(v).toLowerCase() === String(c.equals).toLowerCase() : v === c.equals); }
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

function fakeDb(tables: Record<string, Row[]>) {
  const model = (name: string) => {
    const rows = () => tables[name] ?? [];
    return {
      findMany: jest.fn(async (q: Row = {}) => rows().filter((r) => matches(r, q.where))),
      findFirst: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      findUnique: jest.fn(async (q: Row = {}) => rows().find((r) => matches(r, q.where)) ?? null),
      count: jest.fn(async (q: Row = {}) => rows().filter((r) => matches(r, q.where)).length),
      aggregate: jest.fn(async () => ({ _sum: { amount: null } })),
      groupBy: jest.fn(async (q: Row) => {
        const out = new Map<string, Row>();
        for (const r of rows().filter((x) => matches(x, q.where))) {
          const key = (q.by as string[]).map((k) => String(r[k])).join('|');
          const g = out.get(key) ?? { ...Object.fromEntries((q.by as string[]).map((k) => [k, r[k] ?? null])), _count: { _all: 0 }, _max: {} };
          g._count._all++;
          for (const k of Object.keys(q._max ?? {})) if (r[k] != null && (g._max[k] == null || r[k] > g._max[k])) g._max[k] = r[k];
          out.set(key, g);
        }
        return [...out.values()];
      }),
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

const service = (db: unknown) =>
  new AgencyService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);

const plan = (id: string, agencyId: string, status: string, day: string, over: Row = {}): Row => ({
  id, agencyId, status, planDate: new Date(`${day}T00:00:00.000Z`), workflowTemplate: null, actionType: null,
  communicationType: null, plannedCommunicationType: null, report: null, checkin: null, ...over,
});
const deal = (id: string, agencyId: string, status: string, over: Row = {}): Row => ({
  id, agencyId, deletedAt: null, status, unitCount: 1, sellingPrice: 1_000_000, discount: 0, projectName: null,
  projectId: null, unit: null, soldAt: null, contractDate: null, bookingDate: null, agencyStaffId: null, agentName: null,
  dealType: 'sale', rentMonthly: null, rentMonths: null, ...over,
});

function world() {
  return fakeDb({
    dealStage: [{ key: 'completed', isWon: true, isLost: false }, { key: 'booking', isWon: false, isLost: false }],
    visitPlan: [
      plan('v-old', 'ag1', 'done', '2026-11-01', { workflowTemplate: 'routine_visit' }),
      plan('v', 'ag1', 'done', '2026-11-20', { workflowTemplate: 'routine_visit' }),
      plan('c', 'ag1', 'done', '2026-11-25', { workflowTemplate: 'call_appointment', communicationType: 'call' }),
      plan('t', 'ag1', 'done', '2026-11-28', { workflowTemplate: 'call_appointment', plannedCommunicationType: 'text', communicationType: 'text' }),
      // a Matrix C tick: no template, the action is the call
      plan('mc', 'ag1', 'done', '2026-12-01', { actionType: 'call' }),
      // controls: cancelled, not worked yet, and a report type that is no visit, call or text of ours
      plan('x-cancelled', 'ag1', 'cancelled', '2026-12-10', { workflowTemplate: 'call_appointment', communicationType: 'call' }),
      plan('x-ahead', 'ag1', 'pending', '2026-12-20', { workflowTemplate: 'call_appointment' }),
      plan('x-brought', 'ag1', 'done', '2026-12-11', { workflowTemplate: 'new_customer_by_agency' }),
      // ag3: a visit on the day of its sale
      plan('v3', 'ag3', 'done', '2026-12-02', { workflowTemplate: 'routine_visit' }),
      // ag4: a Call / Text plan worked, nothing recorded or planned about how: a call
      plan('c4', 'ag4', 'pending', '2026-12-04', { workflowTemplate: 'call_appointment', checkin: { id: 'ck' } }),
    ],
    agencyActivityMark: [
      { agencyId: 'ag1', activityType: 'line', status: 'done', date: new Date('2026-12-03T00:00:00.000Z') },
      { agencyId: 'ag1', activityType: 'line', status: 'planned', date: new Date('2026-12-09T00:00:00.000Z') }, // not done
      { agencyId: 'ag1', activityType: 'event', status: 'done', date: new Date('2026-12-09T00:00:00.000Z') },  // not a visit, call or text
    ],
    callHistory: [
      { agencyId: 'ag2', direction: 'outbound', status: 'completed', durationSec: 120, startedAt: new Date('2026-12-05T02:00:00Z'), createdAt: new Date('2026-12-05T02:05:00Z') },
      { agencyId: 'ag2', direction: 'inbound', status: 'completed', durationSec: 60, startedAt: new Date('2026-12-06T02:00:00Z'), createdAt: new Date('2026-12-06T02:00:00Z') },
      { agencyId: 'ag2', direction: 'outbound', status: 'missed', durationSec: 0, startedAt: new Date('2026-12-07T02:00:00Z'), createdAt: new Date('2026-12-07T02:00:00Z') },
    ],
    booking: [deal('s3', 'ag3', 'completed', { soldAt: new Date('2026-12-02T03:00:00Z') })],
  });
}

describe('the last visit, call and text - one classification', () => {
  it('reads each worked plan by what it was: a Matrix C is a call, a Call / Text sent as a message a text, an L tick a text', async () => {
    const { agencies } = await service(world()).masterStats();
    expect(agencies.ag1).toMatchObject({
      lastVisit: '2026-11-20',  // not the Matrix C of 1 Dec
      lastCall: '2026-12-01',   // the Matrix C; the cancelled call of 10 Dec is not one
      lastText: '2026-12-03',   // the L tick; the planned one of 9 Dec is not done
      lastActivity: { date: '2026-12-03', kind: 'text' },
    });
  });

  it('a connected outgoing phone call is a call; an incoming or missed one is not', async () => {
    const { agencies } = await service(world()).masterStats();
    expect(agencies.ag2).toMatchObject({ lastVisit: null, lastCall: '2026-12-05', lastText: null, lastActivity: { date: '2026-12-05', kind: 'call' } });
  });

  it('a Call / Text plan that says neither is a call', async () => {
    const { agencies } = await service(world()).masterStats();
    expect(agencies.ag4).toMatchObject({ lastCall: '2026-12-04', lastActivity: { kind: 'call' } });
  });

  it('a sale is an activity; on one day the visit names it (the order of the columns)', async () => {
    const { agencies } = await service(world()).masterStats();
    expect(agencies.ag3.lastSale?.date).toBe('2026-12-02');
    expect(agencies.ag3.lastActivity).toEqual({ date: '2026-12-02', kind: 'visit' });
    expect(lastActivityOf({ call: '2026-12-02', sale: '2026-12-03' })).toEqual({ date: '2026-12-03', kind: 'sale' });
    expect(lastActivityOf({})).toBeNull();
  });

  it('the counts beside them follow the same topic: WE VISITED and CALLS are what was keyed in (2026-12-27)', async () => {
    const { agencies } = await service(world()).masterStats();
    // the owner's "Every keyed activity, its topic": the Matrix C has no template, its action says call -
    // so it is a call, not a visit (by template alone it was counted as a visit until 2026-12-27)
    expect(agencies.ag1.visitsWeMade).toBe(2);
    expect(agencies.ag1.callsWeMade).toBe(3);
    expect(agencies.ag2.callsWeMade).toBe(1);
  });

  it('an unreadable Matrix leaves the list standing, without the L ticks', async () => {
    const db = world();
    db.agencyActivityMark.groupBy.mockRejectedValueOnce(new Error('relation does not exist'));
    const { agencies } = await service(db).masterStats();
    expect(agencies.ag1.lastText).toBe('2026-11-28');
  });

  it('the rule, plan by plan', () => {
    expect(planKind({ workflowTemplate: 'call_appointment', communicationType: 'text' })).toBe('text');
    expect(planKind({ workflowTemplate: 'call_appointment', plannedCommunicationType: 'text', communicationType: 'call' })).toBe('call'); // recorded wins
    expect(callOrText({})).toBe('call');
    expect(planKind({ actionType: 'call' })).toBe('call');
    expect(planKind({})).toBe('visit');
    expect(lastKindOfPlan({ workflowTemplate: 'new_customer_by_agency' })).toBeNull();
    expect(planKindLabel({ actionType: 'call' })).toBe('Call');
    expect(planKindLabel({ workflowTemplate: 'call_appointment', communicationType: 'call' })).toBe('Call Agency');
    expect(planKindLabel({})).toBe('Site visit');
  });
});

describe('what the seller last wrote', () => {
  it('one line, system tags out, cut at the limit; nothing written is nothing', () => {
    const at = new Date('2026-12-12T08:02:00Z');
    expect(latestNoteOf({ agencyId: 'ag1', text: '  Customer wants\n\nthe corner unit  ', at, byName: ' Naam ', kind: 'customer_note' }))
      .toEqual({ text: 'Customer wants the corner unit', date: at.toISOString(), byName: 'Naam', byUserId: null, byEmployeeId: null, kind: 'customer_note' });
    const long = latestNoteOf({ agencyId: 'ag1', text: 'x'.repeat(400), at, kind: 'agency_note' })!;
    expect(long.text.length).toBe(LATEST_NOTE_MAX);
    expect(long.text.endsWith('…')).toBe(true);
    expect(latestNoteOf({ agencyId: 'ag1', text: '   ', at, kind: 'matrix' })).toBeNull();
    expect(latestNoteOf({ agencyId: null, text: 'x', at, kind: 'matrix' })).toBeNull();
    expect(latestNoteOf({ agencyId: 'ag1', text: 'x', at: null, kind: 'matrix' })).toBeNull();
  });

  it('is ONE query for every agency, from every place a seller writes', async () => {
    const $queryRaw = jest.fn(async () => [
      { agencyId: 'ag1', text: 'Asked for the price list', at: new Date('2026-12-11T03:00:00Z'), byName: 'Naam', byUserId: 'u-naam', byEmployeeId: null, kind: 'customer_note' },
      { agencyId: 'ag2', text: '', at: new Date('2026-12-11T03:00:00Z'), byName: null, kind: 'matrix' },
    ]);
    const out = await service({ $queryRaw }).latestNotes();
    expect($queryRaw).toHaveBeenCalledTimes(1);
    expect(out.notes).toEqual({
      ag1: { text: 'Asked for the price list', date: '2026-12-11T03:00:00.000Z', byName: 'Naam', byUserId: 'u-naam', byEmployeeId: null, kind: 'customer_note' },
    });
    expect(out.basis).toMatch(/newest words a seller wrote/);
    const sql = ($queryRaw.mock.calls[0] as unknown as [TemplateStringsArray])[0].join('?');
    for (const table of ['visit_reports', 'conversation_logs', 'agency_notes', 'customer_records', 'office_visits', 'call_history', 'agency_activity_marks', 'deal_follow_ups']) {
      expect(sql).toContain(table);
    }
    expect(sql).toContain('DISTINCT ON (agency_id)');
    // a customer note reaches the agency by the lead's agency or by one of the customer's deals
    expect(sql).toMatch(/FROM customer_leads WHERE agency_id IS NOT NULL\s+UNION\s+SELECT lead_id, agency_id FROM bookings WHERE deleted_at IS NULL/);
    // nothing of the caller's goes into it
    expect(($queryRaw.mock.calls[0] as unknown[]).length).toBe(1);
  });

  it('is for management only, like the figures beside it, and is declared before /:id', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, AgencyController.prototype.latestNotes);
    expect(roles).toEqual(['manager', 'super_admin', 'admin']);
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.controller.ts'), 'utf8');
    // the decorator lines, not the comments that name them
    const at = (route: string) => src.search(new RegExp(`\\n\\s*@Get\\('${route}'\\)`));
    expect(at('latest-notes')).toBeGreaterThan(0);
    expect(at('latest-notes')).toBeLessThan(at(':id'));
  });
});

describe('the list: compact days, a filter by the last activity', () => {
  const TODAY = '2026-12-12';

  it('says how long ago, the date itself on hover; never is a dash', () => {
    expect(sinceLabel(null, TODAY)).toBe('—');
    expect(sinceLabel('2026-12-12', TODAY)).toBe('Today');
    expect(sinceLabel('2026-12-11', TODAY)).toBe('Yesterday');
    expect(sinceLabel('2026-12-07', TODAY)).toBe('5 days ago');
    expect(sinceLabel('2026-11-21', TODAY)).toBe('3 weeks ago');
    expect(sinceLabel('2026-08-01', TODAY)).toBe('4 months ago');
    expect(sinceLabel('2024-01-01', TODAY)).toBe('2 years ago');
    expect(sinceLabel('2026-12-13', TODAY)).toBe('Tomorrow');
    expect(daysSince('2026-11-12', TODAY)).toBe(30);
  });

  it('Visit / Call / Text / Sold: the most recent activity is of that kind', () => {
    const last = { date: '2026-12-10', kind: 'call' as const };
    expect(matchesLastActivity(last, 'call', TODAY)).toBe(true);
    expect(matchesLastActivity(last, 'visit', TODAY)).toBe(false);
    expect(matchesLastActivity(null, 'sale', TODAY)).toBe(false);
    expect(matchesLastActivity(null, '', TODAY)).toBe(true);
  });

  it('No activity in N days: more than N days ago, or never', () => {
    expect(matchesLastActivity({ date: '2026-11-12', kind: 'visit' }, 'quiet30', TODAY)).toBe(false); // exactly 30: within
    expect(matchesLastActivity({ date: '2026-11-11', kind: 'visit' }, 'quiet30', TODAY)).toBe(true);
    expect(matchesLastActivity(null, 'quiet90', TODAY)).toBe(true);
    expect(LAST_ACTIVITY_FILTERS.map((o) => o.label)).toEqual([
      'Visit', 'Call', 'Text', 'Sold', 'No activity in 30 days', 'No activity in 60 days', 'No activity in 90 days',
    ]);
  });

  it('a note is signed with who, when and where it was written', () => {
    expect(noteByline({ text: 'x', date: 'x', byName: 'Naam', byUserId: null, byEmployeeId: null, kind: 'customer_note' }, '12 Dec 2026'))
      .toBe('Naam · 12 Dec 2026 · Note on a customer');
  });

  it('the page: the five columns sort, the filter is client-side, the note is one request', () => {
    const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AgenciesPage.tsx'), 'utf8');
    for (const [k, label] of [['lastVisitMade', 'Last visit'], ['lastCall', 'Last call'], ['lastText', 'Last text'], ['lastActivity', 'Last activity'], ['latestNote', "Seller's latest note"]]) {
      expect(page).toContain(`<SortHead k="${k}" label="${label}"`);
      expect(page).toContain(`case '${k}': return`);
    }
    expect(page).toContain("api.get<{ notes: Record<string, LatestNote> }>('/agencies/latest-notes')");
    expect(page).toContain('matchesLastActivity((stats[a.id] ?? NO_FIGURES).lastActivity, filterLast, today)');
    expect(page).toContain('<LastActivityCell last={f.lastActivity} today={today} />');
    expect(page).toContain('<NoteCell note={notes[a.id]} lines={2} />');
  });
});
