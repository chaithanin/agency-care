/**
 * A customer's further numbers (owner, 2026-12-15, #11: "several phone numbers per customer, including
 * WhatsApp"), as `GET /customer-leads/:id` (`phones`) and the Lead Registration list return them
 * (api/src/customer-lead/customer-phones.rules.ts). The customer's own Telephone and Mobile stay where
 * they were; these are one more each. No React here, so the words and links can be tested without a page.
 */

export type PhoneKind = 'mobile' | 'phone' | 'whatsapp' | 'line' | 'other';

export interface CustomerPhone {
  id: string;
  /** as typed, or as Zoho / WhatsApp wrote it */
  number: string;
  /** `+` and the digits with the country code: what calls and WhatsApp links use */
  normalized: string;
  kind: PhoneKind | string;
  label: string | null;
  isPrimary: boolean;
  source: string;
  createdAt?: string | null;
}

export const PHONE_KINDS: { value: PhoneKind; label: string }[] = [
  { value: 'mobile', label: 'Mobile' },
  { value: 'phone', label: 'Telephone' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'line', label: 'LINE' },
  { value: 'other', label: 'Other' },
];

const SOURCE: Record<string, string> = {
  manual: 'added by hand', zoho: 'from Zoho', facebook_form: 'from the Facebook lead form', whatsapp: 'from WhatsApp', import: 'from an import',
};

export const kindLabel = (kind: string) => PHONE_KINDS.find((k) => k.value === kind)?.label ?? 'Other';
export const sourceText = (source: string) => SOURCE[source] ?? '';

/** "WhatsApp · Work · primary": what the number is, under it. */
export function phoneCaption(p: Pick<CustomerPhone, 'kind' | 'label' | 'isPrimary'>): string {
  return [kindLabel(p.kind), p.label?.trim() || null, p.isPrimary ? 'primary' : null].filter(Boolean).join(' · ');
}

/** Calls the number, with its country code. */
export const telHref = (p: Pick<CustomerPhone, 'number' | 'normalized'>) => `tel:${p.normalized || p.number.replace(/[^\d+]/g, '')}`;

/** Opens a WhatsApp chat with the number (wa.me takes the digits with the country code), or null. */
export function waHref(p: Pick<CustomerPhone, 'normalized'>): string | null {
  const digits = (p.normalized ?? '').replace(/\D/g, '');
  return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}

/** A WhatsApp link is offered for a WhatsApp number and for a mobile; a landline, LINE or other has none. */
export const offersWhatsApp = (p: Pick<CustomerPhone, 'kind'>) => p.kind === 'whatsapp' || p.kind === 'mobile';

/** "+66 81 234 5678 (WhatsApp, Work); …": the export's column. */
export function phonesText(phones: CustomerPhone[] | null | undefined): string {
  return (phones ?? []).map((p) => `${p.number} (${[kindLabel(p.kind), p.label?.trim() || null].filter(Boolean).join(', ')})`).join('; ');
}
