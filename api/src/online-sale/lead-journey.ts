import { BUSINESS_TIME_ZONE } from '../common/day-range';
import type { LeadAssigned } from '../common/lead-brief';
import { officeVisitWritten } from '../common/written-report';
import { contactEntryParts, excerpt, howLabel } from './last-contact';
import { Params } from './online-queue.rules';

/**
 * What a manager asks about each online lead beyond its last contact (2026-12-10, Online Leads: "how
 * long time since we got this leads to the moment our sales assigned to him and if they bring him to
 * appointment or not, how many times we contacted this leads, and history activities").
 *
 * The count of contacts reads the SAME entries as the last contact (last-contact.ts contactEntryParts):
 * Zoho, respond.io, WhatsApp, the Unified Inbox, calls, visits and notes. A chat counts once a day, so a
 * conversation of twenty messages is one contact, not twenty. Nothing is guessed: a time no record
 * holds is null, and the page says "Not recorded".
 */

export interface JourneyRow {
  lead_id: string;
  /** Calls, visits, notes and logs that reached the customer, one each. */
  talks: number;
  /** Days on which somebody answered in a chat. */
  chat_days: number;
  booked: number; came: number; no_show: number;
  next_at: Date | string | null; came_at: Date | string | null;
  visits: number; last_visit: Date | null;
  first_assign: Date | null;
}

export interface LeadJourney {
  contacts: { total: number; chatDays: number };
  assignment:
    | { state: 'waiting'; minutes: number }
    | { state: 'assigned'; how: LeadAssigned['how'] | null; by: string | null; at: Date | null; minutes: number | null; rule?: string };
  appointment: { state: 'came' | 'booked' | 'no_show' | 'not_came' | 'none'; at: string | null; booked: number; came: number };
}

const bangkokDay = (col: string) => `((${col} AT TIME ZONE 'UTC') AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date`;

/** One statement for the page's leads: the count of contacts, the first time a seller was given, the appointments. */
export function journeySql(ids: string[], now: Date, today: string, showRespondIo: boolean): { sql: string; params: unknown[] } {
  const p = new Params();
  const $ids = `${p.add(ids)}::text[]`;
  const $now = p.time(now);
  const $today = `${p.add(today)}::date`;
  const parts = contactEntryParts(p, $ids, $now, showRespondIo);
  const came = `(a."status" IN ('checked_in', 'completed') OR a."check_in_at" IS NOT NULL)`;
  const sql = `WITH e AS (
  ${parts.join('\n  UNION ALL\n  ')}
), c AS (
  SELECT e.lead_id, count(*) FILTER (WHERE NOT e.chat)::int AS talks, count(DISTINCT ${bangkokDay('e.at')}) FILTER (WHERE e.chat)::int AS chat_days
  FROM e WHERE e.at IS NOT NULL AND e.reached GROUP BY e.lead_id
), a AS (
  SELECT a."lead_id", count(*) FILTER (WHERE a."status" <> 'cancelled')::int AS booked, count(*) FILTER (WHERE ${came})::int AS came,
    count(*) FILTER (WHERE a."status" = 'no_show')::int AS no_show,
    min(a."appt_date") FILTER (WHERE a."status" IN ('pending', 'confirmed') AND a."appt_date" >= ${$today}) AS next_at,
    max(a."appt_date") FILTER (WHERE ${came}) AS came_at
  FROM "appointments" a WHERE a."lead_id" = ANY (${$ids}) AND a."deleted_at" IS NULL GROUP BY a."lead_id"
), v AS (
  SELECT v."lead_id", count(*)::int AS visits, max(v."visit_at") AS last_visit
  FROM "office_visits" v WHERE v."lead_id" = ANY (${$ids}) AND v."deleted_at" IS NULL AND v."visit_at" <= ${$now} GROUP BY v."lead_id"
), g AS (
  -- "Osman → Nicky": the first entry that ends at somebody is the moment the lead got a seller
  SELECT x."entity_id" AS lead_id, min(x."created_at") AS first_assign
  FROM "audit_logs" x WHERE x."entity" = 'customer_lead' AND x."entity_id" = ANY (${$ids}) AND x."action" = 'assign'
    AND btrim(split_part(COALESCE(x."metadata"->>'sales', ''), '→', 2)) NOT IN ('', '—')
  GROUP BY x."entity_id"
)
SELECT l.id AS lead_id, COALESCE(c.talks, 0) AS talks, COALESCE(c.chat_days, 0) AS chat_days,
  COALESCE(a.booked, 0) AS booked, COALESCE(a.came, 0) AS came, COALESCE(a.no_show, 0) AS no_show, a.next_at, a.came_at,
  COALESCE(v.visits, 0) AS visits, v.last_visit, g.first_assign
FROM unnest(${$ids}) AS l(id)
LEFT JOIN c ON c.lead_id = l.id LEFT JOIN a ON a."lead_id" = l.id LEFT JOIN v ON v."lead_id" = l.id LEFT JOIN g ON g.lead_id = l.id`;
  return { sql, params: p.values };
}

