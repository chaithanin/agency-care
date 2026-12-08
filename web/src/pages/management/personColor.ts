/**
 * One colour for each person (owner, 2026-12-08: "every person is different color"): worked out from
 * their id, so it is the same on every page, every day and every computer, with nothing to store.
 * White text on it always reads (4.5 to 1, WCAG AA). Two people can still come out alike, so a colour
 * never stands alone: the face and the name are beside it.
 */
type Rgb = [number, number, number];

function hash(id: string): number {
  // FNV-1a, then mixed: ids made one after the other differ in their last letters only
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}

function rgb(h: number, s: number, l: number): Rgb {
  const a = s * Math.min(l, 1 - l);
  const part = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [part(0), part(8), part(4)];
}

/** How well white reads on a colour, 1 to 21. */
export function contrastWithWhite(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

const toHex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
/** Strong, dark and muted: the same hue three times over still looks like three people. */
const TONES = [[0.85, 0.46], [0.75, 0.28], [0.38, 0.42]] as const;

export function personColor(id: string | null | undefined): string {
  if (!id) return '#4B5563';
  const h = hash(id);
  const [s, light] = TONES[Math.floor(h / 360) % TONES.length];
  // yellow and green are bright at a lightness where blue is already dark: go down until white reads
  for (let l: number = light; l > 0; l -= 0.02) {
    const hex = toHex(rgb(h % 360, s, l));
    if (contrastWithWhite(hex) >= 4.5) return hex;
  }
  return '#1F2937';
}
