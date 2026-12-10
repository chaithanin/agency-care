import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../audit/audit-record';
import { CatchCron } from '../common/catch-cron';
import { describeError } from '../common/swallow';
import {
  BookingAgencyUser, BookingProjectRef, LinkedUser, SyncPlan, checkBookingCode, planAgencyUserSync, reportProjectLinks,
} from './booking-sync.rules';
import { syncEnabled } from './booking-sso.rules';

export type SyncKind = 'agency_users' | 'projects';
const PAGE_LIMIT = 200;
const MAX_PAGES = 50;
const FETCH_TIMEOUT_MS = 20_000;

export interface SyncCounts { fetched: number; created: number; updated: number; deactivated: number; unmatched: number }
export interface SyncOutcome extends SyncCounts { runId: string; dryRun: boolean; status: 'ok' | 'failed'; detail: Record<string, unknown>; error: string | null }

/**
 * Booking → Agency Care, accounts and projects (Marketing Materials, phase P2).
 *
 * PULL only: this service reads Booking's Integration API with a key that has read:projects and
 * read:agency-users. Nothing is written to Booking. Everything it decides is in booking-sync.rules.ts
 * (pure, tested); this file is the I/O around it.
 *
 *   BOOKING_SYNC_ENABLED  must be on for the scheduled run (every 15 minutes). A run asked for by
 *                         an administrator works without it, as long as the key is set.
 *   BOOKING_SYNC_API_KEY  a bk_live_… key with read:projects and read:agency-users. A key of its own,
 *                         so the key the units/quotations screens use does not gain the new scope.
 *   BOOKING_API_URL       as for the other Booking readers.
 *
 * Tables from the P1 migration (booking_sync_runs) and columns on `users`/`projects` are written and
 * read with SQL: those columns are not in the Prisma models on purpose (see the migration file).
 */