const day = (v: Date | string | null): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const minutesBetween = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));

/**
 * The answer for one lead. `assigned` is the lead brief's (lead-brief.ts assignedOf): how and by whom.
 * The wait is from the moment the customer wrote to the first time a seller was given: from the log, or
 * the registration when the person who registered the customer chose the seller. A seller copied from
 * Zoho or respond.io has no time here, and none is made up.
 */
export function shapeJourney(
  row: JourneyRow | undefined,
  lead: { arrivedAt: Date; hasSeller: boolean },
  assigned: LeadAssigned | null,
  now: Date,
): LeadJourney {
  const r: JourneyRow = row ?? {
    lead_id: '', talks: 0, chat_days: 0, booked: 0, came: 0, no_show: 0, next_at: null, came_at: null, visits: 0, last_visit: null, first_assign: null,
  };
  let assignment: LeadJourney['assignment'];
  if (!lead.hasSeller) assignment = { state: 'waiting', minutes: minutesBetween(lead.arrivedAt, now) };
  else {
    const at = r.first_assign ? new Date(r.first_assign) : assigned?.how === 'registration' && assigned.at ? new Date(assigned.at) : null;
    assignment = {
      state: 'assigned', how: assigned?.how ?? null, by: assigned?.by ?? null, at, minutes: at ? minutesBetween(lead.arrivedAt, at) : null,
      ...(assigned?.rule ? { rule: assigned.rule } : {}),
    };
  }
  const cameAt = [day(r.came_at), day(r.last_visit)].filter(Boolean).sort().pop() ?? null;
  const appointment: LeadJourney['appointment'] = r.came > 0 || r.visits > 0 ? { state: 'came', at: cameAt, booked: r.booked, came: r.came || r.visits }
    : r.next_at ? { state: 'booked', at: day(r.next_at), booked: r.booked, came: 0 }
      : r.no_show > 0 ? { state: 'no_show', at: null, booked: r.booked, came: 0 }
        : r.booked > 0 ? { state: 'not_came', at: null, booked: r.booked, came: 0 }
          : { state: 'none', at: null, booked: 0, came: 0 };
  return { contacts: { total: r.talks + r.chat_days, chatDays: r.chat_days }, assignment, appointment };
}

// ─── one customer's history ───────────────────────────────────────────────────────────────────

export interface HistoryEntry { at: Date; how: string; by: string | null; text: string | null; kind: 'contact' | 'note' | 'chat' | 'appointment' | 'assigned' | 'arrived' }
interface HistoryRow {
  src: string; at: Date; how: string | null; by_name: string | null; text: string | null; reached: boolean; chat: boolean; messages: number | null;
  parts: { note?: string; result?: string; nextAction?: string; feedback?: string } | null;
}

/** Most entries one history shows; the customer page holds the rest. */
export const HISTORY_MAX = 300;

