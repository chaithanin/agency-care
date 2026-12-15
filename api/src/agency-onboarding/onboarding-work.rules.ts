import { ONBOARDING_PHASES, type MandatoryItem, type MandatorySummary } from './onboarding-catalogue';

/**
 * An onboarding as work in its seller's hands (owner, 2026-12-10) - pure rules, no Prisma.
 *
 *   the plan task     every onboarding is ONE task of its seller ("Complete the onboarding plan"), kept
 *                     in step as items are done and closed when the onboarding is completed. Its seven
 *                     checklist lines are the seven phases, so the task page reads like the stepper.
 *   a question        a line written in the onboarding's chat by anybody but its seller becomes a task
 *                     of the seller ("every message automatically becomes a task for them"), pending
 *                     until they reply in the chat and mark it answered. One open question task at a
 *                     time: a second line while the first is unanswered is added to it, not a second task.
 *   who assigned it   the person who put the seller on it, from the records that already say so.
 *
 * The plan task is linked by the generic pair (`sourceType` / `sourceId`, unique together), so an
 * onboarding has at most one. A question task is a task made from a chat line (`record_message`), so
 * the task page shows the onboarding's chat, as any task made from a line does.
 */

/** The plan task's source type. Its id is the agency's: an onboarding is addressed by agency id everywhere. */
export const ONBOARDING_PLAN_SOURCE = 'agency_onboarding';

/** The tag of the plan task and of a question task: on the Management board, and an E on the matrix. */
export const ONBOARDING_TASK_TAG = 'onboarding';

const OPEN = (status?: string | null) => !!status && status !== 'done' && status !== 'cancelled';
export const isOpenTask = OPEN;

export const planTaskTitle = (agencyName: string) => `Complete the onboarding plan: ${agencyName}`;

/** One line per phase, ticked once every mandatory item of it is done. Phase 7 has none: ticked on completion. */
export function planChecklist(items: MandatoryItem[], completed: boolean): { text: string; done: boolean }[] {
  return ONBOARDING_PHASES.map((p) => {
    const req = items.filter((i) => i.required && i.phase === p.no);
    const done = req.filter((i) => i.done).length;
    return {
      text: `Phase ${p.no} · ${p.name}${req.length ? ` (${done}/${req.length})` : ''}`,
      done: completed || (req.length > 0 && done === req.length),
    };
  });
}

export function planDescription(summary: MandatorySummary, phase: number): string {
  const name = ONBOARDING_PHASES.find((p) => p.no === phase)?.name ?? '';
  const next = summary.outstanding[0]?.label ?? 'All mandatory items are done: ask a manager to complete the onboarding';
  return [
    `Phase ${phase} of 7: ${name}`,
    `${summary.done} / ${summary.total} mandatory items done · ${summary.outstanding.length} outstanding`,
    `Next: ${next}`,
    'Work through it on the Onboarding page. This task closes by itself when the onboarding is completed.',
  ].join('\n');
}

/** Lead first, each once, at most twenty: the seller, then whoever else takes part. */
export function planPeople(sellerId: string, participantIds: string[]): string[] {
  return [...new Set([sellerId, ...participantIds.filter(Boolean)])].slice(0, 20);
}

export type PlanStep = 'none' | 'create' | 'update' | 'close';

/**
 * What to do with the plan task of an onboarding.
 *
 *   completed            close it if it is open; a finished onboarding is not work any more
 *   no seller            nothing: there is nobody to give it to (an open one stays where it is)
 *   no task yet          create it
 *   an open task         update it (the caller writes only what changed)
 *   a closed task        nothing: it is not opened twice
 */
export function planStep(
  onboarding: { employeeId?: string | null; completedAt?: Date | string | null },
  task: { status?: string | null } | null | undefined,
): PlanStep {
  if (onboarding.completedAt) return task && OPEN(task.status) ? 'close' : 'none';
  if (!onboarding.employeeId) return 'none';
  if (!task) return 'create';
  return OPEN(task.status) ? 'update' : 'none';
}

// ── questions in the chat ─────────────────────────────────────────────────────

export const questionTitle = (agencyName: string) => `Answer in the onboarding chat: ${agencyName}`;

export const questionDescription = (who: string, text: string) =>
  `${who} wrote: "${text}"\nReply in the onboarding chat, then mark it answered.`;

/** Does a line by this person ask the seller something? Anybody's but the seller's own. */
export const asksSeller = (authorId: string, sellerUserId: string | null | undefined) => !!sellerUserId && authorId !== sellerUserId;

/**
 * Has the seller replied to everything said to them? Their newest line must be newer than the newest
 * line by anybody else. Lines in any order; reminders count as somebody else's.
 */
export function hasReplied(lines: { authorId: string; createdAt: Date | string }[], sellerUserId: string): boolean {
  const at = (l: { createdAt: Date | string }) => new Date(l.createdAt).getTime();
  const mine = lines.filter((l) => l.authorId === sellerUserId).map(at);
  if (!mine.length) return false;
  const others = lines.filter((l) => l.authorId !== sellerUserId).map(at);
  return !others.length || Math.max(...mine) > Math.max(...others);
}

// ── who assigned the seller ───────────────────────────────────────────────────

export interface AssignRow {
  userId: string | null;
  createdAt: Date | string;
  /** The onboarding's own event (`agency_onboarding`) or the agency's assignment (`agency`). */
  entity: string;
  metadata: unknown;
}

export interface AssignedBy { userId: string; via: 'onboarding' | 'assignment' | 'started' }

