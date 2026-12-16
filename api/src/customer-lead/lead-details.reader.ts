import type { PrismaClient } from '@prisma/client';
import { respondIoHidden } from '../common/feature-flags';
import { placeShown } from '../integrations/zoho/zoho-import.rules';
import {
  contactFallbacksOf, countryHintOf, formPlatformOf, leadAdIdsOf, waIdsOf, type ContactFallback,
} from './lead-details.rules';
import { readStoredPhones } from './customer-phones.store';
import type { StoredPhone } from './customer-phones.rules';

/**
 * The phone, email and country found elsewhere for leads whose own are blank (owner, 2026-12-15:
 * "phone, email and nationality missing" on Lead Registration). The customer page worked these out
 * for one lead; the list needs the same for a page of them, so this is the one place both read them,
 * a fixed number of questions however many leads are asked for. Read-only: nothing is written back
 * to the customer.
 *
 *   contactFallbacks  per lead: the Lead Ads form's, then respond.io's, then WhatsApp's phone / email
 *   countryHints      per lead: the country Zoho or respond.io knows, when no nationality is recorded
 *   phones            per lead: their further numbers (`customer_phones`, owner 2026-12-15 #11), primary
 *                     first. A number stored there is the customer's own, so it is not also "found elsewhere".
 *
 * Each is `null` when it could not be read; the caller then shows the customer's own fields.
 */

export type LeadDetailsDb = Pick<PrismaClient, 'customerRecord' | 'metaLeadEvent' | 'waMessage' | 'respondIoContactLink' | 'customerPhone'>;
export interface LeadGapRow { id: string; phone: string | null; mobile: string | null; email: string | null; nationality: string | null }
export type CountryHint = { country: string; from: string } | null;
export interface LeadGaps {
  contactFallbacks: Map<string, ContactFallback[]> | null;
  countryHints: Map<string, CountryHint> | null;
  phones: Map<string, StoredPhone[]> | null;
}

/** The newest lead forms read for each lead, as the customer page always did. */
const FORMS_PER_LEAD = 20;
const FORMS_MAX = 1000;

type RespondIoContact = { phone: string | null; email: string | null; countryCode: string | null };

const blank = (v: string | null | undefined) => !v?.trim();

