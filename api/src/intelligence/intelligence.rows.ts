/**
 * The records behind every number of the Management Dashboard, as the page lists them (owner,
 * 2026-12-24: "every number clickable to the records behind it, linked to the original records").
 * Pure: a record read by the service becomes a fact here; a fact becomes a row with the columns the
 * owner listed for its figure, and the link to the page of the original record (the same links as
 * web/src/utils/agencyScores.ts `recordLink` and components/WorkList.tsx `workLink`).
 */
import type { WorkSource } from '../work-ledger/work-ledger.rules';
import {
  CHANNEL_LABEL, CUSTOMER_STATUS_LABEL, JOURNEY_LABEL, RESERVATION_STATUS_LABEL, TASK_STATE_LABEL, AGENCY_CLASS_LABEL,
  type AgencyClass, type AgencyScoreRow, type IntelColumn, type IntelRow, type JourneyStep, type ProjectRow,
  type RecordChatRef, type RowEntity, type SellerScoreRow, type TaskState, type CustomerStatus,
} from './intelligence.contract';
import { REPORT_COLUMN } from './intelligence.reports';
import { furthestStep, type Fact } from './intelligence.rules';
import { AGENCY_FROM_LABEL, SOLD_SOURCE_LABEL, type AgencyFrom, type SoldSource } from './intelligence.sold';

// ─── the facts ─────────────────────────────────────────────────────────────────────────────────

export type FollowUpState = 'open' | 'done' | 'overdue';
export const FOLLOW_UP_LABEL: Record<FollowUpState, string> = { open: 'Open', done: 'Done', overdue: 'Overdue' };

/** A call, a message, our visit to an agency or its visit to us: one item of the work ledger. */
export interface ActivityFact extends Fact {
  type: 'comm' | 'visit' | 'visitedUs';
  id: string;
  source: WorkSource;
  recordId: string;
  date: string;
  time: string | null;
  agencyName: string | null;
  agencyCode: string | null;
  sellerNames: string[];
  /** The kinds in words: "Call Agency", "Agency Visits Us · Have Customer". */
  what: string;
  call: boolean;
  text: boolean;
  /** The customer the record names, when the reader may open it. */
  leadId: string | null;
  contact: string | null;
  purpose: string | null;
  result: string | null;
  projectsText: string | null;
  receivedBy: string | null;
  followUpNote: string | null;
  followUpDue: string | null;
  followUpState: FollowUpState | null;
  reportState: string | null;
  bookingId: string | null;
}

export interface FollowUpFact extends Fact {
  id: string;
  activityId: string;
  activitySource: WorkSource;
  activityRecordId: string;
  taskId: string | null;
  due: string | null;
  state: FollowUpState;
  action: string | null;
  closedAt: string | null;
  sellerName: string | null;
  agencyName: string | null;
  from: string;
}

export interface CustomerFact extends Fact {
  id: string;
  leadIds: string[];
  name: string;
  phoneShown: string | null;
  agencyName: string | null;
  sellerNames: string[];
  registered: string;
  introduced: boolean;
  status: CustomerStatus;
  bought: boolean;
  steps: JourneyStep[];
  /** A visit to our office or showroom is on record (not implied by a later step, as the journey's steps are). */
  visited: boolean;
  unitsViewed: string[];
  lastContact: string | null;
  nextFollowUp: string | null;
}

export interface HoldFact extends Fact {
  id: string;
  side: 'holding' | 'reservation' | 'unsorted';
  bookingNo: string | null;
  value: number;
  valueIsListPrice: boolean;
  units: number;
  project: string;
  floor: string | null;
  roomType: string | null;
  size: string | null;
  agencyName: string | null;
  sellerName: string | null;
  closerName: string | null;
  customerName: string | null;
  leadId: string | null;
  reservationDate: string | null;
  holdingDate: string | null;
  expiry: string | null;
  daysToExpiry: number | null;
  expired: boolean;
  expiring: boolean;
  sellerId: string | null;
}