@Injectable()
export class BookingSyncService {
  private readonly logger = new Logger(BookingSyncService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private get base(): string {
    return (this.config.get<string>('BOOKING_API_URL') || 'https://booking.chaithanin.com').trim().replace(/\/+$/, '');
  }
  private get key(): string { return (this.config.get<string>('BOOKING_SYNC_API_KEY') || '').trim(); }
  get configured(): boolean { return !!this.key; }

  // ── reading Booking ──────────────────────────────────────────────────────
  private async get(path: string): Promise<any> {
    const res = await fetch(`${this.base}${path}`, { headers: { Authorization: `Bearer ${this.key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Booking answered ${res.status} for ${path.split('?')[0]}`);
    return res.json();
  }

  /** Every page, or an error: a half-read list must never be mistaken for a full one. */
  private async getAllPages<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await this.get(`${path}${path.includes('?') ? '&' : '?'}page=${page}&limit=${PAGE_LIMIT}`);
      if (!body || body.ok !== true || !Array.isArray(body.data)) throw new Error(`Booking sent an unexpected answer for ${path.split('?')[0]}`);
      out.push(...body.data);
      if (page >= Number(body.pages ?? 1)) return out;
    }
    throw new Error(`Booking has more than ${MAX_PAGES * PAGE_LIMIT} rows for ${path.split('?')[0]} — refusing to treat a partial read as complete`);
  }

  // ── runs ─────────────────────────────────────────────────────────────────
  async recentRuns(limit = 20) {
    return this.prisma.bookingSyncRun.findMany({ orderBy: { startedAt: 'desc' }, take: Math.min(limit, 100) });
  }

  async run(kind: SyncKind, opts: { dryRun?: boolean; actorId?: string | null } = {}): Promise<SyncOutcome> {
    if (!this.configured) throw new ServiceUnavailableException('BOOKING_SYNC_API_KEY is not set');
    if (this.running) throw new ConflictException('A sync is already running');
    this.running = true;
    const dryRun = !!opts.dryRun;
    const run = await this.prisma.bookingSyncRun.create({ data: { id: `bsr${randomBytes(10).toString('hex')}`, kind } });
    const empty: SyncCounts = { fetched: 0, created: 0, updated: 0, deactivated: 0, unmatched: 0 };
    try {
      const { counts, detail } = kind === 'agency_users' ? await this.syncAgencyUsers(dryRun) : await this.checkProjects();
      const detailWithMode = { ...detail, dryRun };
      await this.prisma.bookingSyncRun.update({ where: { id: run.id }, data: { status: 'ok', finishedAt: new Date(), ...counts, detail: detailWithMode as object } });
      recordAudit(this.audit, opts.actorId, 'update', 'booking_sync', run.id, { name: kind, note: `${dryRun ? 'dry run: ' : ''}${JSON.stringify(counts)}` });
      return { runId: run.id, dryRun, status: 'ok', ...counts, detail: detailWithMode, error: null };
    } catch (e) {
      const error = describeError(e).slice(0, 500);
      this.logger.warn(`booking sync (${kind}) failed: ${error}`);
      await this.prisma.bookingSyncRun.update({ where: { id: run.id }, data: { status: 'failed', finishedAt: new Date(), error } }).catch(() => undefined);
      return { runId: run.id, dryRun, status: 'failed', ...empty, detail: {}, error };
    } finally {
      this.running = false;
    }
  }

  // ── accounts ─────────────────────────────────────────────────────────────
  private async linkedUsers(): Promise<LinkedUser[]> {
    const rows = await this.prisma.$queryRaw<{ id: string; bookingUserId: string; name: string; isActive: boolean; role: string; agencyId: string | null }[]>`
      SELECT "id", "booking_user_id" AS "bookingUserId", "name", "is_active" AS "isActive", "role"::text AS "role", "agency_id" AS "agencyId"
      FROM "users" WHERE "booking_user_id" IS NOT NULL`;
    return rows;
  }

  private async syncAgencyUsers(dryRun: boolean): Promise<{ counts: SyncCounts; detail: Record<string, unknown> }> {
    const fromBooking = await this.getAllPages<BookingAgencyUser>('/api/integration/v1/agency-users');
    const [agencies, linked] = await Promise.all([
      this.prisma.agency.findMany({ select: { id: true, code: true } }),
      this.linkedUsers(),
    ]);
    const plan = planAgencyUserSync(fromBooking, agencies, linked, { fullList: true });
    if (!dryRun) await this.apply(plan);
    const counts: SyncCounts = {
      fetched: fromBooking.length, created: plan.create.length, updated: plan.update.length,
      deactivated: plan.deactivate.length, unmatched: plan.unmatched.length + plan.ambiguous.length + plan.conflicts.length,
    };
    return {
      counts,
      detail: {
        unchanged: plan.unchanged,
        unmatched: plan.unmatched, ambiguous: plan.ambiguous, conflicts: plan.conflicts,
        presentButOff: plan.presentButOff, deactivationSkipped: plan.deactivationSkipped,
        // Who, never why-not-private: Booking user names only — no e-mail, phone or customer data is ever read.
        created: plan.create.map((c) => c.bookingUserId), deactivated: plan.deactivate.map((d) => d.bookingUserId),
      },
    };
  }

  /** Writes the plan. One transaction: either every change is made or none. */
  private async apply(plan: SyncPlan): Promise<void> {
    if (!plan.create.length && !plan.update.length && !plan.deactivate.length && !plan.projectSets.length) return;
    // An account that signs in only through Booking still needs a password hash here; this one is of a
    // secret nobody is ever shown, so password sign-in with it is impossible.
    const unknowable = plan.create.length ? await argon2.hash(randomBytes(48).toString('hex')) : '';
    await this.prisma.$transaction(async (tx) => {
      for (const c of plan.create) {
        await tx.$executeRaw`
          INSERT INTO "users" ("id","email","password_hash","name","role","active_role","additional_roles","is_active","created_at","updated_at","agency_id","booking_user_id")
          VALUES (${`c${randomBytes(12).toString('hex')}`}, ${c.email}, ${unknowable}, ${c.name}, 'agency_user'::"UserRole", 'agency_user'::"UserRole", ARRAY[]::text[], true, now(), now(), ${c.agencyId}, ${c.bookingUserId})
          ON CONFLICT DO NOTHING`;
      }
      for (const u of plan.update) {
        if (u.set.name !== undefined) await tx.$executeRaw`UPDATE "users" SET "name" = ${u.set.name}, "updated_at" = now() WHERE "id" = ${u.id} AND "role" = 'agency_user'::"UserRole"`;
        if (u.set.agencyId !== undefined) await tx.$executeRaw`UPDATE "users" SET "agency_id" = ${u.set.agencyId}, "updated_at" = now() WHERE "id" = ${u.id} AND "role" = 'agency_user'::"UserRole"`;
      }
      for (const d of plan.deactivate) {
        await tx.$executeRaw`UPDATE "users" SET "is_active" = false, "updated_at" = now() WHERE "id" = ${d.id} AND "role" = 'agency_user'::"UserRole" AND "booking_user_id" IS NOT NULL`;
        // access ends with the account
        await tx.$executeRaw`DELETE FROM "booking_user_projects" WHERE "booking_user_id" = ${d.bookingUserId}`;
      }
      // The projects each account may work in: the stored set becomes what Booking says. A row is only
      // written when it differs, so a sync that changes nothing writes nothing.
      for (const set of plan.projectSets) {
        const keys = set.projects.map((p) => p.key);
        await tx.$executeRaw`DELETE FROM "booking_user_projects" WHERE "booking_user_id" = ${set.bookingUserId} AND NOT ("project_key" = ANY(${keys}::text[]))`;
        for (const p of set.projects) {
          await tx.$executeRaw`
            INSERT INTO "booking_user_projects" ("booking_user_id","project_key","project_code","project_id","project_name")
            VALUES (${set.bookingUserId}, ${p.key}, ${p.code}, (SELECT "id" FROM "projects" WHERE "booking_code" = ${p.code}), ${p.name})
            ON CONFLICT ("booking_user_id","project_key") DO UPDATE
              SET "project_code" = EXCLUDED."project_code", "project_id" = EXCLUDED."project_id", "project_name" = EXCLUDED."project_name", "synced_at" = now()
              WHERE ("booking_user_projects"."project_code", "booking_user_projects"."project_id", "booking_user_projects"."project_name")
                    IS DISTINCT FROM (EXCLUDED."project_code", EXCLUDED."project_id", EXCLUDED."project_name")`;
        }
      }
    });
  }

  // ── projects: report and link (a person decides) ─────────────────────────
  private async projectReport() {
    const [fromBooking, here] = await Promise.all([
      this.getAllPages<BookingProjectRef & { status?: string }>('/api/integration/v1/projects').catch(async () => {
        // /projects is not paged: a single answer, `data` is the whole list
        const body = await this.get('/api/integration/v1/projects');
        if (!body?.ok || !Array.isArray(body.data)) throw new Error('Booking sent an unexpected answer for /api/integration/v1/projects');
        return body.data as BookingProjectRef[];
      }),
      this.prisma.$queryRaw<{ id: string; name: string; bookingCode: string | null }[]>`SELECT "id", "name", "booking_code" AS "bookingCode" FROM "projects"`,
    ]);
    return reportProjectLinks(fromBooking.filter((p) => p.code), here);
  }

  private async checkProjects(): Promise<{ counts: SyncCounts; detail: Record<string, unknown> }> {
    const r = await this.projectReport();
    return {
      counts: { fetched: r.linked + r.unlinked.length, created: 0, updated: 0, deactivated: 0, unmatched: r.unlinked.length },
      detail: { linked: r.linked, unlinked: r.unlinked, orphaned: r.orphaned },
    };
  }

  projects() { return this.projectReport(); }

  async linkProject(projectId: string, rawCode: unknown, actorId?: string) {
    const code = checkBookingCode(rawCode);
    if (code.ok === false) throw new BadRequestException(code.error);
    const mine = await this.prisma.$queryRaw<{ name: string; bookingCode: string | null }[]>`SELECT "name", "booking_code" AS "bookingCode" FROM "projects" WHERE "id" = ${projectId}`;
    if (!mine.length) throw new NotFoundException('Project not found');
    const taken = await this.prisma.$queryRaw<{ id: string }[]>`SELECT "id" FROM "projects" WHERE "booking_code" = ${code.code} AND "id" <> ${projectId}`;
    if (taken.length) throw new ConflictException('Another project is already linked to this Booking code');
    await this.prisma.$transaction([
      this.prisma.$executeRaw`UPDATE "projects" SET "booking_code" = ${code.code} WHERE "id" = ${projectId}`,
      // the accounts already synced with this Booking code now point at the project
      this.prisma.$executeRaw`UPDATE "booking_user_projects" SET "project_id" = ${projectId} WHERE "project_code" = ${code.code}`,
    ]);
    recordAudit(this.audit, actorId, 'update', 'project', projectId, { name: mine[0].name, changes: ['bookingCode'], before: { bookingCode: mine[0].bookingCode }, after: { bookingCode: code.code } });
    return { id: projectId, bookingCode: code.code };
  }

  async unlinkProject(projectId: string, actorId?: string) {
    const mine = await this.prisma.$queryRaw<{ name: string; bookingCode: string | null }[]>`SELECT "name", "booking_code" AS "bookingCode" FROM "projects" WHERE "id" = ${projectId}`;
    if (!mine.length) throw new NotFoundException('Project not found');
    await this.prisma.$transaction([
      this.prisma.$executeRaw`UPDATE "booking_user_projects" SET "project_id" = NULL WHERE "project_id" = ${projectId}`,
      this.prisma.$executeRaw`UPDATE "projects" SET "booking_code" = NULL WHERE "id" = ${projectId}`,
    ]);
    recordAudit(this.audit, actorId, 'update', 'project', projectId, { name: mine[0].name, changes: ['bookingCode'], before: { bookingCode: mine[0].bookingCode }, after: { bookingCode: null } });
    return { id: projectId, bookingCode: null };
  }

  // ── schedule ─────────────────────────────────────────────────────────────
  /** Every 15 minutes, only when BOOKING_SYNC_ENABLED is set. Accounts only — projects are linked by a person. */
  @Cron('*/15 * * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron({ everySeconds: 900 })
  async scheduled() {
    if (!syncEnabled() || !this.configured) return;
    if (!this.prisma.migrationsDone) return;
    const out = await this.run('agency_users');
    if (out.status === 'failed') this.logger.warn(`scheduled booking sync failed: ${out.error}`);
  }
}
