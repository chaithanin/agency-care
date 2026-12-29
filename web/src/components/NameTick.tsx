import { NAME_MAX_LINES, lineOffsets, nameLines, shortCompanyName, type Measure } from './chartNameLines';

/**
 * A name beside a chart's bars (a category axis on the left): at most two lines in its column, the
 * rest cut with "…", the full name on hover - so a long name no longer runs into the next bar's
 * (chartNameLines.ts says why it did).
 *
 *   <YAxis type="category" dataKey="name" width={W} tick={(p) => <NameTick {...p} maxWidth={W - 10} fontSize={11} fill={...} />} />
 */
export interface NameTickProps {
  // recharts hands the position as a number, typed as possibly a string
  x?: number | string;
  y?: number | string;
  payload?: { value?: unknown };
  /** The room the name has: the axis width less the tick mark. */
  maxWidth: number;
  fontSize?: number;
  fill: string;
  /** Leave the company's legal ending off ("Co., Ltd."); the hover keeps the full name. */
  shorten?: boolean;
  /** The font the axis is drawn in, for measuring. */
  fontFamily?: string;
}

let ctx: CanvasRenderingContext2D | null | undefined;
/** Widths as the browser draws them; an estimate where there is no canvas (tests). */
export function measureWith(fontSize: number, fontFamily?: string): Measure {
  if (ctx === undefined) {
    try { ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null; } catch { ctx = null; }
  }
  const family = fontFamily || (typeof document !== 'undefined' ? getComputedStyle(document.body).fontFamily : '') || 'sans-serif';
  if (!ctx) return (s) => s.length * fontSize * 0.58;
  const c = ctx;
  return (s) => { c.font = `${fontSize}px ${family}`; return c.measureText(s).width; };
}

export default function NameTick({ x: xAt = 0, y: yAt = 0, payload, maxWidth, fontSize = 11, fill, shorten = true, fontFamily }: NameTickProps) {
  const x = Number(xAt) || 0;
  const y = Number(yAt) || 0;
  const full = String(payload?.value ?? '');
  const lines = nameLines(shorten ? shortCompanyName(full) : full, maxWidth, measureWith(fontSize, fontFamily), NAME_MAX_LINES);
  const at = lineOffsets(lines.length, fontSize);
  return (
    <g>
      <title>{full}</title>
      <text x={x} y={y} textAnchor="end" fontSize={fontSize} fill={fill}>
        {lines.map((l, i) => <tspan key={i} x={x} y={y + at[i]}>{l}</tspan>)}
      </text>
    </g>
  );
}
