import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { flow2Ids } from '../material-requisition/flow2.shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { CustomerSightService } from '../common/customer-sight';
import { sightIds } from '../common/sight-ids';
import { effectiveRole } from '../common/role-access';
import { bangkokToday, businessInstants, endOfDayExclusive, parseDayUTC } from '../common/day-range';
import { describeAudit } from '../audit-logs/describe-audit.rules';
import { AD_STAGE_LABEL } from '../advertising/advertising-stages';
import { AD_REQUEST_ENTITY } from '../advertising/advertising.service';
import { AD_TASK_SOURCE, MATERIAL_TASK_SOURCE } from '../agency-request-task/agency-request-task.rules';
import {
  MATERIAL_REQUEST_ENTITY, MATERIAL_STAGE_LABEL, type MaterialActor, canFulfil, canSeeMaterialRequest, itemsSummary, storedItems,
} from '../material-request/material-request.rules';
import { TEAM_REQUEST_WHERE, groupTeamRequests, teamRequestProgress } from '../task/agency-team-request.rules';
import { seenBy } from '../task/task-private.rules';
import {
  APPROVAL_STAGES, CLOSED_STAGES, MAX_QUERY, NOT_SENT, REQUEST_KINDS,
  type ActivityEntry, type Answer, type PersonRef, type RequestKind, type RequestRecord, type RequestRow, type StatusFilter, type Viewer,
  adStepText, approvalStepText, approvalSteps, compareRows, inRange, inSight, isOpenStage, likePattern, matchesQuery, materialStepText,
  mergeActivity, rowKey, stageMatches, toRow, withAgencyContact,
} from './agency-requests.rules';
import { agencyContactDefault } from './agency-request-types.rules';
import { salesSupportAskedBy, salesSupportTypeName } from '../sales-support/sales-support.rules';

/** The help requests this page lists: General Request Support (help-request.service.ts HELP_CATEGORIES). */
const SUPPORT_CATEGORY = 'general_support';
const HELP_ENTITY = 'help_request';
/** Each kind returns at most this many, newest first - the cap the kinds' own lists use. */
export const KIND_CAP = 500;
/** A team request is several tasks; the cap `GET /tasks/team-requests` reads. */
const TEAM_TASK_CAP = 2000;

const HELP_STATUS_LABEL: Record<string, string> = {
  pending: 'Pending', accepted: 'Accepted', in_progress: 'In progress', waiting: 'Waiting',
  completed: 'Completed', cancelled: 'Cancelled', rejected: 'Rejected',
};
const TEAM_STATUS_LABEL: Record<string, string> = { pending: 'Pending', in_progress: 'In progress', done: 'Done', cancelled: 'Cancelled' };
const APPROVAL_STAGE_LABEL: Record<string, string> = { pending_approval: 'Waiting for approval', draft: 'Sent back', approved: 'Approved' };
/** Who answers a help request sent to a role, in words. */
const roleWords = (r: string) => r.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** The viewer, with what the loaders need beyond the access rule. */
interface Seer extends Viewer {
  user: RequestUser;
  actor: MaterialActor;
  /** May work any help request (help-request.service.ts `isHandler`). */
  helpHandler: boolean;
  /** Role and team keys as plain values, for the database filter on help requests. */
  roles: string[];
  teams: string[];
}

interface LoadOpts {
  status: StatusFilter;
  range?: { gte?: Date; lt?: Date };
  /** Only these ids (one request's activity). */
  ids?: string[];
  /** Skip the database half of the access rule: the caller checks the row itself. */
  unscoped?: boolean;
}

interface Loaded { rows: RequestRecord[]; capped: boolean }

export interface ListQuery { status?: string; q?: string; from?: string; to?: string; kind?: string }

/**
 * Agency Requests and Agency Approvals as one list, and one activity record per request (owner,
 * 2026-12-10). The rules - age, urgency, who may see what, the search - are in
 * agency-requests.rules.ts; this reads the five kinds and hands their rows to them.
 *
 * It changes nothing: every action stays on the kind's own page and route.
 */
@Injectable()
export class AgencyRequestsService {
  private readonly logger = new Logger(AgencyRequestsService.name);

  constructor(private prisma: PrismaService, private sight: CustomerSightService) {}

  // ─── who is asking ─────────────────────────────────────────────────────────

  async viewerOf(user: RequestUser): Promise<Seer> {
    const s = await this.sight.sightFor(user);
    const emp = await this.prisma.employee.findFirst({
      where: user.employeeId ? { id: user.employeeId } : { userId: user.id },
      select: { id: true, position: true, teamId: true },
    }).catch(() => null);
    const ids = s.all ? null : await sightIds(this.prisma, s);
    const role = effectiveRole(user);
    const actor: MaterialActor = { userId: user.id, role, position: emp?.position ?? null, name: user.name ?? null };
    const roles = [...new Set([user.role, user.activeRole, emp?.position].filter((x): x is NonNullable<typeof x> => !!x).map(String))];
    const teams = [...new Set([emp?.teamId, ...(s.all ? [] : s.teamIds)].filter((x): x is string => !!x))];
    const keys = [
      ...roles.map((r) => `role:${r}`),
      ...teams.map((t) => `team:${t}`),
      ...(s.all ? ['managers'] : []),
      ...(canFulfil(actor) ? ['fulfilment'] : []),
    ];
    return {
      all: s.all,
      agencyIds: new Set(ids && !ids.all ? ids.agencyIds : []),
      userId: user.id,
      employeeId: emp?.id ?? null,
      keys,
      user,
      actor,
      helpHandler: ['closer', 'manager', 'admin', 'super_admin'].includes(String(user.role ?? user.activeRole ?? '')),
      roles,
      teams,
    };
  }