/**
 * Who put the seller on this onboarding, from what is already recorded (no column says it):
 *
 *   1. the newest "Assigned Seller" event of the onboarding written by a person - the Onboarding page's
 *      Assign, or the system acting for whoever triggered it;
 *   2. else the newest assignment of the agency to that same seller (Assign Agencies, a bulk upload,
 *      Auto Assign, a transfer) - the person who gave the seller the agency gave them its onboarding;
 *   3. else whoever started the onboarding.
 *
 * Null when none of them names a person (an onboarding the system opened by itself, with no one behind it).
 */
export function assignedByOf(
  onboarding: { employeeId?: string | null; createdById?: string | null },
  rows: AssignRow[],
): AssignedBy | null {
  if (!onboarding.employeeId) return null;
  const newest = [...rows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const meta = (r: AssignRow) => (r.metadata ?? {}) as Record<string, unknown>;
  const own = newest.find((r) => r.userId && r.entity === 'agency_onboarding' && meta(r).kind === 'assigned'
    && String(meta(r).field ?? '').startsWith('Assigned Seller'));
  if (own) return { userId: own.userId!, via: 'onboarding' };
  const given = newest.find((r) => r.userId && r.entity === 'agency' && meta(r).employeeId === onboarding.employeeId);
  if (given) return { userId: given.userId!, via: 'assignment' };
  return onboarding.createdById ? { userId: onboarding.createdById, via: 'started' } : null;
}

/**
 * Employee ids written into "Assigned Seller" events instead of a name.
 *
 * The automatic start logged the new seller's employee id (owner, 2026-12-15: the Onboarding page
 * showed "Assigned Seller: cmuslhka20070qy2so63wi5e8"). It now logs the name; the rows already
 * saved are named when read, with these ids.
 */
const RECORD_ID = /^c[a-z0-9]{20,30}$/;
export function sellerIdsIn(metadata: unknown): string[] {
  const m = (metadata ?? {}) as Record<string, unknown>;
  if (!String(m.field ?? '').startsWith('Assigned Seller')) return [];
  return [m.before, m.after].filter((v): v is string => typeof v === 'string' && RECORD_ID.test(v));
}

/** The same metadata with any such id replaced by the person's name. An unknown id stays as it is. */
export function withSellerNames(metadata: unknown, nameOf: (id: string) => string | null | undefined): unknown {
  if (!sellerIdsIn(metadata).length) return metadata;
  const m = { ...(metadata as Record<string, unknown>) };
  for (const k of ['before', 'after'] as const) {
    const v = m[k];
    if (typeof v === 'string' && RECORD_ID.test(v)) m[k] = nameOf(v) ?? v;
  }
  return m;
}

/** The last thing that happened on an onboarding, in words: "Checklist · LINE group created: Done". */
export function eventText(metadata: unknown): string {
  const m = (metadata ?? {}) as Record<string, unknown>;
  const field = String(m.field ?? '').trim();
  const after = m.after === null || m.after === undefined ? '' : String(m.after).trim();
  const kind = String(m.kind ?? '');
  if (!field) return kind === 'started' ? 'Onboarding started' : String(m.note ?? 'Updated');
  return after ? `${field}: ${after}` : field;
}

// ── on the seller's Agency Matrix (owner, 2026-12-10) ─────────────────────────

/**
 * Is this onboarding event an item being done? A document uploaded or verified, a checklist item ticked
 * (not unticked), the bank or agreement verified, the onboarding completed. A change of seller, a chat
 * message or a form saved is not.
 */
export function isDoneEvent(metadata: unknown): boolean {
  const m = (metadata ?? {}) as Record<string, unknown>;
  const kind = String(m.kind ?? '');
  if (kind === 'uploaded' || kind === 'verified' || kind === 'completed') return true;
  return kind === 'changed' && String(m.field ?? '').startsWith('Checklist') && m.after === 'Done';
}

export interface MatrixOnboardingCell {
  agencyId: string;
  /** YYYY-MM-DD, a Bangkok day. */
  date: string;
  /** Items done that day, and what they were, with who did them. */
  done: number;
  items: string[];
  /** The open onboarding, as part of today's plan of its seller. */
  planned: boolean;
}

/**
 * The onboarding marks of a seller's matrix: on each day of the window, the items done that day on each
 * of their onboardings; and today, every onboarding still open, as planned work.
 */
export function matrixCells(
  events: { entityId: string | null; createdAt: Date; metadata: unknown; who?: string | null }[],
  onboardings: { agencyId: string; completedAt?: Date | string | null }[],
  days: string[],
  today: string,
  dayOf: (at: Date) => string,
): MatrixOnboardingCell[] {
  const inWindow = new Set(days);
  const cells = new Map<string, MatrixOnboardingCell>();
  const cell = (agencyId: string, date: string) => {
    const k = `${agencyId}|${date}`;
    let c = cells.get(k);
    if (!c) cells.set(k, (c = { agencyId, date, done: 0, items: [], planned: false }));
    return c;
  };
  const known = new Set(onboardings.map((o) => o.agencyId));
  for (const e of events) {
    if (!e.entityId || !known.has(e.entityId) || !isDoneEvent(e.metadata)) continue;
    const date = dayOf(e.createdAt);
    if (!inWindow.has(date)) continue;
    const c = cell(e.entityId, date);
    c.done++;
    if (c.items.length < 8) c.items.push(`${eventText(e.metadata)}${e.who ? ` (${e.who})` : ''}`);
  }
  if (inWindow.has(today)) for (const o of onboardings) if (!o.completedAt) cell(o.agencyId, today).planned = true;
  return [...cells.values()].sort((a, b) => (a.date === b.date ? a.agencyId.localeCompare(b.agencyId) : a.date.localeCompare(b.date)));
}
