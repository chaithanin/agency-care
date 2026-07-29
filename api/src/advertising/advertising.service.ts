import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { RequestUser } from '../common/current-user.decorator';

// สายอนุมัติตาม MKTG-MEMO: submit → Marketing → Agency Support → CMO → CEO → Approved
const CHAIN = ['marketing', 'agency_support', 'cmo', 'ceo'] as const;
const STAGE_LABEL: Record<string, string> = {
  draft: 'Draft', marketing: 'Marketing Manager review', agency_support: 'Agency Support review',
  cmo: 'CMO approval', ceo: 'CEO final approval', approved: 'Approved', rejected: 'Rejected',
  running: 'Running', completed: 'Completed',
};

@Injectable()
export class AdvertisingService {
  constructor(private prisma: PrismaService, private notify: NotificationService) {}

  private isMgr(u: RequestUser) {
    return ['manager', 'super_admin', 'admin'].includes(u.role ?? u.activeRole ?? '');
  }

  private async nextNo() {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const n = await this.prisma.advertisingRequest.count({ where: { createdAt: { gte: start } } });
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return `AD-${ymd}-${String(n + 1).padStart(2, '0')}`;
  }

  async create(user: RequestUser, dto: any) {
    if (!dto?.agencyId) throw new BadRequestException('Please choose an agency');
    const clean = this.clean(dto);
    return this.prisma.advertisingRequest.create({
      data: { ...clean, requestNo: await this.nextNo(), stage: 'draft', createdById: user.id, approvals: [] as never },
    });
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
    return rows.map((r) => ({ ...r, agency: agMap.get(r.agencyId) ?? null, stageLabel: STAGE_LABEL[r.stage] ?? r.stage }));
  }

  async get(id: string) {
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    const agency = await this.prisma.agency.findUnique({ where: { id: r.agencyId }, select: { id: true, name: true, code: true, level: true, phone: true, email: true } }).catch(() => null);
    return { ...r, agency, stageLabel: STAGE_LABEL[r.stage] ?? r.stage };
  }

  async update(user: RequestUser, id: string, dto: any) {
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id }, select: { stage: true, createdById: true } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.stage !== 'draft' && !this.isMgr(user)) throw new ForbiddenException('Only a draft can be edited (or by Management)');
    if (r.createdById !== user.id && !this.isMgr(user)) throw new ForbiddenException('You can only edit your own request');
    return this.prisma.advertisingRequest.update({ where: { id }, data: this.clean(dto) });
  }

  async submit(user: RequestUser, id: string) {
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.stage !== 'draft') throw new BadRequestException('Already submitted');
    const updated = await this.prisma.advertisingRequest.update({
      where: { id }, data: { stage: 'marketing', approvals: this.push(r.approvals, user, 'draft', 'submitted') as never },
    });
    await this.notifyMgr(`📣 Advertising request ${r.requestNo} submitted`, r.campaignName ?? r.requestNo, id);
    return updated;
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
    if (r.createdById) await this.notify.createInApp(r.createdById, next === 'approved' ? `✅ ${r.requestNo} approved` : `➡️ ${r.requestNo} → ${STAGE_LABEL[next]}`, r.campaignName ?? r.requestNo, 'ad_request', `/advertising/${id}`).catch(() => {});
    return updated;
  }

  async reject(user: RequestUser, id: string, reason: string) {
    if (!this.isMgr(user)) throw new ForbiddenException('Only Management can reject');
    if (!reason?.trim()) throw new BadRequestException('Please give a reason');
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    const updated = await this.prisma.advertisingRequest.update({
      where: { id }, data: { stage: 'rejected', rejectReason: reason.trim(), approvals: this.push(r.approvals, user, r.stage, 'rejected', reason) as never },
    });
    if (r.createdById) await this.notify.createInApp(r.createdById, `❌ ${r.requestNo} rejected`, reason.trim(), 'ad_request', `/advertising/${id}`).catch(() => {});
    return updated;
  }

  async setStatus(user: RequestUser, id: string, stage: string) {
    if (!this.isMgr(user)) throw new ForbiddenException('Only Management can change this');
    if (!['running', 'completed'].includes(stage)) throw new BadRequestException('Invalid status');
    const r = await this.prisma.advertisingRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    return this.prisma.advertisingRequest.update({ where: { id }, data: { stage, approvals: this.push(r.approvals, user, r.stage, stage) as never } });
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
    for (const m of mgrs) await this.notify.createInApp(m.id, title, body, 'ad_request', `/advertising/${id}`).catch(() => {});
  }
}
