/**
 * Training stages (owner, 2026-12-15, #30: "training stages") - pure rules, no Prisma.
 *
 * A course is learned in steps, in order, and each person goes through them. A step is not started
 * (no row), in progress, or done. Who marks it: whoever owns the course content (training.rules.ts
 * `canOwnContent` - a manager, or a position above Sales and Closer), the same people who assign the
 * course and read who passed it. A learner reads their own.
 */
export const STAGE_STATUSES = ['not_started', 'in_progress', 'done'] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];
export const STAGE_STATUS_LABEL: Record<StageStatus, string> = { not_started: 'Not started', in_progress: 'In progress', done: 'Done' };

export const STAGE_TITLE_MAX = 200;
export const STAGE_DESCRIPTION_MAX = 2000;
export const STAGES_PER_COURSE_MAX = 30;

export function isStageStatus(v: unknown): v is StageStatus {
  return typeof v === 'string' && (STAGE_STATUSES as readonly string[]).includes(v);
}

/** Why a stage's title cannot be saved, or null. */
export function stageTitleProblem(title: unknown): string | null {
  const t = typeof title === 'string' ? title.trim() : '';
  if (!t) return 'Give the stage a name';
  if (t.length > STAGE_TITLE_MAX) return `A stage name is at most ${STAGE_TITLE_MAX} characters`;
  return null;
}

export interface StageRef { id: string; title: string; sortOrder: number }
export interface StageMark { stageId: string; status: string; completedAt?: Date | string | null }

/**
 * Where one person stands on a course: how many of its stages are done, and the stage they are on -
 * the first one in order that is not done (null when every stage is done, or the course has none).
 * Only the course's current stages count: a stage taken off keeps its row, and is not counted.
 */
export function standing(stages: StageRef[], marks: StageMark[]): { done: number; total: number; current: StageRef | null; finished: boolean } {
  const ordered = [...stages].sort((a, b) => a.sortOrder - b.sortOrder);
  const status = new Map(marks.map((m) => [m.stageId, m.status]));
  const done = ordered.filter((s) => status.get(s.id) === 'done').length;
  const current = ordered.find((s) => status.get(s.id) !== 'done') ?? null;
  return { done, total: ordered.length, current, finished: ordered.length > 0 && done === ordered.length };
}