  // ─── the list ──────────────────────────────────────────────────────────────

  async list(user: RequestUser, query: ListQuery) {
    const status: StatusFilter = query.status === 'closed' || query.status === 'all' ? query.status : 'open';
    const kinds = REQUEST_KINDS.filter((k) => !query.kind || query.kind === k);
    const gte = parseDayUTC(query.from);
    const lt = endOfDayExclusive(query.to);
    const range = gte || lt ? businessInstants({ ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) }) : undefined;
    const q = String(query.q ?? '').trim().slice(0, MAX_QUERY);
    const viewer = await this.viewerOf(user);
    const now = new Date();

    const settled = await Promise.allSettled(kinds.map((k) => this.load(k, viewer, { status, range })));
    const loaded: RequestRecord[] = [];
    const capped: RequestKind[] = [];
    const failed: { kind: RequestKind; error: string }[] = [];
    settled.forEach((s, i) => {
      if (s.status === 'fulfilled') {
        // the rule and the filter, row by row, whatever the database let through
        loaded.push(...s.value.rows.filter((r) => inSight(r, viewer) && stageMatches(r.kind, r.stage, status)));
        if (s.value.capped) capped.push(kinds[i]);
      } else {
        this.logger.warn(`agency requests: ${kinds[i]} not loaded - ${(s.reason as Error)?.message ?? s.reason}`);
        failed.push({ kind: kinds[i], error: 'Could not be loaded' });
      }
    });
    // who to contact, before the search, so a contact's name finds its requests (2026-12-15)
    const records = await this.withContacts(loaded, viewer);

