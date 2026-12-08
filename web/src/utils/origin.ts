/**
 * Where a customer came FROM — the system that brought it in (owner, 2026-11-27). The same keys
 * and rules as the server's api/src/customer-lead/origin.rules.ts, which the list filters with.
 *
 * Not the channel ("Online · Facebook") and not the free-text source: a Zoho lead that began as a
 * Facebook ad came FROM Zoho.
 */
export const ORIGINS = [
  { key: 'zoho', label: 'Zoho' },
  { key: 'fb_lead_ads', label: 'Facebook Lead Ads' },
  { key: 'ig_lead_ads', label: 'Instagram Lead Ads' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'fb_message', label: 'Facebook message' },
  { key: 'ig_message', label: 'Instagram message' },
  { key: 'venio', label: 'Venio' },
  { key: 'excel', label: 'Excel import' },
  { key: 'mango', label: 'Mango sales report' },
  { key: 'created', label: 'Created in Agency Care' },
] as const;
export type OriginKey = (typeof ORIGINS)[number]['key'];
export const ORIGIN_LABEL = Object.fromEntries(ORIGINS.map((o) => [o.key, o.label])) as Record<OriginKey, string>;

export function originOf(dataSource: string | null | undefined, onlineChannel: string | null | undefined): OriginKey {
  switch (dataSource) {
    case 'zoho_import': return 'zoho';
    case 'meta_lead_ads': return onlineChannel === 'instagram' ? 'ig_lead_ads' : 'fb_lead_ads';
    case 'meta_whatsapp': return 'whatsapp';
    case 'meta_message': return onlineChannel === 'instagram' ? 'ig_message' : 'fb_message';
    case 'venio_import': return 'venio';
    case 'excel_import': return 'excel';
    case 'mango_sales_report': return 'mango';
    default: return 'created';
  }
}
