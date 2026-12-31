import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ReadTally } from '../common/partial-read';
import type { RequestUser } from '../common/current-user.decorator';
import { can } from '../common/role-access';
import { OnlineSaleService } from './online-sale.service';
import { ONLINE_SALE_ROLES } from './online-sale.rules';
import { queueContext } from './contact-kind';
import { readLastContacts, type LastContact } from './last-contact';
import { HISTORY_MAX, historySql, journeySql, shapeHistory, shapeJourney, type JourneyRow } from './lead-journey';
import { READS_EVERYTHING, readLeadBriefs, type LeadBrief } from '../common/lead-brief';
import { bangkokToday } from '../common/day-range';
import { seenBy } from '../task/task-private.rules';
import { respondIoHidden } from '../common/feature-flags';
import { customerInRespondIoSql } from '../respondio/respondio-store';
import { said } from '../customer-lead/nothing-sent.rules';
import { NO_SELLER_SQL, ONLINE_SQL, QueueQuery, ARRIVED_SQL, SELLER_NAME_PREFIX, addedAtOf, onlineOriginOf, queueFilters, queueSql, readCounts } from './online-queue.rules';

/** Copied in more than a day after the customer wrote: the list says when it was added. */
const ADDED_LATER_MS = 24 * 3600_000;

/**
 * Online Leads, the list (2026-12-08): leads and message contacts in two sections, searched by any
 * word, by the day they arrived and by seller, with the last contact and its words in every row.
 * Eight reads for a page whatever its size: the list itself, the rows, respond.io's stages, the sellers,
 * where they came from, the last contacts, the lead briefs (next plan, how the seller was given) and the
 * count of contacts with the appointments (lead-journey.ts). Who may read it: OnlineSaleService.viewer, the same as every route here.
 */
@Injectable()
export class OnlineQueueService {
  private readonly logger = new Logger(OnlineQueueService.name);

  constructor(private readonly prisma: PrismaService, private readonly online: OnlineSaleService) {}

