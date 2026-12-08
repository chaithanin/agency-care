import { OWNER_MAP } from '../integrations/zoho/zoho-import.rules';

/**
 * Leads and messages, kept apart (2026-12-08: "messages record as a messages record but leads as
 * leads record"). Zoho's Facebook chats arrive as records that hold a name and nothing else. They sat
 * in Online Leads as leads, as "No seller yet" and as late. This is how a record is READ; nothing is
 * moved, changed or deleted, and a message contact becomes a lead by itself the moment one of these
 * becomes true.
 *
 * A LEAD is a person we can reach or who asked for us. Any one of:
 *   - a phone number or an e-mail address
 *   - came by a lead form (Facebook / Instagram Lead Ads, or a form Zoho names)
 *   - a seller has taken it
 *   - has a deal, a visit or an appointment
 * Everything else online is a MESSAGE contact: a name from a chat, reachable only in that chat.
 *
 * The rule is written twice, and the two must stay the same: `isLead` for one record in hand, and
 * `leadSql` for the lists, which count tens of thousands of rows in the database.
 */
export type ContactKind = 'lead' | 'message';

/** A number with fewer digits than this cannot be called ("-", "0", an extension). */
export const MIN_PHONE_DIGITS = 6;

export interface LeadFacts {
  phone?: string | null;
  mobile?: string | null;
  email?: string | null;
  dataSource?: string | null;
  /** A form's name or id on the record itself (customer record of kind `attribution`). */
  leadForm?: string | null;
  socialLeadId?: string | null;
  ownerIds?: string[];
  ownerName?: string | null;
  firstContactedAt?: Date | null;
  lastContactedAt?: Date | null;
  /** Somebody gave it to a seller in Agency Care (the `assign` entry in its history). */
  assignedHere?: boolean;
  hasDeal?: boolean;
  hasVisit?: boolean;
  hasAppointment?: boolean;
}

/** Employee codes the Zoho import files records under by itself: a pile, not a seller's choice. */
export const IMPORT_PILE_CODES = [...new Set(Object.values(OWNER_MAP))];

const digits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '').length;
const filled = (v: string | null | undefined) => !!v && v.trim() !== '';

/** A way to reach the person outside the chat. */
export function reachable(p: Pick<LeadFacts, 'phone' | 'mobile' | 'email'>): boolean {
  return digits(p.phone) >= MIN_PHONE_DIGITS || digits(p.mobile) >= MIN_PHONE_DIGITS || /\S@\S/.test(p.email ?? '');
}

/**
 * Has a seller taken it? An owner normally says so. Not when the Zoho import put the record in a pile
 * by itself (every chat Moonoy Admin held in Zoho went to one person) and nobody has contacted the
 * customer or assigned it since.
 */
export function takenBySeller(p: LeadFacts, pileIds: readonly string[]): boolean {
  if (filled(p.ownerName)) return true;
  const owners = p.ownerIds ?? [];
  if (!owners.length) return false;
  const piled = p.dataSource === 'zoho_import' && owners.every((id) => pileIds.includes(id));
  return !piled || !!p.firstContactedAt || !!p.lastContactedAt || !!p.assignedHere;
}

export function isLead(p: LeadFacts, pileIds: readonly string[] = []): boolean {
  return reachable(p)
    || p.dataSource === 'meta_lead_ads' || filled(p.leadForm) || filled(p.socialLeadId)
    || takenBySeller(p, pileIds)
    || !!p.hasDeal || !!p.hasVisit || !!p.hasAppointment;
}

export const contactKindOf = (p: LeadFacts, pileIds: readonly string[] = []): ContactKind => (isLead(p, pileIds) ? 'lead' : 'message');

/**
 * `isLead` as a condition on `customer_leads l`. `pile` is the parameter holding the pile's employee
 * ids (text[]).
 *
 * A CASE, so the cheap columns answer first and the look-ups run only for records without a phone, an
 * e-mail or a seller. `bookings` and `office_visits` have no index on the customer: those are read
 * once per statement (IN over the whole list), never once per row. The two tables with an index are
 * asked per record (a scalar subquery, which the planner does not turn into a full read).
 */
export function leadSql(pile: string): string {
  const phone = (col: string) => `length(regexp_replace(COALESCE(l."${col}", ''), '[^0-9]', '', 'g')) >= ${MIN_PHONE_DIGITS}`;
  const has = (table: string) => `l."id" IN (SELECT x."lead_id" FROM "${table}" x WHERE x."lead_id" IS NOT NULL AND x."deleted_at" IS NULL)`;
  return `(CASE
    WHEN ${phone('phone')} OR ${phone('mobile')} OR COALESCE(l."email", '') ~ '[^[:space:]]@[^[:space:]]' THEN true
    WHEN l."data_source" = 'meta_lead_ads' THEN true
    WHEN COALESCE(l."owner_name", '') ~ '[^[:space:]]' THEN true
    WHEN cardinality(l."owner_ids") > 0 AND (l."data_source" IS DISTINCT FROM 'zoho_import' OR NOT (l."owner_ids" <@ ${pile}::text[])
      OR l."first_contacted_at" IS NOT NULL OR l."last_contacted_at" IS NOT NULL) THEN true
    WHEN ${has('bookings')} OR ${has('office_visits')} OR ${has('appointments')} THEN true
    WHEN (SELECT 1 FROM "customer_records" r WHERE r."customer_lead_id" = l."id" AND r."kind" = 'attribution'
      AND (COALESCE(r."data"->>'leadForm', '') ~ '[^[:space:]]' OR COALESCE(r."data"->>'socialLeadId', '') ~ '[^[:space:]]') LIMIT 1) IS NOT NULL THEN true
    WHEN cardinality(l."owner_ids") > 0 AND (SELECT 1 FROM "audit_logs" a WHERE a."entity" = 'customer_lead' AND a."entity_id" = l."id"
      AND a."action" = 'assign' LIMIT 1) IS NOT NULL THEN true
    ELSE false END)`;
}
