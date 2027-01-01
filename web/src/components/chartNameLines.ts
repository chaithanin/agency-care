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

/**
 * How many lines fit in `room` (a bar's row, or the height under a column), at least one and at most
 * `max`. Every chart in the system (owner, 2026-12-30: "Fix the overlapping names in the other charts
 * too") has its own row height, so the number is worked out, not fixed: two where they fit, else one.
 */
export function linesThatFit(room: number, fontSize: number, max = NAME_MAX_LINES): number {
  if (!(room > 0) || !(fontSize > 0)) return max;
  return Math.max(1, Math.min(max, Math.floor(room / (fontSize * NAME_LINE_HEIGHT))));
}

/** Room kept free on each side of a column's name, so two never touch. */
export const BAND_GAP = 6;

const sinOf = (deg: number) => Math.abs(Math.sin((deg * Math.PI) / 180));

/**
 * A name under a column: straight and centred in its column, or tilted, one line as long as the room
 * under the axis allows - whichever leaves the name more room. Tilted names lie parallel, and they
 * clear each other only when the columns are far enough apart for the tilt (`band · sin(angle)` at
 * least a line): names tilted 15-18° on narrow columns, as three charts had, still ran into the next
 * one, so a tilt that shallow is made steeper (45°, or upright on the narrowest columns).
 * `angle` is the chart's own tilt, if it has one (its axis height was set for it); `left`, how far the
 * column is from the chart's left edge - a tilted name runs leftwards and must not run off the chart.
 */
export function bottomLayout(band: number, axisHeight: number, fontSize: number, angle = 0, left = Infinity):
  { angle: number; room: number; lines: number } {
  const lh = fontSize * NAME_LINE_HEIGHT;
  const straight = { angle: 0, room: Math.max(12, band - BAND_GAP), lines: linesThatFit(axisHeight - 8, fontSize) };
  const cos = (a: number) => Math.abs(Math.cos((a * Math.PI) / 180));
  const tilted = (a: number) => {
    const under = Math.max(24, (axisHeight - 10) / sinOf(a));
    const edge = cos(a) > 0.01 && left > 0 ? (left - 2) / cos(a) : Infinity;
    return { angle: a, room: Math.max(24, Math.min(under, edge)), lines: 1 };
  };
  if (!(band > 0)) return angle ? tilted(angle) : straight;
  const clear = (a: number) => band * sinOf(a) >= lh + 2;
  if (!angle) {
    const t = tilted(-45);
    return clear(-45) && t.room > straight.room * straight.lines ? t : straight;
  }
  if (clear(angle)) return tilted(angle);
  return clear(-45) ? tilted(-45) : tilted(-90);
}

/** Where each line's baseline sits from the bar's middle, so the lines are centred on the bar. */
export function lineOffsets(count: number, fontSize: number): number[] {
  const lh = fontSize * NAME_LINE_HEIGHT;
  // 0.35em puts a single line's middle on the bar's middle (as recharts' own dy="0.355em")
  const first = 0.35 * fontSize - ((count - 1) * lh) / 2;
  return Array.from({ length: count }, (_, i) => first + i * lh);
}