/**
 * One unit sold (intelligence.sold.ts): a room Mango sold, or a won deal Mango does not have. `dealId`
 * is our deal - the won deal itself, or the deal on Mango's room when there is one.
 */
export interface SaleFact extends Fact {
  id: string;
  source: SoldSource;
  date: string;
  basis: string;
  dealId: string | null;
  /** Mango's contract or book number. */
  number: string | null;
  bookingNo: string | null;
  project: string | null;
  floor: string | null;
  roomType: string | null;
  size: string | null;
  units: number;
  value: number;
  rentalValue: number;
  rental: boolean;
  /**
   * A won deal nobody put a price on (no selling price for a sale, no monthly rent for a rental): its
   * value cell is left empty, not ฿0. It still adds 0 to every total, as before.
   */
  priceMissing?: boolean;
  agencyName: string | null;
  /** The agency's own salesperson, when a record names them. */
  agentName: string | null;
  agencyFrom: AgencyFrom | null;
  sellerName: string | null;
  closerName: string | null;
  customerName: string | null;
  leadId: string | null;
  stage: string;
  sellerId: string | null;
}

export interface MangoFact extends Fact {
  id: string;
  date: string;
  project: string | null;
  /** From our deal on the room: Mango keeps no floor. */
  floor: string | null;
  roomType: string | null;
  size: number | null;
  value: number;
  sellerName: string | null;
  agencyName: string | null;
  agentName: string | null;
  agencyFrom: AgencyFrom | null;
  number: string | null;
  bookingId: string | null;
  /** The buyer when our records name them (the deal's customer, else the one matched by name); for the "Latest report". */
  leadId: string | null;
}

export interface TaskFact extends Fact {
  id: string;
  title: string;
  due: string | null;
  time: string | null;
  state: TaskState;
  assigneeNames: string[];
  agencyName: string | null;
  leadId: string | null;
  dealId: string | null;
  daysOverdue: number;
  doneAt: string | null;
  tag: string | null;
  priority: string | null;
}

// ─── the columns ───────────────────────────────────────────────────────────────────────────────

/** A column, and whether a total of it means anything (a rank or a size does not add up). */
export type Col = IntelColumn & { sum?: false };
const c = (key: string, label: string, kind: IntelColumn['kind'] = 'text', sum?: false): Col => ({ key, label, kind, ...(sum === false ? { sum } : {}) });

