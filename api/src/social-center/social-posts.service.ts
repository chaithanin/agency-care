import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationService } from '../notification/notification.service';
import { StorageService } from '../storage/storage.service';
import type { RequestUser } from '../common/current-user.decorator';
import {
  Decision, STEP_ROLES, Step, afterDecision, afterEdit, currentDecisions, nextStep, whyNotDecider, type PlanState,
} from '../marketing-center/marketing-plan.rules';
import { mediaProblem, mediaUrl, sniffMedia } from '../social/social-media.rules';
import { MediaRef, PostContent, PostPlatform, Variant, campaignDatesProblem, cleanPostInput, normHashtags, postProblems, resolveFor } from './social-post.rules';

const KIND = 'social_post';
/** Security review, 2026-11-27: the writer of a post is not only its creator - anyone who edited this version is one. */
const editedBy = (me: RequestUser, editorIds: string[] | null | undefined) => ((editorIds ?? []).includes(me.id) ? 'You wrote or edited this version, so someone else approves it' : null);
const NEEDED = 'marketing_approval_needed';
const DECIDED = 'marketing_approval_decided';
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Social Center posts, templates and campaigns (2026-11-27, phase 2).
 *
 * A Social Center post is a social_posts row with mode 'guided'. It never gets targets and never
 * reaches status 'processing', so the older module's publishing worker cannot pick it up. It is
 * approved with the same two-step chain as Marketing Center budgets and drafts (step 1 a manager,
 * step 2 a super admin, never the writer, step 2 never the step-1 person); a change after it was
 * sent is a new version and starts the chain again.
 */
@Injectable()
export class SocialPostsService {
  private readonly logger = new Logger(SocialPostsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notif: NotificationService,
    private readonly storage: StorageService,
  ) {}

  private contentOf(p: { body: string; hashtags: string | null; platforms: string[]; media: unknown }): PostContent {
    return { body: p.body, hashtags: p.hashtags, platforms: p.platforms as PostPlatform[], media: (Array.isArray(p.media) ? p.media : []) as MediaRef[] };
  }

  private async load(id: string) {
    const p = await this.prisma.socialPost.findUnique({ where: { id }, include: { variants: true } });
    if (!p || p.mode !== 'guided') throw new NotFoundException('Post not found');
    return p;
  }

  private async names(ids: (string | null | undefined)[]) {
    const u = [...new Set(ids.filter(Boolean) as string[])];
    if (!u.length) return new Map<string, string>();
    return new Map((await this.prisma.user.findMany({ where: { id: { in: u } }, select: { id: true, name: true } })).map((x) => [x.id, x.name]));
  }

  private chain(me: RequestUser, state: string, version: number, createdById: string, all: (Decision & { note: string | null; createdAt: Date })[], names: Map<string, string>, editorIds: string[] = []) {
    const cur = currentDecisions(all, version);
    const step = state === 'pending' ? nextStep(cur) : null;
    const why = step ? whyNotDecider(me, step, createdById, cur) ?? editedBy(me, editorIds) : 'Nothing is waiting for a decision';
    return {
      state, waitingStep: step, canDecide: !!step && !why, cannotDecideBecause: step ? why : null,
      history: all.map((d) => ({ version: d.version, step: d.step, decision: d.decision, note: d.note, at: d.createdAt, by: names.get(d.deciderId) ?? 'Unknown', current: d.version === version })),
    };
  }

