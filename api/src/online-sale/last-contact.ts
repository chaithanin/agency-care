import { officeVisitWritten, shortWritten, withoutSystemTags } from '../common/written-report';
import { RESPONDIO_ANSWER_SQL } from '../respondio/respondio-record.rules';
import { CONTACT_LABEL } from './online-sale.rules';
import { Params, likePattern, utc } from './online-queue.rules';

/**
 * When and how each customer on the page was last contacted, and the words of the last contact or
 * report (2026-12-08). The words live in six tables; they are read in ONE statement for the page's
 * customers, never one per row.
 *
 * "Contacted" is a wider question than "words": a call may have none, and a note has words but reached
 * nobody. So the newest of each is taken. While a search is on, the newest text that holds one of its
 * words comes too, or a row found by an old note would look like a wrong result.
 */
export interface ContactEntry { at: Date; how: string; by: string | null; text: string | null }
export interface LastContact {
  /** The last time somebody reached, or tried to reach, the customer. */
  contact: { at: Date; how: string; by: string | null } | null;
  /** The newest entry with words: a contact's note, a visit's report, a note. */
  words: ContactEntry | null;
  /** An older text the search found, when the newest one does not hold the word. */
  found: ContactEntry | null;
}

interface Row {
  lead_id: string; src: string; at: Date; how: string | null; by_id: string | null; by_name: string | null; text: string | null;
  parts: { note?: string; result?: string; nextAction?: string; feedback?: string } | null;
  is_contact: boolean; is_words: boolean; is_found: boolean;
}
export interface LastContactDb { $queryRawUnsafe<T>(sql: string, ...values: unknown[]): Promise<T> }

/** Longer than any list shows at once; the customer page has the whole text. */
const MAX_TEXT = 1200;

/**
 * Every entry that says somebody spoke to, wrote to or met the customer, as rows of one UNION (2026-12-10):
 * `lead_id, src, at, how, by_id, by_name, text, parts, reached, chat`. `at` is plain UTC like the columns;
 * `reached` is false for a note or a call that rang out; `chat` marks a message in a chat, which the
 * count of contacts takes once a day, or a conversation of twenty messages would count as twenty.
 *
 * The last contact, the count of contacts and a customer's history all read these same parts, so the
 * three can never disagree about what a contact is.
 */
