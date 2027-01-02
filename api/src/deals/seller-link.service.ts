import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RequestUser } from '../common/current-user.decorator';
import { contractValueOf } from './deal-kind';
import {
  CandidateIndex, SellerLink, buildCandidateIndex, linkKeyOf, mangoNameWork, resolveSeller, unmatchedNames,
} from './seller-link.rules';

/**
 * Mapping imported seller names to our own people (owner, 2026-10-16).
 *
 * Only an administrator maps: `RolesGuard` lets a manager through every `@Roles` list, so the check
 * is made here against the permanent role. Attribution decides whose sales figure a deal lands in,
 * which is the number people are paid and judged on.
 */
/**
 * Who may map an imported seller name. A manager is included deliberately: the Settings card is
 * already shown to a manager (it is gated on activeRole there), so an admin-only API turned that
 * card into a link to a dead page — and the account the business runs on holds the permanent role
 * `manager`. Mapping a name only decides whose column a sale is counted in; it moves no money.
 */
export const SELLER_LINK_ROLES = ['admin', 'super_admin', 'manager'];

@Injectable()
export class SellerLinkService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertAdmin(user: RequestUser) {
    if (!SELLER_LINK_ROLES.includes(String(user.role ?? ''))) {
      throw new ForbiddenException('Only an administrator, super admin or manager can map an imported seller name');
    }
  }

  /** Our own people, as the candidates an imported name can point at. */
  private async candidates() {
    return this.db.user.findMany({
      where: { isActive: true },
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' },
    });
  }

  private async linkMap(): Promise<Map<string, SellerLink>> {
    const rows = await this.db.sellerNameLink.findMany().catch(() => []);
    return new Map(rows.map((r) => [r.key, { key: r.key, userId: r.userId, ignored: r.ignored }]));
  }

  /** Every imported deal that still has nobody on it, plus the links already made. */
  async board(user: RequestUser) {
    this.assertAdmin(user);
    const [people, links, rows, mangoRows, profiles] = await Promise.all([
      this.candidates(),
      this.linkMap(),
      // Only rows with a name and no seller: a deal somebody already assigned by hand is not work.
      this.db.booking.findMany({
        where: { deletedAt: null, saleId: null, importedSellerName: { not: null } },
        select: {
          importedSellerName: true, stageChangedAt: true, createdAt: true,
          dealType: true, sellingPrice: true, discount: true, rentMonthly: true, rentMonths: true,
        },
        take: 5000,
      }),
      // Mango's rooms, credited from the seller name at every load (seller-link.rules.ts `mangoNameWork`).
      // A failed read leaves the Mango list empty rather than taking the deal list down with it.
      this.db.mangoSale.findMany({
        where: { cancelled: false },
        select: { saleName: true, saleCode: true, netAmount: true, bookDate: true, cancelled: true },
        take: 20000,
      }).catch(() => []),
      // The accounts with a staff profile: the reports count people by their profile, not by account.
      this.db.employee.findMany({ where: { userId: { not: null } }, select: { userId: true } }).catch(() => null),
    ]);

    const index = buildCandidateIndex(people);
    const unmatched = unmatchedNames(
      rows.map((b) => ({
        importedSellerName: b.importedSellerName,
        value: contractValueOf(b as never),
        closedAt: b.stageChangedAt ?? b.createdAt,
      })),
      index,
      links,
    );

    // When the profiles could not be read, nobody is reported as missing one: a wrong warning is worse than none.
    const withProfile = profiles ? new Set(profiles.map((e) => e.userId).filter(Boolean)) : null;
    const mango = mangoNameWork(mangoRows, index, links, (userId) => !withProfile || withProfile.has(userId));

    const linkRows = await this.db.sellerNameLink.findMany({ orderBy: { updatedAt: 'desc' } }).catch(() => []);
    const nameOf = new Map(people.map((p) => [p.id, p.name]));

    return {
      unmatched: unmatched.map((u) => ({
        ...u,
        candidateNames: u.candidates.map((id) => nameOf.get(id) ?? id),
      })),
      links: linkRows.map((l) => ({
        id: l.id, key: l.key, sourceName: l.sourceName,
        userId: l.userId, userName: l.userId ? nameOf.get(l.userId) ?? l.userId : null,
        ignored: l.ignored, note: l.note, updatedAt: l.updatedAt,
      })),
      people: people.map((p) => ({ id: p.id, name: p.name, role: p.role })),
      // Unattributed money is the figure that makes someone act, so it is counted rather than left
      // to be added up by eye.
      totals: {
        names: unmatched.length,
        deals: unmatched.reduce((n, u) => n + u.deals, 0),
        value: unmatched.reduce((n, u) => n + u.value, 0),
      },
      // Mango's names, apart from the deal board's: a room and a deal are not the same count.
      mango: {
        unmatched: mango.unmatched.map((u) => ({
          ...u,
          candidateNames: u.candidates.map((id) => nameOf.get(id) ?? id),
        })),
        noProfile: mango.noProfile.map((u) => ({ ...u, userName: nameOf.get(u.userId) ?? null })),
        totals: {
          names: mango.unmatched.length + mango.noProfile.length,
          rooms: [...mango.unmatched, ...mango.noProfile].reduce((n, u) => n + u.rooms, 0),
          value: Math.round([...mango.unmatched, ...mango.noProfile].reduce((n, u) => n + u.value, 0) * 100) / 100,
        },
      },
    };
  }

  /**
   * Map a name — or mark it as not a seller — and apply it to the deals already imported.
   *
   * The backfill only touches rows with NO seller. A deal somebody assigned by hand is never
   * reassigned by a mapping: the mapping exists to fill blanks, not to overrule people.
   */
  async link(user: RequestUser, dto: { name: string; userId?: string | null; ignored?: boolean; note?: string }) {
    this.assertAdmin(user);
    const sourceName = String(dto.name ?? '').trim();
    const key = linkKeyOf(sourceName);
    if (!key) throw new BadRequestException('Which name should be mapped?');
    const ignored = dto.ignored === true;
    if (!ignored && !dto.userId) throw new BadRequestException('Pick the person this name belongs to, or mark it as not a seller');

    if (dto.userId) {
      const exists = await this.db.user.findUnique({ where: { id: dto.userId }, select: { id: true } });
      if (!exists) throw new NotFoundException('That account no longer exists');
    }

    const link = await this.db.sellerNameLink.upsert({
      where: { key },
      create: {
        key, sourceName, userId: ignored ? null : dto.userId ?? null, ignored,
        note: dto.note?.trim() || null, linkedById: user.id,
      },
      update: {
        sourceName, userId: ignored ? null : dto.userId ?? null, ignored,
        note: dto.note?.trim() || null, linkedById: user.id,
      },
    });

    const applied = ignored ? 0 : await this.apply(key, link.userId);
    await this.audit.log(user.id, 'update', 'seller_name_link', link.id, {
      name: sourceName, userId: link.userId, ignored, applied,
    }).catch(() => undefined);
    return { link, applied };
  }

  /**
   * Attribute the deals carrying this name. Matching is done on the NORMALIZED name, so "K.Ben"
   * and "Ben GTG" are the same person — which is the whole reason the key exists.
   */
  private async apply(key: string, userId: string | null): Promise<number> {
    if (!userId) return 0;
    const rows = await this.db.booking.findMany({
      where: { deletedAt: null, saleId: null, importedSellerName: { not: null } },
      select: { id: true, importedSellerName: true },
      take: 5000,
    });
    const ids = rows.filter((r) => linkKeyOf(r.importedSellerName) === key).map((r) => r.id);
    if (!ids.length) return 0;
    const res = await this.db.booking.updateMany({ where: { id: { in: ids } }, data: { saleId: userId } });
    return res.count;
  }

  /** Undo a mapping. The deals it attributed keep their seller: unpicking a name is not a reason
   *  to blank work that has since been reported on. Say so rather than surprising somebody. */
  async unlink(user: RequestUser, id: string) {
    this.assertAdmin(user);
    const before = await this.db.sellerNameLink.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('That mapping no longer exists');
    await this.db.sellerNameLink.delete({ where: { id } });
    await this.audit.log(user.id, 'delete', 'seller_name_link', id, { name: before.sourceName }).catch(() => undefined);
    return { ok: true, keptAttribution: true };
  }

  /** The resolver the importers use: candidates and links in one object, built once per import. */
  async resolver(): Promise<{ index: CandidateIndex; links: Map<string, SellerLink> }> {
    const [people, links] = await Promise.all([this.candidates(), this.linkMap()]);
    return { index: buildCandidateIndex(people), links };
  }

  /** One name, resolved. Used by the importers in place of the old first-token map. */
  resolve(raw: string | null | undefined, r: { index: CandidateIndex; links: Map<string, SellerLink> }) {
    return resolveSeller(raw, r.index, r.links);
  }
}
