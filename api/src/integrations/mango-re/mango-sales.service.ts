import { ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { CatchCron } from '../../common/catch-cron';
import { RequestUser } from '../../common/current-user.decorator';
import { SellerLinkService } from '../../deals/seller-link.service';
import { MangoClient, mangoConnected, mangoCredentials, mangoMaincodes } from './mango-re.client';
import {
  MangoFreshness, MangoSaleRow, MangoTransaction, MangoUnitRow, SoldBasis, basisNote, buildRegistry, bySeller,
  byProject, isSoldBasis, saleRow, sameSale, soldIn, syncFreshness, totals,
} from './mango-sales.rules';
import { dayRangeFilter } from '../../common/day-range';

/**
 * Who may ask for a read of Mango. A manager is included deliberately: the figures feed everyone's
 * report, and the account the business actually runs on holds the permanent role `manager` (an
 * elevated activeRole is a view, never a permission), so an admin-only gate made this unreachable
 * for the person who needs it. The action itself only refreshes a cache and never writes to Mango.
 */
export const MANGO_SYNC_ROLES = ['admin', 'super_admin', 'manager'];

/**
 * Mango RE → Agency Care, read only (owner, 2026-10-17: "ต่อ Mango เข้า Agency Care ทำวิธีเดียวกับ
 * CollectPro").
 *
 * Same method as CollectPro: one cookie session per company (MG1–MG4), the unit registry joined to
 * the transaction list, and nothing written back to Mango — ever. What is new here is why: Agency
 * Care's own sales report could only see what somebody typed into it (10 rooms in September), while
 * the sales themselves live in Mango (69). This closes that gap by storing Mango's rows beside our
 * own, clearly labelled as Mango's.
 *
 * `mango_sales` is a CACHE of Mango, keyed on (maincode, docno). A re-sync upserts, so running it
 * twice changes nothing, and a row that disappears from Mango is left alone rather than deleted —
 * a sale that vanishes from a report because an ERP query changed shape is worse than a stale row
 * with a sync timestamp on it.
 */
@Injectable()
export class MangoSalesService {
  private readonly logger = new Logger(MangoSalesService.name);
  private running = false;

  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly sellerLinks: SellerLinkService,
  ) {}

  /**
   * Checked against the PERMANENT role, not `activeRole`: RolesGuard lets a manager and a super
   * admin through every `@Roles` list, and the role switcher is a view.
   */
  private assertMaySync(user: RequestUser) {
    if (!MANGO_SYNC_ROLES.includes(String(user.role ?? ''))) {
      throw new ForbiddenException('Only an administrator, super admin or manager can sync from Mango');
    }
  }

  /** What the page shows before anybody presses anything. */
  async status() {
    const [last, count, freshness] = await Promise.all([
      this.db.mangoSale.findFirst({ orderBy: { syncedAt: 'desc' }, select: { syncedAt: true } }).catch(() => null),
      this.db.mangoSale.count().catch(() => 0),
      readMangoFreshness(this.db).catch(() => null),
    ]);
    return {
      connected: mangoConnected(),
      companies: mangoMaincodes(),
      rows: count,
      lastSyncedAt: last?.syncedAt ?? null,
      /** Each company's last good read; one failing company no longer hides behind the others. */
      freshness,
      note: mangoConnected()
        ? 'Mango credentials are set. Figures below are a cached read of Mango, never a write to it.'
        : 'Mango is not connected: MANGO_USER / MANGO_PASS are not set on this service, so no Mango figure can appear. '
          + 'This is why Agency Care shows only what was typed into it.',
    };
  }

  /**
   * Pull every company, then store. One session per company, as CollectPro does, because the
   * session is bound to the company you logged in as.
   */
  async sync(user: RequestUser) {
    this.assertMaySync(user);
    if (this.running) throw new ServiceUnavailableException('A Mango sync is already running');
    if (!mangoConnected()) {
      throw new ServiceUnavailableException(
        'Mango is not connected yet: set MANGO_USER and MANGO_PASS (and MANGO_BASE_URL if it is not the default) on this service',
      );
    }
    const { user: mUser, pass } = mangoCredentials();

    this.running = true;
    const started = Date.now();
    const perCompany: { maincode: string; rows: number; error?: string }[] = [];
    try {
      let written = 0;
      for (const maincode of mangoMaincodes()) {
        try {
          const rows = await this.fetchCompany(maincode, mUser, pass);
          written += await this.store(rows);
          perCompany.push({ maincode, rows: rows.length });
        } catch (e) {
          // One company failing must not lose the three that worked: the error is reported per
          // company, because "Mango sync failed" tells nobody which books are stale.
          const msg = (e as Error).message;
          this.logger.error(`Mango ${maincode}: ${msg}`);
          perCompany.push({ maincode, rows: 0, error: msg });
        }
      }
      const summary = { written, perCompany, seconds: Math.round((Date.now() - started) / 1000) };
      this.logger.log(`Mango sales sync: ${JSON.stringify(summary)}`);
      await this.audit.log(user.id, 'update', 'mango_sales', undefined, summary).catch(() => undefined);
      if (!written && perCompany.every((c) => c.error)) {
        throw new ServiceUnavailableException(perCompany.map((c) => `${c.maincode}: ${c.error}`).join(' · '));
      }
      return summary;
    } finally {
      this.running = false;
    }
  }

  /**
   * 06:00 Bangkok, after CollectPro's 05:30, and four times in the working day. Once a night meant the
   * day's own sales were never in any report of that day (2026-12-08: "now it is not showing"): a room
   * cancelled on the 7th first appeared on the 8th.
   */
  @Cron('0 6,10,13,16,19 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async nightly() {
    if (!mangoConnected()) return 0;
    if (process.env.MANGO_SYNC_DISABLED === 'true') return 0;
    if (this.running) return 0; // somebody pressed Sync
    this.running = true;
    try {
      const { user, pass } = mangoCredentials();
      let read = 0;
      for (const maincode of mangoMaincodes()) {
        const rows = await this.fetchCompany(maincode, user, pass).catch((e) => {
          this.logger.error(`Mango ${maincode}: ${(e as Error).message}`);
          return [] as MangoSaleRow[];
        });
        read += await this.store(rows);
      }
      this.logger.log(`Mango sales sync: ${read} rows`);
      return read;
    } finally {
      this.running = false;
    }
  }

  private async fetchCompany(maincode: string, user: string, pass: string): Promise<MangoSaleRow[]> {
    const client = new MangoClient(maincode);
    await client.login(user, pass);

    // The unit registry first: the transaction only carries codes, and a room number nobody can
    // resolve makes the whole report unreadable.
    const projRes = await client.getJson(
      'RE/MasterX/ProjectData_ProjectModal?show_zero_unit=Y&show_unit=Y&text=&skip=0&take=',
    );
    const projRows = ((projRes as { data?: { data?: MangoUnitRow[] } })?.data?.data ?? []) as MangoUnitRow[];
    const registry = buildRegistry(projRows);

    const txRes = await client.getJson('re/reportx/All_Transaction_Data?pre_event2_arr=');
    const tx = ((txRes as { data?: { transaction?: MangoTransaction[] } })?.data ?? txRes) as { transaction?: MangoTransaction[] };
    const transactions = (tx.transaction ?? []) as MangoTransaction[];

    const out: MangoSaleRow[] = [];
    for (const t of transactions) {
      const row = saleRow(t, registry);
      if (row) out.push({ ...row, maincode: row.maincode === 'MG?' ? maincode : row.maincode });
    }
    return out;
  }

  /**
   * Writes the rows that are new or have changed, and stamps every row Mango still has with the time
   * of this read. With five reads a day, writing each unchanged sale again would be thousands of
   * updates for nothing. Returns how many rows are stored.
   */
  private async store(rows: MangoSaleRow[]): Promise<number> {
    if (!rows.length) return 0;
    const syncedAt = new Date();
    const codes = [...new Set(rows.map((r) => r.maincode))];
    const had = new Map((await this.db.mangoSale.findMany({ where: { maincode: { in: codes } } }))
      .map((r) => [`${r.maincode}|${r.docno}`, r as unknown as MangoSaleRow]));
    let n = 0;
    const same = new Map<string, string[]>();
    for (const r of rows) {
      const old = had.get(`${r.maincode}|${r.docno}`);
      if (old && sameSale(old, r)) { same.set(r.maincode, [...(same.get(r.maincode) ?? []), r.docno]); continue; }
      const data = { ...r, syncedAt };
      await this.db.mangoSale.upsert({
        where: { maincode_docno: { maincode: r.maincode, docno: r.docno } },
        create: data,
        update: data,
      }).then(() => { n += 1; }).catch((e) => {
        this.logger.warn(`mango sale ${r.maincode}/${r.docno}: ${(e as Error).message}`);
      });
    }
    for (const [maincode, docnos] of same) {
      for (let i = 0; i < docnos.length; i += 5000) {
        n += (await this.db.mangoSale.updateMany({ where: { maincode, docno: { in: docnos.slice(i, i + 5000) } }, data: { syncedAt } })).count;
      }
    }
    return n;
  }

  /**
   * The report: rooms sold in a period, by seller and by project, on a stated basis.
   *
   * Mango seller names are free text ("MS LENNIE MURILLO-ZERRUDO (LENNIE)"), so they go through the
   * SAME mapping as imported deal sellers — one place where an administrator says who a name is,
   * whatever brought it in.
   */
  async sales(user: RequestUser, q: { from?: string; to?: string; basis?: string; maincode?: string } = {}) {
    const basis: SoldBasis = isSoldBasis(q.basis) ? q.basis : 'book';
    // Already half-open before (`+ 86_400_000`); what it lacked was a check that the day is real.
    const asked = dayRangeFilter(q.from, q.to, 'The sales date range');
    const from = asked?.gte ?? startOfThisMonth();
    const to = asked?.lt ?? new Date();

    const where = q.maincode ? { maincode: q.maincode } : {};
    const stored = await this.db.mangoSale.findMany({ where, take: 20000 }).catch(() => []);
    const all = stored as unknown as MangoSaleRow[];

    const resolver = await this.sellerLinks.resolver();
    const people = await this.db.user.findMany({ where: { isActive: true }, select: { id: true, name: true } }).catch(() => []);
    const nameOf = new Map(people.map((p) => [p.id, p.name]));
    const resolve = (name: string | null) => {
      const m = this.sellerLinks.resolve(name, resolver);
      return { userId: m.userId, userName: m.userId ? nameOf.get(m.userId) ?? null : null };
    };

    const sold = soldIn(all, basis, from, to);
    const t = totals(all, basis, from, to);
    return {
      basis,
      from: from.toISOString().slice(0, 10),
      to: new Date(to.getTime() - 86_400_000).toISOString().slice(0, 10),
      status: await this.status(),
      totals: t,
      note: basisNote(basis, t),
      bySeller: bySeller(sold, resolve),
      byProject: byProject(sold),
      rows: sold
        .slice()
        .sort((a, b) => (b.netAmount - a.netAmount))
        .slice(0, 500)
        .map((r) => ({ ...r, ...resolve(r.saleName) })),
    };
  }
}

/**
 * When each company of Mango was last read (mango-sales.rules.ts `syncFreshness`), for the Mango page and
 * the report strip. A function, not a method: the report reads it without taking the sync service in.
 */
export async function readMangoFreshness(db: Pick<PrismaService, 'mangoSale'>, now = new Date()): Promise<MangoFreshness> {
  const rows = await db.mangoSale.groupBy({ by: ['maincode'], _max: { syncedAt: true } });
  return syncFreshness(mangoMaincodes(), rows.map((r) => ({ maincode: r.maincode, syncedAt: r._max.syncedAt ?? null })), now);
}

function startOfThisMonth(): Date {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1));
}
