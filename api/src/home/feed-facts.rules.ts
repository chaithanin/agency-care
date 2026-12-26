/**
 * What a card in the Home Activity Feed says about itself, beyond its title.
 *
 * Reported 2026-12-26 with a screenshot of three cards that said almost nothing:
 *
 *     respond.io · Booking        Booking · open / Open / Alal Neter
 *     respond.io · Customer       Added a customer
 *     System · General Note       Channel not recorded / Alal Neter /
 *                                 From respond.io AI Agent. Buyer type: null. respond.io contact id: 611208772
 *
 * The owner: "we need to show what is the activities data information key in ... and activities
 * descriptions so we can know what is this activities ... its coming to the system from which page".
 * So every card now carries two more things:
 *
 *   from    where the activity came into the system: the page it was keyed in on, or respond.io
 *   facts   what was keyed in: the main fields as label and value, the empty ones left out
 *
 * The owner chose (2026-12-26) to keep chats as counts: no words of a chat are added here. The other
 * activity lists use the same rules: an agency's History (agency/timeline-facts.rules.ts) and the
 * records on a customer's page (`recordOrigin`, customer-lead listRecords).
 *
 * This module imports nothing from the database so a test can load it directly.
 */

export interface FeedFact { label: string; value: string }

/** A value that says nothing: what an outside writer sends for "no answer". */
const SAYS_NOTHING = /^(null|undefined|n\/a|na|none|nan|-|—|–)$/i;

export function isBlank(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === 'number') return !Number.isFinite(v);
  if (typeof v === 'string') return !v.trim() || SAYS_NOTHING.test(v.trim());
  if (Array.isArray(v)) return v.every(isBlank);
  return false;
}

/** One value as the card prints it: a day as 2026-12-26, money and counts grouped, Yes / No. */
export function factValue(v: unknown): string {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return v.toLocaleString('en-US');
  if (Array.isArray(v)) return v.filter((x) => !isBlank(x)).map(factValue).join(', ');
  const s = String(v ?? '').trim();
  // a date-time someone typed or a column held: the day is what a card needs
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s.slice(0, 10);
  return s.replace(/\s+/g, ' ');
}

/** Money as the detail window prints it. */
export function thb(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? `THB ${n.toLocaleString('en-US')}` : null;
}

/** The longest a value runs on a card; the detail window has all of it. */
export const FACT_VALUE_MAX = 140;

/**
 * Label / value pairs as facts, in the order given: the blank ones out, a label once, at most `max`.
 */
export function factsOf(pairs: ReadonlyArray<readonly [string, unknown]>, max = 6): FeedFact[] {
  const out: FeedFact[] = [];
  const seen = new Set<string>();
  for (const [label, raw] of pairs) {
    if (out.length >= max) break;
    if (isBlank(raw) || seen.has(label)) continue;
    let value = factValue(raw);
    if (!value || SAYS_NOTHING.test(value)) continue;
    if (value.length > FACT_VALUE_MAX) value = `${value.slice(0, FACT_VALUE_MAX - 1).trimEnd()}…`;
    seen.add(label);
    out.push({ label, value });
  }
  return out;
}

/**
 * A text someone else wrote, without its empty fields: "Buyer type: null." says only that nothing was
 * known. A sentence or a line is dropped when it is a label with no value; everything else is kept as
 * it was written, so a number such as "1.5" survives the split.
 */
export function withoutEmptyFields(text: string | null | undefined): string {
  const s = String(text ?? '');
  if (!s.trim()) return '';
  const pieces = s.split(/(?<=[.;\n])/);
  const empty = /^\s*[^:\n]{1,40}:\s*(?:(?:null|undefined|n\/a|none|nan|-|—)\s*[.;]?|[.;])\s*$/i;
  return pieces.filter((p) => !empty.test(p)).join('').replace(/[ \t]{2,}/g, ' ').trim();
}

// ─── where it came from ───────────────────────────────────────────────────────────────────────

