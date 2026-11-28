import type { Prisma } from '@prisma/client';

/**
 * Which agency a real phone call was with, matched by phone number (owner, 2026-11-18: "Match real
 * phone calls to agencies by phone number").
 *
 * `call_history.agency_id` existed from the start and nothing filled it, so no screen could count a
 * real call to an agency. This file is the ONE rule that decides it. Every writer of the column
 * (the SureMDM sync, the manual "Log a call" form, the one-time back-fill) and the Call Log's
 * display all ask it, so two screens cannot link one call two ways. The Call Log used to have its
 * own rule - last 8 digits, first agency wins - which silently picked one of two agencies that
 * share a number.
 *
 * ## The number
 *
 * Every way a Thai number is written becomes one canonical form, `+66` and the national number
 * without its leading 0:
 *
 *   081-234-5678  0812345678  +66 81 234 5678  66812345678  0066812345678  (081) 234-5678
 *   +66 (0)81 234 5678  812345678 (a spreadsheet dropped the 0)      all -> +66812345678
 *   02-123-4567  +66 2 123 4567                                        -> +6621234567
 *
 * A foreign number is kept comparable as `+` and its digits, when it carries its country code
 * (`+`, `00`, or 11+ digits). Anything that is not a whole number is NO number: an extension, a
 * call-centre short code, a fragment, `02-123-4567-8` (a Thai "…7 or …8" range, which is two
 * numbers written as one), a run of one digit. A wrong key would link a call to the wrong agency;
 * a missing one only leaves it unlinked.
 *
 * ## The match
 *
 * A call is linked to an agency only when EXACTLY ONE agency has the call's other-party number. A
 * number two agencies share (a freelance agent who sells through both, a building switchboard)
 * links to neither - never a guess. A number that belongs to us (an employee's phone, one of our
 * own devices) is never an agency's number, whatever an agency record says.
 */

