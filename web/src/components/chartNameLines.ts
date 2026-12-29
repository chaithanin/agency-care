/**
 * The names beside a chart's bars, fitted to the room they have (owner, 2026-12-30, three phone
 * screenshots of the Agency Report boxes with the name column boxed: "Please fix interface view the
 * text is overlap each other's lines").
 *
 * Why they overlapped: recharts wraps a name at every space to the axis width and draws every line it
 * makes, centred on the bar. A long agency name made 3 or 4 lines in a row with room for 2, so it ran
 * into the names above and below; a word wider than the column ran out of it sideways.
 *
 * So a name gets at most two lines, each no wider than the column, and what does not fit ends in "…".
 * The full name is on hover and in the bar's own popup. Agencies are companies, so the words every one
 * of them carries ("Co., Ltd.", "L.L.C.", "บริษัท … จำกัด") are left off the axis first; that is what
 * leaves room for the part that tells them apart. Pure, so it can be tested without a browser.
 */

/** The width of a string, in the same units as the room it has. */
export type Measure = (text: string) => number;

/** At most this many lines a name: two fit in a bar's row. */
export const NAME_MAX_LINES = 2;
/** Line height, as a share of the font size. */
export const NAME_LINE_HEIGHT = 1.15;

// the legal ending every company carries, at the end of the name; taken off one at a time
const SUFFIXES: RegExp[] = [
  /[\s,.]*\(?\s*public\s+company\s+limited\s*\)?$/i,
  /[\s,.]*\bcompany\s+limited$/i,
  /[\s,.]*\bco\s*[.,]*\s*,?\s*(ltd|limited)\b\.?$/i,
  /[\s,.]*\b(ltd|limited|l\.?\s?l\.?\s?c|inc|corp|corporation|pcl|plc)\b\.?$/i,
  /[\s,.]*\bco\b\.?$/i,
  /\s*จำกัด\s*(\(\s*มหาชน\s*\))?$/,
];
const PREFIXES: RegExp[] = [/^บริษัท\s*/];

/** "All Thai Luxury Co.,Ltd" → "All Thai Luxury"; a name that would be left with nothing is kept as it is. */
export function shortCompanyName(name: string): string {
  let s = name.replace(/\s+/g, ' ').trim();
  const full = s;
  for (const p of PREFIXES) s = s.replace(p, '');
  for (let again = true; again;) {
    again = false;
    for (const r of SUFFIXES) {
      const next = s.replace(r, '').trim();
      if (next !== s) { s = next; again = true; }
    }
  }
  s = s.replace(/[\s,./&-]+$/, '').trim();
  return s.length >= 2 ? s : full;
}

/** The longest start of `word` that fits; at least one character, so it always moves on. */
function fittingStart(word: string, maxWidth: number, measure: Measure): number {
  let n = word.length;
  while (n > 1 && measure(word.slice(0, n)) > maxWidth) n -= 1;
  return n;
}

/**
 * The name in lines no wider than `maxWidth`, at most `maxLines`; the last one ends in "…" when the
 * name went on. Words are kept whole where they fit; a word wider than the room is broken.
 */
export function nameLines(text: string, maxWidth: number, measure: Measure, maxLines = NAME_MAX_LINES): string[] {
  const words = String(text ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let cur = '';
  for (let word of words) {
    const joined = cur ? `${cur} ${word}` : word;
    if (measure(joined) <= maxWidth) { cur = joined; continue; }
    if (cur) { lines.push(cur); cur = ''; }
    while (measure(word) > maxWidth) {
      const n = fittingStart(word, maxWidth, measure);
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    cur = word;
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return lines;

  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last.length > 1 && measure(`${last.trimEnd()}…`) > maxWidth) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.trimEnd().replace(/[\s,./&-]+$/, '')}…`;
  return kept;
}

/** Where each line's baseline sits from the bar's middle, so the lines are centred on the bar. */
export function lineOffsets(count: number, fontSize: number): number[] {
  const lh = fontSize * NAME_LINE_HEIGHT;
  // 0.35em puts a single line's middle on the bar's middle (as recharts' own dy="0.355em")
  const first = 0.35 * fontSize - ((count - 1) * lh) / 2;
  return Array.from({ length: count }, (_, i) => first + i * lh);
}
