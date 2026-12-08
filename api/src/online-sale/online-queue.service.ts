import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ReadTally } from '../common/partial-read';
import type { RequestUser } from '../common/current-user.decorator';
import { OnlineSaleService } from './online-sale.service';
import { queueContext } from './contact-kind';
import { readLastContacts, type LastContact } from './last-contact';
import { ONLINE_SQL, QueueQuery, SELLER_NAME_PREFIX, onlineOriginOf, queueFilters, queueSql, readCounts } from './online-queue.rules';

/** Copied in more than a day after the customer wrote: the list says when it was added. */
const ADDED_LATER_MS = 24 * 3600_000;

/**
 * Online Leads, the list (2026-12-08): leads and message contacts in two sections, searched by any
 * word, by the day they arrived and by seller, with the last contact and its words in every row.
 * Five reads for a page whatever its size: the list itself, the rows, their sellers, where they came
 * from, and the last contacts. Who may read it: OnlineSaleService.viewer, the same as every route here.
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
        status: true, reportStatus: true, ownerIds: true, ownerName: true, createdAt: true, originalCreatedAt: true, responseDueAt: true, firstContactedAt: true,
        lastContactedAt: true, nextFollowUpAt: true, interestedIn: true, interestedProjects: true, qualProject: true,
      },
    }) : [];
    const place = new Map(ids.map((id, i) => [id, i]));
    rows.sort((a, b) => place.get(a.id)! - place.get(b.id)!);

    // the list stands without these three; what could not be read is named, never shown as "nothing"
    const reads = new ReadTally(this.logger, 'Online Leads');
    const ownerIds = [...new Set(rows.flatMap((r) => r.ownerIds ?? []))];
    const owners = ownerIds.length
      ? await reads.of('the sellers', this.prisma.employee.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true, isActive: true } }), []) : [];
    const campaigns = ids.length ? await reads.of('the campaigns', this.prisma.customerRecord.findMany({
      where: { customerLeadId: { in: ids }, kind: { in: ['attribution', 'zoho_interest'] } },
      orderBy: { createdAt: 'desc' }, select: { customerLeadId: true, kind: true, data: true },
    }), []) : [];
    const contacts = await reads.of('the last contacts', readLastContacts(this.prisma, rows, f.words, now, ctx.showRespondIo), new Map<string, LastContact>());

    const owner = new Map(owners.map((o) => [o.id, o]));
    const recordOf = (id: string, kind: string) => (campaigns.find((c) => c.customerLeadId === id && c.kind === kind)?.data ?? {}) as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return {
      kind: f.kind, view: f.view, sort: f.sort, page: f.page, pageSize: f.pageSize,
      total: byKind[f.kind][f.view],
      counts: byKind[f.kind], byKind,
      ...reads.status,
      items: rows.map((r) => {
        const from = recordOf(r.id, 'attribution');
        const arrivedAt = r.originalCreatedAt ?? r.createdAt;
        const { dataSource, ...row } = r;
        return {
          ...row,
          origin: onlineOriginOf(dataSource, r.onlineChannel, ctx.showRespondIo),
          campaign: text(from.campaign) ?? text(from.ad), leadForm: text(from.leadForm),
          project: [...(r.interestedProjects ?? [])].join(', ') || r.interestedIn || r.qualProject || text(recordOf(r.id, 'zoho_interest').project),
          owners: (r.ownerIds ?? []).map((id) => ({ id, name: owner.get(id)?.name ?? null, left: owner.get(id)?.isActive === false })),
          arrivedAt,
          addedAt: r.createdAt.getTime() - arrivedAt.getTime() > ADDED_LATER_MS ? r.createdAt : null,
          late: !r.firstContactedAt && !!r.responseDueAt && r.responseDueAt.getTime() < now.getTime(),
          last: contacts.get(r.id) ?? null,
        };
      }),
    };
  }

  /** Everybody who holds an online record now, for the seller filter: people who left too, and names without an account. */
  async holders(user: RequestUser) {
    await this.online.viewer(user);
    const people = await this.prisma.$queryRawUnsafe<{ id: string; name: string | null; active: boolean | null; n: number }[]>(
      `SELECT o.id, e."name" AS name, e."is_active" AS active, count(*)::int AS n
         FROM "customer_leads" l CROSS JOIN LATERAL unnest(l."owner_ids") AS o(id) LEFT JOIN "employees" e ON e."id" = o.id
        WHERE ${ONLINE_SQL} GROUP BY o.id, e."name", e."is_active"`,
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

