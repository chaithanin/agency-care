/**
 * Commission worked out from the Mango sales report (owner, 2026-12-11: "connect to mango data base
 * see report of comission for agency from there"; and earlier, "commission from the Mango report,
 * day by day").
 *
 * Mango has no commission report and no commission column anywhere - checked, read-only, before this
 * was written. Its "Agency and sales report" is the closest thing, and it is already uploaded on
 * Agency Sales (`agency_sales`). So the owner's decision: work the commission out HERE, as Mango's
 * Price by contract x the agency's commission rate. Nothing below is new as a rule; each step is an
 * existing one, applied to the Mango rows:
 *
 *  - which rows:   the upload each project shows now (AgencySalesService.currentImports);
 *  - cancelled:    a row with a Cancel Status, the test `summarise` counts as cancelled - left out of
 *                  the commission here (a cancelled booking earns nothing) and counted beside it;
 *  - direct sale:  a row with no agent code, the line `summarise` calls "No agency in Mango" -
 *                  counted apart, never given a commission;
 *  - which agency: the module's own link (`linkerFor`): a link made by hand on Agency Sales
 *                  (`agency_sale_links`), else an unambiguous name match - what Agency Sales shows;
 *  - the rate:     `effectiveAgencyRate` (commission/agency-rate.rules), the rule a new deal starts
 *                  from: the agency's contract rate, else the company default for its type; no type,
 *                  no rate ("no guessing", owner 2026-09-24). Judged on the sale's own day (contract
 *                  date, else book date), so an agreement that expired AFTER the sale does not
 *                  change it;
 *  - the amount:   `entryAmount` (commission/commission.rules) - the same rounding a deal's entry
 *                  gets (common/money.ts);
 *  - due date:     `dueDateFrom` (commission/commission-due), a week after the contract date.
 *
 * What it is NOT: the commission payable. Promotions, discounts and other deductions that lower the
 * basis of a deal's own entry are not known to Mango's report and are not taken off. The payable
 * commission per deal stays the entries recorded on each deal.
 */
import { type RateDefaults, type RateSource, effectiveAgencyRate } from '../commission/agency-rate.rules';
import { dueDateFrom } from '../commission/commission-due';
import { entryAmount } from '../commission/commission.rules';
import { sumMoney } from '../common/money';
import { type AgencyLink, type Linker, displayAgentName } from './agency-sales.rules';

/** Management only, the same roles as the Agency Sales controller (prices and customer names). */
export const SALES_COMMISSION_ROLES = ['manager', 'super_admin', 'admin'] as const;

export const SALES_COMMISSION_DEFINITION =
  'Worked out in Agency Care, not read from Mango: Mango has no commission report. '
  + 'Each booking in the Mango sales report: Price by contract × the agency\'s commission rate - its contract rate, '
  + 'or the company default for its type (Company or Freelance). '
  + 'Promotions, discounts and other deductions that lower the basis are not taken off. '
  + 'The commission payable on a deal is still the entries recorded on that deal. '
  + 'Cancelled bookings are left out; bookings with no agent are direct sales, with no commission.';

/** Which of Mango's dates a booking is counted on. Contract date unless asked otherwise. */
export const COUNT_BY = ['contract', 'book', 'transfer'] as const;
export type CountBy = (typeof COUNT_BY)[number];
export const COUNT_BY_LABEL: Record<CountBy, string> = { contract: 'Contract date', book: 'Book date', transfer: 'Transfer date' };

export function readCountBy(v: unknown): CountBy {
  return (COUNT_BY as readonly string[]).includes(String(v ?? '')) ? (v as CountBy) : 'contract';
}

/** The agency filter's values that are not an agency id. */
export const NEEDS_LINK_FILTER = 'needs_link';
export const NO_TYPE_FILTER = 'no_type';
export const DIRECT_FILTER = 'direct';

/** Why a booking through an agent has no commission. */
export type Problem = 'needs_link' | 'name_shared' | 'type_not_set';
export const PROBLEM_LABEL: Record<Problem, string> = {
  needs_link: 'Not linked to an agency',
  name_shared: 'Name shared by several agencies',
  type_not_set: 'Agency type not set',
};

