import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { describeError } from '../common/swallow';
import {
  AUDIENCES, Audience, MENUS, audienceFor, buildRichMenuBody, gridBounds, isLineUserId, partitionLineUserIds,
  planLinks, validateDefinition,
} from './rich-menu.definitions';
import { CatchCron } from '../common/catch-cron';

const API = 'https://api.line.me/v2/bot';
const API_DATA = 'https://api-data.line.me/v2/bot';
const MAX_IMAGE_BYTES = 1024 * 1024; // LINE limit: 1 MB
const BULK = 500; // LINE limit per bulk link/unlink call

interface PublishedRow { audience: Audience; rich_menu_id: string; image_sha: string | null; published_at: Date; published_by_id: string | null }
interface LinkRow { line_user_id: string; audience: Audience; rich_menu_id: string }

/**
 * Publishes the three rich menus to LINE and keeps every LINE user on the right one.
 * Uses the server's own channel access token — nobody handles the token by hand.
 * Logs carry counts and menu ids only, never LINE user ids.
 */
@Injectable()
export class LineRichMenuService {
  private readonly logger = new Logger(LineRichMenuService.name);
  private syncing = false;

  constructor(private prisma: PrismaService, private config: ConfigService) {}

  private get token() { return this.config.get<string>('LINE_CHANNEL_ACCESS_TOKEN') ?? ''; }
  private get appUrl() { return this.config.get<string>('APP_URL') ?? 'https://agency.chaithanin.com'; }

  // ── status ───────────────────────────────────────────────────────────────
  async status() {
    const [published, links, staffRows, agencyRows] = await Promise.all([
      this.published(),
      this.prisma.$queryRawUnsafe<{ audience: string; n: bigint }[]>(`SELECT "audience", COUNT(*) AS n FROM "line_rich_menu_links" GROUP BY "audience"`).catch(() => []),
      this.prisma.employee.findMany({ where: { lineUserId: { not: null }, isActive: true }, select: { name: true, lineUserId: true } }).catch(() => []),
      this.prisma.agency.findMany({ where: { lineUserId: { not: null } }, select: { name: true, lineUserId: true } }).catch(() => []),
    ]);
    const linked = Object.fromEntries(links.map((l) => [l.audience, Number(l.n)]));
    const staffIds = partitionLineUserIds(staffRows.map((e) => e.lineUserId));
    const agencyIds = partitionLineUserIds(agencyRows.map((a) => a.lineUserId));
    const eligible: Record<Audience, number | null> = { staff: staffIds.valid.length, agency: agencyIds.valid.length, default: null };

    // records whose LINE id can never work — LINE refuses them, so name them here for cleanup
    const badRecords = [
      ...staffRows.filter((e) => !isLineUserId(e.lineUserId)).map((e) => ({ kind: 'Employee', name: e.name, value: e.lineUserId ?? '' })),
      ...agencyRows.filter((a) => !isLineUserId(a.lineUserId)).map((a) => ({ kind: 'Agency', name: a.name, value: a.lineUserId ?? '' })),
    ];

    return {
      configured: !!this.token,
      appUrl: this.appUrl,
      badRecords: badRecords.slice(0, 50),
      badRecordCount: badRecords.length,
      menus: AUDIENCES.map((audience) => {
        const def = MENUS[audience];
        const row = published.find((p) => p.audience === audience);
        const image = this.imageInfo(audience);
        return {
          audience,
          name: def.name,
          chatBarText: def.chatBarText,
          size: def.size,
          grid: { cols: def.cols, rows: def.rows },
          buttons: def.actions.map((a, i) => ({
            label: a.label,
            kind: a.type,
            target: a.type === 'uri' ? a.path : a.displayText,
            bounds: gridBounds(def)[i],
          })),
          image,
          published: row ? { richMenuId: row.rich_menu_id, publishedAt: row.published_at, upToDate: row.image_sha === image.sha } : null,
          eligibleUsers: eligible[audience],
          linkedUsers: audience === 'default' ? null : linked[audience] ?? 0,
          problems: validateDefinition(def),
        };
      }),
    };
  }

