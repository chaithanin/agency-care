import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { RequestUser } from '../common/current-user.decorator';
import { SOCIAL_CENTER_ROLES, TYPE_LABEL, seesAllAccounts } from './social-center.rules';
import { can } from '../common/role-access';
import { MediaRef, PostPlatform, postProblems, resolveFor } from './social-post.rules';
import { EXPORT_COLUMNS, STATUS_LABEL, TaskAction, TaskStatus, evidenceProblem, openUrl, stepsFor, tally, transition } from './social-task.rules';
import { officialPlan } from './social-official.rules';

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const MAX_ACCOUNTS = 1000;

/**
 * Social Center → Workspace (2026-11-27, phase 3): batches, one task per account, guided publishing.
 *
 * A task keeps its own copy of the caption and media as approved, so a later edit of the post (which
 * sends it back for approval) never changes what a person is about to publish. Marketing staff
 * prepare and publish only for the accounts assigned to them; managers for any.
 */
@Injectable()
export class SocialWorkspaceService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private async names(ids: (string | null | undefined)[]) {
    const u = [...new Set(ids.filter(Boolean) as string[])];
    return new Map((u.length ? await this.prisma.user.findMany({ where: { id: { in: u } }, select: { id: true, name: true } }) : []).map((x) => [x.id, x.name]));
  }

  private async myAccounts(me: RequestUser): Promise<Set<string> | null> {
    if (seesAllAccounts(me)) return null; // all
    const rows = await this.prisma.socialAccountAssignee.findMany({ where: { userId: me.id }, select: { accountId: true } });
    return new Set(rows.map((r) => r.accountId));
  }

  /** Approved posts a batch can be prepared from. */
  async approvedPosts() {
    const rows = await this.prisma.socialPost.findMany({ where: { mode: 'guided', approvalState: 'approved' }, orderBy: { approvedAt: 'desc' }, take: 200, select: { id: true, title: true, body: true, platforms: true, approvedAt: true, campaignId: true } });
    return { posts: rows.map((p) => ({ id: p.id, title: p.title || p.body.slice(0, 60) || 'Untitled post', platforms: p.platforms, approvedAt: p.approvedAt, campaignId: p.campaignId })) };
  }

  /**
   * Prepare: one task per chosen account (accounts picked one by one, plus everyone in the chosen
   * groups). An account that cannot take the post gets a FAILED task with the reason - it is counted
   * and visible, not silently left out.
   */
  async prepare(me: RequestUser, body: { postId?: unknown; accountIds?: unknown; groupIds?: unknown; intendedAt?: unknown; assigneeId?: unknown; title?: unknown }) {
    const postId = str(body.postId, 40);
    const post = postId ? await this.prisma.socialPost.findUnique({ where: { id: postId }, include: { variants: true } }) : null;
    if (!post || post.mode !== 'guided') throw new NotFoundException('Post not found');
    if (post.approvalState !== 'approved') throw new BadRequestException('Only a post that both steps approved is prepared for publishing');
    const intendedAt = body.intendedAt ? new Date(String(body.intendedAt)) : null;
    if (intendedAt && Number.isNaN(intendedAt.getTime())) throw new BadRequestException('The intended time is not a date');
    const ids = new Set(Array.isArray(body.accountIds) ? body.accountIds.map(String) : []);
    const groupIds = Array.isArray(body.groupIds) ? body.groupIds.map(String) : [];
    if (groupIds.length) for (const m of await this.prisma.socialAccountMembership.findMany({ where: { groupId: { in: groupIds } }, select: { accountId: true } })) ids.add(m.accountId);
    if (!ids.size) throw new BadRequestException('Choose accounts or groups');
    if (ids.size > MAX_ACCOUNTS) throw new BadRequestException(`At most ${MAX_ACCOUNTS} accounts in one batch`);
    const mine = await this.myAccounts(me);
    if (mine) { const not = [...ids].filter((id) => !mine.has(id)); if (not.length) throw new ForbiddenException(`${not.length} of the chosen accounts are not assigned to you`); }
    const assigneeOverride = str(body.assigneeId, 40) || null;
    // security review: only a manager gives tasks to someone else, and only to a Social Center person
    if (assigneeOverride && assigneeOverride !== me.id && !seesAllAccounts(me)) throw new ForbiddenException('Only a manager assigns tasks to someone else');
    if (assigneeOverride) {
      const u = await this.prisma.user.findUnique({ where: { id: assigneeOverride }, select: { isActive: true, role: true, activeRole: true } });
      if (!u?.isActive || !can(u as never, SOCIAL_CENTER_ROLES)) throw new BadRequestException('Choose an active marketing person or manager');
    }

    const accounts = await this.prisma.socialAccount.findMany({
      where: { id: { in: [...ids] }, deletedAt: null, connectionType: { in: ['manual', 'meta'] } },
      include: { assignees: { orderBy: { createdAt: 'asc' } } },
    });
    const content = { body: post.body, hashtags: post.hashtags, platforms: post.platforms as PostPlatform[], media: (post.media as unknown as MediaRef[]) ?? [] };
    const variants = post.variants.map((v) => ({ platform: v.platform as PostPlatform, accountId: v.accountId, body: v.body, hashtags: v.hashtags }));

    const batch = await this.prisma.socialPublishingBatch.create({
      data: { postId: post.id, postVersion: post.version, title: str(body.title, 160) || post.title || post.body.slice(0, 60) || 'Batch', intendedAt, createdById: me.id },
    });
    const rows = accounts.map((a) => {
      const platform = a.platform as PostPlatform;
      const r = resolveFor(content, variants, platform, a.id);
      let error: string | null = null;
      if (!content.platforms.includes(platform)) error = `This post is not meant for ${platform === 'instagram' ? 'Instagram' : 'Facebook'}`;
      else if (a.status !== 'active') error = 'The account is switched off';
      else {
        const p = postProblems({ ...content, platforms: [platform] }, variants.filter((v) => v.platform === platform && (!v.accountId || v.accountId === a.id)));
        if (p.length) error = p.join('; ');
        // a Page or professional account is published through Meta; check what Meta will take
        else if (a.connectionType === 'meta') { const o = officialPlan(platform, content.media); if ('problem' in o) error = o.problem; }
      }
      return {
        batchId: batch.id, postId: post.id, accountId: a.id, platform, mode: a.connectionType === 'meta' ? 'official' : 'manual',
        body: r.body, hashtags: r.hashtags, caption: r.caption, media: content.media as never, intendedAt,
        assigneeId: assigneeOverride ?? a.assignees[0]?.userId ?? me.id, status: error ? 'failed' : a.connectionType === 'meta' ? 'queued' : 'ready', error,
      };
    });
    if (rows.length) await this.prisma.socialPublishingTask.createMany({ data: rows, skipDuplicates: true });
    const missing = ids.size - accounts.length;
    this.audit.log(me.id, 'create', 'social_publishing_batch', batch.id, { postId: post.id, version: post.version, tasks: rows.length, failed: rows.filter((r) => r.error).length, missing });
    return { id: batch.id, tasks: rows.length, ready: rows.filter((r) => !r.error).length, failed: rows.filter((r) => r.error).length, notFound: missing };
  }

  /** Failed tasks checked again: the account may be back on, the post may have been fixed and re-approved. */
  async retry(me: RequestUser, batchId: string) {
    const b = await this.prisma.socialPublishingBatch.findUnique({ where: { id: batchId } });
    if (!b) throw new NotFoundException('Batch not found');
    const post = await this.prisma.socialPost.findUnique({ where: { id: b.postId }, include: { variants: true } });
    if (!post || post.approvalState !== 'approved') throw new BadRequestException('The post is not approved now, so nothing can be prepared from it');
    const mine = await this.myAccounts(me);
    const failed = await this.prisma.socialPublishingTask.findMany({ where: { batchId, status: 'failed', ...(mine ? { accountId: { in: [...mine] } } : {}) }, include: { account: true } });
    const content = { body: post.body, hashtags: post.hashtags, platforms: post.platforms as PostPlatform[], media: (post.media as unknown as MediaRef[]) ?? [] };
    const variants = post.variants.map((v) => ({ platform: v.platform as PostPlatform, accountId: v.accountId, body: v.body, hashtags: v.hashtags }));
    let fixed = 0;
    for (const t of failed) {
      if (mine && !mine.has(t.accountId)) continue;
      const platform = t.platform as PostPlatform;
      const problems = !content.platforms.includes(platform) ? ['not meant for this platform']
        : t.account.status !== 'active' || t.account.deletedAt ? ['The account is switched off']
          : t.mode === 'official' && 'problem' in officialPlan(platform, content.media) ? [(officialPlan(platform, content.media) as { problem: string }).problem]
            : postProblems({ ...content, platforms: [platform] }, variants.filter((v) => v.platform === platform && (!v.accountId || v.accountId === t.accountId)));
      if (problems.length) { await this.prisma.socialPublishingTask.update({ where: { id: t.id }, data: { error: problems.join('; ') } }); continue; }
      const r = resolveFor(content, variants, platform, t.accountId);
      const done = await this.prisma.socialPublishingTask.updateMany({
        where: { id: t.id, status: 'failed' },
        data: { status: t.mode === 'official' ? 'queued' : 'ready', error: null, attempts: 0, nextAttemptAt: null, body: r.body, hashtags: r.hashtags, caption: r.caption, media: content.media as never },
      });
      if (done.count) { fixed += 1; await this.event(t.id, 'failed', t.mode === 'official' ? 'queued' : 'ready', me.id, 'Preparation retried'); }
    }
    if (post.version !== b.postVersion) await this.prisma.socialPublishingBatch.update({ where: { id: batchId }, data: { postVersion: post.version } });
    this.audit.log(me.id, 'update', 'social_publishing_batch', batchId, { retried: failed.length, fixed });
    return { checked: failed.length, fixed };
  }

  private async event(taskId: string, from: string, to: string, byId: string, note: string | null) {
    await this.prisma.socialTaskEvent.create({ data: { taskId, fromStatus: from, toStatus: to, byId, note } });
  }

  /** One step of a task, by its assignee or a manager. Every step is kept with who and when. */
  async act(me: RequestUser, taskId: string, action: TaskAction, body: { evidenceUrl?: unknown; evidenceFileId?: unknown; note?: unknown }) {
    const t = await this.prisma.socialPublishingTask.findUnique({ where: { id: taskId } });
    if (!t) throw new NotFoundException('Task not found');
    const manager = seesAllAccounts(me);
    if (!manager && t.assigneeId !== me.id) throw new ForbiddenException('This task is assigned to someone else');
    // and the account must still be theirs: an unassigned person's open tasks stop being actionable
    if (!manager && !(await this.myAccounts(me))?.has(t.accountId)) throw new ForbiddenException('This account is no longer assigned to you');
    if ((action === 'cancel' || action === 'reopen') && !manager) throw new ForbiddenException('A manager cancels or reopens a task');
    const from = t.status; // read before the write, which changes it
    const step = transition(t.mode, from, action);
    if ('refused' in step) throw new BadRequestException(step.refused);
    const note = str(body.note, 1000) || null;
    const data: Record<string, unknown> = { status: step.to };
    if (action === 'start') Object.assign(data, { startedAt: new Date(), startedById: me.id });
    if (action === 'confirm') {
      const why = evidenceProblem(t.platform, body.evidenceUrl);
      if (why) throw new BadRequestException(why);
      const fileId = str(body.evidenceFileId, 40) || null;
      const f = fileId ? await this.prisma.socialMediaFile.findUnique({ where: { id: fileId }, select: { uploadedById: true, kind: true } }) : null;
      if (fileId && (!f || f.kind !== 'image' || (f.uploadedById !== me.id && !manager))) throw new BadRequestException('The screenshot must be an image you uploaded');
      Object.assign(data, { confirmedAt: new Date(), confirmedById: me.id, evidenceUrl: String(body.evidenceUrl).trim(), evidenceFileId: fileId, error: null });
    }
    if (action === 'fail') { if (!note) throw new BadRequestException('Say what went wrong'); data.error = note; }
    if (action === 'reopen') { if (!note) throw new BadRequestException('Say why it is reopened'); Object.assign(data, { confirmedAt: null, confirmedById: null, evidenceUrl: null, evidenceFileId: null, error: null }); }
    const done = await this.prisma.socialPublishingTask.updateMany({ where: { id: taskId, status: from }, data });
    if (!done.count) throw new ConflictException('Someone changed this task just now — reload');
    await this.event(taskId, from, step.to, me.id, action === 'confirm' ? String(body.evidenceUrl).trim() : note);
    if (action === 'confirm') await this.prisma.socialAccount.update({ where: { id: t.accountId }, data: { lastConfirmedAt: new Date() } });
    this.audit.log(me.id, 'update', 'social_publishing_task', taskId, { action, from, to: step.to, note, evidenceUrl: data.evidenceUrl });
    return { ok: true, status: step.to };
  }

  // ── reading ──
  private shape(t: any, names: Map<string, string>) {
    return {
      id: t.id, batchId: t.batchId, postId: t.postId, platform: t.platform, mode: t.mode, status: t.status, statusLabel: STATUS_LABEL[t.status as TaskStatus] ?? t.status,
      account: { id: t.account.id, name: t.account.accountName, handle: t.account.username, profileUrl: t.account.profileUrl, type: t.account.accountType ? TYPE_LABEL[t.account.accountType] ?? t.account.accountType : null },
      assignee: t.assigneeId ? { id: t.assigneeId, name: names.get(t.assigneeId) ?? 'Unknown' } : null,
      intendedAt: t.intendedAt, error: t.error, confirmedAt: t.confirmedAt, confirmedBy: t.confirmedById ? names.get(t.confirmedById) ?? 'Unknown' : null,
      evidenceUrl: t.evidenceUrl, externalUrl: t.externalUrl ?? null, updatedAt: t.updatedAt,
      overdue: !!t.intendedAt && ['ready', 'in_progress'].includes(t.status) && new Date(t.intendedAt).getTime() < Date.now(),
    };
  }

  async batches(me: RequestUser) {
    const mine = await this.myAccounts(me);
    // filtered in the query, so a marketing user's batches are not crowded out by 200 newer ones of others
    const rows = await this.prisma.socialPublishingBatch.findMany({ where: mine ? { tasks: { some: { accountId: { in: [...mine] } } } } : {}, orderBy: { createdAt: 'desc' }, take: 200, include: { post: { select: { title: true, body: true, campaignId: true } } } });
    const tasks = await this.prisma.socialPublishingTask.findMany({ where: { batchId: { in: rows.map((b) => b.id) }, ...(mine ? { accountId: { in: [...mine] } } : {}) }, select: { batchId: true, status: true } });
    const names = await this.names(rows.map((b) => b.createdById));
    return {
      batches: rows
        .map((b) => ({ id: b.id, title: b.title, postId: b.postId, postTitle: b.post.title || b.post.body.slice(0, 60), campaignId: b.post.campaignId, intendedAt: b.intendedAt, createdAt: b.createdAt, createdBy: names.get(b.createdById) ?? 'Unknown', ...tally(tasks.filter((t) => t.batchId === b.id).map((t) => t.status)) }))
        .filter((b) => !mine || b.total > 0),
    };
  }

  async tasks(me: RequestUser, q: { batchId?: string; status?: string; platform?: string; assigneeId?: string; campaignId?: string; mine?: string }) {
    const mine = await this.myAccounts(me);
    const where: Record<string, unknown> = {};
    if (q.batchId) where.batchId = q.batchId;
    if (q.status) where.status = q.status === 'open' ? { in: ['ready', 'in_progress'] } : q.status;
    if (q.platform === 'facebook' || q.platform === 'instagram') where.platform = q.platform;
    if (q.assigneeId) where.assigneeId = q.assigneeId;
    if (q.mine === 'true') where.assigneeId = me.id;
    if (q.campaignId) where.post = { campaignId: q.campaignId };
    if (mine) where.accountId = { in: [...mine] };
    const rows = await this.prisma.socialPublishingTask.findMany({ where, orderBy: [{ intendedAt: 'asc' }, { createdAt: 'asc' }], take: 2000, include: { account: true } });
    const names = await this.names(rows.flatMap((t) => [t.assigneeId, t.confirmedById]));
    return { tasks: rows.map((t) => this.shape(t, names)), ...tally(rows.map((t) => t.status)) };
  }

  /** Everything a person needs to publish one task, and its history. */
  async task(me: RequestUser, id: string) {
    const t = await this.prisma.socialPublishingTask.findUnique({ where: { id }, include: { account: true, events: { orderBy: { at: 'asc' } } } });
    if (!t) throw new NotFoundException('Task not found');
    const mine = await this.myAccounts(me);
    if (mine && !mine.has(t.accountId)) throw new ForbiddenException('This account is not assigned to you');
    const names = await this.names([t.assigneeId, t.confirmedById, ...t.events.map((e) => e.byId)]);
    return {
      ...this.shape(t, names), body: t.body, hashtags: t.hashtags, caption: t.caption, media: t.media as unknown as MediaRef[],
      openUrl: openUrl(t.platform, t.account.profileUrl), steps: stepsFor(t.platform),
      canAct: seesAllAccounts(me) || t.assigneeId === me.id, isManager: seesAllAccounts(me),
      evidenceFileId: t.evidenceFileId,
      events: t.events.map((e) => ({ from: e.fromStatus, to: e.toStatus, by: names.get(e.byId) ?? 'Unknown', at: e.at, note: e.note })),
    };
  }

  async history(me: RequestUser, q: { accountId?: string; platform?: string; from?: string; to?: string }) {
    const where: Record<string, unknown> = { status: { in: ['confirmed', 'published'] } };
    if (q.accountId) where.accountId = q.accountId;
    if (q.platform === 'facebook' || q.platform === 'instagram') where.platform = q.platform;
    const range: Record<string, Date> = {};
    if (q.from && !Number.isNaN(Date.parse(q.from))) range.gte = new Date(`${q.from}T00:00:00+07:00`);
    if (q.to && !Number.isNaN(Date.parse(q.to))) range.lte = new Date(`${q.to}T23:59:59.999+07:00`);
    if (Object.keys(range).length) where.confirmedAt = range;
    const mine = await this.myAccounts(me);
    if (mine) where.accountId = q.accountId && mine.has(q.accountId) ? q.accountId : { in: [...mine] };
    const rows = await this.prisma.socialPublishingTask.findMany({ where, orderBy: { confirmedAt: 'desc' }, take: 1000, include: { account: true, post: { select: { title: true, body: true } } } });
    const names = await this.names(rows.flatMap((t) => [t.assigneeId, t.confirmedById]));
    return { tasks: rows.map((t) => ({ ...this.shape(t, names), postTitle: t.post.title || t.post.body.slice(0, 60) })) };
  }

  /** The batch as an Excel sheet, one row per task. */
  async exportXlsx(me: RequestUser, batchId: string): Promise<{ buffer: Buffer; name: string }> {
    const b = await this.prisma.socialPublishingBatch.findUnique({ where: { id: batchId } });
    if (!b) throw new NotFoundException('Batch not found');
    const { tasks } = await this.tasks(me, { batchId });
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Tasks');
    ws.addRow([...EXPORT_COLUMNS]).font = { bold: true };
    for (const t of tasks) {
      ws.addRow([t.account.name, t.platform === 'instagram' ? 'Instagram' : 'Facebook', t.account.type ?? '', t.assignee?.name ?? '', t.intendedAt ?? '', t.statusLabel, t.confirmedBy ?? '', t.confirmedAt ?? '', t.evidenceUrl ?? '', t.error ?? '']);
    }
    ws.columns.forEach((c) => { c.width = 22; });
    this.audit.log(me.id, 'create', 'social_export', batchId, { rows: tasks.length });
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), name: `social-batch-${b.createdAt.toISOString().slice(0, 10)}.xlsx` };
  }
}