/** The menu's names for the pages activity is keyed in on (web/src/components/Layout.tsx). */
export const PAGE = {
  customer: 'Customer page',
  customers: 'Lead Registration',
  leads: 'Leads / Booking',
  plan: 'Activity Plan',
  calendar: 'Calendar',
  tasks: 'Tasks',
  officeVisits: 'Office Visits',
  agencies: 'Agencies',
  matrix: 'Agency Matrix',
  location: 'Location Verification',
  news: 'Company News',
  deposits: 'Deposit Tracking',
} as const;

const RECORD_TAB: Record<string, string> = {
  conversation: 'General Note', deal: 'Deal', task: 'Task', quotation: 'Quotation', sales_order: 'Sales Order',
  contract: 'Contract', case: 'Case', expense: 'Expense', event: 'Event', warranty: 'Warranty', satisfaction: 'Satisfaction',
  activity: 'Activity', file: 'Files',
};

const AUDIT_PAGE: Record<string, string> = {
  agency: PAGE.agencies, appointment: PAGE.calendar, booking: PAGE.leads, office_visit: PAGE.officeVisits,
  customer_lead: PAGE.customers, visit_plan: PAGE.plan, plans: PAGE.plan, agency_location: PAGE.location,
  agency_matrix: PAGE.matrix,
};

/** Where a task was handed out from (Task.sourceType); a task made by hand is the Tasks page's. */
const TASK_PAGE: Record<string, string> = {
  appointment: PAGE.calendar, site_visit: PAGE.plan, plan: PAGE.plan, next_plan: PAGE.plan, week_plan: 'Week plan',
  office_visit: PAGE.officeVisits, meeting_attend: 'Meetings', meeting_agenda: 'Meetings', approval_request: 'Requests',
  task: PAGE.tasks,
};

/** respond.io writes under an account of that name, or says so at the start of what it writes. */
export function isRespondIo(actor?: string | null, text?: string | null, dataSource?: string | null): boolean {
  if (dataSource === 'respondio') return true;
  if (/^\s*respond\.?\s*io\b/i.test(actor ?? '')) return true;
  return /^\s*from respond\.?\s*io\b/i.test(text ?? '');
}

/**
 * Where a customer came in from when it was not keyed in here (customer_leads.data_source; the same
 * names as the customer page's "Came from", web utils/origin.ts). Null: made in Agency Care.
 */
export function importOrigin(dataSource?: string | null, onlineChannel?: string | null): string | null {
  const insta = onlineChannel === 'instagram';
  switch (dataSource) {
    case 'zoho_import': return 'Import from Zoho';
    case 'venio_import': return 'Import from Venio';
    case 'excel_import': return 'Import from Excel';
    case 'mango_sales_report': return 'Mango sales report';
    case 'meta_lead_ads': return insta ? 'Instagram Lead Ads' : 'Facebook Lead Ads';
    case 'meta_whatsapp': return 'WhatsApp';
    case 'meta_message': return insta ? 'Instagram message' : 'Facebook message';
    default: return null;
  }
}

/** What a customer record's own data says about where it was written. */
export interface RecordMarks { followUpReport?: unknown; imported?: unknown }

/**
 * Where a record on a customer's page came from when it was NOT keyed in on that page: respond.io,
 * a deal's follow-up report on the Leads board (deals/online-follow-up.rules REPORT_KEY), an import.
 * Null when it was written there - the page itself says where.
 */
export function recordOrigin(
  marks: RecordMarks | null | undefined,
  who: { actor?: string | null; text?: string | null; respondIo?: boolean } = {},
): string | null {
  if (who.respondIo !== false && isRespondIo(who.actor, who.text)) {
    return /\bAI Agent\b/i.test(who.text ?? '') ? 'respond.io AI Agent' : 'respond.io';
  }
  if (marks?.followUpReport) return 'Leads › Follow-up report';
  if (marks?.imported === true) return 'Import';
  return null;
}

