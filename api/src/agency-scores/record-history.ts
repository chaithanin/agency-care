import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { seenBy } from '../task/task-private.rules';
import { activityContext, activityCut, activityEntries, activityReads, readActivityRows, readWritten, type ActivityRows, type DealRow } from '../deals/deal-activity';
import { foldBareEdits, type ActivityEntry } from '../deals/deal-activity.rules';
import { historyPeople, withRoles, type WorkRoles } from './record-history.rules';

/**
 * What happened with one customer, or on one deal, and who did it as the seller or the closer
 * (owner, 2026-12-15, Agencies → Scores: the list behind a number should show "the activity history
 * by seller and closer for that customer/deal, so a manager can see what happened on the deal").
 *
 * The history is the deal dialog's own (deals/deal-activity.ts): the same rows, in the same words, so
 * the two cannot tell a manager different stories. Added here: a customer is read with all of its
 * deals together, and each entry says whether its person was the seller or the closer.
 *
 * Reads only. The caller checks who may ask (agency-scores.controller).
 */

export interface HistoryOf { customerId?: string | null; dealId?: string | null }

/** Rows read of one source. A history longer than this says so. */
const READ_MAX = 300;
/** Deals of one customer read together, newest first. */
const DEALS_MAX = 20;

const DEAL_SELECT = {
  id: true, leadId: true, agencyId: true, bookingNo: true, dealName: true, customerName: true, saleId: true, closerId: true, status: true, subStatus: true,
  projectId: true, projectName: true, unit: true, unitIds: true, holdNote: true, holdNoteAt: true, holdNoteById: true, nextFollowUpAt: true, expireDate: true, soldAt: true,
} as const;

/** The customer's own part of the history belongs to no one deal. */
const NO_DEAL = { holdNote: null, holdNoteAt: null, holdNoteById: null } as DealRow;

const uniq = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((x): x is string => !!x))];

export async function loadRecordHistory(prisma: PrismaService, user: RequestUser | undefined, of: HistoryOf) {
  const asked = of.dealId
    ? await prisma.booking.findFirst({ where: { id: of.dealId, deletedAt: null }, select: DEAL_SELECT })
    : null;
  if (of.dealId && !asked && !of.customerId) throw new NotFoundException('This deal is no longer in the system.');
  const leadId = asked?.leadId ?? of.customerId ?? null;
  // without either, `leadId: null` below would be every deal that has no customer
  if (!asked && !leadId) throw new NotFoundException('Which customer or deal?');
  const [lead, deals] = await Promise.all([
    leadId ? prisma.customerLead.findUnique({ where: { id: leadId }, select: { id: true, name: true, agencyId: true, ownerIds: true, closerIds: true } }) : null,
    // asked about a deal: that deal, as its own dialog shows it; about a customer: every deal of theirs
    asked ? [asked] : prisma.booking.findMany({ where: { leadId, deletedAt: null }, select: DEAL_SELECT, orderBy: { createdAt: 'desc' }, take: DEALS_MAX }),
  ]);
  if (!asked && !lead) throw new NotFoundException('This customer is no longer in the system.');

  const { tally, read } = activityReads();
  const seenTasks = await seenBy(prisma, user?.id);
  const scope = { dealIds: deals.map((d) => d.id), leadIds: lead ? [lead.id] : [], take: READ_MAX };
  // the seller reports the activity rows do not hold: the deal's note, task reports, meeting reports (2026-12-30)
  const [rows, written] = await Promise.all([readActivityRows(prisma, read, scope), readWritten(prisma, read, scope, seenTasks)]);
  const ctx = await activityContext(prisma, read, rows, deals, seenTasks);

  // ── each deal's part, then the customer's own, so nothing is told twice ──
  const none: ActivityRows = { visits: [], logs: [], reassigns: [], followUps: [], records: [], talks: [], calls: [] };
  const listed = new Set(deals.map((d) => d.id));
  const parts: { dealId: string | null; entries: ActivityEntry[] }[] = [
    ...deals.map((d) => ({
      dealId: d.id,
      entries: activityEntries(d, {
        ...none,
        visits: rows.visits.filter((v) => v.bookingId === d.id),
        logs: rows.logs.filter((l) => l.entityId === d.id),
        followUps: rows.followUps.filter((f) => f.bookingId === d.id),
      }, ctx),
    })),
    {
      dealId: null,
      entries: activityEntries(NO_DEAL, {
        ...none,
        visits: rows.visits.filter((v) => !v.bookingId || !listed.has(v.bookingId)),
        reassigns: rows.reassigns, records: rows.records, talks: rows.talks, calls: rows.calls,
      }, ctx),
    },
  ];
  const entries = [
    // 'hold-note' is the one id a deal's history does not make unique by itself: two deals can each have one
    ...parts.flatMap((p) => foldBareEdits(p.entries).map((e) => ({ ...e, id: e.id === 'hold-note' ? `hold-note-${p.dealId}` : e.id, dealId: p.dealId }))),
    ...written.entries,
  ].sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id));

  // ── who the sellers and the closers are ──
  const empIds = uniq([...(lead?.ownerIds ?? []), ...(lead?.closerIds ?? [])]);
  const userIds = uniq([...deals.flatMap((d) => [d.saleId, d.closerId]), ...entries.map((e) => e.byId)]);
  const projectIds = uniq(deals.map((d) => d.projectId));
  const [employees, users, stages, projects] = await Promise.all([
    read('names', async () => (empIds.length ? prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true, userId: true, photoUrl: true, user: { select: { photoUrl: true } } } }) : [])),
    read('names', async () => (userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, photoUrl: true, role: true } }) : [])),
    read('stages', () => prisma.dealStage.findMany({ select: { key: true, label: true } })),
    read('projects', async () => (projectIds.length ? prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [])),
  ]);
  const person = new Map(users.map((u) => [u.id, u]));
  const emp = new Map(employees.map((e) => [e.id, e]));
  const ofEmployee = (id: string) => { const e = emp.get(id); return e ? [{ userId: e.userId, name: e.name, photoUrl: e.photoUrl || e.user?.photoUrl || null }] : []; };
  const ofUser = (id: string | null) => { const u = id ? person.get(id) : undefined; return u ? [{ userId: u.id, name: u.name, photoUrl: u.photoUrl ?? null }] : []; };
  const roles: WorkRoles = {
    sellers: [...deals.flatMap((d) => ofUser(d.saleId)), ...(lead?.ownerIds ?? []).flatMap(ofEmployee)],
    closers: [...deals.flatMap((d) => ofUser(d.closerId)), ...(lead?.closerIds ?? []).flatMap(ofEmployee)],
    accountRole: new Map(users.map((u) => [u.id, String(u.role)])),
  };
  const told = withRoles(entries, roles);

  const stage = new Map(stages.map((s) => [s.key, s.label]));
  const project = new Map(projects.map((p) => [p.id, p.name]));
  return {
    customer: lead ? { id: lead.id, name: lead.name } : null,
    agencyId: asked?.agencyId ?? lead?.agencyId ?? null,
    deals: deals.map((d) => ({
      id: d.id,
      title: [d.projectId ? project.get(d.projectId) ?? d.projectName : d.projectName, d.unit ? `unit ${d.unit}` : null].filter(Boolean).join(' · ')
        || d.dealName || d.customerName || d.bookingNo,
      bookingNo: d.bookingNo,
      stage: stage.get(d.status) ?? d.status,
    })),
    people: historyPeople(told, roles),
    entries: told,
    cut: activityCut(rows, READ_MAX) || written.cut || (!asked && deals.length >= DEALS_MAX),
    missing: tally.missing,
  };
}
