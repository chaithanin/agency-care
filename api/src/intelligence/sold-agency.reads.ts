import type { PrismaService } from '../prisma/prisma.service';
import type { ReadTally } from '../common/partial-read';
import { displayAgentName, linkerFor, type RegisterAgency } from '../agency-sales/agency-sales.rules';
import { buildingKey, indexMango, matchDeal, type MangoRowToMatch } from '../integrations/mango-re/deal-match.rules';
import { nameKey, nameWords, onlyAgency, type AgencyHit } from './intelligence.sold';

/** A guard on each read, not a working limit. */
const GUARD = 5_000;
/** How far either side of the period a Mango report row's book date may be and still be the same sale. */
const REPORT_DAYS = 45;

/** What the other records say about the buyer of one Mango room (intelligence.sold.ts, sources 3 and 4). */
export interface RoomEvidence {
  /** Our customer with the same name: the record, else their deal, else their office visit. */
  customer: AgencyHit | null;
  /** The uploaded Mango sales report's agent for the room. */
  report: AgencyHit | null;
  /** What that report row says besides the agent (the Sales & Holding page prints it); absent when no row matched. */
  reportRow?: ReportRowFacts | null;
  /** Our customers that are this buyer (the name matched one agency's customer, or a hand link). */
  leadIds: string[];
}

/** The Mango report's own words on one sold room. */
export interface ReportRowFacts { customerType: string | null; contractDate: Date | null; saleStaff: string | null; agentName: string | null }

type Room = MangoRowToMatch & { id: string };