export function contactEntryParts(p: Params, $ids: string, $now: string, showRespondIo: boolean): string[] {
  const zohoAt = utc('COALESCE(z."occurred_at", z."zoho_created_at")');
  const parts = [
    `SELECT r."customer_lead_id" AS lead_id, 'contact_log' AS src, r."created_at" AS at, r."data"->>'method' AS how, r."created_by_id" AS by_id, NULL::text AS by_name,
      r."data"->>'note' AS text, NULL::jsonb AS parts, COALESCE(r."data"->>'method', '') <> 'note' AS reached, false AS chat
      FROM "customer_records" r WHERE r."customer_lead_id" = ANY (${$ids}) AND r."kind" = 'contact_log'`,
    // a note moved here from the old single note box was not a contact
    `SELECT r."customer_lead_id", 'conversation', r."created_at", r."data"->>'conversationType', r."created_by_id", NULL,
      concat_ws(E'\\n', r."data"->>'callOutcome', r."data"->>'description', r."data"->>'note'), NULL, COALESCE(r."data"->>'imported', '') <> 'true', false
      FROM "customer_records" r WHERE r."customer_lead_id" = ANY (${$ids}) AND r."kind" = 'conversation'`,
    `SELECT v."lead_id", 'office_visit', v."visit_at", CASE WHEN v."meeting_mode" = 'online_meeting' THEN 'online_meeting' ELSE 'visit' END, v."sale_id", NULL,
      concat_ws(E'\\n', v."note", v."result", v."next_action", v."feedback"),
      jsonb_build_object('note', v."note", 'result', v."result", 'nextAction', v."next_action", 'feedback', v."feedback"), true, false
      FROM "office_visits" v WHERE v."lead_id" = ANY (${$ids}) AND v."deleted_at" IS NULL AND v."visit_at" <= ${$now}`,
    `SELECT c."customer_lead_id", 'conversation_log', c."created_at", 'conversation', c."author_id", NULL,
      concat_ws(E'\\n', c."topic", c."details", c."customer_needs", c."result", c."next_action"), NULL, true, false
      FROM "conversation_logs" c WHERE c."customer_lead_id" = ANY (${$ids})`,
    // Zoho's own calls, meetings and notes. Its tasks are plans, and a missed call reached nobody.
    `SELECT z."customer_lead_id", 'zoho', ${zohoAt}, CASE z."module" WHEN 'Calls' THEN 'call' WHEN 'Events' THEN 'meeting' ELSE 'note' END, NULL, z."zoho_owner",
      concat_ws(E'\\n', z."title", z."body"), NULL, z."module" <> 'Notes' AND lower(COALESCE(z."kind", '')) <> 'missed', false
      FROM "zoho_activities" z WHERE z."customer_lead_id" = ANY (${$ids}) AND z."module" IN ('Calls', 'Events', 'Notes')
        AND ${zohoAt} <= ${$now}`,
    // a call logged against the customer. One that rang out, or failed, reached nobody (lead-brief.ts callReached).
    `SELECT h."lead_id", 'call', COALESCE(h."started_at", h."created_at"), 'call', NULL, (SELECT e."name" FROM "employees" e WHERE e."id" = h."employee_id"),
      concat_ws(E'\\n', h."summary", h."follow_up"), NULL,
      h."status" = 'completed' AND COALESCE(h."duration_sec", 1) <> 0 AND COALESCE(h."campaign_call_status", '') NOT IN ('no_answer', 'busy', 'invalid_number'), false
      FROM "call_history" h WHERE h."lead_id" = ANY (${$ids})`,
    `SELECT w."customer_lead_id", 'whatsapp', ${utc('w."sent_at"')}, 'whatsapp', w."sent_by_id", NULL, w."text", NULL, true, true
      FROM "wa_messages" w WHERE w."customer_lead_id" = ANY (${$ids}) AND w."direction" = 'out' AND COALESCE(w."status", '') <> 'failed'`,
    // what a person answered in the Unified Inbox: Facebook, Instagram, LINE. An automatic reply has nobody's name on it.
    `SELECT c."customer_lead_id", 'inbox', ${utc('m."sent_at"')}, c."channel", m."sent_by_id", NULL, NULL, NULL, true, true
      FROM "inbox_messages" m JOIN "inbox_conversations" c ON c."id" = m."conversation_id"
      WHERE c."customer_lead_id" = ANY (${$ids}) AND m."direction" = 'out' AND m."sent_by_id" IS NOT NULL AND COALESCE(m."status", '') <> 'failed'`,
  ];
  // when, not the words: the conversation itself is on the customer page, for managers
  if (showRespondIo) {
    parts.push(`SELECT k."customer_lead_id", 'respondio', m."sent_at", 'respondio', NULL, NULL, NULL, NULL, true, true
      FROM "respondio_contact_links" k JOIN "respondio_messages" m ON m."contact_id" = k."respondio_contact_id"
      WHERE k."customer_lead_id" = ANY (${$ids}) AND ${RESPONDIO_ANSWER_SQL} AND m."sent_at" IS NOT NULL`);
  }
  return parts;
}

