/**
 * "New leads - no deal yet", the first column of the Online Pipeline (2026-12-12; a manager: "all
 * incoming leads from online always show on the Online Pipeline").
 *
 * The board lists deals, and nothing that brings an online customer in makes one: Zoho, Meta Lead
 * Ads, Facebook / Instagram messages, WhatsApp, respond.io and the online-lead rules make a customer
 * and stop there. So an automatic lead reached the board only once somebody pressed Create Deal. The
 * owner chose to show those customers on the board as cards of their own, before the first stage,
 * and NOT to make deals for them by themselves. They are customers, not deals: the board's deal totals
 * do not count them and they cannot be dragged - the card's Create Deal makes the deal.
 *
 * Which customers, in one read (newLeadsSql):
 *   - online and not imported history (ONLINE_SQL, the Online Leads list's own set)
 *   - a LEAD, not a bare message contact (lead-or-message.rules.ts, the list's own rule)
 *   - no deal: no booking that is not deleted points at them
 *   - arrived (the source's own time, else when the record was made) on or after the board's start date
 *   - in the viewer's sight (common/customer-sight.ts), as a deal of theirs would be
 * and the board's filters a customer can answer: salesperson, the search, the dates (as the day the
 * customer came in) and the project they asked about. A filter only a deal can answer hides the
 * column (newLeadsHiddenBy): the cards would otherwise sit unfiltered beside filtered deals and read
 * as if they matched.
 *
 * Nothing a person types becomes SQL: every value is a numbered parameter.
 */
import { parseDateOption, type DateOption } from './board-dates.rules';
import { leadSourceOf, type LeadSource } from './lead-source.rules';
import { leadSql } from '../online-sale/lead-or-message.rules';
import { ARRIVED_SQL, ONLINE_SQL, Params, likePattern, wordSql } from '../online-sale/online-queue.rules';

/** The most cards the column reads, newest first; the count says how many there are in all. */
export const NEW_LEADS_CAP = 300;
/** More words than anybody types; each one is a look-up of its own (as on the Online Leads list). */
const MAX_WORDS = 8;

/** The board's filters, as its query string names them (deals.service.ts BoardFilters). */
export interface NewLeadsFilters {
  owner?: string; saleId?: string; closerId?: string; agencyId?: string; project?: string;
  q?: string; label?: string; labels?: string; nextAction?: string;
  probability?: string; stages?: string; dateField?: string; dateFrom?: string; dateTo?: string;
  missing?: string;
}

const list = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** "Show deals by" choices that a customer with no deal can answer: the day they came in. */
const CUSTOMER_DATES = new Set<DateOption>(['any', 'created']);
const DATE_LABEL: Record<DateOption, string> = {
  any: 'Any date', created: 'Customer came in', added: 'Added to the board', activity: 'Worked on',
  stage: 'Stage changed', expected: 'Hold ends', deal: 'Booking date',
};

/**
 * The filters set that only a deal can answer, by the names the page gives them. Any one of them
 * hides the column; none and it is shown.
 */
export function newLeadsHiddenBy(f: NewLeadsFilters): string[] {
  const by: string[] = [];
  if (list(f.stages).length) by.push('Deal Stage');
  if (f.probability) by.push('Probability');
  if (f.missing) by.push('Missing info');
  if (f.agencyId) by.push('Agency');
  if (list(f.labels).length || f.label) by.push('Tags');
  if (f.nextAction) by.push('Next Action');
  const option = parseDateOption(f.dateField);
  if ((f.dateFrom || f.dateTo) && !CUSTOMER_DATES.has(option)) by.push(`Show deals by: ${DATE_LABEL[option]}`);
  return by;
}

/** The board's search, word by word, as the Online Leads list looks for a customer. */
export const newLeadWords = (words: string[]): string[] => [...new Set(words)].slice(0, MAX_WORDS);

export interface NewLeadsQuery {
  /** Employees the Zoho import files records under by itself (lead-or-message.rules.ts). */
  pileIds: string[];
  /** The board's start date as an instant; undefined = no start date. */
  floor?: Date;
  /** The day the customer came in, as Bangkok instants. */
  arrived?: { gte?: Date; lt?: Date };
  /** The customers in the viewer's sight; null = every customer (a manager). */
  inSight: string[] | null;
  /** Salesperson: their employee and user ids, matched on the customer's sellers and closers - as the board's `owner`. */
  owner?: string[];
  /** The board's `saleId` and `closerId`, on the customer's sellers and closers respectively. */
  sale?: string[];
  closer?: string[];
  project?: string;
  /** Lower-cased search words (deal-search.rules.ts dealSearchWords). */
  words: string[];
  showRespondIo: boolean;
  cap: number;
}

/** No deal points at the customer. A deleted deal does not count: the customer is back to having none. */
export const NO_DEAL_SQL = `NOT EXISTS (SELECT 1 FROM "bookings" b WHERE b."lead_id" = l."id" AND b."deleted_at" IS NULL)`;

