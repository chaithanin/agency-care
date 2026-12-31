import { NAME_LINE_HEIGHT, bottomLayout, lineOffsets, linesThatFit, nameLines, shortCompanyName, type Measure } from './chartNameLines';

/**
 * A chart's name label that keeps to its own row or column (chartNameLines.ts says why the chart's own
 * labels did not): beside a bar (`side="left"`, a category axis on the left) or under a column
 * (`side="bottom"`). It reads the axis size and the number of names recharts hands every tick, works
 * out how many lines fit, cuts the rest with "…" and keeps the full name on hover.
 *
 *   <YAxis type="category" dataKey="name" width={150} tick={(t) => <NameTick {...t} fontSize={11} />} />
 *   <XAxis dataKey="name" interval={0} height={40} tick={(t) => <NameTick {...t} side="bottom" fontSize={11} />} />
 */
export interface NameTickProps {
  // what recharts hands a tick: its position (typed as possibly a string), the axis size, the names on it
  x?: number | string;
  y?: number | string;
  payload?: { value?: unknown };
  index?: number;
  width?: number | string;
  height?: number | string;
  visibleTicksCount?: number;
  angle?: number;
  tickFormatter?: (value: never, index: number) => unknown;
  /** Beside a bar (default) or under a column. */
  side?: 'left' | 'bottom';
  /** The room a name beside a bar has; default the axis width less the tick mark. */
  maxWidth?: number;
  fontSize?: number;
  /** Default: the colour recharts gives its own ticks. */
  fill?: string;
  /** Leave a company's legal ending off ("Co., Ltd.") - for lists of agencies only; the hover keeps it. */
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

const numberOr = (v: unknown, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

export default function NameTick(p: NameTickProps) {
  const { payload, index = 0, visibleTicksCount, tickFormatter, side = 'left', fontSize = 11, fill = '#666', shorten = false, fontFamily } = p;
  const x = numberOr(p.x, 0);
  const y = numberOr(p.y, 0);
  const full = String(payload?.value ?? '');
  let shown = full;
  if (tickFormatter) { const f = tickFormatter(payload?.value as never, index); if (f != null && f !== '') shown = String(f); }
  if (shorten) shown = shortCompanyName(shown);
  const measure = measureWith(fontSize, fontFamily);
  const count = Math.max(1, numberOr(visibleTicksCount, 1));
  const axisW = numberOr(p.width, 0);
  const axisH = numberOr(p.height, 0);

  if (side === 'bottom') {
    const lay = bottomLayout(axisW / count, axisH, fontSize, numberOr(p.angle, 0), x);
    const lines = nameLines(shown, lay.room, measure, lay.lines);
    const lh = fontSize * NAME_LINE_HEIGHT;
    return (
      <g>
        <title>{full}</title>
        {lay.angle
          ? <text x={x} y={y} dy={fontSize * 0.71} textAnchor="end" fontSize={fontSize} fill={fill} transform={`rotate(${lay.angle}, ${x}, ${y})`}>{lines[0] ?? ''}</text>
          : (
            <text x={x} y={y} textAnchor="middle" fontSize={fontSize} fill={fill}>
              {lines.map((l, i) => <tspan key={i} x={x} y={y + fontSize * 0.71 + i * lh}>{l}</tspan>)}
            </text>
          )}
      </g>
    );
  }

  // beside a bar: as many lines as its row holds (two at most), centred on the bar
  const row = axisH > 0 ? axisH / count : 0;
  const lines = nameLines(shown, p.maxWidth ?? Math.max(24, axisW - 8), measure, linesThatFit(row - 2, fontSize));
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
