import { SELLING_POSITIONS } from '../common/positions';
import type { ContactRow, MessageRow } from './respondio-record.rules';
import { RESPONDIO_ANSWER_SQL } from './respondio-record.rules';

/**
 * respond.io's records written in one statement a page. The sync wrote one row at a time and dropped
 * every error, so a page that failed half way looked complete. Here a page is stored whole or the
 * caller hears about it. Only rows that differ are written; their ids come back.
 */
export interface StoreDb {
  $queryRawUnsafe<T>(sql: string, ...values: unknown[]): PromiseLike<T>;
}

/** Postgres keeps neither the character 0 nor half of a pair (a cut emoji); one such message must not stop the page. */
const NUL = String.fromCharCode(0);
const keepable = (v: string) => {
  const t = v.split(NUL).join('');
  return (t as string & { toWellFormed?: () => string }).toWellFormed?.() ?? t;
};
const json = (rows: unknown) => JSON.stringify(rows, (_k, v) => (typeof v === 'string' ? keepable(v) : v));

const CONTACT_COLUMNS: [name: keyof ContactRow, type: string][] = [
  ['first_name', 'text'], ['last_name', 'text'], ['phone', 'text'], ['email', 'text'], ['language', 'text'], ['country_code', 'text'],
  ['profile_pic', 'text'], ['lifecycle', 'text'], ['status', 'text'], ['assignee_id', 'integer'], ['assignee_name', 'text'], ['tags', 'text[]'],
  ['custom_fields', 'jsonb'], ['blocked', 'boolean'], ['remote_created_at', 'timestamptz'],
];
const MESSAGE_COLUMNS: [name: keyof MessageRow, type: string][] = [
  ['contact_id', 'integer'], ['channel_id', 'integer'], ['traffic', 'text'], ['type', 'text'], ['subject', 'text'], ['text', 'text'],
  ['payload', 'jsonb'], ['status', 'text'], ['sent_at', 'timestamptz'],
];

/** The stored times are `timestamp`, in UTC. */
const value = (name: string, type: string) => (type === 'timestamptz' ? `(x."${name}" AT TIME ZONE 'UTC')::timestamp(3)` : type === 'text[]' ? `COALESCE(x."${name}", '{}')` : `x."${name}"`);

function upsert(table: string, idType: string, columns: [string, string][], keepWhenNull: string[]): string {
  const names = columns.map(([n]) => `"${n}"`).join(', ');
  // what an event does not carry (the time, the channel) is kept from the fuller record
  const next = (n: string) => (keepWhenNull.includes(n) ? `COALESCE(EXCLUDED."${n}", t."${n}")` : `EXCLUDED."${n}"`);
  return `INSERT INTO "${table}" AS t ("id", ${names}, "synced_at")
SELECT x."id", ${columns.map(([n, type]) => value(n, type)).join(', ')}, (now() AT TIME ZONE 'UTC')
  FROM jsonb_to_recordset($1::jsonb) AS x("id" ${idType}, ${columns.map(([n, type]) => `"${n}" ${type}`).join(', ')})
ON CONFLICT ("id") DO UPDATE SET ${columns.map(([n]) => `"${n}" = ${next(n)}`).join(', ')}, "synced_at" = EXCLUDED."synced_at"
  WHERE (${columns.map(([n]) => `t."${n}"`).join(', ')}) IS DISTINCT FROM (${columns.map(([n]) => next(n)).join(', ')})
RETURNING t."id"::text AS id`;
}
export const SAVE_CONTACTS_SQL = upsert('respondio_contacts', 'integer', CONTACT_COLUMNS, ['remote_created_at']);
export const SAVE_MESSAGES_SQL = upsert('respondio_messages', 'bigint', MESSAGE_COLUMNS, ['channel_id', 'text', 'subject', 'status', 'sent_at']);

/** One row per id, the last one given: a statement may not touch the same row twice. */
const unique = <T extends { id: unknown }>(rows: T[]): T[] => [...new Map(rows.map((r) => [String(r.id), r])).values()];

