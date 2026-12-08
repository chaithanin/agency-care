/**
 * Finding people by what a page shows of them: name, nickname, staff code, position.
 *
 * The search boxes look for every word typed in every text of a row (written-report.ts `searchWords`),
 * and a row names people by id. So a word is first looked up among the staff, and the ids found go
 * into the query. Inactive people are in it: the work they did is still listed under their name.
 */
import type { PrismaService } from '../prisma/prisma.service';

export interface StaffEntry {
  /** The employee, or null for a login that has no staff record (an admin). */
  employeeId: string | null;
  userId: string | null;
  name: string;
  nickname: string | null;
  code: string | null;
  position: string | null;
  photoUrl: string | null;
  isActive: boolean;
}

/** 'agency_support_manager' as 'Agency Support Manager'. */
export const positionLabel = (p?: string | null) =>
  (p ? p.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : null);

export async function staffDirectory(prisma: PrismaService): Promise<StaffEntry[]> {
  const [employees, users] = await Promise.all([
    prisma.employee.findMany({
      select: {
        id: true, userId: true, name: true, nickname: true, code: true, position: true, photoUrl: true, isActive: true,
        jobPosition: { select: { name: true } }, user: { select: { photoUrl: true } },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.user.findMany({ select: { id: true, name: true, photoUrl: true } }),
  ]);
  const hasRecord = new Set(employees.map((e) => e.userId).filter(Boolean));
  return [
    ...employees.map((e) => ({
      employeeId: e.id, userId: e.userId ?? null, name: e.name, nickname: e.nickname ?? null, code: e.code ?? null,
      position: e.jobPosition?.name ?? positionLabel(e.position), photoUrl: e.photoUrl || e.user?.photoUrl || null, isActive: e.isActive,
    })),
    ...users.filter((u) => !hasRecord.has(u.id)).map((u) => ({
      employeeId: null, userId: u.id, name: u.name, nickname: null, code: null, position: null, photoUrl: u.photoUrl ?? null, isActive: true,
    })),
  ];
}

const textOf = (p: StaffEntry) => [p.name, p.nickname, p.code, p.position].filter(Boolean).join(' ').toLowerCase();

/** The people one word fits, by both of their ids. */
export function staffMatching(staff: StaffEntry[], word: string): { employeeIds: string[]; userIds: string[] } {
  const hit = staff.filter((p) => textOf(p).includes(word.toLowerCase()));
  return {
    employeeIds: hit.map((p) => p.employeeId).filter(Boolean) as string[],
    userIds: hit.map((p) => p.userId).filter(Boolean) as string[],
  };
}

/** The people every word fits. */
export const staffFound = (staff: StaffEntry[], words: string[]) =>
  staff.filter((p) => words.every((w) => textOf(p).includes(w.toLowerCase())));
