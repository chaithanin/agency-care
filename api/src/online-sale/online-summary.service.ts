import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ReadTally } from '../common/partial-read';
import { bangkokToday, businessInstants, dayRangeFilter } from '../common/day-range';
import { can } from '../common/role-access';
import { sumMoney } from '../common/money';
import type { RequestUser } from '../common/current-user.decorator';
import { isClosedLeadStatus } from '../customer-lead/lead-status';
import { isRental, rentalValueOf, salesValueOf } from '../deals/deal-kind';
import { dealMoveOf, latestMovePerDeal, moveStands, type DealMove } from '../manager-report/manager-report.rules';
import { OnlineSaleService } from './online-sale.service';
import { ONLINE_SALE_ROLES, responseStats } from './online-sale.rules';
import { queueContext } from './contact-kind';
import { leadSql } from './lead-or-message.rules';
import { ARRIVED_SQL, ONLINE_SQL, Params, onlineOriginOf, onlineOrigins, sharedConditions } from './online-queue.rules';
import {
  CHANNELS, NO_REASON, appointmentKind, appointmentState, bucketOf, bucketsBetween, communicationsSql, firstEntryAt, firstEntrySql,
  firstEntryStats, groupReasons, isOnlinePipelineDeal, minutesBetween, noAppointmentReason, projectsOfLead, suggestions, summaryPeriod, tally,
  type AppointmentKind, type Person,
} from './online-summary.rules';

/** The leads of one period the report reads; it says so when it reaches it. */
const LEAD_CAP = 20_000;
/** The appointments of one period. */
const APPOINTMENT_CAP = 5_000;
/** A guard on the reads summed in memory, as the Manager Report has. */
const READ_GUARD = 50_000;
/** Rows a figure's list carries to the page (the list says when there are more). */
const LIST_CAP = 1_500;
/** Ads shown with their picture. */
const TOP_ADS = 12;
/** An employee id nobody has: a seller without a record sees nothing rather than everybody. */
const NOBODY = '__nobody__';

export interface SummaryQuery { from?: string; to?: string; group?: string; seller?: string }

interface CohortRow {
  id: string; name: string; arrived: Date; data_source: string | null; online_channel: string | null;
  owner_ids: string[] | null; owner_name: string | null; first_contacted_at: Date | null; response_due_at: Date | null;
  created_at: Date; original_created_at: Date | null; status: string; lost_reason: string | null;
  interested_projects: string[] | null; qual_project: string | null; is_lead: boolean;
}
interface ApptRow {
  id: string; appt_no: string; status: string; meeting_mode: string | null; sale_id: string | null; co_sale_ids: string[] | null;
  lead_id: string | null; day: string; customer: string | null; cancel_reason: string | null;
}
interface CommGroup { day: string; ch: string; by_user: string | null; by_emp: string | null; n: number; reached: number }

/**
 * The Online Pipeline's Summary report (owner, 2026-12-10). Who may read it: the same people as the
 * Online Pipeline itself (OnlineSaleService.viewer). Management (manager, admin, super admin) sees every
 * seller or picks one; anybody else - Online Sale staff - sees only their own figures, and no ad spend,
 * which is the company's and not theirs.
 *
 * About a dozen reads whatever the period: the period's leads, then grouped statements over all of
 * them at once (first entries, appointments, deals, communications, Meta's figures) - never one per
 * lead. The definitions are in online-summary.rules.ts.
 */
@Injectable()
export class OnlineSummaryService {
  private readonly logger = new Logger(OnlineSummaryService.name);

  constructor(private readonly prisma: PrismaService, private readonly online: OnlineSaleService) {}

