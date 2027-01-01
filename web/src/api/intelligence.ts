/**
 * Management Dashboard: what the API answers and what the page asks (owner, 2026-12-24, "AGENCY
 * PERFORMANCE & ACTIVITY INTELLIGENCE DASHBOARD": "Everything should be measurable, searchable,
 * clickable and actionable from one integrated management reporting system").
 *
 * This file is the one contract between api/src/intelligence and the web page. It holds types and
 * fixed word lists only - no rules, no reads. The web keeps a copy (web/src/api/intelligence.ts);
 * api/test/intelligence/contract-in-step.spec.ts keeps the two the same.
 *
 * Owner's choices (2026-12-24):
 *   - sales: (2026-12-27, replacing "the two side by side, never added") ONE count of units sold -
 *     every room Mango sold plus every won deal Mango does not have, each unit once, the agency of a
 *     Mango room found in our records in a stated order (intelligence.sold.ts);
 *   - a won deal with no sale date is dated by the day it was marked won (stageChangedAt), here and
 *     on Agency Report & Score;
 *   - who sees what: management the whole company, a team leader their team, a salesperson their own
 *     (common/work-visibility.ts and common/customer-sight.ts, the rules every report already uses);
 *   - (2026-12-27) every list that names a customer shows the newest report a salesperson keyed in
 *     about that customer - when, who, how, the words - and how many there are; pressing it lists them
 *     all, newest first. The reports are every kind the customer's history holds (intelligence.reports.ts).
 */

// ─── the filters ────────────────────────────────────────────────────────────────────────────────

/** Communication channels, as a seller reports them (visit-workflow.service.ts) plus the phone log. */
export const CHANNELS = ['phone', 'line', 'whatsapp', 'wechat', 'sms', 'viber', 'messenger', 'other', 'unknown'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABEL: Record<Channel, string> = {
  phone: 'Phone call', line: 'LINE', whatsapp: 'WhatsApp', wechat: 'WeChat', sms: 'SMS', viber: 'Viber',
  messenger: 'Messenger', other: 'Other', unknown: 'Not stated',
};

/** Customer status, from CustomerLead.primaryType / status. */
export const CUSTOMER_STATUSES = ['lead', 'prospect', 'customer', 'lost'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];
export const CUSTOMER_STATUS_LABEL: Record<CustomerStatus, string> = {
  lead: 'Lead', prospect: 'Prospect', customer: 'Bought', lost: 'Lost / closed',
};

/** Holding / reservation status (deals/holding-bucket.rules.ts), plus expired by Booking.expireDate. */
export const RESERVATION_STATUSES = ['holding', 'reservation', 'unsorted', 'expired'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];
export const RESERVATION_STATUS_LABEL: Record<ReservationStatus, string> = {
  holding: 'Holding', reservation: 'Reservation', unsorted: 'Hold, side not chosen', expired: 'Past its hold date',
};

/** Sales status of a deal on the board. */
export const SALE_STATUSES = ['open', 'holding', 'won', 'lost'] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];
export const SALE_STATUS_LABEL: Record<SaleStatus, string> = {
  open: 'Open / following up', holding: 'Holding or reserved', won: 'Sold', lost: 'Lost / cancelled',
};

/** Task status as management reads it (overdue: api/src/task/task-overdue.rules.ts, the one rule). */
export const TASK_STATES = ['pending', 'in_progress', 'completed', 'overdue', 'cancelled'] as const;
export type TaskState = (typeof TASK_STATES)[number];
export const TASK_STATE_LABEL: Record<TaskState, string> = {
  pending: 'Pending', in_progress: 'In progress', completed: 'Completed', overdue: 'Overdue', cancelled: 'Cancelled',
};

/**
 * Every filter, as query parameters. All are optional; `from`/`to` default to this month up to today.
 * Several values of one filter are comma-separated. Filters work together (AND); values of one
 * filter widen it (OR).
 */
