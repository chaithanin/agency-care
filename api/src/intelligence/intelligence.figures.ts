/**
 * The Management Dashboard's numbers, counted from the facts the service read (intelligence.rows.ts).
 * Pure. Every figure on the page and the records it opens come from the SAME facts, already narrowed
 * by every filter, so a number and its list cannot disagree.
 */
import { round2, sumMoney } from '../common/money';
import {
  AGENCY_CLASSES, AGENCY_CLASS_LABEL, CHANNELS, CHANNEL_LABEL, CUSTOMER_STATUSES, CUSTOMER_STATUS_LABEL, JOURNEY_LABEL, JOURNEY_STEPS,
  TASK_STATES,
  type AgencyClass, type AgencyScoreRow, type AttentionItem, type Bar, type JourneyStep, type OverviewAnswer, type ProjectRow,
  type SellerScoreRow, type Stat, type TaskState,
} from './intelligence.contract';
import {
  AGENCY_SCORE_BASIS, agencyClasses, agencyScores, completionRate, monthLabel, monthsOf, noRecentContact, purposesOf, rankOrder,
  type ParsedFilters,
} from './intelligence.rules';
import { dayActivityOf } from './intelligence.day-activity';
import type {
  ActivityFact, ContactedRow, CustomerFact, FollowUpFact, FollowUpState, HoldFact, MangoFact, SaleFact, TaskFact,
} from './intelligence.rows';

export interface PersonInfo { id: string; name: string; teamId: string | null; team: string | null; sells: boolean }

export interface AgencyInfo {
  id: string;
  name: string;
  code: string | null;
  active: boolean;
  /** One of the reader's agencies (active, not legacy); the others are here because a record names them. */
  listed: boolean;
  /** Active assignments: employee ids, main sellers first. */
  sellerIds: string[];
  /** When it was added, yyyy-mm-dd. */
  createdAt: string | null;
  /** Last call, message or visit by the people in sight, any time up to the end of the period. */
  lastContact: string | null;
  /** Last customer registered to it in sight, any time up to the end of the period. */
  lastCustomer: string | null;
}

/** Everything one request read, narrowed by the reader's sight and by every filter. */
export interface Dataset {
  range: { from: string; to: string; today: string };
  sees: 'company' | 'team' | 'self';
  notes: string[];
  filters: ParsedFilters;
  activities: ActivityFact[];
  /** Calls and messages from the Monday of this week / the 1st of this month to today, every other filter applied. */
  recent: ActivityFact[];
  weekStart: string;
  monthStart: string;
  followUps: FollowUpFact[];
  /** Customers registered in the period, each once; `introduced` marks the ones an agency brought. */
  customers: CustomerFact[];
  /** Customers in sight whose next follow-up date has passed and who are not closed (any registration date). */
  followUpDue: CustomerFact[];
  holds: HoldFact[];
  sales: SaleFact[];
  mango: MangoFact[];
  mangoConnected: boolean;
  tasks: TaskFact[];
  agencies: AgencyInfo[];
  people: PersonInfo[];
  /** Employee ids the reader may see; null for everyone. */
  inSight: string[] | null;
  /** The reader may open the Manager Report (a salesperson may not). */
  sellerLinks: boolean;
  choices: OverviewAnswer['choices'];
}

/** A filter other than the dates, the agency, the salesperson and the team is narrowing the records. */
export function narrowing(p: ParsedFilters): boolean {
  return !!(p.projects.length || p.buildings.length || p.units.length || p.customers.length || p.activities.length || p.channels.length
    || p.customerStatuses.length || p.reservationStatuses.length || p.saleStatuses.length || p.q);
}

// ─── bars ──────────────────────────────────────────────────────────────────────────────────────

