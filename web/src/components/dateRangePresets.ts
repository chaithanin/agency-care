/**
 * The date-range presets every report page offers, as data rather than as part of a component.
 *
 * Split out of `DateRangeFilter.tsx` on 2026-11-05 so the rules can be tested. The api suite's
 * jest resolves `.ts` and not `.tsx`, so logic living inside a component file is logic no test can
 * reach — and these particular rules had been wrong in a way only a test would have shown (see
 * `business-today.spec.ts`). `DateRangeFilter` re-exports both names, so nothing else had to move.
 */
import { businessDateAnchor, ymdOf } from '../utils/today';

export interface DateRange { from: string; to: string }

export const PRESETS: { key: string; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'this_week', label: 'This Week' },
  { key: 'last_week', label: 'Last Week' },
  { key: 'this_month', label: 'This Month' },
  { key: 'last_month', label: 'Last Month' },
  { key: 'this_quarter', label: 'This Quarter' },
  { key: 'last_quarter', label: 'Last Quarter' },
  { key: 'this_year', label: 'This Year' },
];

/**
 * preset key → { from, to }, on the business calendar.
 *
 * Every bound starts from `businessDateAnchor()` — today in Thailand, anchored at UTC midnight —
 * and moves with `setUTC*`, so the whole calculation stays in one frame. The previous version built
 * device-local Dates and converted each one back with `d.getTime() - d.getTimezoneOffset() * 60000`:
 * self-consistent, but it answered the DEVICE's question. A manager opening a report from another
 * country got that country's week and month, while the data, the crons and every other page are
 * about Thailand's day.
 *
 * The Monday-start week reads `getUTCDay()` for the same reason: on a UTC-midnight anchor the local
 * day-of-week can be the neighbouring one.
 */
export function presetRange(key: string): DateRange {
  const now = businessDateAnchor();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const utc = (yy: number, mm: number, dd: number) => ymdOf(new Date(Date.UTC(yy, mm, dd)));
  const startOfWeek = () => {
    const x = new Date(now);
    x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); // Monday
    return x;
  };
  const weekFrom = (s: Date) => {
    const e = new Date(s);
    e.setUTCDate(s.getUTCDate() + 6);
    return { from: ymdOf(s), to: ymdOf(e) };
  };
  switch (key) {
    case 'today': return { from: ymdOf(now), to: ymdOf(now) };
    case 'yesterday': {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() - 1);
      return { from: ymdOf(d), to: ymdOf(d) };
    }
    case 'this_week': return weekFrom(startOfWeek());
    case 'last_week': {
      const s = startOfWeek();
      s.setUTCDate(s.getUTCDate() - 7);
      return weekFrom(s);
    }
    case 'this_month': return { from: utc(y, m, 1), to: utc(y, m + 1, 0) };
    case 'last_month': return { from: utc(y, m - 1, 1), to: utc(y, m, 0) };
    case 'this_quarter': {
      const q = Math.floor(m / 3);
      return { from: utc(y, q * 3, 1), to: utc(y, q * 3 + 3, 0) };
    }
    case 'last_quarter': {
      const q = Math.floor(m / 3) - 1;
      const yy = q < 0 ? y - 1 : y;
      const qq = (q + 4) % 4;
      return { from: utc(yy, qq * 3, 1), to: utc(yy, qq * 3 + 3, 0) };
    }
    case 'this_year': return { from: utc(y, 0, 1), to: utc(y, 11, 31) };
    default: return { from: ymdOf(now), to: ymdOf(now) };
  }
}