export const COLUMNS = {
  communication: [
    c('date', 'Date', 'date'), c('time', 'Time'), c('agency', 'Agency'), c('seller', 'Salesperson', 'person'), c('channel', 'Channel', 'status'),
    c('what', 'What'), c('contact', 'Contact person'), c('result', 'Result'), c('followUpNote', 'Follow-up'), c('followUpDue', 'Follow-up date', 'date'),
    c('followUpStatus', 'Follow-up status', 'status'), c('report', 'Report', 'status'),
  ],
  visit: [
    c('date', 'Date', 'date'), c('time', 'Time'), c('agency', 'Agency'), c('seller', 'Salesperson', 'person'), c('purpose', 'Purpose'),
    c('contact', 'Met'), c('result', 'Result'), c('followUpNote', 'Follow-up'), c('followUpDue', 'Follow-up date', 'date'),
    c('followUpStatus', 'Follow-up status', 'status'), c('report', 'Report', 'status'),
  ],
  visitedUs: [
    c('date', 'Date', 'date'), c('time', 'Time'), c('agency', 'Agency'), c('contact', 'Contact person'), c('receivedBy', 'Received by', 'person'),
    c('projects', 'Projects discussed'), c('unit', 'Unit shown'), c('customer', 'Customer'), c(REPORT_COLUMN, 'Latest report', 'report'), c('what', 'What'), c('result', 'Result'),
    c('followUpNote', 'Follow-up'), c('followUpDue', 'Follow-up date', 'date'),
  ],
  agencyContacted: [
    c('agency', 'Agency'), c('code', 'Code'), c('sellers', 'Salespeople', 'person'), c('communications', 'Calls and messages', 'number'),
    c('calls', 'Calls', 'number'), c('texts', 'Messages', 'number'), c('visits', 'Our visits', 'number'), c('visitedUs', 'Visits to us', 'number'),
    c('lastContact', 'Last contact', 'date'),
  ],
  followUp: [
    c('due', 'Due', 'date'), c('status', 'Status', 'status'), c('seller', 'Salesperson', 'person'), c('agency', 'Agency'), c('action', 'Next step'),
    c('from', 'Asked for by'), c('channel', 'Channel', 'status'), c('closed', 'Closed', 'date'),
  ],
  customer: [
    c('registered', 'Registered', 'date'), c('customer', 'Customer'), c('phone', 'Phone'), c('agency', 'Agency'), c('seller', 'Salesperson', 'person'),
    c(REPORT_COLUMN, 'Latest report', 'report'), c('projects', 'Project of interest'), c('unitsViewed', 'Units viewed'), c('status', 'Status', 'status'), c('bought', 'Bought'),
    c('step', 'Furthest step'), c('lastContact', 'Last contact', 'date'), c('nextFollowUp', 'Next follow-up', 'date'),
  ],
  hold: [
    c('project', 'Project'), c('building', 'Building'), c('floor', 'Floor'), c('unit', 'Unit'), c('type', 'Type'), c('size', 'Size'),
    c('price', 'Price', 'money'), c('units', 'Units', 'number'), c('agency', 'Agency'), c('seller', 'Salesperson', 'person'), c('closer', 'Closer', 'person'),
    c('customer', 'Customer'), c(REPORT_COLUMN, 'Latest report', 'report'), c('reservationDate', 'Reservation date', 'date'), c('holdingDate', 'Holding date', 'date'),
    c('status', 'Status', 'status'), c('expiry', 'Hold until', 'date'), c('daysLeft', 'Days left', 'number', false),
  ],
  // who bought what, for how much, through whom, and what was said first; the details after
  // (owner, 2026-12-30: "Need to see information of the customers report until price others")
  sale: [
    c('date', 'Sale date', 'date'), c('customer', 'Customer'), c('phone', 'Phone'), c('project', 'Project'), c('unit', 'Unit'),
    c('value', 'Sales value', 'money'), c('agency', 'Agency'), c('agent', 'Agent'), c('seller', 'Salesperson', 'person'),
    c(REPORT_COLUMN, 'Latest report', 'report'),
    c('building', 'Building'), c('floor', 'Floor'), c('type', 'Type'), c('size', 'Size'), c('units', 'Units', 'number'),
    c('rentalValue', 'Rental value', 'money'), c('closer', 'Closer', 'person'), c('number', 'Contract / book no.'), c('stage', 'Stage'),
    c('dateBasis', 'Dated by'), c('source', 'Recorded in', 'status'), c('agencyFrom', 'Agency from'),
  ],
  mango: [
    c('date', 'Book date', 'date'), c('customer', 'Customer'), c('phone', 'Phone'), c('project', 'Project'), c('room', 'Room'),
    c('value', 'Net price', 'money'), c('agency', 'Agency'), c('agent', 'Agent'), c('seller', 'Salesperson', 'person'),
    c(REPORT_COLUMN, 'Latest report', 'report'),
    c('floor', 'Floor'), c('type', 'Type'), c('size', 'Size (sq.m.)', 'number', false), c('units', 'Rooms', 'number'),
    c('number', 'Contract / book no.'), c('agencyFrom', 'Agency from'),
  ],
  task: [
    c('due', 'Due', 'date'), c('time', 'Time'), c('title', 'Task'), c('state', 'Status', 'status'), c('assignee', 'Assigned to', 'person'),
    c('agency', 'Agency'), c('customer', 'Customer'), c(REPORT_COLUMN, 'Latest report', 'report'), c('project', 'Project'), c('unit', 'Unit'),
    c('daysOverdue', 'Days overdue', 'number', false),
    c('done', 'Completed', 'date'), c('tag', 'Type'),
  ],
  agency: [
    c('rank', 'Rank', 'number', false), c('agency', 'Agency'), c('code', 'Code'), c('sellers', 'Salespeople', 'person'), c('score', 'Score', 'number', false),
    c('communications', 'Calls and messages', 'number'), c('meetings', 'Meetings', 'number'), c('customers', 'Customers introduced', 'number'),
    c('customersVisited', 'Customers who visited', 'number'), c('reservations', 'Reservations', 'number'), c('holdings', 'Holdings', 'number'),
    c('sales', 'Units sold', 'number'), c('salesValue', 'Sales value', 'money'), c('avgValue', 'Average price', 'money', false),
    c('conversion', 'Conversion', 'percent'), c('lastActivity', 'Last contact', 'date'), c('classes', 'Classes'),
  ],
  seller: [
    c('seller', 'Salesperson', 'person'), c('team', 'Team'), c('agenciesAssigned', 'Agencies assigned', 'number'), c('agenciesContacted', 'Agencies contacted', 'number'),
    c('calls', 'Calls', 'number'), c('texts', 'Messages', 'number'), c('visits', 'Visits', 'number'), c('visitedUs', 'Showroom visits received', 'number'),
    c('customers', 'Customers', 'number'), c('followUps', 'Follow-ups', 'number'), c('reservations', 'Reservations', 'number'), c('holdings', 'Holdings', 'number'),
    c('sales', 'Units sold', 'number'), c('salesValue', 'Sales value', 'money'), c('tasksCompleted', 'Tasks completed', 'number'),
    c('tasksPending', 'Tasks pending', 'number'), c('tasksOverdue', 'Tasks overdue', 'number'), c('completionRate', 'Completion rate', 'percent'),
  ],
  project: [
    c('project', 'Project'), c('enquiries', 'Enquiries', 'number'), c('customers', 'Customers introduced', 'number'), c('showroom', 'Showroom visits', 'number'),
    c('reservations', 'Reservations', 'number'), c('holdings', 'Holdings', 'number'), c('sales', 'Units sold', 'number'),
    c('salesValue', 'Sales value', 'money'), c('holdingValue', 'Holding value', 'money'), c('reservationValue', 'Reservation value', 'money'),
  ],
} satisfies Record<string, Col[]>;
export type ColumnSet = keyof typeof COLUMNS;

