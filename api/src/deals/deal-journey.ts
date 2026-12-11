/**
 * The reads behind journey.rules.ts, for the board's cards and the deal window: the customer's
 * appointments, their visits, and the names of the projects those name.
 *
 * Each read is wrapped: the journey is extra information, and the board and the deal window worked
 * before it existed - a missing table (a test's fake, a fresh database) leaves the journey shorter,
 * never the page broken.
 */
import type { PrismaService } from '../prisma/prisma.service';
import { journeyOf, type Journey } from './journey.rules';

type Db = PrismaService;

export interface JourneyDeal {
  id: string;
  leadId: string | null;
  customerSource?: string | null;
  journeyStatus?: string | null;
}
export interface JourneyVisitRow {
  id: string;
  bookingId: string | null;
  leadId: string | null;
  visitAt: Date;
  meetingMode?: string | null;
  visitType?: string | null;
  visitProjectIds?: string[] | null;
  projectId?: string | null;
}

/** The visit columns the journey needs, for a caller that reads visits itself. */
export const JOURNEY_VISIT_SELECT = { meetingMode: true, visitType: true, visitProjectIds: true, projectId: true } as const;

const quiet = async <T>(read: () => Promise<T[]>): Promise<T[]> => {
  try { return (await read()) ?? []; } catch { return []; }
};

/**
 * The journey of each deal, by deal id. `visits` are the visits already read for these deals (the
 * board has them); without them they are read here.
 */
export async function loadJourneys(
  db: Db,
  deals: JourneyDeal[],
  leadTypeOf: (leadId: string) => string | null | undefined,
  now: Date,
  visits?: JourneyVisitRow[],
): Promise<Map<string, Journey>> {
  const out = new Map<string, Journey>();
  if (!deals.length) return out;
  const p = db as any;
  const dealIds = deals.map((d) => d.id);
  const leadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];
  const rows: JourneyVisitRow[] = visits ?? await quiet(() => p.officeVisit.findMany({
    where: { deletedAt: null, OR: [{ bookingId: { in: dealIds } }, ...(leadIds.length ? [{ leadId: { in: leadIds } }] : [])] },
    orderBy: { visitAt: 'desc' },
    take: 3000,
    select: { id: true, bookingId: true, leadId: true, visitAt: true, ...JOURNEY_VISIT_SELECT },
  }));
  const appts: { leadId: string | null; startTime: Date; status: string; meetingMode: string | null; projectIds: string[] | null; projectId: string | null; projectName: string | null }[] =
    leadIds.length ? await quiet(() => p.appointment.findMany({
      where: { leadId: { in: leadIds }, deletedAt: null },
      orderBy: { startTime: 'desc' },
      take: 3000,
      select: { leadId: true, startTime: true, status: true, meetingMode: true, projectIds: true, projectId: true, projectName: true },
    })) : [];

  const projectIds = [...new Set([
    ...rows.flatMap((v) => [...(v.visitProjectIds ?? []), ...(v.projectId ? [v.projectId] : [])]),
    ...appts.flatMap((a) => [...(a.projectIds ?? []), ...(a.projectId ? [a.projectId] : [])]),
  ])];
  const projects: { id: string; name: string }[] = projectIds.length
    ? await quiet(() => p.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }))
    : [];
  const projectName = new Map(projects.map((x) => [x.id, x.name]));
  const namesOf = (ids: (string | null | undefined)[]) => ids.map((id) => (id ? projectName.get(id) : undefined)).filter((n): n is string => !!n);

  for (const d of deals) {
    const seen = new Set<string>();
    const mine = rows.filter((v) => (v.bookingId === d.id || (d.leadId && v.leadId === d.leadId)) && !seen.has(v.id) && seen.add(v.id));
    const theirAppts = d.leadId ? appts.filter((a) => a.leadId === d.leadId) : [];
    out.set(d.id, journeyOf({
      online: d.customerSource === 'online' || (!!d.leadId && leadTypeOf(d.leadId) === 'online'),
      visits: mine.map((v) => ({
        at: v.visitAt, meetingMode: v.meetingMode ?? null, visitType: v.visitType ?? null,
        projects: namesOf([...(v.visitProjectIds ?? []), v.projectId]),
      })),
      appointments: theirAppts.map((a) => ({
        startTime: a.startTime, status: a.status, meetingMode: a.meetingMode,
        // the appointment's own copy of the name is kept for a project no longer in the list
        projects: [...namesOf([...(a.projectIds ?? []), a.projectId]), ...(a.projectName && !(a.projectIds?.length || a.projectId) ? [a.projectName] : [])],
      })),
      manual: d.journeyStatus ?? null,
    }, now));
  }
  return out;
}
