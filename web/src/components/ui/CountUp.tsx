import { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';

/**
 * A number that counts up to its value instead of appearing at it.
 *
 * The motion is taken from the reference the owner picked (Solvik, 3 Nov 2026), matched by its
 * measured parameters rather than its code: ease `power3.out`, 1.4s on the first reveal, 0.9s when
 * a value changes under the reader, and 60ms of stagger between the tiles of one row.
 *
 * ── The three things that make this look right rather than cheap ─────────────
 *
 * 1. A CHANGE TWEENS FROM WHAT IS ON SCREEN, not from zero. A dashboard that re-counts from 0 every
 *    time a filter moves reads as a page reload, and the reader loses the comparison they were in
 *    the middle of making. `shown` carries the last painted value across renders for exactly this.
 *
 * 2. THE LAST FRAME IS THE EXACT VALUE. Interpolation lands on 100039.6, and a formatter rounds
 *    that to ฿100,040 — usually. Writing `format(value)` outright on completion means the number
 *    the reader is left looking at is the number we were given, every time.
 *
 * 3. THE WIDTH DOES NOT JITTER. Proportional digits are different widths, so a counting number
 *    shivers and drags its neighbours around. `tabular-nums` fixes the advance width.
 *
 * Reduced motion is not a lesser animation here, it is none: the value is set on the spot. Someone
 * who asked their system for less movement is usually asking because movement costs them something.
 */

/** ease `power3.out` — fast out of the gate, long settle. */
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

const prefersReducedMotion = () =>
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A page nobody is looking at gets no animation frames — so it gets the value instead. */
export const isHidden = () => typeof document !== 'undefined' && document.hidden;

export const REVEAL_MS = 1400;
export const UPDATE_MS = 900;
/** Between tiles of one row, so a group arrives as a run rather than a block. */
export const STAGGER_MS = 60;

export interface UseCountUpOptions {
  /** First paint. A later change uses `updateMs` instead. */
  revealMs?: number;
  updateMs?: number;
  /** Hold off this long before starting — `index * STAGGER_MS` for a row of tiles. */
  delayMs?: number;
  /** Skip the animation and show the value (a number still loading, say). */
  still?: boolean;
}

/**
 * The live value to paint. Returns the target itself whenever it is not a finite number, so a
 * caller may pass `undefined` while loading without special-casing it.
 */
export function useCountUp(value: number, opts: UseCountUpOptions = {}): number {
  const { revealMs = REVEAL_MS, updateMs = UPDATE_MS, delayMs = 0, still = false } = opts;

  const target = Number.isFinite(value) ? value : 0;
  const shown = useRef(target);
  const firstRun = useRef(true);
  // Start at 0 so the first paint is the start of the count, not the end of it. Seeding this with
  // `target` showed the final number for one frame before the tween began — and, worse, made the
  // `shown.current === target` guard below true on the first run, so the reveal never ran at all
  // and only later value changes animated. Caught by sampling the DOM, not by reading the code.
  const [painted, setPainted] = useState(() => (still || prefersReducedMotion() ? target : 0));

  useEffect(() => {
    const land = () => {
      shown.current = target;
      setPainted(target);
    };

    const first = firstRun.current;
    firstRun.current = false;

    // The "nothing changed" exit must not apply to the first run: `shown` starts AT the target
    // (it is the value we were handed), and the first run is precisely the one that should travel
    // from 0 to it.
    //
    // `document.hidden` is the one that matters in production. A browser does not run
    // requestAnimationFrame for a page nobody is looking at, so a dashboard opened in a background
    // tab — middle-clicked from the menu, or left loading while the user does something else —
    // starts a tween whose first frame never arrives. The chain never restarts on its own, so the
    // reader comes back to a page of zeroes. Seen while testing this, in a hidden preview pane.
    if (still || prefersReducedMotion() || isHidden() || (!first && shown.current === target)) {
      land();
      return;
    }

    const from = first ? 0 : shown.current;
    const span = target - from;
    const duration = first ? revealMs : updateMs;

    let raf = 0;
    let startedAt = 0;

    const step = (now: number) => {
      if (!startedAt) startedAt = now;
      const t = Math.min(1, (now - startedAt) / duration);
      if (t >= 1) {
        // Not `from + span` — see note 2 above.
        land();
        return;
      }
      const v = from + span * easeOutCubic(t);
      shown.current = v;
      setPainted(v);
      raf = requestAnimationFrame(step);
    };

    const begin = () => { raf = requestAnimationFrame(step); };
    const timer = delayMs > 0 ? window.setTimeout(begin, delayMs) : (begin(), 0);

    // And if they look away PART WAY through, finish the number rather than leaving it at whatever
    // fraction the last frame happened to paint.
    const onHide = () => { if (document.hidden) land(); };
    document.addEventListener('visibilitychange', onHide);

    // The number arriving is the requirement; the counting is the nicety. A browser stops handing
    // out animation frames for anything it is not painting — a page in a window behind another
    // app, for one, which still reports `document.hidden === false`. The frames resume when it is
    // painted again, but a timer does not depend on that at all, so this is what actually
    // guarantees the reader is looking at the real figure.
    const guard = window.setTimeout(land, delayMs + duration + 300);

    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.clearTimeout(guard);
      if (timer) window.clearTimeout(timer);
      if (raf) cancelAnimationFrame(raf);
    };
    // `shown` and `firstRun` are refs on purpose: re-running on every painted frame would restart
    // the tween forever.
  }, [target, revealMs, updateMs, delayMs, still]);

  return painted;
}

export interface CountUpProps extends UseCountUpOptions {
  value: number;
  /**
   * How the number reads. REQUIRED, and it takes the raw number — passing a pre-formatted string
   * is what stopped the old KPI tiles animating at all, because a string cannot be interpolated.
   * Use the shared helpers in utils/format.ts (`formatMoney`, `formatMoneyShort`) or a plain
   * `(n) => Math.round(n).toLocaleString('en-US')`.
   */
  format: (n: number) => string;
  /** Position in a row, for the stagger. Ignored when `delayMs` is given outright. */
  index?: number;
  component?: React.ElementType;
  className?: string;
  sx?: object;
}

export default function CountUp({
  value, format, index = 0, delayMs, component = 'span', className, sx, ...opts
}: CountUpProps) {
  const painted = useCountUp(value, { ...opts, delayMs: delayMs ?? index * STAGGER_MS });

  return (
    <Box
      component={component}
      className={className}
      sx={{ fontVariantNumeric: 'tabular-nums', ...sx }}
    >
      {/*
        A screen reader should be told the number once, not read a counter spinning through two
        hundred wrong values. The counting text is taken out of the accessibility tree and the real
        one sits beside it, visible only to assistive technology. The hiding has to be on this
        element: `aria-hidden` on an ancestor hides its whole subtree, and a descendant cannot
        opt back in.
      */}
      <span aria-hidden="true">{format(painted)}</span>
      <Box component="span" sx={{
        position: 'absolute', width: '1px', height: '1px', overflow: 'hidden',
        clipPath: 'inset(50%)', whiteSpace: 'nowrap', border: 0, padding: 0, margin: '-1px',
      }}>
        {format(Number.isFinite(value) ? value : 0)}
      </Box>
    </Box>
  );
}
