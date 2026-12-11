/**
 * Which audit rows a History drawer asks for, beyond "these record types" (owner, 2026-12-08, on a
 * screenshot of the drawer opened from the Online Pipeline: "Activity history shows wrong data").
 *
 * What was wrong, each verified in the code:
 *   - The "Online pipeline" scope sent the same record types as the Sales team's Leads board (`deal`
 *     and its family) with no other condition, so every Sales-team deal was in it.
 *   - It covered deals only. What the online team actually does all day - notes and photos on the
 *     customer, editing the customer, handing them to a colleague, office visits, appointments and
 *     tasks - was written to the log under other record types and never shown there.
 *   - Search matched the record type, the record id and the person, so typing a customer's name or a
 *     deal number found nothing.
 *   - Offset paging was ordered by time alone; rows written in the same millisecond (a deal and its
 *     follow-up task) came back in any order, so "Load more" could repeat one and skip another.
 *
 * Everything here is pure: the controller looks the ids up (audit-scope.ts) and these turn them into
 * a Prisma `where`, so the decisions are tested without a database.
 */

/**
 * Audit record types whose `entityId` is a DEAL id (a `bookings` row). `deal_commission` is written
 * both with the deal id (a new entry) and with the entry's own id (a review); only the first kind
 * matches a deal id, which is right: reviewing commission is not the online team's work.
 */
export const DEAL_KEYED = ['deal', 'booking', 'deal_commission', 'deal_promotion_value', 'deal_payment_plan'] as const;

/** Record types keyed by an agency id - the agency's own page and its matrix/onboarding rows. */
export const AGENCY_KEYED = ['agency', 'agency_onboarding', 'agency_matrix'] as const;

/** The ids of everything that belongs to the online pipeline, by kind of record. */
export interface ScopeIds {
  deals: string[];
  leads: string[];
  records: string[];
  visits: string[];
  tasks: string[];
  appointments: string[];
}
export type ScopeKind = keyof ScopeIds;

/**
 * Which kind of id each audit record type is keyed by, for the online scope.
 *
 * The customer's own records are here because the online team works the CUSTOMER long before there is
 * a deal (a lead arrives from Facebook or respond.io days before anybody registers it), and a deal's
 * history without its customer's notes is the "missing" half of the complaint.
 */
export const ONLINE_KEYS: Record<string, ScopeKind> = {
  ...Object.fromEntries(DEAL_KEYED.map((e) => [e, 'deals' as const])),
  customer_lead: 'leads',
  customer_record: 'records',
  office_visit: 'visits',
  task: 'tasks',
  appointment: 'appointments',
};

/** How many ids of one kind the drawer's query carries; the newest first. See `onlineScopeWhere`. */
export const SCOPE_CAP: Record<ScopeKind, number> = {
  deals: 3000, leads: 5000, records: 3000, visits: 1500, tasks: 1500, appointments: 1000,
};

/** `pipeline=online` -> 'online'; anything else is no pipeline scope at all. */
export function parseHistoryPipeline(v: unknown): 'online' | null {
  return typeof v === 'string' && v.trim() === 'online' ? 'online' : null;
}

/** A where that matches no row: an empty scope must show nothing, never everything. */
export const MATCH_NOTHING = { id: { in: [] as string[] } };

/**
 * The online pipeline as an audit-log `where`: rows about an online deal, an online customer, or a
 * note, photo, visit, task or appointment of one.
 *
 * `requested` is the record types the page asked for; empty means every type the scope knows. A type
 * the scope has no id kind for (deal stage settings, seller name links) is left out: those are not
 * about an online deal or customer.
 *
 * Every list is an `IN` on `(entity, entity_id)`, which the table's index covers. The lists are capped
 * by the caller (SCOPE_CAP), which is what keeps the statement inside Postgres' limit on parameters;
 * the response says when a cap was reached, so a cut history is never shown as a whole one.
 */
export function onlineScopeWhere(ids: ScopeIds, requested: string[] = []): Record<string, unknown> {
  const types = (requested.length ? requested : Object.keys(ONLINE_KEYS)).filter((e) => ONLINE_KEYS[e]);
  const byKind = new Map<ScopeKind, string[]>();
  for (const e of types) {
    const k = ONLINE_KEYS[e];
    byKind.set(k, [...(byKind.get(k) ?? []), e]);
  }
  const or: Record<string, unknown>[] = [];
  for (const [kind, entities] of byKind) {
    const list = [...new Set(ids[kind] ?? [])];
    if (!list.length) continue;
    or.push({ entity: entities.length === 1 ? entities[0] : { in: entities }, entityId: { in: list } });
  }
  if (!or.length) return MATCH_NOTHING;
  return or.length === 1 ? or[0] : { OR: or };
}

