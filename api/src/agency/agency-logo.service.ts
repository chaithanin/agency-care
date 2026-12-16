import { Injectable, Logger, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { AuditService } from '../audit/audit.service';
import { type LogoNet, findLogo, realNet } from './agency-logo.fetch';

/** How many agencies one "Fill missing logos" request looks at; the page asks again for the next ones. */
export const FILL_BATCH = 10;
/** How many sites are fetched at once (owner's brief: two at a time). */
export const FILL_WIDTH = 2;

export type FillOne =
  | { status: 'found'; url: string }
  | { status: 'not_found'; reason: string }
  | { status: 'has_logo' | 'no_website' | 'gone' | 'busy' };

/** Runs `fn` over `items`, `width` at a time, keeping their order in the answer. */
export async function inTurns<T, R>(items: T[], width: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) { const k = next++; out[k] = await fn(items[k]); }
  }));
  return out;
}

const noLogo: Prisma.AgencyWhereInput = { OR: [{ logo: null }, { logo: '' }] };
const hasWebsite: Prisma.AgencyWhereInput = { AND: [{ website: { not: null } }, { NOT: { website: '' } }] };

/**
 * Fills an agency's logo from its own website (owner, 15 Dec #6) - agency-logo.fetch.ts does the
 * fetching and refuses anything that is not a public website.
 *
 * Only ever into an EMPTY logo: the write is conditional on the logo still being empty, so a logo
 * somebody uploaded - before, or while the site was being read - is never replaced. Stored as an
 * uploaded logo is (StorageService, 'agency-photos'). Runs after a website is saved (in the
 * background) and from the managers' "Fill missing logos"; never at startup, never on a schedule.
 */
@Injectable()
export class AgencyLogoService {
  private readonly logger = new Logger(AgencyLogoService.name);
  /** The network; replaced in tests. */
  net: LogoNet = realNet;
  /** Agencies being looked up now, so two saves in a row do not fetch the same site twice. */
  private readonly running = new Set<string>();

  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
    @Optional() private audit?: AuditService,
  ) {}

  /** After an agency's website is saved: looked up in the background; the save never waits or fails for it. */
  afterWebsiteSaved(agencyId: string, userId?: string): void {
    void this.fillOne(agencyId, userId)
      .then((r) => { if (r.status === 'not_found') this.logger.log(`logo for ${agencyId}: ${r.reason}`); })
      .catch((e) => this.logger.warn(`logo for ${agencyId} failed: ${(e as Error).message}`));
  }

  async fillOne(agencyId: string, userId?: string): Promise<FillOne> {
    if (this.running.has(agencyId)) return { status: 'busy' };
    this.running.add(agencyId);
    try {
      const a = await this.prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true, name: true, website: true, logo: true } });
      if (!a) return { status: 'gone' };
      if (a.logo?.trim()) return { status: 'has_logo' };
      if (!a.website?.trim()) return { status: 'no_website' };
      const out = await findLogo(a.website, this.net);
      if (!out.found) return { status: 'not_found', reason: out.reason };
      const url = await this.storage.save({ buffer: out.found.buffer, originalname: `logo${out.found.ext}`, mimetype: out.found.mimetype }, 'agency-photos');
      // only into a logo that is still empty
      const { count } = await this.prisma.agency.updateMany({ where: { id: agencyId, ...noLogo }, data: { logo: url } });
      if (!count) return { status: 'has_logo' };
      void this.audit?.log(userId, 'update', 'agency', agencyId, {
        name: a.name, changes: ['logo'], note: 'logo found on the agency website',
      })?.catch(() => {});
      return { status: 'found', url };
    } finally {
      this.running.delete(agencyId);
    }
  }

  /**
   * "Fill missing logos": the agencies with a website and no logo, in id order after `after`, at most
   * FILL_BATCH of them, FILL_WIDTH at a time. `next` is where the page asks from next; null when done.
   */
  async fillMissing(userId: string | undefined, after?: string) {
    const where: Prisma.AgencyWhereInput = { AND: [hasWebsite, noLogo, ...(after ? [{ id: { gt: after } }] : [])] };
    const [rows, waiting] = await Promise.all([
      this.prisma.agency.findMany({ where, select: { id: true }, orderBy: { id: 'asc' }, take: FILL_BATCH }),
      this.prisma.agency.count({ where }),
    ]);
    const results = await inTurns(rows, FILL_WIDTH, (r) => this.fillOne(r.id, userId).catch((e): FillOne => ({ status: 'not_found', reason: (e as Error).message })));
    const found = results.filter((r) => r.status === 'found').length;
    return {
      checked: rows.length,
      found,
      notFound: results.filter((r) => r.status === 'not_found').length,
      /** Still to look at after this batch. */
      left: Math.max(0, waiting - rows.length),
      next: waiting > rows.length && rows.length ? rows[rows.length - 1].id : null,
    };
  }
}