export function lastContactSql(ids: string[], words: string[], now: Date, showRespondIo: boolean): { sql: string; params: unknown[] } {
  const p = new Params();
  const $ids = `${p.add(ids)}::text[]`;
  const $now = p.time(now);
  const found = words.length ? `e.text ILIKE ANY (${p.add(words.map(likePattern))}::text[])` : 'false';
  const parts = contactEntryParts(p, $ids, $now, showRespondIo);
  const sql = `WITH e AS (
  ${parts.join('\n  UNION ALL\n  ')}
), ranked AS (
  SELECT e.*, COALESCE(e.text, '') ~ '[^[:space:]]' AS has_words, ${found} AS has_found,
    row_number() OVER (PARTITION BY e.lead_id, e.reached ORDER BY e.at DESC) AS rn_reached,
    row_number() OVER (PARTITION BY e.lead_id, COALESCE(e.text, '') ~ '[^[:space:]]' ORDER BY e.at DESC) AS rn_words,
    row_number() OVER (PARTITION BY e.lead_id, ${found} ORDER BY e.at DESC) AS rn_found
  FROM e WHERE e.at IS NOT NULL
)
SELECT r.lead_id, r.src, r.at, r.how, r.by_id, COALESCE(r.by_name, u."name") AS by_name, left(r.text, 20000) AS text, r.parts,
  (r.reached AND r.rn_reached = 1) AS is_contact, (r.has_words AND r.rn_words = 1) AS is_words, COALESCE(r.has_found AND r.rn_found = 1, false) AS is_found
FROM ranked r LEFT JOIN "users" u ON u."id" = r.by_id
WHERE (r.reached AND r.rn_reached = 1) OR (r.has_words AND r.rn_words = 1) OR (r.has_found AND r.rn_found = 1)`;
  return { sql, params: p.values };
}

const HOW: Record<string, string> = {
  ...CONTACT_LABEL, visit: 'Visit', online_meeting: 'Online meeting', conversation: 'Conversation', respondio: 'respond.io',
  // a chat answered in the Unified Inbox is named by its channel
  facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', telegram: 'Telegram', webchat: 'Website chat',
};
/** "Phone call", "Visit", "LINE": the way an entry reads in the list. */
export function howLabel(src: string, how: string | null): string {
  const h = (how ?? '').trim();
  if (!h) return src === 'contact_log' ? 'Contact' : 'Note';
  const label = HOW[h.toLowerCase()] ?? h;
  return src === 'zoho' ? `${label} (Zoho)` : label;
}

/** The text cut to what a list shows; when a searched word stands further on, the part around it. */
export function excerpt(text: string | null, words: string[], max = MAX_TEXT): string | null {
  const clean = withoutSystemTags(text);
  if (!clean) return null;
  const low = clean.toLowerCase();
  const at = words.map((w) => low.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
  if (at === undefined || at < max - 200) return shortWritten(clean, max);
  return shortWritten(`…${clean.slice(Math.max(0, at - 200)).trimStart()}`, max);
}

/** When the record itself says it was contacted. */
export interface LeadTimes { id: string; lastContactedAt: Date | null; firstContactedAt?: Date | null }

/** One answer per customer asked for, from the rows of `lastContactSql`. */
export function shapeLastContacts(
  rows: Row[], leads: LeadTimes[], words: string[],
): Map<string, LastContact> {
  const of = (r: Row): ContactEntry => ({
    at: new Date(r.at), how: howLabel(r.src, r.how), by: r.by_name,
    text: excerpt(r.parts ? officeVisitWritten(r.parts) : r.text, words),
  });
  const out = new Map<string, LastContact>();
  for (const l of leads) {
    const mine = rows.filter((r) => r.lead_id === l.id);
    const c = mine.find((r) => r.is_contact);
    const w = mine.find((r) => r.is_words);
    const f = mine.find((r) => r.is_found);
    const contact = c ? { at: new Date(c.at), how: howLabel(c.src, c.how), by: c.by_name } : null;
    // the record itself says it was contacted later than any entry does (arrived at the gallery, "log contact")
    // some ways of answering write only the first-answer time: "Answered" beside "Not contacted yet" would contradict itself
    const said = Math.max(l.lastContactedAt?.getTime() ?? 0, l.firstContactedAt?.getTime() ?? 0);
    const newer = said > 0 && (!contact || said - contact.at.getTime() > 120_000);
    out.set(l.id, {
      contact: newer ? { at: new Date(said), how: 'Contact', by: null } : contact,
      words: w ? of(w) : null,
      found: f && f !== w ? of(f) : null,
    });
  }
  return out;
}

export async function readLastContacts(
  db: LastContactDb, leads: LeadTimes[], words: string[], now: Date, showRespondIo: boolean,
): Promise<Map<string, LastContact>> {
  if (!leads.length) return new Map();
  const { sql, params } = lastContactSql(leads.map((l) => l.id), words, now, showRespondIo);
  return shapeLastContacts(await db.$queryRawUnsafe<Row[]>(sql, ...params), leads, words);
}
