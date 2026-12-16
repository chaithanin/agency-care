/**
 * What to say in place of a photo that did not load (2026-12-16).
 *
 * A 404 means the file itself is gone and a 403 that this person may not see it: trying again helps
 * with neither. Anything else (no connection, a server error) says only that it did not load.
 * `short` fits a 56px tile; `full` is for the viewer and the tooltip.
 */
export interface PhotoFailure { gone: boolean; short: string; full: string }

export function photoFailure(error: unknown): PhotoFailure {
  const status = (error as { response?: { status?: number } } | null | undefined)?.response?.status;
  if (status === 404) return { gone: true, short: 'File not found', full: 'This photo is no longer in the system. Upload it again if you still have it.' };
  if (status === 403) return { gone: false, short: 'No access', full: 'You do not have access to this photo.' };
  return { gone: false, short: 'Not loaded', full: 'This photo could not be loaded. Please try again.' };
}
