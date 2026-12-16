/**
 * The month a new assignment plan is for: next month, as YYYY-MM.
 *
 * Owner, 2026-12-15: in December the "Generate New AI Plan" dialog offered "2026-13" - the month was
 * built as getMonth() + 2 with no roll into the next year, and the check accepted month 13.
 */
export function nextPlanMonth(now: Date = new Date()): string {
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
}

/** YYYY-MM with a real month, 01 to 12. */
export function isPlanMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value.trim());
}