const dayShift = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00.000Z`) + days * 86_400_000);

/**
 * Sources 3 and 4 for the Mango rooms of a period, in a handful of reads over the whole set (never one
 * per room). `rooms` are the period's rooms, `every` every Mango row (a report row is matched against
 * all of them, as a deal is: a unit alone counts only when one row anywhere carries it).
 */
export async function soldRoomEvidence(
  prisma: PrismaService, rooms: readonly Room[], every: readonly MangoRowToMatch[], range: { from: string; to: string }, reads: ReadTally,
): Promise<Map<string, RoomEvidence>> {
  const out = new Map<string, RoomEvidence>();
  if (!rooms.length) return out;
  const keyOf = new Map(rooms.map((r) => [r.id, nameKey(r.customerName)]));
  const keys = [...new Set([...keyOf.values()].filter(Boolean))];
  const words = [...new Set(rooms.map((r) => nameWords(r.customerName)[0]).filter(Boolean))] as string[];
  const contains = (field: string) => words.map((w) => ({ [field]: { contains: w, mode: 'insensitive' as const } }));

  const [mapped, leads, imports] = await Promise.all([
    keys.length
      ? prisma.agencySaleCustomer.findMany({ where: { customerKey: { in: keys } }, select: { customerKey: true, customerLeadId: true } }).catch(reads.emptyOn('the Mango customers linked by hand'))
      : [],
    words.length
      ? prisma.customerLead.findMany({
        where: { OR: [...contains('name'), ...contains('firstName'), ...contains('lastName')] },
        select: { id: true, name: true, firstName: true, lastName: true, agencyId: true }, take: GUARD,
      }).catch(reads.emptyOn('the customers with the buyers\' names'))
      : [],
    prisma.agencySaleImport.findMany({ orderBy: { createdAt: 'desc' }, select: { id: true, project: true } }).catch(reads.emptyOn('the Mango sales report uploads')),
  ]);

  // our customers by the buyer's name; a hand link (Agency Sales, "this Mango customer is ...") wins
  const leadAgency = new Map(leads.map((l) => [l.id, l.agencyId]));
  const byKey = new Map<string, Set<string>>();
  const add = (k: string, id: string) => { if (k) byKey.set(k, (byKey.get(k) ?? new Set()).add(id)); };
  for (const l of leads) {
    add(nameKey(l.name), l.id);
    add(nameKey([l.firstName, l.lastName].filter(Boolean).join(' ')), l.id);
  }
  const handLinked = new Map(mapped.map((m) => [m.customerKey, m.customerLeadId]));
  const missing = [...handLinked.values()].filter((id) => !leadAgency.has(id));
  if (missing.length) {
    const more = await prisma.customerLead.findMany({ where: { id: { in: missing } }, select: { id: true, agencyId: true } }).catch(reads.emptyOn('the customers linked by hand'));
    for (const l of more) leadAgency.set(l.id, l.agencyId);
  }
  const leadsOfKey = (k: string): string[] => {
    const hand = handLinked.get(k);
    if (hand) return [hand];
    return [...(byKey.get(k) ?? [])];
  };
  const allLeads = [...new Set(keys.flatMap(leadsOfKey))];

  // the project's newest upload is the one Agency Sales shows; only rows near the period can be its sales
  const seen = new Set<string>();
  const current = imports.filter((i) => (seen.has(i.project) ? false : (seen.add(i.project), true))).map((i) => i.id);
  const [deals, visits, reportRows, register, links] = await Promise.all([
    allLeads.length || words.length
      ? prisma.booking.findMany({
        where: { deletedAt: null, agencyId: { not: null }, dataScope: { not: 'legacy' }, OR: [...(allLeads.length ? [{ leadId: { in: allLeads } }] : []), ...contains('customerName')] },
        select: { id: true, leadId: true, customerName: true, agencyId: true, agentName: true }, take: GUARD,
      }).catch(reads.emptyOn('the deals of the buyers'))
      : [],
    allLeads.length || words.length
      ? prisma.officeVisit.findMany({
        where: { deletedAt: null, agencyId: { not: null }, OR: [...(allLeads.length ? [{ leadId: { in: allLeads } }] : []), ...contains('customerName')] },
        select: { id: true, leadId: true, customerName: true, agencyId: true, agencyStaffId: true }, take: GUARD,
      }).catch(reads.emptyOn('the office visits of the buyers'))
      : [],
    current.length
      ? prisma.agencySale.findMany({
        where: { importId: { in: current }, bookDate: { gte: dayShift(range.from, -REPORT_DAYS), lte: dayShift(range.to, REPORT_DAYS) } },
        select: {
          id: true, project: true, building: true, unit: true, agentCode: true, agentName: true, customerName: true, price: true,
          customerType: true, contractDate: true, saleStaff: true,
        },
        take: GUARD,
      }).catch(reads.emptyOn('the Mango sales report'))
      : [],
    prisma.agency.findMany({ select: { id: true, code: true, name: true } }).catch(reads.emptyOn('the agency register')),
    prisma.agencySaleLink.findMany({ select: { agentCode: true, agencyId: true } }).catch(reads.emptyOn('the Mango agents linked by hand')),
  ]);
  const staffIds = [...new Set(visits.map((v) => v.agencyStaffId).filter(Boolean))] as string[];
  const staff = staffIds.length
    ? await prisma.agencyStaff.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('the agency staff met'))
    : [];
  const staffName = new Map(staff.map((s) => [s.id, s.name]));

  // source 4: the report row of each room, matched as a deal is matched to Mango, and the same buyer
  const byId = new Map<string, RegisterAgency>(register.map((a) => [a.id, a]));
  const manual = new Map<string, RegisterAgency>();
  for (const l of links) { const a = byId.get(l.agencyId); if (a) manual.set(l.agentCode, a); }
  const linker = linkerFor(register, manual);
  const live = every.filter((r) => !r.cancelled);
  const index = indexMango([...live]);
  const roomIds = new Set(rooms.map((r) => r.id));
  const reportOf = new Map<string, AgencyHit>();
  const reportRowOf = new Map<string, ReportRowFacts>();
  for (const s of reportRows) {
    const name = displayAgentName(s.agentName);
    const m = matchDeal({ id: s.id, projectName: s.project, unit: `${buildingKey(s.building)}${s.unit}`, customerName: s.customerName, value: Number(s.price) },
      index, { connected: true, rows: live.length });
    if (!m.docno || !m.maincode) continue;
    const id = `${m.maincode}:${m.docno}`;
    if (!roomIds.has(id)) continue;
    const buyer = nameKey(s.customerName);
    if (buyer && keyOf.get(id) && buyer !== keyOf.get(id)) continue;
    if (!reportRowOf.has(id)) {
      reportRowOf.set(id, {
        customerType: s.customerType ?? null, contractDate: s.contractDate ?? null, saleStaff: s.saleStaff ?? null, agentName: name || null,
      });
    }
    // a row with no agent still says who bought and when, but names no agency: a later row may
    if ((!name && !s.agentCode) || reportOf.has(id)) continue;
    const link = linker(s.agentName, s.agentCode);
    reportOf.set(id, link.status === 'linked'
      ? { agencyId: link.agency.id, agencyName: link.agency.name, agentName: null, from: 'mango_report' }
      : { agencyId: null, agencyName: name || s.agentCode, agentName: null, from: 'mango_report' });
  }

  // source 3: the buyer's customer record, else their deal, else their office visit
  for (const r of rooms) {
    const k = keyOf.get(r.id) ?? '';
    const ids = k ? leadsOfKey(k) : [];
    const mine = new Set(ids);
    const theirDeals = k ? deals.filter((d) => (d.leadId && mine.has(d.leadId)) || nameKey(d.customerName) === k) : [];
    const theirVisits = k ? visits.filter((v) => (v.leadId && mine.has(v.leadId)) || nameKey(v.customerName) === k) : [];
    const agents = [
      ...theirDeals.map((d) => ({ agencyId: d.agencyId, agentName: d.agentName })),
      ...theirVisits.map((v) => ({ agencyId: v.agencyId, agentName: v.agencyStaffId ? staffName.get(v.agencyStaffId) ?? null : null })),
    ];
    const record = onlyAgency(ids.map((id) => ({ agencyId: leadAgency.get(id) ?? null })), 'customer');
    const agentOf = (hit: AgencyHit | null) => (hit && !hit.agentName ? { ...hit, agentName: agents.find((a) => a.agencyId === hit.agencyId && a.agentName?.trim())?.agentName?.trim() ?? null } : hit);
    const customer = agentOf(record)
      ?? onlyAgency(theirDeals.map((d) => ({ agencyId: d.agencyId, agentName: d.agentName })), 'customer_deal')
      ?? agentOf(onlyAgency(theirVisits.map((v) => ({ agencyId: v.agencyId, agentName: v.agencyStaffId ? staffName.get(v.agencyStaffId) ?? null : null })), 'customer_visit'));
    // the buyer is one of our customers when the name finds one record, a hand link, or records that all
    // belong to one agency (one person registered twice); two strangers sharing a name are neither
    const agencies = new Set(ids.map((id) => leadAgency.get(id) ?? ''));
    const one = ids.length === 1 || handLinked.has(k) || (ids.length > 1 && agencies.size === 1 && !agencies.has(''));
    out.set(r.id, { customer, report: reportOf.get(r.id) ?? null, reportRow: reportRowOf.get(r.id) ?? null, leadIds: one ? ids : [] });
  }
  return out;
}
