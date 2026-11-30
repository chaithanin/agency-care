import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ownsAdRequest } from './advertising-access';
import { ADMIN_ROLES, can } from '../common/role-access';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { RequestUser } from '../common/current-user.decorator';
import { businessDay } from '../common/day-range';

// สายอนุมัติตาม MKTG-MEMO: submit → Marketing → Agency Support → CMO → CEO → Approved
const CHAIN = ['marketing', 'agency_support', 'cmo', 'ceo'] as const;
/** The name a request's files are stored under in the shared attachments store. */
export const AD_REQUEST_ENTITY = 'advertising_request';
const STAGE_LABEL: Record<string, string> = {
  draft: 'Draft', marketing: 'Marketing Manager review', agency_support: 'Agency Support review',
  cmo: 'CMO approval', ceo: 'CEO final approval', approved: 'Approved', rejected: 'Rejected',
  running: 'Running', completed: 'Completed',
};

@Injectable()
export class AdvertisingService {
  constructor(
    private prisma: PrismaService,
    private notify: NotificationService,
    // Optional and last: tests build this service positionally without it.
    @Optional() private audit?: AuditService,
  ) {}

  /**
   * Every change to a request goes into the shared audit log, for the History drawer on Agency
   * Requests (owner, 2026-11-30). `approvals` stays the request's own trail. Fire-and-forget.
   */
  private audited<T>(
    user: RequestUser, action: 'create' | 'update' | 'approve', id: string | undefined,
    requestNo: string | null | undefined, extra: Record<string, unknown> = {}, result?: T,
  ): T {
    void this.audit?.log(user.id, action, AD_REQUEST_ENTITY, id, { requestNo: requestNo ?? null, ...extra });
    return result as T;
  }

  /**
   * Management by the one rule the server uses (common/role-access.ts): EITHER role grants it.
   * This read `u.role ?? u.activeRole`, which is the permanent role alone whenever there is one -
   * so a salesperson who also holds manager, switched to it, was shown Approve by the page (which
   * asks both) and refused it here, and saw only their own requests.
   */
  private isMgr(u: RequestUser) {
    return can(u, ADMIN_ROLES);
  }

  private async nextNo() {
    // Today in Bangkok: `createdAt` is a timestamp, and the number carries the same day it counts.
    const day = businessDay();
    const n = await this.prisma.advertisingRequest.count({ where: { createdAt: { gte: day.start, lt: day.endExclusive } } });
    const ymd = day.ymd.replace(/-/g, '');
    return `AD-${ymd}-${String(n + 1).padStart(2, '0')}`;
  }

  async create(user: RequestUser, dto: any) {
    if (!dto?.agencyId) throw new BadRequestException('Please choose an agency');
    const clean = this.clean(dto);
    const created = await this.prisma.advertisingRequest.create({
      data: { ...clean, requestNo: await this.nextNo(), stage: 'draft', createdById: user.id, approvals: [] as never },
    });
    return this.audited(user, 'create', created?.id, created?.requestNo, {}, created);
  }

