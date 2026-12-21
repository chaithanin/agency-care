/**
 * How the OLD request screens keep their hands off flow-2 requests (Marketing Materials requisition).
 *
 * Both flows live in `material_requests`. The old screens know six stages and one approval; a flow-2
 * request has twelve stages and two. If an old screen could open one, a manager could press the old
 * "Approve" and then "Deliver" and skip the second level, the payment check and the partial hand-over.
 * So every old reader asks here first.
 *
 * Both helpers tolerate a database where the P1 migration has not run (no `flow_version` column): the
 * answer is then "none", so the old screens behave exactly as they always did.
 */
type Raw = { $queryRaw: (q: TemplateStringsArray, ...v: unknown[]) => Promise<unknown> };

export async function flow2Ids(db: Raw): Promise<string[]> {
  try {
    const rows = (await db.$queryRaw`SELECT "id" FROM "material_requests" WHERE "flow_version" = 2`) as { id: string }[];
    return rows.map((r) => r.id);
  } catch {
    return [];
  }
}

export async function isFlow2(db: Raw, id: string): Promise<boolean> {
  try {
    const rows = (await db.$queryRaw`SELECT 1 AS "x" FROM "material_requests" WHERE "id" = ${id} AND "flow_version" = 2`) as unknown[];
    return rows.length > 0;
  } catch {
    return false;
  }
}
