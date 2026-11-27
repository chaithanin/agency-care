import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../storage/storage.service';
import { can } from '../common/role-access';
import type { RequestUser } from '../common/current-user.decorator';
import { MetaConnectionService } from '../integrations/meta/meta-connection.service';
import { appSecretProof, graphError } from '../integrations/meta/meta.rules';
import { MarketingPlanService } from './marketing-plan.service';
import { cleanSpec, draftProblems, toBaht, toSatang } from './marketing-plan.rules';
import {
  PUBLISHER_ROLES, WriteStep, adParams, adsetParams, campaignParams, creativeParams, loggable, whyNotActivate, whyNotBudget,
  whyNotPublish, writeKey, writesDisabled,
} from './meta-publish.rules';

const GRAPH = 'https://graph.facebook.com';
/** A write that started this long ago and never finished is treated as lost and may be tried again. */
const STALE_MS = 5 * 60_000;

/**
 * Publishing approved drafts to Meta (2026-11-27, Meta Ads Management Center phase 4).
 *
 * The ONLY place in Agency Care that creates or changes ads at Meta. Every object is created PAUSED;
 * turning one on is its own step with its own budget check. See meta-publish.rules.ts for the rules.
 */
@Injectable()
export class MetaPublishService {
  private readonly logger = new Logger(MetaPublishService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly conn: MetaConnectionService,
    private readonly plan: MarketingPlanService,
  ) {}

  private async token(): Promise<string> {
    const t = await this.conn.systemToken();
    if (!t) throw new ServiceUnavailableException('Meta is not connected');
    return t;
  }