export interface IntelFilters {
  /** yyyy-mm-dd, Bangkok days, both included. */
  from?: string;
  to?: string;
  agencyId?: string;
  /** Employee id. */
  sellerId?: string;
  teamId?: string;
  /** Project NAME, matched without regard to case (units, leads and visits store names). */
  project?: string;
  building?: string;
  /** Unit / room number, matched without regard to case, part of it is enough. */
  unit?: string;
  /** Customer name or phone digits, part of it is enough. */
  customer?: string;
  /** Work kinds (work-ledger.rules.ts WORK_KINDS), comma-separated. */
  activity?: string;
  /** CHANNELS, comma-separated. */
  channel?: string;
  /** CUSTOMER_STATUSES, comma-separated. */
  customerStatus?: string;
  /** RESERVATION_STATUSES, comma-separated. */
  reservationStatus?: string;
  /** SALE_STATUSES, comma-separated. */
  saleStatus?: string;
  /** Keyword: every word must be somewhere on the row. */
  q?: string;
}

/** The names the filters have in the address and the API, in one place. */
export const FILTER_KEYS = [
  'from', 'to', 'agencyId', 'sellerId', 'teamId', 'project', 'building', 'unit', 'customer',
  'activity', 'channel', 'customerStatus', 'reservationStatus', 'saleStatus', 'q',
] as const satisfies readonly (keyof IntelFilters)[];

// ─── the records behind a number ──────────────────────────────────────────────────────────────────

/**
 * Every number on the page names one figure; GET /intelligence/records?figure=<figure>&key=<key>
 * &<filters> answers the records it counted, and GET /intelligence/export the same rows as a file.
 * A chart bar narrows with the ordinary filters (project=, sellerId=, agencyId=, from/to for a month)
 * and `key` only for what is not a filter (a channel, a task state, a journey step, an agency class).
 */
export const FIGURES = [
  'agencies_contacted', // agencies with a call, text or visit in the period
  'communications',     // every call and message to or from an agency; key = Channel
  'calls',              // phone calls only (seller-reported and the phone log)
  'texts',              // messages only
  'follow_ups',         // follow-ups the communications asked for; key = open | done | overdue
  'visits',             // our salespeople at an agency
  'visited_us',         // agencies at our office / showroom
  'customers',          // customers agencies introduced (each customer once); key = CustomerStatus
  'enquiries',          // customers registered in the period (each once), agency or not
  'reservations',       // on the board now, reservation side (key = ReservationStatus to narrow)
  'holdings',           // on the board now, holding side (key = ReservationStatus to narrow)
  'sales',              // every unit sold: Mango's rooms and the won deals Mango does not have (intelligence.sold.ts)
  'mango_sales',        // rooms sold in Mango, by book date, without the cancelled ones
  'tasks',              // key = TaskState
  'journey',            // key = JourneyStep
  'agencies',           // the agency scorecard rows; key = AgencyClass
  'sellers',            // the salesperson scorecard rows
  'projects',           // the project comparison rows
] as const;
export type Figure = (typeof FIGURES)[number];

/**
 * How a column's values read. `person`: our staff - one name, or several joined by ", " - which the
 * page draws with each one's photo (owner, 2026-12-26: "every time when there is seller name there will
 * also be his profile picture"); an export writes the names as text.
 */
/** `report`: the customer's latest report, from the row's `report` (the cell holds the same in one line). */
export type ColumnKind = 'text' | 'date' | 'datetime' | 'number' | 'money' | 'percent' | 'status' | 'person' | 'report';
export interface IntelColumn { key: string; label: string; kind: ColumnKind }

/** What a row is, so the page offers the right actions on it. */
export type RowEntity = 'communication' | 'visit' | 'office_visit' | 'customer' | 'deal' | 'mango' | 'task' | 'agency' | 'seller' | 'project';

/**
 * One record. `cells` holds the values by column key (strings, numbers or null - already in words,
 * dates as yyyy-mm-dd or ISO). The ids say what the row is linked to, so the page can open it and
 * act on it (add a task on its agency, record a call, ...); `to` is the page the row opens.
 */