  /** The PNG that will be uploaded, for the admin preview. */
  image(audience: Audience): Buffer {
    const p = this.imagePath(audience);
    if (!existsSync(p)) throw new NotFoundException(`No image for the ${audience} menu`);
    return readFileSync(p);
  }

  // ── publish ──────────────────────────────────────────────────────────────
  /**
   * Create the menu on LINE, upload its image, make it live, move users onto it, then delete
   * the version it replaced. If any LINE call fails midway, the half-made new menu is deleted
   * and the previous one stays live.
   */
  async publish(audience: Audience, actorUserId: string) {
    this.assertAudience(audience);
    if (!this.token) throw new BadRequestException('LINE is not configured on this server (no channel access token)');
    const def = MENUS[audience];
    const problems = validateDefinition(def);
    if (problems.length) throw new BadRequestException(problems.join('; '));

    const img = this.readImage(audience);
    const body = buildRichMenuBody(def, this.appUrl);

    const valid = await this.call('POST', `${API}/richmenu/validate`, body);
    if (!valid.ok) throw new BadRequestException(`LINE rejected the ${audience} menu: ${valid.error}`);

    const created = await this.call<{ richMenuId: string }>('POST', `${API}/richmenu`, body);
    if (!created.ok || !created.json?.richMenuId) throw new BadRequestException(`Could not create the ${audience} menu: ${created.error}`);
    const newId = created.json.richMenuId;

    try {
      const up = await this.call('POST', `${API_DATA}/richmenu/${newId}/content`, img.bytes, 'image/png');
      if (!up.ok) throw new Error(`image upload failed: ${up.error}`);
      if (audience === 'default') {
        const set = await this.call('POST', `${API}/user/all/richmenu/${newId}`);
        if (!set.ok) throw new Error(`setting the default menu failed: ${set.error}`);
      }
    } catch (e) {
      await this.call('DELETE', `${API}/richmenu/${newId}`);
      throw new BadRequestException(`Publishing the ${audience} menu failed and was rolled back — ${describeError(e)}`);
    }

    const previous = (await this.published()).find((p) => p.audience === audience)?.rich_menu_id ?? null;
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO "line_rich_menus" ("audience","rich_menu_id","image_sha","published_at","published_by_id")
       VALUES ($1,$2,$3,CURRENT_TIMESTAMP,$4)
       ON CONFLICT ("audience") DO UPDATE SET "rich_menu_id"=EXCLUDED."rich_menu_id","image_sha"=EXCLUDED."image_sha","published_at"=EXCLUDED."published_at","published_by_id"=EXCLUDED."published_by_id"`,
      audience, newId, img.sha, actorUserId,
    );

    const sync = audience === 'default' ? null : await this.reconcile();
    // only now is nobody still on the old version — safe to delete it
    if (previous && previous !== newId) await this.call('DELETE', `${API}/richmenu/${previous}`);

    this.logger.log(`Rich menu ${audience} published (${newId}); replaced ${previous ?? 'none'}`);
    return { audience, richMenuId: newId, replaced: previous, sync };
  }

  /** Take a menu down. Default: the OA falls back to no menu. Staff/agency: users fall back to the default menu. */
  async remove(audience: Audience) {
    this.assertAudience(audience);
    const row = (await this.published()).find((p) => p.audience === audience);
    if (!row) return { audience, removed: false };
    if (audience === 'default') {
      await this.call('DELETE', `${API}/user/all/richmenu`);
    } else {
      const users = await this.prisma.$queryRawUnsafe<LinkRow[]>(`SELECT "line_user_id" FROM "line_rich_menu_links" WHERE "audience" = $1`, audience);
      await this.bulk('unlink', users.map((u) => u.line_user_id));
      await this.prisma.$executeRawUnsafe(`DELETE FROM "line_rich_menu_links" WHERE "audience" = $1`, audience);
    }
    await this.call('DELETE', `${API}/richmenu/${row.rich_menu_id}`);
    await this.prisma.$executeRawUnsafe(`DELETE FROM "line_rich_menus" WHERE "audience" = $1`, audience);
    this.logger.log(`Rich menu ${audience} removed (${row.rich_menu_id})`);
    return { audience, removed: true };
  }

  // ── keeping users on the right menu ──────────────────────────────────────
  /**
   * Compare who should see which menu with what we last linked, and send only the difference.
   * Safe to run any time; runs every 30 minutes so admin edits to an employee's or agency's
   * LINE link are picked up without hooks in every screen.
   */
  @Cron('*/30 * * * *')
  @CatchCron()
  async scheduledReconcile() {
    if (process.env.LINE_RICH_MENU_SYNC_DISABLED === 'true' || !this.token) return;
    const published = await this.published().catch(() => []);
    if (!published.some((p) => p.audience !== 'default')) return;
    await this.reconcile().catch((e) => this.logger.warn(`rich menu reconcile skipped: ${describeError(e, 120)}`));
  }

  async reconcile() {
    if (this.syncing) return { skipped: 'already running' };
    this.syncing = true;
    try {
      const [employees, agencies, currentRows, published] = await Promise.all([
        // `code`/`name` are selected so a record LINE will not accept can be NAMED in the warning —
        // counting them told nobody which rows to fix (2026-10-07).
        this.prisma.employee.findMany({ where: { lineUserId: { not: null }, isActive: true }, select: { lineUserId: true, code: true, name: true } }),
        this.prisma.agency.findMany({ where: { lineUserId: { not: null } }, select: { lineUserId: true, code: true, name: true } }),
        this.prisma.$queryRawUnsafe<LinkRow[]>(`SELECT "line_user_id","audience","rich_menu_id" FROM "line_rich_menu_links"`),
        this.published(),
      ]);
      // only ids LINE will accept: a blank or hand-typed value used to make the whole batch fail
      const staffPart = partitionLineUserIds(employees.map((e) => e.lineUserId));
      const agencyPart = partitionLineUserIds(agencies.map((a) => a.lineUserId));
      /**
       * Name the records LINE will not accept (2026-10-07).
       *
       * This said "skipped 8 record(s)" and ran every 30 minutes — 60 times in the day it was
       * found, the same 8 rows each time, with nothing to identify any of them. A warning nobody
       * can act on is not a warning; it is noise that hides the ones that matter.
       *
       * The LINE id itself is NOT logged: it identifies a person on LINE, and the row's own code is
       * what someone needs in order to go and fix it. Capped so a bad import cannot write a
       * thousand names into one line, with the remainder counted.
       */
      const named = (rows: { lineUserId: string | null; code: string | null; name: string | null }[], invalid: string[]) => {
        const bad = new Set(invalid);
        return rows.filter((r) => bad.has(String(r.lineUserId ?? ''))).map((r) => r.code || r.name || '(unnamed)');
      };
      const offenders = [...named(employees, staffPart.invalid), ...named(agencies, agencyPart.invalid)];
      const skipped = staffPart.invalid.length + agencyPart.invalid.length;
      if (skipped) {
        const shown = offenders.slice(0, 20);
        const more = offenders.length > shown.length ? ` (+${offenders.length - shown.length} more)` : '';
        this.logger.warn(
          `rich menu reconcile: skipped ${skipped} record(s) whose LINE id is blank or malformed`
          + (shown.length ? ` — ${shown.join(', ')}${more}. Fix the LINE id on these records.` : ''),
        );
      }

      const staffIds = new Set(staffPart.valid);
      const desired = new Map<string, Audience>();
      for (const id of staffIds) desired.set(id, 'staff');
      for (const id of agencyPart.valid) if (!staffIds.has(id)) desired.set(id, audienceFor({ employeeLinked: false, agencyLinked: true }));

      const current = new Map(currentRows.map((r) => [r.line_user_id, { audience: r.audience, richMenuId: r.rich_menu_id }]));
      const menuIds = Object.fromEntries(published.map((p) => [p.audience, p.rich_menu_id])) as Partial<Record<Audience, string>>;
      const plan = planLinks(desired, current, menuIds);

      let linked = 0;
      const byMenu = new Map<string, { audience: Audience; ids: string[] }>();
      for (const l of plan.link) {
        const g = byMenu.get(l.richMenuId) ?? { audience: l.audience, ids: [] };
        g.ids.push(l.lineUserId);
        byMenu.set(l.richMenuId, g);
      }
      for (const [richMenuId, g] of byMenu) {
        const ok = await this.bulk('link', g.ids, richMenuId);
        for (const id of ok) {
          await this.prisma.$executeRawUnsafe(
            `INSERT INTO "line_rich_menu_links" ("line_user_id","audience","rich_menu_id","linked_at") VALUES ($1,$2,$3,CURRENT_TIMESTAMP)
             ON CONFLICT ("line_user_id") DO UPDATE SET "audience"=EXCLUDED."audience","rich_menu_id"=EXCLUDED."rich_menu_id","linked_at"=EXCLUDED."linked_at"`,
            id, g.audience, richMenuId,
          );
        }
        linked += ok.length;
      }
      const unlinked = await this.bulk('unlink', plan.unlink);
      for (const id of unlinked) await this.prisma.$executeRawUnsafe(`DELETE FROM "line_rich_menu_links" WHERE "line_user_id" = $1`, id);

      if (linked || unlinked.length) this.logger.log(`Rich menu reconcile: linked ${linked}, unlinked ${unlinked.length}`);
      return { linked, unlinked: unlinked.length, skipped, planned: { link: plan.link.length, unlink: plan.unlink.length } };
    } finally {
      this.syncing = false;
    }
  }

  /**
   * Put one LINE user on the right menu straight away — called when a staff member links or
   * unlinks LINE in the app, and when an agency sends its code. Never throws: a menu problem
   * must not fail the link itself (the 30-minute reconcile will catch up).
   */
  async refreshFor(lineUserId: string | null | undefined): Promise<void> {
    if (!this.token || !isLineUserId(lineUserId)) return;
    try {
      const [emp, agency, published, rows] = await Promise.all([
        this.prisma.employee.findFirst({ where: { lineUserId, isActive: true }, select: { id: true } }),
        this.prisma.agency.findFirst({ where: { lineUserId }, select: { id: true } }),
        this.published(),
        this.prisma.$queryRawUnsafe<LinkRow[]>(`SELECT "line_user_id","audience","rich_menu_id" FROM "line_rich_menu_links" WHERE "line_user_id" = $1`, lineUserId),
      ]);
      const want = audienceFor({ employeeLinked: !!emp, agencyLinked: !!agency });
      const menuIds = Object.fromEntries(published.map((p) => [p.audience, p.rich_menu_id])) as Partial<Record<Audience, string>>;
      const plan = planLinks(new Map([[lineUserId, want]]), new Map(rows.map((r) => [r.line_user_id, { audience: r.audience, richMenuId: r.rich_menu_id }])), menuIds);

      for (const l of plan.link) {
        const res = await this.call('POST', `${API}/user/${encodeURIComponent(l.lineUserId)}/richmenu/${l.richMenuId}`);
        if (res.ok) {
          await this.prisma.$executeRawUnsafe(
            `INSERT INTO "line_rich_menu_links" ("line_user_id","audience","rich_menu_id","linked_at") VALUES ($1,$2,$3,CURRENT_TIMESTAMP)
             ON CONFLICT ("line_user_id") DO UPDATE SET "audience"=EXCLUDED."audience","rich_menu_id"=EXCLUDED."rich_menu_id","linked_at"=EXCLUDED."linked_at"`,
            l.lineUserId, l.audience, l.richMenuId,
          );
        }
      }
      if (plan.unlink.length) {
        const res = await this.call('DELETE', `${API}/user/${encodeURIComponent(lineUserId)}/richmenu`);
        if (res.ok) await this.prisma.$executeRawUnsafe(`DELETE FROM "line_rich_menu_links" WHERE "line_user_id" = $1`, lineUserId);
      }
    } catch (e) {
      this.logger.warn(`rich menu refresh skipped: ${describeError(e, 120)}`);
    }
  }

  // ── helpers ──────────────────────────────────────────────────────────────
  private async published(): Promise<PublishedRow[]> {
    return this.prisma.$queryRawUnsafe<PublishedRow[]>(`SELECT * FROM "line_rich_menus"`);
  }

  private assertAudience(a: string): asserts a is Audience {
    if (!AUDIENCES.includes(a as Audience)) throw new BadRequestException('Unknown menu — use staff, agency or default');
  }

  private imagePath(audience: Audience) {
    // runtime WORKDIR is /app/api; dist lives in api/dist, so both resolve to api/assets
    const fromCwd = join(process.cwd(), 'assets', 'rich-menu', `${audience}.png`);
    return existsSync(fromCwd) ? fromCwd : join(__dirname, '..', '..', 'assets', 'rich-menu', `${audience}.png`);
  }

  private imageInfo(audience: Audience) {
    const p = this.imagePath(audience);
    if (!existsSync(p)) return { exists: false, bytes: 0, width: 0, height: 0, sha: null as string | null, problems: ['image file missing'] };
    const buf = readFileSync(p);
    const dim = pngSize(buf);
    const def = MENUS[audience];
    const problems: string[] = [];
    if (!dim) problems.push('not a PNG');
    else if (dim.width !== def.size.width || dim.height !== def.size.height) problems.push(`image is ${dim.width}×${dim.height}, menu is ${def.size.width}×${def.size.height}`);
    if (buf.length > MAX_IMAGE_BYTES) problems.push(`image is ${(buf.length / 1024).toFixed(0)} KB, LINE allows 1 MB`);
    return { exists: true, bytes: buf.length, width: dim?.width ?? 0, height: dim?.height ?? 0, sha: sha(buf), problems };
  }

  private readImage(audience: Audience) {
    const info = this.imageInfo(audience);
    if (!info.exists || info.problems.length) throw new BadRequestException(`The ${audience} menu image can't be used: ${info.problems.join('; ')}`);
    const bytes = readFileSync(this.imagePath(audience));
    return { bytes, sha: info.sha! };
  }

