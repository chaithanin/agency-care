/**
 * What a word typed in the Leads / Online Pipeline search box is matched against (owner, 2026-12-08,
 * 65.jpg: "we cannot search anything here" - a search for "harry" found nothing).
 *
 * The board searched only columns COPIED onto the deal row when it was made: `customerName`,
 * `customerPhone` and the rest. The card, though, shows the linked customer's CURRENT name, and
 * renaming a customer never touched the copy; the copy kept `phone` and dropped `mobile`; and the
 * customer's first and last name, the projects they asked about, the agency and the seller were not
 * searched at all. So a person read a name on a card, typed it, and got an empty board.
 *
 * The deal-row columns are still matched by Prisma in `searchTerms` (deals.service.ts). Everything
 * that lives elsewhere - on the customer, the agency, the people - is matched by ONE query per word,
 * built here, that returns the ids of the deals it found. Pure: no Prisma client, so it is tested
 * as text and parameters.
 */

/** A word this short matches most of a table; only the deal's own columns are searched for it. */
export const LOOKUP_MIN = 3;

/** How many deals one word may name. A word that matches more than this is not a search. */
export const LOOKUP_CAP = 5000;

const PHONE_SHAPED = /^\+?[\d\s().-]+$/;

/**
 * The words of a search, lower-cased. Every word must match something.
 *
 * A phone number typed with spaces - "081 234 5678" - is ONE word: split, its pieces ("081", "234")
 * would each have to match on their own, and a number stored as "+66 81-234-5678" holds none of them.
 */
export function dealSearchWords(q: string): string[] {
  const t = (q ?? '').trim();
  if (!t) return [];
  if (PHONE_SHAPED.test(t) && /\s/.test(t) && t.replace(/\D/g, '').length >= 4) return [t.replace(/\s+/g, '')];
  return t.toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * The digits to look for when a word is a phone number, or null when it is not one.
 *
 * Phones are stored as people typed them: "081-234-5678", "+66 81 234 5678", "0812345678". Only the
 * digits are compared, and only the tail of a long number: the national "0" and the "+66" are the
 * same number written two ways, and the last nine digits are the subscriber's own. A short number
 * ("5678", the last four people read out) is looked for as it is.
 */
export function phoneNeedle(word: string): string | null {
  if (!PHONE_SHAPED.test(word)) return null;
  let digits = word.replace(/\D/g, '');
  if (digits.length < 4) return null;
  if (digits.length > 9) digits = digits.slice(-9);
  // "0812345": the leading 0 is the national prefix, which "+66 81 234 5678" does not have
  else if (digits.startsWith('0') && digits.length >= 6) digits = digits.slice(1);
  return digits;
}

/** A word as an ILIKE pattern that matches it anywhere, with LIKE's own wildcards taken literally. */
export function likeAnywhere(word: string): string {
  return `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** True when a word is worth the lookup at all. */
export const looksUp = (word: string) => word.length >= LOOKUP_MIN || phoneNeedle(word) !== null;

/**
 * The deals one word finds outside the deal row's own columns, as SQL and its parameters.
 *
 * Matched on the linked customer (`customer_leads`, joined by `bookings.lead_id`):
 *   · their CURRENT name, first name and last name - what the card shows;
 *   · the agency name typed on them, and the projects they are interested in;
 *   · their phone and mobile, by digits only (see `phoneNeedle`).
 * Matched on the deal: the projects it is interested in, the agency salesperson, its own phone by
 * digits. Matched by name: the deal's agency (name or code), its seller and closer (users), and
 * every Sales and Closer assigned on the customer (employees) - the same people the card shows.
 *
 * The email is NOT here: `leadIdsByEmail` already finds it, and keeps its own tested clause.
 * Deleted deals are left out; the board's other filters (scope, visibility, pipeline) apply on top.
 */
export function dealSearchSql(word: string): { sql: string; params: unknown[] } | null {
  if (!looksUp(word)) return null;
  const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const text = word.length >= LOOKUP_MIN ? p(likeAnywhere(word)) : null;
  const needle = phoneNeedle(word);
  const digits = needle ? p(`%${needle}%`) : null;
  const or: string[] = [];
  if (text) {
    or.push(
      `l."name" ILIKE ${text}`, `l."first_name" ILIKE ${text}`, `l."last_name" ILIKE ${text}`,
      `l."agency_name" ILIKE ${text}`,
      `array_to_string(l."interested_projects", ' ') ILIKE ${text}`,
      `array_to_string(b."interested_projects", ' ') ILIKE ${text}`,
      `b."agent_name" ILIKE ${text}`,
      `EXISTS (SELECT 1 FROM "agencies" a WHERE a."id" = b."agency_id" AND (a."name" ILIKE ${text} OR a."code" ILIKE ${text}))`,
      `EXISTS (SELECT 1 FROM "users" u WHERE u."id" IN (b."sale_id", b."closer_id") AND u."name" ILIKE ${text})`,
      `EXISTS (SELECT 1 FROM "employees" e WHERE e."id" = ANY (COALESCE(l."owner_ids", '{}') || COALESCE(l."closer_ids", '{}')) AND e."name" ILIKE ${text})`,
    );
  }
  if (digits) {
    or.push(
      `regexp_replace(COALESCE(b."customer_phone", ''), '\\D', '', 'g') LIKE ${digits}`,
      `regexp_replace(COALESCE(l."phone", ''), '\\D', '', 'g') LIKE ${digits}`,
      `regexp_replace(COALESCE(l."mobile", ''), '\\D', '', 'g') LIKE ${digits}`,
    );
  }
  return {
    sql: `SELECT b."id" FROM "bookings" b LEFT JOIN "customer_leads" l ON l."id" = b."lead_id"
      WHERE b."deleted_at" IS NULL AND (${or.join(' OR ')}) LIMIT ${LOOKUP_CAP}`,
    params,
  };
}

/**
 * The deal-row half of one word, as Prisma conditions. A phone-shaped word is also matched against
 * the deal's phone as typed, so "081-234" still finds "081-234-5678" without the digit lookup.
 */
export function dealRowTerms(word: string): Record<string, unknown>[] {
  return [
    { customerName: { contains: word, mode: 'insensitive' } },
    { dealName: { contains: word, mode: 'insensitive' } },
    { bookingNo: { contains: word, mode: 'insensitive' } },
    { customerPhone: { contains: word } },
    { projectName: { contains: word, mode: 'insensitive' } },
    // The unit, as people refer to it: "A-1201" is the room, "A" the building, "12" the floor.
    { unit: { contains: word, mode: 'insensitive' } },
    { building: { contains: word, mode: 'insensitive' } },
    { roomType: { contains: word, mode: 'insensitive' } },
  ];
}
