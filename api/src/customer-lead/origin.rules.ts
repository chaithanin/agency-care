import type { Prisma } from '@prisma/client';

/**
 * Where a customer came FROM — the system that brought it in (owner, 2026-11-27: "how do we know
 * whether a customer came from Zoho, Facebook or elsewhere?"). Read from `dataSource`, which every
 * importer already stamps, and `onlineChannel` (Lead Ads tell Facebook from Instagram). No I/O.
 *
 * Not the same as `source` (the free text a person or Zoho typed, e.g. "FB : Lumina") or the
 * channel ("Online · Facebook"): a Zoho lead that began as a Facebook ad is "Zoho" here, because
 * Zoho is where Agency Care got it from.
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

/** The dataSource values an importer writes. Anything else (or none) was created in Agency Care. */
const IMPORTED = ['zoho_import', 'meta_lead_ads', 'meta_whatsapp', 'meta_message', 'venio_import', 'excel_import', 'mango_sales_report'];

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

/** The customer-list condition for a set of origins; null when none of the keys is known. */
export function originWhere(keys: string[]): Prisma.CustomerLeadWhereInput | null {
  const or: Prisma.CustomerLeadWhereInput[] = [];
  for (const k of new Set(keys)) {
    switch (k) {
      case 'zoho': or.push({ dataSource: 'zoho_import' }); break;
      // `NOT channel = instagram` would also drop rows with NO channel (SQL null), so null is named
      case 'fb_lead_ads': or.push({ dataSource: 'meta_lead_ads', OR: [{ onlineChannel: null }, { onlineChannel: { not: 'instagram' } }] }); break;
      case 'ig_lead_ads': or.push({ dataSource: 'meta_lead_ads', onlineChannel: 'instagram' }); break;
      case 'whatsapp': or.push({ dataSource: 'meta_whatsapp' }); break;
      case 'fb_message': or.push({ dataSource: 'meta_message', OR: [{ onlineChannel: null }, { onlineChannel: { not: 'instagram' } }] }); break;
      case 'ig_message': or.push({ dataSource: 'meta_message', onlineChannel: 'instagram' }); break;
      case 'venio': or.push({ dataSource: 'venio_import' }); break;
      case 'excel': or.push({ dataSource: 'excel_import' }); break;
      case 'mango': or.push({ dataSource: 'mango_sales_report' }); break;
      case 'created': or.push({ OR: [{ dataSource: null }, { dataSource: { notIn: IMPORTED } }] }); break;
      default: break;
    }
  }
  return or.length ? { OR: or } : null;
}
