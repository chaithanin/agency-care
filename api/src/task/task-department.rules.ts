import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * The department a task is for (owner, 2026-12-15, #30: "a filter by department"). The departments
 * are the list of People → Master (`Department`); nothing here makes a second one.
 *
 *   made     a task is given the department chosen for it, or else its lead person's department when
 *            they have one (`departmentForNewTask`). Code that makes tasks on its own does not have to
 *            say: a task with none is still found by the filter, below.
 *   found    by its own department; a task with none - every task made before 15 December, and those
 *            other modules make - by its lead person's department. Read, never written back.
 */

/** Tasks of one department, as a `where`: its own, or - when it has none - its lead person's. */
export function departmentWhere(departmentId: string): Prisma.TaskWhereInput {
  return { OR: [{ departmentId }, { departmentId: null, assignedTo: { departmentId } }] };
}

type Reader = {
  department: { findUnique(a: { where: { id: string }; select: { id: true } }): Promise<{ id: string } | null> };
  employee: { findUnique(a: { where: { id: string }; select: { departmentId: true } }): Promise<{ departmentId: string | null } | null> };
};

/**
 * The department a new task is made with. One chosen must be on the list; none chosen is the lead
 * person's, or none. Never refuses a task for want of a department.
 */
export async function departmentForNewTask(db: Reader, leadEmployeeId: string, chosen?: string | null): Promise<string | null> {
  const id = typeof chosen === 'string' ? chosen.trim() : '';
  if (id) {
    const d = await db.department.findUnique({ where: { id }, select: { id: true } });
    if (!d) throw new BadRequestException('That department is not on the list (People → Master)');
    return d.id;
  }
  if (!leadEmployeeId) return null;
  // a lookup that fails leaves the task without one rather than refusing it
  const lead = await Promise.resolve()
    .then(() => db.employee.findUnique({ where: { id: leadEmployeeId }, select: { departmentId: true } }))
    .catch(() => null);
  return lead?.departmentId ?? null;
}