export async function readLeadGaps(
  db: LeadDetailsDb,
  leads: LeadGapRow[],
  opts: {
    /** The country Zoho gave each lead, when the caller has read it already (the customer page). */
    zohoCountry?: Map<string, string | null>;
    onError?: (what: string, e: unknown) => void;
  } = {},
): Promise<LeadGaps> {
  const showRespondIo = !respondIoHidden();
  const soft = <T>(what: string, p: Promise<T>) => p.catch((e) => { opts.onError?.(what, e); return null; });
  const need = new Map(leads.map((l) => [l.id, { phone: blank(l.phone) && blank(l.mobile), email: blank(l.email) }]));
  const wantsContact = leads.filter((l) => need.get(l.id)!.phone || need.get(l.id)!.email).map((l) => l.id);
  const wantsCountry = leads.filter((l) => blank(l.nationality)).map((l) => l.id);
  // A row read for exactly one lead is that lead's, whether or not it names it.
  const only = leads.length === 1 ? leads[0].id : null;

  // the respond.io contacts: a phone / email when the customer's are blank, their country when no nationality is
  const respondIoIds = [...new Set([...wantsContact, ...wantsCountry])];
  const respondIo: Promise<Map<string, RespondIoContact[]>> = showRespondIo && respondIoIds.length
    ? Promise.resolve()
      .then(() => db.respondIoContactLink.findMany({
        where: { customerLeadId: { in: respondIoIds } },
        select: { customerLeadId: true, contact: { select: { phone: true, email: true, countryCode: true } } },
      }))
      .then((rows) => groupBy(rows, (r) => r.customerLeadId ?? only, (r) => r.contact))
      .catch(() => new Map<string, RespondIoContact[]>())
    : Promise.resolve(new Map<string, RespondIoContact[]>());

  // the further numbers of every lead asked about (a lead with a Telephone may still have more)
  const phones = readStoredPhones(db, leads.map((l) => l.id), (e) => opts.onError?.('the further numbers', e));

  const [contactFallbacks, countryHints, stored] = await Promise.all([
    soft('the phone and email found elsewhere', (async () => {
      const out = new Map<string, ContactFallback[]>(leads.map((l) => [l.id, []]));
      if (!wantsContact.length) return out;
      const kept = await phones;
      const records = await db.customerRecord.findMany({
        where: { customerLeadId: { in: wantsContact }, kind: { in: ['attribution', 'meta_lead'] } },
        select: { customerLeadId: true, kind: true, data: true },
      });
      const recordsOf = groupBy(records, (r) => r.customerLeadId ?? only, (r) => r);
      const leadOfAd = new Map<string, string>();
      for (const id of wantsContact) for (const ad of leadAdIdsOf(recordsOf.get(id) ?? [])) if (!leadOfAd.has(ad)) leadOfAd.set(ad, id);
      const adIds = [...leadOfAd.keys()];
      const [events, wa, linked] = await Promise.all([
        db.metaLeadEvent.findMany({
          where: { OR: [{ customerLeadId: only ?? { in: wantsContact } }, ...(adIds.length ? [{ leadgenId: { in: adIds } }] : [])] },
          orderBy: { createdAt: 'desc' }, take: Math.min(FORMS_PER_LEAD * wantsContact.length, FORMS_MAX),
          select: { customerLeadId: true, leadgenId: true, answers: true, platform: true },
        }),
        // the newest WhatsApp id of each lead
        db.waMessage.findMany({
          where: { customerLeadId: { in: wantsContact } }, orderBy: [{ customerLeadId: 'asc' }, { sentAt: 'desc' }],
          distinct: ['customerLeadId'], select: { customerLeadId: true, waId: true },
        }),
        respondIo,
      ]);
      const eventsOf = groupBy(
        events,
        (e) => (e.customerLeadId && need.has(e.customerLeadId) ? e.customerLeadId : (e.leadgenId && leadOfAd.get(e.leadgenId)) || only),
        (e) => e,
      );
      const waOf = groupBy(wa, (w) => w.customerLeadId ?? only, (w) => w.waId);
      for (const id of wantsContact) {
        const recs = recordsOf.get(id) ?? [];
        const platform = formPlatformOf(recs);
        out.set(id, contactFallbacksOf({
          need: need.get(id)!,
          forms: [
            ...(eventsOf.get(id) ?? []).slice(0, FORMS_PER_LEAD).map((e) => ({ answers: e.answers, platform: e.platform })),
            ...recs.filter((r) => r.kind === 'meta_lead').map((r) => ({ answers: (r.data as Record<string, unknown> | null)?.answers, platform })),
          ],
          respondIo: linked.get(id) ?? [],
          waIds: [...waIdsOf(recs), ...(waOf.get(id) ?? []).filter((w): w is string => !!w)],
          known: (kept?.get(id) ?? []).map((p) => p.number),
        }));
      }
      return out;
    })()),
    soft('the country', (async () => {
      const out = new Map<string, CountryHint>(leads.map((l) => [l.id, null]));
      if (!wantsCountry.length) return out;
      const zoho = opts.zohoCountry ?? await zohoCountries(db, wantsCountry, only);
      const linked = await respondIo;
      for (const id of wantsCountry) {
        out.set(id, countryHintOf({
          nationality: null, zohoCountry: zoho.get(id) ?? null, respondIoCountryCodes: (linked.get(id) ?? []).map((c) => c.countryCode),
        }));
      }
      return out;
    })()),
    phones,
  ]);
  return { contactFallbacks, countryHints, phones: stored };
}

/** The country each lead's Zoho record gave (city and country of one record, never mixed: placeShown). */
async function zohoCountries(db: LeadDetailsDb, ids: string[], only: string | null): Promise<Map<string, string | null>> {
  const rows = await db.customerRecord.findMany({
    where: { customerLeadId: { in: ids }, kind: { in: ['zoho_place', 'zoho_link'] } },
    select: { customerLeadId: true, kind: true, data: true }, orderBy: { createdAt: 'asc' },
  });
  const out = new Map<string, string | null>();
  for (const [id, recs] of groupBy(rows, (r) => r.customerLeadId ?? only, (r) => r)) out.set(id, placeShown(recs)?.country ?? null);
  return out;
}

function groupBy<T, V>(rows: T[], key: (r: T) => string | null | undefined, value: (r: T) => V): Map<string, V[]> {
  const out = new Map<string, V[]>();
  for (const r of rows) {
    const k = key(r);
    if (!k) continue;
    out.set(k, [...(out.get(k) ?? []), value(r)]);
  }
  return out;
}
