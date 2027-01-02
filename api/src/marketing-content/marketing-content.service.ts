import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationService } from '../notification/notification.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CatchCron } from '../common/catch-cron';
import { EXTERNAL_ROLES } from '../common/deal-visibility';
import { ledTeamOf } from '../common/customer-sight';
import { WorkVisibilityService } from '../common/work-visibility';
import type { RequestUser } from '../common/current-user.decorator';
import { bangkok } from '../social-center/social-plan.rules';
import { can } from '../common/role-access';
import {
  APPROACHES, APPROACH_LABEL, APPROVER_ROLES, CATEGORY_MASTER, CHANNELS, CHANNEL_LABEL, CONTENT_ROLES, DEFAULT_CATEGORIES,
  MARKETING_DEPARTMENT, OPEN, REMINDER_TEXT, SECTIONS, SECTION_LABEL, STATUSES, STATUS_LABEL, addDays, afterAction, available, canvaLink, cardFilesOf, cleanItem, cleanPlan,
  dateColumn, dayOf, decide, decideMove, delayProblem, dutiesOf, editEffect, flowHas, flowOf, isAction, isLead, isSection, isStatus, itemOfPlan, latestUpdate,
  codeOfRef, isDay, isPositionRef, mayWorkOnContent, moveOptions, movePath, personLine, planDays, planWindow, positionRef, publishDay, rangeOf, remindersFor, stepDone, stepsOfMove,
  type Actor, type CleanItem, type CleanPlan, type FileKind, type ItemValues, type KindedFile, type LatestLine, type OpenPlaces, type Section, type Status,
} from './marketing-content.rules';
import { reportLineOf } from './report-line.rules';
import {
  MANAGER_SLOT, activePositions, applyMoves, approverOf, asHeld, cleanPosition, designsOnOf, fillPatch, handOver, heldItems, holdersDuring, isHeld, isTimeWindow,
  managerPatch, mayAddPosition, mayChangeRole, mayEditPosition, newPositionId, openPlaces, openRolesOf, openWorkOf, personFigures, positionName, positionOf,
  positionsOf, retireRefusal, roleOfSection, rolesChangeableBy, routeSection, sectionFigures, stepCountsAs, stripDuties, stripRange, teamGroups, timeView, windowOf,
  GROUP_LABEL, groupDuties, groupPeople, isDutyGroup, mayViewGroup,
  type DutyGroup, type Holders, type OpenContext, type Position, type SectionMove, type StepRow,
} from './marketing-team.rules';
import {
  MAX_PLAN_COUNT, PLAN_CATEGORIES, STANDARD_PLAN_MARK, STANDARD_PLAN_MOVE, STANDARD_PLAN_MOVE_MARK, categoryColor, cleanCount, inkOn, plansFor,
  templateOfTitle, whenText,
} from './marketing-monthly-plan';

export const ASSIGNED_KEY = 'marketing_content_assigned';
export const APPROVAL_KEY = 'marketing_content_approval';
export const DECIDED_KEY = 'marketing_content_decided';
export const DUE_KEY = 'marketing_content_due';
export const OVERDUE_KEY = 'marketing_content_overdue';
export const TAGGED_KEY = 'marketing_content_tagged';
/** The attachments entity, the record-chat type and the MarketingApproval subject of an item. */
export const CONTENT_ENTITY = 'marketing_content';
export const SUBJECT = 'content';

const PAGE = '/marketing/content';
/** One file as a card has it: never its storage path, which stays on the server. */
type CardFile = { id: string; name: string; kind: FileKind; type: string; size: number; by: { id: string; name: string; photoUrl: string | null } | null; at: Date };
/** What a draft saved before anyone chose its category shows. */
export const NO_CATEGORY = 'No category yet';
const linkOf = (id: string) => `${PAGE}?item=${encodeURIComponent(id)}`;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const baht = (satang: bigint | number | null | undefined) => (satang == null ? null : Number(satang) / 100);

type Row = NonNullable<Awaited<ReturnType<PrismaService['marketingContentItem']['findUnique']>>>;
type PlanRow = NonNullable<Awaited<ReturnType<PrismaService['marketingContentPlan']['findUnique']>>>;
/** A person the planner can name on an item (exported: the controller's return types name it). */
export interface Person { id: string; name: string; photoUrl: string | null; role: string; team: boolean; approver: boolean }

/** An item's values as the rules take them, for an edit. */
const valuesOf = (r: Row): ItemValues => ({
  title: r.title, category: r.category, approach: r.approach as CleanItem['approach'], channels: r.channels as CleanItem['channels'], project: r.project,
  section: isSection(r.section) ? r.section : null,
  publishAt: r.publishAt, copyDueOn: dayOf(r.copyDueOn), designDueOn: dayOf(r.designDueOn),
  ownerId: r.ownerId, designerId: r.designerId, approverId: r.approverId, taggedIds: r.taggedIds ?? [], copyText: r.copyText, hashtags: r.hashtags,
  visualGuide: r.visualGuide, canvaUrl: r.canvaUrl, budgetSatang: r.budgetSatang == null ? null : Number(r.budgetSatang),
  budgetNote: r.budgetNote, marketingBudgetId: r.marketingBudgetId, estimateMinutes: r.estimateMinutes ?? null,
});

/** The columns a clean item writes. */
const columnsOf = (v: CleanItem) => ({
  title: v.title, category: v.category, approach: v.approach, channels: v.channels, project: v.project, section: v.section,
  publishAt: v.publishAt, copyDueOn: v.copyDueOn ? dateColumn(v.copyDueOn) : null, designDueOn: v.designDueOn ? dateColumn(v.designDueOn) : null,
  ownerId: v.ownerId, designerId: v.designerId, approverId: v.approverId, taggedIds: v.taggedIds, copyText: v.copyText, hashtags: v.hashtags,
  visualGuide: v.visualGuide, canvaUrl: v.canvaUrl, budgetSatang: v.budgetSatang == null ? null : BigInt(v.budgetSatang),
  budgetNote: v.budgetNote, marketingBudgetId: v.marketingBudgetId, estimateMinutes: v.estimateMinutes,
});

/** The columns a clean plan writes. */
const planColumns = (v: CleanPlan) => ({
  title: v.title, category: v.category, approach: v.approach, channels: v.channels, project: v.project, section: v.section,
  ownerId: v.ownerId, designerId: v.designerId, approverId: v.approverId, copyText: v.copyText, visualGuide: v.visualGuide,
  budgetSatang: v.budgetSatang == null ? null : BigInt(v.budgetSatang), repeat: v.repeat, weekdays: v.weekdays, monthDay: v.monthDay,
  time: v.time, copyLeadDays: v.copyLeadDays, designLeadDays: v.designLeadDays,
  startsOn: dateColumn(v.startsOn), endsOn: v.endsOn ? dateColumn(v.endsOn) : null, active: v.active,
});

/** The first day of the month after a Bangkok day: a monthly plan is planned a month ahead. */
const nextMonthStart = (day: string) => {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
};

/** The names the page sends, against the names of the rules' values (the page sends `budget` in baht). */
const SENT_AS: Record<string, string> = { budgetSatang: 'budget' };

/**
 * Marketing Content Planner (owner, 2026-12-30). Items from idea to published, their approval, the
 * repeat plans that make them, each person's duties, and the morning reminders.
 *
 * Nothing here publishes anything anywhere: "Published" is the team's word, with the link they paste.
 */