/** Counts by key, largest first; `top` keeps the first ones. */
export function barsOf<T>(
  items: readonly T[], keysOf: (t: T) => readonly (string | null | undefined)[], labelOf: (k: string) => string,
  opts: { value?: (t: T) => number; extra?: Record<string, (t: T) => number>; top?: number; order?: readonly string[] } = {},
): Bar[] {
  const by = new Map<string, Bar>();
  for (const t of items) {
    for (const k of new Set(keysOf(t).filter((x): x is string => !!x))) {
      const b = by.get(k) ?? { key: k, label: labelOf(k), value: 0, ...(opts.extra ? { extra: Object.fromEntries(Object.keys(opts.extra).map((e) => [e, 0])) } : {}) };
      b.value += opts.value ? opts.value(t) : 1;
      if (opts.extra) for (const [e, f] of Object.entries(opts.extra)) b.extra![e] = round2(b.extra![e] + f(t));
      by.set(k, b);
    }
  }
  const out = [...by.values()].map((b) => ({ ...b, value: round2(b.value) }));
  if (opts.order) return opts.order.map((k) => out.find((b) => b.key === k) ?? { key: k, label: labelOf(k), value: 0 });
  out.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  return opts.top ? out.slice(0, opts.top) : out;
}

const BAR_TOP = 20;

// ─── who is in a row ───────────────────────────────────────────────────────────────────────────

const inSightOf = (ds: Pick<Dataset, 'inSight'>) => (id: string) => !ds.inSight || ds.inSight.includes(id);

/** The people a fact is credited to, limited to the ones the reader may see. */
export const creditedTo = (ds: Pick<Dataset, 'inSight'>, f: { people: readonly string[] }) => f.people.filter(inSightOf(ds));

/**
 * Units sold by salesperson. A sale credited to nobody - Mango's seller name matches no account, or an
 * account with no staff profile - gets a bar of its own under that name, marked so, instead of being
 * left out (owner, 2026-12-29: Jason's and the Online team's sales were in the units sold but in no
 * bar). Pressing it narrows to those sales (rules.ts `passes`), and the Seller mapping page is where the
 * name is linked to its person, after which it counts under them.
 *
 * Only for a reader who sees the whole company: a sale credited to nobody is in no team's sight.
 */
export function soldBySeller(
  ds: Pick<Dataset, 'sales' | 'inSight'>, personName: (id: string) => string,
  extra: Record<string, (s: SaleFact) => number>,
): Bar[] {
  // one bar per name under its LONGEST spelling, as Mango's by-seller table shows it: only that one carries the nickname
  const labelOf = new Map<string, string>();
  for (const s of ds.sales) {
    const u = s.unlinkedSeller;
    if (u && u.label.length > (labelOf.get(u.key)?.length ?? 0)) labelOf.set(u.key, u.label);
  }
  const keysOf = (s: SaleFact) => {
    const credited = creditedTo(ds, s);
    if (credited.length || s.people.length || ds.inSight || !s.unlinkedSeller) return credited;
    return [s.unlinkedSeller.key];
  };
  return barsOf(ds.sales, keysOf, (k) => labelOf.get(k) ?? personName(k), { value: (s) => s.units, extra, top: BAR_TOP });
}

// ─── agencies ──────────────────────────────────────────────────────────────────────────────────

const unitsOf = (xs: readonly SaleFact[]) => xs.reduce((n, s) => n + s.units, 0);

/**
 * The agency scorecard: every agency of the reader's list, scored and ranked against the others in
 * it. With a narrowing filter, only the agencies left with something to show.
 */