/** The columns as the contract sends them. */
export const publicColumns = (cols: readonly Col[]): IntelColumn[] => cols.map(({ key, label, kind }) => ({ key, label, kind }));

/** Totals of the number and money columns over every row given. */
export function totalsOf(cols: readonly Col[], rows: readonly IntelRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const col of cols) {
    if ((col.kind !== 'number' && col.kind !== 'money') || col.sum === false) continue;
    let t = 0;
    for (const r of rows) { const v = r.cells[col.key]; if (typeof v === 'number' && Number.isFinite(v)) t += v; }
    out[col.key] = col.kind === 'money' ? Math.round(t * 100) / 100 : t;
  }
  return out;
}

// ─── the links ─────────────────────────────────────────────────────────────────────────────────

const enc = encodeURIComponent;

/** Where a work-ledger record opens - components/WorkList.tsx `workLink`, the same pages. */
export function activityLink(f: { source: WorkSource; recordId: string; agencyId: string | null; leadId: string | null; bookingId: string | null }): string | null {
  switch (f.source) {
    case 'plan': return `/visits/${enc(f.recordId)}`;
    case 'appointment': return `/appointments?appointment=${enc(f.recordId)}`;
    case 'matrix': return f.agencyId ? `/agencies/${enc(f.agencyId)}` : '/agency-matrix';
    case 'office_visit': return `/office-visits?open=${enc(f.recordId)}`;
    case 'phone': return f.leadId ? `/customers/${enc(f.leadId)}` : f.agencyId ? `/agencies/${enc(f.agencyId)}?tab=Activity` : '/calls';
    default: return f.bookingId ? `/deals?open=${enc(f.bookingId)}` : null;
  }
}