export type FeedFromSource =
  | { kind: 'record'; recordKind: string; marks?: RecordMarks | null }
  | { kind: 'task'; sourceType?: string | null; type?: string | null }
  | { kind: 'report' }
  | { kind: 'checkin' }
  | { kind: 'booking'; dataSource?: string | null }
  | { kind: 'deposit' }
  | { kind: 'office_visit' }
  | { kind: 'audit'; entity: string }
  | { kind: 'announcement' };

/**
 * "respond.io", "Customer page › General Note", "Activity Plan › Report": the page the activity was
 * keyed in on. An import says so; respond.io says so whatever page its record lands on, unless it is hidden.
 */
export function feedFrom(
  src: FeedFromSource,
  who: { actor?: string | null; text?: string | null; dataSource?: string | null; onlineChannel?: string | null; respondIo?: boolean } = {},
): string {
  // while respond.io is hidden (common/feature-flags.ts) its records say the page they landed on
  if (who.respondIo !== false && isRespondIo(who.actor, who.text, who.dataSource)) {
    return /\bAI Agent\b/i.test(who.text ?? '') ? 'respond.io AI Agent' : 'respond.io';
  }
  const ds = who.dataSource ?? (src.kind === 'booking' ? src.dataSource : null);
  const imported = importOrigin(ds, who.onlineChannel);
  if (imported) return imported;
  switch (src.kind) {
    case 'record': {
      const elsewhere = recordOrigin(src.marks, { ...who, respondIo: false });
      if (elsewhere) return elsewhere;
      const tab = RECORD_TAB[src.recordKind] ?? src.recordKind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
      return `${PAGE.customer} › ${tab}`;
    }
    case 'task': {
      if (src.sourceType && TASK_PAGE[src.sourceType]) return TASK_PAGE[src.sourceType];
      return src.type === 'ai' ? `${PAGE.tasks} (made by AI)` : src.type === 'auto' ? `${PAGE.tasks} (made automatically)` : PAGE.tasks;
    }
    case 'report': return `${PAGE.plan} › Report`;
    case 'checkin': return `${PAGE.plan} › Check-in`;
    case 'booking': return PAGE.leads;
    case 'deposit': return PAGE.deposits;
    case 'office_visit': return PAGE.officeVisits;
    case 'announcement': return PAGE.news;
    case 'audit': return AUDIT_PAGE[src.entity] ?? src.entity.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  }
}

// ─── what was keyed in, by kind ───────────────────────────────────────────────────────────────

/** The General Note form's fields (web CustomerRecords.tsx), its Details being the card's text. */
export function noteFacts(d: Record<string, unknown>): FeedFact[] {
  return factsOf([
    ['Date', d.callDate],
    ['Duration', isBlank(d.callDuration) ? null : `${factValue(d.callDuration)} min`],
    ['Outcome', d.callOutcome],
    ['Interested', d.qualification],
    ['Next step', d.nextStep],
    ['Next follow-up', d.followUpDate],
  ]);
}

/** A deal kept on the customer page. */
export function dealRecordFacts(d: Record<string, unknown>): FeedFact[] {
  return factsOf([
    ['Value', thb(d.dealValue)], ['Status', d.dealStatus], ['Interested in', d.interestedIn],
    ['Unit', d.unitNo], ['Expected close', d.expectedCloseDate],
  ]);
}

/** Keys a record's title or text already shows, or that are bookkeeping. */
const RECORD_SKIP = new Set(['subject', 'dealName', 'conversationType', 'contractName', 'eventName', 'description', 'note', 'channel', 'done']);

/** Any other record on the customer page: its plain fields, keys turned into words. */
export function recordFacts(kind: string, d: Record<string, unknown>): FeedFact[] {
  if (kind === 'conversation') return noteFacts(d);
  if (kind === 'deal') return dealRecordFacts(d);
  const pairs: [string, unknown][] = [];
  for (const [k, v] of Object.entries(d ?? {})) {
    if (RECORD_SKIP.has(k) || typeof v === 'object' || /(^id$|Id$|_id$|Ids$)/.test(k)) continue;
    const label = k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (c) => c.toUpperCase());
    pairs.push([label, /amount|value|price/i.test(k) ? thb(v) ?? v : v]);
  }
  return factsOf(pairs, 5);
}

