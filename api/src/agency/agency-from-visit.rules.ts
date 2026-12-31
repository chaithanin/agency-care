/**
 * A new agency, made from Add information's "New Agency" (owner, 2026-12-29, a phone screenshot of the
 * form): "When adding new agency need add their phone number. And agent name and phone option to add
 * company certificate and social media links or website links when adding new agency from here its
 * will be added to our list of new agencies and onboarding process pipeline and others".
 *
 * Asked how, the owner chose "Create now, rest in onboarding": the agency is made at once from what was
 * typed - it is on the Agencies list as a new agency and in the onboarding pipeline - and the rest of its
 * details (email, owner, office, address, photos), which the full Add Agency form requires up front, are
 * asked for in its onboarding. Before this, "New Agency" kept only the typed name on the visit.
 *
 * Pure rules: what is asked, how it is read, and when it is the same agency as one already on the list.
 */

/** The links that may be given, each an existing column of `agencies`. */
export const NEW_AGENCY_LINKS = ['website', 'facebook', 'instagram', 'tiktok', 'lineOa', 'otherSocial'] as const;
export type NewAgencyLink = (typeof NEW_AGENCY_LINKS)[number];

export const LINK_LABEL: Record<NewAgencyLink, string> = {
  website: 'Website', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', lineOa: 'LINE OA', otherSocial: 'Other social media',
};

export interface NewAgencyInput {
  name: string;
  phone: string;
  agentName: string;
  agentPhone: string;
  /** The visit's "Sales person" (a login); empty = whoever saves it. */
  sellerUserId: string | null;
  links: Partial<Record<NewAgencyLink, string>>;
}

export const NAME_MAX = 200;
export const PERSON_MAX = 120;
export const PHONE_MAX = 40;
export const LINK_MAX = 500;
/** Fewer digits than this is not a phone number anyone can call. */
export const PHONE_MIN_DIGITS = 6;

export const phoneDigits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '');

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** A website typed without its https:// gets one, so it opens; anything else is kept as typed (a handle is fine). */
export function websiteOf(v: string): string {
  if (!v) return v;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return v;
  return /^[^\s/]+\.[a-z]{2,}(\/.*)?$/i.test(v) ? `https://${v}` : v;
}

/** What the form sent, read and checked - or what is wrong with it, in the words the form shows. */
export function readNewAgency(body: unknown): { value: NewAgencyInput } | { error: string } {
  const b = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const name = text(b.name).replace(/\s+/g, ' ');
  const phone = text(b.phone);
  const agentName = text(b.agentName).replace(/\s+/g, ' ');
  const agentPhone = text(b.agentPhone);
  if (name.length < 2) return { error: 'Write the new agency\'s name.' };
  if (name.length > NAME_MAX) return { error: `The agency's name can be at most ${NAME_MAX} characters.` };
  if (phoneDigits(phone).length < PHONE_MIN_DIGITS || phone.length > PHONE_MAX) return { error: 'Write the agency\'s phone number.' };
  if (!agentName) return { error: 'Write the agent\'s name.' };
  if (agentName.length > PERSON_MAX) return { error: `The agent's name can be at most ${PERSON_MAX} characters.` };
  if (phoneDigits(agentPhone).length < PHONE_MIN_DIGITS || agentPhone.length > PHONE_MAX) return { error: 'Write the agent\'s phone number.' };
  const links: Partial<Record<NewAgencyLink, string>> = {};
  for (const k of NEW_AGENCY_LINKS) {
    const v = text(b[k]);
    if (!v) continue;
    if (v.length > LINK_MAX) return { error: `${LINK_LABEL[k]} can be at most ${LINK_MAX} characters.` };
    links[k] = k === 'website' ? websiteOf(v) : v;
  }
  const seller = text(b.sellerUserId);
  return { value: { name, phone, agentName, agentPhone, sellerUserId: seller || null, links } };
}

/** The certificate: a PDF or a picture, as the onboarding's own documents are. */
export const CERTIFICATE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;
export const CERTIFICATE_MAX_BYTES = 20 * 1024 * 1024;
export function certificateProblem(file: { mimetype?: string; size?: number } | null | undefined): string | null {
  if (!file) return null;
  if (!(CERTIFICATE_TYPES as readonly string[]).includes(String(file.mimetype ?? '').toLowerCase())) return 'The company certificate must be a PDF or a photo.';
  if ((file.size ?? 0) > CERTIFICATE_MAX_BYTES) return 'The company certificate can be at most 20 MB.';
  return null;
}

/** The onboarding document the certificate goes to (agency-onboarding/onboarding-catalogue.ts). */
export const CERTIFICATE_DOC_KEY = 'company_registration';

/** Same name, spaces and case aside. */
export const sameName = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

/** Same number: the same last nine digits (0812345678 and +66 81 234 5678 are one phone). */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = phoneDigits(a); const y = phoneDigits(b);
  if (x.length < PHONE_MIN_DIGITS || y.length < PHONE_MIN_DIGITS) return false;
  const n = Math.min(9, x.length, y.length);
  return x.slice(-n) === y.slice(-n);
}

/** The last digits a stored phone is looked up by (the database keeps phones as typed). */
export const phoneKey = (phone: string) => phoneDigits(phone).slice(-7);

/** Which agency on the list it already is, and why - or null when it is new. */
export function alreadyListed(input: Pick<NewAgencyInput, 'name' | 'phone'>, rows: { id: string; name: string; phone: string | null }[]):
  { id: string; name: string; why: 'name' | 'phone' } | null {
  const byName = rows.find((r) => sameName(r.name, input.name));
  if (byName) return { id: byName.id, name: byName.name, why: 'name' };
  const byPhone = rows.find((r) => samePhone(r.phone, input.phone));
  return byPhone ? { id: byPhone.id, name: byPhone.name, why: 'phone' } : null;
}

export const alreadyListedMessage = (hit: { name: string; why: 'name' | 'phone' }) =>
  `${hit.name} is already on our agency list${hit.why === 'phone' ? ' with this phone number' : ''}. ` +
  'Choose "Agency Visits Us" (or the type it was) and pick it there.';

/**
 * Saving a visit against an agency needs the agency's full profile (office-visit.service.ts, "#5").
 * The one exception: the New Agency visit itself, while the agency is still new - it is the visit that
 * brought the agency in, whose profile its onboarding asks for. Any other visit, call or plan for it
 * still needs the profile, as for every agency.
 */
export function introducesNewAgency(visitType: unknown, agency: { isNewAgency?: boolean | null } | null | undefined): boolean {
  return visitType === 'new_agency' && agency?.isNewAgency === true;
}
