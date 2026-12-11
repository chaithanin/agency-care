import type { PrismaService } from '../prisma/prisma.service';
import { pipelineWhere } from '../deals/pipeline.rules';
import {
  DEAL_KEYED, SCOPE_CAP, ScopeIds, ScopeKind, SearchIds, capped, pipelineOfDeal,
} from './audit-scope.rules';
import type { AuditKnown } from './describe-audit.rules';

const NEWEST = { updatedAt: 'desc' as const };
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

/**
 * The ids of the online pipeline: its deals - the board's own rule, `pipelineWhere('online')` over
 * the customers whose lead type is online - those customers, and the notes, photos, office visits,
 * tasks and appointments of either.
 *
 * Deleted deals are included: their history happened. The deals are found from every online
 * customer, as the board itself finds them. From there on every list is cut, newest first, at
 * SCOPE_CAP - the notes, visits, tasks and appointments are looked up for the kept customers and deals
 * only, so no statement carries more ids than the caps add up to - and `cut` says so.
 */
export async function loadOnlineScope(prisma: PrismaService): Promise<{ ids: ScopeIds; cut: boolean }> {
  const leadRows = await prisma.customerLead.findMany({ where: { leadType: 'online' }, orderBy: NEWEST, select: { id: true } });
  const allLeads = ids(leadRows);
  const dealRows = await prisma.booking.findMany({ where: pipelineWhere('online', allLeads) as never, orderBy: NEWEST, select: { id: true } });
  const keptDeals = capped(dealRows, SCOPE_CAP.deals);
  const keptLeads = capped(leadRows, SCOPE_CAP.leads);
  const leads = ids(keptLeads.rows);
  const deals = ids(keptDeals.rows);
  const take = (k: ScopeKind) => SCOPE_CAP[k] + 1;
  const [records, visits, tasks, appointments] = await Promise.all([
    leads.length
      ? prisma.customerRecord.findMany({ where: { customerLeadId: { in: leads } }, orderBy: NEWEST, take: take('records'), select: { id: true } })
      : [],
    leads.length || deals.length
      ? prisma.officeVisit.findMany({
        where: { OR: [...(leads.length ? [{ leadId: { in: leads } }] : []), ...(deals.length ? [{ bookingId: { in: deals } }] : [])] },
        orderBy: NEWEST, take: take('visits'), select: { id: true },
      })
      : [],
    leads.length || deals.length
      ? prisma.task.findMany({
        where: { OR: [...(leads.length ? [{ customerLeadId: { in: leads } }] : []), ...(deals.length ? [{ dealId: { in: deals } }] : [])] },
        orderBy: NEWEST, take: take('tasks'), select: { id: true },
      })
      : [],
    leads.length
      ? prisma.appointment.findMany({ where: { leadId: { in: leads } }, orderBy: NEWEST, take: take('appointments'), select: { id: true } })
      : [],
  ]);
  const parts: Record<ScopeKind, { rows: { id: string }[]; cut: boolean }> = {
    deals: keptDeals,
    leads: keptLeads,
    records: capped(records, SCOPE_CAP.records),
    visits: capped(visits, SCOPE_CAP.visits),
    tasks: capped(tasks, SCOPE_CAP.tasks),
    appointments: capped(appointments, SCOPE_CAP.appointments),
  };
  return {
    ids: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, ids(v.rows)])) as unknown as ScopeIds,
    cut: Object.values(parts).some((p) => p.cut),
  };
}

/** How many records of one kind a search may name. A word that matches more is not narrowing anything. */
const SEARCH_CAP = 300;

/**
 * The records a search names, looked up where their names live: deals by customer, deal name and
 * number; customers by name and email; their notes and photos; office visits, appointments and tasks
 * by customer, number or title; agencies by name and code. Two letters at least - one matches nearly
 * everything and narrows nothing.
 */
export async function loadSearchIds(prisma: PrismaService, text: string): Promise<Partial<SearchIds>> {
  const q = text.trim();
  if (q.length < 2) return {};
  const has = (field: string) => ({ [field]: { contains: q, mode: 'insensitive' as const } });
  const leads = ids(await prisma.customerLead.findMany({
    where: { OR: [has('name'), has('firstName'), has('lastName'), has('email')] }, orderBy: NEWEST, take: SEARCH_CAP, select: { id: true },
  }));
  const byLead = (field: string) => (leads.length ? [{ [field]: { in: leads } }] : []);
  const deals = ids(await prisma.booking.findMany({
    where: { OR: [has('customerName'), has('dealName'), has('bookingNo'), ...byLead('leadId')] }, orderBy: NEWEST, take: SEARCH_CAP, select: { id: true },
  }));
  const byDeal = (field: string) => (deals.length ? [{ [field]: { in: deals } }] : []);
  const [records, visits, appointments, tasks, agencies] = await Promise.all([
    leads.length ? prisma.customerRecord.findMany({ where: { customerLeadId: { in: leads } }, orderBy: NEWEST, take: SEARCH_CAP, select: { id: true } }) : [],
    prisma.officeVisit.findMany({ where: { OR: [has('customerName'), has('visitNo'), ...byLead('leadId'), ...byDeal('bookingId')] }, orderBy: NEWEST, take: SEARCH_CAP, select: { id: true } }),
    prisma.appointment.findMany({ where: { OR: [has('customerName'), has('apptNo'), ...byLead('leadId')] }, orderBy: NEWEST, take: SEARCH_CAP, select: { id: true } }),
    prisma.task.findMany({ where: { OR: [has('title'), has('customerName'), ...byLead('customerLeadId'), ...byDeal('dealId')] }, orderBy: NEWEST, take: SEARCH_CAP, select: { id: true } }),
    prisma.agency.findMany({ where: { OR: [has('name'), has('code')] }, take: SEARCH_CAP, select: { id: true } }),
  ]);
  return { deals, leads, records: ids(records), visits: ids(visits), appointments: ids(appointments), tasks: ids(tasks), agencies: ids(agencies) };
}

