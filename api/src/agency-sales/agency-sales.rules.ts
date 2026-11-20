/**
 * Agency Sales - which agencies sold for us, when, and how many units (owner, 2026-11-20).
 *
 * The figures come from the Mango sales report the owner uploads, one project per file. This is a
 * THIRD "units sold" in the app, and each answers a different question - so each says which it is:
 *
 *  - here: every booking row Mango records for the agency, as uploaded (this file);
 *  - `SOLD_UNITS_DEFINITION` (agency/sold-units.rules.ts): won deals in Agency Care's own pipeline;
 *  - `Agency.totalUnitsSold`: counted by the Booking webhook as rooms change status.
 *
 * Nothing here writes to an Agency row. The upload is read-only towards the register.
 *
 * Owner decisions, 2026-11-20:
 *  - EVERY row counts, cancelled and moved ones included. The cancel status is still shown, and
 *    counted beside the total, so a reader can see how much of the figure was cancelled later.
 *  - The sale date is the Book Date.
 *  - Managers and admins only: the rows carry prices, payments and customer names.
 */

export const AGENCY_SALES_DEFINITION =
  'Every booking in the Mango sales report counts, including bookings later cancelled or moved to another unit (owner, 2026-11-20). '
  + 'A booking of two adjoining rooms (e.g. 408-409) counts as 2 units. '
  + 'Dated by Book Date. Each project shows its most recent upload.';

/** The line for rows Mango holds with no agent at all. They are counted, never dropped. */
export const NO_AGENT_KEY = '';
export const NO_AGENT_LABEL = 'No agency in Mango';

/** Mango appends " (Agency)" to every agent name. */
export function displayAgentName(name: string | null | undefined): string {
  return String(name ?? '').replace(/\s*\(Agency\)\s*$/i, '').trim();
}

/**
 * A name reduced to what identifies it, for matching Mango's agent to the agency register.
 *
 * Mango's codes (AG24000051, IM20241394) are not stored anywhere in Agency Care - the register's
 * codes are Venio's (C001490) - so the NAME is the only link. Measured on 2026-11-20: 130 of 164
 * names match exactly one agency this way. Company suffixes, punctuation, case and "&"/"and" are
 * the differences seen between the two systems' spellings.
 */
export function nameKey(name: string | null | undefined): string {
  return displayAgentName(name)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(co|ltd|limited|company|l\.l\.c|llc|pvt|inc|incorporated)\b\.?/g, ' ')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export type RegisterAgency = { id: string; code: string; name: string };
export type AgencyLink =
  /** `manual`: a manager picked the agency by hand (agency_sale_links); otherwise matched by name. */
  | { status: 'linked'; agency: RegisterAgency; manual?: boolean }
  | { status: 'ambiguous'; count: number }
  | { status: 'not_found' };

export type Linker = (name: string | null | undefined, agentCode?: string | null) => AgencyLink;

/**
 * Which register agency a Mango agent is.
 *
 * A link a manager made by hand wins, keyed by Mango's agent code (owner, 2026-11-20: "link the
 * names that are not found by hand"). Otherwise only an UNAMBIGUOUS name match links: where two
 * register rows share the name (the register has duplicates), picking one would credit the sales
 * to whichever came first, so it says so instead.
 */
export function linkerFor(register: RegisterAgency[], manual: Map<string, RegisterAgency> = new Map()): Linker {
  const byKey = new Map<string, RegisterAgency[]>();
  for (const a of register) {
    const k = nameKey(a.name);
    if (!k) continue;
    const list = byKey.get(k) ?? [];
    list.push(a);
    byKey.set(k, list);
  }
  return (name, agentCode) => {
    const byHand = agentCode ? manual.get(agentCode) : undefined;
    if (byHand) return { status: 'linked', agency: byHand, manual: true };
    const k = nameKey(name);
    const hits = k ? byKey.get(k) ?? [] : [];
    if (hits.length === 1) return { status: 'linked', agency: hits[0] };
    if (hits.length > 1) return { status: 'ambiguous', count: hits.length };
    return { status: 'not_found' };
  };
}

export type SaleForSummary = {
  agentCode: string | null;
  agentName: string | null;
  project: string;
  units: number;
  bookDate: string; // yyyy-mm-dd
  priceSatang: number;
  cancelStatus: string | null;
};

export type AgencySalesLine = {
  /** Mango's agent code; '' for rows with no agent. The key for "show this agency's rows". */
  agentCode: string;
  name: string;
  link: AgencyLink | null;
  projects: string[];
  units: number;
  bookings: number;
  /** Included in `units` and `bookings` (owner: every row counts). Shown so it is not hidden. */
  cancelled: number;
  firstSale: string;
  lastSale: string;
  valueSatang: number;
};

export type AgencySalesTotals = { agencies: number; units: number; bookings: number; cancelled: number; valueSatang: number };

