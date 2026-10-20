export type StaffRef = { id: string; name: string; code: string };

/**
 * Keep people a report already names, even when the roster no longer offers them (2026-10-11).
 *
 * The attendee picker on a visit report used the admin-only `GET /employees`, so everyone who was
 * not an admin or closer was refused it. `GET /employees/options` answers for any signed-in user,
 * but it excludes resigned and disabled staff — and that list is the Autocomplete's `value` as
 * well as its `options`. An attendee who has since left would therefore vanish from the field, and
 * the next save would write the remaining selection back, quietly deleting them from the report.
 *
 * So the roster is seeded from the attendees the report already carries (the plan embeds each
 * one's id, name and code) and the fetched list is merged on top. A recorded attendee is always
 * selectable; the fetch only ever adds. This also closes the same hazard in today's code, where a
 * failed fetch emptied the list outright.
 *
 * Ordered by `code` to match `GET /employees/options`, so the dropdown reads the same either way.
 */
export function mergeRoster(recorded: StaffRef[], fetched: StaffRef[]): StaffRef[] {
  const byId = new Map<string, StaffRef>();
  // Fetched first, so a renamed person shows their CURRENT name rather than the one stored on the
  // report; the recorded entry is only a fallback for somebody the roster has dropped.
  for (const p of recorded) if (p && p.id) byId.set(p.id, p);
  for (const p of fetched) if (p && p.id) byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => String(a.code ?? '').localeCompare(String(b.code ?? '')));
}

/** The attendees a plan already records, as roster entries. Ignores rows with no employee. */
export function recordedAttendees(
  attendees: { employee?: StaffRef | null }[] | null | undefined,
): StaffRef[] {
  return (attendees ?? [])
    .map((a) => a?.employee)
    .filter((e): e is StaffRef => !!e && !!e.id);
}