/** Trailing extension: "02-123-4567 ext 12", "x12", "#12", Thai "ต่อ 12". */
const EXTENSION = /\s*(?:ext\.?|extn\.?|x|#|ต่อ)\s*\d{1,6}\s*$/i;
/** A field may hold several numbers: "081-234-5678, 02-123-4567", "081.../089...". */
const SEPARATORS = /[,;\/|\n]+|\s+or\s+/i;
const ONE_DIGIT_REPEATED = /^(\d)\1+$/;

/** Thai national significant number: mobile 9 digits from 6/8/9, landline 8 digits from 2-5 or 7. */
function thai(nsn: string): string | null {
  if (!/^[689]\d{8}$/.test(nsn) && !/^[2-57]\d{7}$/.test(nsn)) return null;
  if (ONE_DIGIT_REPEATED.test(nsn)) return null;
  return `+66${nsn}`;
}

/** A foreign number with its country code: E.164 allows up to 15 digits. */
function foreign(digits: string): string | null {
  if (digits.length < 8 || digits.length > 15) return null;
  if (ONE_DIGIT_REPEATED.test(digits)) return null;
  return `+${digits}`;
}

/** One written number -> its canonical key, or null when it is not a whole, real number. */
export function phoneKey(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(EXTENSION, '');
  s = s.replace(/\(\s*0\s*\)/g, ''); // "+66 (0)81 ..." - the 0 is not dialled after a country code
  const plus = /^\s*\+/.test(s);
  const d = s.replace(/\D/g, '');
  if (!d) return null;

  let intl: string | null = null;
  if (plus) intl = d;
  else if (d.startsWith('00')) intl = d.slice(2);
  // 66 + an 8 or 9 digit national number. A Thai national number never starts with 66 (it starts
  // with 0), so this cannot swallow one.
  else if (d.startsWith('66') && (d.length === 10 || d.length === 11)) intl = d;

  if (intl !== null) {
    if (intl.startsWith('66')) return thai(intl.slice(2).replace(/^0/, ''));
    return foreign(intl);
  }
  if (d.startsWith('0')) return thai(d.slice(1));
  // A mobile number whose leading 0 a spreadsheet dropped - common in imported agency lists.
  if (d.length === 9 && /^[689]/.test(d)) return thai(d);
  if (d.length >= 11) return foreign(d);
  return null; // too short to be a whole number: an extension, a short code, a fragment
}

/**
 * Every number written in one field, as keys, without repeats.
 *
 * Reading an agency's number is not the safe side to fail on: under the one-agency rule, a number
 * we fail to read off agency A can make the same number on agency B look unique. So a part that is
 * not one number is also read as space-separated numbers ("081 234 5678 089 876 5432" is two).
 */
export function phoneKeys(raw: string | null | undefined): string[] {
  if (raw == null) return [];
  const out = new Set<string>();
  for (const part of String(raw).split(SEPARATORS)) {
    const k = phoneKey(part);
    if (k) { out.add(k); continue; }
    let acc = '';
    for (const token of part.trim().split(/\s+/)) {
      acc = acc ? `${acc} ${token}` : token;
      const t = phoneKey(acc);
      if (t) { out.add(t); acc = ''; }
    }
  }
  return [...out];
}

/** Where an agency's number was read from. */
export type AgencyNumberSource =
  | 'agency_phone'            // agencies.phone
  | 'agency_whatsapp'         // agencies.whatsapp
  | 'staff_phone'             // agency_staff.phone, current staff
  | 'deal_agent_phone'        // bookings.agent_phone (the agency salesperson on a live deal)
  | 'holding_agent_phone'     // holding_units.agent_phone
  | 'promotion_contact_phone'; // agency_promotions.contact_phone (the agency's contact on the offer)

/** The agency's own record: kept even when a former staff member had the same number. */
const AGENCY_ROW: ReadonlySet<AgencyNumberSource> = new Set(['agency_phone', 'agency_whatsapp']);

export interface AgencyNumber {
  agencyId: string;
  raw: string | null | undefined;
  source: AgencyNumberSource;
}

export interface AgencyPhoneIndex {
  /** key -> every agency that has it. */
  readonly owners: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * key -> its agencies, for a number the rule refuses to decide on: more than one agency has it
   * and not exactly one of them is active. The Call Log's shared-numbers list is these.
   */
  readonly contested: ReadonlyMap<string, ReadonlySet<string>>;
  /** The one agency the number decides on (see buildAgencyPhoneIndex), or null. */
  match(raw: string | null | undefined): string | null;
  /** How many agencies have this number (0 when it is not a whole number). */
  ownerCount(raw: string | null | undefined): number;
}

/**
 * Build the number -> agency index.
 *
 *  - `numbers`      every number an agency record holds (see AgencyNumberSource)
 *  - `formerStaff`  numbers of staff who have LEFT an agency. A deal or offer may still carry such a
 *                   number as a snapshot; the person no longer speaks for that agency, so it is not
 *                   the agency's number - unless the agency's own row lists it.
 *  - `ourNumbers`   numbers that are ours (employees, our devices). Never an agency's number.
 *  - `inactive`     ids of agencies whose status is `inactive`.
 *
 * A number on ONE agency decides on it. A number on several decides on the one ACTIVE agency among
 * them, if there is exactly one (owner, 2026-11-28): 44 of the 89 shared numbers were an active
 * agency beside a closed copy of it - 40 of the closed ones made by one import on 21 Jul 2026 - and
 * 79 calls were waiting on them. Two active agencies, or none, still decide on nobody.
 */
export function buildAgencyPhoneIndex(input: {
  numbers: readonly AgencyNumber[];
  formerStaff?: readonly { agencyId: string; raw: string | null | undefined }[];
  ourNumbers?: readonly (string | null | undefined)[];
  inactive?: Iterable<string>;
}): AgencyPhoneIndex {
  const closed = new Set(input.inactive ?? []);
  const ours = new Set((input.ourNumbers ?? []).flatMap((n) => phoneKeys(n)));
  const left = new Set((input.formerStaff ?? []).flatMap((s) => phoneKeys(s.raw).map((k) => `${s.agencyId} ${k}`)));
  const owners = new Map<string, Set<string>>();
  for (const n of input.numbers) {
    if (!n.agencyId) continue;
    for (const k of phoneKeys(n.raw)) {
      if (ours.has(k)) continue;
      if (!AGENCY_ROW.has(n.source) && left.has(`${n.agencyId} ${k}`)) continue;
      let set = owners.get(k);
      if (!set) owners.set(k, (set = new Set()));
      set.add(n.agencyId);
    }
  }
  const decide = (set: ReadonlySet<string> | undefined): string | null => {
    if (!set || !set.size) return null;
    if (set.size === 1) return [...set][0];
    const open = [...set].filter((id) => !closed.has(id));
    return open.length === 1 ? open[0] : null;
  };
  const contested = new Map<string, Set<string>>();
  for (const [k, set] of owners) if (set.size > 1 && !decide(set)) contested.set(k, set);
  return {
    owners,
    contested,
    match(raw) {
      const k = phoneKey(raw);
      return k ? decide(owners.get(k)) : null;
    },
    ownerCount(raw) {
      const k = phoneKey(raw);
      return k ? owners.get(k)?.size ?? 0 : 0;
    },
  };
}

type CallNumbers = { direction?: string | null; fromNumber?: string | null; toNumber?: string | null };

/** The number on the far end of the call: the caller of an inbound call, the callee of an outbound one. */
export const otherPartyNumber = (c: CallNumbers): string | null =>
  (c.direction === 'inbound' ? c.fromNumber : c.toNumber) ?? null;

/** Our end of the call: one of our devices (SureMDM) - never an agency's number. */
export const ourSideNumber = (c: CallNumbers): string | null =>
  (c.direction === 'inbound' ? c.toNumber : c.fromNumber) ?? null;

/** The agency a call was with, by the rule above, or null. */
export function matchCallToAgency(index: AgencyPhoneIndex | null, c: CallNumbers): string | null {
  if (!index) return null;
  return index.match(otherPartyNumber(c));
}

/**
 * A call that actually connected: status `completed` and not a zero-second call. The phone logs an
 * unanswered outgoing call as "completed" with 0 seconds (Android's call log), and a manual entry
 * may have no duration at all - that one is the seller's own record and is kept. The explicit
 * `durationSec: null` branch is deliberate: SQL's `<> 0` is not true for NULL.
 */
export function connectedCallWhere(): Prisma.CallHistoryWhereInput {
  return { status: 'completed', OR: [{ durationSec: null }, { durationSec: { not: 0 } }] };
}