export function agencyScorecard(ds: Dataset): AgencyScoreRow[] {
  const p = ds.filters;
  const people = new Map(ds.people.map((x) => [x.id, x]));
  const byAgency = <T extends { agencyId: string | null }>(xs: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) if (x.agencyId) m.set(x.agencyId, [...(m.get(x.agencyId) ?? []), x]);
    return m;
  };
  const acts = byAgency(ds.activities);
  const custs = byAgency(ds.customers.filter((c) => c.introduced));
  const holds = byAgency(ds.holds);
  const sales = byAgency(ds.sales);
  const teamOf = (id: string) => people.get(id)?.teamId ?? null;
  const sellerChosen = p.sellerIds.length || p.teamIds.length;
  const chosenSeller = (id: string) => (!p.sellerIds.length || p.sellerIds.includes(id)) && (!p.teamIds.length || p.teamIds.includes(teamOf(id) ?? ''));

  const base = ds.agencies.filter((a) => {
    if (p.agencyIds.length && !p.agencyIds.includes(a.id)) return false;
    const has = acts.has(a.id) || custs.has(a.id) || holds.has(a.id) || sales.has(a.id);
    if (narrowing(p)) return has;
    if (sellerChosen) return has || (a.listed && a.sellerIds.some(chosenSeller));
    return has || a.listed;
  });
  const rows = base.map((a) => {
    const act = acts.get(a.id) ?? [];
    const cust = custs.get(a.id) ?? [];
    const hold = holds.get(a.id) ?? [];
    const sale = sales.get(a.id) ?? [];
    const units = unitsOf(sale);
    const salesValue = sumMoney(sale.map((s) => s.value));
    const saleUnits = unitsOf(sale.filter((s) => !s.rental));
    const latestHere = act.reduce<string | null>((m, x) => (!m || x.date > m ? x.date : m), null);
    const lastActivity = [a.lastContact, latestHere].filter((x): x is string => !!x).sort().pop() ?? null;
    return {
      agencyId: a.id, name: a.name, code: a.code,
      sellers: a.sellerIds.map((id) => people.get(id)?.name).filter((x): x is string => !!x),
      communications: act.filter((x) => x.type === 'comm').length,
      meetings: act.filter((x) => x.type !== 'comm').length,
      customers: cust.length,
      customersVisited: cust.filter((c) => c.visited).length,
      reservations: hold.filter((h) => h.side === 'reservation').length,
      holdings: hold.filter((h) => h.side !== 'reservation').length,
      sales: units,
      salesValue,
      avgValue: saleUnits ? round2(salesValue / saleUnits) : 0,
      conversion: cust.length ? Math.round((cust.filter((c) => c.bought).length / cust.length) * 1000) / 1000 : null,
      lastActivity,
      score: 0, rank: 0, classes: [] as AgencyClass[],
      // for the classes only
      active: a.active, assigned: a.sellerIds.length > 0, lastContact: lastActivity, lastCustomer: a.lastCustomer, createdAt: a.createdAt,
    };
  });
  const scores = agencyScores(rows);
  for (const r of rows) r.score = scores.get(r.agencyId) ?? 0;
  rows.sort(rankOrder);
  rows.forEach((r, i) => { r.rank = i + 1; });
  const classes = agencyClasses(rows, ds.range.to);
  return rows.map(({ active: _a, assigned: _s, lastContact: _l, lastCustomer: _c, createdAt: _d, ...r }) => ({ ...r, classes: classes.get(r.agencyId) ?? [] }));
}

/** The agencies with no call, message or visit in the 30 days up to the end of the period. */
export function quietAgencies(ds: Dataset, rows: readonly AgencyScoreRow[]): AgencyScoreRow[] {
  const info = new Map(ds.agencies.map((a) => [a.id, a]));
  return rows.filter((r) => {
    const a = info.get(r.agencyId);
    return !!a && noRecentContact({ active: a.active, assigned: a.sellerIds.length > 0, lastContact: r.lastActivity }, ds.range.to);
  });
}

/** The agencies contacted in the period: a call, a message, our visit or theirs. */
export function contactedAgencies(ds: Dataset): ContactedRow[] {
  const info = new Map(ds.agencies.map((a) => [a.id, a]));
  const people = new Map(ds.people.map((x) => [x.id, x.name]));
  const by = new Map<string, ContactedRow>();
  for (const f of ds.activities) {
    if (!f.agencyId) continue;
    const a = info.get(f.agencyId);
    const r = by.get(f.agencyId) ?? {
      agencyId: f.agencyId, name: a?.name ?? f.agencyName ?? 'Agency', code: a?.code ?? f.agencyCode,
      sellers: (a?.sellerIds ?? []).map((id) => people.get(id)).filter((x): x is string => !!x),
      communications: 0, calls: 0, texts: 0, visits: 0, visitedUs: 0, lastContact: null,
    };
    if (f.type === 'comm') { r.communications++; if (f.call) r.calls++; if (f.text) r.texts++; }
    if (f.type === 'visit') r.visits++;
    if (f.type === 'visitedUs') r.visitedUs++;
    if (!r.lastContact || f.date > r.lastContact) r.lastContact = f.date;
    by.set(f.agencyId, r);
  }
  return [...by.values()].sort((a, b) => (b.lastContact ?? '').localeCompare(a.lastContact ?? '') || a.name.localeCompare(b.name));
}

// ─── salespeople ───────────────────────────────────────────────────────────────────────────────