export const dealLink = (id: string) => `/deals?open=${enc(id)}`;
export const customerLink = (id: string) => `/customers/${enc(id)}`;
export const agencyLink = (id: string) => `/agencies/${enc(id)}`;
export const taskLink = (id: string) => `/management/tasks/${enc(id)}`;
export const projectLink = (name: string) => `/projects?q=${enc(name)}`;
/** The Manager Report, on one person - for the readers who may open it (manager-report.controller.ts). */
export const sellerLink = (id: string, from: string, to: string) => `/reports?section=manager&mrFrom=${from}&mrTo=${to}&mrPerson=${enc(id)}`;

// ─── the rows ──────────────────────────────────────────────────────────────────────────────────

const row = (
  id: string, entity: RowEntity, cells: IntelRow['cells'], to: string | null,
  ids: Partial<Pick<IntelRow, 'agencyId' | 'agencyName' | 'sellerId' | 'leadId' | 'dealId' | 'taskId' | 'chat'>> = {},
): IntelRow => ({
  id, entity, cells, to,
  agencyId: ids.agencyId ?? null, agencyName: ids.agencyName ?? null, sellerId: ids.sellerId ?? null,
  leadId: ids.leadId ?? null, dealId: ids.dealId ?? null, taskId: ids.taskId ?? null,
  chat: ids.chat ?? (ids.taskId ? { type: 'task', id: ids.taskId } : null),
});

/**
 * The chat of a work-ledger record (owner, 2026-12-25: "i can communicate from here on the
 * activities"): a seller's reported visit, call or message is a VisitPlan, a showroom visit an
 * OfficeVisit (api/src/record-chat/record-chat.rules.ts RECORD_TYPES). The others have none.
 */
export function chatOf(f: { source: WorkSource; recordId: string }): RecordChatRef | null {
  if (f.source === 'plan') return { type: 'visit_plan', id: f.recordId };
  if (f.source === 'office_visit') return { type: 'office_visit', id: f.recordId };
  return null;
}

const joined = (xs: readonly (string | null | undefined)[]) => xs.filter(Boolean).join(', ') || null;
const reportWords: Record<string, string> = { written: 'Written', missing: 'Missing', waiting: 'Not due yet', cancelled: 'Cancelled' };

export function activityRow(f: ActivityFact): IntelRow {
  const common = {
    date: f.date, time: f.time, agency: f.agencyName, seller: joined(f.sellerNames), what: f.what, contact: f.contact, result: f.result,
    followUpNote: f.followUpNote, followUpDue: f.followUpDue,
  };
  const cells: IntelRow['cells'] = f.type === 'comm'
    ? { ...common, channel: f.channel ? CHANNEL_LABEL[f.channel] : null, followUpStatus: f.followUpState ? FOLLOW_UP_LABEL[f.followUpState] : null, report: f.reportState ? reportWords[f.reportState] ?? f.reportState : null }
    : f.type === 'visit'
      ? { ...common, purpose: f.purpose, followUpStatus: f.followUpState ? FOLLOW_UP_LABEL[f.followUpState] : null, report: f.reportState ? reportWords[f.reportState] ?? f.reportState : null }
      : { ...common, receivedBy: f.receivedBy, projects: f.projectsText, unit: f.unit, customer: f.customer };
  const entity: RowEntity = f.type === 'comm' ? 'communication' : f.source === 'office_visit' ? 'office_visit' : 'visit';
  return row(f.id, entity, cells, activityLink(f), {
    agencyId: f.agencyId, agencyName: f.agencyName, sellerId: f.people[0] ?? null, leadId: f.leadId, dealId: f.bookingId, chat: chatOf(f),
  });
}

export function followUpRow(f: FollowUpFact): IntelRow {
  const to = f.taskId ? taskLink(f.taskId) : activityLink({ source: f.activitySource, recordId: f.activityRecordId, agencyId: f.agencyId, leadId: null, bookingId: null });
  return row(f.id, f.taskId ? 'task' : 'communication', {
    due: f.due, status: FOLLOW_UP_LABEL[f.state], seller: f.sellerName, agency: f.agencyName, action: f.action, from: f.from,
    channel: f.channel ? CHANNEL_LABEL[f.channel] : null, closed: f.closedAt,
  }, to, {
    agencyId: f.agencyId, agencyName: f.agencyName, sellerId: f.people[0] ?? null, taskId: f.taskId,
    // the conversation of a chain of follow-ups is the one of the record it started from (record-chat.rules.ts)
    chat: chatOf({ source: f.activitySource, recordId: f.activityRecordId }) ?? (f.taskId ? { type: 'task', id: f.taskId } : null),
  });
}