    let rows: RequestRow[];
    if (q) {
      const fromHistory = await this.historyHits(records, q);
      rows = records
        .filter((r) => matchesQuery(r, q) || fromHistory.has(rowKey(r.kind, r.id)))
        .map((r) => toRow(r, now, !matchesQuery(r, q)));
    } else {
      rows = records.map((r) => toRow(r, now));
    }
    rows.sort(compareRows);
    return { status, rows, capped, failed, now };
  }

  /** One kind's rows, before the access rule is applied row by row. */
  private load(kind: RequestKind, viewer: Seer, opts: LoadOpts): Promise<Loaded> {
    switch (kind) {
      case 'approval': return this.approvals(viewer, opts);
      case 'team': return this.team(viewer, opts);
      case 'advertising': return this.advertising(viewer, opts);
      case 'materials': return this.materials(viewer, opts);
      default: return this.support(viewer, opts);
    }
  }

  /** The stage filter for the database. */
  private stageWhere(kind: RequestKind, status: StatusFilter) {
    if (status === 'all') return {};
    return status === 'closed' ? { in: [...CLOSED_STAGES[kind]] } : { notIn: [...CLOSED_STAGES[kind]] };
  }

  private async userNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const uniq = [...new Set(ids.filter((x): x is string => !!x))];
    if (!uniq.length) return new Map();
    const rows = await this.prisma.user.findMany({ where: { id: { in: uniq } }, select: { id: true, name: true } }).catch(() => []);
    return new Map(rows.map((u) => [u.id, u.name]));
  }

  /** Staff records by either id: tasks keep an Employee id where other records keep a User id. */
  private async staff(ids: (string | null | undefined)[]) {
    const uniq = [...new Set(ids.filter((x): x is string => !!x))];
    const byAny = new Map<string, PersonRef>();
    if (!uniq.length) return byAny;
    const rows = await this.prisma.employee.findMany({
      where: { OR: [{ id: { in: uniq } }, { userId: { in: uniq } }] }, select: { id: true, userId: true, name: true },
    }).catch(() => []);
    for (const e of rows) {
      const p: PersonRef = { name: e.name, employeeId: e.id, userId: e.userId };
      byAny.set(e.id, p);
      if (e.userId) byAny.set(e.userId, p);
    }
    return byAny;
  }

  private async agencies(ids: (string | null | undefined)[]) {
    const uniq = [...new Set(ids.filter((x): x is string => !!x))];
    if (!uniq.length) return new Map<string, { name: string; code: string | null }>();
    const rows = await this.prisma.agency.findMany({ where: { id: { in: uniq } }, select: { id: true, name: true, code: true } }).catch(() => []);
    return new Map(rows.map((a) => [a.id, { name: a.name, code: a.code }]));
  }

  /**
   * Each row's contact: the one kept on the request, else the agency's own - for somebody who may
   * see that agency (agency-requests.rules.ts `withAgencyContact`). Never fails the list.
   */
  private async withContacts(records: RequestRecord[], viewer: Seer): Promise<RequestRecord[]> {
    const wanted = [...new Set(records
      .filter((r) => !r.contactName && !r.contactPhone && r.agencyId && (viewer.all || viewer.agencyIds.has(r.agencyId)))
      .map((r) => r.agencyId as string))];
    const rows = wanted.length
      ? await this.prisma.agency.findMany({
        where: { id: { in: wanted } }, select: { id: true, contactName: true, managerName: true, ownerName: true, phone: true },
      }).catch((e) => {
        this.logger.warn(`agency contacts not read: ${(e as Error).message}`);
        return [];
      })
      : [];
    const contactOf = new Map(rows.map((a) => [a.id, agencyContactDefault(a)]));
    return records.map((r) => withAgencyContact(r, r.agencyId ? contactOf.get(r.agencyId) : null, viewer));
  }

  /** The names of these request types (2026-12-15). Never fails the list: a missing name reads as no type. */
  private async typeNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const uniq = [...new Set(ids.filter((x): x is string => !!x))];
    if (!uniq.length) return new Map();
    try {
      const rows = await this.prisma.agencyRequestType.findMany({ where: { id: { in: uniq } }, select: { id: true, name: true } });
      return new Map(rows.map((t) => [t.id, t.name]));
    } catch (e) {
      this.logger.warn(`request type names not read: ${(e as Error).message}`);
      return new Map();
    }
  }

  /** The people holding each request's Management task: who it waits on now. */
  private async holders(sourceType: string, ids: string[]) {
    const out = new Map<string, PersonRef[]>();
    if (!ids.length) return out;
    const tasks = await this.prisma.task.findMany({
      where: { sourceType, sourceId: { in: ids }, status: { notIn: ['done', 'cancelled'] } },
      select: { sourceId: true, assignedToId: true, assigneeIds: true },
    }).catch(() => []);
    const people = await this.staff(tasks.flatMap((t) => [t.assignedToId, ...t.assigneeIds]));
    for (const t of tasks) {
      const ids = [...new Set([t.assignedToId, ...t.assigneeIds])];
      if (t.sourceId) out.set(t.sourceId, ids.map((id) => people.get(id)).filter((p): p is PersonRef => !!p));
    }
    return out;
  }

  private async fileCounts(entity: string, ids: string[]) {
    if (!ids.length) return new Map<string, number>();
    const rows = await this.prisma.attachment.groupBy({
      by: ['entityId'], where: { entity, entityId: { in: ids } }, _count: { _all: true },
    }).catch(() => [] as { entityId: string; _count: { _all: number } }[]);
    return new Map(rows.map((c) => [c.entityId, c._count._all]));
  }

  // ─── advertising ───────────────────────────────────────────────────────────

  private async advertising(viewer: Seer, opts: LoadOpts): Promise<Loaded> {
    const and: Prisma.AdvertisingRequestWhereInput[] = [{ stage: this.stageWhere('advertising', opts.status) }];
    if (opts.range) and.push({ createdAt: opts.range });
    if (opts.ids) and.push({ id: { in: opts.ids } });
    // only management decides an advertising request, so for anybody else it is theirs or their agency's
    if (!viewer.all && !opts.unscoped) and.push({ OR: [{ agencyId: { in: [...viewer.agencyIds] } }, { createdById: viewer.userId }] });
    const rows = await this.prisma.advertisingRequest.findMany({ where: { AND: and }, orderBy: { createdAt: 'desc' }, take: KIND_CAP });
    if (!rows.length) return { rows: [], capped: false };
    const ids = rows.map((r) => r.id);
    type Step = { stage?: string; action?: string; byId?: string; byName?: string; note?: string | null };
    const trail = (r: { approvals: unknown }) => (Array.isArray(r.approvals) ? (r.approvals as Step[]) : []);
    const [names, ags, files, holders, sent] = await Promise.all([
      this.userNames(rows.map((r) => r.createdById)),
      this.agencies(rows.map((r) => r.agencyId)),
      this.fileCounts(AD_REQUEST_ENTITY, ids),
      this.holders(AD_TASK_SOURCE, rows.filter((r) => isOpenStage('advertising', r.stage)).map((r) => r.id)),
      // when it was sent for approval: the trail keeps no times, the audit log does
      this.prisma.auditLog.findMany({
        where: { entity: AD_REQUEST_ENTITY, entityId: { in: ids }, metadata: { path: ['note'], equals: 'submitted' } },
        select: { entityId: true, createdAt: true }, orderBy: { createdAt: 'asc' },
      }).catch(() => [] as { entityId: string | null; createdAt: Date }[]),
    ]);
    const sentAt = new Map(sent.map((s) => [s.entityId, s.createdAt]));
    return {
      capped: rows.length >= KIND_CAP,
      rows: rows.map((r): RequestRecord => {
        const steps = trail(r);
        const last = steps[steps.length - 1];
        const open = isOpenStage('advertising', r.stage);
        let answer: Answer;
        let answerKeys: string[] = [];
        if (r.stage === 'draft') answer = { people: [], group: NOT_SENT };
        else if (open) {
          answer = { people: holders.get(r.id) ?? [], group: 'Management' };
          answerKeys = ['managers'];
        } else {
          answer = { people: last?.byName ? [{ name: last.byName, userId: last.byId ?? null }] : [], group: null };
        }
        const running = r.stage === 'running';
        const due = r.stage === 'draft' ? null : running ? r.periodTo : r.periodFrom;
        const agency = ags.get(r.agencyId);
        return {
          kind: 'advertising', id: r.id, requestNo: r.requestNo, agencyId: r.agencyId,
          agencyName: agency?.name ?? '', agencyCode: agency?.code ?? '', what: r.campaignName ?? '',
          stage: r.stage, stageLabel: AD_STAGE_LABEL[r.stage] ?? r.stage, asked: r.stage !== 'draft',
          askedBy: r.createdById ? { name: names.get(r.createdById) ?? 'Someone', userId: r.createdById } : null,
          answer, answerKeys,
          createdAt: r.createdAt, openedAt: sentAt.get(r.id) ?? r.createdAt, closedAt: open ? null : r.updatedAt,
          priority: null, dueAt: open ? due : null, dueWhat: running ? 'Campaign ends' : 'Campaign starts',
          fileCount: files.get(r.id) ?? 0,
          path: `/advertising/${r.id}`,
          canOpen: viewer.all || r.createdById === viewer.userId,
          searchText: [r.campaignType, r.objective, r.rejectReason, ...steps.flatMap((s) => [s.byName, s.note])].filter(Boolean).join('\n'),
          historyIds: [r.id],
          details: r.objective ?? null,
        };
      }),
    };
  }

  // ─── marketing materials ───────────────────────────────────────────────────

  private async materials(viewer: Seer, opts: LoadOpts): Promise<Loaded> {
    const and: Prisma.MaterialRequestWhereInput[] = [{ stage: this.stageWhere('materials', opts.status) }];
    if (opts.range) and.push({ createdAt: opts.range });
    if (opts.ids) and.push({ id: { in: opts.ids } });
    // flow-2 requisitions are shown on their own screens
    const flow2 = await flow2Ids(this.prisma);
    if (flow2.length) and.push({ id: { notIn: flow2 } });
    if (!viewer.all && !opts.unscoped) {
      and.push({ OR: [
        { agencyId: { in: [...viewer.agencyIds] } }, { createdById: viewer.userId }, { deliveredById: viewer.userId },
        // the people who hand stock out must answer an approved one
        ...(viewer.keys.includes('fulfilment') ? [{ stage: 'approved' }] : []),
      ] });
    }
    const rows = await this.prisma.materialRequest.findMany({ where: { AND: and }, orderBy: { createdAt: 'desc' }, take: KIND_CAP });
    if (!rows.length) return { rows: [], capped: false };
    const ids = rows.map((r) => r.id);
    type Step = { action?: string; byId?: string; byName?: string | null; at?: string; note?: string | null };
    const trail = (r: { approvals: unknown }) => (Array.isArray(r.approvals) ? (r.approvals as Step[]) : []);
    const [names, ags, files, holders] = await Promise.all([
      this.userNames(rows.flatMap((r) => [r.createdById, r.deliveredById])),
      this.agencies(rows.map((r) => r.agencyId)),
      this.fileCounts(MATERIAL_REQUEST_ENTITY, ids),
      this.holders(MATERIAL_TASK_SOURCE, rows.filter((r) => r.stage === 'pending' || r.stage === 'approved').map((r) => r.id)),
    ]);
    const at = (s?: Step) => (s?.at && !Number.isNaN(new Date(s.at).getTime()) ? new Date(s.at) : null);
    return {
      capped: rows.length >= KIND_CAP,
      rows: rows.map((r): RequestRecord => {
        const steps = trail(r);
        const last = steps[steps.length - 1];
        const submitted = [...steps].reverse().find((s) => s.action === 'submit');
        const open = isOpenStage('materials', r.stage);
        let answer: Answer = { people: [], group: NOT_SENT };
        let answerKeys: string[] = [];
        if (r.stage === 'pending') {
          answer = { people: holders.get(r.id) ?? [], group: 'Management' };
          answerKeys = ['managers'];
        } else if (r.stage === 'approved') {
          answer = { people: holders.get(r.id) ?? [], group: 'Agency Support' };
          answerKeys = ['fulfilment'];
        } else if (r.stage === 'delivered' && r.deliveredById) {
          answer = { people: [{ name: names.get(r.deliveredById) ?? 'Someone', userId: r.deliveredById }], group: null };
        } else if (!open) {
          answer = { people: last?.byId ? [{ name: last.byName ?? names.get(last.byId) ?? 'Someone', userId: last.byId }] : [], group: null };
        }
        const items = storedItems(r.items);
        const agency = ags.get(r.agencyId);
        return {
          kind: 'materials', id: r.id, requestNo: r.requestNo, agencyId: r.agencyId,
          agencyName: agency?.name ?? '', agencyCode: agency?.code ?? '', what: itemsSummary(items) || r.purpose || '',
          stage: r.stage, stageLabel: MATERIAL_STAGE_LABEL[r.stage] ?? r.stage, asked: r.stage !== 'draft',
          askedBy: r.createdById ? { name: names.get(r.createdById) ?? 'Someone', userId: r.createdById } : null,
          answer, answerKeys,
          createdAt: r.createdAt, openedAt: at(submitted) ?? r.createdAt,
          closedAt: open ? null : r.deliveredAt ?? at(last) ?? r.updatedAt,
          priority: null, dueAt: open && r.stage !== 'draft' ? r.neededBy : null, dueWhat: 'Needed by',
          fileCount: files.get(r.id) ?? 0,
          path: `/material-requests/${r.id}`,
          canOpen: canSeeMaterialRequest(viewer.actor, r),
          searchText: [r.purpose, r.note, r.deliverTo, r.rejectReason, r.receivedBy, ...items.map((i) => i.code),
            ...steps.flatMap((s) => [s.byName, s.note])].filter(Boolean).join('\n'),
          historyIds: [r.id],
          details: [r.purpose, r.note].filter(Boolean).join(' · ') || null,
        };
      }),
    };
  }

  // ─── general request support (help requests) ──────────────────────────────

  private async support(viewer: Seer, opts: LoadOpts): Promise<Loaded> {
    const and: Prisma.HelpRequestWhereInput[] = [{ category: SUPPORT_CATEGORY, status: this.stageWhere('support', opts.status) }];
    if (opts.range) and.push({ createdAt: opts.range });
    if (opts.ids) and.push({ id: { in: opts.ids } });
    if (!viewer.all && !opts.unscoped) {
      and.push({ OR: [
        { agencyId: { in: [...viewer.agencyIds] } }, { requesterId: viewer.userId },
        { recipientUserId: viewer.userId }, { acceptedById: viewer.userId },
        ...(viewer.roles.length ? [{ recipientType: 'role', recipientRole: { in: viewer.roles } }] : []),
        ...(viewer.teams.length ? [{ recipientType: 'team', recipientTeamId: { in: viewer.teams } }] : []),
      ] });
    }
    const rows = await this.prisma.helpRequest.findMany({ where: { AND: and }, orderBy: { createdAt: 'desc' }, take: KIND_CAP });
    if (!rows.length) return { rows: [], capped: false };
    const teamIds = [...new Set(rows.map((r) => r.recipientTeamId).filter((x): x is string => !!x))];
    const [names, ags, teams, typeName] = await Promise.all([
      this.userNames(rows.flatMap((r) => [r.requesterId, r.recipientUserId, r.acceptedById])),
      this.agencies(rows.map((r) => r.agencyId)),
      teamIds.length
        ? this.prisma.team.findMany({ where: { id: { in: teamIds } }, select: { id: true, name: true } }).catch(() => [])
        : Promise.resolve([] as { id: string; name: string }[]),
      this.typeNames(rows.map((r) => r.requestTypeId)),
    ]);
    const teamName = new Map(teams.map((t) => [t.id, t.name]));
    return {
      capped: rows.length >= KIND_CAP,
      rows: rows.map((r): RequestRecord => {
        const open = isOpenStage('support', r.status);
        const who = r.acceptedById ?? (r.recipientType === 'user' ? r.recipientUserId : null);
        let answer: Answer;
        const answerKeys: string[] = [];
        if (who) answer = { people: [{ name: names.get(who) ?? 'Someone', userId: who }], group: null };
        else if (r.recipientType === 'team' && r.recipientTeamId) {
          answer = { people: [], group: `Team ${teamName.get(r.recipientTeamId) ?? ''}`.trim() };
          answerKeys.push(`team:${r.recipientTeamId}`);
        } else if (r.recipientType === 'role' && r.recipientRole) {
          answer = { people: [], group: roleWords(r.recipientRole) };
          answerKeys.push(`role:${r.recipientRole}`);
        } else answer = { people: [], group: null };
        const agency = r.agencyId ? ags.get(r.agencyId) : undefined;
        const files = Array.isArray(r.attachments) ? r.attachments.length : 0;
        return {
          kind: 'support', id: r.id, requestNo: r.requestNo, agencyId: r.agencyId,
          agencyName: agency?.name ?? '', agencyCode: agency?.code ?? '', what: r.subject,
          stage: r.status, stageLabel: HELP_STATUS_LABEL[r.status] ?? r.status, asked: true,
          askedBy: { name: names.get(r.requesterId) ?? 'Someone', userId: r.requesterId },
          answer, answerKeys,
          createdAt: r.createdAt, openedAt: r.createdAt, closedAt: open ? null : r.completedAt ?? r.updatedAt,
          // the answer-by time is for the first answer: once somebody has taken it, it is met
          priority: r.priority, dueAt: r.status === 'pending' ? r.slaDueAt : null, dueWhat: 'Answer due',
          fileCount: files,
          path: `/help-requests?id=${encodeURIComponent(r.id)}`,
          canOpen: viewer.helpHandler || r.requesterId === viewer.userId,
          searchText: [r.description, r.rejectReason].filter(Boolean).join('\n'),
          historyIds: [r.id],
          // its type, details and contact (2026-12-15); a request made before has none of them
          typeId: r.requestTypeId ?? null,
          typeName: r.requestTypeId ? typeName.get(r.requestTypeId) ?? null : null,
          details: r.description ?? null,
          contactName: r.contactName ?? null,
          contactPhone: r.contactPhone ?? null,
        };
      }),
    };
  }

  // ─── requests to the team (tasks) ──────────────────────────────────────────

  private async team(viewer: Seer, opts: LoadOpts): Promise<Loaded> {
    // whole requests, so each one's status counts all its people; the rule is applied row by row after
    const and: Prisma.TaskWhereInput[] = [TEAM_REQUEST_WHERE, await seenBy(this.prisma, viewer.userId)];
    if (opts.range) and.push({ createdAt: opts.range });
    const tasks = await this.prisma.task.findMany({
      where: { AND: and }, orderBy: { createdAt: 'desc' }, take: TEAM_TASK_CAP,
      include: { assignedTo: { select: { id: true, name: true, userId: true } } },
    });
    const today = bangkokToday();
    const groups = groupTeamRequests(tasks)
      .filter((g) => !opts.ids || opts.ids.includes(g.id))
      .map((g) => ({ g, progress: teamRequestProgress(g.tasks, today) }))
      .filter(({ progress }) => stageMatches('team', progress.status, opts.status));
    if (!groups.length) return { rows: [], capped: tasks.length >= TEAM_TASK_CAP };
    const all = groups.flatMap(({ g }) => g.tasks);
    const [people, ags, files] = await Promise.all([
      this.staff(all.flatMap((t) => [t.createdById, ...t.assigneeIds])),
      this.agencies(all.map((t) => t.agencyId)),
      this.fileCounts('task', all.map((t) => t.id)),
    ]);
    const personOf = (t: (typeof all)[number]): PersonRef[] => {
      const extra = t.assigneeIds.filter((id) => id !== t.assignedToId).map((id) => people.get(id)).filter((p): p is PersonRef => !!p);
      return [{ name: t.assignedTo.name, employeeId: t.assignedTo.id, userId: t.assignedTo.userId }, ...extra];
    };
    return {
      capped: tasks.length >= TEAM_TASK_CAP,
      rows: groups.map(({ g, progress }): RequestRecord => {
        const first = g.tasks[0];
        const open = isOpenStage('team', progress.status);
        // who still has theirs to do; once it is closed, who did it
        const on = g.tasks.filter((t) => (open ? t.status !== 'done' && t.status !== 'cancelled' : t.status === 'done'));
        const answerers = new Map<string, PersonRef>();
        for (const p of on.flatMap(personOf)) answerers.set(p.employeeId ?? p.name, p);
        const agency = first.agencyId ? ags.get(first.agencyId) : undefined;
        const doneAts = g.tasks.map((t) => t.doneAt ?? t.updatedAt).filter((d): d is Date => !!d);
        const label = TEAM_STATUS_LABEL[progress.status] ?? progress.status;
        return {
          kind: 'team', id: g.id, requestNo: '', agencyId: first.agencyId ?? null,
          agencyName: agency?.name ?? '', agencyCode: agency?.code ?? '', what: first.title,
          stage: progress.status,
          stageLabel: progress.status === 'in_progress' && progress.total > 1 ? `${label} · ${progress.done} of ${progress.total} done` : label,
          asked: true,
          // a task keeps the sender's staff id, or a login id on older ones: either, when no record is found
          askedBy: first.createdById ? people.get(first.createdById) ?? { name: 'Someone', userId: first.createdById, employeeId: first.createdById } : salesSupportAskedBy(first.tag, agency?.name),
          answer: { people: [...answerers.values()], group: null }, answerKeys: [],
          createdAt: first.createdAt, openedAt: first.createdAt,
          closedAt: open ? null : new Date(Math.max(...doneAts.map((d) => d.getTime()))),
          priority: first.priority ?? null, dueAt: open ? progress.dueDate : null, dueWhat: 'Due',
          // the same files are attached to each person's task, so they are counted once
          fileCount: Math.max(0, ...g.tasks.map((t) => files.get(t.id) ?? 0)),
          path: `/advertising?tab=team&request=${encodeURIComponent(g.id)}`,
          canOpen: viewer.all || g.tasks.some((t) => t.createdById === viewer.userId || (!!viewer.employeeId && (t.createdById === viewer.employeeId
            || t.assignedToId === viewer.employeeId || t.assigneeIds.includes(viewer.employeeId)))),
          searchText: [first.description, ...g.tasks.map((t) => t.reason)].filter(Boolean).join('\n'),
          historyIds: g.tasks.map((t) => t.id),
          details: first.description ?? null,
          // a request an agency made in Booking says so in the Type column (sales-support.rules.ts)
          typeName: salesSupportTypeName(first.tag),
        };
      }),
    };
  }

  // ─── agency approvals ──────────────────────────────────────────────────────

  private async approvals(viewer: Seer, opts: LoadOpts): Promise<Loaded> {
    const stages = (APPROVAL_STAGES as readonly string[]).filter((s) => stageMatches('approval', s, opts.status));
    const and: Prisma.AgencyWhereInput[] = [{ approvalStatus: { in: stages } }];
    if (opts.ids) and.push({ id: { in: opts.ids } });
    // the approval queue's own rule (agency.service.ts listByApprovalStatus): the agencies in sight,
    // and here also the ones this person added - they are the seller waiting on the answer
    if (!viewer.all && !opts.unscoped) {
      and.push({ OR: [{ id: { in: [...viewer.agencyIds] } }, ...(viewer.employeeId ? [{ addedById: viewer.employeeId }] : [])] });
    }
    const agencies = await this.prisma.agency.findMany({
      where: { AND: and }, orderBy: { createdAt: 'desc' }, take: KIND_CAP,
      select: { id: true, code: true, name: true, zone: true, approvalStatus: true, createdAt: true, updatedAt: true,
        addedBy: { select: { id: true, name: true, userId: true } } },
    });
    if (!agencies.length) return { rows: [], capped: false };
    const log = await this.approvalLog(agencies.map((a) => a.id));
    const steps = new Map(agencies.map((a) => [a.id, approvalSteps(log.filter((l) => l.entityId === a.id))]));
    const names = await this.userNames([...steps.values()].flatMap((s) => [s.submitted?.userId, s.sentBack?.userId, s.approved?.userId]));
    const person = (userId: string | null | undefined): PersonRef | null => (userId ? { name: names.get(userId) ?? 'Someone', userId } : null);
    const rows = agencies.map((a): RequestRecord => {
      const s = steps.get(a.id)!;
      const stage = a.approvalStatus;
      const seller = person(s.submitted?.userId)
        ?? (a.addedBy ? { name: a.addedBy.name, employeeId: a.addedBy.id, userId: a.addedBy.userId } : null);
      let answer: Answer;
      let answerKeys: string[] = [];
      let openedAt = s.submitted?.at ?? a.createdAt;
      if (stage === 'pending_approval') {
        answer = { people: [], group: 'Management' };
        answerKeys = ['managers'];
      } else if (stage === 'draft') {
        // sent back: the seller has to fix it and send it again
        answer = { people: seller ? [seller] : [], group: seller ? null : 'Seller' };
        openedAt = s.sentBack?.at ?? openedAt;
      } else {
        const by = person(s.approved?.userId);
        answer = { people: by ? [by] : [], group: by ? null : 'Management' };
      }
      return {
        kind: 'approval', id: a.id, requestNo: a.code ?? '', agencyId: a.id, agencyName: a.name, agencyCode: a.code ?? '',
        what: a.zone ? `New agency · ${a.zone}` : 'New agency',
        stage, stageLabel: APPROVAL_STAGE_LABEL[stage] ?? stage, asked: true,
        askedBy: seller, answer, answerKeys,
        createdAt: openedAt, openedAt, closedAt: stage === 'approved' ? s.approved?.at ?? a.updatedAt : null,
        priority: null, dueAt: null, dueWhat: null, fileCount: 0,
        path: `/agencies/${a.id}`,
        canOpen: viewer.all || viewer.agencyIds.has(a.id),
        searchText: [a.zone, s.sentBack?.reason].filter(Boolean).join('\n'),
        historyIds: [a.id],
      };
    });
    // an agency's approval is dated by when it was sent, which the agency table does not keep
    return { rows: rows.filter((r) => inRange(r.openedAt, opts.range)), capped: agencies.length >= KIND_CAP };
  }

  /** The approval rows of these agencies' audit log, oldest first. Never fails the list. */
  private async approvalLog(ids: string[]) {
    if (!ids.length) return [];
    return this.prisma.$queryRaw<{ entityId: string; userId: string | null; action: string; createdAt: Date; metadata: unknown }[]>`
      SELECT "entity_id" AS "entityId", "user_id" AS "userId", "action"::text AS "action", "created_at" AS "createdAt", "metadata"
        FROM "audit_logs"
       WHERE "entity" = 'agency'
         AND "entity_id" = ANY(${ids})
         AND ("action" = 'approve' OR "metadata"::text LIKE '%approvalStatus%')
       ORDER BY "created_at" ASC`.catch((e) => {
      this.logger.warn(`approval log not read: ${(e as Error).message}`);
      return [];
    });
  }

  // ─── the search over history ───────────────────────────────────────────────

  /**
   * The requests whose history matches the search: a line of the audit log (its words or who did
   * it), a help request's own event or comment, a note on a team request's task. Only the rows
   * already in the list are looked at, so the search can never widen what a person sees.
   */
  private async historyHits(records: RequestRecord[], q: string): Promise<Set<string>> {
    const hits = new Set<string>();
    if (!records.length) return hits;
    const like = likePattern(q);
    const owner = new Map<string, string>(); // `${entity}:${id}` -> row key
    const entityOf: Record<RequestKind, string> = {
      approval: 'agency', team: 'task', advertising: AD_REQUEST_ENTITY, materials: MATERIAL_REQUEST_ENTITY, support: HELP_ENTITY,
    };
    for (const r of records) for (const id of r.historyIds) owner.set(`${entityOf[r.kind]}:${id}`, rowKey(r.kind, r.id));
    const ids = [...new Set(records.flatMap((r) => r.historyIds))];
    const helpIds = records.filter((r) => r.kind === 'support').map((r) => r.id);
    const taskIds = records.filter((r) => r.kind === 'team').flatMap((r) => r.historyIds);
    const quiet = <T>(p: Promise<T[]>, what: string) => p.catch((e) => {
      this.logger.warn(`history search (${what}) failed: ${(e as Error).message}`);
      return [] as T[];
    });
    const [audit, events, comments] = await Promise.all([
      quiet(this.prisma.$queryRaw<{ entity: string; entityId: string }[]>`
        SELECT DISTINCT a."entity" AS "entity", a."entity_id" AS "entityId"
          FROM "audit_logs" a LEFT JOIN "users" u ON u."id" = a."user_id"
         WHERE a."entity_id" = ANY(${ids})
           AND a."entity" = ANY(${Object.values(entityOf)})
           AND (a."entity" <> 'agency' OR a."action" = 'approve' OR a."metadata"::text LIKE '%approvalStatus%')
           AND (a."metadata"::text ILIKE ${like} OR u."name" ILIKE ${like})
         LIMIT 5000`, 'audit log'),
      helpIds.length
        ? quiet(this.prisma.$queryRaw<{ requestId: string }[]>`
            SELECT DISTINCT e."request_id" AS "requestId"
              FROM "help_request_events" e LEFT JOIN "users" u ON u."id" = e."actor_id"
             WHERE e."request_id" = ANY(${helpIds})
               AND (e."message" ILIKE ${like} OR u."name" ILIKE ${like})`, 'help request events')
        : Promise.resolve([] as { requestId: string }[]),
      taskIds.length
        ? quiet(this.prisma.$queryRaw<{ taskId: string }[]>`
            SELECT DISTINCT c."task_id" AS "taskId"
              FROM "task_comments" c LEFT JOIN "users" u ON u."id" = c."author_id"
             WHERE c."task_id" = ANY(${taskIds})
               AND (c."body" ILIKE ${like} OR u."name" ILIKE ${like})`, 'task comments')
        : Promise.resolve([] as { taskId: string }[]),
    ]);
    for (const a of audit) { const k = owner.get(`${a.entity}:${a.entityId}`); if (k) hits.add(k); }
    for (const e of events) { const k = owner.get(`${HELP_ENTITY}:${e.requestId}`); if (k) hits.add(k); }
    for (const c of comments) { const k = owner.get(`task:${c.taskId}`); if (k) hits.add(k); }
    return hits;
  }

  // ─── one request's activity ────────────────────────────────────────────────

  /**
   * One request, with the timeline of who did what and when - the same record for every kind.
   * Shown to whoever may see it in the list, and to whoever may open it on its own page.
   */
  async activity(user: RequestUser, kind: string, id: string) {
    if (!(REQUEST_KINDS as readonly string[]).includes(kind)) throw new NotFoundException('Request not found');
    const k = kind as RequestKind;
    const viewer = await this.viewerOf(user);
    const { rows } = await this.load(k, viewer, { status: 'all', ids: [id], unscoped: true });
    const record = rows.find((r) => r.id === id);
    // not found rather than forbidden: a guessed id should not learn that it exists
    if (!record || !(inSight(record, viewer) || record.canOpen)) throw new NotFoundException('Request not found');
    const entries = await this.timeline(record);
    const [withContact] = await this.withContacts([record], viewer);
    return {
      request: toRow(withContact, new Date()),
      entries: entries.map((e) => ({ ...e, at: e.at ? e.at.toISOString() : null })),
    };
  }

  private async timeline(r: RequestRecord): Promise<ActivityEntry[]> {
    const made: ActivityEntry = {
      at: r.kind === 'approval' ? null : r.createdAt, actor: r.askedBy,
      text: r.kind === 'team' ? 'Sent the request to the team' : `Made the request`, source: 'record',
    };
    switch (r.kind) {
      case 'advertising': {
        const [log, row] = await Promise.all([
          this.logOf(AD_REQUEST_ENTITY, [r.id]),
          this.prisma.advertisingRequest.findUnique({ where: { id: r.id }, select: { approvals: true } }),
        ]);
        // the trail keeps no times; the log has every step since 2026-11-30. Older requests show their trail.
        const steps = Array.isArray(row?.approvals) ? (row!.approvals as { stage?: string; action?: string; byId?: string; byName?: string; note?: string | null }[]) : [];
        const legacy = log.length ? [] : steps.map((s): ActivityEntry => ({
          at: null, actor: s.byName ? { name: s.byName, userId: s.byId ?? null } : null, text: adStepText(s), source: 'record',
        }));
        return mergeActivity([made, ...legacy], log);
      }
      case 'materials': {
        const [log, row] = await Promise.all([
          this.logOf(MATERIAL_REQUEST_ENTITY, [r.id]),
          this.prisma.materialRequest.findUnique({ where: { id: r.id }, select: { approvals: true } }),
        ]);
        const steps = Array.isArray(row?.approvals) ? (row!.approvals as { action?: string; byId?: string; byName?: string | null; at?: string; note?: string | null }[]) : [];
        const trail = steps.map((s): ActivityEntry => ({
          at: s.at && !Number.isNaN(new Date(s.at).getTime()) ? new Date(s.at) : null,
          actor: s.byId || s.byName ? { name: s.byName ?? 'Someone', userId: s.byId ?? null } : null,
          text: materialStepText(s), source: 'record',
        }));
        return mergeActivity([made, ...trail], log);
      }
      case 'support': {
        const [log, events] = await Promise.all([
          this.logOf(HELP_ENTITY, [r.id]),
          this.prisma.helpRequestEvent.findMany({ where: { requestId: r.id }, orderBy: { createdAt: 'asc' }, take: 500 }).catch(() => []),
        ]);
        const names = await this.userNames(events.map((e) => e.actorId));
        const trail = events.map((e): ActivityEntry => ({
          at: e.createdAt, actor: e.actorId ? { name: names.get(e.actorId) ?? 'Someone', userId: e.actorId } : null,
          text: e.type === 'comment' ? `Wrote: ${e.message ?? ''}` : e.message ?? e.type, source: e.type === 'comment' ? 'comment' : 'record',
        }));
        // the event list starts with its own "requested help"
        return mergeActivity(trail.length ? trail : [made], log);
      }
      case 'team': {
        const [log, comments] = await Promise.all([
          this.logOf('task', r.historyIds),
          this.prisma.taskComment.findMany({ where: { taskId: { in: r.historyIds } }, orderBy: { createdAt: 'asc' }, take: 500 }).catch(() => []),
        ]);
        const names = await this.userNames(comments.map((c) => c.authorId));
        return mergeActivity([made], log, comments.map((c): ActivityEntry => ({
          at: c.createdAt, actor: { name: names.get(c.authorId) ?? 'Someone', userId: c.authorId }, text: `Wrote: ${c.body}`, source: 'comment',
        })));
      }
      default: {
        const rows = await this.approvalLog([r.id]);
        const names = await this.userNames(rows.map((x) => x.userId));
        const steps = rows.map((x): ActivityEntry | null => {
          const text = approvalStepText(x.action, x.metadata);
          return text ? { at: new Date(x.createdAt), actor: x.userId ? { name: names.get(x.userId) ?? 'Someone', userId: x.userId } : null, text, source: 'record' } : null;
        }).filter((e): e is ActivityEntry => !!e);
        return mergeActivity(steps.length ? steps : [{ ...made, text: 'Sent the agency for approval', at: r.openedAt }], []);
      }
    }
  }

  /** These records' lines of the audit log, in words, with who wrote them. */
  private async logOf(entity: string, ids: string[]): Promise<ActivityEntry[]> {
    if (!ids.length) return [];
    const rows = await this.prisma.auditLog.findMany({
      where: { entity, entityId: { in: ids } }, orderBy: { createdAt: 'asc' }, take: 500,
      include: { user: { select: { id: true, name: true } } },
    }).catch(() => []);
    return rows.map((l) => ({
      at: l.createdAt,
      actor: l.user ? { name: l.user.name, userId: l.user.id } : null,
      text: describeAudit(l.action, l.entity, l.metadata as Record<string, unknown> | null),
      source: 'log' as const,
    }));
  }
}