  /**
   * Bulk link/unlink in chunks of 500. Returns the user ids LINE accepted.
   *
   * LINE validates the whole request, so a single bad id used to make the entire batch fail and
   * nobody got their menu. Ids are filtered first, and if a chunk is still refused each id is
   * retried on its own so one bad record cannot block everyone else.
   */
  private async bulk(kind: 'link' | 'unlink', userIds: string[], richMenuId?: string): Promise<string[]> {
    const { valid, invalid } = partitionLineUserIds(userIds);
    if (invalid.length) this.logger.warn(`rich menu bulk ${kind}: skipped ${invalid.length} id(s) that LINE cannot accept`);
    const done: string[] = [];
    for (let i = 0; i < valid.length; i += BULK) {
      const chunk = valid.slice(i, i + BULK);
      const res = kind === 'link'
        ? await this.call('POST', `${API}/richmenu/bulk/link`, { richMenuId, userIds: chunk })
        : await this.call('POST', `${API}/richmenu/bulk/unlink`, { userIds: chunk });
      if (res.ok) { done.push(...chunk); continue; }

      this.logger.warn(`rich menu bulk ${kind} of ${chunk.length} refused (${res.error}) — retrying one by one`);
      let failed = 0;
      for (const id of chunk) {
        const one = kind === 'link'
          ? await this.call('POST', `${API}/user/${encodeURIComponent(id)}/richmenu/${richMenuId}`)
          : await this.call('DELETE', `${API}/user/${encodeURIComponent(id)}/richmenu`);
        if (one.ok) done.push(id); else failed++;
      }
      if (failed) this.logger.warn(`rich menu ${kind}: ${failed}/${chunk.length} still refused by LINE after the retry`);
    }
    return done;
  }

  private async call<T = unknown>(method: string, url: string, body?: unknown, contentType = 'application/json'): Promise<{ ok: boolean; status: number; json?: T; error?: string }> {
    try {
      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, ...(body !== undefined ? { 'Content-Type': contentType } : {}) },
        body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
      });
      const text = await res.text();
      let json: any;
      try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
      if (res.ok) return { ok: true, status: res.status, json };
      const details = Array.isArray(json?.details) ? ' — ' + json.details.map((d: any) => `${d.property ?? ''} ${d.message ?? ''}`.trim()).join('; ') : '';
      return { ok: false, status: res.status, json, error: `${res.status} ${json?.message ?? text.slice(0, 160)}${details}` };
    } catch (e) {
      return { ok: false, status: 0, error: describeError(e) };
    }
  }
}

function sha(buf: Buffer) {
  return createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

/** Width/height from a PNG's IHDR chunk; null if the bytes aren't a PNG. */
export function pngSize(buf: Buffer): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 24 || !sig.every((b, i) => buf[i] === b)) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