export type SaleRow = {
  id: string;
  rowNo: number;
  project: string;
  building: string | null;
  unit: string;
  units: number;
  agentCode: string | null;
  agentName: string | null;
  customerName: string | null;
  bookDate: string; // yyyy-mm-dd
  contractDate: string | null;
  transferDate: string | null;
  priceSatang: number;
  cancelStatus: string | null;
};

/** What the rate rule needs to know about a register agency. */
export type AgencyFacts = {
  id: string;
  name: string;
  agencyType: string | null;
  commissionRatePct: number | null;
  agreementExpiry: Date | string | null;
};

export type SalesCommissionQuery = { by?: CountBy; from?: string; to?: string; agencyId?: string; q?: string };

export type Tally = { rows: number; units: number; value: number };

export type CommissionRow = {
  id: string;
  rowNo: number;
  project: string;
  building: string | null;
  unit: string;
  units: number;
  customerName: string | null;
  agentCode: string | null;
  /** Mango's name for the agent, without its " (Agency)". */
  agentName: string | null;
  bookDate: string;
  contractDate: string | null;
  transferDate: string | null;
  /** The date it is counted on (the `by` date). */
  day: string;
  price: number;
  direct: boolean;
  agency: { id: string; name: string } | null;
  linkedBy: 'hand' | 'name' | null;
  problem: Problem | null;
  ratePct: number | null;
  rateSource: RateSource | null;
  /** Null when there is no rate: never a guessed zero. */
  commission: number | null;
  /** A week after the contract date; null with no contract date (never guessed from the book date). */
  dueDate: string | null;
};

export type DayTotal = {
  day: string;
  /** Bookings through an agent (direct sales are apart). */
  rows: number;
  units: number;
  value: number;
  commission: number;
  /** Bookings through an agent with no commission: no link, or no agency type. */
  unpriced: number;
  directUnits: number;
  directValue: number;
};

export type AgencyTotal = {
  /** `agency:<id>` for a register agency, `agent:<code>` for a Mango agent with no agency. */
  key: string;
  agencyId: string | null;
  name: string;
  agentCodes: string[];
  linkedBy: 'hand' | 'name' | null;
  problem: Problem | null;
  /** Shared-name count, for "N agencies share this name". */
  sharedBy: number | null;
  /** The rates its bookings were worked out at: one, or two when an agreement expired in between. */
  rates: number[];
  rows: number;
  units: number;
  value: number;
  commission: number;
  unpriced: number;
};

export type SalesCommissionResult = {
  by: CountBy;
  totals: Tally & {
    commission: number;
    /** Bookings with a commission worked out. */
    priced: number;
    needsLink: Tally;
    noRate: Tally;
  };
  direct: Tally;
  cancelled: Tally;
  /** Bookings with no date of the kind counted by (no contract signed yet, not transferred yet). */
  undated: Tally;
  days: DayTotal[];
  agencies: AgencyTotal[];
  rows: CommissionRow[];
  /** The latest counted-by date in scope, ignoring the period: tells an empty month where the data ends. */
  latestDay: string | null;
};

const baht = (satang: number) => satang / 100;
const tally = (): Tally & { satang: number } => ({ rows: 0, units: 0, value: 0, satang: 0 });
const add = (t: Tally & { satang: number }, r: SaleRow) => { t.rows += 1; t.units += r.units; t.satang += r.priceSatang; };
const out = ({ satang, ...t }: Tally & { satang: number }): Tally => ({ ...t, value: baht(satang) });

