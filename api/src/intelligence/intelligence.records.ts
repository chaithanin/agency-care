/**
 * The records behind each number of the Management Dashboard, and what each number counts, in words
 * (the `counts` sentence is the figure's definition: the page shows it as the hint and the owner reads
 * it to know what was counted). Pure.
 */
import { BadRequestException } from '@nestjs/common';
import { holdPlacedOn } from './intelligence.day-activity';
import {
  AGENCY_CLASS_LABEL, CHANNEL_LABEL, CUSTOMER_STATUS_LABEL, JOURNEY_LABEL, RESERVATION_STATUS_LABEL, TASK_STATE_LABEL, classList,
  type Figure, type IntelRow,
} from './intelligence.contract';
import {
  AGENCY_CLASS_BASIS, AGENCY_SCORE_BASIS, JOURNEY_BASIS, PURPOSE_NOT_STATED, SALES_BASIS, isAgencyClass, isChannel, isCustomerStatus,
  isJourneyStep, isReservationStatus, isTaskState, purposesOf,
} from './intelligence.rules';
import {
  agencyScorecard, contactedAgencies, projectRows, quietAgencies, sellerScorecard, type Dataset,
} from './intelligence.figures';
import {
  COLUMNS, FOLLOW_UP_LABEL, activityRow, agencyRow, contactedRow, customerRow, followUpRow, holdRow, mangoRow, projectRow, saleRow,
  sellerLink, sellerRow, taskRow, type ActivityFact, type Col, type HoldFact,
} from './intelligence.rows';
import { SOLD_SOURCE_LABEL, type SoldSource } from './intelligence.sold';

const isSoldSource = (k: string): k is SoldSource => k === 'mango' || k === 'deal';
const SOLD_KEY_LABEL: Record<SoldSource, string> = { mango: SOLD_SOURCE_LABEL.mango, deal: 'Won deals Mango does not have' };

const LEDGER = 'from the work ledger, the same records Seller Report, KPI and the Manager Report count';