/**
 * Everything that happened with one customer, newest first: the contact entries (chats as one entry a
 * day per channel), the appointments booked, and every change of seller.
 */
export function historySql(id: string, now: Date, showRespondIo: boolean): { sql: string; params: unknown[] } {
  const p = new Params();
  const $ids = `${p.add([id])}::text[]`;
  const $now = p.time(now);
  const parts = contactEntryParts(p, $ids, $now, showRespondIo);
  const sql = `WITH e AS (
  ${parts.join('\n  UNION ALL\n  ')}
), h AS (
  SELECT e.src, e.at, e.how, COALESCE(e.by_name, u."name") AS by_name, e.text, e.parts, e.reached, false AS chat, NULL::int AS messages
  FROM e LEFT JOIN "users" u ON u."id" = e.by_id WHERE e.at IS NOT NULL AND NOT e.chat
  UNION ALL
  SELECT e.src, max(e.at), e.how, string_agg(DISTINCT u."name", ', '), NULL, NULL, true, true, count(*)::int
  FROM e LEFT JOIN "users" u ON u."id" = e.by_id WHERE e.at IS NOT NULL AND e.chat GROUP BY e.src, e.how, ${bangkokDay('e.at')}
  UNION ALL
  SELECT 'appointment', a."created_at", a."status", s."name", to_char(a."appt_date", 'YYYY-MM-DD'), NULL, false, false, NULL
  FROM "appointments" a LEFT JOIN "users" s ON s."id" = a."sale_id" WHERE a."lead_id" = ANY (${$ids}) AND a."deleted_at" IS NULL
  UNION ALL
  SELECT 'assigned', x."created_at", x."metadata"->>'rule', w."name", x."metadata"->>'sales', NULL, false, false, NULL
  FROM "audit_logs" x LEFT JOIN "users" w ON w."id" = x."user_id"
  WHERE x."entity" = 'customer_lead' AND x."entity_id" = ANY (${$ids}) AND x."action" = 'assign' AND COALESCE(x."metadata"->>'sales', '') <> ''
)
SELECT * FROM h ORDER BY h.at DESC LIMIT ${HISTORY_MAX}`;
  return { sql, params: p.values };
}

const APPOINTMENT_STATUS: Record<string, string> = {
  pending: 'booked', confirmed: 'confirmed', checked_in: 'came', completed: 'came, finished', cancelled: 'cancelled', no_show: 'did not come',
};

export function shapeHistory(rows: HistoryRow[], arrived: { at: Date; how: string }): HistoryEntry[] {
  const out: HistoryEntry[] = rows.map((r) => {
    if (r.src === 'appointment') {
      return { at: new Date(r.at), how: 'Appointment', by: r.by_name, kind: 'appointment', text: `For ${r.text ?? 'a day not recorded'}: ${APPOINTMENT_STATUS[r.how ?? ''] ?? r.how ?? 'status not recorded'}` };
    }
    // `how` holds the online-lead rule that gave it (2026-12-10); a person's change has none
    if (r.src === 'assigned') {
      return r.how
        ? { at: new Date(r.at), how: 'Seller given by the online rules', by: r.by_name, kind: 'assigned', text: `${r.text} (${r.how})` }
        : { at: new Date(r.at), how: 'Seller changed', by: r.by_name, kind: 'assigned', text: r.text };
    }
    const how = howLabel(r.src, r.how);
    if (r.chat) return { at: new Date(r.at), how: `${how} chat`, by: r.by_name, kind: 'chat', text: `${r.messages ?? 0} message${r.messages === 1 ? '' : 's'} answered that day` };
    return { at: new Date(r.at), how, by: r.by_name, kind: r.reached ? 'contact' : 'note', text: excerpt(r.parts ? officeVisitWritten(r.parts) : r.text, []) };
  });
  // the moment the customer wrote opens the story; it sorts last, being the oldest
  return [...out, { at: arrived.at, how: arrived.how, by: null, kind: 'arrived', text: null }];
}
