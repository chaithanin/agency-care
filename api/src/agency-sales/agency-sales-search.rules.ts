import { displayAgentName, type Linker } from './agency-sales.rules';
import { linkAgents, matchesSearch } from './sales-commission.rules';

/**
 * The Agency Sales search (owner, 15 Dec #42: "search by seller or agency"; the tiles should follow
 * the search). It used to be done in the page over the agency lines, by name and code only, while
 * the tiles kept counting every agency.
 *
 * It is a search of BOOKINGS, so the tiles, the lines and a line's own bookings are all the same
 * found rows. A booking is found by
 *  - its agency: Mango's agent name or code, or the register agency it is linked to (name, code);
 *  - its seller: Mango's sale staff on the booking, or a seller assigned to the linked agency.
 * Every word must appear (`matchesSearch`, the rule of the app's search boxes).
 */
export const AGENCY_SALES_SEARCH_BASIS =
  "Finds bookings by agency (Mango's agent name or code, or the linked Agency Care agency's name or code) or by seller " +
  "(Mango's sales staff on the booking, or a seller assigned to the linked agency). The figures count only the bookings found.";

export type SearchableSale = { agentCode: string | null; agentName: string | null; bookDate: string; saleStaff: string | null };

export const searchWords = (q: string | null | undefined) => String(q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);

/** The register agencies these bookings link to - whose assigned sellers the search also reads. */
export function linkedAgencyIds(rows: SearchableSale[], link: Linker): string[] {
  const out = new Set<string>();
  for (const l of linkAgents(rows, link).values()) if (l.status === 'linked') out.add(l.agency.id);
  return [...out];
}

/**
 * Which of `rows` the search finds. The link of an agent is read from all of `rows` (its name on
 * its latest booking, as its line shows it), so a booking is matched against the agency its line
 * names. `sellersOf` is each register agency's assigned sellers' names.
 */
export function salesFound<R extends SearchableSale>(rows: R[], q: string | null | undefined, link: Linker, sellersOf: Map<string, string[]>): R[] {
  if (!searchWords(q).length) return rows;
  const links = linkAgents(rows, link);
  return rows.filter((r) => {
    const l = links.get(r.agentCode?.trim() || '');
    const a = l?.status === 'linked' ? l.agency : null;
    return matchesSearch([
      r.agentCode, displayAgentName(r.agentName), a?.code, a?.name, r.saleStaff, ...(a ? sellersOf.get(a.id) ?? [] : []),
    ], q ?? undefined);
  });
}