  async report(user: RequestUser, q: SummaryQuery) {
    const me = await this.online.viewer(user);
    const now = new Date();
    const period = summaryPeriod(q ?? {}, bangkokToday(now));
    const keys = dayRangeFilter(period.from, period.to) as { gte: Date; lt: Date };
    const instants = businessInstants(keys) as { gte: Date; lt: Date };
    const management = can(user, ONLINE_SALE_ROLES);

    // whose figures: management any seller or everybody; anybody else only their own
    const asked = management ? (typeof q?.seller === 'string' ? q.seller.trim() : '') : (me.employeeId ?? NOBODY);
    const seller = asked && asked !== NOBODY
      ? await this.prisma.employee.findUnique({ where: { id: asked }, select: { id: true, name: true, userId: true } })
      : null;
    if (asked && asked !== NOBODY && !seller) throw new BadRequestException('That seller was not found');
    const person: Person | null = asked ? { employeeId: seller?.id ?? NOBODY, userId: seller?.userId ?? null } : null;

    const ctx = await queueContext(this.prisma, me.employeeId, now);
    const reads = new ReadTally(this.logger, 'Online summary report');
    const buckets = bucketsBetween(period.from, period.to, period.group);
    const bucket = (d: Date) => bucketOf(bangkokToday(d), period.group);

    // ── the leads that arrived: the same set as Online Leads under the same dates and seller ─────
    const p = new Params();
    const where = sharedConditions({ origins: [], words: [], arrived: instants, seller: person ? { employeeId: person.employeeId } : null }, p, ctx.showRespondIo);
    // the core of the page: a failure here is an error, not a page of zeros
    const read = await this.prisma.$queryRawUnsafe<CohortRow[]>(
      `SELECT l."id" AS id, l."name" AS name, ${ARRIVED_SQL} AS arrived, l."data_source" AS data_source, l."online_channel" AS online_channel,
        l."owner_ids" AS owner_ids, l."owner_name" AS owner_name, l."first_contacted_at" AS first_contacted_at, l."response_due_at" AS response_due_at,
        l."created_at" AS created_at, l."original_created_at" AS original_created_at, l."status" AS status, l."lost_reason" AS lost_reason,
        l."interested_projects" AS interested_projects, l."qual_project" AS qual_project, ${leadSql(p.add(ctx.pileIds))} AS is_lead
       FROM "customer_leads" l WHERE ${where.join('\n AND ')} ORDER BY ${ARRIVED_SQL}, l."id" LIMIT ${LEAD_CAP + 1}`,
      ...p.values,
    );
    const capped = read.length > LEAD_CAP;
    const cohort = read.slice(0, LEAD_CAP);
    const leads = cohort.filter((l) => l.is_lead);
    const leadIds = leads.map((l) => l.id);

    const stages = await this.prisma.dealStage.findMany({ select: { key: true, isWon: true, isLost: true } }).catch(reads.emptyOn('the deal stages'));
    const wonKeys = new Set(stages.filter((s) => s.isWon).map((s) => s.key));
    const lostKeys = new Set(stages.filter((s) => s.isLost).map((s) => s.key));
    if (!stages.length) { wonKeys.add('completed'); lostKeys.add('cancelled'); }

    const first = firstEntrySql(leadIds, now, ctx.showRespondIo);
    const comms = communicationsSql({ from: instants.gte, to: instants.lt, now, showRespondIo: ctx.showRespondIo, person });
    const [firstRows, leadAppts, leadDeals, zohoProjects, commRow, apptRows, moves] = await Promise.all([
      leadIds.length ? reads.of('first entries', this.prisma.$queryRawUnsafe<{ lead_id: string; first_at: Date }[]>(first.sql, ...first.params), []) : [],
      leadIds.length ? reads.of('appointments of these leads', this.prisma.$queryRawUnsafe<{ lead_id: string; live: boolean; reason: string | null }[]>(
        `SELECT a."lead_id" AS lead_id, bool_or(a."status" <> 'cancelled') AS live,
          (array_agg(COALESCE(NULLIF(btrim(a."cancel_reason"), ''), ev.reason) ORDER BY a."start_time" DESC) FILTER (WHERE a."status" = 'cancelled'))[1] AS reason
         FROM "appointments" a
         LEFT JOIN LATERAL (SELECT NULLIF(btrim(x."reason"), '') AS reason FROM "appointment_events" x
           WHERE x."appointment_id" = a."id" AND x."action" IN ('cancelled', 'postponed') AND COALESCE(btrim(x."reason"), '') <> ''
           ORDER BY x."at" DESC LIMIT 1) ev ON a."status" = 'cancelled'
         WHERE a."deleted_at" IS NULL AND a."lead_id" = ANY ($1::text[])
         GROUP BY a."lead_id"`, leadIds), []) : [],
      leadIds.length ? reads.of('deals of these leads', this.prisma.$queryRawUnsafe<{ lead_id: string; status: string; lost_reason: string | null; objection: string | null }[]>(
        `SELECT b."lead_id" AS lead_id, b."status" AS status, b."lost_reason" AS lost_reason, b."objection" AS objection
         FROM "bookings" b WHERE b."deleted_at" IS NULL AND COALESCE(b."data_scope", '') <> 'legacy' AND b."lead_id" = ANY ($1::text[])
         ORDER BY b."updated_at" DESC`, leadIds), []) : [],
      leadIds.length ? reads.of("Zoho's project interest", this.prisma.$queryRawUnsafe<{ lead_id: string; project: string | null }[]>(
        `SELECT DISTINCT ON (r."customer_lead_id") r."customer_lead_id" AS lead_id, r."data"->>'project' AS project
         FROM "customer_records" r WHERE r."kind" = 'zoho_interest' AND r."customer_lead_id" = ANY ($1::text[])
         ORDER BY r."customer_lead_id", r."created_at" DESC`, leadIds), []) : [],
      reads.of('communications', this.prisma.$queryRawUnsafe<{ groups: CommGroup[]; people: { by_user: string | null; by_emp: string | null; leads: number }[]; leads: number }[]>(comms.sql, ...comms.params), []),
      reads.of('appointments', this.appointments(period, person), []),
      this.prisma.leadStatusHistory.findMany({
        where: { changedAt: instants }, select: { bookingId: true, newStage: true, newSubStatus: true, changedAt: true, reason: true }, take: READ_GUARD,
      }).catch(reads.emptyOn('deal stage changes')),
    ]);

    // ── deals won or not bought in the period, on the Online Pipeline ────────────────────────────
    const settled = latestMovePerDeal(moves
      .map((m) => ({ ...m, move: dealMoveOf(m.newStage, m.newSubStatus, wonKeys, lostKeys) }))
      .filter((m): m is typeof m & { move: DealMove } => m.move === 'closed' || m.move === 'cancelled'));
    const deals = settled.length ? await this.prisma.booking.findMany({
      where: { id: { in: [...new Set(settled.map((m) => m.bookingId))] }, deletedAt: null, NOT: { dataScope: 'legacy' } },
      select: {
        id: true, bookingNo: true, status: true, customerName: true, projectId: true, projectName: true, interestedProjects: true, unit: true, unitCount: true,
        dealType: true, sellingPrice: true, discount: true, rentMonthly: true, rentMonths: true, saleId: true, closerId: true, leadId: true,
        agencyId: true, customerSource: true, lostReason: true, objection: true,
      },
    }).catch(reads.emptyOn('the deals that moved')) : [];
    const dealLeadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];
    const projectIds = [...new Set(deals.map((d) => d.projectId).filter(Boolean))] as string[];
    const [dealLeads, projects] = await Promise.all([
      dealLeadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: dealLeadIds } }, select: { id: true, leadType: true, ownerIds: true, closerIds: true } }).catch(reads.emptyOn('the customers of the deals')) : [],
      projectIds.length ? this.prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('project names')) : [],
    ]);
    const dealLead = new Map(dealLeads.map((l) => [l.id, l]));
    const projectName = new Map(projects.map((x) => [x.id, x.name]));
    const dealAt = new Map(deals.map((d) => [d.id, d]));
    const mineDeal = (d: (typeof deals)[number]) => {
      if (!person) return true;
      const l = d.leadId ? dealLead.get(d.leadId) : undefined;
      return (!!person.userId && (d.saleId === person.userId || d.closerId === person.userId))
        || !!l?.ownerIds?.includes(person.employeeId) || !!l?.closerIds?.includes(person.employeeId);
    };
    const dealRows = settled
      .map((m) => ({ m, d: dealAt.get(m.bookingId) }))
      .filter((x): x is { m: (typeof settled)[number]; d: (typeof deals)[number] } => !!x.d
        && isOnlinePipelineDeal(x.d, (id) => dealLead.get(id)?.leadType === 'online')
        && moveStands(x.m.move, x.d.status, wonKeys, lostKeys) && mineDeal(x.d))
      .map(({ m, d }) => ({
        id: d.id, bookingNo: d.bookingNo, leadId: d.leadId, customer: d.customerName || '—',
        project: d.projectName || (d.projectId ? projectName.get(d.projectId) : null) || d.interestedProjects?.[0] || '—',
        unit: d.unit || null, units: d.unitCount ?? 1, rental: isRental(d), value: isRental(d) ? rentalValueOf(d) : salesValueOf(d),
        won: m.move === 'closed', day: bangkokToday(m.changedAt),
        saleUserId: d.saleId, ownerEmpId: (d.leadId ? dealLead.get(d.leadId)?.ownerIds?.[0] : null) ?? null,
        reason: m.move === 'cancelled' ? (d.lostReason?.trim() || m.reason?.trim() || d.objection?.trim() || NO_REASON) : null,
      }));

    // ── ads: management only, the company's figures whoever is picked ────────────────────────────
    const ads = management ? await this.ads(period, instants, reads) : null;

    // ── who is who: employee ids and user ids, as one person ─────────────────────────────────────
    const commGroups = commRow[0]?.groups ?? [];
    const commPeople = commRow[0]?.people ?? [];
    const empIds = new Set<string>([...leads.flatMap((l) => l.owner_ids ?? []), ...commGroups.map((g) => g.by_emp).filter(Boolean) as string[], ...dealRows.map((d) => d.ownerEmpId).filter(Boolean) as string[]]);
    const userIds = new Set<string>([
      ...commGroups.map((g) => g.by_user).filter(Boolean) as string[],
      ...apptRows.map((a) => a.sale_id).filter(Boolean) as string[],
      ...dealRows.map((d) => d.saleUserId).filter(Boolean) as string[],
    ]);
    const emps = empIds.size || userIds.size ? await this.prisma.employee.findMany({
      where: { OR: [{ id: { in: [...empIds] } }, { userId: { in: [...userIds] } }] }, select: { id: true, name: true, userId: true },
    }).catch(reads.emptyOn('the sellers')) : [];
    const empOfUser = new Map(emps.filter((e) => e.userId).map((e) => [e.userId!, e]));
    const empName = new Map(emps.map((e) => [e.id, e.name]));
    const loneUsers = [...userIds].filter((u) => !empOfUser.has(u));
    const users = loneUsers.length ? await this.prisma.user.findMany({ where: { id: { in: loneUsers } }, select: { id: true, name: true } }).catch(reads.emptyOn('user names')) : [];
    const userName = new Map(users.map((u) => [u.id, u.name]));
    /** One key per person: the employee id, or `user:<id>` for an account with no employee record. */
    const keyOf = (userId: string | null | undefined, empId: string | null | undefined): string | null =>
      empId || (userId ? (empOfUser.get(userId)?.id ?? `user:${userId}`) : null);
    const nameOf = (key: string) => (key.startsWith('user:') ? userName.get(key.slice(5)) : empName.get(key)) ?? 'Unknown';

    // ── leads by source and their time to first entry ────────────────────────────────────────────
    const firstAt = new Map(firstRows.map((r) => [r.lead_id, new Date(r.first_at)]));
    const apptOf = new Map(leadAppts.map((a) => [a.lead_id, a]));
    const dealsOf = new Map<string, typeof leadDeals>();
    for (const d of leadDeals) dealsOf.set(d.lead_id, [...(dealsOf.get(d.lead_id) ?? []), d]);
    const zohoOf = new Map(zohoProjects.map((z) => [z.lead_id, z.project]));
    const facts = leads.map((l) => {
      const at = firstEntryAt(l.first_contacted_at ? new Date(l.first_contacted_at) : null, firstAt.get(l.id) ?? null);
      const theirDeals = dealsOf.get(l.id) ?? [];
      const lost = theirDeals.find((d) => lostKeys.has(d.status));
      return {
        l, origin: onlineOriginOf(l.data_source, l.online_channel, ctx.showRespondIo),
        minutes: at ? minutesBetween(new Date(l.arrived), at) : null,
        appointment: !!apptOf.get(l.id)?.live,
        won: theirDeals.some((d) => wonKeys.has(d.status)),
        withSeller: !!(l.owner_ids?.length || l.owner_name?.trim()),
        reason: noAppointmentReason({
          appointment: apptOf.get(l.id)?.reason, dealLost: lost?.lost_reason, dealObjection: theirDeals.find((d) => d.objection?.trim())?.objection,
          customerLost: l.lost_reason,
        }),
      };
    });
    const bySource = new Map<string, { key: string; leads: number; messages: number; withSeller: number; entered: number; appointment: number; won: number }>();
    const sourceRow = (k: string) => bySource.get(k) ?? bySource.set(k, { key: k, leads: 0, messages: 0, withSeller: 0, entered: 0, appointment: 0, won: 0 }).get(k)!;
    for (const f of facts) {
      const s = sourceRow(f.origin);
      s.leads++;
      if (f.withSeller) s.withSeller++;
      if (f.minutes !== null) s.entered++;
      if (f.appointment) s.appointment++;
      if (f.won) s.won++;
    }
    for (const l of cohort) if (!l.is_lead) sourceRow(onlineOriginOf(l.data_source, l.online_channel, ctx.showRespondIo)).messages++;
    const leadBuckets = new Map(buckets.map((b) => [b, { bucket: b, leads: 0, messages: 0, bySource: {} as Record<string, number>, entryMinutes: [] as number[] }]));
    for (const l of cohort) {
      const b = leadBuckets.get(bucket(new Date(l.arrived)));
      if (!b) continue;
      if (!l.is_lead) { b.messages++; continue; }
      b.leads++;
      const o = onlineOriginOf(l.data_source, l.online_channel, ctx.showRespondIo);
      b.bySource[o] = (b.bySource[o] ?? 0) + 1;
    }
    for (const f of facts) if (f.minutes !== null) leadBuckets.get(bucket(new Date(f.l.arrived)))?.entryMinutes.push(f.minutes);
    const entry = firstEntryStats(facts.map((f) => f.minutes));
    // the 1-hour target, exactly as the Online Dashboard counts it
    const target = responseStats(leads.filter((l) => l.first_contacted_at || !isClosedLeadStatus(l.status)).map((l) => ({
      responseDueAt: l.response_due_at, firstContactedAt: l.first_contacted_at, createdAt: l.created_at, originalCreatedAt: l.original_created_at,
    })), now);

    // ── communications ───────────────────────────────────────────────────────────────────────────
    const commBuckets = new Map(buckets.map((b) => [b, { bucket: b, total: 0, byChannel: {} as Record<string, number> }]));
    const byChannel = new Map<string, { key: string; count: number; reached: number }>();
    const byPerson = new Map<string, { key: string; count: number; reached: number; leads: number; byChannel: Record<string, number> }>();
    let unattributed = 0;
    for (const g of commGroups) {
      const b = commBuckets.get(bucketOf(g.day, period.group));
      if (b) { b.total += g.n; b.byChannel[g.ch] = (b.byChannel[g.ch] ?? 0) + g.n; }
      const c = byChannel.get(g.ch) ?? { key: g.ch, count: 0, reached: 0 };
      c.count += g.n; c.reached += g.reached;
      byChannel.set(g.ch, c);
      const k = keyOf(g.by_user, g.by_emp);
      if (!k) { unattributed += g.n; continue; }
      const r = byPerson.get(k) ?? { key: k, count: 0, reached: 0, leads: 0, byChannel: {} };
      r.count += g.n; r.reached += g.reached; r.byChannel[g.ch] = (r.byChannel[g.ch] ?? 0) + g.n;
      byPerson.set(k, r);
    }
    for (const pl of commPeople) {
      const k = keyOf(pl.by_user, pl.by_emp);
      const r = k ? byPerson.get(k) : undefined;
      // one person under both of their ids is two lines here; the larger is the nearer figure
      if (r) r.leads = Math.max(r.leads, pl.leads);
    }

    // ── appointments in the period ───────────────────────────────────────────────────────────────
    const kinds: AppointmentKind[] = ['viewing', 'sales', 'other'];
    const blank = () => ({ booked: 0, held: 0, open: 0, noShow: 0, cancelled: 0 });
    const apptFig = Object.fromEntries(kinds.map((k) => [k, blank()])) as Record<AppointmentKind, ReturnType<typeof blank>>;
    const apptBuckets = new Map(buckets.map((b) => [b, { bucket: b, viewing: 0, sales: 0, other: 0, held: 0 }]));
    let due = 0;
    let noShows = 0;
    const todayKey = bangkokToday(now);
    for (const a of apptRows) {
      const k = appointmentKind({ meetingMode: a.meeting_mode });
      const s = appointmentState(a.status);
      const f = apptFig[k];
      if (s === 'cancelled') { f.cancelled++; continue; }
      f.booked++;
      if (s === 'held') f.held++; else if (s === 'no_show') f.noShow++; else f.open++;
      if (s === 'held' || s === 'no_show' || a.day < todayKey) due++;
      if (s === 'no_show') noShows++;
      const b = apptBuckets.get(bucketOf(a.day, period.group));
      if (b) { b[k]++; if (s === 'held') b.held++; }
    }

    // ── deals ────────────────────────────────────────────────────────────────────────────────────
    const won = dealRows.filter((d) => d.won && !d.rental);
    const rented = dealRows.filter((d) => d.won && d.rental);
    const notBought = dealRows.filter((d) => !d.won);
    const dealBuckets = new Map(buckets.map((b) => [b, { bucket: b, unitsWon: 0, rentals: 0, notBought: 0 }]));
    for (const d of dealRows) {
      const b = dealBuckets.get(bucketOf(d.day, period.group));
      if (!b) continue;
      if (!d.won) b.notBought += d.units; else if (d.rental) b.rentals += d.units; else b.unitsWon += d.units;
    }
    const sumUnits = (rows: typeof dealRows) => rows.reduce((n, d) => n + d.units, 0);

    // ── each seller's production ─────────────────────────────────────────────────────────────────
    const sellers = new Map<string, {
      key: string; leads: number; entered: number; within1h: number; minutes: number[]; noAppointment: number; withAppointment: number;
      communications: number; reached: number; customersContacted: number; viewings: number; salesAppointments: number; held: number;
      unitsWon: number; rentals: number; notBought: number;
    }>();
    const sellerRow = (k: string) => sellers.get(k) ?? sellers.set(k, {
      key: k, leads: 0, entered: 0, within1h: 0, minutes: [], noAppointment: 0, withAppointment: 0, communications: 0, reached: 0, customersContacted: 0,
      viewings: 0, salesAppointments: 0, held: 0, unitsWon: 0, rentals: 0, notBought: 0,
    }).get(k)!;
    const counts = (k: string | null): k is string => !!k && (!person || k === person.employeeId || (!!person.userId && k === `user:${person.userId}`));
    for (const f of facts) {
      // a lead two sellers hold counts for each of them
      for (const e of new Set(f.l.owner_ids ?? [])) {
        if (!counts(e)) continue;
        const r = sellerRow(e);
        r.leads++;
        if (f.minutes !== null) { r.entered++; r.minutes.push(f.minutes); if (f.minutes <= 60) r.within1h++; }
        if (f.appointment) r.withAppointment++; else r.noAppointment++;
      }
    }
    for (const c of byPerson.values()) {
      if (!counts(c.key)) continue;
      const r = sellerRow(c.key);
      r.communications += c.count; r.reached += c.reached; r.customersContacted = c.leads;
    }
    for (const a of apptRows) {
      const k = keyOf(a.sale_id, null);
      const s = appointmentState(a.status);
      if (!counts(k) || s === 'cancelled') continue;
      const r = sellerRow(k);
      const kind = appointmentKind({ meetingMode: a.meeting_mode });
      if (kind === 'viewing') r.viewings++; else if (kind === 'sales') r.salesAppointments++;
      if (s === 'held') r.held++;
    }
    for (const d of dealRows) {
      const k = keyOf(d.saleUserId, null) ?? d.ownerEmpId;
      if (!counts(k)) continue;
      const r = sellerRow(k);
      if (!d.won) r.notBought += d.units; else if (d.rental) r.rentals += d.units; else r.unitsWon += d.units;
    }
    const sellerRows = [...sellers.values()]
      .map(({ minutes, ...r }) => ({ ...r, name: nameOf(r.key), employeeId: r.key.startsWith('user:') ? null : r.key, medianFirstEntryMinutes: firstEntryStats(minutes).medianMinutes }))
      .sort((a, b) => b.leads - a.leads || b.communications - a.communications || a.name.localeCompare(b.name));

    // ── why no appointment ───────────────────────────────────────────────────────────────────────
    const without = facts.filter((f) => !f.appointment);
    const reasons = groupReasons(without.map((f) => f.reason));
    const sellerNameOf = (l: CohortRow) => (l.owner_ids ?? []).map((e) => empName.get(e)).filter(Boolean).join(', ') || l.owner_name?.trim() || null;

    // ── what to do about it ──────────────────────────────────────────────────────────────────────
    const sourceRows = [...bySource.values()].sort((a, b) => b.leads - a.leads || b.messages - a.messages);
    const originName = new Map(onlineOrigins(ctx.showRespondIo).map((o) => [o.key, o.label]));
    const advice = suggestions({
      leads: leads.length,
      noSeller: facts.filter((f) => !f.withSeller).length,
      firstEntry: entry,
      sources: sourceRows.map((s) => ({ label: originName.get(s.key) ?? s.key, leads: s.leads, appointment: s.appointment })),
      campaigns: ads?.campaigns.map((c) => ({ name: c.name, spend: c.spend, leads: c.leads, appointments: c.appointments })) ?? null,
      sellers: sellerRows.map((s) => ({ name: s.name, leads: s.leads, appointments: s.withAppointment })),
      appointments: { due, noShow: noShows },
      noAppointment: { leads: without.length, noReason: without.filter((f) => f.reason.source === 'none').length },
    });

    return {
      from: period.from, to: period.to, days: period.days, group: period.group, buckets,
      scope: { management, seller: seller ? { id: seller.id, name: seller.name } : null, own: !management },
      capped, leadCap: LEAD_CAP,
      leads: {
        total: leads.length,
        messages: cohort.length - leads.length,
        withSeller: facts.filter((f) => f.withSeller).length,
        appointment: facts.filter((f) => f.appointment).length,
        won: facts.filter((f) => f.won).length,
        bySource: sourceRows,
        byBucket: [...leadBuckets.values()].map(({ entryMinutes: _m, ...b }) => b),
      },
      firstEntry: {
        ...entry,
        target,
        byBucket: [...leadBuckets.values()].map((b) => ({ bucket: b.bucket, medianMinutes: firstEntryStats(b.entryMinutes).medianMinutes, entered: b.entryMinutes.length })),
      },
      communications: {
        total: [...byChannel.values()].reduce((n, c) => n + c.count, 0),
        reached: [...byChannel.values()].reduce((n, c) => n + c.reached, 0),
        customers: commRow[0]?.leads ?? 0,
        unattributed,
        byChannel: CHANNELS.map((c) => byChannel.get(c.key)).filter((c): c is NonNullable<typeof c> => !!c && c.count > 0),
        byBucket: [...commBuckets.values()],
        byPerson: [...byPerson.values()].filter((r) => counts(r.key)).map((r) => ({ ...r, name: nameOf(r.key) })).sort((a, b) => b.count - a.count),
      },
      appointments: {
        capped: apptRows.length >= APPOINTMENT_CAP,
        ...apptFig,
        due, noShow: noShows,
        byBucket: [...apptBuckets.values()],
        // nothing on an appointment says it is about renting, so there is no figure to give
        rental: null,
      },
      deals: {
        won: { deals: won.length, units: sumUnits(won), value: sumMoney(won.map((d) => d.value)) },
        rentals: { deals: rented.length, units: sumUnits(rented), value: sumMoney(rented.map((d) => d.value)) },
        notBought: { deals: notBought.length, units: sumUnits(notBought) },
        lostReasons: tally(notBought.map((d) => ({ name: d.reason ?? NO_REASON }))).slice(0, 12),
        byBucket: [...dealBuckets.values()],
      },
      projects: {
        interest: tally(leads.flatMap((l) => projectsOfLead({ interestedProjects: l.interested_projects, qualProject: l.qual_project }, zohoOf.get(l.id)).map((name) => ({ name })))).slice(0, 15),
        noInterest: leads.filter((l) => !projectsOfLead({ interestedProjects: l.interested_projects, qualProject: l.qual_project }, zohoOf.get(l.id)).length).length,
        bought: tally(won.map((d) => ({ name: d.project, n: d.units }))).slice(0, 15),
      },
      ads,
      sellers: sellerRows,
      noAppointment: { leads: without.length, reasons },
      suggestions: advice,
      lists: {
        cap: LIST_CAP,
        appointments: apptRows.slice(0, LIST_CAP).map((a) => ({
          id: a.id, apptNo: a.appt_no, day: a.day, customer: a.customer, leadId: a.lead_id, kind: appointmentKind({ meetingMode: a.meeting_mode }),
          state: appointmentState(a.status), seller: a.sale_id ? nameOf(keyOf(a.sale_id, null)!) : null, reason: a.cancel_reason,
        })),
        deals: dealRows.slice(0, LIST_CAP).map((d) => ({
          id: d.id, bookingNo: d.bookingNo, day: d.day, customer: d.customer, leadId: d.leadId, project: d.project, unit: d.unit, units: d.units,
          rental: d.rental, won: d.won, value: d.value, reason: d.reason,
          seller: (() => { const k = keyOf(d.saleUserId, null) ?? d.ownerEmpId; return k ? nameOf(k) : null; })(),
        })),
        noAppointment: without.slice(0, LIST_CAP).map((f) => ({ id: f.l.id, name: f.l.name, origin: f.origin, seller: sellerNameOf(f.l), reason: f.reason.reason, source: f.reason.source })),
        noEntry: facts.filter((f) => f.minutes === null).slice(0, LIST_CAP).map((f) => ({ id: f.l.id, name: f.l.name, origin: f.origin, seller: sellerNameOf(f.l), arrived: f.l.arrived })),
      },
      ...reads.status,
    };
  }

  /** Appointments dated in the period on online customers (or booked as direct online without one). */
  private async appointments(period: { from: string; to: string }, person: Person | null): Promise<ApptRow[]> {
    const p = new Params();
    const mine = person ? ` AND (a."sale_id" = ${p.add(person.userId ?? NOBODY)} OR ${p.add(person.userId ?? NOBODY)} = ANY (a."co_sale_ids"))` : '';
    // `appt_date` is a DATE: compared with the days themselves, never with instants
    return this.prisma.$queryRawUnsafe<ApptRow[]>(
      `SELECT a."id" AS id, a."appt_no" AS appt_no, a."status" AS status, a."meeting_mode" AS meeting_mode, a."sale_id" AS sale_id,
        a."co_sale_ids" AS co_sale_ids, a."lead_id" AS lead_id, to_char(a."appt_date", 'YYYY-MM-DD') AS day,
        COALESCE(l."name", a."customer_name", a."contact_person") AS customer, a."cancel_reason" AS cancel_reason
       FROM "appointments" a LEFT JOIN "customer_leads" l ON l."id" = a."lead_id"
       WHERE a."deleted_at" IS NULL AND a."appt_date" >= ${p.add(period.from)}::date AND a."appt_date" <= ${p.add(period.to)}::date
         AND ((a."lead_id" IS NOT NULL AND ${ONLINE_SQL}) OR (a."lead_id" IS NULL AND a."source" = 'direct' AND a."direct_channel" = 'online'))${mine}
       ORDER BY a."appt_date", a."start_time", a."id" LIMIT ${APPOINTMENT_CAP}`,
      ...p.values,
    );
  }

  /**
   * Meta's spend by day and campaign (campaign rows, as the Marketing Report totals them), the ads with
   * their picture (ad rows), and what Agency Care holds for the people each campaign brought: only Lead
   * Ads leads carry a campaign, so a campaign's leads and appointments are those, never guessed.
   */
  private async ads(period: { from: string; to: string; group: 'day' | 'week' | 'month' }, instants: { gte: Date; lt: Date }, reads: ReadTally) {
    const dates = { gte: period.from, lte: period.to };
    const [campaignRows, adGroups, lastSync, events] = await Promise.all([
      this.prisma.metaAdInsight.findMany({
        where: { level: 'campaign', date: dates },
        select: { date: true, campaignId: true, campaign: true, account: true, spend: true, impressions: true, clicks: true, leads: true }, take: READ_GUARD,
      }).catch(reads.emptyOn('ad spend')),
      this.prisma.metaAdInsight.groupBy({
        by: ['adId', 'ad', 'campaignId', 'campaign', 'account'], where: { level: 'ad', date: dates },
        _sum: { spend: true, impressions: true, clicks: true, leads: true },
      }).catch(reads.emptyOn('ads')),
      this.prisma.metaAdInsight.findFirst({ orderBy: { date: 'desc' }, select: { date: true, syncedAt: true } }).catch(reads.nullOn('ad spend')),
      this.prisma.metaLeadEvent.findMany({
        where: { leadCreatedAt: instants, customerLeadId: { not: null }, outcome: { notIn: ['error', 'pending'] } },
        select: { campaignId: true, adId: true, customerLeadId: true }, take: READ_GUARD,
      }).catch(reads.emptyOn('Lead Ads leads')),
    ]);
    const people = [...new Set(events.map((e) => e.customerLeadId!))];
    const withAppt = people.length ? new Set((await reads.of('appointments of Lead Ads leads', this.prisma.$queryRawUnsafe<{ lead_id: string }[]>(
      `SELECT DISTINCT a."lead_id" AS lead_id FROM "appointments" a WHERE a."deleted_at" IS NULL AND a."status" <> 'cancelled' AND a."lead_id" = ANY ($1::text[])`, people,
    ), [])).map((r) => r.lead_id)) : new Set<string>();
    const leadsBy = (key: 'campaignId' | 'adId') => {
      const m = new Map<string, Set<string>>();
      for (const e of events) { const k = e[key]; if (k) m.set(k, (m.get(k) ?? new Set()).add(e.customerLeadId!)); }
      return m;
    };
    const byCampaignLeads = leadsBy('campaignId');
    const byAdLeads = leadsBy('adId');
    const apptsAmong = (s: Set<string> | undefined) => [...(s ?? [])].filter((id) => withAppt.has(id)).length;

    const spendBuckets = new Map(bucketsBetween(period.from, period.to, period.group).map((b) => [b, { bucket: b, spend: 0 }]));
    const campaigns = new Map<string, { campaignId: string; name: string; account: string; spend: number; impressions: number; clicks: number; metaLeads: number }>();
    for (const r of campaignRows) {
      const b = spendBuckets.get(bucketOf(r.date, period.group));
      if (b) b.spend += Number(r.spend);
      const c = campaigns.get(r.campaignId) ?? { campaignId: r.campaignId, name: r.campaign || r.campaignId, account: r.account, spend: 0, impressions: 0, clicks: 0, metaLeads: 0 };
      c.spend += Number(r.spend); c.impressions += r.impressions; c.clicks += r.clicks; c.metaLeads += r.leads;
      campaigns.set(r.campaignId, c);
    }
    const costPer = (spend: number, n: number) => (n > 0 ? Math.round((spend / n) * 100) / 100 : null);
    const campaignOut = [...campaigns.values()].map((c) => {
      const spend = Math.round(c.spend * 100) / 100;
      const leads = byCampaignLeads.get(c.campaignId)?.size ?? 0;
      const appointments = apptsAmong(byCampaignLeads.get(c.campaignId));
      return { ...c, spend, leads, appointments, costPerLead: costPer(spend, leads), costPerAppointment: costPer(spend, appointments) };
    }).sort((a, b) => b.spend - a.spend);

    const top = [...adGroups].sort((a, b) => Number(b._sum.spend ?? 0) - Number(a._sum.spend ?? 0)).slice(0, TOP_ADS);
    const creatives = top.length ? await this.prisma.metaAdObject.findMany({
      where: { level: 'ad', metaId: { in: top.map((a) => a.adId) } }, select: { metaId: true, creative: true, effectiveStatus: true },
    }).catch(reads.emptyOn('ad pictures')) : [];
    const creativeOf = new Map(creatives.map((c) => [c.metaId, c]));
    const spend = sumMoney(campaignOut.map((c) => c.spend));
    return {
      hasData: campaignRows.length > 0,
      lastDate: lastSync?.date ?? null,
      lastSyncedAt: lastSync?.syncedAt ? lastSync.syncedAt.toISOString() : null,
      spend,
      impressions: campaignOut.reduce((n, c) => n + c.impressions, 0),
      clicks: campaignOut.reduce((n, c) => n + c.clicks, 0),
      metaLeads: campaignOut.reduce((n, c) => n + c.metaLeads, 0),
      leads: people.length,
      appointments: withAppt.size,
      costPerLead: costPer(spend, people.length),
      costPerAppointment: costPer(spend, withAppt.size),
      byBucket: [...spendBuckets.values()].map((b) => ({ bucket: b.bucket, spend: Math.round(b.spend * 100) / 100 })),
      campaigns: campaignOut,
      ads: top.map((a) => {
        const c = creativeOf.get(a.adId);
        const cr = (c?.creative ?? null) as { title?: string | null; body?: string | null; thumbnailUrl?: string | null } | null;
        const leads = byAdLeads.get(a.adId)?.size ?? 0;
        return {
          adId: a.adId, ad: a.ad || a.adId, campaign: a.campaign, account: a.account,
          spend: Math.round(Number(a._sum.spend ?? 0) * 100) / 100, impressions: a._sum.impressions ?? 0, clicks: a._sum.clicks ?? 0, metaLeads: a._sum.leads ?? 0,
          leads, appointments: apptsAmong(byAdLeads.get(a.adId)),
          title: cr?.title ?? null, thumbnailUrl: cr?.thumbnailUrl ?? null, status: c?.effectiveStatus ?? null,
        };
      }),
    };
  }
}