const taskBucket = (s: TaskState): 'completed' | 'pending' | 'overdue' | null =>
  s === 'completed' ? 'completed' : s === 'overdue' ? 'overdue' : s === 'pending' || s === 'in_progress' ? 'pending' : null;

/** Each salesperson in sight: who sells, or has anything in the period. */
export function sellerScorecard(ds: Dataset): SellerScoreRow[] {
  const p = ds.filters;
  const visible = inSightOf(ds);
  const blank = () => ({
    contacted: new Set<string>(), calls: 0, texts: 0, visits: 0, visitedUs: 0, customers: 0, followUps: 0, reservations: 0, holdings: 0,
    sales: 0, salesValue: [] as number[], completed: 0, pending: 0, overdue: 0, any: false,
  });
  const by = new Map<string, ReturnType<typeof blank>>();
  const of = (id: string) => { const s = by.get(id) ?? blank(); by.set(id, s); s.any = true; return s; };
  for (const f of ds.activities) {
    for (const id of creditedTo(ds, f)) {
      const s = of(id);
      if (f.agencyId) s.contacted.add(f.agencyId);
      if (f.type === 'comm') { if (f.call) s.calls++; if (f.text) s.texts++; }
      if (f.type === 'visit') s.visits++;
      if (f.type === 'visitedUs') s.visitedUs++;
    }
  }
  for (const c of ds.customers) if (c.introduced) for (const id of creditedTo(ds, c)) of(id).customers++;
  for (const f of ds.followUps) for (const id of creditedTo(ds, f)) of(id).followUps++;
  for (const h of ds.holds) for (const id of creditedTo(ds, h)) { const s = of(id); if (h.side === 'reservation') s.reservations++; else s.holdings++; }
  for (const x of ds.sales) for (const id of creditedTo(ds, x)) { const s = of(id); s.sales += x.units; s.salesValue.push(x.value); }
  for (const t of ds.tasks) {
    const b = taskBucket(t.state);
    for (const id of creditedTo(ds, t)) { const s = of(id); if (b) s[b]++; }
  }
  const assigned = new Map<string, number>();
  for (const a of ds.agencies) if (a.active) for (const id of new Set(a.sellerIds)) assigned.set(id, (assigned.get(id) ?? 0) + 1);

  const rows = ds.people.filter((x) => visible(x.id) && (x.sells || by.get(x.id)?.any))
    .filter((x) => (!p.sellerIds.length || p.sellerIds.includes(x.id)) && (!p.teamIds.length || p.teamIds.includes(x.teamId ?? '')))
    .map((x): SellerScoreRow => {
      const s = by.get(x.id) ?? blank();
      return {
        sellerId: x.id, name: x.name, team: x.team,
        agenciesAssigned: assigned.get(x.id) ?? 0, agenciesContacted: s.contacted.size, calls: s.calls, texts: s.texts, visits: s.visits, visitedUs: s.visitedUs,
        customers: s.customers, followUps: s.followUps, reservations: s.reservations, holdings: s.holdings, sales: s.sales, salesValue: sumMoney(s.salesValue),
        tasksCompleted: s.completed, tasksPending: s.pending, tasksOverdue: s.overdue,
        completionRate: completionRate({ completed: s.completed, pending: s.pending, overdue: s.overdue }),
      };
    })
    .filter((r) => !narrowing(p) || by.get(r.sellerId)?.any);
  return rows.sort((a, b) => b.salesValue - a.salesValue || b.sales - a.sales || (b.calls + b.texts + b.visits) - (a.calls + a.texts + a.visits) || a.name.localeCompare(b.name));
}

// ─── projects ──────────────────────────────────────────────────────────────────────────────────

