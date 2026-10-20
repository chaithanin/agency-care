/**
 * How a Venio customer maps onto an agency of ours.
 *
 * The import this replaces did `update: { name, source: 'venio', remark: 'venioId:...' }` on
 * every agency whose code matched. On production that is 191 agencies carrying a note somebody
 * wrote by hand - "that is not working with us", "don't answer to the calls and in line group,
 * not active" - which the stamp would have replaced, and 91 whose source said something real
 * ("Not Interest", "Agreement = No / Visit = Yes") which would have become "venio".
 *
 * So the rule is: an import may FILL something that is empty. It may not overwrite something a
 * person put there. Venio's own id belongs in `venioCode`, which the table already has, not
 * stuffed into the notes field.
 */

export interface VenioCustomerRow {
  customerId: number;
  customerCode: string;
  customerName: string;
  customerType?: string | null;
}

export interface AgencyRow {
  id: string;
  code: string;
  name: string;
  venioCode?: string | null;
  source?: string | null;
  remark?: string | null;
}

/**
 * Venio keeps a "customer" for every enquiry that did not come through an agency, named after
 * the salesperson who took it: "Walk In - Max", "Online Customer - Bew", "Old Customer - Ice".
 * They are not agencies, and importing them would put a row in the agency list for each one.
 *
 * The dry run against production found all three kinds - 26 of 1,550 - and "Old Customer" only
 * because it ran first. The word boundary matters: `Oldi Global Co., Ltd.` is a real agency, and
 * a rule written as "starts with old" would have thrown it away.
 */
const NOT_AN_AGENCY = /^\s*(walk\s*[- ]?in|online\s+customer|direct\s+customer|old\s+customer)\b/i;

export function isAgencyCustomer(name?: string | null): boolean {
  const n = String(name ?? '').trim();
  if (!n) return false;
  // a name that is only punctuation, e.g. the Venio row literally called " -"
  if (!/[\p{L}\p{N}]/u.test(n)) return false;
  return !NOT_AN_AGENCY.test(n);
}

export type PlanAction = 'create' | 'link' | 'unchanged' | 'skipped';

export interface PlannedChange {
  action: PlanAction;
  venioCode: string;
  venioName: string;
  /** The agency this matched, when it matched one. */
  agencyId?: string;
  agencyCode?: string;
  agencyName?: string;
  /** Why it was skipped, or what filling it in would set. */
  note?: string;
}

export interface ImportPlan {
  fetched: number;
  create: PlannedChange[];
  link: PlannedChange[];
  unchanged: PlannedChange[];
  skipped: PlannedChange[];
}

const clean = (v?: string | null) => String(v ?? '').trim();

/**
 * Work out what an import would do, without doing it. The service runs the plan; a dry run
 * returns it. Matching is by Venio's code - first against `venioCode`, then against our own
 * `code`, because an earlier import put Venio codes there.
 */
export function planCustomerImport(
  customers: readonly VenioCustomerRow[],
  agencies: readonly AgencyRow[],
): ImportPlan {
  const byVenioCode = new Map<string, AgencyRow>();
  const byCode = new Map<string, AgencyRow>();
  for (const a of agencies) {
    const v = clean(a.venioCode);
    if (v) byVenioCode.set(v.toUpperCase(), a);
    const c = clean(a.code);
    if (c) byCode.set(c.toUpperCase(), a);
  }

  const plan: ImportPlan = { fetched: customers.length, create: [], link: [], unchanged: [], skipped: [] };
  const seen = new Set<string>();

  for (const c of customers) {
    const code = clean(c.customerCode);
    const name = clean(c.customerName);
    const row: PlannedChange = { action: 'skipped', venioCode: code, venioName: name };

    if (!code || !name) {
      plan.skipped.push({ ...row, note: 'no code or no name in Venio' });
      continue;
    }
    if (!isAgencyCustomer(name)) {
      plan.skipped.push({ ...row, note: 'a walk-in or online enquiry, not an agency' });
      continue;
    }
    const key = code.toUpperCase();
    if (seen.has(key)) {
      plan.skipped.push({ ...row, note: 'the same code twice in one Venio page' });
      continue;
    }
    seen.add(key);

    const match = byVenioCode.get(key) ?? byCode.get(key);
    if (!match) {
      plan.create.push({ ...row, action: 'create', note: 'new agency' });
      continue;
    }

    const hit: PlannedChange = {
      ...row, agencyId: match.id, agencyCode: match.code, agencyName: match.name,
    };
    if (!clean(match.venioCode)) {
      // the only write we make to an agency that already exists
      plan.link.push({ ...hit, action: 'link', note: `venioCode = ${code}` });
    } else {
      plan.unchanged.push({ ...hit, action: 'unchanged', note: 'already linked' });
    }
  }

  return plan;
}

/** A one-line summary for the page and the log. */
export function planSummary(plan: ImportPlan) {
  return {
    fetched: plan.fetched,
    toCreate: plan.create.length,
    toLink: plan.link.length,
    alreadyLinked: plan.unchanged.length,
    skipped: plan.skipped.length,
    /** Nothing is ever overwritten, and saying so is the point of this import existing. */
    overwritten: 0,
  };
}