export interface IntelRow {
  id: string;
  entity: RowEntity;
  cells: Record<string, string | number | null>;
  to: string | null;
  agencyId: string | null;
  agencyName: string | null;
  /** Employee id of the salesperson responsible, when there is one. */
  sellerId: string | null;
  leadId: string | null;
  dealId: string | null;
  taskId: string | null;
  /** The chat on the record (components/RecordChat.tsx), when it has one; null for the others. */
  chat: RecordChatRef | null;
  /**
   * The newest report a salesperson keyed in about the row's customer, on the lists that have the
   * "Latest report" column (2026-12-27); absent on the others, null when nothing is written yet.
   */
  report?: RowReport | null;
}

/**
 * One thing a salesperson wrote about a customer: a note, a call's summary, an office visit, a
 * meeting report, a deal follow-up... (common/lead-brief.ts, what the Manager Report shows as
 * "what was discussed"). `at` is ISO; `how` says where it was keyed in.
 */
export interface CustomerTalk { at: string; how: string; by: string | null; text: string }

/** The newest of them, and how many there are in all (2026-12-27, owner: "Latest + all on press"). */
export interface RowReport extends CustomerTalk { total: number }

/** GET /intelligence/customer-reports?customerId= - every report on one customer, newest first. */
export interface CustomerReportsAnswer {
  customer: { id: string; name: string };
  reports: CustomerTalk[];
}

/**
 * The records with a chat (api/src/record-chat): a visit, call or message a seller reported (a
 * VisitPlan), a showroom visit, a task. The phone log, the Agency Matrix ticks and appointments have
 * none: their page is where they are talked about.
 */
export interface RecordChatRef { type: 'visit_plan' | 'office_visit' | 'task'; id: string }

export interface RecordsAnswer {
  figure: Figure;
  key: string | null;
  title: string;
  /** What is counted, in one sentence - the same words as the figure's hint. */
  counts: string;
  columns: IntelColumn[];
  rows: IntelRow[];
  /** Rows that match, before paging. */
  total: number;
  skip: number;
  /** Totals of the money / number columns over ALL matching rows, by column key. */
  totals: Record<string, number>;
  /** Set when the "Latest report" column could not be read: the rows are there, their reports are not. */
  reportsError?: string;
}

export const RECORDS_PAGE = 100;
/** The most rows one export writes. */
export const EXPORT_LIMIT = 5000;

// ─── the dashboard ────────────────────────────────────────────────────────────────────────────────

export const JOURNEY_STEPS = [
  'introduced', 'registered', 'project', 'contacted', 'showroom', 'viewing', 'follow_up', 'reservation', 'holding', 'sold', 'lost',
] as const;
export type JourneyStep = (typeof JOURNEY_STEPS)[number];
export const JOURNEY_LABEL: Record<JourneyStep, string> = {
  introduced: 'Introduced by an agency', registered: 'Registered', project: 'Project of interest', contacted: 'First communication',
  showroom: 'Showroom visit', viewing: 'Unit viewing', follow_up: 'Followed up', reservation: 'Reservation', holding: 'Holding',
  sold: 'Completed sale', lost: 'Lost',
};

export const AGENCY_CLASSES = [
  'top', 'most_customers', 'highest_value', 'enquiries_no_sales', 'stopped', 'no_customers_recently', 'new_potential',
] as const;
export type AgencyClass = (typeof AGENCY_CLASSES)[number];
export const AGENCY_CLASS_LABEL: Record<AgencyClass, string> = {
  top: 'Top-performing', most_customers: 'Bring the most customers', highest_value: 'Highest sales value',
  enquiries_no_sales: 'Many customers, no sale', stopped: 'Stopped communicating', no_customers_recently: 'No customers recently',
  new_potential: 'New, with potential',
};

/** A figure on the page, with what it opens. */
export interface Stat { value: number; figure: Figure; key?: string | null }
export interface Money { count: number; value: number }
export interface Bar { key: string; label: string; value: number; extra?: Record<string, number> }

export interface AgencyScoreRow {
  agencyId: string; name: string; code: string | null; sellers: string[];
  communications: number; meetings: number; customers: number; customersVisited: number;
  reservations: number; holdings: number; sales: number; salesValue: number; avgValue: number;
  /** Customers introduced in the period who bought, 0-1; null when none were introduced. */
  conversion: number | null;
  lastActivity: string | null;
  /** 0-100; AGENCY_SCORE_BASIS says how. */
  score: number; rank: number; classes: AgencyClass[];
}