/**
 * The same text as people type it, as it is usually stored: the metadata is JSON, and Prisma's JSON
 * `string_contains` has no case-insensitive mode. "harry" finds "Harry", "HARRY" and "harry".
 */
export function caseVariants(text: string): string[] {
  const t = text.trim();
  if (!t) return [];
  const lower = t.toLowerCase();
  const title = lower.replace(/(^|[\s\-(])(\p{L})/gu, (_m, p: string, c: string) => p + c.toUpperCase());
  return [...new Set([t, lower, title, t.toUpperCase()])];
}

/**
 * Where in the metadata the name of what a row is about is written - by the writers that exist today
 * (a deal's `after.customerName` and `bookingNo`, a lead's `after.name`, a task's `title`, a converted
 * lead's `leadName`). Read for rows whose record no longer exists: a deleted task or a deleted note
 * is not found by looking the record up.
 */
export const METADATA_NAME_PATHS: string[][] = [
  ['customerName'], ['after', 'customerName'], ['before', 'customerName'],
  ['bookingNo'], ['after', 'bookingNo'], ['before', 'bookingNo'],
  ['after', 'leadName'], ['after', 'name'], ['before', 'name'], ['name'],
  ['title'], ['after', 'title'], ['before', 'title'],
  ['visitNo'], ['apptNo'],
];

/** The records whose name, number or customer matched the search, by kind (audit-scope.ts). */
export interface SearchIds extends ScopeIds {
  agencies: string[];
}

/**
 * The search box as an audit-log `where` (an `OR`): the record type, the record id and the person as
 * before; the records whose customer, deal number or title match, looked up in their own tables, so a
 * row that names nothing (most "changed interestedProjects" updates) is still found by its customer;
 * and the names written in the metadata, for records that are gone.
 */
export function searchWhere(text: string, ids?: Partial<SearchIds>): Record<string, unknown>[] {
  const q = text.trim();
  if (!q) return [];
  const or: Record<string, unknown>[] = [
    { entity: { contains: q, mode: 'insensitive' } },
    { entityId: { contains: q, mode: 'insensitive' } },
    { user: { name: { contains: q, mode: 'insensitive' } } },
    { user: { email: { contains: q, mode: 'insensitive' } } },
  ];
  const keyed = (entities: readonly string[], list?: string[]) => {
    const uniq = [...new Set(list ?? [])];
    if (uniq.length) or.push({ entity: entities.length === 1 ? entities[0] : { in: [...entities] }, entityId: { in: uniq } });
  };
  keyed(DEAL_KEYED, ids?.deals);
  keyed(['customer_lead'], ids?.leads);
  keyed(['customer_record'], ids?.records);
  keyed(['office_visit'], ids?.visits);
  keyed(['task'], ids?.tasks);
  keyed(['appointment'], ids?.appointments);
  keyed(AGENCY_KEYED, ids?.agencies);
  for (const path of METADATA_NAME_PATHS) {
    for (const v of caseVariants(q)) or.push({ metadata: { path, string_contains: v } });
  }
  return or;
}

/**
 * Newest first, and the id after the time: two rows written in the same millisecond keep one order
 * from page to page, so an offset neither repeats a row nor skips one.
 */
export const AUDIT_ORDER = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

/**
 * Which board a deal is on - the rule `pipelineWhere` in deals/pipeline.rules.ts puts in a query,
 * for one row already read: an agency makes it a Sales-team deal; otherwise its own customer source
 * decides when it has one; otherwise its customer's lead type.
 */
export function pipelineOfDeal(d: { agencyId?: string | null; customerSource?: string | null; leadType?: string | null }): 'online' | 'sales' {
  if (d.agencyId) return 'sales';
  if (d.customerSource) return d.customerSource === 'online' ? 'online' : 'sales';
  return d.leadType === 'online' ? 'online' : 'sales';
}

/** Take one more than the cap, so "there are more" is known rather than guessed. */
export function capped<T>(rows: T[], cap: number): { rows: T[]; cut: boolean } {
  return rows.length > cap ? { rows: rows.slice(0, cap), cut: true } : { rows, cut: false };
}