  async queue(user: RequestUser, q: QueueQuery) {
    const me = await this.online.viewer(user);
    const f = queueFilters(q ?? {});
    const now = new Date();
    const ctx = await queueContext(this.prisma, me.employeeId, now);
    const { sql, params } = queueSql(f, ctx);
    const [found] = await this.prisma.$queryRawUnsafe<{ counts: unknown; ids: string[] }[]>(sql, ...params);
    const byKind = readCounts(found?.counts);
    const ids = found.ids ?? [];

    const rows = ids.length ? await this.prisma.customerLead.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, name: true, phone: true, mobile: true, email: true, source: true, onlineChannel: true, dataSource: true, nationality: true,
        status: true, reportStatus: true, ownerIds: true, ownerName: true, createdAt: true, originalCreatedAt: true, importedAt: true, responseDueAt: true, firstContactedAt: true,
        lastContactedAt: true, nextFollowUpAt: true, interestedIn: true, interestedProjects: true, qualProject: true,
      },
    }) : [];
    const place = new Map(ids.map((id, i) => [id, i]));
    rows.sort((a, b) => place.get(a.id)! - place.get(b.id)!);

    // the list stands without these; what could not be read is named, never shown as "nothing"
    const reads = new ReadTally(this.logger, 'Online Leads');
    const there = ctx.showRespondIo && ids.length ? await reads.of('the respond.io stages', this.prisma.$queryRawUnsafe<{ lead_id: string; stage: string | null; employee_id: string | null }[]>(
      customerInRespondIoSql(' AND k."customer_lead_id" = ANY ($1::text[])'), ids), []) : [];
    const inRespondIo = new Map(there.map((t) => [t.lead_id, t]));
    const ownerIds = [...new Set([...rows.flatMap((r) => r.ownerIds ?? []), ...there.flatMap((t) => (t.employee_id ? [t.employee_id] : []))])];
    const owners = ownerIds.length
      ? await reads.of('the sellers', this.prisma.employee.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true, isActive: true } }), []) : [];
    const campaigns = ids.length ? await reads.of('the campaigns', this.prisma.customerRecord.findMany({
      where: { customerLeadId: { in: ids }, kind: { in: ['attribution', 'zoho_interest'] } },
      orderBy: { createdAt: 'desc' }, select: { customerLeadId: true, kind: true, data: true },
    }), []) : [];
    const contacts = await reads.of('the last contacts', readLastContacts(this.prisma, rows, f.words, now, ctx.showRespondIo), new Map<string, LastContact>());
    // the next plan and how the seller was given, as the Manager Report shows them. Everybody who may open
    // this list already reads the last words of every lead on it, so the brief keeps nothing back here;
    // a task marked private is still nobody else's next step.
    const briefs = ids.length ? await reads.of('the next plans', (async () => readLeadBriefs(this.prisma, ids, { seenTasks: await seenBy(this.prisma, user.id), reader: READS_EVERYTHING }))(), new Map<string, LeadBrief>()) : new Map<string, LeadBrief>();
    const journeyQuery = journeySql(ids, now, bangkokToday(now), ctx.showRespondIo);
    const journeys = ids.length ? await reads.of('the contact counts and appointments', this.prisma.$queryRawUnsafe<JourneyRow[]>(journeyQuery.sql, ...journeyQuery.params), null) : [];
    const journeyOf = new Map((journeys ?? []).map((j) => [j.lead_id, j]));

    // people who wrote in respond.io and are nobody's customer: not in either list, so the page says where they are (managers open Conversations)
    const respondIoOnly = f.kind === 'message' && ctx.showRespondIo && can(user, ONLINE_SALE_ROLES)
      ? await reads.of('respond.io contacts', this.prisma.respondIoContact.count({ where: { OR: [{ link: null }, { link: { is: { customerLeadId: null } } }] } }), null) : null;

    const owner = new Map(owners.map((o) => [o.id, o]));
    const recordOf = (id: string, kind: string) => (campaigns.find((c) => c.customerLeadId === id && c.kind === kind)?.data ?? {}) as Record<string, unknown>;
    // a value saved as the word "null" is none (2026-12-29, customer-lead/nothing-sent.rules.ts)
    const text = said;
    return {
      kind: f.kind, view: f.view, sort: f.sort, page: f.page, pageSize: f.pageSize,
      total: byKind[f.kind][f.view],
      counts: byKind[f.kind], byKind, respondIoOnly,
      ...reads.status,
      items: rows.map((r) => {
        const from = recordOf(r.id, 'attribution');
        const arrivedAt = r.originalCreatedAt ?? r.createdAt;
        const addedAt = addedAtOf(r);
        const { dataSource, importedAt: _added, ...row } = r;
        const rio = inRespondIo.get(r.id);
        // named only beside another seller or none: the same person twice says nothing
        const assigned = rio?.employee_id && !r.ownerIds.includes(rio.employee_id) ? owner.get(rio.employee_id) : null;
        return {
          ...row,
          origin: onlineOriginOf(dataSource, r.onlineChannel, ctx.showRespondIo),
          campaign: text(from.campaign) ?? text(from.ad), leadForm: text(from.leadForm),
          // the first that says something: an "Interested in" of "null" leaves the qualified project its place
          project: [(r.interestedProjects ?? []).map(text).filter(Boolean).join(', '), r.interestedIn, r.qualProject, recordOf(r.id, 'zoho_interest').project]
            .map(text).find(Boolean) ?? null,
          owners: (r.ownerIds ?? []).map((id) => ({ id, name: owner.get(id)?.name ?? null, left: owner.get(id)?.isActive === false })),
          respondIo: rio ? { stage: rio.stage, seller: assigned ? { id: assigned.id, name: assigned.name } : null } : null,
          arrivedAt,
          addedAt: addedAt.getTime() - arrivedAt.getTime() > ADDED_LATER_MS ? addedAt : null,
          late: !r.firstContactedAt && !!r.responseDueAt && r.responseDueAt.getTime() < now.getTime(),
          last: contacts.get(r.id) ?? null,
          next: briefs.get(r.id)?.next ?? null,
          // not read is not "never contacted": the notice above the list names what is missing
          journey: journeys ? shapeJourney(journeyOf.get(r.id), { arrivedAt, hasSeller: r.ownerIds.length > 0 || !!r.ownerName?.trim() }, briefs.get(r.id)?.assigned ?? null, now) : null,
        };
      }),
    };
  }

  /**
   * One customer of this list, from the moment they wrote: every contact, chat day, appointment and change
   * of seller, newest first (2026-12-10). The same people may read it as may read the list.
   */
  async history(user: RequestUser, id: string) {
    await this.online.viewer(user);
    const [lead] = await this.prisma.$queryRawUnsafe<{ arrived: Date; data_source: string | null; online_channel: string | null }[]>(
      `SELECT ${ARRIVED_SQL} AS arrived, l."data_source", l."online_channel" FROM "customer_leads" l WHERE l."id" = $1 AND ${ONLINE_SQL}`, String(id ?? ''),
    );
    if (!lead) throw new NotFoundException('This customer is not on the Online Leads list.');
    const showRespondIo = !respondIoHidden();
    const q = historySql(String(id), new Date(), showRespondIo);
    const rows = await this.prisma.$queryRawUnsafe<Parameters<typeof shapeHistory>[0]>(q.sql, ...q.params);
    const origin = onlineOriginOf(lead.data_source, lead.online_channel, showRespondIo);
    return { max: HISTORY_MAX, origin, entries: shapeHistory(rows, { at: new Date(lead.arrived), how: 'The customer wrote to us' }) };
  }

  /** Everybody who holds an online record now, for the seller filter: people who left too, and names without an account. */
  async holders(user: RequestUser) {
    await this.online.viewer(user);
    const owned = `SELECT o.id FROM "customer_leads" l CROSS JOIN LATERAL unnest(l."owner_ids") AS o(id) WHERE ${ONLINE_SQL}`;
    // the same people as the filter finds (sharedConditions): nobody here, somebody in respond.io
    const there = `SELECT x.employee_id FROM "customer_leads" l JOIN (${customerInRespondIoSql()}) x ON x.lead_id = l."id" WHERE ${ONLINE_SQL} AND ${NO_SELLER_SQL} AND x.employee_id IS NOT NULL`;
    const people = await this.prisma.$queryRawUnsafe<{ id: string; name: string | null; active: boolean | null; n: number }[]>(
      `SELECT h.id, e."name" AS name, e."is_active" AS active, count(*)::int AS n
         FROM (${respondIoHidden() ? owned : `${owned} UNION ALL ${there}`}) h(id) LEFT JOIN "employees" e ON e."id" = h.id
        GROUP BY h.id, e."name", e."is_active"`,
    );
    const names = await this.prisma.$queryRawUnsafe<{ name: string; n: number }[]>(
      `SELECT min(btrim(l."owner_name")) AS name, count(*)::int AS n FROM "customer_leads" l
        WHERE ${ONLINE_SQL} AND cardinality(l."owner_ids") = 0 AND btrim(COALESCE(l."owner_name", '')) <> '' GROUP BY lower(btrim(l."owner_name"))`,
    );
    return [
      ...people.filter((p) => p.name).map((p) => ({ key: p.id, employeeId: p.id as string | null, name: p.name!, left: p.active === false, records: p.n })),
      ...names.map((n) => ({ key: `${SELLER_NAME_PREFIX}${n.name}`, employeeId: null, name: n.name, left: false, records: n.n })),
    ].sort((a, b) => Number(a.left) - Number(b.left) || a.name.localeCompare(b.name));
  }
}

