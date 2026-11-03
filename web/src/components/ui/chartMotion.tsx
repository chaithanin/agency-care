import { useEffect, useState } from 'react';
import { isHidden } from './CountUp';

/**
 * One motion and one look for every chart in the app.
 *
 * Taken from the reference the owner picked (Solvik, 3 Nov 2026) by reading what it actually does,
 * not its source: the series is revealed left to right rather than grown from the baseline, the
 * area under a line is a vertical gradient that fades to nothing, the curve is a monotone spline,
 * and the hover state is a thin full-height crosshair with one round dot on the series.
 *
 * Recharts is what this app already draws with, so the reveal is its own animation rather than a
 * hand-rolled clip: `animationEasing: 'ease-out'` is the nearest built-in to the reference's
 * `power3.out`, and the difference at 900ms is not something a reader can see. What a reader CAN
 * see is eight charts on one page each animating for a different length of time, which is what
 * the per-chart defaults were doing before this file existed.
 *
 * Reduced motion turns the animation off outright rather than shortening it.
 */

export const CHART_MS = 900;

const prefersReducedMotionNow = () =>
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Series within one chart, so a grouped bar chart arrives as a run. */
export const SERIES_STAGGER_MS = 90;

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

/**
 * Spread onto a `<Bar>`, `<Area>`, `<Line>` or `<Pie>`.
 *
 * `index` is the series' position in the chart, for the stagger.
 *
 * `reduced` is optional: leave it out and this reads the preference itself, which is what the
 * pages with a dozen charts and several components do. Pass the value from
 * `usePrefersReducedMotion()` when a page already subscribes — then a change to the OS setting
 * re-renders the charts instead of waiting for the next render to notice.
 */
export function motionProps(index = 0, reduced?: boolean) {
  // `isHidden` for the same reason as the counting numbers: Recharts grows its bars from zero on a
  // timer, so a chart mounted in a tab nobody is painting can be left drawn at zero height.
  const off = reduced ?? prefersReducedMotionNow();
  return off || isHidden()
    ? { isAnimationActive: false as const }
    : {
      isAnimationActive: true as const,
      animationDuration: CHART_MS,
      animationBegin: index * SERIES_STAGGER_MS,
      animationEasing: 'ease-out' as const,
    };
}

/**
 * The hover crosshair — a hairline the full height of the plot, under the series.
 *
 * Recharts' default cursor is a filled grey block the width of a category, which on a dense bar
 * chart covers the bars it is meant to be pointing at.
 */
export const CROSSHAIR = {
  stroke: 'currentColor',
  strokeWidth: 1,
  strokeOpacity: 0.28,
  strokeDasharray: '3 3',
} as const;

/** A dot big enough to find, on the series colour, ringed in the page background. */
export const activeDot = (fill: string) => ({
  r: 5, fill, stroke: '#fff', strokeWidth: 2,
});

/**
 * `<defs>` for a vertical fade under an area series.
 *
 * Render inside the chart and point the series' `fill` at `url(#${id})`. Ids must be unique across
 * the document — two charts on one page sharing an id means the second one silently takes the
 * first one's colours, which is a long afternoon to debug.
 */
export function AreaGradient({ id, color, from = 0.34, to = 0 }: {
  id: string; color: string; from?: number; to?: number;
}) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={color} stopOpacity={from} />
        <stop offset="100%" stopColor={color} stopOpacity={to} />
      </linearGradient>
    </defs>
  );
}

/**
 * The quota ring: a track and an arc, the arc drawn on by its dash offset.
 *
 * `stroke-linecap: round` is what makes it read as a ring rather than a pie slice, and it is also
 * why a value of 0 still shows a dot — the cap is drawn even when the arc has no length. The
 * component returns the plain track at 0 for that reason.
 */
export function Donut({
  value, max = 100, size = 168, thickness = 15, color = 'currentColor',
  track = 'rgba(0,0,0,0.08)', children, reduced = false,
}: {
  value: number; max?: number; size?: number; thickness?: number;
  color?: string; track?: string; children?: React.ReactNode; reduced?: boolean;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const r = 84;
  const circumference = 2 * Math.PI * r;
  const target = circumference * (1 - pct);
  const [offset, setOffset] = useState(reduced || isHidden() ? target : circumference);

  useEffect(() => {
    // Same trap as the counting numbers: a browser gives a page nobody is looking at no animation
    // frames, so on a background tab this rAF never fires and the ring stays empty for good. Draw
    // it outright instead.
    if (reduced || isHidden()) { setOffset(target); return; }
    // One frame at full offset first, so the transition has somewhere to travel from. Setting it
    // in the same frame as the mount gives no transition at all.
    const raf = requestAnimationFrame(() => setOffset(target));
    const onHide = () => { if (document.hidden) setOffset(target); };
    document.addEventListener('visibilitychange', onHide);
    // Same guarantee as the counting numbers: a timer does not need the page to be painted, so the
    // ring ends up at its real value whether or not the animation ever got a frame.
    const guard = window.setTimeout(() => setOffset(target), CHART_MS + 300);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.clearTimeout(guard);
      cancelAnimationFrame(raf);
    };
  }, [target, reduced]);

  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      <svg viewBox="0 0 200 200" width={size} height={size} aria-hidden="true">
        <circle cx={100} cy={100} r={r} fill="none" stroke={track} strokeWidth={thickness} />
        {pct > 0 && (
          <circle
            cx={100} cy={100} r={r} fill="none"
            stroke={color} strokeWidth={thickness} strokeLinecap="round"
            strokeDasharray={circumference} strokeDashoffset={offset}
            transform="rotate(-90 100 100)"
            style={{
              transition: reduced ? 'none' : `stroke-dashoffset ${CHART_MS}ms cubic-bezier(.2,.8,.2,1)`,
            }}
          />
        )}
      </svg>
      {children != null && (
        <div style={{
          position: 'absolute', inset: 0, display: 'flex',
          alignItems: 'center', justifyContent: 'center', flexDirection: 'column',
        }}>
          {children}
        </div>
      )}
    </div>
  );
}