/** The projects' figures side by side. A project is matched by its name without regard to case. */
export function projectRows(ds: Dataset): ProjectRow[] {
  const by = new Map<string, ProjectRow & { values: { sale: number[]; hold: number[]; reservation: number[] } }>();
  const of = (name: string | null | undefined) => {
    const label = (name ?? '').trim();
    if (!label || label === '—') return null;
    const k = label.toLowerCase();
    const r = by.get(k) ?? {
      project: label, enquiries: 0, customers: 0, showroom: 0, reservations: 0, holdings: 0, sales: 0, salesValue: 0, holdingValue: 0, reservationValue: 0,
      values: { sale: [], hold: [], reservation: [] },
    };
    by.set(k, r);
    return r;
  };
  for (const c of ds.customers) {
    for (const name of new Set(c.projects.map((x) => x.trim()).filter(Boolean))) {
      const r = of(name);
      if (!r) continue;
      r.enquiries++;
      if (c.introduced) r.customers++;
    }
  }
  for (const f of ds.activities) if (f.type === 'visitedUs') for (const name of new Set(f.projects)) { const r = of(name); if (r) r.showroom++; }
  for (const h of ds.holds) {
    const r = of(h.project);
    if (!r) continue;
    if (h.side === 'reservation') { r.reservations++; r.values.reservation.push(h.value); } else { r.holdings++; r.values.hold.push(h.value); }
  }
  for (const s of ds.sales) { const r = of(s.project); if (r) { r.sales += s.units; r.values.sale.push(s.value); } }
  return [...by.values()].map(({ values, ...r }) => ({
    ...r, salesValue: sumMoney(values.sale), holdingValue: sumMoney(values.hold), reservationValue: sumMoney(values.reservation),
  })).sort((a, b) => b.salesValue - a.salesValue || b.sales - a.sales || b.enquiries - a.enquiries || a.project.localeCompare(b.project));
}

// ─── the overview ──────────────────────────────────────────────────────────────────────────────

const stat = (value: number, figure: Stat['figure'], key: string | null = null): Stat => ({ value: round2(value), figure, key });

export function followUpCounts(xs: readonly FollowUpFact[]): Record<FollowUpState, number> {
  const out: Record<FollowUpState, number> = { open: 0, done: 0, overdue: 0 };
  for (const f of xs) out[f.state]++;
  return out;
}

export function salesTotals(xs: readonly SaleFact[]) {
  const units = unitsOf(xs);
  const amount = sumMoney(xs.map((s) => s.value));
  const saleUnits = unitsOf(xs.filter((s) => !s.rental));
  return {
    units, deals: xs.length, amount, avgPrice: saleUnits ? round2(amount / saleUnits) : null, rentals: xs.filter((s) => s.rental).length, rentalValue: sumMoney(xs.map((s) => s.rentalValue)),
    // where the units are recorded, and how many no record names an agency for (intelligence.sold.ts)
    mangoUnits: unitsOf(xs.filter((s) => s.source === 'mango')), dealUnits: unitsOf(xs.filter((s) => s.source === 'deal')),
    noAgency: unitsOf(xs.filter((s) => !s.agencyId && !s.agencyName)),
  };
}