/** The words of a search, every one of which must appear (the rule of the app's search boxes). */
export function matchesSearch(values: (string | null | undefined)[], q: string | undefined): boolean {
  const words = String(q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = values.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function dateOf(r: SaleRow, by: CountBy): string | null {
  return by === 'book' ? r.bookDate : by === 'transfer' ? r.transferDate : r.contractDate;
}

const isCancelled = (r: SaleRow) => !!r.cancelStatus?.trim();
const agentOf = (r: Pick<SaleRow, 'agentCode'>) => r.agentCode?.trim() || '';

/**
 * Each Mango agent's link to the register, read from its name on its most recent booking - the
 * name `summarise` puts on the agent's line, so this agrees with what Agency Sales shows.
 */
export function linkAgents(rows: Pick<SaleRow, 'agentCode' | 'agentName' | 'bookDate'>[], link: Linker): Map<string, AgencyLink> {
  const latest = new Map<string, { name: string; day: string }>();
  for (const r of rows) {
    const code = agentOf(r);
    if (!code) continue;
    const cur = latest.get(code) ?? { name: '', day: '' };
    if (r.agentName && r.bookDate >= cur.day) { cur.name = displayAgentName(r.agentName); cur.day = r.bookDate; }
    latest.set(code, cur);
  }
  return new Map([...latest].map(([code, v]) => [code, link(v.name, code)]));
}

/** The commission on one booking through an agent, and why there is none when there is none. */
export function priceRow(
  r: SaleRow,
  link: AgencyLink | undefined,
  agencies: Map<string, AgencyFacts>,
  defaults: RateDefaults,
): Pick<CommissionRow, 'agency' | 'linkedBy' | 'problem' | 'ratePct' | 'rateSource' | 'commission' | 'dueDate'> & { sharedBy: number | null } {
  const dueDate = dueDateFrom(r.contractDate);
  if (!link || link.status === 'not_found') {
    return { agency: null, linkedBy: null, problem: 'needs_link', ratePct: null, rateSource: null, commission: null, dueDate, sharedBy: null };
  }
  if (link.status === 'ambiguous') {
    return { agency: null, linkedBy: null, problem: 'name_shared', ratePct: null, rateSource: null, commission: null, dueDate, sharedBy: link.count };
  }
  const facts = agencies.get(link.agency.id);
  const agency = { id: link.agency.id, name: facts?.name ?? link.agency.name };
  const linkedBy = link.manual ? 'hand' : 'name';
  // The rate in force on the sale's own day: an agreement that ran out later does not reach back.
  const rate = effectiveAgencyRate(facts ?? { agencyType: null, commissionRatePct: null }, defaults, r.contractDate ?? r.bookDate);
  if (rate.ratePct == null || rate.source === 'no_type') {
    return { agency, linkedBy, problem: 'type_not_set', ratePct: null, rateSource: 'no_type', commission: null, dueDate, sharedBy: null };
  }
  const commission = entryAmount({ basisAmount: baht(r.priceSatang), ratePct: rate.ratePct });
  return { agency, linkedBy, problem: null, ratePct: rate.ratePct, rateSource: rate.source, commission, dueDate, sharedBy: null };
}

/**
 * The commission view: totals, day by day, per agency, and the rows.
 *
 * `rows` are the current uploads' rows, already narrowed to the project. The search, the agency and
 * the period are applied here. A row is counted on its `by` date; one without that date (no
 * contract yet, say) is not placed on any day and is counted in `undated` instead of being guessed
 * onto another date.
 */
export function salesCommission(
  rows: SaleRow[],
  links: Map<string, AgencyLink>,
  agencies: Map<string, AgencyFacts>,
  defaults: RateDefaults,
  query: SalesCommissionQuery = {},
): SalesCommissionResult {
  const by = query.by ?? 'contract';
  const from = query.from || '';
  const to = query.to || '';
  const agencyFilter = query.agencyId || '';

  const cancelled = tally();
  const direct = tally();
  const undated = tally();
  const counted = tally();
  const needsLink = tally();
  const noRate = tally();
  const amounts: number[] = [];
  const days = new Map<string, DayTotal & { satang: number; directSatang: number; amounts: number[] }>();
  const per = new Map<string, AgencyTotal & { satang: number; amounts: number[] }>();
  const list: CommissionRow[] = [];
  let latestDay: string | null = null;

  for (const r of rows) {
    const code = agentOf(r);
    const link = code ? links.get(code) : undefined;
    const priced = code ? priceRow(r, link, agencies, defaults) : null;

    // The agency filter: one register agency, the agents needing a link, the agencies with no
    // type, or the direct sales.
    if (agencyFilter === DIRECT_FILTER) { if (code) continue; }
    else if (agencyFilter === NEEDS_LINK_FILTER) { if (!priced || (priced.problem !== 'needs_link' && priced.problem !== 'name_shared')) continue; }
    else if (agencyFilter === NO_TYPE_FILTER) { if (priced?.problem !== 'type_not_set') continue; }
    else if (agencyFilter && priced?.agency?.id !== agencyFilter) continue;

    if (!matchesSearch([r.customerName, r.unit, r.building, r.project, r.agentCode, displayAgentName(r.agentName), priced?.agency?.name], query.q)) continue;

    const day = dateOf(r, by);
    if (day && (!latestDay || day > latestDay)) latestDay = day;
    if (!day) {
      // Nothing to place it on. A cancelled one is simply cancelled.
      if (!isCancelled(r)) add(undated, r);
      continue;
    }
    if ((from && day < from) || (to && day > to)) continue;
    if (isCancelled(r)) { add(cancelled, r); continue; }

    let d = days.get(day);
    if (!d) {
      d = { day, rows: 0, units: 0, value: 0, commission: 0, unpriced: 0, directUnits: 0, directValue: 0, satang: 0, directSatang: 0, amounts: [] };
      days.set(day, d);
    }
    const base = {
      id: r.id, rowNo: r.rowNo, project: r.project, building: r.building, unit: r.unit, units: r.units,
      customerName: r.customerName, agentCode: r.agentCode, agentName: r.agentName ? displayAgentName(r.agentName) : null,
      bookDate: r.bookDate, contractDate: r.contractDate, transferDate: r.transferDate, day, price: baht(r.priceSatang),
    };

    if (!priced) {
      add(direct, r);
      d.directUnits += r.units;
      d.directSatang += r.priceSatang;
      list.push({ ...base, direct: true, agency: null, linkedBy: null, problem: null, ratePct: null, rateSource: null, commission: null, dueDate: null });
      continue;
    }

    add(counted, r);
    d.rows += 1;
    d.units += r.units;
    d.satang += r.priceSatang;
    if (priced.commission == null) d.unpriced += 1; else { d.amounts.push(priced.commission); amounts.push(priced.commission); }
    if (priced.problem === 'needs_link' || priced.problem === 'name_shared') add(needsLink, r);
    if (priced.problem === 'type_not_set') add(noRate, r);

    const key = priced.agency ? `agency:${priced.agency.id}` : `agent:${code}`;
    let a = per.get(key);
    if (!a) {
      a = {
        key, agencyId: priced.agency?.id ?? null, name: priced.agency?.name ?? (displayAgentName(r.agentName) || code),
        agentCodes: [], linkedBy: priced.linkedBy, problem: priced.problem, sharedBy: priced.sharedBy, rates: [],
        rows: 0, units: 0, value: 0, commission: 0, unpriced: 0, satang: 0, amounts: [],
      };
      per.set(key, a);
    }
    if (!a.agentCodes.includes(code)) a.agentCodes.push(code);
    // One agency can be a hand link and a name match at once; "by hand" is the one to show.
    if (priced.linkedBy === 'hand') a.linkedBy = 'hand';
    if (priced.ratePct != null && !a.rates.includes(priced.ratePct)) a.rates.push(priced.ratePct);
    a.rows += 1;
    a.units += r.units;
    a.satang += r.priceSatang;
    if (priced.commission == null) a.unpriced += 1; else a.amounts.push(priced.commission);

    const { sharedBy: _s, ...rest } = priced;
    list.push({ ...base, direct: false, ...rest });
  }

  const dayList: DayTotal[] = [...days.values()]
    .sort((x, y) => x.day.localeCompare(y.day))
    .map(({ satang, directSatang, amounts: am, ...d }) => ({ ...d, value: baht(satang), directValue: baht(directSatang), commission: sumMoney(am) }));

  const agencyList: AgencyTotal[] = [...per.values()]
    .map(({ satang, amounts: am, ...a }) => ({
      ...a, value: baht(satang), commission: sumMoney(am), rates: [...a.rates].sort((x, y) => x - y), agentCodes: [...a.agentCodes].sort(),
    }))
    .sort((x, y) => y.commission - x.commission || y.value - x.value || x.name.localeCompare(y.name));

  list.sort((x, y) => y.day.localeCompare(x.day) || x.project.localeCompare(y.project) || x.rowNo - y.rowNo);

  return {
    by,
    totals: { ...out(counted), commission: sumMoney(amounts), priced: amounts.length, needsLink: out(needsLink), noRate: out(noRate) },
    direct: out(direct),
    cancelled: out(cancelled),
    undated: out(undated),
    days: dayList,
    agencies: agencyList,
    rows: list,
    latestDay,
  };
}