  // ── posts ──
  async list(me: RequestUser, q: { state?: string; campaignId?: string; q?: string }) {
    const where: Record<string, unknown> = { mode: 'guided' };
    where.approvalState = q.state && q.state !== 'all' ? q.state : { not: 'archived' };
    if (q.campaignId) where.campaignId = q.campaignId;
    if (q.q?.trim()) where.OR = [{ title: { contains: q.q.trim(), mode: 'insensitive' } }, { body: { contains: q.q.trim(), mode: 'insensitive' } }];
    const rows = await this.prisma.socialPost.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 300 });
    const decisions = await this.prisma.marketingApproval.findMany({ where: { subjectKind: KIND, subjectId: { in: rows.map((r) => r.id) } } });
    const names = await this.names([...rows.map((r) => r.createdById), ...decisions.map((d) => d.deciderId)]);
    const camps = await this.prisma.socialCampaign.findMany({ where: { id: { in: rows.map((r) => r.campaignId).filter(Boolean) as string[] } }, select: { id: true, name: true } });
    return {
      posts: rows.map((r) => ({
        id: r.id, title: r.title, excerpt: r.body.slice(0, 140), platforms: r.platforms, media: (r.media as unknown as MediaRef[]).length,
        campaign: camps.find((c) => c.id === r.campaignId) ?? null, project: r.project, version: r.version,
        createdBy: names.get(r.createdById ?? '') ?? 'Unknown', updatedAt: r.updatedAt,
        ...this.chain(me, r.approvalState, r.version, r.createdById ?? '', decisions.filter((d) => d.subjectId === r.id), names, r.editorIds),
      })),
    };
  }

  async get(me: RequestUser, id: string) {
    const p = await this.load(id);
    const variants = p.variants.map((v) => ({ platform: v.platform as PostPlatform, accountId: v.accountId, body: v.body, hashtags: v.hashtags }));
    const content = this.contentOf(p);
    const decisions = await this.prisma.marketingApproval.findMany({ where: { subjectKind: KIND, subjectId: id }, orderBy: { createdAt: 'asc' } });
    const names = await this.names([p.createdById, ...decisions.map((d) => d.deciderId)]);
    const accIds = variants.map((v) => v.accountId).filter(Boolean);
    const accs = accIds.length ? await this.prisma.socialAccount.findMany({ where: { id: { in: accIds } }, select: { id: true, accountName: true, platform: true } }) : [];
    return {
      id: p.id, title: p.title, body: p.body, hashtags: p.hashtags, platforms: p.platforms, media: content.media,
      campaignId: p.campaignId, project: p.project, version: p.version, createdBy: names.get(p.createdById ?? '') ?? 'Unknown', mine: p.createdById === me.id,
      updatedAt: p.updatedAt, submittedAt: p.submittedAt, approvedAt: p.approvedAt,
      variants: variants.map((v) => ({ ...v, accountName: accs.find((a) => a.id === v.accountId)?.accountName ?? null })),
      preview: content.platforms.map((pl) => ({ platform: pl, ...resolveFor(content, variants, pl) })),
      problems: postProblems(content, variants),
      ...this.chain(me, p.approvalState, p.version, p.createdById ?? '', decisions, names, p.editorIds),
    };
  }

  private async assertMedia(media: MediaRef[] | undefined) {
    if (!media?.length) return;
    const found = await this.prisma.socialMediaFile.findMany({ where: { id: { in: media.map((m) => m.id) } }, select: { id: true, mime: true, kind: true } });
    for (const m of media) {
      const f = found.find((x) => x.id === m.id);
      if (!f || m.url !== mediaUrl(f.id)) throw new BadRequestException('A photo or video is not one uploaded here');
      m.mime = f.mime; m.kind = f.kind as 'image' | 'video';
    }
  }

  private async assertCampaign(id: string | null | undefined) {
    if (!id) return;
    if (!(await this.prisma.socialCampaign.findUnique({ where: { id }, select: { id: true } }))) throw new BadRequestException('That campaign does not exist');
  }

  private async writeVariants(postId: string, variants: Variant[] | undefined, tx: any = this.prisma) {
    if (!variants) return;
    await tx.socialPostVariant.deleteMany({ where: { postId } });
    const unique = new Map(variants.map((v) => [`${v.platform}|${v.accountId}`, v]));
    if (unique.size) await tx.socialPostVariant.createMany({ data: [...unique.values()].map((v) => ({ postId, ...v })) });
  }

  async create(me: RequestUser, body: unknown) {
    const c = cleanPostInput(body);
    await this.assertMedia(c.media);
    await this.assertCampaign(c.campaignId);
    const p = await this.prisma.socialPost.create({
      data: {
        mode: 'guided', status: 'draft', approvalState: 'draft', version: 1, createdById: me.id, editorIds: [me.id],
        title: c.title ?? null, body: c.body ?? '', hashtags: c.hashtags ?? null, platforms: c.platforms ?? ['facebook', 'instagram'],
        media: (c.media ?? []) as never, campaignId: c.campaignId ?? null, project: c.project ?? null,
      }, select: { id: true },
    });
    await this.writeVariants(p.id, c.variants);
    this.audit.log(me.id, 'create', 'social_post', p.id, { guided: true });
    return { id: p.id };
  }

  async update(me: RequestUser, id: string, body: unknown) {
    const p = await this.load(id);
    const next = afterEdit(p.approvalState as PlanState, p.version);
    if (!next) throw new BadRequestException('An archived post cannot be changed; duplicate it instead');
    const c = cleanPostInput(body);
    await this.assertMedia(c.media);
    await this.assertCampaign(c.campaignId);
    // a new version starts its own list of editors; edits within a draft add to it
    const data: Record<string, unknown> = { approvalState: next.state, version: next.version, editorIds: next.version !== p.version ? [me.id] : [...new Set([...(p.editorIds ?? []), me.id])] };
    if (next.state === 'draft') { data.submittedAt = null; data.approvedAt = null; }
    for (const k of ['title', 'body', 'hashtags', 'platforms', 'campaignId', 'project'] as const) if (c[k] !== undefined) data[k] = c[k];
    if (c.media !== undefined) data.media = c.media;
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.socialPost.updateMany({ where: { id, version: p.version, approvalState: p.approvalState }, data });
      if (!done.count) throw new ConflictException('Someone changed this post just now — reload');
      await this.writeVariants(id, c.variants, tx);
    });
    this.audit.log(me.id, 'update', 'social_post', id, { from: { state: p.approvalState, version: p.version }, to: next });
    return { ok: true, ...next };
  }

  async duplicate(me: RequestUser, id: string) {
    const p = await this.load(id);
    const copy = await this.prisma.socialPost.create({
      data: {
        mode: 'guided', status: 'draft', approvalState: 'draft', version: 1, createdById: me.id, editorIds: [me.id, ...(p.editorIds ?? [])].filter((x, i, a) => a.indexOf(x) === i),
        title: p.title ? `${p.title} (copy)`.slice(0, 200) : null, body: p.body, hashtags: p.hashtags, platforms: p.platforms,
        media: p.media as never, campaignId: p.campaignId, project: p.project,
      }, select: { id: true },
    });
    await this.writeVariants(copy.id, p.variants.map((v) => ({ platform: v.platform as PostPlatform, accountId: v.accountId, body: v.body, hashtags: v.hashtags })));
    this.audit.log(me.id, 'create', 'social_post', copy.id, { duplicateOf: id });
    return { id: copy.id };
  }

  // ── approval ──
  private async deciders(step: Step, createdById: string, decisions: Decision[]) {
    const roles = [...STEP_ROLES[step]] as never[];
    const rows = await this.prisma.user.findMany({ where: { isActive: true, OR: [{ role: { in: roles } }, { activeRole: { in: roles } }] }, select: { id: true, role: true, activeRole: true } });
    return rows.filter((u) => !whyNotDecider(u as never, step, createdById, decisions)).map((u) => u.id);
  }

  private async tell(key: string, ids: string[], title: string, body: string) {
    for (const uid of [...new Set(ids)]) {
      await this.notif.createInAppFor(key, uid, title, body, 'marketing', '/social-center/approvals').catch((e) => this.logger.warn(`notify: ${(e as Error).message}`));
    }
  }

  async submit(me: RequestUser, id: string) {
    const p = await this.load(id);
    if (p.approvalState !== 'draft' && p.approvalState !== 'rejected') throw new BadRequestException(p.approvalState === 'pending' ? 'It is already waiting for approval' : 'Only a draft is sent for approval');
    const problems = postProblems(this.contentOf(p), p.variants.map((v) => ({ platform: v.platform as PostPlatform, accountId: v.accountId, body: v.body, hashtags: v.hashtags })));
    if (problems.length) throw new BadRequestException(`Not ready: ${problems.join('; ')}`);
    const version = p.approvalState === 'rejected' ? p.version + 1 : p.version;
    const done = await this.prisma.socialPost.updateMany({ where: { id, version: p.version, approvalState: p.approvalState }, data: { approvalState: 'pending', version, submittedAt: new Date() } });
    if (!done.count) throw new ConflictException('Someone changed this post just now — reload');
    this.audit.log(me.id, 'update', 'social_post', id, { action: 'submit', version });
    await this.tell(NEEDED, await this.deciders(1, p.createdById ?? '', []), 'Waiting for your approval (step 1)', `Social post “${p.title || p.body.slice(0, 40)}” — sent by ${me.name}`);
    return { ok: true, state: 'pending', version };
  }

  async decide(me: RequestUser, id: string, body: { decision?: unknown; note?: unknown }) {
    const decision = body.decision === 'approved' || body.decision === 'rejected' ? body.decision : null;
    if (!decision) throw new BadRequestException('Approve or reject');
    const note = str(body.note, 1000) || null;
    if (decision === 'rejected' && !note) throw new BadRequestException('Say why it is rejected, so it can be fixed');
    const p = await this.load(id);
    if (p.approvalState !== 'pending') throw new BadRequestException('Nothing is waiting for a decision');
    const all = await this.prisma.marketingApproval.findMany({ where: { subjectKind: KIND, subjectId: id } });
    const cur = currentDecisions(all, p.version);
    const step = nextStep(cur);
    if (!step) throw new BadRequestException('Nothing is waiting for a decision');
    const why = whyNotDecider(me, step, p.createdById ?? '', cur) ?? editedBy(me, p.editorIds);
    if (why) throw new ForbiddenException(why);
    const state = afterDecision(step, decision);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.marketingApproval.create({ data: { subjectKind: KIND, subjectId: id, version: p.version, step, decision, note, deciderId: me.id } });
        const done = await tx.socialPost.updateMany({ where: { id, version: p.version, approvalState: 'pending' }, data: { approvalState: state, ...(state === 'approved' ? { approvedAt: new Date() } : {}) } });
        if (!done.count) throw new ConflictException('Someone changed this post just now — reload');
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('Someone decided this step just now — reload');
      throw e;
    }
    this.audit.log(me.id, 'approve', 'social_post', id, { decision, step, version: p.version, note });
    const label = `Social post “${p.title || p.body.slice(0, 40)}”`;
    await this.tell(DECIDED, [p.createdById ?? ''].filter(Boolean), `Step ${step} ${decision}`, `${label} — ${decision} by ${me.name}${note ? `: ${note}` : ''}`);
    if (state === 'pending') await this.tell(NEEDED, await this.deciders(2, p.createdById ?? '', [...cur, { step, decision, deciderId: me.id, version: p.version }]), 'Waiting for your approval (step 2)', `${label} — step 1 approved by ${me.name}`);
    return { ok: true, state, step };
  }

  async archive(me: RequestUser, id: string) {
    const p = await this.load(id);
    await this.prisma.socialPost.update({ where: { id }, data: { approvalState: 'archived' } });
    this.audit.log(me.id, 'update', 'social_post', id, { action: 'archive', from: p.approvalState });
    return { ok: true };
  }

  /** The approval center: posts waiting for ME, and what was decided lately. */
  async approvals(me: RequestUser) {
    const pending = await this.prisma.socialPost.findMany({ where: { mode: 'guided', approvalState: 'pending' }, orderBy: { submittedAt: 'asc' } });
    const all = await this.prisma.marketingApproval.findMany({ where: { subjectKind: KIND, subjectId: { in: pending.map((p) => p.id) } } });
    const names = await this.names(pending.map((p) => p.createdById));
    const waiting = pending.flatMap((p) => {
      const cur = currentDecisions(all.filter((d) => d.subjectId === p.id), p.version);
      const step = nextStep(cur);
      if (!step) return [];
      const why = whyNotDecider(me, step, p.createdById ?? '', cur) ?? editedBy(me, p.editorIds);
      return [{ id: p.id, title: p.title, excerpt: p.body.slice(0, 140), platforms: p.platforms, step, mine: !why, cannotDecideBecause: why, by: names.get(p.createdById ?? '') ?? 'Unknown', submittedAt: p.submittedAt }];
    });
    const recent = await this.prisma.marketingApproval.findMany({ where: { subjectKind: KIND }, orderBy: { createdAt: 'desc' }, take: 30 });
    const rp = await this.prisma.socialPost.findMany({ where: { id: { in: [...new Set(recent.map((r) => r.subjectId))] } }, select: { id: true, title: true, body: true } });
    const dn = await this.names(recent.map((r) => r.deciderId));
    return {
      waiting,
      recent: recent.map((r) => ({ postId: r.subjectId, title: rp.find((p) => p.id === r.subjectId)?.title ?? rp.find((p) => p.id === r.subjectId)?.body.slice(0, 60) ?? '', step: r.step, decision: r.decision, note: r.note, by: dn.get(r.deciderId) ?? 'Unknown', at: r.createdAt })),
    };
  }

  // ── templates ──
  async templates() {
    const rows = await this.prisma.socialPostTemplate.findMany({ where: { archived: false }, orderBy: { updatedAt: 'desc' } });
    return { templates: rows };
  }

  async saveTemplate(me: RequestUser, id: string | null, body: unknown) {
    const r = (body ?? {}) as Record<string, unknown>;
    const name = str(r.name, 120);
    if (!id && !name) throw new BadRequestException('Name the template');
    const media = cleanPostInput({ media: r.media }).media;
    await this.assertMedia(media);
    const data: Record<string, unknown> = {};
    if (name) data.name = name;
    for (const k of ['body', 'facebookBody', 'instagramBody'] as const) if (r[k] !== undefined) data[k] = typeof r[k] === 'string' ? (r[k] as string).slice(0, 70_000) : '';
    if (r.hashtags !== undefined) data.hashtags = normHashtags(r.hashtags);
    if (media !== undefined) data.media = media;
    if (typeof r.archived === 'boolean') data.archived = r.archived;
    const t = id
      ? await this.prisma.socialPostTemplate.update({ where: { id }, data })
      : await this.prisma.socialPostTemplate.create({ data: { name, body: '', ...data, createdById: me.id } as never });
    this.audit.log(me.id, id ? 'update' : 'create', 'social_post_template', t.id, { name: t.name });
    return { id: t.id };
  }

  async templateFromPost(me: RequestUser, postId: string, body: { name?: unknown }) {
    const p = await this.load(postId);
    const v = (pl: string) => p.variants.find((x) => x.platform === pl && x.accountId === '')?.body ?? null;
    return this.saveTemplate(me, null, { name: str(body.name, 120) || p.title || 'Template', body: p.body, facebookBody: v('facebook') ?? '', instagramBody: v('instagram') ?? '', hashtags: p.hashtags, media: p.media });
  }

  async postFromTemplate(me: RequestUser, templateId: string) {
    const t = await this.prisma.socialPostTemplate.findUnique({ where: { id: templateId } });
    if (!t) throw new NotFoundException('Template not found');
    const variants = [
      ...(t.facebookBody ? [{ platform: 'facebook', accountId: '', body: t.facebookBody, hashtags: null }] : []),
      ...(t.instagramBody ? [{ platform: 'instagram', accountId: '', body: t.instagramBody, hashtags: null }] : []),
    ];
    const out = await this.create(me, { title: t.name, body: t.body, hashtags: t.hashtags, media: t.media, variants, platforms: ['facebook', 'instagram'] });
    // the template's author wrote this text too, so they do not approve it either
    await this.prisma.socialPost.update({ where: { id: out.id }, data: { templateId, editorIds: [...new Set([me.id, t.createdById])] } });
    return out;
  }

  // ── campaigns ──
  async campaigns() {
    const rows = await this.prisma.socialCampaign.findMany({ orderBy: [{ archived: 'asc' }, { startsOn: 'desc' }] });
    const counts = await this.prisma.socialPost.groupBy({ by: ['campaignId'], where: { mode: 'guided', campaignId: { in: rows.map((r) => r.id) } }, _count: { _all: true } });
    return { campaigns: rows.map((c) => ({ ...c, posts: counts.find((x) => x.campaignId === c.id)?._count._all ?? 0 })) };
  }

  async saveCampaign(me: RequestUser, id: string | null, body: unknown) {
    const r = (body ?? {}) as Record<string, unknown>;
    const name = str(r.name, 160);
    if (!id && !name) throw new BadRequestException('Name the campaign');
    const why = campaignDatesProblem(r.startsOn || null, r.endsOn || null);
    if (why) throw new BadRequestException(why);
    const data: Record<string, unknown> = {};
    if (name) data.name = name;
    for (const k of ['project', 'description'] as const) if (r[k] !== undefined) data[k] = str(r[k], 500) || null;
    if (r.startsOn !== undefined) data.startsOn = r.startsOn ? new Date(`${r.startsOn}T00:00:00Z`) : null;
    if (r.endsOn !== undefined) data.endsOn = r.endsOn ? new Date(`${r.endsOn}T00:00:00Z`) : null;
    if (typeof r.archived === 'boolean') data.archived = r.archived;
    const c = id
      ? await this.prisma.socialCampaign.update({ where: { id }, data })
      : await this.prisma.socialCampaign.create({ data: { name, ...data, createdById: me.id } as never });
    this.audit.log(me.id, id ? 'update' : 'create', 'social_campaign', c.id, { name: c.name });
    return { id: c.id };
  }

  /** A library image or video, copied into the social media store so a post can use it. */
  async mediaFromCreative(me: RequestUser, attachmentId: string) {
    const a = await this.prisma.attachment.findUnique({ where: { id: attachmentId } });
    if (!a || a.entity !== 'creative_asset') throw new NotFoundException('Not a file in the creative library');
    const { buffer } = await this.storage.getPrivate(a.path);
    const s = sniffMedia(buffer);
    const why = mediaProblem(buffer.length, s);
    if (why) throw new BadRequestException(why);
    const { path } = await this.storage.savePrivate({ buffer, originalname: a.name, mimetype: s!.mime }, 'social');
    const row = await this.prisma.socialMediaFile.create({ data: { path, name: a.name, mime: s!.mime, kind: s!.kind, size: buffer.length, uploadedById: me.id } });
    // Same row the plain upload writes (social/social-media.service.ts), plus where it came from.
    this.audit.log(me.id, 'create', 'social_media_file', row.id, { name: a.name, mime: s!.mime, size: buffer.length, fromCreative: attachmentId });
    return { id: row.id, url: mediaUrl(row.id), mime: s!.mime, kind: s!.kind, name: a.name };
  }
}