/** What a new customer was registered with. */
export interface LeadFactsSource {
  phone?: string | null; mobile?: string | null; email?: string | null;
  interestedIn?: string | null; qualProject?: string | null; qualBudget?: string | null; qualUnitType?: string | null;
  qualPurpose?: string | null; qualTimeline?: string | null;
  source?: string | null; onlineChannel?: string | null; leadType?: string | null;
  nationality?: string | null; languageTag?: string | null; agencyName?: string | null; note?: string | null;
}

export function leadFacts(l: LeadFactsSource): FeedFact[] {
  return factsOf([
    ['Phone', l.mobile || l.phone], ['E-mail', l.email],
    ['Interested in', l.qualProject || l.interestedIn], ['Budget', l.qualBudget], ['Unit type', l.qualUnitType],
    ['Purpose', l.qualPurpose], ['Timeline', l.qualTimeline],
    ['Came from', [l.source, l.onlineChannel].filter((x) => !isBlank(x)).join(' · ')],
    ['Nationality', l.nationality], ['Language', l.languageTag], ['Agency', l.agencyName],
  ]);
}

/** A booking, as the Leads board keys it in. */
export interface BookingFactsSource {
  projectName?: string | null; unit?: string | null; unitCount?: number | null; building?: string | null; floor?: string | null; roomType?: string | null;
  dealType?: string | null; sellingPrice?: number | null; rentMonthly?: number | null; rentMonths?: number | null;
  customerName?: string | null; customerPhone?: string | null; viewingDate?: Date | string | null; dealName?: string | null; note?: string | null;
}

/**
 * `omit`: what the card already shows elsewhere - the project in its title, the customer as its name
 * line - or should not show: an agency's History leaves the customer's phone to the deal itself.
 */
export function bookingFacts(b: BookingFactsSource, omit: ReadonlyArray<'project' | 'customer' | 'phone'> = []): FeedFact[] {
  const rental = b.dealType === 'rental';
  const units = (b.unitCount ?? 1) > 1 ? `${b.unitCount} units` : null;
  return factsOf([
    ['Project', omit.includes('project') ? null : b.projectName],
    ['Unit', [b.building, b.floor, b.unit, b.roomType].filter((x) => !isBlank(x)).join(' · ') || units],
    rental
      ? ['Rent', b.rentMonthly ? `${thb(b.rentMonthly)} a month${b.rentMonths ? ` × ${b.rentMonths}` : ''}` : null]
      : ['Price', thb(b.sellingPrice)],
    ['Customer', omit.includes('customer') ? null : b.customerName], ['Phone', omit.includes('phone') ? null : b.customerPhone],
    ['Viewing day', b.viewingDate], ['Deal', b.dealName], ['Note', b.note],
  ]);
}

/** One audit row's changes: "Status: open → holding", at most `max`, the unchanged and the bookkeeping out. */
export function changeFacts(
  changes: string[],
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  label: (k: string) => string,
  pretty: (v: unknown) => string,
  max = 4,
): FeedFact[] {
  const out: FeedFact[] = [];
  for (const k of changes) {
    if (out.length >= max) break;
    const a = before?.[k];
    const b = after?.[k];
    // a checklist or another nested value is the detail window's to spell out
    if ((a && typeof a === 'object') || (b && typeof b === 'object')) continue;
    if (isBlank(a) && isBlank(b)) continue;
    const was = isBlank(a) ? null : pretty(a);
    const now = isBlank(b) ? '(cleared)' : pretty(b);
    if (was === now) continue;
    let value = was ? `${was} → ${now}` : now;
    if (value.length > FACT_VALUE_MAX) value = `${value.slice(0, FACT_VALUE_MAX - 1).trimEnd()}…`;
    out.push({ label: label(k), value });
  }
  return out;
}
