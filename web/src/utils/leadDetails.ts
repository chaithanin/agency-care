import { formatDateTime } from './format';

/**
 * The customer page's view of what `GET /customer-leads/:id` adds beyond the customer's own fields
 * (Nina, 2026-12-12; api/src/customer-lead/customer-lead.service.ts detailsBeyondTheRow), and the
 * Office Visit prefill shared by the customer page, the Lead Registration list and the new-lead form.
 * No React here, so the words can be tested without a page.
 */

/** A phone or email found elsewhere when the customer's own is blank; `from` says where ("Facebook lead form"). */
export interface ContactFallback { kind: 'phone' | 'email'; value: string; from: string }
export interface LastContact { at: string; how: string; by: string | null }
export interface CountryHint { country: string; from: string }

interface LeadExtras {
  phone?: string | null; mobile?: string | null; email?: string | null; dataSource?: string | null;
  lastContactedAt?: string | null;
  /** null when it could not be read; absent from an older server. */
  contactFallbacks?: ContactFallback[] | null;
  lastContact?: LastContact | null;
}

const blank = (v?: string | null) => !v || !v.trim();

/** The phones (when Telephone and Mobile are both blank) or the email (when Email is) found elsewhere. */
export function fallbacksFor(c: LeadExtras, kind: 'phone' | 'email'): ContactFallback[] {
  const own = kind === 'phone' ? !blank(c.phone) || !blank(c.mobile) : !blank(c.email);
  return own ? [] : (c.contactFallbacks ?? []).filter((f) => f.kind === kind);
}

/**
 * A Zoho lead with no phone, mobile or email, and none found anywhere else: the page says Zoho sent
 * none, so nobody thinks they were lost here. Not said when the search could not be made.
 */
export function zohoSentNothing(c: LeadExtras): boolean {
  return c.dataSource === 'zoho_import' && blank(c.phone) && blank(c.mobile) && blank(c.email)
    && Array.isArray(c.contactFallbacks) && c.contactFallbacks.length === 0;
}

/** "from Facebook lead form" — the caption under a value that is not the customer's own. */
export const fromCaption = (from: string) => `from ${from}`;

/**
 * Last Contacted: the newest contact of any kind (a WhatsApp reply, a call, a visit, a note of a
 * contact), or the customer's own stamp when that is later or nothing else could be read.
 */
export function lastContactedOf(c: LeadExtras): { at: string; how: string | null; by: string | null } | null {
  const entry = c.lastContact ?? null;
  const stamp = c.lastContactedAt ?? null;
  if (entry && (!stamp || new Date(entry.at).getTime() >= new Date(stamp).getTime())) return { at: entry.at, how: entry.how, by: entry.by };
  return stamp ? { at: stamp, how: null, by: null } : null;
}

/** "12 Dec 2026, 09:14 · WhatsApp · Osman". */
export function lastContactedText(l: ReturnType<typeof lastContactedOf>): string {
  if (!l) return '—';
  return [formatDateTime(l.at), l.how, l.by].filter(Boolean).join(' · ');
}

/** "— (country: Thailand)": a country somebody else knows, never shown as the nationality. */
export const countryHintText = (h: CountryHint) => `— (country: ${h.country})`;

/** The Office Visit form's prefill (components/OfficeVisitDialog.tsx `OfficeVisitPrefill`). */
export interface VisitPrefill {
  leadId?: string; customerName?: string; customerPhone?: string;
  agencyId?: string; agencyName?: string; agencyCode?: string;
  sales?: { id: string; name: string }[];
  interestedProjects?: string[];
  leadType?: string; onlineChannel?: string;
}

/**
 * "Convert to Office Visit" from a customer as `GET /customer-leads/:id` returns it: the customer,
 * their agency, their sellers (as User ids, which the visit's Sales field takes) and, for an online
 * lead, Visit Type Online with its platform. The customer page's button, the list's "Customer visited
 * the office" and the new-lead form's "The customer is at the office now" all open the form this way.
 */
export function officeVisitPrefillOf(c: {
  id: string; name?: string | null; phone?: string | null; mobile?: string | null;
  agency?: { id: string; name: string; code?: string | null } | null; agencyId?: string | null; agencyName?: string | null;
  interestedProjects?: string[] | null; owners?: { userId: string; name: string | null }[] | null;
  leadType?: string | null; onlineChannel?: string | null;
}): VisitPrefill {
  return {
    leadId: c.id, customerName: c.name ?? undefined, customerPhone: (c.phone || c.mobile) ?? undefined,
    agencyId: c.agency?.id ?? c.agencyId ?? undefined, agencyName: c.agency?.name ?? c.agencyName ?? undefined, agencyCode: c.agency?.code ?? undefined,
    interestedProjects: c.interestedProjects ?? undefined,
    // Carry the lead's assigned Sales (owners resolved to User ids) into the visit
    sales: (c.owners ?? []).map((o) => ({ id: o.userId, name: o.name ?? '' })),
    // Online lead → prefill the visit as Online and carry the contact platform
    leadType: c.leadType ?? undefined, onlineChannel: c.onlineChannel ?? undefined,
  };
}