/** Returns the ids that were new or different. */
export async function saveContacts(db: StoreDb, rows: ContactRow[]): Promise<number[]> {
  if (!rows.length) return [];
  return (await db.$queryRawUnsafe<{ id: string }[]>(SAVE_CONTACTS_SQL, json(unique(rows)))).map((r) => Number(r.id));
}

export async function saveMessages(db: StoreDb, rows: MessageRow[]): Promise<string[]> {
  if (!rows.length) return [];
  return (await db.$queryRawUnsafe<{ id: string }[]>(SAVE_MESSAGES_SQL, json(unique(rows)))).map((r) => r.id);
}

/**
 * Whose messages to read next. Never read, or cut short, comes first; then the longest unchecked, with
 * a day's start for conversations that are open and contacts that changed in this run. A day's start
 * and no more: with hundreds of open conversations a closed one still gets its turn.
 */
export const NEXT_CONTACTS_SQL = `SELECT c."id", c."messages_through"::text AS through, c."messages_cursor" AS cursor, c."messages_newest"::text AS newest
  FROM "respondio_contacts" c
 ORDER BY COALESCE(c."messages_checked_at", 'epoch'::timestamp) - CASE WHEN c."status" = 'open' OR c."id" = ANY ($1::int[]) THEN interval '1 day' ELSE interval '0' END, c."id" DESC
 LIMIT $2`;

/** Linked customers still waiting for a first answer, and the first answer respond.io holds since they reached out. */
export const FIRST_ANSWERS_SQL = `SELECT k."customer_lead_id" AS lead_id, min(m."sent_at") AS at
  FROM "respondio_contact_links" k
  JOIN "customer_leads" l ON l."id" = k."customer_lead_id" AND l."first_contacted_at" IS NULL
  JOIN "respondio_messages" m ON m."contact_id" = k."respondio_contact_id"
 WHERE ${RESPONDIO_ANSWER_SQL} AND m."sent_at" >= COALESCE(l."original_created_at", l."created_at") - interval '1 minute'
   AND ($1::int[] IS NULL OR k."respondio_contact_id" = ANY ($1::int[]))
 GROUP BY k."customer_lead_id"`;

/** What the stored messages say about these contacts (ConversationFacts). An answer is one after the customer wrote. */
export const FACTS_SQL = `WITH f AS (
  SELECT m."contact_id", m."sent_at", m."traffic", m."channel_id", (${RESPONDIO_ANSWER_SQL}) AS answer,
    min(m."sent_at") FILTER (WHERE m."traffic" = 'incoming') OVER (PARTITION BY m."contact_id") AS first_in_at
  FROM "respondio_messages" m WHERE m."contact_id" = ANY ($1::int[]) AND m."sent_at" IS NOT NULL
), g AS (
  SELECT f."contact_id" AS id, min(f.first_in_at) AS first_in_at, max(f."sent_at") FILTER (WHERE f."traffic" = 'incoming') AS last_in_at,
    min(f."sent_at") FILTER (WHERE f.answer AND f."sent_at" >= f.first_in_at) AS first_answer_at,
    (array_agg(f."channel_id" ORDER BY f."sent_at") FILTER (WHERE f."traffic" = 'incoming' AND f."channel_id" IS NOT NULL))[1] AS channel_id
  FROM f GROUP BY f."contact_id"
)
SELECT g.id, g.first_in_at, g.last_in_at, g.first_answer_at, COALESCE(ch."name", cc."name") AS channel_name, COALESCE(ch."source", cc."source") AS channel_source
  FROM g LEFT JOIN "respondio_channels" ch ON ch."id" = g.channel_id LEFT JOIN "respondio_contact_channels" cc ON cc."id" = g.channel_id`;

/**
 * The channels each contact wrote on. Read from the messages: `respondio_contact_channels` has the
 * CHANNEL's id as its key, so it holds one contact per channel (the last one synced) and cannot answer it.
 */
