import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { businessInstants, dayRangeFilter } from '../common/day-range';
import { StaffEntry, staffDirectory, staffMatching } from '../common/staff-search';
import { searchWords } from '../common/written-report';

export interface DocumentQuery { category?: string; search?: string; from?: string; to?: string }

const MAX_WORDS = 8;

/**
 * The company documents of a search, for the Documents page and for the search on Management home.
 *
 * Every word must be found somewhere on the card: the title, the description, the category, the name
 * of a file, or whoever uploaded it. The dates are the day it was UPLOADED, in Bangkok: a document has
 * no other date that a person gave it.
 */
export async function documentWhere(
  prisma: PrismaService, q: DocumentQuery, categories: readonly { key: string; label: string }[], staff?: StaffEntry[],
): Promise<Prisma.CompanyDocumentWhereInput> {
  const uploaded = businessInstants(dayRangeFilter(q.from?.trim(), q.to?.trim(), 'The dates'));
  const words = searchWords((q.search ?? '').slice(0, 200)).slice(0, MAX_WORDS);
  const people = words.length ? staff ?? await staffDirectory(prisma) : [];
  const and = await Promise.all(words.map(async (w) => {
    const has = { contains: w, mode: 'insensitive' as const };
    const files = await prisma.attachment.findMany({ where: { entity: 'company_document', name: has }, select: { entityId: true }, distinct: ['entityId'] });
    const keys = categories.filter((c) => c.label.toLowerCase().includes(w)).map((c) => c.key);
    const { userIds } = staffMatching(people, w);
    return {
      OR: [
        { title: has }, { description: has },
        ...(keys.length ? [{ category: { in: keys } }] : []),
        ...(userIds.length ? [{ createdById: { in: userIds } }] : []),
        ...(files.length ? [{ id: { in: files.map((f) => f.entityId) } }] : []),
      ],
    } satisfies Prisma.CompanyDocumentWhereInput;
  }));
  return {
    deletedAt: null,
    ...(q.category ? { category: q.category } : {}),
    ...(uploaded ? { createdAt: uploaded } : {}),
    ...(and.length ? { AND: and } : {}),
  };
}