export const FIGURE_INFO: Record<Figure, { title: string; counts: string }> = {
  agencies_contacted: {
    title: 'Agencies contacted',
    counts: `Agencies with a call, a message, a visit by our salespeople or a visit to our office in the period, ${LEDGER}; each agency once.`,
  },
  communications: {
    title: 'Calls and messages',
    counts: `Every call and message to or from an agency in the period, ${LEDGER}: Call / Text activities that were made, connected calls in the phone log `
      + 'to or from an agency\'s number, C and L ticked on the Agency Matrix, appointments by phone that took place, and Agency Called Us / Texted Us '
      + 'reports. One contact recorded in more than one place is counted once. Channel: the platform the seller chose; a call in the phone log is a '
      + 'phone call; a Matrix L is LINE; a call with no platform is a phone call; anything else is "Not stated".',
  },
  calls: {
    title: 'Calls',
    counts: 'Calls to and from agencies: reported calls (Call Agency, Agency Called Us) and connected calls in the phone log; a reported call that '
      + 'is also in the log is counted once. A Call / Text activity where nobody chose call or text is in "Calls and messages" only.',
  },
  texts: {
    title: 'Messages',
    counts: 'Messages to and from agencies: Text Agency activities, L (LINE) ticked on the Agency Matrix, and Agency Texted Us reports.',
  },
  follow_ups: {
    title: 'Follow-ups',
    counts: 'The follow-ups the reports of those calls and messages asked for (a seller follow-up, and the task it makes), each once, credited to '
      + 'the person who follows up. Done: reported, called off, or its task closed. Overdue: open and past its day by the one overdue rule of tasks.',
  },
  visits: {
    title: 'Our visits to agencies',
    counts: `Visits to an agency's office made in the period, ${LEDGER}: an activity checked in, reported or finished, an appointment to visit the `
      + 'agency that took place, or V ticked on the Agency Matrix; one visit recorded in more than one is counted once. Credited to the seller and '
      + 'everyone who went along.',
  },
  visited_us: {
    title: 'Agencies at our office',
    counts: `Agencies that came to our office or showroom in the period, ${LEDGER}: office visits by an agency, Agency Visits Us reports, showroom `
      + 'appointments that took place and U ticked on the Agency Matrix; the same visit in more than one is counted once. Received by: the '
      + 'salespeople the office visit was assigned to. Projects: the projects of interest recorded on the visit.',
  },
  customers: {
    title: 'Customers introduced by agencies',
    counts: 'Customer leads registered to an agency in the period (the original registration date, else the day the lead was made), each customer '
      + 'once by the register form\'s duplicate rule: first name, last name and the last four digits of the phone. Bought: marked customer, or a won '
      + 'deal on it. Lost: closed, ended or lost and never bought.',
  },
  enquiries: {
    title: 'Enquiries',
    counts: 'Customer leads registered in the period, agency or not, each customer once by the register form\'s duplicate rule. Conversion: the '
      + 'share of them that bought (a won deal, at any date so far, or marked customer).',
  },
  reservations: {
    title: 'Reservations on the board now',
    counts: 'Deals on the Holding / Reservation stage, reservation side, as the deal board stands now: the dates do not hide them. Reservation date: '
      + 'the booking date, else the first move to reserved. Holding date: when the deal entered the stage. Price: the deal\'s price less discount, '
      + 'else its rooms\' list price. Past its hold date: the hold-until date is before today.',
  },
  holdings: {
    title: 'Holdings on the board now',
    counts: 'Deals on the Holding / Reservation stage, holding side (and holds whose side was never chosen), as the deal board stands now: the dates '
      + 'do not hide them. Holding date: when the deal entered the stage. Price: the deal\'s price less discount, else its rooms\' list price.',
  },
  sales: { title: 'Units sold', counts: SALES_BASIS },
  mango_sales: {
    title: 'Rooms sold in Mango',
    counts: 'Rooms sold in Mango in the period by book date, cancelled ones left out - the work ledger\'s "Sold", the rows of the Manager Report and '
      + 'the Sold tab. Mango names no agency: the agency is our deal\'s on the same room, else the room\'s in Booking, else that of our customer '
      + 'with the same name (their record, deal or office visit), else the agent in the uploaded Mango sales report - "Agency from" says which. '
      + 'Credited to the salesperson Mango names when that name is one of our people, and to the salesperson and closer of our deal on the room.',
  },
  tasks: {
    title: 'Tasks',
    counts: 'Tasks you may see (the task list\'s own rule, private tasks included) due in the period, and open tasks overdue from before it. '
      + 'Completed: done. Overdue: open and past its due day or rolled over (the one overdue rule). In progress: started, waiting or sent for approval. '
      + 'Pending: the rest. Credited to every person it is assigned to.',
  },
  journey: { title: 'Customer journey', counts: JOURNEY_BASIS },
  agencies: {
    title: 'Agency scorecard',
    counts: `${AGENCY_SCORE_BASIS} Last contact: the latest call, message or visit any time up to the end of the period.`,
  },
  sellers: {
    title: 'Salesperson scorecard',
    counts: 'Each salesperson you may see who sells (an active sales, closer or online sale position) or has records in the period, with the figures '
      + 'of this page by the person on each record: a deal counts for its salesperson and its closer, a customer for its sellers and closers, a task '
      + 'for each assignee. A record of two people is in both rows. Completion rate: tasks completed of those completed, pending and overdue.',
  },
  projects: {
    title: 'Projects compared',
    counts: 'Each project the records name, matched without regard to case: enquiries and customers by project of interest (a customer interested in '
      + 'two projects is in both), showroom visits by the projects an agency visit recorded, holdings and reservations on the board now, units sold and '
      + 'sales value by the project of the won deal.',
  },
};

/**
 * A visits key `purpose:<purpose>` lists the visits of one purpose, the bar it was pressed on
 * (visits.byPurpose is keyed by the purpose's words, and by PURPOSE_NOT_STATED for none).
 */
const PURPOSE_KEY = 'purpose:';
function purposeOfKey(key: string | null): string | null {
  if (!key?.startsWith(PURPOSE_KEY)) return null;
  return key.slice(PURPOSE_KEY.length).trim() || null;
}

/** What a key narrows a figure to, in words, for the title; or a 400 when the key is not one of the figure's. */
function keyLabel(figure: Figure, key: string): string {
  switch (figure) {
    case 'communications': case 'texts':
      if (isChannel(key)) return CHANNEL_LABEL[key];
      if (figure === 'communications' && key === 'no_report') return 'Without a report';
      break;
    case 'calls':
      if (isChannel(key)) return CHANNEL_LABEL[key];
      if (key === 'this_week') return 'This week';
      if (key === 'this_month') return 'This month';
      break;
    case 'follow_ups':
      if (key === 'open' || key === 'done' || key === 'overdue') return FOLLOW_UP_LABEL[key];
      break;
    case 'visits': {
      if (key === 'no_report') return 'Without a report';
      const purpose = purposeOfKey(key);
      if (purpose) return purpose === PURPOSE_NOT_STATED ? 'Purpose not stated' : `Purpose: ${purpose}`;
      break;
    }
    case 'customers': case 'enquiries': case 'journey':
      if (figure === 'journey' && isJourneyStep(key)) return JOURNEY_LABEL[key];
      if (figure !== 'journey' && isCustomerStatus(key)) return CUSTOMER_STATUS_LABEL[key];
      if (figure === 'enquiries' && key === 'follow_up_overdue') return 'Follow-up date passed';
      break;
    case 'reservations': case 'holdings':
      if (isReservationStatus(key)) return RESERVATION_STATUS_LABEL[key];
      if (key === 'expiring') return 'Expiring within 7 days';
      if (figure === 'holdings' && key === 'all') return 'Holding and reservation';
      if (figure === 'holdings' && key === 'placed') return 'Placed on these dates';
      break;
    case 'tasks':
      if (isTaskState(key)) return TASK_STATE_LABEL[key];
      break;
    case 'sales': case 'mango_sales':
      if (figure === 'sales' && isSoldSource(key)) return SOLD_KEY_LABEL[key];
      if (key === 'no_agency') return 'No agency found';
      break;
    case 'agencies':
      if (isAgencyClass(key)) return AGENCY_CLASS_LABEL[key];
      if (key === 'no_contact_30') return 'No contact in 30 days';
      break;
    default: break;
  }
  throw new BadRequestException(`"${key}" is not a key of the figure ${figure}.`);
}