@Injectable()
export class MarketingContentService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MarketingContentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notif: NotificationService,
    @Optional() private readonly realtime?: RealtimeGateway,
  ) {}

  // ── who ──────────────────────────────────────────────────────────────────────────────────────

  private actor(me: RequestUser): Actor {
    return { id: me.id, role: me.role, activeRole: me.activeRole };
  }

  private async inDepartment(me: RequestUser): Promise<boolean> {
    if (!me.employeeId) return false;
    return (await this.prisma.employee.count({ where: { id: me.employeeId, department: { code: MARKETING_DEPARTMENT } } })) > 0;
  }

  /** The marketing team and managers (by role or the Marketing department): who may give work to someone else. */
  private async isTeam(me: RequestUser): Promise<boolean> {
    if (can(this.actor(me), CONTENT_ROLES) || (await this.inDepartment(me))) return true;
    return Object.values(await this.holders()).includes(me.id); // whoever holds a marketing role
  }

  /**
   * Someone outside the marketing team (a seller who designs one banner, say) works on their own part
   * only: putting another person on an item, or making one for them, is the team's and managers' to do.
   */
  private async assertMayAssign(me: RequestUser, ids: (string | null | undefined)[]) {
    if (!ids.some((id) => id && id !== me.id)) return;
    if (await this.isTeam(me)) return;
    throw new ForbiddenException('Only the marketing team and managers can give work to someone else');
  }

  /** Who holds each marketing position now (a row's role is a position: a foreign key since 2027-01-01). */
  async holders(): Promise<Holders> {
    const rows = await this.prisma.marketingRoleHolder.findMany({ where: { toAt: null }, select: { role: true, userId: true } });
    const out: Holders = {};
    for (const r of rows) out[r.role] = r.userId;
    return out;
  }

  /**
   * The marketing positions, in use and retired, in their order (owner, 2027-01-01). On a database that
   * has not made the table yet they are the five role slots, as the page was before it.
   */
  async positions(): Promise<Position[]> {
    try {
      return positionsOf(await this.prisma.marketingPosition.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }));
    } catch (e) {
      // a database error (no table yet) is worth a line in the log; a test's stand-in with no table is not
      if ((e as { code?: string }).code) this.logger.warn(`marketing positions not read, using the first five: ${(e as Error).message}`);
    }
    return positionsOf([]);
  }

  /** The holders and positions now: what the open-position rule reads an item with (marketing-team.rules.ts openPlaces). */
  async openContext(): Promise<OpenContext> {
    const [holders, positions] = await Promise.all([this.holders(), this.positions()]);
    return { holders, positions };
  }

  /** A position in a person's place, as the pages show it: "Video Creation (open)". */
  private refPerson(positions: readonly Position[], ref: string) {
    return { id: ref, name: `${positionName(positions, codeOfRef(ref))} (open)`, photoUrl: null as string | null };
  }

  private async mayApprove(userId: string): Promise<boolean> {
    const u = await this.prisma.user.findFirst({ where: { id: userId, isActive: true }, select: { role: true, additionalRoles: true } });
    return !!u && [u.role as string, ...u.additionalRoles].some((r) => (APPROVER_ROLES as readonly string[]).includes(r));
  }

  /** The planner's people: the marketing team (by role or department) and everyone who may approve. */
  async people(): Promise<Person[]> {
    const rows = await this.prisma.user.findMany({
      where: {
        isActive: true,
        role: { notIn: EXTERNAL_ROLES as never },
        OR: [
          { role: { in: ['marketing', ...APPROVER_ROLES] as never } },
          { additionalRoles: { hasSome: ['marketing', ...APPROVER_ROLES] } },
          { employee: { department: { code: MARKETING_DEPARTMENT } } },
        ],
      },
      select: { id: true, name: true, role: true, photoUrl: true, additionalRoles: true, employee: { select: { photoUrl: true, department: { select: { code: true } } } } },
      orderBy: { name: 'asc' },
      take: 500,
    });
    return rows.map((u) => {
      const roles = [u.role as string, ...u.additionalRoles];
      return {
        id: u.id, name: u.name, photoUrl: u.photoUrl ?? u.employee?.photoUrl ?? null, role: u.role,
        team: roles.includes('marketing') || u.employee?.department?.code === MARKETING_DEPARTMENT,
        approver: roles.some((r) => (APPROVER_ROLES as readonly string[]).includes(r)),
      };
    });
  }

  private async names(ids: (string | null | undefined)[]) {
    const u = [...new Set(ids.filter(Boolean) as string[])];
    const rows = u.length ? await this.prisma.user.findMany({ where: { id: { in: u } }, select: { id: true, name: true, photoUrl: true, employee: { select: { photoUrl: true } } } }) : [];
    return new Map(rows.map((x) => [x.id, { id: x.id, name: x.name, photoUrl: x.photoUrl ?? x.employee?.photoUrl ?? null }]));
  }

  /** The writer, designer and people tagged must be active staff; the approver must also hold a manager's role. */
  private async assertPeople(v: { ownerId: string; designerId: string | null; approverId: string | null; taggedIds?: string[] }) {
    const ids = [...new Set([v.ownerId, v.designerId, v.approverId, ...(v.taggedIds ?? [])].filter(Boolean) as string[])];
    const rows = await this.prisma.user.findMany({ where: { id: { in: ids }, isActive: true, role: { notIn: EXTERNAL_ROLES as never } }, select: { id: true, role: true, additionalRoles: true } });
    const found = new Map(rows.map((r) => [r.id, [r.role as string, ...r.additionalRoles]]));
    if (!found.has(v.ownerId)) throw new BadRequestException('Choose an active member of staff to write it');
    if (v.designerId && !found.has(v.designerId)) throw new BadRequestException('Choose an active member of staff to design it');
    if ((v.taggedIds ?? []).some((t) => !found.has(t))) throw new BadRequestException('Tag active members of staff only');
    if (v.approverId) {
      const roles = found.get(v.approverId);
      if (!roles) throw new BadRequestException('Choose an active approver');
      if (!roles.some((r) => (APPROVER_ROLES as readonly string[]).includes(r))) throw new BadRequestException('The approver must be a manager, an admin or the super admin');
    }
  }

  /**
   * The categories, each with its colour (owner, 2027-01-01: "every category need to have different
   * color"): the team's own in Master Data when it keeps them there (a colour in metadata.color), else
   * the plan's task types first and then the nine from before, for the older items.
   */
  private async categories(): Promise<{ code: string; name: string; color: string }[]> {
    const rows = await this.prisma.masterData.findMany({ where: { category: CATEGORY_MASTER, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }], select: { code: true, nameEn: true, metadata: true } });
    const own = (m: unknown) => (m && typeof m === 'object' && !Array.isArray(m) ? (m as { color?: unknown }).color : undefined);
    if (rows.length) return rows.map((r) => ({ code: r.code, name: r.nameEn, color: categoryColor(r.code, own(r.metadata)) }));
    return [...PLAN_CATEGORIES, ...DEFAULT_CATEGORIES].map((c) => ({ code: c.code, name: c.name, color: categoryColor(c.code) }));
  }

  private async assertBudget(id: string | null) {
    if (!id) return;
    if (!(await this.prisma.marketingBudget.findUnique({ where: { id }, select: { id: true } }))) throw new BadRequestException('That Ad Budget is not there any more');
  }

  // ── what the page needs to draw itself ───────────────────────────────────────────────────────

  async meta(me?: RequestUser) {
    const [categories, people, budgets, holders, positions] = await Promise.all([
      this.categories(),
      this.people(),
      this.prisma.marketingBudget.findMany({ where: { state: 'approved' }, orderBy: { period: 'desc' }, take: 60, select: { id: true, period: true, scopeName: true, scopeKind: true, approvedSatang: true } }),
      this.holders(),
      this.positions(),
    ]);
    return {
      // the types of work, each with its steps as its people call them, and where its work goes now
      sections: SECTIONS.map((code) => {
        const f = flowOf(code);
        const route = routeSection(code, holders, positions);
        return {
          code, name: SECTION_LABEL[code], steps: f.steps.map((k) => ({ kind: k, label: f.labels[k] })), needsCategory: f.needsCategory, role: roleOfSection(code, positions),
          routeTo: route ? { userId: route.userId, as: route.as } : null,
          // the open positions its writer's and designer's places belong to now: the page reads a form with
          // the same rule as the server (web/.../contentPlanner.ts heldPlaces, marketing-team.rules.ts placesOf)
          open: openRolesOf(code, holders, positions),
        };
      }),
      // designsOn: the other types of work whose pictures it makes (the Graphic Designer: posts and ads)
      roles: activePositions(positions).map((p) => ({ code: p.id, name: p.name, sections: p.sections, does: p.does, designsOn: designsOnOf(p.id), holderId: holders[p.id] ?? null })),
      canChangeRoles: me ? rolesChangeableBy(this.actor(me), holders, positions) : [],
      // who may add a position or a team member, and who may change or retire a position (owner, 2027-01-01)
      canAddPositions: !!me && !mayAddPosition(this.actor(me), holders),
      canEditPositions: !!me && !mayEditPosition(this.actor(me)),
      viewerLeads: me ? isLead(this.actor(me)) : false,
      viewerIsManager: !!me && holders[MANAGER_SLOT] === me.id,
      categories: categories.map((c) => ({ ...c, ink: inkOn(c.color) })),
      // who may load the monthly plan (a manager or the Marketing manager)
      canLoadPlan: !!me && this.mayLoad(me, holders),
      approaches: APPROACHES.map((a) => ({ code: a, name: APPROACH_LABEL[a] })),
      channels: CHANNELS.map((c) => ({ code: c, name: CHANNEL_LABEL[c] })),
      statuses: STATUSES.map((s) => ({ code: s, name: STATUS_LABEL[s] })),
      people,
      budgets: budgets.map((b) => ({ id: b.id, name: `${b.period} · ${b.scopeName || (b.scopeKind === 'all' ? 'All ads' : b.scopeKind)}`, approved: baht(b.approvedSatang) })),
      // said plainly on the page: the link is kept, the preview is Canva's own, nothing is signed in
      canva: { connected: false, note: 'Paste the link of the Canva design. Its preview shows here when the design is shared as "Anyone with the link can view". A full Canva connection needs a Canva Connect app.' },
    };
  }

  // ── items ────────────────────────────────────────────────────────────────────────────────────

  private async fileCounts(ids: string[]) {
    if (!ids.length) return new Map<string, number>();
    const rows = await this.prisma.attachment.groupBy({ by: ['entityId'], where: { entity: CONTENT_ENTITY, entityId: { in: ids } }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.entityId, r._count._all]));
  }

  /**
   * What each card shows besides the item itself (owner, 2026-12-31: "inside the box we can see the
   * visual and updates", and "every file we uploaded need to show in the pipeline board"): every file
   * on it, photos first (the first is the cover), and the newest chat line or change, with who and when.
   * Only what describes a file is read here: the file itself is fetched by the page, with the reader's
   * token, when its card is on screen. The lists are put in order here, whatever order the database gave.
   */
  private async cardExtras(ids: string[]) {
    let files = new Map<string, KindedFile[]>();
    const chats = new Map<string, { authorId: string; body: string; createdAt: Date }>();
    const logs = new Map<string, { userId: string | null; action: string; metadata: unknown; createdAt: Date }>();
    if (!ids.length) return { files, chats, logs };
    const [rows, lines, trail] = await Promise.all([
      this.prisma.attachment.findMany({
        where: { entity: CONTENT_ENTITY, entityId: { in: ids } },
        orderBy: { createdAt: 'asc' }, select: { id: true, entityId: true, name: true, contentType: true, size: true, uploadedById: true, createdAt: true },
      }),
      this.prisma.taskComment.findMany({
        where: { recordType: CONTENT_ENTITY, recordId: { in: ids } },
        orderBy: { createdAt: 'desc' }, distinct: ['recordId'], select: { recordId: true, authorId: true, body: true, createdAt: true },
      }),
      this.prisma.auditLog.findMany({
        where: { entity: CONTENT_ENTITY, entityId: { in: ids } },
        orderBy: { createdAt: 'desc' }, distinct: ['entityId'], select: { entityId: true, userId: true, action: true, metadata: true, createdAt: true },
      }),
    ]);
    files = cardFilesOf(rows);
    for (const l of lines) { if (!l.recordId) continue; const had = chats.get(l.recordId); if (!had || l.createdAt > had.createdAt) chats.set(l.recordId, l); }
    for (const t of trail) { if (!t.entityId) continue; const had = logs.get(t.entityId); if (!had || t.createdAt > had.createdAt) logs.set(t.entityId, { ...t, action: String(t.action) }); }
    return { files, chats, logs };
  }

  private view(
    r: Row, people: Map<string, { id: string; name: string; photoUrl: string | null }>, cats: Map<string, { name: string; color: string }>, files: number, actor: Actor, today: string,
    extra: { attachments: CardFile[]; update: LatestLine | null } = { attachments: [], update: null },
    ctx: OpenContext = { holders: {}, positions: [] },
  ) {
    const pub = publishDay(r.publishAt);
    const copyDue = dayOf(r.copyDueOn);
    const designDue = dayOf(r.designDueOn);
    // the places an open position holds on it (owner, 2027-01-02: "Read it as the position's")
    const open = openPlaces(r, ctx.holders, ctx.positions);
    const state = {
      status: r.status, ownerId: r.ownerId, designerId: r.designerId, approverId: r.approverId, createdById: r.createdById, taggedIds: r.taggedIds ?? [],
      copyText: r.copyText, canvaUrl: r.canvaUrl, channels: r.channels, title: r.title, category: r.category, section: r.section, open,
    };
    const flow = flowOf(r.section);
    const person = (id: string | null) => (id ? people.get(id) ?? { id, name: 'Unknown', photoUrl: null } : null);
    const u = extra.update;
    return {
      id: r.id, title: r.title, category: r.category, categoryName: r.category ? cats.get(r.category)?.name ?? r.category : NO_CATEGORY,
      // its category's colour (owner, 2027-01-01), and the words on it; none before a category is chosen
      categoryColor: r.category ? cats.get(r.category)?.color ?? categoryColor(r.category) : null,
      categoryInk: r.category ? inkOn(cats.get(r.category)?.color ?? categoryColor(r.category)) : null,
      approach: r.approach, approachLabel: APPROACH_LABEL[r.approach as keyof typeof APPROACH_LABEL] ?? r.approach,
      channels: r.channels, project: r.project,
      section: flow.section, sectionName: flow.section ? SECTION_LABEL[flow.section] : null,
      steps: flow.steps.map((k) => ({ kind: k, label: flow.labels[k] })),
      status: r.status, statusLabel: STATUS_LABEL[r.status as Status] ?? r.status,
      publishAt: r.publishAt, publishDay: pub, publishTime: r.publishAt ? bangkok(r.publishAt).time : null, copyDueOn: copyDue, designDueOn: designDue,
      owner: person(r.ownerId), designer: person(r.designerId), approver: person(r.approverId), createdBy: person(r.createdById),
      // the places an open position holds ("Video Creation (open)" where the person is stored as the
      // Marketing manager), and who approves it when no approver is picked; null: every place is its person's
      held: this.heldView(r, open, ctx.positions, person),
      tagged: (r.taggedIds ?? []).map((t) => person(t)!),
      copyText: r.copyText, hashtags: r.hashtags, visualGuide: r.visualGuide,
      canvaUrl: r.canvaUrl, canvaEmbed: canvaLink(r.canvaUrl).embed,
      budget: baht(r.budgetSatang), budgetNote: r.budgetNote, marketingBudgetId: r.marketingBudgetId,
      // how long its work takes, in minutes (owner, 2026-12-31); null: not said yet
      estimateMinutes: r.estimateMinutes ?? null,
      planId: r.planId, publishedUrl: r.publishedUrl, publishedAt: r.publishedAt,
      version: r.version, submittedAt: r.submittedAt, decidedAt: r.decidedAt, decidedBy: person(r.decidedById), decisionNote: r.decisionNote,
      files,
      late: {
        copy: flowHas(flow, 'write_copy') && ['draft', 'changes_asked'].includes(r.status) && !!copyDue && copyDue < today,
        design: flowHas(flow, 'design') && ['draft', 'copy_ready', 'changes_asked'].includes(r.status) && !!designDue && designDue < today,
        publish: (OPEN as readonly string[]).includes(r.status) && !!pub && pub < today,
      },
      // each button says how late its step is today: a late one asks for the reason before it moves on
      actions: available(state, actor, files).map((a) => {
        const done = stepDone(a.action, r, today);
        return { ...a, late: done?.daysLate ?? 0, due: done?.due ?? null };
      }),
      // the columns its card may be dragged to, each with the reason it may not (the page snaps it back),
      // and how late the steps of each are: a late one asks for the reason first, as the buttons do
      moves: moveOptions(state, actor, files, { it: r, today }),
      // every file on it, photos first: the first photo is the card's cover (owner, 2026-12-31)
      attachments: extra.attachments,
      update: u ? { kind: u.kind, text: u.text, at: u.at, by: person(u.byId) } : null,
      createdAt: r.createdAt, updatedAt: r.updatedAt,
    };
  }

  /** The places an open position holds on an item or plan, in words, and who approves it when nobody is picked. */
  private heldView(
    it: { ownerId: string; approverId: string | null }, open: OpenPlaces, positions: readonly Position[],
    person: (id: string | null) => { id: string; name: string; photoUrl: string | null } | null,
  ) {
    if (!isHeld(open)) return null;
    const pos = (code: string | null) => (code ? { code, name: positionName(positions, code) } : null);
    return { write: pos(open.write), design: pos(open.design), approver: it.approverId ? null : person(approverOf(it, open)) };
  }

  private async views(rows: Row[], me: RequestUser) {
    const ids = rows.map((r) => r.id);
    const [cats, extras, ctx] = await Promise.all([
      this.categories().then((c) => new Map(c.map((x) => [x.code, x]))),
      this.cardExtras(ids),
      this.openContext(),
    ]);
    const updates = new Map(ids.map((id) => [id, latestUpdate(extras.chats.get(id), extras.logs.get(id))]));
    const people = await this.names([
      ctx.holders[MANAGER_SLOT],
      ...rows.flatMap((r) => [r.ownerId, r.designerId, r.approverId, r.createdById, r.decidedById, ...(r.taggedIds ?? [])]),
      ...[...updates.values()].map((u) => u?.byId),
      ...[...extras.files.values()].flat().map((f) => f.uploadedById),
    ]);
    const person = (id: string | null) => (id ? people.get(id) ?? { id, name: 'Unknown', photoUrl: null } : null);
    const today = bangkok(Date.now()).day;
    return rows.map((r) => {
      const list = extras.files.get(r.id) ?? [];
      // the same files as the count: one read gives both, so the card never says 3 and shows 2
      const attachments: CardFile[] = list.map((f) => ({
        id: f.id, name: f.name || 'File', kind: f.kind, type: f.type, size: f.size ?? 0, by: person(f.uploadedById), at: f.createdAt,
      }));
      return this.view(r, people, cats, list.length, this.actor(me), today, { attachments, update: updates.get(r.id) ?? null }, ctx);
    });
  }

  /**
   * The board and the calendar: every open item whatever its date, and the published or cancelled ones
   * whose publish day (or, undated, whose making) is in the range. Filters as the page sends them.
   *
   * `dated=1`: only the items whose publish day is in the range, open or not - what goes out on those
   * days. My duties' sliding strip reads its days' plan so, a few weeks at a time, without every open
   * item again on each read (2027-01-02).
   */
  async list(me: RequestUser, q: Record<string, string>) {
    const r = rangeOf(q.from, q.to);
    const and: Record<string, unknown>[] = [q.dated === '1' ? { publishAt: { gte: r.start, lte: r.end } } : {
      OR: [
        { status: { in: [...OPEN] } },
        { publishAt: { gte: r.start, lte: r.end } },
        { publishAt: null, createdAt: { gte: r.start, lte: r.end } },
      ],
    }];
    if (q.status && isStatus(q.status)) and.push({ status: q.status });
    if (q.category) and.push({ category: str(q.category, 60) });
    if (q.section === 'none') and.push({ section: null });
    else if (q.section && isSection(q.section)) and.push({ section: q.section });
    if (q.approach && (APPROACHES as readonly string[]).includes(q.approach)) and.push({ approach: q.approach });
    if (q.channel && (CHANNELS as readonly string[]).includes(q.channel)) and.push({ channels: { has: q.channel } });
    // an open position (position:<code>) is no column: its items are found by the rule, after reading
    const byPosition = isPositionRef(q.personId) ? str(q.personId, 80) : null;
    if (q.personId && !byPosition) { const p = str(q.personId, 40); and.push({ OR: [{ ownerId: p }, { designerId: p }, { approverId: p }, { taggedIds: { has: p } }] }); }
    if (q.project) and.push({ project: str(q.project, 120) });
    if (q.q) and.push({ title: { contains: str(q.q, 100), mode: 'insensitive' } });
    const rows = await this.prisma.marketingContentItem.findMany({
      where: { AND: and }, orderBy: [{ publishAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], take: 1500,
    });
    const all = await this.views(rows, me);
    const code = byPosition ? codeOfRef(byPosition) : null;
    const person = q.personId && !byPosition ? str(q.personId, 40) : null;
    const items = code ? all.filter((i) => i.held?.write?.code === code || i.held?.design?.code === code)
      // a person: not in the places an open position holds (web/.../contentPlanner.ts isOnItem, with tags)
      : person ? all.filter((i) => !i.held || [i.held.write ? null : i.owner?.id, i.held.design ? null : i.designer?.id, i.approver?.id, ...i.tagged.map((t) => t.id)].includes(person))
        : all;
    const inRange = items.filter((i) => i.status !== 'cancelled' && !!i.publishDay && i.publishDay >= r.from && i.publishDay <= r.to);
    return {
      from: r.from, to: r.to, items,
      budget: { total: inRange.reduce((s, i) => s + (i.budget ?? 0), 0), items: inRange.filter((i) => i.budget != null).length },
      more: rows.length >= 1500,
    };
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.marketingContentItem.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Content item not found');
    return row;
  }

  private async assertMay(me: RequestUser, row: Row) {
    if (mayWorkOnContent(this.actor(me), row, await this.inDepartment(me))) return;
    throw new ForbiddenException('Only the marketing team, managers and the people on this item can open it');
  }

  async one(me: RequestUser, id: string) {
    const row = await this.load(id);
    await this.assertMay(me, row);
    const [view] = await this.views([row], me);
    const decisions = await this.prisma.marketingApproval.findMany({ where: { subjectKind: SUBJECT, subjectId: id }, orderBy: { createdAt: 'asc' } });
    const who = await this.names(decisions.map((d) => d.deciderId));
    return {
      ...view,
      decisions: decisions.map((d) => ({ version: d.version, decision: d.decision, note: d.note, at: d.createdAt, by: who.get(d.deciderId) ?? { id: d.deciderId, name: 'Unknown', photoUrl: null } })),
    };
  }

  async create(me: RequestUser, body: Record<string, unknown>) {
    const cats = (await this.categories()).map((c) => c.code);
    const ownerSent = typeof body.ownerId === 'string' && !!body.ownerId.trim();
    await this.assertMayAssign(me, [ownerSent ? str(body.ownerId, 40) : null, typeof body.designerId === 'string' ? str(body.designerId, 40) : null]);
    // nobody picked a writer: the person making it writes it (the page fills this in too)
    const sent = ownerSent ? body : { ...body, ownerId: me.id };
    const { value, problems } = cleanItem(sent, cats);
    if (!value) throw new BadRequestException(problems.join('; '));
    // a type's work goes to the person in its role, or the Marketing manager while the role is open
    // (owner, 2026-12-31): its designer for design and video, its writer for the rest when nobody was picked
    const [holdersNow, positionsNow] = await Promise.all([this.holders(), this.positions()]);
    const route = routeSection(value.section, holdersNow, positionsNow);
    if (route?.as === 'design' && !value.designerId && route.userId !== value.ownerId) value.designerId = route.userId;
    if (route?.as === 'write' && !ownerSent && route.userId !== value.approverId) value.ownerId = route.userId;
    await this.assertPeople(value);
    await this.assertBudget(value.marketingBudgetId);
    const row = await this.prisma.marketingContentItem.create({ data: { ...columnsOf(value), status: 'draft', createdById: me.id } });
    this.audit.log(me.id, 'create', CONTENT_ENTITY, row.id, { title: row.title, status: row.status }).catch(() => undefined);
    // an open position's place is stored on the Marketing manager but is not hers to do: nobody is told of it
    const held = asHeld(row, holdersNow, positionsNow);
    await this.tellAssigned(me, row, [held.ownerId, held.designerId, row.approverId]);
    await this.tellTagged(me, row, row.taggedIds ?? []);
    this.changed(row.id);
    return this.one(me, row.id);
  }

  async update(me: RequestUser, id: string, body: Record<string, unknown>) {
    const cur = await this.load(id);
    await this.assertMay(me, cur);
    const cats = (await this.categories()).map((c) => c.code);
    const before = valuesOf(cur);
    const { value, problems } = cleanItem(body, cats, before);
    if (!value) throw new BadRequestException(problems.join('; '));
    // which fields really change: an untouched field that the page sent back as it was changes nothing
    const changed = (Object.keys(value) as (keyof CleanItem)[]).filter((k) => {
      const a = value[k]; const b = before[k as keyof ItemValues];
      const norm = (x: unknown) => (x instanceof Date ? x.getTime() : Array.isArray(x) ? [...x].sort().join('|') : x ?? null);
      return norm(a) !== norm(b);
    }).map((k) => SENT_AS[k] ?? k);
    if (!changed.length) return this.one(me, id);
    const effect = editEffect(cur.status, changed);
    if ('refused' in effect) throw new BadRequestException(effect.refused);
    if (changed.some((f) => ['ownerId', 'designerId', 'approverId', 'taggedIds'].includes(f))) {
      await this.assertMayAssign(me, [changed.includes('ownerId') ? value.ownerId : null, changed.includes('designerId') ? value.designerId : null]);
      await this.assertPeople(value);
    }
    if (changed.includes('marketingBudgetId')) await this.assertBudget(value.marketingBudgetId);
    const data: Record<string, unknown> = columnsOf(value);
    if (effect.to) data.status = effect.to;
    if (effect.reapprove) Object.assign(data, { version: cur.version + 1, decidedAt: null, decidedById: null, decisionNote: null, submittedAt: null });
    // written only if nobody moved it meanwhile: an edit made against an old status could undo a decision
    const done = await this.prisma.marketingContentItem.updateMany({ where: { id, status: cur.status, version: cur.version }, data });
    if (!done.count) throw new ConflictException('Someone changed this item just now. Open it again to see the latest');
    this.audit.log(me.id, 'update', CONTENT_ENTITY, id, { title: value.title, fields: changed, ...(effect.to ? { status: { from: cur.status, to: effect.to } } : {}) }).catch(() => undefined);
    const added = [value.ownerId, value.designerId, value.approverId].filter((p) => p && ![cur.ownerId, cur.designerId, cur.approverId].includes(p));
    const after = await this.load(id);
    if (added.length) {
      // a place now held by an open position is nobody's to be told of (owner, 2027-01-02)
      const ctx = await this.openContext();
      const h = asHeld(after, ctx.holders, ctx.positions);
      await this.tellAssigned(me, after, added.filter((p) => [h.ownerId, h.designerId, after.approverId].includes(p)));
    }
    // only the newly tagged hear of it: those tagged before were told then
    await this.tellTagged(me, after, value.taggedIds.filter((t) => !(cur.taggedIds ?? []).includes(t)));
    this.changed(id);
    return { ...(await this.one(me, id)), reapprove: effect.reapprove };
  }

  async act(me: RequestUser, id: string, action: unknown, body: { note?: unknown; url?: unknown; reason?: unknown }) {
    if (!isAction(action)) throw new BadRequestException('Unknown action');
    const cur = await this.load(id);
    await this.assertMay(me, cur);
    const [files, ctx] = await Promise.all([this.fileCounts([id]).then((m) => m.get(id) ?? 0), this.openContext()]);
    const opts = { files, note: typeof body?.note === 'string' ? body.note : null, url: typeof body?.url === 'string' ? body.url : null };
    // an open position's places: managers and the Marketing manager do its steps, and she decides it
    const d = decide(action, { ...cur, open: openPlaces(cur, ctx.holders, ctx.positions) }, this.actor(me), opts);
    if ('refused' in d) throw new BadRequestException(d.refused);
    const now = new Date();
    // the step this finishes: a late one moves on only with the reason (owner, 2026-12-31)
    const done = stepDone(action, cur, bangkok(now.getTime()).day);
    const late = delayProblem(done, body?.reason);
    if (late) throw new BadRequestException(late);
    const reason = done && done.daysLate > 0 ? String(body.reason).trim().slice(0, 1_000) : null;
    const data = { status: d.to, ...afterAction(action, cur, me.id, opts, now) };
    const note = (opts.note ?? '').trim().slice(0, 1_000) || null;
    const version = cur.version; // the version decided: read before anything is written
    const stale = () => new ConflictException('Someone changed this item just now. Open it again to see the latest');
    // the item, its decision and its finished step together, or none of them: a decision is a
    // MarketingApproval of this version, and each version is decided once (the table's unique key says so too)
    await this.prisma.$transaction(async (tx) => {
      const w = await tx.marketingContentItem.updateMany({ where: { id, status: cur.status, version }, data });
      if (!w.count) throw stale();
      if (action === 'approve' || action === 'ask_changes') {
        await tx.marketingApproval.create({ data: { subjectKind: SUBJECT, subjectId: id, version, step: 1, decision: action === 'approve' ? 'approved' : 'rejected', note, deciderId: me.id } });
      }
      if (done) {
        await tx.marketingContentStep.create({ data: { itemId: id, step: done.step, userId: done.userId, doneById: me.id, dueOn: done.due ? dateColumn(done.due) : null, doneAt: now, daysLate: done.daysLate, delayReason: reason } });
      }
    }).catch((e) => {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('This version has already been decided');
      throw e;
    });
    this.audit.log(me.id, action === 'approve' ? 'approve' : 'update', CONTENT_ENTITY, id, { title: cur.title, action, status: { from: cur.status, to: d.to }, ...(opts.note ? { note: opts.note.slice(0, 300) } : {}), ...(reason ? { daysLate: done!.daysLate, delayReason: reason.slice(0, 300) } : {}) }).catch(() => undefined);
    await this.tellAction(me, cur, action, opts.note, ctx);
    this.changed(id);
    return this.one(me, id);
  }

  /**
   * A card dropped on another column of the Board (owner, 2026-12-31). One step is the item's own
   * button (act). Several steps ahead (Draft → Waiting for approval, or for work with no approval on to
   * Published), or back to an earlier stage (to Draft, then on to it: owner, 2027-01-02), are each
   * checked in turn first, then written together with a row for each finished
   * step, or not at all: an item is never left half way. A late step needs the reason first, as on a
   * button; one reason covers the late steps of one move. Refused: why, and nothing moves.
   */
  async move(me: RequestUser, id: string, body: { to?: unknown; note?: unknown; url?: unknown; reason?: unknown }) {
    const to = typeof body?.to === 'string' ? body.to : '';
    const cur = await this.load(id);
    await this.assertMay(me, cur);
    const path = movePath(cur.status, to, flowOf(cur.section));
    if ('refused' in path) throw new BadRequestException(path.refused);
    if (path.actions.length === 1) return this.act(me, id, path.actions[0], { note: body?.note, url: body?.url, reason: body?.reason });
    const [files, ctx] = await Promise.all([this.fileCounts([id]).then((m) => m.get(id) ?? 0), this.openContext()]);
    const opts = { files, note: typeof body?.note === 'string' ? body.note : null, url: typeof body?.url === 'string' ? body.url : null };
    const d = decideMove({ ...cur, open: openPlaces(cur, ctx.holders, ctx.positions) }, to, this.actor(me), opts);
    if ('refused' in d) throw new BadRequestException(d.refused);
    const now = new Date();
    const steps = stepsOfMove(d.actions, d.froms, cur, bangkok(now.getTime()).day);
    const late = delayProblem(steps.latest, body?.reason);
    if (late) throw new BadRequestException(late);
    const reason = steps.latest && steps.latest.daysLate > 0 ? String(body.reason).trim().slice(0, 1_000) : null;
    // the steps ahead never pass the approver, so no decision is written here (act writes those)
    const data: Record<string, unknown> = { status: d.to };
    for (const a of d.actions) Object.assign(data, afterAction(a, cur, me.id, opts, now));
    await this.prisma.$transaction(async (tx) => {
      const w = await tx.marketingContentItem.updateMany({ where: { id, status: cur.status, version: cur.version }, data });
      if (!w.count) throw new ConflictException('Someone changed this item just now. Open it again to see the latest');
      for (const done of steps.done) {
        await tx.marketingContentStep.create({ data: { itemId: id, step: done.step, userId: done.userId, doneById: me.id, dueOn: done.due ? dateColumn(done.due) : null, doneAt: now, daysLate: done.daysLate, delayReason: done.daysLate > 0 ? reason : null } });
      }
    });
    this.audit.log(me.id, 'update', CONTENT_ENTITY, id, { title: cur.title, steps: d.actions, status: { from: cur.status, to: d.to }, ...(reason ? { daysLate: steps.latest!.daysLate, delayReason: reason.slice(0, 300) } : {}) }).catch(() => undefined);
    for (const a of d.actions) await this.tellAction(me, cur, a, null, ctx);
    this.changed(id);
    return this.one(me, id);
  }

  // ── telling people ───────────────────────────────────────────────────────────────────────────

  private changed(id: string) {
    this.realtime?.emitChange('marketing_content', { id });
  }

  private async tell(key: string, to: (string | null | undefined)[], me: RequestUser | null, title: string, body: string, link: string) {
    for (const uid of new Set(to.filter(Boolean) as string[])) {
      if (me && uid === me.id) continue;
      if (isPositionRef(uid)) continue; // an open position's place: nobody to tell, nothing rings
      await this.notif.createInAppFor(key, uid, title, body, 'marketing', link).catch((e) => this.logger.warn(`${key} to ${uid}: ${(e as Error).message}`));
    }
  }

  private async tellAssigned(me: RequestUser, row: Row, to: (string | null)[]) {
    const who = me.name || 'Somebody';
    const role = (uid: string) => (uid === row.approverId ? 'approve' : uid === row.designerId ? 'design' : 'write');
    for (const uid of new Set(to.filter(Boolean) as string[])) {
      await this.tell(ASSIGNED_KEY, [uid], me, `${who} asked you to ${role(uid)} a content item`, row.title, linkOf(row.id));
    }
  }

  /** A tag rings like a chat @tag does: "Mint tagged you", the item, a bell on the phone. */
  private async tellTagged(me: RequestUser, row: Row, to: string[]) {
    const who = me.name || 'Somebody';
    for (const uid of new Set(to)) {
      if (uid === me.id) continue;
      await this.notif.createInAppFor(TAGGED_KEY, uid, `${who} tagged you: ${row.title}`, `Content item · ${STATUS_LABEL[row.status as Status] ?? row.status}`, 'marketing', linkOf(row.id), { tag: `content-${row.id}`, ring: 'bell' })
        .catch((e) => this.logger.warn(`${TAGGED_KEY} to ${uid}: ${(e as Error).message}`));
    }
  }

  /**
   * `row` is the item as it was before the action: its status is where it came from. An open position's
   * places are read as the position's (nobody is told in them), and its approval goes to whoever
   * approves it: the Marketing manager when no approver is picked (owner, 2027-01-02).
   */
  private async tellAction(me: RequestUser, row: Row, action: string, note: string | null, ctx?: OpenContext) {
    const who = me.name || 'Somebody';
    const h = ctx ? asHeld(row, ctx.holders, ctx.positions) : row;
    if (action === 'to_draft' && row.status === 'approved') await this.tell(APPROVAL_KEY, [h.approverId], me, `Back to Draft: ${row.title}`, `${who} took it back to Draft. Your approval no longer counts: it comes to you again`, linkOf(row.id));
    if (action === 'to_draft' && row.status === 'waiting_approval') await this.tell(APPROVAL_KEY, [h.approverId], me, `No longer waiting for you: ${row.title}`, `${who} took it back to Draft before you decided`, linkOf(row.id));
    if (action === 'submit') await this.tell(APPROVAL_KEY, [h.approverId], me, `${who} needs your approval`, row.title, linkOf(row.id));
    if (action === 'approve') await this.tell(DECIDED_KEY, [h.ownerId, h.designerId], me, `Approved: ${row.title}`, `${who} approved it${note?.trim() ? `: ${note.trim().slice(0, 200)}` : ''}`, linkOf(row.id));
    if (action === 'ask_changes') await this.tell(DECIDED_KEY, [h.ownerId, h.designerId], me, `Changes asked: ${row.title}`, `${who}: ${(note ?? '').trim().slice(0, 200)}`, linkOf(row.id));
  }

  // ── duties and the team report ───────────────────────────────────────────────────────────────

  /**
   * Items as the duties read them (owner, 2027-01-02): an open position's places are the position's, not
   * the Marketing manager's, and she approves that work (marketing-team.rules.ts asHeld).
   */
  private async heldRows<T extends { section?: string | null; ownerId: string; designerId: string | null; approverId: string | null }>(rows: T[]): Promise<T[]> {
    const ctx = await this.openContext();
    return heldItems(rows, ctx.holders, ctx.positions);
  }

  /**
   * `range` (from, to): My duties' sliding strip (owner, 2027-01-02) - the person's duties due on those
   * days, late ones on their own day, as `strip`. Without it the reply is as it always was.
   * `who` (all · team · marketing): a group's duties instead of one person's (groupDuties below).
   */
  async duties(me: RequestUser, userId?: string, window?: string, range?: { from?: string; to?: string }, who?: string) {
    const days = range ? stripRange(range.from, range.to) : null;
    if (days && 'error' in days) throw new BadRequestException(days.error);
    if (who !== undefined && who !== '') {
      if (!isDutyGroup(who)) throw new BadRequestException('Whose duties: all, team or marketing');
      return this.groupDuties(me, who, window, days);
    }
    const uid = str(userId, 40) || me.id;
    const rows = await this.prisma.marketingContentItem.findMany({
      where: { status: { in: [...OPEN] }, OR: [{ ownerId: uid }, { designerId: uid }, { approverId: uid }, { taggedIds: { has: uid } }] }, take: 2000,
    });
    const today = bangkok(Date.now()).day;
    // My duties lists the items they are tagged on too (owner, 2026-12-31)
    const all = dutiesOf(uid, await this.heldRows(rows), today, { tagged: true });
    const person = (await this.names([uid])).get(uid) ?? null;
    const w = windowOf(isTimeWindow(window) ? window : 'today', Date.now());
    const holders = await this.holders();
    return {
      person, today,
      // Today / This week / This plan (owner, 2026-12-31), late first, with the count and the busiest days
      window: w, time: timeView(all, w),
      // managers, and the Marketing manager, may look at anyone's
      canPick: isLead(this.actor(me)) || holders[MANAGER_SLOT] === me.id,
      overdue: all.filter((d) => d.overdue),
      dueToday: all.filter((d) => d.today),
      upcoming: all.filter((d) => !d.overdue && !d.today && !!d.due && d.due <= addDays(today, 7)),
      later: all.filter((d) => !d.overdue && !d.today && (!d.due || d.due > addDays(today, 7))),
      ...(days ? { strip: stripDuties(all, days) } : {}),
    };
  }

  /**
   * A group's duties (owner, 2027-01-02: "add option to add all or team or marketing team or me"):
   * everyone's in it, each line saying whose, with the same time view and strip as one person's. Only
   * managers and the Marketing manager may ask (mayViewGroup); anyone else is refused in words.
   */
  private async groupDuties(me: RequestUser, group: DutyGroup, window: string | undefined, days: { from: string; to: string } | null) {
    const holders = await this.holders();
    const refused = mayViewGroup(this.actor(me), holders);
    if (refused) throw new ForbiddenException(refused);
    const open = { status: { in: [...OPEN] } };
    let ids: string[];
    let rows: Row[];
    if (group === 'all') {
      rows = await this.prisma.marketingContentItem.findMany({ where: open, take: 5000 });
      ids = groupPeople('all', { items: rows, marketing: [], holders: {}, led: [] });
    } else {
      const marketing = group === 'marketing' ? (await this.people()).filter((p) => p.team).map((p) => p.id) : [];
      ids = groupPeople(group, { items: [], marketing, holders: group === 'marketing' ? holders : {}, led: group === 'team' ? await this.ledUserIds(me) : [] });
      rows = ids.length ? await this.prisma.marketingContentItem.findMany({
        where: { ...open, OR: [{ ownerId: { in: ids } }, { designerId: { in: ids } }, { approverId: { in: ids } }, { taggedIds: { hasSome: ids } }] }, take: 5000,
      }) : [];
    }
    const today = bangkok(Date.now()).day;
    // an open position's places are the position's, as in one person's duties (owner, 2027-01-02)
    const all = groupDuties(ids, await this.heldRows(rows), today);
    const names = await this.names(ids);
    const w = windowOf(isTimeWindow(window) ? window : 'today', Date.now());
    return {
      person: null, today,
      group: { who: group, label: GROUP_LABEL[group], people: ids.map((id) => names.get(id) ?? { id, name: 'Unknown', photoUrl: null }).sort((a, b) => a.name.localeCompare(b.name)) },
      window: w, time: timeView(all, w),
      canPick: true,
      overdue: all.filter((d) => d.overdue),
      dueToday: all.filter((d) => d.today),
      upcoming: all.filter((d) => !d.overdue && !d.today && !!d.due && d.due <= addDays(today, 7)),
      later: all.filter((d) => !d.overdue && !d.today && (!d.due || d.due > addDays(today, 7))),
      ...(days ? { strip: stripDuties(all, days) } : {}),
    };
  }

  /**
   * The login ids of the people this person leads: the members of the teams whose leader is set to
   * them (common/customer-sight.ts ledTeamOf), their employee record found as everywhere else.
   */
  private async ledUserIds(me: RequestUser): Promise<string[]> {
    const employeeId = await new WorkVisibilityService(this.prisma).employeeIdFor(me);
    if (!employeeId) return [];
    const { members } = await ledTeamOf(this.prisma, employeeId);
    return [...new Set(members.map((m) => m.userId).filter((x): x is string => !!x))];
  }

  /** Each member's duties today and their work in the period (this week unless the page says). */
  async team(me: RequestUser, q: Record<string, string>) {
    const r = rangeOf(q.from, q.to);
    const today = bangkok(Date.now()).day;
    const [people, rows, holders, positions, plans] = await Promise.all([
      this.people(),
      this.prisma.marketingContentItem.findMany({
        where: { OR: [{ status: { in: [...OPEN] } }, { publishedAt: { gte: r.start, lte: r.end } }, { decidedAt: { gte: r.start, lte: r.end } }] }, take: 3000,
      }),
      this.holders(), this.positions(),
      this.prisma.marketingContentPlan.findMany({ where: { active: true }, select: { active: true, section: true, designerId: true }, take: 3000 }),
    ]);
    // the items as the Team tab reads them (owner, 2027-01-02): an open position's places are the
    // position's, and the Marketing manager approves that work
    const held = heldItems(rows, holders, positions);
    const onItems = new Set(held.flatMap((x) => [x.ownerId, x.designerId, x.approverId, x.decidedById]).filter((id): id is string => !!id && !isPositionRef(id)));
    const extra = await this.names([...onItems].filter((id) => !people.some((p) => p.id === id)));
    const members = [
      ...people.filter((p) => p.team || onItems.has(p.id)),
      ...[...extra.values()].map((p) => ({ ...p, role: '', team: false, approver: false })),
    ];
    const inSlots = new Set(Object.values(holders).filter(Boolean) as string[]);
    // a role holder is on the team whatever their profile says; their name comes with them
    const holderNames = await this.names([...inSlots].filter((id) => !members.some((m) => m.id === id)));
    const everyone = [...members, ...[...holderNames.values()].map((p) => ({ ...p, role: '', team: true, approver: false }))];
    const lines = everyone.map((p) => ({ person: { id: p.id, name: p.name, photoUrl: p.photoUrl }, team: p.team || inSlots.has(p.id), ...personLine(p.id, held, today, r.from, r.to) }))
      .sort((a, b) => b.overdue - a.overdue || b.today - a.today || a.person.name.localeCompare(b.person.name));
    const hasWork = new Set(lines.filter((l) => l.open || l.published || l.decided).map((l) => l.person.id));
    const groups = teamGroups(holders, lines.map((l) => l.person), hasWork, positions);
    return {
      from: r.from, to: r.to, today, lines, viewerLeads: isLead(this.actor(me)),
      // the positions first (owner, 2026-12-31), then whoever else has work; each with its open work,
      // which must be none before it is retired (owner, 2027-01-01). An open position's card has its own
      // figures and list, like a person's ("Same figures + its list", owner, 2027-01-02)
      roles: groups.roles.map((g) => ({
        ...g, openWork: openWorkOf({ id: g.role, sections: g.sections.map((x) => x.code) }, g.holderId, rows, plans),
        openLine: !g.holderId && g.role !== MANAGER_SLOT
          ? (() => { const ref = positionRef(g.role); return { person: this.refPerson(positions, ref), team: true, ...personLine(ref, held, today, r.from, r.to) }; })()
          : null,
      })),
      others: groups.others,
      canChangeRoles: rolesChangeableBy(this.actor(me), holders, positions),
      canAddPositions: !mayAddPosition(this.actor(me), holders),
      canEditPositions: !mayEditPosition(this.actor(me)),
    };
  }

  // ── the role slots ───────────────────────────────────────────────────────────────────────────

  /** Who held each role, newest first: for the reports to stay right, and for the Team tab's history. */
  async roleHistory(role?: string) {
    const one = typeof role === 'string' && role ? role.slice(0, 60) : null;
    const [rows, positions] = await Promise.all([
      this.prisma.marketingRoleHolder.findMany({ where: one ? { role: one } : {}, orderBy: { fromAt: 'desc' }, take: 200 }),
      this.positions(),
    ]);
    const who = await this.names(rows.flatMap((r) => [r.userId, r.setById, r.endedById]));
    const p = (id: string | null) => (id ? who.get(id) ?? { id, name: 'Unknown', photoUrl: null } : null);
    return { history: rows.map((r) => ({ id: r.id, role: r.role, roleName: positionName(positions, r.role), person: p(r.userId), from: r.fromAt, to: r.toAt, setBy: p(r.setById), endedBy: p(r.endedById) })) };
  }

  /**
   * Puts a person in a role, or leaves it open (owner, 2026-12-31). The role's OPEN items and active
   * repeat plans move from the person who held it to the new one (to the Marketing manager when it is
   * left open); finished work, done steps and reports keep who did them. Open work with no type is not
   * the role's to move: it is listed back, with anything that could not move, to be handed over by hand.
   */
  async setRole(me: RequestUser, roleId: unknown, body: { userId?: unknown }) {
    const [holders, positions] = await Promise.all([this.holders(), this.positions()]);
    const pos = typeof roleId === 'string' ? positionOf(positions, roleId) : null;
    if (!pos || !pos.active) throw new BadRequestException('Unknown marketing role');
    const role = pos.id;
    const refused = mayChangeRole(this.actor(me), role, holders);
    if (refused) throw new ForbiddenException(refused);
    const userId = typeof body?.userId === 'string' && body.userId.trim() ? body.userId.trim().slice(0, 40) : null;
    const was = holders[role] ?? null;
    if (userId === was) return { ...(await this.roleHistory(role)), moved: 0, plans: 0, left: [] as { id: string; title: string; why: string; plan?: boolean }[] };
    if (userId && !(await this.prisma.user.findFirst({ where: { id: userId, isActive: true, role: { notIn: EXTERNAL_ROLES as never } }, select: { id: true } }))) {
      throw new BadRequestException('Choose an active member of staff');
    }
    const now = new Date();
    const manager = role !== MANAGER_SLOT ? holders[MANAGER_SLOT] ?? null : null;
    const to = userId ?? manager;
    // an open role's work was stored on the Marketing manager (and read as the position's)
    const from = was ?? manager;
    const toMayApprove = to ? await this.mayApprove(to) : false;
    const sections = [...pos.sections];
    const left: { id: string; title: string; why: string; plan?: boolean }[] = [];
    const movedIds: string[] = [];
    let plans = 0;
    await this.prisma.$transaction(async (tx) => {
      if (was) {
        const w = await tx.marketingRoleHolder.updateMany({ where: { role, toAt: null }, data: { toAt: now, endedById: me.id } });
        if (!w.count) throw new ConflictException('Someone changed this role just now. Open the Team tab again');
      }
      if (userId) await tx.marketingRoleHolder.create({ data: { role, userId, fromAt: now, setById: me.id } });
      if (!from || !to || from === to) return;
      const also = [...designsOnOf(role)] as string[];
      if (!was) {
        // filling an open position: exactly the places the rule read as its own move to its new person
        // (owner, 2027-01-02: "When someone is Set in the position, the open work moves to them")
        const theirs = { section: { in: [...sections, ...also] }, OR: [{ ownerId: from }, { designerId: from }] };
        const items = await tx.marketingContentItem.findMany({ where: { status: { in: [...OPEN] }, ...theirs }, take: 2000 });
        for (const it of items) {
          const h = fillPatch(it, role, to, holders, positions);
          if (!h) continue;
          if ('conflict' in h) { left.push({ id: it.id, title: it.title, why: h.conflict }); continue; }
          const w = await tx.marketingContentItem.updateMany({ where: { id: it.id, status: it.status, version: it.version }, data: h.patch });
          if (w.count) movedIds.push(it.id);
        }
        const ps = await tx.marketingContentPlan.findMany({ where: { active: true, ...theirs }, take: 300 });
        for (const pl of ps) {
          const h = fillPatch({ ...pl, status: 'draft' }, role, to, holders, positions);
          if (!h) continue;
          if ('conflict' in h) { left.push({ id: pl.id, title: pl.title, why: h.conflict, plan: true }); continue; }
          await tx.marketingContentPlan.update({ where: { id: pl.id }, data: h.patch });
          plans += 1;
        }
        return;
      }
      const onIt = [{ ownerId: from }, { designerId: from }, { approverId: from }];
      const items = await tx.marketingContentItem.findMany({ where: { status: { in: [...OPEN] }, section: { in: sections }, OR: onIt }, take: 2000 });
      for (const it of items) {
        const h = handOver(it, from, to, toMayApprove);
        if (!h) continue;
        if ('conflict' in h) { left.push({ id: it.id, title: it.title, why: h.conflict }); continue; }
        const w = await tx.marketingContentItem.updateMany({ where: { id: it.id, status: it.status, version: it.version }, data: h.patch });
        if (w.count) movedIds.push(it.id);
      }
      const ps = await tx.marketingContentPlan.findMany({ where: { active: true, section: { in: sections }, OR: onIt }, take: 300 });
      for (const pl of ps) {
        const h = handOver({ ...pl, status: 'draft' }, from, to, toMayApprove);
        if (!h) continue;
        if ('conflict' in h) { left.push({ id: pl.id, title: pl.title, why: h.conflict, plan: true }); continue; }
        await tx.marketingContentPlan.update({ where: { id: pl.id }, data: h.patch });
        plans += 1;
      }
      // the pictures for posts and ads are the Graphic Designer's (owner, 2027-01-01): the designer place only
      if (also.length) {
        const more = await tx.marketingContentItem.findMany({ where: { status: { in: [...OPEN] }, section: { in: also }, designerId: from }, take: 2000 });
        for (const it of more) {
          const h = handOver(it, from, to, toMayApprove, 'design');
          if (!h || 'conflict' in h) continue;
          const w = await tx.marketingContentItem.updateMany({ where: { id: it.id, status: it.status, version: it.version }, data: h.patch });
          if (w.count) movedIds.push(it.id);
        }
        const morePlans = await tx.marketingContentPlan.findMany({ where: { active: true, section: { in: also }, designerId: from }, take: 300 });
        for (const pl of morePlans) {
          const h = handOver({ ...pl, status: 'draft' }, from, to, toMayApprove, 'design');
          if (!h || 'conflict' in h) continue;
          await tx.marketingContentPlan.update({ where: { id: pl.id }, data: h.patch });
          plans += 1;
        }
      }
      if (role === MANAGER_SLOT && userId) {
        // a new Marketing manager: the places the one before held on paper for open positions go to the
        // new one, so they are still read as the positions', and her approval of them with them
        const rest = { section: { notIn: sections }, OR: [{ ownerId: from }, { designerId: from }] };
        const more = await tx.marketingContentItem.findMany({ where: { status: { in: [...OPEN] }, ...rest }, take: 3000 });
        for (const it of more) {
          const h = managerPatch(it, to, holders, positions, toMayApprove);
          if (!h) continue;
          if ('conflict' in h) { left.push({ id: it.id, title: it.title, why: h.conflict }); continue; }
          const w = await tx.marketingContentItem.updateMany({ where: { id: it.id, status: it.status, version: it.version }, data: h.patch });
          if (w.count) movedIds.push(it.id);
        }
        const morePlans = await tx.marketingContentPlan.findMany({ where: { active: true, ...rest }, take: 300 });
        for (const pl of morePlans) {
          const h = managerPatch({ ...pl, status: 'draft' }, to, holders, positions, toMayApprove);
          if (!h) continue;
          if ('conflict' in h) { left.push({ id: pl.id, title: pl.title, why: h.conflict, plan: true }); continue; }
          await tx.marketingContentPlan.update({ where: { id: pl.id }, data: h.patch });
          plans += 1;
        }
      }
      // the Marketing manager's own untyped work is not this role's
      const untyped = await tx.marketingContentItem.findMany({ where: { status: { in: [...OPEN] }, section: null, OR: onIt }, select: { id: true, title: true }, take: 200 });
      left.push(...untyped.map((u) => ({ id: u.id, title: u.title, why: 'It has no type yet, so it is not this role\'s to move' })));
    }).catch((e) => {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('Someone changed this role just now. Open the Team tab again');
      throw e;
    });
    this.audit.log(me.id, 'update', 'marketing_role', role, { role, from: was, to: userId, moved: movedIds.length, plans }).catch(() => undefined);
    for (const id of movedIds) this.audit.log(me.id, 'update', CONTENT_ENTITY, id, { handedOver: { role, from, to } }).catch(() => undefined);
    const who = me.name || 'Somebody';
    if (userId) await this.tell(ASSIGNED_KEY, [userId], me, `${who} made you ${pos.name}`, movedIds.length || plans ? `${movedIds.length} open item${movedIds.length === 1 ? '' : 's'} and ${plans} repeat plan${plans === 1 ? '' : 's'} are yours now` : 'Its new work comes to you', `${PAGE}?view=team`);
    // left open: its work waits under the position, and the Marketing manager approves it (owner, 2027-01-02)
    else if (to && (movedIds.length || plans)) await this.tell(ASSIGNED_KEY, [to], me, `${pos.name} is open: you approve its work`, `${movedIds.length} open item${movedIds.length === 1 ? '' : 's'} and ${plans} repeat plan${plans === 1 ? '' : 's'} show under ${pos.name} (open) until someone holds it. You approve them`, `${PAGE}?view=team`);
    this.changed('');
    return { ...(await this.roleHistory(role)), moved: movedIds.length, plans, left };
  }

  // ── positions and team members (owner, 2027-01-01) ───────────────────────────────────────────
  //
  // "Please add option to add new team member and position". The owner's answers: pick an existing staff
  // account, whose department becomes Marketing; a positions table (name, types of work, writes or
  // designs, order, in use); the Marketing manager and managers add; managers rename or retire.

  /** The types of work a change moves, in words: "SEO blog from SEO / Website / Email marketing". */
  private movedWords(positions: readonly Position[], moves: readonly SectionMove[], newId: string, newName: string) {
    const nameOf = (id: string | null) => (!id ? null : id === newId ? newName : positionName(positions, id));
    return moves.map((m) => ({ section: m.section, name: SECTION_LABEL[m.section as Section] ?? m.section, from: nameOf(m.from), to: nameOf(m.to || newId) }));
  }

  /** Writes a position and the types of work it takes from, or gives to, the others: all or nothing. */
  private async writePositions(positions: readonly Position[], moves: readonly SectionMove[], id: string, write: (tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0]) => Promise<unknown>) {
    const others = [...applyMoves(positions, moves, id)].filter(([pid]) => pid !== id);
    await this.prisma.$transaction(async (tx) => {
      await write(tx);
      for (const [pid, sections] of others) await tx.marketingPosition.update({ where: { id: pid }, data: { sections } });
    });
  }

  /** '+ Add position': its name, its types of work (taken from the position that had them), writes or designs. */
  async addPosition(me: RequestUser, body: unknown) {
    const [holders, positions] = await Promise.all([this.holders(), this.positions()]);
    const refused = mayAddPosition(this.actor(me), holders);
    if (refused) throw new ForbiddenException(refused);
    const c = cleanPosition(body, positions, SECTIONS);
    if ('error' in c) throw new BadRequestException(c.error);
    const id = newPositionId(c.value.name, positions.map((p) => p.id));
    const order = Math.max(0, ...positions.map((p) => p.order)) + 1;
    await this.writePositions(positions, c.moves, id, (tx) => tx.marketingPosition.create({
      data: { id, name: c.value.name, sections: c.value.sections, does: c.value.does, sortOrder: order, active: true },
    })).catch((e) => {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('A position with that code was added just now. Try again');
      throw e;
    });
    const moved = this.movedWords(positions, c.moves, id, c.value.name);
    this.audit.log(me.id, 'create', 'marketing_position', id, { ...c.value, moved }).catch(() => undefined);
    this.changed('');
    return { id, name: c.value.name, moved };
  }

  /** Changes a position: its name, its types of work, whether it writes or designs. Managers only. */
  async editPosition(me: RequestUser, id: string, body: unknown) {
    const refused = mayEditPosition(this.actor(me));
    if (refused) throw new ForbiddenException(refused);
    const positions = await this.positions();
    const was = positionOf(positions, id);
    if (!was || !was.active) throw new NotFoundException('That position is not there any more');
    const c = cleanPosition(body, positions, SECTIONS, id);
    if ('error' in c) throw new BadRequestException(c.error);
    await this.writePositions(positions, c.moves, id, (tx) => tx.marketingPosition.update({
      where: { id }, data: { name: c.value.name, sections: c.value.sections, does: c.value.does },
    }));
    const moved = this.movedWords(positions, c.moves, id, c.value.name);
    this.audit.log(me.id, 'update', 'marketing_position', id, { from: { name: was.name, sections: was.sections, does: was.does }, to: c.value, moved }).catch(() => undefined);
    this.changed('');
    return { id, name: c.value.name, moved };
  }

  /**
   * Retires a position with no open work (managers only; never the Marketing manager). Its types of work
   * go to the Marketing manager, and whoever held it leaves it: the history of who held it stays.
   */
  async retirePosition(me: RequestUser, id: string) {
    const refused = mayEditPosition(this.actor(me));
    if (refused) throw new ForbiddenException(refused);
    const [holders, positions] = await Promise.all([this.holders(), this.positions()]);
    const p = positionOf(positions, id);
    const holderId = holders[id] ?? null;
    const secs = p?.sections ?? [];
    const also = [...designsOnOf(id)] as string[];
    const where = { OR: [{ section: { in: secs } }, ...(holderId && also.length ? [{ section: { in: also }, designerId: holderId }] : [])] };
    const [items, plans] = p ? await Promise.all([
      this.prisma.marketingContentItem.findMany({ where: { status: { in: [...OPEN] }, ...where }, select: { status: true, section: true, designerId: true }, take: 5000 }),
      this.prisma.marketingContentPlan.findMany({ where: { active: true, ...where }, select: { active: true, section: true, designerId: true }, take: 2000 }),
    ]) : [[], []];
    const why = retireRefusal(p, p ? openWorkOf(p, holderId, items, plans) : 0);
    if (why) throw new BadRequestException(why);
    const moves: SectionMove[] = secs.map((section) => ({ section, from: id, to: MANAGER_SLOT }));
    const now = new Date();
    await this.writePositions(positions, moves, id, async (tx) => {
      await tx.marketingPosition.update({ where: { id }, data: { active: false, sections: [] } });
      if (holderId) await tx.marketingRoleHolder.updateMany({ where: { role: id, toAt: null }, data: { toAt: now, endedById: me.id } });
    });
    const moved = this.movedWords(positions, moves, id, p!.name);
    this.audit.log(me.id, 'update', 'marketing_position', id, { retired: true, name: p!.name, holderId, moved }).catch(() => undefined);
    if (holderId && holderId !== me.id) await this.tell(ASSIGNED_KEY, [holderId], me, `${p!.name} is retired`, `${me.name || 'A manager'} retired the position you held. You stay on the Marketing team`, `${PAGE}?view=team`);
    this.changed('');
    return { id, name: p!.name, moved, holderLeft: holderId };
  }

  /** Staff accounts that could join the Marketing team: active, with a staff record in another department. */
  async memberCandidates(me: RequestUser, q: Record<string, string>) {
    const refused = mayAddPosition(this.actor(me), await this.holders());
    if (refused) throw new ForbiddenException(refused);
    const needle = str(q.q, 60);
    const rows = await this.prisma.user.findMany({
      where: {
        isActive: true, role: { notIn: EXTERNAL_ROLES as never },
        employee: { is: { isActive: true } },
        NOT: { employee: { is: { department: { is: { code: MARKETING_DEPARTMENT } } } } },
        ...(needle ? { name: { contains: needle, mode: 'insensitive' as const } } : {}),
      },
      select: { id: true, name: true, photoUrl: true, employee: { select: { photoUrl: true, department: { select: { name: true } } } } },
      orderBy: { name: 'asc' }, take: 60,
    });
    return { candidates: rows.map((u) => ({ id: u.id, name: u.name, photoUrl: u.photoUrl ?? u.employee?.photoUrl ?? null, department: u.employee?.department?.name ?? null })) };
  }

  /** 'Add team member': the person's department becomes Marketing, so they are on the Team tab and can be Set. */
  async addMember(me: RequestUser, body: { userId?: unknown }) {
    const refused = mayAddPosition(this.actor(me), await this.holders());
    if (refused) throw new ForbiddenException(refused);
    const userId = typeof body?.userId === 'string' ? body.userId.trim().slice(0, 40) : '';
    const u = userId ? await this.prisma.user.findFirst({
      where: { id: userId, isActive: true, role: { notIn: EXTERNAL_ROLES as never } },
      select: { id: true, name: true, photoUrl: true, employee: { select: { id: true, isActive: true, departmentId: true, photoUrl: true, department: { select: { code: true, name: true } } } } },
    }) : null;
    if (!u) throw new BadRequestException('Choose an active member of staff');
    const person = { id: u.id, name: u.name, photoUrl: u.photoUrl ?? u.employee?.photoUrl ?? null };
    if (!u.employee || !u.employee.isActive) throw new BadRequestException(`${u.name} has no active staff record yet. Add one under HR first, then add them here`);
    if (u.employee.department?.code === MARKETING_DEPARTMENT) return { person, already: true, from: null };
    const dept = await this.prisma.department.findUnique({ where: { code: MARKETING_DEPARTMENT }, select: { id: true } });
    if (!dept) throw new BadRequestException('The company has no Marketing department yet (code MARKETING). Add it under Master Data first');
    await this.prisma.employee.update({ where: { id: u.employee.id }, data: { departmentId: dept.id } });
    this.audit.log(me.id, 'update', 'employee', u.employee.id, {
      changes: { departmentId: { from: u.employee.departmentId, to: dept.id } }, via: 'Content Planner: Add team member', userId: u.id,
    }).catch(() => undefined);
    if (u.id !== me.id) await this.tell(ASSIGNED_KEY, [u.id], me, 'You are on the Marketing team', `${me.name || 'A manager'} added you to the Marketing team in the Content Planner`, `${PAGE}?view=team`);
    this.changed('');
    return { person, already: false, from: u.employee.department?.name ?? null };
  }

  // ── the Marketing reports (owner, 2026-12-31) ────────────────────────────────────────────────

  /**
   * Each section's work and each person's, for a period: what is open, late, going out, posted, posted
   * late; every finished step and how late, with the reasons given. Every figure carries the items it
   * counts. The finished steps are recorded from the day this went live; before that, an item counts
   * by its publish day only.
   */
  async reports(me: RequestUser, q: Record<string, string>) {
    const r = rangeOf(q.from, q.to);
    const today = bangkok(Date.now()).day;
    const [rows, stepRows, roleRows, people, holders, firstStep, positions] = await Promise.all([
      this.prisma.marketingContentItem.findMany({
        where: { OR: [{ status: { in: [...OPEN] } }, { publishedAt: { gte: r.start, lte: r.end } }, { publishAt: { gte: r.start, lte: r.end } }] }, take: 5000,
      }),
      this.prisma.marketingContentStep.findMany({ where: { doneAt: { gte: r.start, lte: r.end } }, orderBy: { doneAt: 'asc' }, take: 20000 }),
      this.prisma.marketingRoleHolder.findMany({ orderBy: { fromAt: 'asc' }, take: 1000 }),
      this.people(),
      this.holders(),
      this.prisma.marketingContentStep.findFirst({ orderBy: { doneAt: 'asc' }, select: { doneAt: true } }),
      this.positions(),
    ]);
    // a step finished in the period on an item that went out before it still counts: read that item too
    const missing = [...new Set(stepRows.map((s) => s.itemId))].filter((id) => !rows.some((x) => x.id === id));
    const raw = missing.length ? [...rows, ...(await this.prisma.marketingContentItem.findMany({ where: { id: { in: missing } } }))] : rows;
    // as the reports read them (owner, 2027-01-02): an open position's places count under "<Position> (open)",
    // and so do the steps the Marketing manager did in them while it had nobody; she approves that work
    const all = heldItems(raw, holders, positions);
    const rawOf = new Map(raw.map((i) => [i.id, i]));
    const counted = stepRows.map((s) => { const it = rawOf.get(s.itemId); return it ? { ...s, userId: stepCountsAs(s, it, roleRows, positions) } : s; });
    const needle = str(q.q, 100).toLowerCase();
    const personId = str(q.personId, 80);
    // one channel only (Email is its own since 2026-12-31); a code not on the list filters nothing
    const channel = (CHANNELS as readonly string[]).includes(q.channel) ? q.channel : '';
    const items = all.filter((i) => (!needle || `${i.title} ${i.project ?? ''}`.toLowerCase().includes(needle))
      && (!channel || i.channels.includes(channel))
      && (!personId || [i.ownerId, i.designerId, i.approverId].includes(personId) || counted.some((s) => s.itemId === i.id && s.userId === personId)));
    const ids = new Set(items.map((i) => i.id));
    const steps: StepRow[] = counted.filter((s) => ids.has(s.itemId) && (!personId || s.userId === personId));
    const sectionOf = new Map(items.map((i) => [i.id, isSection(i.section) ? i.section : null]));

    const codes: (Section | null)[] = q.section === 'none' ? [null] : isSection(q.section) ? [q.section] : [...SECTIONS, null];
    const sections = codes.map((code) => {
      const mine = items.filter((i) => (isSection(i.section) ? i.section : null) === code);
      const role = roleOfSection(code, positions);
      return {
        code, name: code ? SECTION_LABEL[code] : 'No type yet',
        role, roleName: role ? positionName(positions, role) : null,
        ownerId: role ? holders[role] ?? null : null,
        routesToId: role && !holders[role] && role !== MANAGER_SLOT ? holders[MANAGER_SLOT] ?? null : null,
        owners: role ? holdersDuring(roleRows, role, r.from, r.to) : [],
        ...sectionFigures(mine, steps.filter((s) => sectionOf.get(s.itemId) === code), today, r.from, r.to),
      };
    }).filter((x) => x.code !== null || x.open.length || x.posted.length || x.steps);

    const roleOf = new Map<string, string[]>();
    for (const { id: role } of activePositions(positions)) if (holders[role]) roleOf.set(holders[role]!, [...(roleOf.get(holders[role]!) ?? []), role]);
    const onWork = new Set([...items.flatMap((i) => [i.ownerId, i.designerId, i.approverId]), ...steps.map((s) => s.userId), ...roleOf.keys()].filter(Boolean) as string[]);
    const known = new Map(people.map((p) => [p.id, p]));
    const extra = await this.names([...onWork].filter((id) => !known.has(id) && !isPositionRef(id)));
    const sectionItems = q.section ? items.filter((i) => codes.includes(isSection(i.section) ? i.section : null)) : items;
    const lines = [...onWork].filter((id) => !personId || id === personId).map((id) => {
      const p = isPositionRef(id) ? this.refPerson(positions, id) : known.get(id) ?? extra.get(id) ?? { id, name: 'Unknown', photoUrl: null };
      const sectionSteps = q.section ? steps.filter((s) => codes.includes(sectionOf.get(s.itemId) ?? null)) : steps;
      // an open position's line carries its position, as a holder's line does
      const roles = isPositionRef(id) ? [codeOfRef(id)] : roleOf.get(id) ?? [];
      return { person: { id, name: p.name, photoUrl: p.photoUrl }, roles: roles.map((x) => ({ code: x, name: positionName(positions, x) })), ...personFigures(id, sectionItems, sectionSteps, today) };
    }).filter((l) => l.roles.length || l.steps || l.open.length)
      .sort((a, b) => b.roles.length - a.roles.length || b.late - a.late || b.lateNow.length - a.lateNow.length || a.person.name.localeCompare(b.person.name));

    // the items every figure opens: enough to list them and open one
    const personNames = await this.names(items.flatMap((i) => [i.ownerId, i.designerId]).filter((id) => !isPositionRef(id)));
    const names = { get: (id: string) => (isPositionRef(id) ? this.refPerson(positions, id) : personNames.get(id)) };
    // their files, so each line of a list shows the visual (owner, 2027-01-02: "the photo if something is
    // attached, it needs to show the visual as we are doing creative"): the first photo is the cover, as on a card
    const fileRows = items.length ? await this.prisma.attachment.findMany({
      where: { entity: CONTENT_ENTITY, entityId: { in: items.map((i) => i.id) } },
      orderBy: { createdAt: 'asc' }, select: { id: true, entityId: true, name: true, contentType: true, size: true, uploadedById: true, createdAt: true },
    }) : [];
    const filesOf = cardFilesOf(fileRows);
    const index = Object.fromEntries(items.map((i) => [i.id, {
      id: i.id, title: i.title, status: i.status, statusLabel: STATUS_LABEL[i.status as Status] ?? i.status,
      section: isSection(i.section) ? i.section : null, publishDay: publishDay(i.publishAt),
      owner: names.get(i.ownerId) ?? null, designer: i.designerId ? names.get(i.designerId) ?? null : null,
      // the post on the social media, for the Post report box (owner, 2027-01-02)
      publishedUrl: i.status === 'published' ? i.publishedUrl ?? null : null,
      // what a list line shows to guide the reader: the kind of content, where it goes, a piece of its copy, its visual
      ...reportLineOf(i, filesOf.get(i.id) ?? []),
    }]));
    const lateBy = [...new Set(steps.filter((s) => s.daysLate > 0).map((s) => s.userId))];
    const reasonPeople = await this.names(lateBy.filter((id) => !isPositionRef(id)));
    return {
      from: r.from, to: r.to, today, sections, people: lines, items: index,
      who: Object.fromEntries([...reasonPeople.entries(), ...lateBy.filter(isPositionRef).map((id) => [id, this.refPerson(positions, id)] as const)]),
      recordedFrom: firstStep ? bangkok(firstStep.doneAt).day : null,
    };
  }

  // ── repeat plans ─────────────────────────────────────────────────────────────────────────────

  private planValues(p: PlanRow): Partial<CleanPlan> {
    return {
      title: p.title, category: p.category, approach: p.approach as CleanPlan['approach'], channels: p.channels as CleanPlan['channels'], project: p.project,
      section: isSection(p.section) ? p.section : null,
      ownerId: p.ownerId, designerId: p.designerId, approverId: p.approverId, copyText: p.copyText, visualGuide: p.visualGuide,
      budgetSatang: p.budgetSatang == null ? null : Number(p.budgetSatang), repeat: p.repeat as CleanPlan['repeat'], weekdays: p.weekdays,
      monthDay: p.monthDay, time: p.time, copyLeadDays: p.copyLeadDays, designLeadDays: p.designLeadDays,
      startsOn: dayOf(p.startsOn)!, endsOn: dayOf(p.endsOn), active: p.active,
    };
  }

  async plans() {
    const [rows, ctx] = await Promise.all([this.prisma.marketingContentPlan.findMany({ orderBy: [{ active: 'desc' }, { title: 'asc' }], take: 300 }), this.openContext()]);
    const people = await this.names([ctx.holders[MANAGER_SLOT], ...rows.flatMap((p) => [p.ownerId, p.designerId, p.approverId])]);
    const person = (id: string | null) => (id ? people.get(id) ?? { id, name: 'Unknown', photoUrl: null } : null);
    const today = bangkok(Date.now()).day;
    const made = rows.length ? await this.prisma.marketingContentItem.groupBy({ by: ['planId'], where: { planId: { in: rows.map((p) => p.id) } }, _count: { _all: true } }) : [];
    return {
      plans: rows.map((p) => {
        const v = this.planValues(p);
        return {
          ...v, id: p.id, budget: baht(p.budgetSatang), madeUntil: p.madeUntil,
          owner: people.get(p.ownerId) ?? null, designer: p.designerId ? people.get(p.designerId) ?? null : null, approver: p.approverId ? people.get(p.approverId) ?? null : null,
          // the places an open position holds on the cards it makes (owner, 2027-01-02), as on an item
          held: this.heldView(p, openPlaces(p, ctx.holders, ctx.positions), ctx.positions, person),
          next: planDays({ repeat: p.repeat, weekdays: p.weekdays, monthDay: p.monthDay, startsOn: v.startsOn!, endsOn: v.endsOn ?? null, active: p.active }, today, addDays(today, 62)).slice(0, 4),
          items: made.find((m) => m.planId === p.id)?._count._all ?? 0,
        };
      }),
    };
  }

  async savePlan(me: RequestUser, id: string | null, body: Record<string, unknown>) {
    const cur = id ? await this.prisma.marketingContentPlan.findUnique({ where: { id } }) : null;
    if (id && !cur) throw new NotFoundException('Repeat plan not found');
    if (cur && ![cur.createdById, cur.ownerId].includes(me.id) && !isLead(this.actor(me))) throw new ForbiddenException('Only whoever made this plan, its writer, or a manager can change it');
    const cats = (await this.categories()).map((c) => c.code);
    const { value, problems } = cleanPlan(body, cats, cur ? this.planValues(cur) : {});
    if (!value) throw new BadRequestException(problems.join('; '));
    await this.assertMayAssign(me, [value.ownerId !== cur?.ownerId ? value.ownerId : null, value.designerId !== cur?.designerId ? value.designerId : null]);
    await this.assertPeople(value);
    const data = planColumns(value);
    const row = cur
      ? await this.prisma.marketingContentPlan.update({ where: { id: cur.id }, data })
      : await this.prisma.marketingContentPlan.create({ data: { ...data, createdById: me.id } });
    this.audit.log(me.id, cur ? 'update' : 'create', 'marketing_content_plan', row.id, { title: row.title, repeat: row.repeat, active: row.active }).catch(() => undefined);
    // its next three weeks at once, so the calendar shows them now and not after tonight's run
    const made = await this.makeFromPlans(Date.now(), row.id);
    return { id: row.id, made: made.made };
  }

  /**
   * Makes each active plan's items up to three weeks ahead. A day already made is never made twice:
   * the (plan, day) pair is unique, and `madeUntil` moves only forward.
   */
  async makeFromPlans(now = Date.now(), only?: string | readonly string[]) {
    const today = bangkok(now).day;
    const ids = only === undefined ? null : typeof only === 'string' ? [only] : [...only];
    if (ids && !ids.length) return { plans: 0, made: 0 };
    const plans = await this.prisma.marketingContentPlan.findMany({ where: { active: true, ...(ids ? { id: ids.length === 1 ? ids[0] : { in: ids } } : {}) } });
    // an open position's places on a plan are nobody's to be told of (owner, 2027-01-02)
    const ctx = plans.length ? await this.openContext() : null;
    let made = 0;
    // one note a person a run, however many plans made their cards (the monthly plan has twenty-six)
    const told = new Map<string, { count: number; titles: string[] }>();
    for (const p of plans) {
      const v = this.planValues(p) as CleanPlan;
      const win = planWindow({ repeat: p.repeat, weekdays: p.weekdays, monthDay: p.monthDay, startsOn: v.startsOn, endsOn: v.endsOn, active: p.active, madeUntil: p.madeUntil }, today);
      if (!win) continue;
      const days = planDays({ repeat: p.repeat, weekdays: p.weekdays, monthDay: p.monthDay, startsOn: v.startsOn, endsOn: v.endsOn, active: p.active }, win.from, win.to);
      try {
        const res = days.length
          ? await this.prisma.marketingContentItem.createMany({
            data: days.map((day) => {
              const it = itemOfPlan({ ...v, id: p.id }, day, today);
              return { ...it, budgetSatang: it.budgetSatang == null ? null : BigInt(it.budgetSatang), createdById: p.createdById };
            }),
            skipDuplicates: true,
          })
          : { count: 0 };
        await this.prisma.marketingContentPlan.updateMany({ where: { id: p.id, OR: [{ madeUntil: null }, { madeUntil: { lt: win.to } }] }, data: { madeUntil: win.to } });
        made += res.count;
        if (res.count) {
          const h = ctx ? asHeld(p, ctx.holders, ctx.positions) : p;
          for (const uid of new Set([h.ownerId, h.designerId].filter((x): x is string => !!x && !isPositionRef(x)))) {
            const t = told.get(uid) ?? { count: 0, titles: [] };
            t.count += res.count; t.titles.push(p.title); told.set(uid, t);
          }
          this.changed('');
        }
      } catch (e) {
        this.logger.warn(`repeat plan ${p.id}: ${(e as Error).message}`);
      }
    }
    for (const [uid, t] of told) {
      const body = t.titles.slice(0, 6).join(' · ') + (t.titles.length > 6 ? ` · +${t.titles.length - 6} more` : '');
      await this.tell(ASSIGNED_KEY, [uid], null, `${t.count} new content item${t.count > 1 ? 's' : ''} from ${t.titles.length > 1 ? `${t.titles.length} repeat plans` : 'a repeat plan'}`, body, `${PAGE}?view=duties`);
    }
    return { plans: plans.length, made };
  }

  // ── the monthly plan (owner, 2027-01-01) ─────────────────────────────────────────────────────

  /** Who may load it: a manager, or the Marketing manager. */
  private mayLoad(me: RequestUser, holders: Holders) {
    return isLead(this.actor(me)) || (!!me.id && holders[MANAGER_SLOT] === me.id);
  }

  /**
   * The GTG Online Marketing Plan as it would be loaded now: each plan with its position, who gets it
   * today (the holder, the Marketing manager while a position is open, or the person loading it when
   * there is nobody), how often, its colour, and whether a repeat plan of that name is already there.
   */
  async monthlyTemplate(me: RequestUser, q: Record<string, string>) {
    const today = bangkok(Date.now()).day;
    const startsOn = isDay(q.startsOn) && q.startsOn >= today ? q.startsOn : nextMonthStart(today);
    const approverId = str(q.approverId, 40) || null;
    const [holders, cats, existing, positions] = await Promise.all([
      this.holders(), this.categories(), this.prisma.marketingContentPlan.findMany({ select: { title: true }, take: 1000 }), this.positions(),
    ]);
    const rows = plansFor(holders, { startsOn, approverId, loaderId: me.id }, positions);
    const names = await this.names(rows.flatMap((r) => [r.writer.userId, r.designer?.userId]));
    const catOf = new Map(cats.map((c) => [c.code, c]));
    // a plan of the task is there already, whatever amount the team gave it since ("· 8" for "· 6")
    const had = this.templateKeysOf(existing);
    const placed = (x: { userId: string | null; via: string } | null) => (x ? { person: x.userId ? names.get(x.userId) ?? null : null, via: x.via } : null);
    return {
      startsOn, today, nextMonth: nextMonthStart(today), canLoad: this.mayLoad(me, holders), maxCount: MAX_PLAN_COUNT,
      plans: rows.map(({ template: t, writerRole, designerRole, writer, designer }) => {
        const color = catOf.get(t.category)?.color ?? categoryColor(t.category);
        return {
          key: t.key, title: t.title, category: t.category, categoryName: catOf.get(t.category)?.name ?? PLAN_CATEGORIES.find((c) => c.code === t.category)?.name ?? t.category,
          color, ink: inkOn(color), section: t.section, sectionName: SECTION_LABEL[t.section],
          role: writerRole, roleName: positionName(positions, writerRole), designerRole, designerRoleName: designerRole ? positionName(positions, designerRole) : null,
          writer: placed(writer), designer: placed(designer),
          when: whenText(t), channels: t.channels.map((c) => CHANNEL_LABEL[c]), brief: t.brief,
          copyLeadDays: t.copyLeadDays, designLeadDays: t.designLeadDays, exists: had.has(t.key), count: t.count, project: t.project,
          first: planDays({ repeat: t.repeat, weekdays: t.weekdays, monthDay: t.monthDay, startsOn, endsOn: null, active: true }, startsOn, addDays(startsOn, 45)).slice(0, 3),
        };
      }),
      // the plan's task types: a colour each, and whether loading adds them to Master Data
      categories: PLAN_CATEGORIES.map((c) => {
        const have = catOf.get(c.code);
        return { code: c.code, name: have?.name ?? c.name, color: have?.color ?? c.color, ink: inkOn(have?.color ?? c.color), missing: !have };
      }),
    };
  }

  /**
   * When the team keeps its categories in Master Data, the plan's task types are added there with their
   * colours, as the load asks; with none there, they are the planner's own already. A category the team
   * switched off stays off (its plans are skipped, and say why).
   */
  private async ensurePlanCategories(byId: string | null): Promise<string[]> {
    const rows = await this.prisma.masterData.findMany({ where: { category: CATEGORY_MASTER }, select: { code: true, isActive: true } });
    if (!rows.some((r) => r.isActive)) return [];
    const have = new Set(rows.map((r) => r.code));
    const add = PLAN_CATEGORIES.filter((c) => !have.has(c.code));
    if (!add.length) return [];
    await this.prisma.masterData.createMany({
      data: add.map((c, i) => ({ category: CATEGORY_MASTER, code: c.code, nameEn: c.name, nameTh: c.name, sortOrder: i, isActive: true, metadata: { color: c.color } })),
      skipDuplicates: true,
    });
    this.audit.log(byId ?? undefined, 'create', 'master_data', CATEGORY_MASTER, { added: add.map((c) => c.code) }).catch(() => undefined);
    return add.map((c) => c.code);
  }

  /** The tasks of the monthly plan these plans come from, by their titles (the amount is not looked at). */
  private templateKeysOf(plans: readonly { title: string }[]): Set<string> {
    return new Set(plans.map((p) => templateOfTitle(p.title)?.key).filter((k): k is string => !!k));
  }

  /**
   * Loads the monthly plan as repeat plans: { startsOn, approverId?, keys?, counts? } (keys: only those;
   * counts: a task's amount, 1 to 50, when it is not the plan's own). A plan of the task already there is
   * skipped, whatever its amount, so pressing twice adds nothing. Each plan's first three weeks are made
   * at once, like a plan saved by hand, with one note a person for all of them.
   */
  async loadMonthly(me: RequestUser, b: Record<string, unknown>) {
    const [holders, positions] = await Promise.all([this.holders(), this.positions()]);
    if (!this.mayLoad(me, holders)) throw new ForbiddenException('Only a manager or the Marketing manager can load the monthly plan');
    const today = bangkok(Date.now()).day;
    const startsOn = typeof b.startsOn === 'string' ? b.startsOn.trim() : '';
    if (!isDay(startsOn)) throw new BadRequestException('Choose the day the plan starts');
    if (startsOn < today) throw new BadRequestException('The plan cannot start before today');
    const approverId = typeof b.approverId === 'string' && b.approverId.trim() ? b.approverId.trim().slice(0, 40) : null;
    if (approverId && !(await this.mayApprove(approverId))) throw new BadRequestException('The approver must be a manager, an admin or the super admin');
    const keys = Array.isArray(b.keys) ? new Set(b.keys.filter((k): k is string => typeof k === 'string')) : null;
    const counts = this.cleanCounts(b.counts);
    const categoriesAdded = await this.ensurePlanCategories(me.id);
    const cats = (await this.categories()).map((c) => c.code);
    const skipped: { key: string; title: string; why: string }[] = [];
    const todo: { key: string; value: CleanPlan }[] = [];
    for (const r of plansFor(holders, { startsOn, approverId, loaderId: me.id, counts }, positions)) {
      const t = r.template;
      if (keys && !keys.has(t.key)) continue;
      const { value, problems } = cleanPlan(r.plan ? { ...r.plan, workingDay: r.plan.repeat === 'monthly' && r.plan.weekdays.length > 0 } : {}, cats);
      if (!value) { skipped.push({ key: t.key, title: t.title, why: problems.join('; ') }); continue; }
      try { await this.assertPeople(value); } catch (e) { skipped.push({ key: t.key, title: t.title, why: (e as Error).message }); continue; }
      todo.push({ key: t.key, value });
    }
    const created = await this.prisma.$transaction(async (tx) => this.createPlans(tx, todo, skipped, me.id));
    for (const c of created) this.audit.log(me.id, 'create', 'marketing_content_plan', c.id, { title: c.title, from: 'monthly_plan', startsOn }).catch(() => undefined);
    const { made } = await this.makeFromPlans(Date.now(), created.map((c) => c.id));
    if (created.length) this.changed('');
    return { created, skipped, made, categoriesAdded, startsOn };
  }

  /** The amounts asked for: { key: 1-50 }. One that is not a whole number from 1 to 50 is refused. */
  private cleanCounts(raw: unknown): Record<string, number> {
    if (raw == null) return {};
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequestException('The amounts must be a list of plans and numbers');
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const n = cleanCount(v);
      if (n === null) throw new BadRequestException(`How many must be a whole number from 1 to ${MAX_PLAN_COUNT}`);
      out[k.slice(0, 60)] = n;
    }
    return out;
  }

  /**
   * The plans made, in the transaction: read again inside, so a plan of the task made since the page
   * opened (or by another instance starting) is not made twice.
   */
  private async createPlans(
    tx: Pick<PrismaService, 'marketingContentPlan'>, todo: readonly { key: string; value: CleanPlan }[], skipped: { key: string; title: string; why: string }[], byId: string,
  ) {
    const existing = await tx.marketingContentPlan.findMany({ select: { title: true }, take: 1000 });
    const titles = new Set(existing.map((p) => p.title));
    const keys = this.templateKeysOf(existing);
    const out: { id: string; key: string; title: string }[] = [];
    for (const { key, value } of todo) {
      if (keys.has(key) || titles.has(value.title)) { skipped.push({ key, title: value.title, why: 'Already a repeat plan' }); continue; }
      const row = await tx.marketingContentPlan.create({ data: { ...planColumns(value), createdById: byId } });
      titles.add(value.title); keys.add(key);
      out.push({ id: row.id, key, title: row.title });
    }
    return out;
  }

  // ── the standard plan, loaded once at the deploy (owner, 2027-01-02) ────────────────────────────
  //
  // "make it as standard plan". The owner chose "Load it for me at the deploy": the server adds the
  // monthly plan's repeat plans once, from the first of next month, with no approver (chosen on each card).
  // Whoever holds each position gets its plans (the Marketing manager while one is open); with no
  // Marketing manager either, the first super admin, who hands them on. Once is once: the audit log keeps
  // a mark, and a plan of a task already there (loaded by hand, or renamed to another amount) is left.

  onApplicationBootstrap() {
    if (process.env.JEST_WORKER_ID || process.env.MARKETING_STANDARD_PLAN === 'off') return;
    // after the database changes (the plans' columns must be there), and never holding the boot up
    const t = setTimeout(() => { void this.standardPlanWhenReady(0); }, 30_000);
    if (typeof t.unref === 'function') t.unref();
  }

  private async standardPlanWhenReady(tries: number) {
    if (!this.prisma.migrationsDone) {
      if (tries >= 90) { this.logger.warn('Standard marketing plan not loaded: the database changes did not finish in 15 minutes; the next start tries again'); return; }
      const t = setTimeout(() => { void this.standardPlanWhenReady(tries + 1); }, 10_000);
      if (typeof t.unref === 'function') t.unref();
      return;
    }
    try {
      const r = await this.loadStandardPlan();
      this.logger.log(r.created ? `Standard marketing plan loaded: ${r.created} repeat plans from ${r.startsOn}` : `Standard marketing plan: ${r.why}`);
    } catch (e) {
      this.logger.warn(`Standard marketing plan not loaded (the next start tries again): ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    }
    try {
      const m = await this.startStandardPlanSooner();
      this.logger.log(m.moved
        ? `Standard marketing plan now starts on ${m.startsOn}: ${m.moved} repeat plans moved from ${STANDARD_PLAN_MOVE.was}, ${m.made} cards made`
        : `Standard marketing plan start: ${m.why}`);
    } catch (e) {
      this.logger.warn(`Standard marketing plan start not moved (the next start tries again): ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    }
  }

  /**
   * Moves the standard plan's start to 3 January (owner, 2027-01-02: "Start tomorrow, 3 Jan"), once: its
   * plans still waiting for 1 February, none of their cards made, start on 3 January (today, if that has
   * gone by), and their cards for the next three weeks are made. A plan the team already moved, paused or
   * began is left. Safe to run on every start and on two instances at once.
   */
  async startStandardPlanSooner(now = Date.now()): Promise<{ moved: number; made: number; startsOn: string | null; why: string }> {
    const none = (why: string) => ({ moved: 0, made: 0, startsOn: null, why });
    const mark = { entity: STANDARD_PLAN_MOVE_MARK.entity, entityId: STANDARD_PLAN_MOVE_MARK.entityId };
    if (await this.prisma.auditLog.findFirst({ where: mark, select: { id: true } })) return none('moved before');
    // nothing to move before the standard plan is there; no mark, so a later start moves it
    if (!(await this.prisma.auditLog.findFirst({ where: { entity: STANDARD_PLAN_MARK.entity, entityId: STANDARD_PLAN_MARK.entityId }, select: { id: true } }))) {
      return none('the standard plan is not loaded yet');
    }
    const today = bangkok(now).day;
    const startsOn = STANDARD_PLAN_MOVE.startsOn > today ? STANDARD_PLAN_MOVE.startsOn : today;
    const was = dateColumn(STANDARD_PLAN_MOVE.was);
    const moved = await this.prisma.$transaction(async (tx) => {
      // one instance at a time; the second finds the mark the first left, and stops
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('marketing_standard_plan'))`;
      if (await tx.auditLog.findFirst({ where: mark, select: { id: true } })) return null;
      const waiting = await tx.marketingContentPlan.findMany({ where: { active: true, madeUntil: null, startsOn: was }, select: { id: true, title: true }, take: 300 });
      const ours = waiting.filter((p) => templateOfTitle(p.title));
      if (ours.length) {
        await tx.marketingContentPlan.updateMany({ where: { id: { in: ours.map((p) => p.id) }, active: true, madeUntil: null, startsOn: was }, data: { startsOn: dateColumn(startsOn) } });
      }
      await tx.auditLog.create({ data: { userId: null, action: 'update', ...mark, metadata: { from: 'start-up', was: STANDARD_PLAN_MOVE.was, startsOn, plans: ours.length } } });
      return ours;
    });
    if (!moved) return none('moved before');
    for (const p of moved) {
      this.audit.log(undefined, 'update', 'marketing_content_plan', p.id, { title: p.title, from: 'standard_plan_start', was: STANDARD_PLAN_MOVE.was, startsOn }).catch(() => undefined);
    }
    if (!moved.length) return { moved: 0, made: 0, startsOn, why: `no standard plan was still waiting for ${STANDARD_PLAN_MOVE.was}` };
    const { made } = await this.makeFromPlans(now, moved.map((p) => p.id));
    this.changed('');
    return { moved: moved.length, made, startsOn, why: 'moved' };
  }

  /** Loads the standard plan if it never was. Safe to run on every start and on two instances at once. */
  async loadStandardPlan(now = Date.now()): Promise<{ created: number; made: number; startsOn: string | null; why: string }> {
    const none = (why: string) => ({ created: 0, made: 0, startsOn: null, why });
    const marked = () => this.prisma.auditLog.findFirst({ where: { entity: STANDARD_PLAN_MARK.entity, entityId: STANDARD_PLAN_MARK.entityId }, select: { id: true } });
    if (await marked()) return none('loaded before');
    const [holders, positions] = await Promise.all([this.holders(), this.positions()]);
    const loaderId = holders[MANAGER_SLOT] ?? (await this.prisma.user.findFirst({
      where: { isActive: true, role: 'super_admin' }, orderBy: { createdAt: 'asc' }, select: { id: true },
    }))?.id ?? null;
    if (!loaderId) return none('nobody to give it to (no Marketing manager and no super admin)');
    const startsOn = nextMonthStart(bangkok(now).day);
    await this.ensurePlanCategories(null);
    const cats = (await this.categories()).map((c) => c.code);
    const skipped: { key: string; title: string; why: string }[] = [];
    const todo: { key: string; value: CleanPlan }[] = [];
    for (const r of plansFor(holders, { startsOn, approverId: null, loaderId }, positions)) {
      const t = r.template;
      const { value, problems } = cleanPlan(r.plan ? { ...r.plan, workingDay: r.plan.repeat === 'monthly' && r.plan.weekdays.length > 0 } : {}, cats);
      if (!value) { skipped.push({ key: t.key, title: t.title, why: problems.join('; ') }); continue; }
      try { await this.assertPeople(value); } catch (e) { skipped.push({ key: t.key, title: t.title, why: (e as Error).message }); continue; }
      todo.push({ key: t.key, value });
    }
    // nothing could be made (a category switched off, say): no mark, so the next start tries again
    if (!todo.length) return none(`nothing could be made${skipped[0] ? ` (${skipped[0].title}: ${skipped[0].why})` : ''}`);
    const created = await this.prisma.$transaction(async (tx) => {
      // one instance at a time; the second finds the mark the first left, and stops
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('marketing_standard_plan'))`;
      if (await tx.auditLog.findFirst({ where: { entity: STANDARD_PLAN_MARK.entity, entityId: STANDARD_PLAN_MARK.entityId }, select: { id: true } })) return null;
      const out = await this.createPlans(tx, todo, skipped, loaderId);
      await tx.auditLog.create({
        data: {
          userId: null, action: 'create', entity: STANDARD_PLAN_MARK.entity, entityId: STANDARD_PLAN_MARK.entityId,
          metadata: { from: 'start-up', startsOn, plans: out.length, givenTo: loaderId, skipped: skipped.map((s) => `${s.title}: ${s.why}`).slice(0, 40) },
        },
      });
      return out;
    });
    if (!created) return none('loaded before');
    for (const c of created) this.audit.log(undefined, 'create', 'marketing_content_plan', c.id, { title: c.title, from: 'standard_plan', startsOn }).catch(() => undefined);
    const { made } = await this.makeFromPlans(now, created.map((c) => c.id));
    if (created.length) {
      this.changed('');
      await this.tell(ASSIGNED_KEY, [loaderId], null, `The standard marketing plan is loaded: ${created.length} repeat plans`,
        `From ${startsOn}, one card a task a day, under each position. Change any amount with − / + in Repeat plans.`, `${PAGE}?view=plans`);
    }
    return { created: created.length, made, startsOn, why: created.length ? 'loaded' : `every task already had a plan${skipped.length ? `; ${skipped.length} skipped` : ''}` };
  }

  /**
   * The days the repeat plans go out between two days whose cards are not made yet (after what each
   * plan has made, from today on), so the calendar shows the whole month's plan before its cards exist.
   * At most about two months.
   */
  async plannedDays(q: Record<string, string>) {
    const today = bangkok(Date.now()).day;
    const r = rangeOf(q.from, q.to);
    const to = r.to > addDays(r.from, 62) ? addDays(r.from, 62) : r.to;
    const rows = await this.prisma.marketingContentPlan.findMany({ where: { active: true }, take: 300 });
    const days: { planId: string; day: string; time: string; title: string; category: string; section: string | null }[] = [];
    for (const p of rows) {
      let from = r.from > today ? r.from : today;
      if (p.madeUntil && isDay(p.madeUntil) && addDays(p.madeUntil, 1) > from) from = addDays(p.madeUntil, 1);
      const shape = { repeat: p.repeat, weekdays: p.weekdays, monthDay: p.monthDay, startsOn: dayOf(p.startsOn)!, endsOn: dayOf(p.endsOn), active: p.active };
      for (const day of planDays(shape, from, to)) days.push({ planId: p.id, day, time: p.time, title: p.title, category: p.category, section: p.section });
    }
    days.sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time) || a.title.localeCompare(b.title));
    return { from: r.from, to, days };
  }

  /** Every night at 00:30 Bangkok: the repeat plans make their next days. */
  @Cron('30 0 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async planCron() {
    return this.makeFromPlans();
  }

  // ── the morning reminders ────────────────────────────────────────────────────────────────────

  /** Every morning at 09:00 Bangkok: due tomorrow, due today, waiting too long, goes out today; then each person's overdue count. */
  @Cron('0 9 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async morning(now = Date.now()) {
    const [raw, ctx] = await Promise.all([this.prisma.marketingContentItem.findMany({ where: { status: { in: [...OPEN] } }, take: 5000 }), this.openContext()]);
    // as the duties read them (owner, 2027-01-02): nobody is reminded of an open position's copy or design,
    // and its approval reminder goes to the Marketing manager, who approves it
    const rows = heldItems(raw, ctx.holders, ctx.positions);
    let sent = 0;
    for (const [i, it] of rows.entries()) {
      const due = remindersFor(it, now);
      // the day an open position's approved work goes out, the Marketing manager still hears of it: it is
      // neither writing nor design, and nobody else would (stored on her, so the item as stored says so)
      if (isPositionRef(it.ownerId)) due.push(...remindersFor(raw[i], now).filter((r) => r.kind === 'publish_today'));
      for (const r of due) {
        // claimed first: two runs, or a retry, never send the same reminder twice
        const claimed = await this.prisma.marketingContentItem.updateMany({ where: { id: it.id, NOT: { remindersSent: { has: r.key } } }, data: { remindersSent: { push: r.key } } });
        if (!claimed.count) continue;
        const t = REMINDER_TEXT[r.kind](it.title);
        await this.tell(r.kind === 'approval_waiting' ? APPROVAL_KEY : DUE_KEY, [r.userId], null, t.title, t.body, linkOf(it.id));
        sent += 1;
      }
    }
    const today = bangkok(now).day;
    const people = new Set(rows.flatMap((x) => [x.ownerId, x.designerId ?? x.ownerId, x.approverId]).filter((x): x is string => !!x && !isPositionRef(x)));
    let digests = 0;
    for (const uid of people) {
      const late = dutiesOf(uid, rows, today).filter((d) => d.overdue).length;
      if (!late) continue;
      await this.notif.createInAppFor(OVERDUE_KEY, uid, 'Content duties overdue', `${late} of your Content Planner duties ${late > 1 ? 'are' : 'is'} past the due day`, 'marketing', `${PAGE}?view=duties`)
        .catch((e) => this.logger.warn(`${OVERDUE_KEY} to ${uid}: ${(e as Error).message}`));
      digests += 1;
    }
    return { items: rows.length, sent, digests };
  }
}
