/**
 * What an onboarding's Section 1 shows beside each Agency Profile item (owner, 2026-12-28: "we can see
 * their data here also and add or edit it"). Which items there are, and whether each is done, still come
 * from the API (onboarding-catalogue.ts `buildMandatory`, on agency-profile.util.ts
 * `missingAgencyProfile`); this only reads the value the agency record holds for an item, from the
 * agency the onboarding detail already returns. `null` = nothing recorded.
 */

const OFFICE_TYPE_LABEL: Record<string, string> = {
  physical_office: 'Physical Office', booth: 'Booth', non_physical: 'Non-Physical Office',
};
const RELATIONSHIP_LABEL: Record<string, string> = { have: 'Have', no_have: 'Does not have' };
/** The relationship details, in the Add Agency form's order. */
const SOCIAL: [key: string, label: string][] = [
  ['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['linkedin', 'LinkedIn'], ['otherSocial', 'Other'],
];

const text = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s : null;
};
const count = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

export function profileValue(
  key: string,
  a: Record<string, unknown>,
  formatDate: (iso: string) => string = (iso) => iso.slice(0, 10),
): string | null {
  switch (key) {
    case 'profile_name': return text(a.name);
    case 'profile_owner': return text(a.ownerName);
    case 'profile_phone': return text(a.phone);
    case 'profile_email': return text(a.email);
    case 'profile_office_type': return OFFICE_TYPE_LABEL[String(a.officeType ?? '')] ?? null;
    case 'profile_province': return text(a.province);
    case 'profile_zone': return text(a.zone);
    case 'profile_photos': {
      const n = Array.isArray(a.photos) ? a.photos.length : 0;
      return n ? `${n} ${n === 1 ? 'photo' : 'photos'}` : null;
    }
    case 'profile_sales_agents': return count(a.numSalesAgents);
    case 'profile_relationship': return RELATIONSHIP_LABEL[String(a.existingRelationship ?? '')] ?? null;
    case 'profile_last_sale_date': {
      const d = text(a.lastSaleDate);
      return d ? formatDate(d) : null;
    }
    case 'profile_last_units': return count(a.lastUnitsSold);
    case 'profile_total_units': return count(a.totalUnitsSold);
    case 'profile_address': return text(a.address);
    case 'profile_map':
      return a.latitude !== null && a.latitude !== undefined && a.longitude !== null && a.longitude !== undefined
        ? `${a.latitude}, ${a.longitude}`
        : text(a.locationLink);
    case 'profile_relationship_detail': {
      const got = SOCIAL.filter(([k]) => text(a[k])).map(([k, label]) => `${label}: ${text(a[k])}`);
      return got.length ? got.join(' · ') : null;
    }
    default: return null;
  }
}