type LogRef = { entity: string; entityId: string | null; metadata: unknown };

/**
 * What the rows of one page are about, as the records are now: the deal's number and customer, the
 * customer's name, the visit's number, the note's kind and customer - so a row whose metadata names
 * nothing still says whose it was - and which board each deal is on, for "Open the record".
 *
 * Decoration only. If a lookup fails the rows still show, as the metadata alone describes them.
 */
export async function loadRowContext(prisma: PrismaService, logs: LogRef[]): Promise<Map<string, AuditKnown & { pipeline?: 'online' | 'sales' }>> {
  const out = new Map<string, AuditKnown & { pipeline?: 'online' | 'sales' }>();
  const of = (types: readonly string[]) => [...new Set(logs.filter((l) => types.includes(l.entity) && l.entityId).map((l) => l.entityId as string))];
  const dealIds = of(DEAL_KEYED);
  const leadIds = of(['customer_lead']);
  const recordIds = of(['customer_record']);
  const visitIds = of(['office_visit']);
  try {
    const [deals, records, visits] = await Promise.all([
      dealIds.length ? prisma.booking.findMany({
        where: { id: { in: dealIds } },
        select: { id: true, bookingNo: true, customerName: true, dealName: true, agencyId: true, customerSource: true, leadId: true },
      }) : [],
      recordIds.length ? prisma.customerRecord.findMany({ where: { id: { in: recordIds } }, select: { id: true, kind: true, customerLeadId: true } }) : [],
      visitIds.length ? prisma.officeVisit.findMany({ where: { id: { in: visitIds } }, select: { id: true, visitNo: true, customerName: true } }) : [],
    ]);
    // A note deleted since keeps its customer only in the row: `before.leadId` (and `after.leadId` on
    // its creation).
    const metaLead = (m: unknown) => {
      const x = (m ?? {}) as { after?: { leadId?: unknown }; before?: { leadId?: unknown } };
      const v = x.after?.leadId ?? x.before?.leadId;
      return typeof v === 'string' && v ? v : null;
    };
    const recordLead = new Map(records.map((r) => [r.id, r.customerLeadId]));
    const allLeadIds = [...new Set([
      ...leadIds, ...deals.map((d) => d.leadId), ...records.map((r) => r.customerLeadId),
      ...logs.filter((l) => l.entity === 'customer_record').map((l) => metaLead(l.metadata)),
    ].filter((x): x is string => !!x))];
    const leads = allLeadIds.length
      ? await prisma.customerLead.findMany({ where: { id: { in: allLeadIds } }, select: { id: true, name: true, leadType: true } })
      : [];
    const lead = new Map(leads.map((l) => [l.id, l]));
    const deal = new Map(deals.map((d) => [d.id, d]));
    const kindOf = new Map(records.map((r) => [r.id, r.kind]));
    const visit = new Map(visits.map((v) => [v.id, v]));
    for (const l of logs) {
      if (!l.entityId) continue;
      const key = `${l.entity}:${l.entityId}`;
      if ((DEAL_KEYED as readonly string[]).includes(l.entity)) {
        const d = deal.get(l.entityId);
        if (!d) continue;
        const who = (d.leadId ? lead.get(d.leadId)?.name : null) || d.customerName || d.dealName;
        out.set(key, {
          subject: [d.bookingNo, who].filter(Boolean).join(' · ') || null,
          pipeline: pipelineOfDeal({ ...d, leadType: d.leadId ? lead.get(d.leadId)?.leadType : null }),
        });
      } else if (l.entity === 'customer_lead') {
        const c = lead.get(l.entityId);
        if (c) out.set(key, { subject: c.name });
      } else if (l.entity === 'customer_record') {
        const leadId = recordLead.get(l.entityId) ?? metaLead(l.metadata);
        out.set(key, { subject: leadId ? lead.get(leadId)?.name ?? null : null, kind: kindOf.get(l.entityId) ?? null });
      } else if (l.entity === 'office_visit') {
        const v = visit.get(l.entityId);
        if (v) out.set(key, { subject: [v.visitNo, v.customerName].filter(Boolean).join(' · ') || null });
      }
    }
  } catch {
    // decoration only - see above
  }
  return out;
}