export const CONTACT_SOURCES_SQL = `SELECT DISTINCT m."contact_id" AS id, COALESCE(ch."source", cc."source") AS source
  FROM "respondio_messages" m
  LEFT JOIN "respondio_channels" ch ON ch."id" = m."channel_id"
  LEFT JOIN "respondio_contact_channels" cc ON cc."id" = m."channel_id"
 WHERE m."contact_id" = ANY ($1::int[]) AND COALESCE(ch."source", cc."source") IS NOT NULL`;

// ─── people: a respond.io user is an employee when the e-mail says so ──────────────────────────────

/** The active employee with a login address; an address two of them share names nobody. */
const STAFF_BY_EMAIL = `(SELECT lower(btrim(su."email")) AS email, min(se."id") AS employee_id, min(se."position"::text) AS position
    FROM "employees" se JOIN "users" su ON su."id" = se."user_id" WHERE se."is_active" AND COALESCE(su."email", '') ~ '@' GROUP BY 1 HAVING count(*) = 1)`;
/** `c` is respondio_contacts; gives `s`. */
export const ASSIGNEE_JOIN = `"respondio_users" ru ON ru."id" = c."assignee_id" LEFT JOIN ${STAFF_BY_EMAIL} s ON s.email = lower(btrim(ru."email"))`;

/**
 * What respond.io says about each customer joined to it: the stage, and which of our people the
 * conversation is assigned to there. One row per customer: of several contacts, the one with the
 * newest message. A couple of thousand rows in all, so lists read it whole and once.
 */
export const customerInRespondIoSql = (and = ''): string => `SELECT DISTINCT ON (k."customer_lead_id") k."customer_lead_id" AS lead_id, c."lifecycle" AS stage, s.employee_id
    FROM "respondio_contact_links" k JOIN "respondio_contacts" c ON c."id" = k."respondio_contact_id" LEFT JOIN ${ASSIGNEE_JOIN}
   WHERE k."customer_lead_id" IS NOT NULL${and}
   ORDER BY k."customer_lead_id", c."messages_through" DESC NULLS LAST, c."id" DESC`;

/** Only somebody who sells can be given a customer, as everywhere (OnlineSaleService.assign). respond.io also has marketing people. */
const SELLS = `s.position IN (${SELLING_POSITIONS.map((p) => `'${p}'`).join(', ')})`;

/** The seller of each of these contacts, for the customer made from it. */
export const SELLER_OF_CONTACT_SQL = `SELECT c."id", s.employee_id FROM "respondio_contacts" c LEFT JOIN ${ASSIGNEE_JOIN} WHERE c."id" = ANY ($1::int[]) AND ${SELLS}`;

/**
 * A customer this sync made, still without a seller, gets the one respond.io has assigned since. Never
 * a customer from anywhere else, and never one that somebody gave to a seller or took from one in
 * Agency Care (`assign` in its history): that decision stands. Nobody is notified; respond.io told them.
 */
export const GIVE_SELLERS_SQL = `UPDATE "customer_leads" l SET "owner_ids" = ARRAY[s.employee_id], "updated_at" = (now() AT TIME ZONE 'UTC')
  FROM "respondio_contacts" c JOIN ${ASSIGNEE_JOIN}
 WHERE l."data_source" = $1::text AND l."external_record_id" = $2::text || c."id"::text AND ${SELLS}
   AND cardinality(l."owner_ids") = 0 AND COALESCE(l."owner_name", '') = ''
   AND NOT EXISTS (SELECT 1 FROM "audit_logs" a WHERE a."entity" = 'customer_lead' AND a."entity_id" = l."id" AND a."action" = 'assign')
RETURNING l."id"`;

/** When new leads were first made from respond.io. A conversation that began before it is history, however recent. */
export const CREATING_SINCE_SQL = `SELECT min(r."started_at") AS at FROM "respondio_sync_runs" r WHERE r."detail"->>'creates' = 'true'`;