/**
 * What each "top" class is picked by. Its list runs from the highest of that down, and an agency's #
 * there is its place in the list (owner, 2026-12-29, the "Agencies: Bring the most customers" box on a
 * phone: "you can see from the higher rankings upper order list and running order going down as you
 * slide down so the higher is showing in the top list"). The other classes keep the scorecard's own
 * rank order and rank.
 */
export const CLASS_MEASURE: Partial<Record<AgencyClass, 'score' | 'customers' | 'salesValue'>> = {
  top: 'score', most_customers: 'customers', highest_value: 'salesValue',
};

/** The order of a class's list: the highest of its measure first, then the scorecard's rank. */
export function classListOrder(cls: string | null | undefined) {
  const f = cls ? CLASS_MEASURE[cls as AgencyClass] : undefined;
  return (a: AgencyScoreRow, b: AgencyScoreRow) => (f ? b[f] - a[f] : 0) || a.rank - b.rank;
}

/**
 * The agencies of one class, in its order. In a "top" class each carries its place in that list as
 * its rank (1, 2, 3 going down); in the others, and with no class, the scorecard's rank.
 */
export function classList<T extends AgencyScoreRow>(rows: readonly T[], cls: string | null | undefined): T[] {
  const xs = (cls ? rows.filter((r) => r.classes.includes(cls as AgencyClass)) : [...rows]).sort(classListOrder(cls));
  return cls && CLASS_MEASURE[cls as AgencyClass] ? xs.map((r, i) => ({ ...r, rank: i + 1 })) : xs;
}

export interface SellerScoreRow {
  sellerId: string; name: string; team: string | null;
  agenciesAssigned: number; agenciesContacted: number; calls: number; texts: number; visits: number; visitedUs: number;
  customers: number; followUps: number; reservations: number; holdings: number; sales: number; salesValue: number;
  tasksCompleted: number; tasksPending: number; tasksOverdue: number;
  /** Tasks completed / (completed + pending + overdue) due in the period, 0-1; null when none. */
  completionRate: number | null;
}

export interface ProjectRow {
  project: string; enquiries: number; customers: number; showroom: number; reservations: number; holdings: number;
  sales: number; salesValue: number; holdingValue: number; reservationValue: number;
}

export interface AttentionItem {
  key: string; label: string; count: number; figure: Figure; figureKey: string | null; tone: 'error' | 'warning' | 'info';
}

export interface OverviewAnswer {
  range: { from: string; to: string; today: string };
  /** Who the reader sees: everyone, their team, or themselves. */
  sees: 'company' | 'team' | 'self';
  /** Data notes the page must show (a source that could not be read, Mango not connected, ...). */
  notes: string[];
  headline: {
    agenciesContacted: Stat; communications: Stat; calls: Stat; texts: Stat;
    callsThisWeek: Stat; callsThisMonth: Stat;
    visits: Stat; visitedUs: Stat; customers: Stat; enquiries: Stat;
    reservations: Stat & { amount: number }; holdings: Stat & { amount: number };
    /** Every unit sold (intelligence.sold.ts): `mangoUnits` + `dealUnits` = value; `noAgency` of them have no agency found. */
    sales: Stat & { deals: number; amount: number; avgPrice: number | null; mangoUnits: number; dealUnits: number; noAgency: number };
    mango: Stat & { amount: number; connected: boolean };
    /** Customers registered in the period who bought, of all registered: 0-1, null when none. */
    conversion: { rate: number | null; customers: number; bought: number };
    tasks: Record<TaskState, Stat>;
  };
  communication: { byChannel: Bar[]; bySeller: Bar[]; byDay: Bar[]; followUps: Record<'open' | 'done' | 'overdue', Stat> };
  visits: {
    bySeller: Bar[]; byPurpose: Bar[]; visitedUsByProject: Bar[]; byDay: Bar[];
    /** Visits both ways, customers brought, holds placed and units sold, day by day and by salesperson. */
    activity: DayActivityAnswer;
  };
  customers: { byAgency: Bar[]; bySeller: Bar[]; byStatus: Bar[]; byProject: Bar[] };
  projects: ProjectRow[];
  holdings: { byProject: Bar[]; byAgency: Bar[]; bySeller: Bar[]; expiringSoon: Stat; expired: Stat };
  sales: { byMonth: Bar[]; byProject: Bar[]; byAgency: Bar[]; bySeller: Bar[] };
  journey: { cohort: number; steps: (Bar & { step: JourneyStep })[] };
  agencies: { rows: AgencyScoreRow[]; classes: (Bar & { cls: AgencyClass })[]; basis: string };
  sellers: { rows: SellerScoreRow[] };
  attention: AttentionItem[];
  /** Pickers for the filters: only what this reader may see. */
  choices: {
    sellers: { id: string; name: string; teamId: string | null }[];
    teams: { id: string; name: string }[];
    projects: string[];
    agencies: { id: string; name: string; code: string | null }[];
  };
}

