/**
 * Who uploaded a document, by version (owner, 2026-12-08: "here add name of the user who uploaded
 * these rules").
 *
 * The person is the author of THAT version, and the document's own author for a version that names
 * nobody. Somebody whose account is gone is "Unknown": never the document's author instead, who may be
 * a different person. The names are read here, so no page needs the list of accounts.
 */
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

export interface Uploader { uploadedById: string | null; uploadedByName: string; uploadedByPhoto: string | null; uploadedAt: Date | null }

interface Authored { authorId?: string | null; createdAt?: Date | null }

export const uploaderId = (version: Authored | null | undefined, regulation: Authored): string | null =>
  version?.authorId || regulation.authorId || null;

/** Reads everybody named by these pairs once, and answers for each of them. */
export async function readUploaders(prisma: PrismaService, pairs: { version: Authored | null | undefined; regulation: Authored }[]) {
  const ids = [...new Set(pairs.map((p) => uploaderId(p.version, p.regulation)).filter(Boolean) as string[])];
  const users = ids.length ? await prisma.user.findMany({
    where: { id: { in: ids } }, select: { id: true, name: true, photoUrl: true, employee: { select: { photoUrl: true } } },
  }) : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  return (version: Authored | null | undefined, regulation: Authored): Uploader => {
    const id = uploaderId(version, regulation);
    const u = id ? byId.get(id) : undefined;
    return {
      uploadedById: u ? u.id : null, uploadedByName: u?.name ?? 'Unknown', uploadedByPhoto: u?.photoUrl || u?.employee?.photoUrl || null,
      uploadedAt: version?.createdAt ?? regulation.createdAt ?? null,
    };
  };
}

/** The categories as the page names them (CAT_LABEL in web/src/pages/RegulationsPage.tsx), to be searched by name. */
export const REG_CATEGORY_LABELS: Record<string, string> = {
  company_policy: 'Company Policy', sales_sop: 'Sales SOP', agency_sop: 'Agency SOP',
  hr_policy: 'HR Policy', code_of_conduct: 'Code of Conduct', it_policy: 'IT Policy',
  compliance: 'Compliance Rules', commission: 'Commission Rules', other: 'Other',
};

/**
 * One word of the search on the page, in everything a document shows: its title, number, description
 * and category, and who uploaded it - this version or an earlier one, as its history names them all.
 */
export async function regulationWordWhere(prisma: PrismaService, word: string): Promise<Prisma.RegulationWhereInput> {
  const has = { contains: word, mode: 'insensitive' as const };
  const by = (await prisma.user.findMany({ where: { name: has }, select: { id: true } })).map((u) => u.id);
  const categories = Object.keys(REG_CATEGORY_LABELS).filter((k) => REG_CATEGORY_LABELS[k].toLowerCase().includes(word.toLowerCase()));
  return {
    OR: [
      { title: has }, { docNumber: has }, { description: has },
      ...(categories.length ? [{ category: { in: categories } }] : []),
      ...(by.length ? [{ authorId: { in: by } }, { versions: { some: { authorId: { in: by } } } }] : []),
    ],
  };
}
