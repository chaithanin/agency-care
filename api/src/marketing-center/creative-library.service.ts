import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { can } from '../common/role-access';
import type { RequestUser } from '../common/current-user.decorator';
import { geminiModel } from '../common/gemini-model';
import { generate } from '../assistant/gemini-call';
import { PLANNER_ROLES, cleanSpec } from './marketing-plan.rules';

export const CREATIVE_KINDS = ['image', 'video', 'copy'] as const;
export const CREATIVE_LANGS = ['th', 'en', 'zh', 'ru', 'other'] as const;
export const SUGGEST_ACTIONS = ['write', 'rewrite', 'shorten', 'translate_en', 'translate_th'] as const;
type SuggestAction = (typeof SUGGEST_ACTIONS)[number];

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const opt = (v: unknown, max: number) => str(v, max) || null;

/** Whatever the page sent → the fields a creative keeps. */
export function cleanCreative(raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    name: str(r.name, 200),
    kind: (CREATIVE_KINDS as readonly string[]).includes(String(r.kind)) ? String(r.kind) : 'image',
    language: (CREATIVE_LANGS as readonly string[]).includes(String(r.language)) ? String(r.language) : null,
    project: opt(r.project, 120),
    headline: opt(r.headline, 255),
    body: opt(r.body, 5000),
    description: opt(r.description, 255),
    tags: Array.isArray(r.tags) ? [...new Set(r.tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 20) : [],
  };
}

/**
 * Creative library (2026-11-27, Meta Ads Management Center phase 5): images, videos and ad copy in
 * Thai and English, with versions and where each is used. The files are attachments on the
 * creative (`creative_asset`). The AI helper only SUGGESTS text into the form — nothing it writes is
 * saved until a person saves it, and it is told never to invent prices, promotions or units.
 */
