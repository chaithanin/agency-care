import type { Prisma } from '@prisma/client';
import { businessInstants, dayRangeFilter } from '../common/day-range';
import { searchWords } from '../common/written-report';
import { ORIGINS, originOf, originWhere } from '../customer-lead/origin.rules';
import { CLOSED_LEAD_STATES } from '../customer-lead/lead-status';
import { customerInRespondIoSql } from '../respondio/respondio-store';
import { QUEUE_VIEWS, type QueueView } from './online-sale.rules';
import { leadSql, type ContactKind } from './lead-or-message.rules';

/**
 * The Online Leads list as ONE statement (2026-12-08): which rows, in what order, and the counts of
 * every tab of both sections, under the same search, dates, seller and source. It was seven separate
 * counts over the whole table, and the lead / message rule and the word search cannot be written as
 * Prisma conditions (a customer has no relation to its deals, visits or records).
 *
 * Nothing a person types becomes SQL: every value is a numbered parameter (`Params`).
 */

export const QUEUE_SORTS = ['newest', 'oldest', 'urgent', 'name'] as const;
export type QueueSort = (typeof QUEUE_SORTS)[number];

/** Newest arrivals first; where somebody is waiting, the most urgent first. */
export function defaultSort(view: QueueView): QueueSort {
  return view === 'due' || view === 'overdue' ? 'urgent' : 'newest';
}

export interface QueueQuery {
  kind?: string; view?: string; origin?: string; search?: string; from?: string; to?: string; seller?: string; sort?: string; page?: string; pageSize?: string;
}
export interface QueueFilters {
  kind: ContactKind; view: QueueView; sort: QueueSort; page: number; pageSize: number;
  origins: string[]; words: string[]; arrived?: { gte?: Date; lt?: Date };
  /** An employee id (a record without a seller counts for the person respond.io has assigned), or a name typed on the record when no employee holds it. */
  seller: { employeeId: string } | { name: string } | null;
}

/** The sizes the pager of every table offers. */
const PAGE_SIZES = [25, 50, 100];
/** More words than anybody types; each one is a read of its own. */
const MAX_WORDS = 8;
/** `seller=name:Somchai` - an owner that is only a name on the record (an old import). */
export const SELLER_NAME_PREFIX = 'name:';

export function queueFilters(q: QueueQuery): QueueFilters {
  const one = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const view = (QUEUE_VIEWS as string[]).includes(one(q.view)) ? (one(q.view) as QueueView) : 'unassigned';
  const sort = (QUEUE_SORTS as readonly string[]).includes(one(q.sort)) ? (one(q.sort) as QueueSort) : defaultSort(view);
  const seller = one(q.seller);
  return {
    kind: one(q.kind) === 'message' ? 'message' : 'lead',
    view, sort,
    page: Math.max(1, Math.min(2000, Math.floor(Number(q.page)) || 1)),
    pageSize: PAGE_SIZES.includes(Number(q.pageSize)) ? Number(q.pageSize) : 50,
    origins: one(q.origin).split(',').filter(Boolean),
    words: [...new Set(searchWords(one(q.search).slice(0, 200)))].slice(0, MAX_WORDS),
    // Bangkok days; a date that does not exist or a range that runs backwards is refused, not guessed
    arrived: businessInstants(dayRangeFilter(one(q.from) || undefined, one(q.to) || undefined)),
    seller: !seller ? null : seller.startsWith(SELLER_NAME_PREFIX) ? { name: seller.slice(SELLER_NAME_PREFIX.length).trim() } : { employeeId: seller },
  };
}

/** Values of one statement. `add` gives the placeholder; the same value is sent once. */
export class Params {
  readonly values: unknown[] = [];
  add(v: unknown): string {
    const i = this.values.indexOf(v);
    if (i >= 0) return `$${i + 1}`;
    this.values.push(v);
    return `$${this.values.length}`;
  }
  /** A moment as plain UTC, like the columns it is compared with, whatever the session's time zone is. */
  time(d: Date): string {
    return utc(`${this.add(d)}::timestamptz`);
  }
}