  async list(user: RequestUser, q: { stage?: string; scope?: string }) {
    const where: any = {};
    if (q.stage) where.stage = q.stage;
    // ผู้สร้างเห็นของตัวเอง; manager เห็นทั้งหมด (หรือ scope=mine)
    if (!this.isMgr(user) || q.scope === 'mine') where.createdById = user.id;
    const rows = await this.prisma.advertisingRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
    const agIds = [...new Set(rows.map((r) => r.agencyId))];
    const ags = agIds.length ? await this.prisma.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true, code: true } }) : [];
    const agMap = new Map(ags.map((a) => [a.id, a]));
    // How many documents each request carries, for the list: a page for monitoring requests
    // should show which ones have their quote or their proof of posting without opening each.
    // One grouped query for the page, never one per row; a failure costs the column, not the list.
    const counts = rows.length
      ? await this.prisma.attachment.groupBy({
          by: ['entityId'],
          where: { entity: AD_REQUEST_ENTITY, entityId: { in: rows.map((r) => r.id) } },
          _count: { _all: true },
        }).catch(() => [])
      : [];
    const filesOf = new Map(counts.map((c) => [c.entityId, c._count._all]));
    return rows.map((r) => ({
      ...r, agency: agMap.get(r.agencyId) ?? null, stageLabel: STAGE_LABEL[r.stage] ?? r.stage,
      fileCount: filesOf.get(r.id) ?? 0,
    }));
  }

  /**
   * One request, for whoever wrote it or for management.
   *
   * The LIST has always been narrowed to your own (management sees all). This read was not: it
   * took an id and answered anybody signed in - budget, fee, approval trail and all. The two now
   * agree. A request that is not yours is "not found" rather than "forbidden": the answer to a
   * guessed id should not confirm that the id exists.
   */
  async get(user: RequestUser, id: string) {
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id } });
    if (!r || (!ownsAdRequest(user.id, r) && !this.isMgr(user))) throw new NotFoundException('Request not found');
    const agency = await this.prisma.agency.findUnique({ where: { id: r.agencyId }, select: { id: true, name: true, code: true, level: true, phone: true, email: true } }).catch(() => null);
    const entries = await this.prisma.advertisingEntry.findMany({ where: { requestId: id }, orderBy: { createdAt: 'asc' }, take: 500 }).catch(() => []);
    return { ...r, agency, stageLabel: STAGE_LABEL[r.stage] ?? r.stage, entries, summary: this.rollup(entries) };
  }

  async update(user: RequestUser, id: string, dto: any) {
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id }, select: { stage: true, createdById: true } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.stage !== 'draft' && !this.isMgr(user)) throw new ForbiddenException('Only a draft can be edited (or by Management)');
    if (r.createdById !== user.id && !this.isMgr(user)) throw new ForbiddenException('You can only edit your own request');
    const cleaned = this.clean(dto);
    const updated = await this.prisma.advertisingRequest.update({ where: { id }, data: cleaned });
    return this.audited(user, 'update', id, updated?.requestNo, { changes: Object.keys(cleaned) }, updated);
  }

  async submit(user: RequestUser, id: string) {
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.stage !== 'draft') throw new BadRequestException('Already submitted');
    const updated = await this.prisma.advertisingRequest.update({
      where: { id }, data: { stage: 'marketing', approvals: this.push(r.approvals, user, 'draft', 'submitted') as never },
    });
    await this.notifyMgr(`📣 Advertising request ${r.requestNo} submitted`, r.campaignName ?? r.requestNo, id);
    return this.audited(user, 'update', id, r.requestNo, { note: 'submitted' }, updated);
  }

  async approve(user: RequestUser, id: string, note?: string) {
    if (!this.isMgr(user)) throw new ForbiddenException('Only Management can approve');
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    const idx = (CHAIN as readonly string[]).indexOf(r.stage);
    if (idx < 0) throw new BadRequestException(`Cannot approve at stage "${r.stage}"`);
    const next = idx + 1 < CHAIN.length ? CHAIN[idx + 1] : 'approved';
    const updated = await this.prisma.advertisingRequest.update({
      where: { id }, data: { stage: next, approvals: this.push(r.approvals, user, r.stage, 'approved', note) as never },
    });
    if (r.createdById) await this.notify.createInAppFor('advertising_updates', r.createdById, next === 'approved' ? `✅ ${r.requestNo} approved` : `➡️ ${r.requestNo} → ${STAGE_LABEL[next]}`, r.campaignName ?? r.requestNo, 'ad_request', `/advertising/${id}`).catch(() => {});
    return this.audited(user, 'approve', id, r.requestNo, {
      before: { stage: r.stage }, after: { stage: next }, changes: ['stage'], ...(note ? { note } : {}),
    }, updated);
  }

  async reject(user: RequestUser, id: string, reason: string) {
    if (!this.isMgr(user)) throw new ForbiddenException('Only Management can reject');
    if (!reason?.trim()) throw new BadRequestException('Please give a reason');
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    const updated = await this.prisma.advertisingRequest.update({
      where: { id }, data: { stage: 'rejected', rejectReason: reason.trim(), approvals: this.push(r.approvals, user, r.stage, 'rejected', reason) as never },
    });
    if (r.createdById) await this.notify.createInAppFor('advertising_updates', r.createdById, `❌ ${r.requestNo} rejected`, reason.trim(), 'ad_request', `/advertising/${id}`).catch(() => {});
    return this.audited(user, 'update', id, r.requestNo, { note: 'rejected', reason: reason.trim() }, updated);
  }

  async setStatus(user: RequestUser, id: string, stage: string) {
    if (!this.isMgr(user)) throw new ForbiddenException('Only Management can change this');
    if (!['running', 'completed'].includes(stage)) throw new BadRequestException('Invalid status');
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    const updated = await this.prisma.advertisingRequest.update({ where: { id }, data: { stage, approvals: this.push(r.approvals, user, r.stage, stage) as never } });
    return this.audited(user, 'update', id, r.requestNo, { before: { stage: r.stage }, after: { stage }, changes: ['stage'] }, updated);
  }

  // ══ Modules 2–5: lifecycle sub-records (budget / asset / execution / performance) ══
  private static readonly ENTRY_FIELDS: Record<string, string[]> = {
    budget: ['category', 'planned', 'actual', 'note'],
    asset: ['name', 'assetType', 'url', 'status', 'note'],
    execution: ['channel', 'from', 'to', 'spend', 'status', 'note'],
    performance: ['date', 'impressions', 'clicks', 'leads', 'spend', 'note'],
  };
  private static readonly ENTRY_NUM: Record<string, string[]> = {
    budget: ['planned', 'actual'],
    execution: ['spend'],
    performance: ['impressions', 'clicks', 'leads', 'spend'],
    asset: [],
  };

  private sanitizeEntry(kind: string, data: any) {
    const allow = AdvertisingService.ENTRY_FIELDS[kind];
    if (!allow) throw new BadRequestException(`Unknown entry type "${kind}"`);
    const nums = new Set(AdvertisingService.ENTRY_NUM[kind] ?? []);
    const out: Record<string, unknown> = {};
    for (const k of allow) {
      if (data?.[k] === undefined) continue;
      out[k] = nums.has(k) ? (data[k] === '' || data[k] == null ? null : Number(data[k])) : data[k];
    }
    return out;
  }

  private async assertRequestAccess(id: string, user: RequestUser) {
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id }, select: { createdById: true } });
    if (!r) throw new NotFoundException('Request not found');
    if (!ownsAdRequest(user.id, r) && !this.isMgr(user)) throw new ForbiddenException('You can only manage your own request');
  }

  async listEntries(user: RequestUser, id: string, kind?: string) {
    await this.assertRequestAccess(id, user);
    const entries = await this.prisma.advertisingEntry.findMany({
      where: { requestId: id, ...(kind ? { kind } : {}) }, orderBy: { createdAt: 'asc' }, take: 500,
    });
    return { entries, summary: this.rollup(entries) };
  }

  async addEntry(user: RequestUser, id: string, kind: string, data: any) {
    await this.assertRequestAccess(id, user);
    const entry = await this.prisma.advertisingEntry.create({
      data: { requestId: id, kind, data: this.sanitizeEntry(kind, data) as never, createdById: user.id },
    });
    // On the REQUEST, so its History shows it: "Updated advertising request - added budget line".
    return this.audited(user, 'update', id, null, { note: `added ${kind} line` }, entry);
  }

  async updateEntry(user: RequestUser, entryId: string, data: any) {
    const e = await this.prisma.advertisingEntry.findUnique({ where: { id: entryId }, select: { requestId: true, kind: true } });
    if (!e) throw new NotFoundException('Entry not found');
    await this.assertRequestAccess(e.requestId, user);
    const entry = await this.prisma.advertisingEntry.update({ where: { id: entryId }, data: { data: this.sanitizeEntry(e.kind, data) as never } });
    return this.audited(user, 'update', e.requestId, null, { note: `edited ${e.kind} line` }, entry);
  }

  async deleteEntry(user: RequestUser, entryId: string) {
    const e = await this.prisma.advertisingEntry.findUnique({ where: { id: entryId }, select: { requestId: true, kind: true } });
    if (!e) throw new NotFoundException('Entry not found');
    await this.assertRequestAccess(e.requestId, user);
    const gone = await this.prisma.advertisingEntry.delete({ where: { id: entryId } });
    return this.audited(user, 'update', e.requestId, null, { note: `removed ${e.kind ?? 'a'} line` }, gone);
  }

  // Module 6 — post-campaign evaluation (one per request)
  async saveEvaluation(user: RequestUser, id: string, dto: any) {
    await this.assertRequestAccess(id, user);
    const evaluation = {
      roi: dto?.roi === '' || dto?.roi == null ? null : Number(dto.roi),
      rating: dto?.rating === '' || dto?.rating == null ? null : Number(dto.rating),
      result: dto?.result ?? null,
      lessons: dto?.lessons ?? null,
      evaluatedById: user.id,
      evaluatedByName: user.name ?? null,
      evaluatedAt: new Date().toISOString(),
    };
    const updated = await this.prisma.advertisingRequest.update({ where: { id }, data: { evaluation: evaluation as never } });
    return this.audited(user, 'update', id, updated?.requestNo, { note: 'evaluation saved' }, updated);
  }

  /** Aggregate budget & performance numbers for the summary strip. */
  private rollup(entries: { kind: string; data: any }[]) {
    const sum = (k: string, f: string) => entries.filter((e) => e.kind === k).reduce((s, e) => s + (Number(e.data?.[f]) || 0), 0);
    const budgetPlanned = sum('budget', 'planned');
    const budgetActual = sum('budget', 'actual');
    const leads = sum('performance', 'leads');
    const perfSpend = sum('performance', 'spend') || sum('execution', 'spend');
    return {
      budgetPlanned, budgetActual,
      budgetVariance: budgetPlanned - budgetActual,
      impressions: sum('performance', 'impressions'),
      clicks: sum('performance', 'clicks'),
      leads,
      spend: perfSpend,
      costPerLead: leads > 0 ? Math.round((perfSpend / leads) * 100) / 100 : null,
    };
  }

  // ── helpers ──
  private push(approvals: unknown, user: RequestUser, stage: string, action: string, note?: string) {
    const arr = Array.isArray(approvals) ? approvals : [];
    return [...arr, { stage, action, byId: user.id, byName: user.name, note: note ?? null }];
  }
  private clean(dto: any) {
    const allow = ['agencyId', 'campaignName', 'campaignType', 'objective', 'projects', 'budgetRequested', 'budgetApproved', 'budgetCategory', 'paymentMethod', 'periodFrom', 'periodTo', 'channels', 'targetAudience', 'salesExpectation', 'conversionRate', 'adDesign', 'feeAmount', 'feeInclusive'];
    const d: any = {};
    for (const k of allow) if (dto[k] !== undefined) d[k] = dto[k];
    if (d.periodFrom) d.periodFrom = new Date(d.periodFrom);
    if (d.periodTo) d.periodTo = new Date(d.periodTo);
    if (d.budgetRequested != null) d.budgetRequested = Number(d.budgetRequested) || null;
    if (d.budgetApproved != null) d.budgetApproved = Number(d.budgetApproved) || null;
    if (d.feeAmount != null) d.feeAmount = Number(d.feeAmount) || null;
    return d;
  }
  private async notifyMgr(title: string, body: string, id: string) {
    const mgrs = await this.prisma.user.findMany({ where: { role: { in: ['manager', 'super_admin', 'admin'] as never }, isActive: true }, select: { id: true } });
    for (const m of mgrs) await this.notify.createInAppFor('advertising_updates', m.id, title, body, 'ad_request', `/advertising/${id}`).catch(() => {});
  }
}