// ─── the charts on Agency Report & Score ───────────────────────────────────────────

/**
 * The charts under Top performers on Agency Report & Score (owner, 2026-12-25: "add more graph same
 * style as top performer ... which agency we called ... and by which seller made the call", visits,
 * visits to us, customers brought, their projects, units sold and holdings by project, seller and
 * price). Counted from the same facts as this dashboard (owner's choice, 2026-12-25), so a bar opens
 * GET /intelligence/records for its `figure` and `key`, narrowed by the bar (agencyId= or project=).
 */
export const AGENCY_CHARTS = [
  'communications',       // calls and messages, a bar per agency
  'visits',               // our visits to the agency
  'visited_us',           // the agency at our office or showroom
  'customers',            // customers the agency brought
  'customers_by_project', // the same customers, a bar per project they asked about
  'sales',                // units sold (intelligence.sold.ts), a bar per agency
  'sales_by_project',     // units sold, a bar per project
  'holdings',             // holding and reservation on the board now, a bar per agency
  'holdings_by_project',  // the same, a bar per project
] as const;
export type AgencyChartKey = (typeof AGENCY_CHARTS)[number];

/** The bars a chart shows: the largest, as Top performers shows ten. */
export const AGENCY_CHART_BARS = 10;
/**
 * The bars of one box when its "See more" is pressed (owner, 2026-12-26: "add option in each report
 * graph that we could click to see more and see the full list"): every agency or project it counts.
 * A guard only - the company has about 700 agencies.
 */
export const AGENCY_CHART_ALL_BARS = 3000;
/** The people (or agencies) a bar names one by one; the rest are summed as `more`. */
export const AGENCY_CHART_PARTS = 12;

/** One seller, or one agency, inside a bar. */
export interface ChartPart { id: string; label: string; value: number; amount: number | null }
export interface ChartParts { parts: ChartPart[]; more: { count: number; value: number } | null }

export interface AgencyChartBar {
  /** The agency id, or the project name. */
  key: string;
  label: string;
  /** What the chart counts: calls and messages, visits, customers, units, deals. */
  value: number;
  /** Money: the sales value, or the price of the deals on hold; null where the chart counts no money. */
  amount: number | null;
  /** Calls and visits: how many of them still have no report; null for the other charts. */
  reportsMissing: number | null;
  /** Split of `value` by kind: calls / texts, holding / reservation. */
  extra: Record<string, number>;
  sellers: ChartParts;
  /** A project bar: the agencies the records came from; null on an agency bar. */
  agencies: ChartParts | null;
}

export interface AgencyChart {
  key: AgencyChartKey;
  /** A bar is an agency or a project. */
  by: 'agency' | 'project';
  /** What a bar opens: GET /intelligence/records?figure=&key=, narrowed by the bar. */
  figure: Figure;
  figureKey: string | null;
  bars: AgencyChartBar[];
  /** Agencies (or projects) with something to show, before the largest are kept. */
  barsTotal: number;
  /** Over every record the chart counts, not only the bars shown. */
  total: number;
  amount: number | null;
  reportsMissing: number | null;
  /**
   * The agency or project asked for with `find` (owner, 2026-12-26: "when we search it can find and
   * bring us to where we was searching"), wherever it ranks - past the ten bars too - with its place
   * among every bar; null when nothing was asked for this kind of bar, or it has nothing here.
   */
  found: { bar: AgencyChartBar; rank: number } | null;
}