/** The extra words a key adds to the definition, when it changes what is listed. */
function keyCounts(figure: Figure, key: string | null): string | null {
  if (figure === 'holdings' && key === 'all') return 'With this key both sides are listed: holdings and reservations.';
  if (figure === 'holdings' && key === 'placed') {
    return 'With this key both sides are listed - holdings and reservations on the board now - that were placed on these dates (a reservation on its reservation day, a hold on the day it was held), as the Visits tab counts them day by day.';
  }
  if (figure === 'holdings' && (key === 'expiring' || key === 'expired')) {
    return 'With this key both sides are listed - holdings and reservations - whose hold-until date is '
      + (key === 'expired' ? 'before today.' : 'today or in the next 7 days.');
  }
  if (figure === 'enquiries' && key === 'follow_up_overdue') {
    return 'With this key: every customer you may see, whenever registered, whose next follow-up date is before today and who is not closed, ended or lost; each once.';
  }
  if (figure === 'agencies' && key) return isAgencyClass(key) ? AGENCY_CLASS_BASIS[key] : 'Active agencies assigned to a seller with no call, message or visit in the 30 days up to the end of the period, or never.';
  if (figure === 'calls' && (key === 'this_week' || key === 'this_month')) {
    return `From ${key === 'this_week' ? 'the Monday of this week' : 'the 1st of this month'} to today, every other filter applied; the dates chosen do not change it.`;
  }
  if (figure === 'visits' && key === 'no_report') return 'Only the visits whose report was due and is still not written.';
  if (figure === 'sales' && key === 'mango') return 'With this key: only the rooms Mango sold.';
  if (figure === 'sales' && key === 'deal') return 'With this key: only the won deals Mango does not have.';
  if ((figure === 'sales' || figure === 'mango_sales') && key === 'no_agency') return 'With this key: only the units no record names an agency for.';
  if (figure === 'communications' && key === 'no_report') return 'Only the calls and messages whose report was due and is still not written.';
  return null;
}

export interface RecordList {
  title: string;
  counts: string;
  columns: Col[];
  rows: IntelRow[];
}

const newestFirst = (a: ActivityFact, b: ActivityFact) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? '') || a.id.localeCompare(b.id);
const soonestFirst = (a: HoldFact, b: HoldFact) => (a.expiry ?? '9999').localeCompare(b.expiry ?? '9999') || b.value - a.value || a.id.localeCompare(b.id);