/** One row back: `total` (every match) and `ids` (the newest `cap`, newest first). */
export function newLeadsSql(q: NewLeadsQuery): { sql: string; params: unknown[] } {
  const p = new Params();
  const and = [ONLINE_SQL, NO_DEAL_SQL];
  if (q.floor) and.push(`${ARRIVED_SQL} >= ${p.time(q.floor)}`);
  if (q.arrived?.gte) and.push(`${ARRIVED_SQL} >= ${p.time(q.arrived.gte)}`);
  if (q.arrived?.lt) and.push(`${ARRIVED_SQL} < ${p.time(q.arrived.lt)}`);
  // an empty list is nobody's customer: it matches nothing, which is the safe answer
  if (q.inSight) and.push(`l."id" = ANY (${p.add(q.inSight)}::text[])`);
  if (q.owner?.length) {
    const ids = p.add(q.owner);
    and.push(`(l."owner_ids" && ${ids}::text[] OR l."closer_ids" && ${ids}::text[])`);
  }
  if (q.sale?.length) and.push(`l."owner_ids" && ${p.add(q.sale)}::text[]`);
  if (q.closer?.length) and.push(`l."closer_ids" && ${p.add(q.closer)}::text[]`);
  if (q.project) {
    const like = p.add(likePattern(q.project));
    and.push(`(${p.add(q.project)} = ANY (l."interested_projects") OR l."interested_in" ILIKE ${like} OR l."qual_project" ILIKE ${like})`);
  }
  for (const w of newLeadWords(q.words)) and.push(wordSql(w, p, q.showRespondIo));
  // last: the cheap columns above have already narrowed the rows it is asked of
  and.push(leadSql(p.add(q.pileIds)));
  const cap = Math.max(0, Math.floor(q.cap));
  const sql = `WITH q AS MATERIALIZED (
  SELECT l."id" AS id, ${ARRIVED_SQL} AS arrived
  FROM "customer_leads" l
  WHERE ${and.join('\n    AND ')}
)
SELECT (SELECT count(*) FROM q)::int AS total,
  ARRAY(SELECT q.id FROM q ORDER BY q.arrived DESC, q.id LIMIT ${cap}) AS ids`;
  return { sql, params: p.values };
}

// ─── the card ─────────────────────────────────────────────────────────────────────────────────

/** What the card reads of a customer. */
export const NEW_LEAD_SELECT = {
  id: true, name: true, phone: true, mobile: true, email: true, nationality: true,
  dataSource: true, onlineChannel: true, ownerIds: true, ownerName: true,
  createdAt: true, originalCreatedAt: true, interestedProjects: true, interestedIn: true, qualProject: true,
} as const;

export interface NewLeadRow {
  id: string; name: string; phone: string | null; mobile: string | null; email: string | null; nationality: string | null;
  dataSource: string | null; onlineChannel: string | null; ownerIds: string[]; ownerName: string | null;
  createdAt: Date; originalCreatedAt: Date | null; interestedProjects: string[]; interestedIn: string | null; qualProject: string | null;
}

export interface NewLeadCard {
  /** The customer's id: the card opens /customers/:id and Create Deal posts to /deals/from-lead/:id. */
  id: string;
  name: string;
  /** When the customer reached out: the source's own time, else when the record was made. */
  arrivedAt: Date;
  phone: string | null; mobile: string | null; email: string | null;
  nationality: string | null;
  projects: string[];
  /** Zoho, Facebook Lead Ads, WhatsApp, respond.io ... and the channel (lead-source.rules.ts), as on a deal's card. */
  leadSource: LeadSource | null;
  /** The customer's sellers; `left` = no longer here. */
  sellers: { id: string; name: string | null; left: boolean }[];
  /** An old record can hold only a seller's name. */
  sellerName: string | null;
}

const text = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

export function newLeadCard(
  l: NewLeadRow, people: Map<string, { name: string; isActive: boolean | null }>, showRespondIo: boolean,
): NewLeadCard {
  const asked = (l.interestedProjects ?? []).filter((x) => !!text(x));
  const typed = text(l.interestedIn) ?? text(l.qualProject);
  return {
    id: l.id,
    name: l.name,
    arrivedAt: l.originalCreatedAt ?? l.createdAt,
    phone: text(l.phone), mobile: text(l.mobile), email: text(l.email),
    nationality: text(l.nationality),
    projects: asked.length ? [...new Set(asked)] : typed ? [typed] : [],
    leadSource: leadSourceOf(l, showRespondIo),
    sellers: (l.ownerIds ?? []).map((id) => ({ id, name: people.get(id)?.name ?? null, left: people.get(id)?.isActive === false })),
    sellerName: (l.ownerIds ?? []).length ? null : text(l.ownerName),
  };
}

// ─── the column ───────────────────────────────────────────────────────────────────────────────

export interface NewLeadsColumn {
  /** False while a filter only a deal can answer is set: then nothing below was read. */
  shown: boolean;
  /** Those filters, by the names the page gives them. */
  hiddenBy: string[];
  /** Every customer that matches, not only the cards read; null when not read. */
  count: number | null;
  cap: number;
  /** There are more than the cards read. */
  truncated: boolean;
  /** The read failed: the column says so rather than show "none". */
  unavailable?: boolean;
  items: NewLeadCard[];
}

export const hiddenColumn = (hiddenBy: string[]): NewLeadsColumn =>
  ({ shown: false, hiddenBy, count: null, cap: NEW_LEADS_CAP, truncated: false, items: [] });

export const unavailableColumn = (): NewLeadsColumn =>
  ({ shown: true, hiddenBy: [], count: null, cap: NEW_LEADS_CAP, truncated: false, unavailable: true, items: [] });