/** A word as an ILIKE pattern: what was typed is looked for as typed (`%` and `_` are not wildcards). */
export const likePattern = (word: string) => `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ─── where it came from ───────────────────────────────────────────────────────────────────────

/** A customer made from a respond.io contact. Named on these pages only while respond.io is shown. */
export const RESPONDIO_SOURCE = 'respondio';
export const RESPONDIO_ORIGIN = { key: 'respondio', label: 'respond.io' } as const;

/** While respond.io is hidden its leads read as any other lead made here, as on the customer list. */
export function onlineOriginOf(dataSource: string | null | undefined, onlineChannel: string | null | undefined, showRespondIo: boolean): string {
  return showRespondIo && dataSource === RESPONDIO_SOURCE ? RESPONDIO_ORIGIN.key : originOf(dataSource, onlineChannel);
}

export const onlineOrigins = (showRespondIo: boolean): { key: string; label: string }[] => (showRespondIo ? [...ORIGINS, RESPONDIO_ORIGIN] : [...ORIGINS]);

const ORIGIN_COLUMNS: Record<string, string> = { dataSource: 'data_source', onlineChannel: 'online_channel' };

/**
 * The small set of conditions `originWhere` is made of, as SQL, so an origin added there is right
 * here too. Anything else is an error: a condition dropped in silence would show the wrong leads.
 */
function conditionSql(where: Prisma.CustomerLeadWhereInput, p: Params): string {
  const parts = Object.entries(where).map(([key, value]) => {
    if (key === 'OR') return `(${(value as Prisma.CustomerLeadWhereInput[]).map((w) => conditionSql(w, p)).join(' OR ')})`;
    const col = ORIGIN_COLUMNS[key] ? `l."${ORIGIN_COLUMNS[key]}"` : null;
    if (col && value === null) return `${col} IS NULL`;
    if (col && typeof value === 'string') return `${col} = ${p.add(value)}`;
    const op = value as { not?: unknown; notIn?: unknown };
    if (col && typeof op?.not === 'string') return `${col} <> ${p.add(op.not)}`;
    if (col && Array.isArray(op?.notIn)) return `${col} <> ALL (${p.add(op.notIn)}::text[])`;
    throw new Error(`online queue: an origin condition on ${key} is not supported`);
  });
  return parts.join(' AND ');
}

export function originSql(keys: string[], p: Params, showRespondIo: boolean): string | null {
  const or = [...new Set(keys)].flatMap((k) => {
    if (k === RESPONDIO_ORIGIN.key) return showRespondIo ? [`l."data_source" = ${p.add(RESPONDIO_SOURCE)}`] : [];
    const where = originWhere([k]);
    if (!where) return [];
    const sql = conditionSql(where, p);
    // "Created in Agency Care" is everything no importer named
    return [showRespondIo && k === 'created' ? `(${sql} AND l."data_source" IS DISTINCT FROM ${p.add(RESPONDIO_SOURCE)})` : sql];
  });
  if (or.length) return `(${or.join(' OR ')})`;
  // asked for a source that is not known (a saved link to respond.io while it is hidden): nothing, not everything
  return keys.length ? 'false' : null;
}

// ─── search ───────────────────────────────────────────────────────────────────────────────────

/** Where words were written about a customer: the row's text (last-contact.ts) is read from the same. */
const RECORD_WORDS = `concat_ws(' ', r."data"->>'note', r."data"->>'description', r."data"->>'callOutcome')`;
const ATTRIBUTION_WORDS = `concat_ws(' ', r."data"->>'leadSource', r."data"->>'campaign', r."data"->>'adSet', r."data"->>'ad', r."data"->>'leadForm', r."data"->>'facebookPage', r."data"->>'platform')`;

/** The customer's own columns, one text. A newline between them: a word never matches across two. */
const OWN_WORDS = `concat_ws(E'\\n', l."name", l."email", l."phone", l."mobile", l."source", replace(l."online_channel", '_', ' '), l."interested_in",
      array_to_string(l."interested_projects", E'\\n'), l."qual_project", l."nationality", l."company_name", l."status", replace(l."report_status", '_', ' '), l."owner_name", l."agency_name")`;

/** A phone number as typed, without the country code or the first 0, so every way of writing it matches. */
export function phoneDigits(word: string): string | null {
  if (!/^[+\d][\d\-().]*$/.test(word)) return null;
  const d = word.replace(/\D/g, '');
  if (d.length >= 10 && d.startsWith('66')) return d.slice(2);
  if (d.length >= 9 && d.startsWith('0')) return d.slice(1);
  return d.length >= 3 ? d : null;
}

/** One word, looked for everywhere the list shows something about the customer. */
export function wordSql(word: string, p: Params, showRespondIo: boolean): string {
  const like = p.add(likePattern(word));
  const or = [
    `${OWN_WORDS} ILIKE ${like}`,
    // read once for the statement, not once per customer
    `l."owner_ids" && ARRAY(SELECT e."id" FROM "employees" e WHERE e."name" ILIKE ${like} OR e."nickname" ILIKE ${like})`,
    `l."id" IN (SELECT r."customer_lead_id" FROM "customer_records" r WHERE r."kind" IN ('contact_log', 'conversation') AND ${RECORD_WORDS} ILIKE ${like})`,
    `l."id" IN (SELECT r."customer_lead_id" FROM "customer_records" r WHERE r."kind" = 'attribution' AND ${ATTRIBUTION_WORDS} ILIKE ${like})`,
    `l."id" IN (SELECT r."customer_lead_id" FROM "customer_records" r WHERE r."kind" = 'zoho_interest' AND concat_ws(' ', r."data"->>'project', r."data"->>'unitType', r."data"->>'budget') ILIKE ${like})`,
    `l."id" IN (SELECT v."lead_id" FROM "office_visits" v WHERE v."lead_id" IS NOT NULL AND v."deleted_at" IS NULL AND concat_ws(' ', v."note", v."result", v."next_action", v."feedback") ILIKE ${like})`,
    `l."id" IN (SELECT c."customer_lead_id" FROM "conversation_logs" c WHERE c."customer_lead_id" IS NOT NULL AND concat_ws(' ', c."topic", c."details", c."customer_needs", c."result", c."next_action") ILIKE ${like})`,
    `l."id" IN (SELECT z."customer_lead_id" FROM "zoho_activities" z WHERE z."customer_lead_id" IS NOT NULL AND concat_ws(' ', z."title", z."body") ILIKE ${like})`,
    `l."id" IN (SELECT w."customer_lead_id" FROM "wa_messages" w WHERE w."customer_lead_id" IS NOT NULL AND w."direction" = 'out' AND w."text" ILIKE ${like})`,
  ];
  // the stage in respond.io and the person it is assigned to there, as the row shows them
  if (showRespondIo) {
    or.push(`l."id" IN (SELECT x.lead_id FROM (${customerInRespondIoSql()}) x LEFT JOIN "employees" e ON e."id" = x.employee_id WHERE concat_ws(E'\\n', x.stage, e."name", e."nickname") ILIKE ${like})`);
  }
  const num = phoneDigits(word);
  if (num) {
    const d = p.add(`%${num}%`);
    or.push(`regexp_replace(COALESCE(l."phone", ''), '[^0-9]', '', 'g') LIKE ${d}`, `regexp_replace(COALESCE(l."mobile", ''), '[^0-9]', '', 'g') LIKE ${d}`);
  }
  // "zoho", "instagram": the name the list itself gives the source
  const named = originSql(onlineOrigins(showRespondIo).filter((o) => o.label.toLowerCase().includes(word)).map((o) => o.key), p, showRespondIo);
  if (named) or.push(named);
  return `(${or.join('\n      OR ')})`;
}

// ─── the statement ────────────────────────────────────────────────────────────────────────────

/** Every online record the list shows, the same set as ONLINE_BASE (legacy records stay on the import page). */
export const ONLINE_SQL = `l."lead_type" = 'online' AND l."data_scope" <> 'legacy'`;
/** Nobody has it here. The same rule as the customer list's "unassigned". */
export const NO_SELLER_SQL = `(cardinality(l."owner_ids") = 0 AND COALESCE(l."owner_name", '') = '')`;
/** When the customer reached out: the source's own time, else when the record was made. */
export const ARRIVED_SQL = `COALESCE(l."original_created_at", l."created_at")`;
/**
 * When the record was added here. For a customer made from respond.io that is the import time: its
 * `created_at` is the day they first wrote (customerFromContact). The two below are one rule.
 */
export const ADDED_SQL = `CASE WHEN l."data_source" = '${RESPONDIO_SOURCE}' THEN COALESCE(l."imported_at", l."created_at") ELSE l."created_at" END`;
export const addedAtOf = (l: { dataSource: string | null; importedAt: Date | null; createdAt: Date }): Date =>
  (l.dataSource === RESPONDIO_SOURCE ? l.importedAt ?? l.createdAt : l.createdAt);

/**
 * Times are compared as plain UTC. Most columns are `timestamp` (UTC by convention); the ones added in
 * November and all of Meta's and Zoho's are `timestamptz`, and mixing the two would follow whatever
 * time zone the database session has.
 */
export const utc = (timestamptz: string) => `(${timestamptz} AT TIME ZONE 'UTC')`;

export interface QueueContext {
  employeeId: string | null; now: Date; endOfToday: Date;
  /** Employees the Zoho import files records under (lead-or-message.rules.ts). */
  pileIds: string[];
  showRespondIo: boolean;
}

/** The filters every tab shares, as conditions on `customer_leads l`. */
export function sharedConditions(f: Pick<QueueFilters, 'origins' | 'words' | 'arrived' | 'seller'>, p: Params, showRespondIo: boolean): string[] {
  const and = [ONLINE_SQL];
  const origin = originSql(f.origins, p, showRespondIo);
  if (origin) and.push(origin);
  if (f.arrived?.gte) and.push(`${ARRIVED_SQL} >= ${p.time(f.arrived.gte)}`);
  if (f.arrived?.lt) and.push(`${ARRIVED_SQL} < ${p.time(f.arrived.lt)}`);
  if (f.seller) {
    if ('name' in f.seller) and.push(`(cardinality(l."owner_ids") = 0 AND lower(btrim(l."owner_name")) = lower(${p.add(f.seller.name)}::text))`);
    else {
      const id = p.add(f.seller.employeeId);
      const owns = `${id} = ANY (l."owner_ids")`;
      and.push(showRespondIo ? `(${owns} OR (${NO_SELLER_SQL} AND l."id" IN (SELECT x.lead_id FROM (${customerInRespondIoSql()}) x WHERE x.employee_id = ${id})))` : owns);
    }
  }
  for (const w of f.words) and.push(wordSql(w, p, showRespondIo));
  return and;
}

const VIEW_FLAG: Record<QueueView, string> = { unassigned: 'q.unassigned', mine: 'q.mine', due: 'q.due', overdue: 'q.overdue', all: 'true' };

/** Every order ends with the id, so a row is never on two pages or on none. */
const ORDER: Record<QueueSort, string> = {
  newest: 'q.arrived DESC, q.id',
  oldest: 'q.arrived ASC, q.id',
  urgent: 'q.urgent_at ASC NULLS LAST, q.arrived DESC, q.id',
  name: 'lower(q.name) ASC, q.id',
};

/**
 * One row back: `counts` (per section, per tab) and `ids` (the page, in order).
 *
 * Due = waiting for its first answer, or a follow-up date reached today. Overdue = the first answer is
 * past its target, or the follow-up date has passed. A closed lead is neither (viewWhere, the same
 * rule for a single condition). MATERIALIZED: the lead rule and the search are worked out once per
 * record, not once per count.
 */
export function queueSql(f: QueueFilters, ctx: QueueContext): { sql: string; params: unknown[] } {
  const p = new Params();
  const where = sharedConditions(f, p, ctx.showRespondIo);
  const now = p.time(ctx.now);
  const today = p.time(ctx.endOfToday);
  const open = `(l."status" <> ALL (${p.add([...CLOSED_LEAD_STATES])}::text[]))`;
  const waiting = `(l."first_contacted_at" IS NULL AND l."response_due_at" IS NOT NULL)`;
  const answerBy = utc('l."response_due_at"');
  const counted = (['lead', 'message'] as const).flatMap((k) => QUEUE_VIEWS.map((v) => (
    `'${k}_${v}', count(*) FILTER (WHERE ${k === 'lead' ? 'q.is_lead' : 'NOT q.is_lead'} AND ${VIEW_FLAG[v]})`)));
  const sql = `WITH q AS MATERIALIZED (
  SELECT l."id" AS id, l."name" AS name, ${ARRIVED_SQL} AS arrived,
    ${leadSql(p.add(ctx.pileIds))} AS is_lead,
    ${NO_SELLER_SQL} AS unassigned,
    (${p.add(ctx.employeeId ?? '')} = ANY (l."owner_ids")) AS mine,
    (${open} AND (${waiting} OR COALESCE(l."next_follow_up_at" <= ${today}, false))) AS due,
    (${open} AND ((${waiting} AND ${answerBy} < ${now}) OR COALESCE(l."next_follow_up_at" < ${now}, false))) AS overdue,
    CASE WHEN ${open} THEN LEAST(CASE WHEN ${waiting} THEN ${answerBy} END, l."next_follow_up_at") END AS urgent_at
  FROM "customer_leads" l
  WHERE ${where.join('\n    AND ')}
)
SELECT
  (SELECT json_build_object(${counted.join(', ')}) FROM q) AS counts,
  ARRAY(SELECT q.id FROM q WHERE ${f.kind === 'lead' ? 'q.is_lead' : 'NOT q.is_lead'} AND ${VIEW_FLAG[f.view]}
    ORDER BY ${ORDER[f.sort]} LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}) AS ids`;
  return { sql, params: p.values };
}

export type KindCounts = Record<ContactKind, Record<QueueView, number>>;

export function readCounts(raw: unknown): KindCounts {
  const c = raw as Record<string, number> | null | undefined;
  // no counts is a broken read, never "nothing here"
  if (!c || typeof c !== 'object') throw new Error('the online leads could not be counted');
  const of = (k: ContactKind) => Object.fromEntries(QUEUE_VIEWS.map((v) => [v, Number(c[`${k}_${v}`] ?? 0)])) as Record<QueueView, number>;
  return { lead: of('lead'), message: of('message') };
}
