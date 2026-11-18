/**
 * The staff photo directory's shape, and how one face is picked from it. Pure - no request - so a
 * test can run it (the hook that fetches the directory is web/src/hooks/useStaffPhotos.ts).
 */

export interface StaffPhotos {
  byEmployee: Record<string, string>;
  byUser: Record<string, string>;
  /**
   * By name, for a screen that has a staff name and no id (2026-11-18). The server puts a name here
   * only when ONE person answers to it, so two people with the same name show initials rather than
   * each other's face. Keyed by `staffNameKey`.
   */
  byName: Record<string, string>;
}

/** The server's rule for keying a name (api/src/report/report.service.ts `staffNameKey`). */
export function staffNameKey(name: string | null | undefined): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * The face for one person: by the id the screen carries, and by name only when it carries none.
 * An id that is given and has no photo does NOT fall through to the name - the id says who it is,
 * and that person has no photo; a namesake's face would be a wrong face.
 */
export function staffPhotoFor(
  photos: StaffPhotos,
  who: { employeeId?: string | null; userId?: string | null; name?: string | null },
): string | undefined {
  if (who.employeeId) return photos.byEmployee[who.employeeId];
  if (who.userId) return photos.byUser[who.userId];
  return photos.byName[staffNameKey(who.name)] || undefined;
}