/** `find`: one agency (`agency:<id>`) or project (`project:<name>`), marked in the charts of its kind. */
export const CHART_FIND_KINDS = ['agency', 'project'] as const;

export interface AgencyChartsAnswer {
  range: { from: string; to: string; today: string };
  sees: 'company' | 'team' | 'self';
  notes: string[];
  charts: AgencyChart[];
  /** The agencies, projects, sellers and teams to find or filter by: the dashboard's lists. */
  choices: OverviewAnswer['choices'];
}

// ─── Sales activity day by day (the Visits tab) ──────────────────────────────────────────────────
// Owner, 2026-12-26, a screenshot of the Visits tab's day-by-day chart: "add sale. Holding. Bring
// customer. And show also whom assigned on this activities so we can see clearly the amount figures and
// whom assigned in charge of this activities". Counted by intelligence.day-activity.ts.

/** The parts of a day, in the order they stack: visits, agencies' visits to us, customers brought, holds placed, units sold. */
export const DAY_PARTS = ['visits', 'visitedUs', 'customers', 'holds', 'sales'] as const;
export type DayPart = (typeof DAY_PARTS)[number];

/** The salespeople a part of a day names one by one; the rest are counted. */
export const DAY_PEOPLE = 8;

export interface DayActivity {
  /** yyyy-mm-dd, a Bangkok day. */
  day: string;
  /** How many of each that day (sales: units). */
  counts: Record<DayPart, number>;
  /** The deal board value sold that day. */
  salesValue: number;
  /** Who was in charge of each part: the salespeople on its records, most first. */
  who: Record<DayPart, ChartParts>;
}

/** One salesperson's part of the same records; `sellerId` '' for the records that name nobody. */
export interface SellerActivityRow {
  sellerId: string;
  name: string;
  team: string | null;
  counts: Record<DayPart, number>;
  salesValue: number;
  /** The agencies their counted records name. */
  agencies: number;
}

export interface DayActivityAnswer {
  /** The days with something, oldest first. */
  days: DayActivity[];
  /** Most active first. A record with two salespeople counts for each, so these can add up to more than `total`. */
  sellers: SellerActivityRow[];
  /** Each record once. */
  total: Record<DayPart, number>;
  salesValue: number;
}

// ─── the web side: the calls the Management Dashboard makes ───────────────────────────────────────
// Everything ABOVE this line is a copy of api/src/intelligence/intelligence.contract.ts, letter for
// letter (api/test/intelligence/contract-in-step.spec.ts and api/test/web/management-dashboard.spec.ts
// keep it so). Change the contract there, copy it here; add web-only code below.

import { api } from './client';
import { saveAuthedFile } from '../utils/download';