/**
 * One line per Mango agent. Grouped by CODE, not name: Mango's own spellings of one agent vary
 * ("BU DDA Real Estate Co., Ltd." and "...Co.,Ltd"), and the code is what Mango keys it by. The
 * line shows the name on the most recent booking.
 *
 * The totals are summed from every row passed in, not from the lines - nothing is capped here, but
 * keeping the two independent means a dropped line could not go unnoticed.
 */
export function summarise(rows: SaleForSummary[], link?: Linker): { lines: AgencySalesLine[]; totals: AgencySalesTotals } {
  const by = new Map<string, AgencySalesLine & { nameDate: string }>();
  for (const r of rows) {
    const key = r.agentCode?.trim() || NO_AGENT_KEY;
    let l = by.get(key);
    if (!l) {
      l = { agentCode: key, name: '', link: null, projects: [], units: 0, bookings: 0, cancelled: 0, firstSale: r.bookDate, lastSale: r.bookDate, valueSatang: 0, nameDate: '' };
      by.set(key, l);
    }
    l.units += r.units;
    l.bookings += 1;
    if (r.cancelStatus) l.cancelled += 1;
    l.valueSatang += r.priceSatang;
    if (r.bookDate < l.firstSale) l.firstSale = r.bookDate;
    if (r.bookDate > l.lastSale) l.lastSale = r.bookDate;
    if (!l.projects.includes(r.project)) l.projects.push(r.project);
    if (r.agentName && r.bookDate >= l.nameDate) { l.name = displayAgentName(r.agentName); l.nameDate = r.bookDate; }
  }
  const lines = [...by.values()].map(({ nameDate: _n, ...l }) => ({
    ...l,
    name: l.agentCode === NO_AGENT_KEY ? NO_AGENT_LABEL : l.name || l.agentCode,
    link: l.agentCode === NO_AGENT_KEY || !link ? null : link(l.name, l.agentCode),
    projects: [...l.projects].sort(),
  }));
  lines.sort((a, b) => b.units - a.units || b.lastSale.localeCompare(a.lastSale) || a.name.localeCompare(b.name));
  const totals: AgencySalesTotals = {
    agencies: lines.filter((l) => l.agentCode !== NO_AGENT_KEY).length,
    units: rows.reduce((s, r) => s + r.units, 0),
    bookings: rows.length,
    cancelled: rows.filter((r) => r.cancelStatus).length,
    valueSatang: rows.reduce((s, r) => s + r.priceSatang, 0),
  };
  return { lines, totals };
}

/**
 * A customer's name reduced to what identifies them, for finding one customer's bookings and for
 * matching them to Agency Care's customer list. Mango writes a title glued to the name
 * ("Mr.Sergey Madatov", "Ms.Margarita Muraveva"); Agency Care usually does not.
 */
export function customerKey(name: string | null | undefined): string {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    // Longest first, and only with a dot or a space after it: "Mrs." is not "Mr" + "s.", and
    // "Mrinal" is a name, not "Mr" + "inal".
    .replace(/^(mister|madam|miss|mrs|mr|ms|dr|khun)(\.\s*|\s+)/, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export type RegisterFigures = {
  totalUnitsSold: number | null;
  lastSaleDate: string | null; // yyyy-mm-dd
  sellsOurProjects: boolean | null;
  mainProjects: string[];
};
export type MangoFigures = { units: number; lastSale: string; projects: string[] };

/**
 * What the Mango report changes on one agency's register row (owner, 2026-11-20: "update the data
 * that can be linked").
 *
 * It only ever RAISES. The register's figures come from three other writers - the Booking webhook,
 * the CTN feed and hand edits - and the Mango uploads do not cover every project yet (Marina Golden
 * Bay Victoria is missing). Setting the total to Mango's count would lower an agency that sold at
 * Marina; so units and the last sale date move only forward, the projects only gain, and "sells our
 * projects" only turns on. Measured before this was written: of 66 linked agencies with a total,
 * 14 equalled Mango's count, most were below it, and some were above it.
 *
 * Returns the fields to write, or null when the register already says as much as Mango does.
 */
export function registerChange(cur: RegisterFigures, mango: MangoFigures): Partial<RegisterFigures> | null {
  const out: Partial<RegisterFigures> = {};
  if (mango.units > (cur.totalUnitsSold ?? 0)) out.totalUnitsSold = mango.units;
  if (mango.lastSale && (!cur.lastSaleDate || mango.lastSale > cur.lastSaleDate)) out.lastSaleDate = mango.lastSale;
  if (mango.units > 0 && cur.sellsOurProjects !== true) out.sellsOurProjects = true;
  const missing = mango.projects.filter((p) => !cur.mainProjects.includes(p));
  if (missing.length) out.mainProjects = [...cur.mainProjects, ...missing];
  return Object.keys(out).length ? out : null;
}