export function customerRow(f: CustomerFact): IntelRow {
  const step = furthestStep(f.steps);
  return row(f.id, 'customer', {
    registered: f.registered, customer: f.name, phone: f.phoneShown, agency: f.agencyName, seller: joined(f.sellerNames),
    projects: joined(f.projects), unitsViewed: joined(f.unitsViewed), status: CUSTOMER_STATUS_LABEL[f.status], bought: f.bought ? 'Yes' : 'No',
    step: step ? JOURNEY_LABEL[step] : null, lastContact: f.lastContact, nextFollowUp: f.nextFollowUp,
  }, customerLink(f.id), { agencyId: f.agencyId, agencyName: f.agencyName, sellerId: f.people[0] ?? null, leadId: f.id });
}

export function holdRow(f: HoldFact): IntelRow {
  const status = f.expired ? `${RESERVATION_STATUS_LABEL[f.side]} · ${RESERVATION_STATUS_LABEL.expired}` : RESERVATION_STATUS_LABEL[f.side];
  return row(f.id, 'deal', {
    project: f.project, building: f.building, floor: f.floor, unit: f.unit, type: f.roomType, size: f.size, price: f.value, units: f.units,
    agency: f.agencyName, seller: f.sellerName, closer: f.closerName, customer: f.customerName, reservationDate: f.reservationDate,
    holdingDate: f.holdingDate, status, expiry: f.expiry, daysLeft: f.daysToExpiry,
  }, dealLink(f.id), { agencyId: f.agencyId, agencyName: f.agencyName, sellerId: f.sellerId, leadId: f.leadId, dealId: f.id });
}

const BASIS_WORDS: Record<string, string> = { sold: 'Sold Deal done', contract: 'Contract date', booking: 'Booking date', won: 'Marked won', book: 'Mango book date' };
/** The Sold tab, where a Mango room without a deal here is listed. */
const SOLD_ROOMS = '/bookings/sold';
const fromWords = (f: AgencyFrom | null) => (f ? AGENCY_FROM_LABEL[f] : null);

/**
 * What a "Deal board only" row says in a detail of the room nobody keyed into the deal (owner,
 * 2026-12-30: the row was a line of dashes, which read as data lost). Only text cells say it: a money
 * or number cell stays a number or empty, so the Total row adds up the same.
 */
export const NOT_ENTERED = 'Not entered on the deal';
const entered = (v: string | null | undefined, onDeal: boolean): string | null => (v != null && String(v).trim() !== '' ? v : onDeal ? NOT_ENTERED : null);

export function saleRow(f: SaleFact): IntelRow {
  const onDeal = f.source === 'deal';
  const noPrice = onDeal && !!f.priceMissing;
  return row(f.id, f.dealId ? 'deal' : 'mango', {
    date: f.date, customer: f.customerName, phone: f.phone, project: entered(f.project, onDeal), unit: entered(f.unit, onDeal),
    value: noPrice && !f.rental ? null : f.value, agency: f.agencyName, agent: f.agentName, seller: f.sellerName,
    building: entered(f.building, onDeal), floor: entered(f.floor, onDeal), type: entered(f.roomType, onDeal), size: entered(f.size, onDeal),
    units: f.units, rentalValue: noPrice && f.rental ? null : f.rentalValue, closer: f.closerName, number: f.number, stage: f.stage,
    dateBasis: BASIS_WORDS[f.basis] ?? f.basis, source: SOLD_SOURCE_LABEL[f.source], agencyFrom: fromWords(f.agencyFrom),
  }, f.dealId ? dealLink(f.dealId) : SOLD_ROOMS, { agencyId: f.agencyId, agencyName: f.agencyName, sellerId: f.sellerId, leadId: f.leadId, dealId: f.dealId });
}