/** The filters as query parameters: only the known names, and nothing left empty. */
export function filterParams(f: IntelFilters): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of FILTER_KEYS) {
    const v = f[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

/** GET /intelligence/overview - every figure on the page, for these filters. */
export function getOverview(filters: IntelFilters, signal?: AbortSignal): Promise<OverviewAnswer> {
  return api.get<OverviewAnswer>('/intelligence/overview', { params: filterParams(filters), signal }).then((r) => r.data);
}

/**
 * GET /intelligence/agency-charts - the charts under Top performers on Agency Report & Score; `find`
 * (agency:<id> or project:<name>) marks one bar wherever it ranks, `only` answers one chart.
 */
export function getAgencyCharts(
  filters: IntelFilters, signal?: AbortSignal, opt: { find?: string; only?: AgencyChartKey; all?: boolean } = {},
): Promise<AgencyChartsAnswer> {
  const params: Record<string, string> = filterParams(filters);
  if (opt.find) params.find = opt.find;
  if (opt.only) params.only = opt.only;
  // every bar of that one box, for its See more
  if (opt.only && opt.all) params.all = '1';
  return api.get<AgencyChartsAnswer>('/intelligence/agency-charts', { params, signal }).then((r) => r.data);
}

/** GET /intelligence/records - the records behind one figure, a page of RECORDS_PAGE at a time. */
export function getRecords(
  figure: Figure, key: string | null | undefined, filters: IntelFilters, skip = 0, signal?: AbortSignal, chart?: AgencyChartKey | null,
): Promise<RecordsAnswer> {
  const params: Record<string, string | number> = { figure, ...filterParams(filters), skip };
  if (key) params.key = key;
  // a chart box's records: only the ones it counts
  if (chart) params.chart = chart;
  return api.get<RecordsAnswer>('/intelligence/records', { params, signal }).then((r) => r.data);
}

/**
 * The first few records behind a figure, for the box a number opens under the mouse (`peek=1`): the
 * server answers from what it read for the page a moment ago, so the box opens at once.
 */
export function getPeek(figure: Figure, key: string | null | undefined, filters: IntelFilters, signal?: AbortSignal): Promise<RecordsAnswer> {
  const params: Record<string, string | number> = { figure, ...filterParams(filters), peek: 1 };
  if (key) params.key = key;
  return api.get<RecordsAnswer>('/intelligence/records', { params, signal }).then((r) => r.data);
}

/** Every report keyed in about one customer, newest first (the "Latest report" column, pressed). */
export function getCustomerReports(customerId: string, signal?: AbortSignal): Promise<CustomerReportsAnswer> {
  return api.get<CustomerReportsAnswer>('/intelligence/customer-reports', { params: { customerId }, signal }).then((r) => r.data);
}

/** What the server writes as a file: one figure's records, or `summary` - the whole page as a workbook. */
export type ExportFigure = Figure | 'summary';
export type ExportFormat = 'xlsx' | 'csv';

export function exportParams(
  format: ExportFormat, figure: ExportFigure, key: string | null | undefined, filters: IntelFilters, chart?: AgencyChartKey | null,
): Record<string, string> {
  const params: Record<string, string> = { format, figure, ...filterParams(filters) };
  if (key) params.key = key;
  if (chart) params.chart = chart;
  return params;
}

/** The export's address, for a link that shows where the file comes from. Opening it needs the token: use `downloadExport`. */
export function exportUrl(format: ExportFormat, figure: ExportFigure, key: string | null | undefined, filters: IntelFilters): string {
  return `/intelligence/export?${new URLSearchParams(exportParams(format, figure, key, filters)).toString()}`;
}

/** GET /intelligence/export, saved under `filename` (the API is behind a bearer token, so not a plain link). */
export function downloadExport(
  format: ExportFormat, figure: ExportFigure, key: string | null | undefined, filters: IntelFilters, filename: string, chart?: AgencyChartKey | null,
): Promise<void> {
  const name = filename.endsWith(`.${format}`) ? filename : `${filename}.${format}`;
  return saveAuthedFile('/intelligence/export', name, exportParams(format, figure, key, filters, chart));
}

/**
 * Every row behind a figure, up to EXPORT_LIMIT, read a page at a time - for a PDF or a printout
 * made in the browser. `onProgress` hears how many have been read.
 */
export async function getAllRecords(
  figure: Figure, key: string | null | undefined, filters: IntelFilters, onProgress?: (read: number, total: number) => void, chart?: AgencyChartKey | null,
): Promise<RecordsAnswer> {
  const first = await getRecords(figure, key, filters, 0, undefined, chart);
  const rows = [...first.rows];
  const seen = new Set(rows.map((r) => r.id));
  const want = Math.min(first.total, EXPORT_LIMIT);
  onProgress?.(rows.length, want);
  while (rows.length < want) {
    const next = await getRecords(figure, key, filters, rows.length, undefined, chart);
    const fresh = next.rows.filter((r) => !seen.has(r.id));
    if (!fresh.length) break;
    for (const r of fresh) { seen.add(r.id); rows.push(r); }
    onProgress?.(rows.length, want);
  }
  return { ...first, rows: rows.slice(0, EXPORT_LIMIT) };
}
