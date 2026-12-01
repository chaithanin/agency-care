/**
 * The tag registry: one vocabulary for the tags on leads and deals.
 *
 * See `tag.rules.ts` for what was already there and why the records keep storing the label rather
 * than a foreign key. This service owns the definitions, their usage counts, and the one operation
 * that has to touch both record tables: a rename.
 */

import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly } from '../audit/audit-changes';
import {
  validateTag, tagKey, tagLabel, appliesTo, canonicalise, tagsMatching,
  type TagInput, type TagScope,
} from './tag.rules';

export interface TagRow {
  id: string;
  key: string;
  label: string;
  color: string;
  scope: TagScope;
  isActive: boolean;
  sortOrder: number;
  leadCount: number;
  dealCount: number;
}

type KnownTag = { key: string; label: string; scope: string; color: string; isActive: boolean };

@Injectable()
export class TagService {
  private readonly logger = new Logger(TagService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The definitions, with how many leads and deals carry each.
   *
   * The counts come from two grouped queries over the arrays rather than a count per tag, so the
   * page costs the same with eight tags or eighty.
   */
  async list(params: { scope?: string; includeInactive?: boolean } = {}): Promise<TagRow[]> {
    const rows = await this.prisma.tag.findMany({
      where: params.includeInactive ? {} : { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
    });
    const [leadUse, dealUse] = await Promise.all([this.usageByKey('lead'), this.usageByKey('deal')]);
    const kind = params.scope === 'lead' || params.scope === 'deal' ? params.scope : null;
    return rows
      .filter((t) => !kind || appliesTo(t.scope, kind))
      .map((t) => ({
        id: t.id,
        key: t.key,
        label: t.label,
        color: t.color,
        scope: t.scope as TagScope,
        isActive: t.isActive,
        sortOrder: t.sortOrder,
        leadCount: leadUse.get(t.key) ?? 0,
        dealCount: dealUse.get(t.key) ?? 0,
      }));
  }

  /**
   * Every tag name in use on a record but with no definition.
   *
   * These are what the arrays already held when the registry arrived — a lead form with no
   * suggestions produced them — and they are shown to an administrator rather than adopted behind
   * their back.
   */
  async orphans(): Promise<{ label: string; kind: 'lead' | 'deal'; count: number }[]> {
    const defined = new Set((await this.prisma.tag.findMany({ select: { key: true } })).map((t) => t.key));
    const out: { label: string; kind: 'lead' | 'deal'; count: number }[] = [];
    for (const kind of ['lead', 'deal'] as const) {
      for (const [key, row] of await this.rawUsage(kind)) {
        if (!defined.has(key)) out.push({ label: row.label, kind, count: row.count });
      }
    }
    return out.sort((a, b) => b.count - a.count);
  }

  /** Creates definitions for the names already in use. Idempotent. */
  async adoptOrphans(userId?: string): Promise<{ adopted: number }> {
    const orphans = await this.orphans();
    // one name can be in use on both kinds — it becomes a single definition scoped to both
    const byKey = new Map<string, { label: string; kinds: Set<'lead' | 'deal'> }>();
    for (const o of orphans) {
      const key = tagKey(o.label);
      const cur = byKey.get(key) ?? { label: o.label, kinds: new Set<'lead' | 'deal'>() };
      cur.kinds.add(o.kind);
      byKey.set(key, cur);
    }
    let adopted = 0;
    for (const [key, v] of byKey) {
      const check = validateTag({ label: v.label, scope: v.kinds.size === 2 ? 'both' : [...v.kinds][0] });
      if (!check.ok) continue; // a name too long or with a comma cannot become a definition
      const created = await this.prisma.tag
        .create({ data: { ...check.tag, sortOrder: 100, createdById: userId ?? null } })
        .catch(() => null);
      if (created) adopted += 1;
      else this.logger.warn(`could not adopt tag "${key}"`);
    }
    if (adopted) void this.audit.log(userId, 'create', 'tag', undefined, { adopted, source: 'in-use names' });
    return { adopted };
  }

  async create(input: TagInput, userId?: string): Promise<TagRow> {
    const check = validateTag(input);
    if (!check.ok) throw new BadRequestException(check.error);
    const existing = await this.prisma.tag.findUnique({ where: { key: check.tag.key } });
    if (existing) {
      throw new ConflictException(
        `"${existing.label}" already exists — tag names ignore capitalisation and extra spaces`,
      );
    }
    const created = await this.prisma.tag.create({
      data: { ...check.tag, createdById: userId ?? null },
    });
    void this.audit.log(userId, 'create', 'tag', created.id, { after: check.tag });
    return this.rowOf(created);
  }

  /**
   * Edits a definition. A changed name is also rewritten on every record that carries it.
   *
   * The records store the label, so a rename that only touched this table would leave the old
   * spelling on the leads and deals and the new one in the picker — two tags where there was one.
   * Both arrays are rewritten in the same transaction as the definition.
   */
  async update(id: string, input: TagInput & { isActive?: boolean; sortOrder?: number }, userId?: string): Promise<TagRow> {
    const before = await this.prisma.tag.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Tag not found');

    const check = validateTag({
      label: input.label ?? before.label,
      color: input.color === undefined ? before.color : input.color,
      scope: input.scope === undefined ? before.scope : input.scope,
    });
    if (!check.ok) throw new BadRequestException(check.error);

    if (check.tag.key !== before.key) {
      const taken = await this.prisma.tag.findUnique({ where: { key: check.tag.key } });
      if (taken) throw new ConflictException(`"${taken.label}" already exists`);
    }

    const data = {
      ...check.tag,
      ...(input.isActive === undefined ? {} : { isActive: !!input.isActive }),
      ...(input.sortOrder === undefined ? {} : { sortOrder: Number(input.sortOrder) || 0 }),
    };

    const renamed = check.tag.label !== before.label;
    if (renamed) {
      await this.prisma.$transaction([
        this.prisma.tag.update({ where: { id }, data }),
        this.renameInArray('customer_leads', 'tags', before.label, check.tag.label),
        this.renameInArray('bookings', 'labels', before.label, check.tag.label),
      ]);
    } else {
      await this.prisma.tag.update({ where: { id }, data });
    }

    // Only what changed (owner, 2026-12-01) - a colour change reads as a colour change.
    const diff = auditChanges(before, data, { keys: ['label', 'color', 'scope', 'isActive', 'sortOrder'] });
    if (diff.changes.length) {
      auditQuietly(() => this.audit.log(userId, 'update', 'tag', id, {
        name: check.tag.label, ...diff, ...(renamed ? { renamedOnRecords: true } : {}),
      }));
    }
    const after = await this.prisma.tag.findUniqueOrThrow({ where: { id } });
    return this.rowOf(after);
  }

  /**
   * Removes a definition.
   *
   * A tag still on records is refused, with the counts, because deleting it would strip a label off
   * leads and deals that somebody chose it for. `force` deletes it and removes it from those
   * records in one transaction — the only way to actually get rid of a tag, and audited as such.
   */
  async remove(id: string, opts: { force?: boolean } = {}, userId?: string): Promise<{ removedFrom: { leads: number; deals: number } }> {
    const tag = await this.prisma.tag.findUnique({ where: { id } });
    if (!tag) throw new NotFoundException('Tag not found');
    const [leads, deals] = await Promise.all([
      this.prisma.customerLead.count({ where: { tags: { has: tag.label } } }),
      this.prisma.booking.count({ where: { labels: { has: tag.label } } }),
    ]);
    if ((leads || deals) && !opts.force) {
      throw new ConflictException({
        message: `"${tag.label}" is on ${leads} lead(s) and ${deals} deal(s). Deactivate it to stop offering it, or delete it and take it off those records.`,
        code: 'TAG_IN_USE',
        leads,
        deals,
      });
    }
    if (leads || deals) {
      await this.prisma.$transaction([
        this.prisma.tag.delete({ where: { id } }),
        this.removeFromArray('customer_leads', 'tags', tag.label),
        this.removeFromArray('bookings', 'labels', tag.label),
      ]);
    } else {
      await this.prisma.tag.delete({ where: { id } });
    }
    void this.audit.log(userId, 'delete', 'tag', id, {
      before: { label: tag.label, scope: tag.scope }, removedFrom: { leads, deals },
    });
    return { removedFrom: { leads, deals } };
  }

  // ── What the rest of the app asks for ──────────────────────────────────────

  /** The vocabulary, for canonicalising a write or resolving a search term. */
  async known(): Promise<KnownTag[]> {
    const rows = await this.prisma.tag.findMany({
      select: { key: true, label: true, scope: true, color: true, isActive: true },
    });
    return rows as KnownTag[];
  }

  /** Folds the names on a record down to the canonical spellings. */
  async canonicaliseFor(kind: 'lead' | 'deal', names: unknown): Promise<string[]> {
    const known = (await this.known()).filter((t) => appliesTo(t.scope, kind));
    return canonicalise(names, known);
  }

  /** The tag labels a free-text term should match, for a `hasSome` on the record's array. */
  async searchLabels(term: string, kind?: 'lead' | 'deal'): Promise<string[]> {
    const known = (await this.known()).filter((t) => !kind || appliesTo(t.scope, kind));
    return tagsMatching(term, known);
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private rowOf(t: { id: string; key: string; label: string; color: string; scope: string; isActive: boolean; sortOrder: number }): TagRow {
    return { ...t, scope: t.scope as TagScope, leadCount: 0, dealCount: 0 };
  }

  private async usageByKey(kind: 'lead' | 'deal'): Promise<Map<string, number>> {
    const rows = await this.rawUsage(kind);
    return new Map([...rows].map(([key, v]) => [key, v.count]));
  }

  /**
   * How many records carry each tag, folded by key.
   *
   * One query per kind: `unnest` the array and group, rather than a count per definition. The fold
   * is done here rather than in SQL so the two spellings of one tag add up — the point of the key.
   */
  private async rawUsage(kind: 'lead' | 'deal'): Promise<Map<string, { label: string; count: number }>> {
    const [table, column] = kind === 'lead' ? ['customer_leads', 'tags'] : ['bookings', 'labels'];
    const rows = await this.prisma
      .$queryRawUnsafe<{ name: string; n: bigint | number }[]>(
        `SELECT t AS name, COUNT(*)::int AS n FROM "${table}", unnest("${column}") AS t GROUP BY t`,
      )
      .catch(() => [] as { name: string; n: bigint | number }[]);
    const out = new Map<string, { label: string; count: number }>();
    for (const r of rows) {
      const label = tagLabel(r.name);
      if (!label) continue;
      const key = tagKey(label);
      const cur = out.get(key);
      out.set(key, { label: cur?.label ?? label, count: (cur?.count ?? 0) + Number(r.n) });
    }
    return out;
  }

  /**
   * Replaces one name with another everywhere in a text-array column.
   *
   * `array_replace` leaves a row alone when the old value is not in it, so this is safe to run over
   * the whole table; the parameters are bound, never interpolated. Returned unexecuted so the caller
   * can put it in a transaction with the definition's own update.
   */
  private renameInArray(table: string, column: string, from: string, to: string) {
    return this.prisma.$executeRawUnsafe(
      `UPDATE "${table}" SET "${column}" = array_replace("${column}", $1, $2) WHERE $1 = ANY("${column}")`,
      from, to,
    );
  }

  private removeFromArray(table: string, column: string, name: string) {
    return this.prisma.$executeRawUnsafe(
      `UPDATE "${table}" SET "${column}" = array_remove("${column}", $1) WHERE $1 = ANY("${column}")`,
      name,
    );
  }
}