/** Every record behind one number, in the figure's natural order. */
export function recordsOf(ds: Dataset, figure: Figure, key: string | null): RecordList {
  const k = key?.trim() || null;
  const label = k ? keyLabel(figure, k) : null;
  const info = FIGURE_INFO[figure];
  const extra = keyCounts(figure, k);
  const out = (columns: Col[], rows: IntelRow[]): RecordList => ({
    title: label ? `${info.title} · ${label}` : info.title, counts: extra ? `${info.counts} ${extra}` : info.counts, columns, rows,
  });
  const acts = (type: ActivityFact['type']) => ds.activities.filter((f) => f.type === type);
  const byChannel = (xs: ActivityFact[]) => (k && isChannel(k) ? xs.filter((f) => f.channel === k) : xs);

  switch (figure) {
    case 'agencies_contacted': return out(COLUMNS.agencyContacted, contactedAgencies(ds).map(contactedRow));
    case 'communications': {
      const xs = k === 'no_report' ? acts('comm').filter((f) => f.reportState === 'missing') : byChannel(acts('comm'));
      return out(COLUMNS.communication, xs.sort(newestFirst).map(activityRow));
    }
    case 'calls': {
      const pool = k === 'this_week' || k === 'this_month' ? ds.recent : ds.activities;
      const since = k === 'this_week' ? ds.weekStart : k === 'this_month' ? ds.monthStart : null;
      const xs = pool.filter((f) => f.type === 'comm' && f.call && (!since || (f.date >= since && f.date <= ds.range.today)));
      return out(COLUMNS.communication, byChannel(xs).sort(newestFirst).map(activityRow));
    }
    case 'texts': return out(COLUMNS.communication, byChannel(acts('comm').filter((f) => f.text)).sort(newestFirst).map(activityRow));
    case 'follow_ups': {
      const xs = ds.followUps.filter((f) => !k || f.state === k)
        .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.id.localeCompare(b.id));
      return out(COLUMNS.followUp, xs.map(followUpRow));
    }
    case 'visits': {
      const purpose = purposeOfKey(k);
      const xs = acts('visit').filter((f) => (k !== 'no_report' || f.reportState === 'missing') && (!purpose || purposesOf(f.purpose).includes(purpose)));
      return out(COLUMNS.visit, xs.sort(newestFirst).map(activityRow));
    }
    case 'visited_us': return out(COLUMNS.visitedUs, acts('visitedUs').sort(newestFirst).map(activityRow));
    case 'customers': case 'enquiries': {
      const pool = figure === 'enquiries' && k === 'follow_up_overdue' ? ds.followUpDue : ds.customers.filter((c) => figure === 'enquiries' || c.introduced);
      const xs = pool.filter((c) => !k || !isCustomerStatus(k) || c.status === k)
        .sort((a, b) => (k === 'follow_up_overdue' ? (a.nextFollowUp ?? '').localeCompare(b.nextFollowUp ?? '') : b.registered.localeCompare(a.registered)) || a.name.localeCompare(b.name));
      return out(COLUMNS.customer, xs.map(customerRow));
    }
    case 'journey': {
      const xs = ds.customers.filter((c) => c.introduced && (!k || (isJourneyStep(k) && c.steps.includes(k))))
        .sort((a, b) => b.registered.localeCompare(a.registered) || a.name.localeCompare(b.name));
      return out(COLUMNS.customer, xs.map(customerRow));
    }
    case 'reservations': case 'holdings': {
      const bothSides = figure === 'holdings' && (k === 'all' || k === 'expired' || k === 'expiring' || k === 'reservation' || k === 'placed');
      const side = (h: HoldFact) => (bothSides ? true : figure === 'reservations' ? h.side === 'reservation' : h.side !== 'reservation');
      // `placed`: the holds the Visits tab counts on these dates (intelligence.day-activity.ts)
      const placed = (h: HoldFact) => { const d = holdPlacedOn(h); return !!d && d >= ds.range.from && d <= ds.range.to; };
      const xs = ds.holds.filter((h) => side(h)
        && (!k || k === 'all' || (k === 'expiring' ? h.expiring : k === 'expired' ? h.expired : k === 'placed' ? placed(h) : h.side === k)));
      return out(COLUMNS.hold, xs.sort(soonestFirst).map(holdRow));
    }
    case 'sales': {
      const xs = ds.sales.filter((s) => !k || (k === 'no_agency' ? !s.agencyId && !s.agencyName : s.source === k));
      return out(COLUMNS.sale, xs.sort((a, b) => b.date.localeCompare(a.date) || b.value - a.value).map(saleRow));
    }
    case 'mango_sales': {
      const xs = ds.mango.filter((m) => k !== 'no_agency' || (!m.agencyId && !m.agencyName));
      return out(COLUMNS.mango, xs.sort((a, b) => b.date.localeCompare(a.date) || b.value - a.value).map(mangoRow));
    }
    case 'tasks': {
      const xs = ds.tasks.filter((t) => !k || t.state === k)
        .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || b.daysOverdue - a.daysOverdue || a.title.localeCompare(b.title));
      return out(COLUMNS.task, xs.map(taskRow));
    }
    case 'agencies': {
      const all = agencyScorecard(ds);
      // a class's list in its own order: "Bring the most customers" from the most down, numbered 1, 2, 3 (classList)
      const xs = k === 'no_contact_30' ? quietAgencies(ds, all) : k && isAgencyClass(k) ? classList(all, k) : all;
      return out(COLUMNS.agency, xs.map(agencyRow));
    }
    case 'sellers':
      return out(COLUMNS.seller, sellerScorecard(ds).map((r) => sellerRow(r, ds.sellerLinks ? sellerLink(r.sellerId, ds.range.from, ds.range.to) : null)));
    case 'projects': return out(COLUMNS.project, projectRows(ds).map(projectRow));
    default: throw new BadRequestException(`${String(figure)} is not a figure of this dashboard.`);
  }
}