@Injectable()
export class CreativeLibraryService {
  private readonly logger = new Logger(CreativeLibraryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private assertPlanner(me: RequestUser) {
    if (!can(me, PLANNER_ROLES)) throw new ForbiddenException('Only marketing staff and managers work with the creative library');
  }

  /** Which drafts use each creative, read from the drafts themselves. */
  private async usage(): Promise<Map<string, { id: string; name: string; state: string }[]>> {
    const drafts = await this.prisma.adDraft.findMany({ where: { state: { not: 'archived' } }, select: { id: true, name: true, state: true, spec: true }, take: 2000 });
    const by = new Map<string, { id: string; name: string; state: string }[]>();
    for (const d of drafts) {
      for (const ad of cleanSpec(d.spec).ads) {
        if (!ad.creativeAssetId) continue;
        const list = by.get(ad.creativeAssetId) ?? [];
        if (!list.some((x) => x.id === d.id)) list.push({ id: d.id, name: d.name, state: d.state });
        by.set(ad.creativeAssetId, list);
      }
    }
    return by;
  }

  async list(q: { kind?: string; language?: string; search?: string; archived?: string }) {
    const where: Record<string, unknown> = { archived: q.archived === 'true' };
    if (q.kind && (CREATIVE_KINDS as readonly string[]).includes(q.kind)) where.kind = q.kind;
    if (q.language && (CREATIVE_LANGS as readonly string[]).includes(q.language)) where.language = q.language;
    if (q.search?.trim()) {
      const s = q.search.trim();
      where.OR = [{ name: { contains: s, mode: 'insensitive' } }, { body: { contains: s, mode: 'insensitive' } }, { project: { contains: s, mode: 'insensitive' } }, { tags: { has: s } }];
    }
    const rows = await this.prisma.creativeAsset.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 500 });
    // the newest version of each chain only: a row another row replaced is history
    const replaced = new Set(rows.map((r) => r.previousId).filter(Boolean));
    const latest = rows.filter((r) => !replaced.has(r.id));
    const files = latest.length
      ? await this.prisma.attachment.findMany({ where: { entity: 'creative_asset', entityId: { in: latest.map((r) => r.id) } }, select: { id: true, entityId: true, name: true, contentType: true }, orderBy: { createdAt: 'asc' } })
      : [];
    const used = await this.usage();
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(latest.map((r) => r.createdById))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return {
      aiEnabled: !!this.config.get('GEMINI_API_KEY') || !!this.config.get('GEMINI_RELAY_URL'),
      creatives: latest.map((r) => ({
        ...r, createdBy: names.get(r.createdById) ?? 'Unknown',
        files: files.filter((f) => f.entityId === r.id).map((f) => ({ id: f.id, name: f.name, contentType: f.contentType })),
        usedIn: used.get(r.id) ?? [],
      })),
    };
  }

  async history(id: string) {
    const chain = [];
    let cur = await this.prisma.creativeAsset.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Creative not found');
    for (let i = 0; cur && i < 50; i += 1) {
      chain.push({ id: cur.id, version: cur.version, name: cur.name, headline: cur.headline, body: cur.body, updatedAt: cur.updatedAt });
      cur = cur.previousId ? await this.prisma.creativeAsset.findUnique({ where: { id: cur.previousId } }) : null;
    }
    return { versions: chain };
  }

  async create(me: RequestUser, body: unknown) {
    this.assertPlanner(me);
    const c = cleanCreative(body);
    if (!c.name) throw new BadRequestException('Name the creative');
    const row = await this.prisma.creativeAsset.create({ data: { ...c, createdById: me.id } });
    this.audit.log(me.id, 'create', 'creative_asset', row.id, { name: c.name, kind: c.kind });
    return { id: row.id };
  }

  /** Change the words in place (same version); files are added and removed on the creative itself. */
  async update(me: RequestUser, id: string, body: unknown) {
    this.assertPlanner(me);
    const cur = await this.prisma.creativeAsset.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Creative not found');
    const c = cleanCreative({ ...cur, ...(body as object) });
    if (!c.name) throw new BadRequestException('Name the creative');
    await this.prisma.creativeAsset.update({ where: { id }, data: c });
    this.audit.log(me.id, 'update', 'creative_asset', id, { name: c.name });
    return { ok: true };
  }

  /**
   * A new version: a copy that replaces this one in the library. The old one stays as history, and
   * a draft that used it keeps using it - a draft is approved for exactly what it shows.
   */
  async newVersion(me: RequestUser, id: string, body: unknown) {
    this.assertPlanner(me);
    const cur = await this.prisma.creativeAsset.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Creative not found');
    if (await this.prisma.creativeAsset.findFirst({ where: { previousId: id } })) throw new BadRequestException('This is not the newest version');
    const c = cleanCreative({ ...cur, ...(body as object) });
    const row = await this.prisma.creativeAsset.create({ data: { ...c, version: cur.version + 1, previousId: id, createdById: me.id } });
    this.audit.log(me.id, 'create', 'creative_asset', row.id, { versionOf: id, version: cur.version + 1 });
    return { id: row.id };
  }

  async archive(me: RequestUser, id: string, archived: boolean) {
    this.assertPlanner(me);
    await this.prisma.creativeAsset.update({ where: { id }, data: { archived } });
    this.audit.log(me.id, 'update', 'creative_asset', id, { archived });
    return { ok: true };
  }

  /** A SUGGESTION only. Returned to the form; nothing is saved here. */
  async suggest(me: RequestUser, body: { action?: unknown; text?: unknown; facts?: unknown }) {
    this.assertPlanner(me);
    const action = (SUGGEST_ACTIONS as readonly string[]).includes(String(body.action)) ? (String(body.action) as SuggestAction) : null;
    const text = str(body.text, 4000);
    const facts = str(body.facts, 2000);
    if (!action) throw new BadRequestException('Unknown suggestion');
    if (!text) throw new BadRequestException(action === 'write' ? 'Write a short brief first' : 'There is no text to work on');
    if (!this.config.get('GEMINI_API_KEY') && !this.config.get('GEMINI_RELAY_URL')) throw new BadRequestException('The AI helper is not configured on this server');
    const system = 'You write Facebook and Instagram ad copy for a real-estate company in Pattaya, Thailand. STRICT RULES: '
      + 'use only facts given in FACTS or in the INPUT. Never invent prices, discounts, promotions, unit counts, sizes, dates, '
      + 'yields or guarantees; if a fact is missing, leave it out. No claims of "best", "guaranteed" or returns. Plain text, no hashtags unless asked.';
    const ask: Record<SuggestAction, string> = {
      write: 'Write the primary text of one ad (at most 4 short sentences) from this brief, in the language of the brief.',
      rewrite: 'Rewrite this ad text to be clearer and more engaging, keeping every fact identical and the same language.',
      shorten: 'Shorten this ad text to at most two sentences, keeping the key message and every fact.',
      translate_en: 'Translate this ad text into natural English, keeping every fact identical.',
      translate_th: 'Translate this ad text into natural Thai, keeping every fact identical.',
    };
    const started = Date.now();
    try {
      const out = await generate({
        relayUrl: this.config.get<string>('GEMINI_RELAY_URL'), apiKey: this.config.get<string>('GEMINI_API_KEY'),
        model: geminiModel(this.config), system, prompt: `${ask[action]}\n\nINPUT:\n${text}\n\nFACTS:\n${facts || '(none)'}`,
      });
      this.logger.log(`creative suggestion ok in ${Date.now() - started}ms, ${out.length} chars`);
      return { suggestion: out.trim() };
    } catch (e) {
      this.logger.warn(`creative suggestion failed after ${Date.now() - started}ms: ${(e as Error).message}`);
      throw new BadRequestException('The AI helper did not answer; try again in a minute');
    }
  }

  /** For the draft editor: creatives with their image files, newest first. */
  async picker() {
    const { creatives } = await this.list({});
    return {
      creatives: creatives.map((c) => ({
        id: c.id, name: c.name, kind: c.kind, language: c.language, headline: c.headline, body: c.body, description: c.description,
        images: c.files.filter((f) => !f.contentType || f.contentType.startsWith('image/')).map((f) => ({ id: f.id, name: f.name })),
      })),
    };
  }
}
