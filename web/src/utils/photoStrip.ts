/**
 * Rules for the photo strip that appears on activity rows.
 *
 * Small, but all three of these were wrong on screen at some point: the feed printed
 * "1 photos", it would have shown an empty tile for a half-finished upload, and a strip
 * of nine thumbnails buried the text of the row it belonged to.
 */

/** How many thumbnails a row shows before the rest become a "+N" tile. */
export const STRIP_LIMIT = 4;

/** "1 photo", "2 photos" — never "1 photos". */
export function photoCountLabel(n: number): string {
  if (!n || n < 0) return 'No photos';
  return `${n} ${n === 1 ? 'photo' : 'photos'}`;
}

export interface Strip {
  shown: string[];
  /** How many more exist beyond the thumbnails, for the "+N" tile. 0 means none. */
  more: number;
  total: number;
}

/** Keep the usable urls, drop blanks and duplicates, and cap what a row displays. */
export function photoStrip(urls: unknown, limit = STRIP_LIMIT): Strip {
  const clean: string[] = [];
  if (Array.isArray(urls)) {
    for (const u of urls) {
      if (typeof u !== 'string') continue;
      const t = u.trim();
      if (!t || clean.includes(t)) continue;
      clean.push(t);
    }
  }
  const shown = clean.slice(0, Math.max(limit, 0));
  return { shown, more: clean.length - shown.length, total: clean.length };
}