export function mangoRow(f: MangoFact): IntelRow {
  return row(f.id, 'mango', {
    date: f.date, customer: f.customer, phone: f.phone, project: f.project, room: f.unit, value: f.value, agency: f.agencyName,
    agent: f.agentName, seller: f.sellerName, floor: f.floor, type: f.roomType, size: f.size, units: 1, number: f.number,
    agencyFrom: fromWords(f.agencyFrom),
  }, f.bookingId ? dealLink(f.bookingId) : SOLD_ROOMS, { agencyId: f.agencyId, agencyName: f.agencyName, sellerId: f.people[0] ?? null, leadId: f.leadId, dealId: f.bookingId });
}

export function taskRow(f: TaskFact): IntelRow {
  return row(f.id, 'task', {
    due: f.due, time: f.time, title: f.title, state: TASK_STATE_LABEL[f.state], assignee: joined(f.assigneeNames), agency: f.agencyName,
    customer: f.customer, project: f.projects[0] ?? null, unit: f.unit, daysOverdue: f.state === 'overdue' ? f.daysOverdue : null,
    done: f.doneAt, tag: f.tag,
  }, taskLink(f.id), { agencyId: f.agencyId, agencyName: f.agencyName, sellerId: f.people[0] ?? null, leadId: f.leadId, dealId: f.dealId, taskId: f.id });
}

export function agencyRow(r: AgencyScoreRow): IntelRow {
  return row(`agency:${r.agencyId}`, 'agency', {
    rank: r.rank, agency: r.name, code: r.code, sellers: joined(r.sellers), score: r.score, communications: r.communications, meetings: r.meetings,
    customers: r.customers, customersVisited: r.customersVisited, reservations: r.reservations, holdings: r.holdings, sales: r.sales,
    salesValue: r.salesValue, avgValue: r.avgValue, conversion: r.conversion, lastActivity: r.lastActivity,
    classes: joined(r.classes.map((k: AgencyClass) => AGENCY_CLASS_LABEL[k])),
  }, agencyLink(r.agencyId), { agencyId: r.agencyId, agencyName: r.name });
}

export interface ContactedRow {
  agencyId: string; name: string; code: string | null; sellers: string[];
  communications: number; calls: number; texts: number; visits: number; visitedUs: number; lastContact: string | null;
}

export function contactedRow(r: ContactedRow): IntelRow {
  return row(`agency:${r.agencyId}`, 'agency', {
    agency: r.name, code: r.code, sellers: joined(r.sellers), communications: r.communications, calls: r.calls, texts: r.texts,
    visits: r.visits, visitedUs: r.visitedUs, lastContact: r.lastContact,
  }, agencyLink(r.agencyId), { agencyId: r.agencyId, agencyName: r.name });
}

export function sellerRow(r: SellerScoreRow, link: string | null): IntelRow {
  return row(`seller:${r.sellerId}`, 'seller', {
    seller: r.name, team: r.team, agenciesAssigned: r.agenciesAssigned, agenciesContacted: r.agenciesContacted, calls: r.calls, texts: r.texts,
    visits: r.visits, visitedUs: r.visitedUs, customers: r.customers, followUps: r.followUps, reservations: r.reservations, holdings: r.holdings,
    sales: r.sales, salesValue: r.salesValue, tasksCompleted: r.tasksCompleted, tasksPending: r.tasksPending, tasksOverdue: r.tasksOverdue,
    completionRate: r.completionRate,
  }, link, { sellerId: r.sellerId });
}

export function projectRow(r: ProjectRow): IntelRow {
  return row(`project:${r.project}`, 'project', {
    project: r.project, enquiries: r.enquiries, customers: r.customers, showroom: r.showroom, reservations: r.reservations, holdings: r.holdings,
    sales: r.sales, salesValue: r.salesValue, holdingValue: r.holdingValue, reservationValue: r.reservationValue,
  }, projectLink(r.project));
}