  /**
   * One POST to the Graph API, logged under `key`. A key that is already done returns what it
   * created; one still running is refused; a failed or stale one is tried again.
   */
  async write(
    token: string, key: string, step: WriteStep, path: string, params: Record<string, string>,
    ctx: { draftId: string | null; userId: string }, pick: (body: Record<string, unknown>) => string | null,
  ): Promise<string> {
    if (writesDisabled()) throw new ForbiddenException('Writing to Meta is switched off on the server (META_WRITES_DISABLED)');
    const prev = await this.prisma.metaWriteLog.findUnique({ where: { key } });
    if (prev?.status === 'done' && prev.metaId) return prev.metaId;
    if (prev?.status === 'pending' && Date.now() - prev.updatedAt.getTime() < STALE_MS) {
      throw new ConflictException('This is being sent to Meta right now — wait a minute and reload');
    }
    const request = loggable(params) as never;
    if (prev) {
      const claimed = await this.prisma.metaWriteLog.updateMany({ where: { key, status: prev.status, updatedAt: prev.updatedAt }, data: { status: 'pending', error: null, request } });
      if (!claimed.count) throw new ConflictException('This is being sent to Meta right now — wait a minute and reload');
    } else {
      try {
        await this.prisma.metaWriteLog.create({ data: { key, draftId: ctx.draftId, step, path, request, createdById: ctx.userId } });
      } catch (e) {
        if ((e as { code?: string }).code === 'P2002') throw new ConflictException('This is being sent to Meta right now — wait a minute and reload');
        throw e;
      }
    }

    const body = new URLSearchParams(params);
    const proof = appSecretProof(token, process.env.META_APP_SECRET);
    if (proof) body.set('appsecret_proof', proof);
    let status = 0;
    let out: Record<string, unknown> | null = null;
    try {
      const res = await fetch(`${GRAPH}/${this.conn.version}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(60_000),
      });
      status = res.status;
      out = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    } catch (e) {
      // no answer: Meta may or may not have made it. Everything is created PAUSED, so a second copy
      // made by a retry spends nothing; the message says to look.
      const msg = `No answer from Meta (${(e as Error).message}). If a retry makes a second paused copy, delete it in Ads Manager.`;
      await this.prisma.metaWriteLog.update({ where: { key }, data: { status: 'failed', error: msg } });
      throw new ServiceUnavailableException(msg);
    }
    const id = out && !('error' in out) ? pick(out) : null;
    if (!id) {
      const err = graphError(status, out);
      const msg = `Meta refused the ${step}: ${err.message}`;
      await this.prisma.metaWriteLog.update({ where: { key }, data: { status: 'failed', error: msg.slice(0, 2000) } });
      this.logger.warn(`${key}: ${msg}`);
      throw new BadRequestException(msg);
    }
    await this.prisma.metaWriteLog.update({ where: { key }, data: { status: 'done', metaId: id, error: null } });
    return id;
  }

  private async loadDraft(id: string) {
    const d = await this.prisma.adDraft.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('Draft not found');
    return d;
  }

  /**
   * The image bytes for an ad: a file on THIS draft, or on the library creative this ad names
   * (phase 5). Any other attachment id is refused - a draft cannot publish someone else's file.
   */
  private async imageBytes(draftId: string, attachmentId: string | null | undefined, creativeAssetId?: string | null) {
    const a = attachmentId ? await this.prisma.attachment.findUnique({ where: { id: attachmentId } }) : null;
    const mine = !!a && ((a.entity === 'ad_draft' && a.entityId === draftId) || (a.entity === 'creative_asset' && !!creativeAssetId && a.entityId === creativeAssetId));
    if (!a || !mine) throw new BadRequestException('An ad’s image is not a file on this draft or its library creative');
    if (a.contentType && !a.contentType.startsWith('image/')) throw new BadRequestException(`${a.name} is not an image`);
    const { buffer } = await this.storage.getPrivate(a.path);
    return { bytes: buffer.toString('base64'), name: a.name };
  }

  /** Create the campaign, ad set, creatives and ads — all PAUSED. Safe to press again after a failure. */
  async publish(me: RequestUser, id: string) {
    const d = await this.loadDraft(id);
    const decisions = await this.prisma.marketingApproval.findMany({ where: { subjectKind: 'ad_draft', subjectId: id } });
    const asset = await this.prisma.metaAsset.findUnique({ where: { kind_metaId: { kind: 'ad_account', metaId: d.accountId } } });
    const token = await this.conn.systemToken();
    const why = whyNotPublish(me, d, decisions, { scopes: await this.conn.grantedScopes(), currency: asset?.currency, hasToken: !!token });
    if (why) throw new ForbiddenException(why);
    if (!asset?.enabled) throw new BadRequestException('That ad account is no longer enabled on Settings → Meta');
    const spec = cleanSpec(d.spec);
    const problems = draftProblems(spec);
    if (problems.length) throw new BadRequestException(`Not ready: ${problems.join('; ')}`);

    const acct = `/act_${d.accountId}`;
    const ctx = { draftId: id, userId: me.id };
    const k = (step: WriteStep, i = 0) => writeKey(id, d.version, step, i);

    const hashes: string[] = [];
    for (const [i, ad] of spec.ads.entries()) {
      const key = k('image', i);
      const done = await this.prisma.metaWriteLog.findUnique({ where: { key } });
      if (done?.status === 'done' && done.metaId) { hashes.push(done.metaId); continue; }
      const img = await this.imageBytes(id, ad.image?.attachmentId, ad.creativeAssetId);
      hashes.push(await this.write(token!, key, 'image', `${acct}/adimages`, { bytes: img.bytes, name: img.name }, ctx, (b) => {
        const images = b.images as Record<string, { hash?: string }> | undefined;
        return Object.values(images ?? {})[0]?.hash ?? null;
      }));
    }
    const idOf = (b: Record<string, unknown>) => (typeof b.id === 'string' ? b.id : null);
    const campaignId = await this.write(token!, k('campaign'), 'campaign', `${acct}/campaigns`, campaignParams(spec), ctx, idOf);
    const adsetId = await this.write(token!, k('adset'), 'adset', `${acct}/adsets`, adsetParams(spec, campaignId), ctx, idOf);
    const adIds: string[] = [];
    for (const [i, ad] of spec.ads.entries()) {
      const creativeId = await this.write(token!, k('creative', i), 'creative', `${acct}/adcreatives`, creativeParams(ad, hashes[i], spec.campaign.objective), ctx, idOf);
      adIds.push(await this.write(token!, k('ad', i), 'ad', `${acct}/ads`, adParams(ad, adsetId, creativeId), ctx, idOf));
    }

    const budget = spec.adset.dailyBudgetSatang ?? spec.adset.lifetimeBudgetSatang ?? null;
    const done = await this.prisma.adDraft.updateMany({
      where: { id, version: d.version, state: 'approved' },
      data: {
        state: 'published', metaCampaignId: campaignId, metaAdsetId: adsetId, metaAdIds: adIds, metaStatus: 'PAUSED',
        metaBudgetSatang: budget == null ? null : BigInt(budget), publishedAt: new Date(), publishedById: me.id,
      },
    });
    if (!done.count) throw new ConflictException('The draft changed while it was being published — reload; what was created is in its log');
    this.audit.log(me.id, 'create', 'meta_campaign', campaignId, { draftId: id, version: d.version, adsetId, ads: adIds, status: 'PAUSED' });
    return { ok: true, campaignId, adsetId, adIds, status: 'PAUSED' };
  }

  private assertPublisher(me: RequestUser) {
    if (!can(me, PUBLISHER_ROLES)) throw new ForbiddenException('A manager turns campaigns on and off');
  }

  private async published(id: string) {
    const d = await this.loadDraft(id);
    if (d.state !== 'published' || !d.metaCampaignId || !d.metaAdsetId) throw new BadRequestException('This draft is not published');
    return d;
  }

  /** Every status write gets its own key: a status may be set many times over a campaign's life. */
  private async statusKey(id: string, version: number, word: string) {
    const n = await this.prisma.metaWriteLog.count({ where: { draftId: id, step: 'status' } });
    return (i: number) => writeKey(id, version, 'status', i, `${word}-${n}`);
  }

  /** Turn on: refused unless an approved budget for the month still has room for it. */
  async activate(me: RequestUser, id: string) {
    this.assertPublisher(me);
    const d = await this.published(id);
    if (d.metaStatus === 'ACTIVE') return { ok: true, status: 'ACTIVE' };
    const spec = cleanSpec(d.spec);
    const check = await this.plan.budgetCheck(d.accountId, spec);
    const why = whyNotActivate(check.budgets);
    if (why) throw new ForbiddenException(why);
    const token = await this.token();
    const ctx = { draftId: id, userId: me.id };
    const key = await this.statusKey(id, d.version, 'on');
    const ok = (b: Record<string, unknown>) => (b.success === true ? 'ok' : null);
    // the ads and the ad set first, the campaign last: the campaign is the switch that starts spending
    for (const [i, adId] of d.metaAdIds.entries()) await this.write(token, key(10 + i), 'status', `/${adId}`, { status: 'ACTIVE' }, ctx, ok);
    await this.write(token, key(1), 'status', `/${d.metaAdsetId}`, { status: 'ACTIVE' }, ctx, ok);
    await this.write(token, key(0), 'status', `/${d.metaCampaignId}`, { status: 'ACTIVE' }, ctx, ok);
    await this.prisma.adDraft.update({ where: { id }, data: { metaStatus: 'ACTIVE', activatedAt: new Date() } });
    this.audit.log(me.id, 'update', 'meta_campaign', d.metaCampaignId!, { status: 'ACTIVE', draftId: id, budgetCheck: check });
    return { ok: true, status: 'ACTIVE' };
  }

  /** Pause: the campaign first, so spending stops with the first call. Never refused for budget. */
  async pause(me: RequestUser, id: string) {
    this.assertPublisher(me);
    const d = await this.published(id);
    const token = await this.token();
    const key = await this.statusKey(id, d.version, 'off');
    await this.write(token, key(0), 'status', `/${d.metaCampaignId}`, { status: 'PAUSED' }, { draftId: id, userId: me.id }, (b) => (b.success === true ? 'ok' : null));
    await this.prisma.adDraft.update({ where: { id }, data: { metaStatus: 'PAUSED' } });
    this.audit.log(me.id, 'update', 'meta_campaign', d.metaCampaignId!, { status: 'PAUSED', draftId: id });
    return { ok: true, status: 'PAUSED' };
  }

  /** A new ad set budget: down any time, up only back to what was approved. */
  async changeBudget(me: RequestUser, id: string, body: { amount?: unknown }) {
    this.assertPublisher(me);
    const d = await this.published(id);
    const spec = cleanSpec(d.spec);
    const daily = !!spec.adset.dailyBudgetSatang;
    const approved = spec.adset.dailyBudgetSatang ?? spec.adset.lifetimeBudgetSatang ?? null;
    const next = toSatang(body.amount);
    const why = whyNotBudget(next, approved);
    if (why) throw new BadRequestException(why);
    const token = await this.token();
    const n = await this.prisma.metaWriteLog.count({ where: { draftId: id, step: 'budget' } });
    await this.write(token, writeKey(id, d.version, 'budget', 0, `${next}-${n}`), 'budget', `/${d.metaAdsetId}`,
      { [daily ? 'daily_budget' : 'lifetime_budget']: String(next) }, { draftId: id, userId: me.id }, (b) => (b.success === true ? 'ok' : null));
    await this.prisma.adDraft.update({ where: { id }, data: { metaBudgetSatang: BigInt(next!) } });
    this.audit.log(me.id, 'update', 'meta_campaign', d.metaCampaignId!, { budget: (next ?? 0) / 100, daily, draftId: id });
    return { ok: true, budget: toBaht(next) };
  }

  /** What was sent to Meta for this draft, newest first — and what Meta answered. */
  async writes(id: string) {
    const d = await this.loadDraft(id);
    const rows = await this.prisma.metaWriteLog.findMany({ where: { draftId: id }, orderBy: { createdAt: 'desc' }, take: 200 });
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const mirror = d.metaCampaignId
      ? await this.prisma.metaAdObject.findUnique({ where: { level_metaId: { level: 'campaign', metaId: d.metaCampaignId } } }).catch(() => null)
      : null;
    return {
      writesDisabled: writesDisabled(),
      metaStatus: d.metaStatus,
      metaBudget: toBaht(d.metaBudgetSatang == null ? null : Number(d.metaBudgetSatang)),
      // what Meta itself says, from the last ads sync - someone may have changed it in Ads Manager
      atMeta: mirror ? { status: mirror.status, effectiveStatus: mirror.effectiveStatus, syncedAt: mirror.syncedAt } : null,
      rows: rows.map((r) => ({ step: r.step, status: r.status, metaId: r.metaId, error: r.error, by: names.get(r.createdById) ?? 'Unknown', at: r.updatedAt })),
    };
  }
}