export function overviewOf(ds: Dataset): OverviewAnswer {
  const people = new Map(ds.people.map((p) => [p.id, p.name]));
  const personName = (id: string) => people.get(id) ?? 'Unknown';
  const agencyName = new Map<string, string>();
  for (const a of ds.agencies) agencyName.set(a.id, a.name);
  const nameOfAgency = (id: string) => agencyName.get(id) ?? 'Agency';
  const comms = ds.activities.filter((f) => f.type === 'comm');
  const visits = ds.activities.filter((f) => f.type === 'visit');
  const visitedUs = ds.activities.filter((f) => f.type === 'visitedUs');
  const introduced = ds.customers.filter((c) => c.introduced);
  const reservations = ds.holds.filter((h) => h.side === 'reservation');
  const holdings = ds.holds.filter((h) => h.side !== 'reservation');
  const sale = salesTotals(ds.sales);
  const bought = ds.customers.filter((c) => c.bought).length;
  const fu = followUpCounts(ds.followUps);
  const tasks = Object.fromEntries(TASK_STATES.map((s) => [s, stat(ds.tasks.filter((t) => t.state === s).length, 'tasks', s)])) as Record<TaskState, Stat>;
  const credited = (f: { people: readonly string[] }) => creditedTo(ds, f);
  const recentCalls = ds.recent.filter((f) => f.type === 'comm' && f.call);
  const agenciesContacted = new Set(ds.activities.map((f) => f.agencyId).filter(Boolean)).size;

  const scorecard = agencyScorecard(ds);
  const quiet = quietAgencies(ds, scorecard);
  const sellers = sellerScorecard(ds);
  const projects = projectRows(ds);

  const journeySteps = JOURNEY_STEPS.map((step) => ({
    key: step, step, label: JOURNEY_LABEL[step], value: introduced.filter((c) => c.steps.includes(step)).length,
  }));
  const expiring = ds.holds.filter((h) => h.expiring);
  const expired = ds.holds.filter((h) => h.expired);
  const missingReports = visits.filter((v) => v.reportState === 'missing');

  const attention: AttentionItem[] = [
    { key: 'tasks_overdue', label: 'Overdue tasks', count: tasks.overdue.value, figure: 'tasks', figureKey: 'overdue', tone: 'error' },
    { key: 'agencies_quiet', label: 'Assigned agencies with no contact in 30 days', count: quiet.length, figure: 'agencies', figureKey: 'no_contact_30', tone: 'warning' },
    { key: 'holds_expiring', label: 'Holds and reservations expiring within 7 days', count: expiring.length, figure: 'holdings', figureKey: 'expiring', tone: 'warning' },
    { key: 'holds_expired', label: 'Holds and reservations past their hold date', count: expired.length, figure: 'holdings', figureKey: 'expired', tone: 'error' },
    { key: 'visits_no_report', label: 'Visits made without a report', count: missingReports.length, figure: 'visits', figureKey: 'no_report', tone: 'warning' },
    { key: 'customers_follow_up', label: 'Customers whose follow-up date has passed', count: ds.followUpDue.length, figure: 'enquiries', figureKey: 'follow_up_overdue', tone: 'warning' },
  ];

  const byDay = (xs: readonly ActivityFact[], extra?: Record<string, (f: ActivityFact) => number>) =>
    barsOf(xs, (f) => [f.date], (k) => k, { extra }).sort((a, b) => a.key.localeCompare(b.key));
  const holdExtra = { holding: (h: HoldFact) => (h.side === 'reservation' ? 0 : 1), reservation: (h: HoldFact) => (h.side === 'reservation' ? 1 : 0), value: (h: HoldFact) => h.value };
  const saleExtra = { value: (s: SaleFact) => s.value, deals: () => 1 };
  const months = monthsOf(ds.range.from, ds.range.to);
  const monthOf = (d: string) => d.slice(0, 7);

  return {
    range: ds.range,
    sees: ds.sees,
    notes: ds.notes,
    headline: {
      agenciesContacted: stat(agenciesContacted, 'agencies_contacted'),
      communications: stat(comms.length, 'communications'),
      calls: stat(comms.filter((f) => f.call).length, 'calls'),
      texts: stat(comms.filter((f) => f.text).length, 'texts'),
      callsThisWeek: stat(recentCalls.filter((f) => f.date >= ds.weekStart && f.date <= ds.range.today).length, 'calls', 'this_week'),
      callsThisMonth: stat(recentCalls.filter((f) => f.date >= ds.monthStart && f.date <= ds.range.today).length, 'calls', 'this_month'),
      visits: stat(visits.length, 'visits'),
      visitedUs: stat(visitedUs.length, 'visited_us'),
      customers: stat(introduced.length, 'customers'),
      enquiries: stat(ds.customers.length, 'enquiries'),
      reservations: { ...stat(reservations.length, 'reservations'), amount: sumMoney(reservations.map((h) => h.value)) },
      holdings: { ...stat(holdings.length, 'holdings'), amount: sumMoney(holdings.map((h) => h.value)) },
      sales: {
        ...stat(sale.units, 'sales'), deals: sale.deals, amount: sale.amount, avgPrice: sale.avgPrice,
        mangoUnits: sale.mangoUnits, dealUnits: sale.dealUnits, noAgency: sale.noAgency,
      },
      mango: { ...stat(ds.mango.length, 'mango_sales'), amount: sumMoney(ds.mango.map((m) => m.value)), connected: ds.mangoConnected },
      conversion: { rate: ds.customers.length ? Math.round((bought / ds.customers.length) * 1000) / 1000 : null, customers: ds.customers.length, bought },
      tasks,
    },
    communication: {
      byChannel: barsOf(comms, (f) => [f.channel], (k) => CHANNEL_LABEL[k as keyof typeof CHANNEL_LABEL] ?? k, { order: CHANNELS })
        .filter((b) => b.value > 0 || b.key !== 'unknown'),
      bySeller: barsOf(comms, credited, personName, { extra: { calls: (f) => (f.call ? 1 : 0), texts: (f) => (f.text ? 1 : 0) }, top: BAR_TOP }),
      byDay: byDay(comms, { calls: (f) => (f.call ? 1 : 0), texts: (f) => (f.text ? 1 : 0) }),
      followUps: { open: stat(fu.open, 'follow_ups', 'open'), done: stat(fu.done, 'follow_ups', 'done'), overdue: stat(fu.overdue, 'follow_ups', 'overdue') },
    },
    visits: {
      bySeller: barsOf(visits, credited, personName, { top: BAR_TOP }),
      byPurpose: barsOf(visits, (f) => purposesOf(f.purpose), (k) => k, { top: BAR_TOP }),
      visitedUsByProject: barsOf(visitedUs, (f) => f.projects, (k) => k, { top: BAR_TOP }),
      byDay: byDay(ds.activities.filter((f) => f.type !== 'comm'), { visits: (f) => (f.type === 'visit' ? 1 : 0), visitedUs: (f) => (f.type === 'visitedUs' ? 1 : 0) }),
      activity: dayActivityOf(ds),
    },
    customers: {
      byAgency: barsOf(introduced, (c) => [c.agencyId], nameOfAgency, { top: BAR_TOP }),
      bySeller: barsOf(introduced, credited, personName, { top: BAR_TOP }),
      byStatus: barsOf(introduced, (c) => [c.status], (k) => CUSTOMER_STATUS_LABEL[k as keyof typeof CUSTOMER_STATUS_LABEL] ?? k, { order: CUSTOMER_STATUSES }),
      byProject: barsOf(introduced, (c) => c.projects, (k) => k, { top: BAR_TOP }),
    },
    projects,
    holdings: {
      byProject: barsOf(ds.holds, (h) => [h.project], (k) => k, { extra: holdExtra, top: BAR_TOP }),
      byAgency: barsOf(ds.holds, (h) => [h.agencyId], nameOfAgency, { extra: holdExtra, top: BAR_TOP }),
      bySeller: barsOf(ds.holds, credited, personName, { extra: holdExtra, top: BAR_TOP }),
      expiringSoon: stat(expiring.length, 'holdings', 'expiring'),
      expired: stat(expired.length, 'holdings', 'expired'),
    },
    sales: {
      // every unit sold each month; `mango` and `deal` split it by where it is recorded, with their values
      byMonth: months.map((m) => {
        const here = ds.sales.filter((s) => monthOf(s.date) === m);
        const mango = here.filter((s) => s.source === 'mango');
        const deal = here.filter((s) => s.source === 'deal');
        return {
          key: m, label: monthLabel(m), value: unitsOf(here),
          extra: {
            value: sumMoney(here.map((s) => s.value)), deals: here.length, mango: unitsOf(mango), mangoValue: sumMoney(mango.map((x) => x.value)),
            deal: unitsOf(deal), dealValue: sumMoney(deal.map((x) => x.value)),
          },
        };
      }),
      byProject: barsOf(ds.sales, (s) => [s.project], (k) => k, { value: (s) => s.units, extra: saleExtra, top: BAR_TOP }),
      byAgency: barsOf(ds.sales, (s) => [s.agencyId], nameOfAgency, { value: (s) => s.units, extra: saleExtra, top: BAR_TOP }),
      bySeller: soldBySeller(ds, personName, saleExtra),
    },
    journey: { cohort: introduced.length, steps: journeySteps },
    agencies: {
      rows: scorecard.slice(0, OVERVIEW_AGENCY_ROWS),
      classes: AGENCY_CLASSES.map((cls) => ({ key: cls, cls, label: AGENCY_CLASS_LABEL[cls], value: scorecard.filter((r) => r.classes.includes(cls)).length })),
      basis: AGENCY_SCORE_BASIS,
    },
    sellers: { rows: sellers },
    attention,
    choices: ds.choices,
  };
}

/** The scorecard rows the overview carries; the records of figure `agencies` have them all. */
export const OVERVIEW_AGENCY_ROWS = 200;
