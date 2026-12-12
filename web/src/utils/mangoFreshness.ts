import { formatDateTime } from './format';

/**
 * When each company of Mango was last read (api/src/integrations/mango-re/mango-sales.rules.ts
 * `syncFreshness`). Mango's figures are a copy, read five times a day; a page that shows one says how
 * old the copy is, and says it as a warning when a company was missed (2026-12-10: "it shows not up to
 * date information"). One newest time across all companies, as the pages showed before, hid a company
 * whose read had been failing for days behind the three that worked.
 */
export interface MangoFreshness {
  /** The oldest company's last read; null when one was never read. */
  readAt: string | null;
  companies: { maincode: string; readAt: string | null }[];
  /** Never read, or not read for longer than the server's limit (12 hours). */
  stale: string[];
}

/** "Mango read 10 Dec 2026, 13:00", or which company is behind, in words a manager can act on. */
export function mangoReadText(m: MangoFreshness | null | undefined): { text: string; warn: boolean } | null {
  if (!m) return null;
  if (!m.stale.length) return { text: `Mango read ${formatDateTime(m.readAt)}`, warn: false };
  const never = m.companies.filter((c) => !c.readAt).map((c) => c.maincode);
  const late = m.companies.filter((c) => c.readAt && m.stale.includes(c.maincode));
  const oldest = late.map((c) => c.readAt as string).sort()[0];
  const parts = [
    never.length ? `${never.join(', ')} never read` : null,
    late.length ? `${late.map((c) => c.maincode).join(', ')} last read ${formatDateTime(oldest)}` : null,
  ].filter(Boolean);
  return { text: `Not up to date: Mango ${parts.join(' · ')}`, warn: true };
}
