/**
 * What a record on a customer's page says about itself (owner, 2026-12-26: "in every activities
 * everywhere ... we need to show what is the activities data information key in ... and activities
 * descriptions ... its coming to the system from which page"; the Home feed went first, on the rules
 * in home/feed-facts.rules.ts, and this is the customer's page on the same rules).
 *
 *   from    where it came from when it was NOT keyed in on this page: respond.io (its account, or a
 *           text that starts "From respond.io"), a deal's follow-up report on the Leads board, an
 *           import. Null when it was written here: the page says where.
 *   text    a General Note's words: what was typed in its box, else the Details an outside writer
 *           sent, without its empty fields ("Buyer type: null."). The General Note tab listed only
 *           typed notes, so a note sent with Details, outcome and dates was counted and never shown.
 *   facts   a General Note's other fields: date, duration, outcome, interest, next step, follow-up.
 *
 * No database here, so a test can load it directly.
 */
import { noteFacts, recordOrigin, withoutEmptyFields, type FeedFact } from '../home/feed-facts.rules';
import { REPORT_KEY } from '../deals/online-follow-up.rules';

export interface RecordDetails { from: string | null; text?: string; facts?: FeedFact[] }

const words = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function recordDetails(kind: string, data: unknown, createdByName: string | null | undefined, respondIo = true): RecordDetails {
  const d = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  const typed = words(d.note);
  const sent = words(d.description);
  const from = recordOrigin({ followUpReport: d[REPORT_KEY], imported: d.imported }, { actor: createdByName, text: typed || sent, respondIo });
  if (kind !== 'conversation') return { from };
  // what somebody typed is kept as typed; only what an outside writer sent loses its empty fields
  const text = typed || withoutEmptyFields(sent);
  const facts = noteFacts(d);
  return { from, text, ...(facts.length ? { facts } : {}) };
}
