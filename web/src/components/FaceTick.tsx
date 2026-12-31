import { useId } from 'react';
import { initialsOf } from './PersonChip';
import { BAND_GAP, nameLines } from './chartNameLines';
import { measureWith } from './NameTick';

/**
 * A chart's axis label for a person: their face in a small circle beside the name (owner, 2026-12-26:
 * "every time when there is seller name there will also be his profile picture. So we can recognise
 * it"). The charts are drawn in SVG, where `StaffName` cannot go, so this draws the same thing there:
 * the photo, or the initials on a muted circle when there is none - never a broken image.
 *
 * recharts hands it x, y and the tick's payload; the chart says whose face each index is.
 *
 *   <YAxis type="category" dataKey="name" tick={(p) => <FaceTick {...p} side="left" photoOf={...} nameOf={...} />} />
 */
export interface FaceTickProps {
  x?: number;
  y?: number;
  payload?: { value?: unknown; index?: number };
  // recharts hands these too: the axis size and how many names are on it - the room a name has
  width?: number | string;
  visibleTicksCount?: number;
  /** `left`: a category axis on the left (bars lying down); `bottom`: under a column. */
  side: 'left' | 'bottom';
  /** The face of the person at this index; undefined draws the initials. */
  photoOf: (index: number) => string | undefined;
  /** Their full name, for the initials and the hover title (the label itself may be shortened). */
  nameOf: (index: number) => string;
  /** The words shown, from the axis value (a first name, a shortened name). */
  text?: (value: string) => string;
  fill: string;
  /** The circle behind the initials. */
  ring: string;
  fontSize?: number;
  size?: number;
}

/** Room the face takes beside a label, for the axis width or height. */
export const FACE_ROOM = 24;

export default function FaceTick({ x = 0, y = 0, payload, width, visibleTicksCount, side, photoOf, nameOf, text, fill, ring, fontSize = 11, size = 18 }: FaceTickProps) {
  const clip = `face-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const index = payload?.index ?? 0;
  const value = String(payload?.value ?? '');
  // one line, cut with "…" to the room it has - beside the face on the left, its own column underneath
  // (owner, 2026-12-30: "Fix the overlapping names in the other charts too")
  const axis = Number(width);
  const room = !(axis > 0) ? 0 : side === 'left' ? axis - FACE_ROOM - 8 : axis / Math.max(1, Number(visibleTicksCount) || 1) - BAND_GAP;
  const words = text ? text(value) : value;
  const shown = room > 0 ? (nameLines(words, Math.max(12, room), measureWith(fontSize), 1)[0] ?? '') : words;
  const name = nameOf(index) || value;
  const url = photoOf(index);
  const r = size / 2;
  const [cx, cy] = side === 'left' ? [x - r - 4, y] : [x, y + r + 4];
  return (
    <g>
      <title>{name}</title>
      <defs><clipPath id={clip}><circle cx={cx} cy={cy} r={r} /></clipPath></defs>
      <circle cx={cx} cy={cy} r={r} fill={ring} />
      {url
        ? <image href={url} x={cx - r} y={cy - r} width={size} height={size} clipPath={`url(#${clip})`} preserveAspectRatio="xMidYMid slice" />
        : <text x={cx} y={cy} dy="0.35em" textAnchor="middle" fontSize={Math.round(size * 0.42)} fontWeight={700} fill={fill}>{initialsOf(name)}</text>}
      {side === 'left'
        ? <text x={cx - r - 5} y={y} dy="0.35em" textAnchor="end" fontSize={fontSize} fill={fill}>{shown}</text>
        : <text x={x} y={cy + r + 3} dy="0.71em" textAnchor="middle" fontSize={fontSize} fill={fill}>{shown}</text>}
    </g>
  );
}
