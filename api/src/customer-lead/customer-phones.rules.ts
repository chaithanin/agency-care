import { phoneKey, phoneKeys } from '../calling/agency-phone-match.rules';

/**
 * A customer's further numbers (owner, 15 Dec 2026, #11: "several phone numbers per customer,
 * including WhatsApp"). The rules, no I/O: what a number is, what it is matched on, which of the
 * numbers an import brings are kept, and what History says. The table is `customer_phones`
 * (customer-phones.migrations.ts); reading and writing it is customer-phones.store.ts.
 *
 * `customer_leads.phone` and `.mobile` stay the customer's main two. A number here is one more: never
 * one of those two again, and never written back into them.
 */

export const PHONE_KINDS = ['mobile', 'phone', 'whatsapp', 'line', 'other'] as const;
export type PhoneKind = (typeof PHONE_KINDS)[number];
export const PHONE_SOURCES = ['manual', 'zoho', 'facebook_form', 'whatsapp', 'import'] as const;
export type PhoneSource = (typeof PHONE_SOURCES)[number];

export const KIND_LABEL: Record<PhoneKind, string> = { mobile: 'Mobile', phone: 'Telephone', whatsapp: 'WhatsApp', line: 'LINE', other: 'Other' };
export const SOURCE_LABEL: Record<PhoneSource, string> = {
  manual: 'Added by hand', zoho: 'Zoho', facebook_form: 'Facebook lead form', whatsapp: 'WhatsApp', import: 'Import',
};

/** Longest number and label accepted: a number with spaces and an extension, a word or two. */
export const NUMBER_MAX = 40;
export const LABEL_MAX = 40;

export interface StoredPhone {
  id: string; number: string; normalized: string; kind: string; label: string | null;
  isPrimary: boolean; source: string; createdAt?: Date | string | null;
}

/**
 * What a number is matched on: `+` and its digits with the country code, every Thai way of writing
 * one (081-234-5678, +66 81 234 5678, 0066…) as +66 and the national number. The same key the Zoho,
 * WhatsApp, Lead Ads and respond.io matching already use (calling/agency-phone-match.rules.ts), so a
 * number stored here is found by all of them. Null when it is not one whole number.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  return phoneKey(raw);
}

/** Every key of the customer's own Telephone and Mobile (a field can hold two numbers). */
export function ownKeys(own: { phone?: string | null; mobile?: string | null }): Set<string> {
  return new Set([...phoneKeys(own.phone), ...phoneKeys(own.mobile)]);
}

/** "Telephone" or "Mobile" when the number is already one of the customer's own two, else null. */
export function ownFieldOf(own: { phone?: string | null; mobile?: string | null }, normalized: string): 'Telephone' | 'Mobile' | null {
  if (phoneKeys(own.phone).includes(normalized)) return 'Telephone';
  if (phoneKeys(own.mobile).includes(normalized)) return 'Mobile';
  return null;
}

const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

export const NOT_A_NUMBER = 'Enter one whole phone number. A number outside Thailand needs its country code, for example +7 916 123 4567.';

export type PhoneInput = { number: string; normalized: string; kind: PhoneKind; label: string | null; isPrimary: boolean };

/**
 * A number as somebody typed it on the customer page, checked. `partial` (an edit) takes only the
 * fields sent. Returns the clean values, or `error` with what to tell them.
 */
export function readPhoneInput(body: unknown, partial = false): { ok: Partial<PhoneInput> } | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const out: Partial<PhoneInput> = {};
  if (!partial || b.number !== undefined) {
    const number = text(b.number);
    if (!number) return { error: 'Enter the number' };
    if (number.length > NUMBER_MAX) return { error: `A number is at most ${NUMBER_MAX} characters` };
    const normalized = normalizePhone(number);
    if (!normalized) return { error: NOT_A_NUMBER };
    out.number = number;
    out.normalized = normalized;
  }
  if (!partial || b.kind !== undefined) {
    const kind = text(b.kind) || (partial ? '' : 'mobile');
    if (!(PHONE_KINDS as readonly string[]).includes(kind)) return { error: `The kind is one of ${PHONE_KINDS.map((k) => KIND_LABEL[k]).join(', ')}` };
    out.kind = kind as PhoneKind;
  }
  if (!partial || b.label !== undefined) {
    const label = text(b.label);
    if (label.length > LABEL_MAX) return { error: `A label is at most ${LABEL_MAX} characters` };
    out.label = label || null;
  }
  if (!partial || b.isPrimary !== undefined) {
    if (b.isPrimary !== undefined && typeof b.isPrimary !== 'boolean') return { error: 'Primary is yes or no' };
    out.isPrimary = b.isPrimary === true;
  }
  return { ok: out };
}

export interface NumberToKeep { number: string | null | undefined; kind: PhoneKind; label?: string | null }
export interface PhoneRow { number: string; normalized: string; kind: PhoneKind; label: string | null; source: PhoneSource }

/**
 * The numbers an import or a conversation brings that the customer does not have yet: not their
 * Telephone or Mobile, not a number already stored for them, and each once (the first one's kind
 * wins). A value that is not one whole number is left out: a wrong key would join the wrong customer.
 */
export function numbersToKeep(
  own: { phone?: string | null; mobile?: string | null },
  stored: Iterable<string>,
  numbers: NumberToKeep[],
  source: PhoneSource,
): PhoneRow[] {
  const seen = new Set<string>([...ownKeys(own), ...stored]);
  const out: PhoneRow[] = [];
  for (const n of numbers) {
    const number = text(n.number);
    const normalized = number && number.length <= NUMBER_MAX ? normalizePhone(number) : null;
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push({ number, normalized, kind: n.kind, label: text(n.label) || null, source });
  }
  return out;
}

/**
 * The further numbers a list shows beside Telephone and Mobile: not one of those two again (a seller
 * may since have typed a stored number into Telephone; the row stays, deleting nothing).
 */
export function besideOwn<T extends { normalized: string }>(own: { phone?: string | null; mobile?: string | null }, phones: T[]): T[] {
  const mine = ownKeys(own);
  return phones.filter((p) => !mine.has(p.normalized));
}

/** Primary first, then oldest first: the order the customer page and the list show them in. */
export function orderPhones<T extends { isPrimary: boolean; createdAt?: Date | string | null }>(rows: T[]): T[] {
  const t = (v: Date | string | null | undefined) => (v ? new Date(v).getTime() : 0);
  return [...rows].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || t(a.createdAt) - t(b.createdAt));
}

const kindWords = (kind: string) => (kind === 'whatsapp' ? 'WhatsApp' : kind === 'line' ? 'LINE' : kind === 'phone' ? 'telephone' : kind === 'other' ? 'other' : 'mobile');
const article = (w: string) => (/^[aeiou]/i.test(w) ? 'an' : 'a');

/**
 * What History says about a change to the further numbers. The kind only: never the digits and
 * never the label, the way every other edit of a customer keeps their contact details out of
 * History (audit/audit-record.ts).
 */
export function phoneChangeNote(action: 'added' | 'edited' | 'removed' | 'primary', kind: string): string {
  const w = kindWords(kind);
  if (action === 'primary') return `Marked ${article(w)} ${w} number as primary`;
  return `${action === 'added' ? 'Added' : action === 'edited' ? 'Edited' : 'Removed'} ${article(w)} ${w} number`;
}
