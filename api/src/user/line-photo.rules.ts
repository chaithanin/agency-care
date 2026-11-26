/**
 * Whose profile picture does not show, and what fixes it (owner, 2026-11-26: "make a button that
 * lists the people whose photo is broken").
 *
 * A LINE picture address stops working when its owner changes their LINE photo. "Fetch photos from
 * LINE" can replace it only when LINE shares the person's profile with the Agency Care LINE account,
 * which it does only for people who are its friends. Before this list, the button said "9 no photo
 * / not a bot friend" and nobody could tell who the nine were.
 */

export const isLinePhoto = (url: string | null | undefined): boolean =>
  !!url && (url.includes('line-scdn') || url.includes('line.me'));

export type PhotoState = 'none' | 'custom' | 'line_ok' | 'line_dead' | 'line_unknown';

export type PhotoProblem = 'fetch_fixes_it' | 'not_a_friend' | 'not_linked';

export const PROBLEM_TEXT: Record<PhotoProblem, string> = {
  fetch_fixes_it: 'LINE has a current picture for them. Press "Fetch photos from LINE".',
  not_a_friend: 'LINE does not share their profile: they are not a friend of the Agency Care LINE account, or blocked it. Ask them to add it, then tap Link LINE on their profile.',
  not_linked: 'Not linked to LINE. Ask them to tap Link LINE on their profile.',
};

/** The state of a stored picture. A photo someone uploaded is never checked or replaced here. */
export function photoState(url: string | null | undefined, alive: boolean | null): PhotoState {
  if (!url) return 'none';
  if (!isLinePhoto(url)) return 'custom';
  if (alive === null) return 'line_unknown';
  return alive ? 'line_ok' : 'line_dead';
}

/**
 * The problem, or null when the picture shows (or could not be checked — an unreachable LINE CDN
 * must not put every name on the list).
 */
export function photoProblem(state: PhotoState, linked: boolean, lineSharesPicture: boolean | null): PhotoProblem | null {
  if (state === 'custom' || state === 'line_ok' || state === 'line_unknown') return null;
  if (!linked) return 'not_linked';
  return lineSharesPicture ? 'fetch_fixes_it' : 'not_a_friend';
}

/** Does the address still serve a picture? null when it could not be told. */
export async function photoAlive(url: string, fetcher: typeof fetch = fetch): Promise<boolean | null> {
  try {
    const r = await fetcher(url, { method: 'HEAD', signal: AbortSignal.timeout(6000) });
    if (r.status === 405) {
      const g = await fetcher(url, { signal: AbortSignal.timeout(6000) });
      return g.ok;
    }
    return r.ok;
  } catch {
    return null;
  }
}
