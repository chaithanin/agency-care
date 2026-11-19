import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { CallingService } from '../../src/calling/calling.service';
import { hasNextPeriod, periodRange, shiftPeriod } from '../../../web/src/utils/callStats';

/**
 * Call statistics by day, week, month or year (owner, 2026-11-19).
 *
 * The ranking gets a period picker. A period is a kind plus an anchor date and becomes the page's
 * From / To, so the figures, the ranking and the list always show the same calls. Because a "day"
 * is now something people pick, the call queries count a BANGKOK day: midnight UTC put every call
 * made between 00:00 and 07:00 under the day before the one on screen.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');

describe('what a period covers', () => {
  it('a day is that date', () => {
    expect(periodRange('day', '2026-11-19')).toEqual({ from: '2026-11-19', to: '2026-11-19', label: 'Thu, 19 Nov 2026' });
  });
  it('a week runs Monday to Sunday, whatever day it is anchored on', () => {
    for (const d of ['2026-11-16', '2026-11-19', '2026-11-22']) {
      expect(periodRange('week', d)).toMatchObject({ from: '2026-11-16', to: '2026-11-22' });
    }
    expect(periodRange('week', '2026-11-19').label).toBe('16 - 22 Nov 2026');
  });
  it('a week across two months names both', () => {
    expect(periodRange('week', '2026-12-01')).toEqual({ from: '2026-11-30', to: '2026-12-06', label: '30 Nov - 6 Dec 2026' });
  });
  it('a month is the 1st to its last day - 30, 31 or 28', () => {
    expect(periodRange('month', '2026-11-19')).toEqual({ from: '2026-11-01', to: '2026-11-30', label: 'November 2026' });
    expect(periodRange('month', '2026-02-10')).toMatchObject({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodRange('month', '2028-02-10')).toMatchObject({ to: '2028-02-29' });
  });
  it('a year is 1 Jan to 31 Dec', () => {
    expect(periodRange('year', '2026-11-19')).toEqual({ from: '2026-01-01', to: '2026-12-31', label: '2026' });
  });
  it('all is no range', () => {
    expect(periodRange('all', '2026-11-19')).toEqual({ from: '', to: '', label: 'All time' });
  });
});

describe('stepping through periods', () => {
  it('day, week, year step by one', () => {
    expect(shiftPeriod('day', '2026-11-01', -1)).toBe('2026-10-31');
    expect(shiftPeriod('week', '2026-11-19', 1)).toBe('2026-11-26');
    expect(shiftPeriod('year', '2026-11-19', -1)).toBe('2025-01-01');
  });
  it('a month step lands on the 1st, so 31 January never skips February', () => {
    expect(shiftPeriod('month', '2026-01-31', 1)).toBe('2026-02-01');
    expect(periodRange('month', shiftPeriod('month', '2026-01-31', 1)).label).toBe('February 2026');
    expect(shiftPeriod('month', '2026-01-15', -1)).toBe('2025-12-01');
  });
  it('no stepping into a period that has not started', () => {
    expect(hasNextPeriod('day', '2026-11-19', '2026-11-19')).toBe(false);
    expect(hasNextPeriod('day', '2026-11-18', '2026-11-19')).toBe(true);
    expect(hasNextPeriod('month', '2026-11-19', '2026-11-19')).toBe(false);
    expect(hasNextPeriod('month', '2026-10-05', '2026-11-19')).toBe(true);
    expect(hasNextPeriod('week', '2026-11-19', '2026-11-19')).toBe(false);
    expect(hasNextPeriod('all', '2026-11-19', '2026-11-19')).toBe(false);
  });
});

describe('a call day is a Bangkok day', () => {
  const run = async (q: Record<string, string>) => {
    const seen: any[] = [];
    const db = { callHistory: { groupBy: jest.fn(async (a: any) => { seen.push(a); return []; }) }, employee: { findMany: jest.fn(async () => []) } };
    await (new CallingService(db as never, {} as never) as any).stats({ id: 'u', role: 'manager' }, q);
    return seen[0].where.startedAt;
  };
  it('19 Nov runs from 00:00 to 24:00 Bangkok (17:00 UTC the day before)', async () => {
    const r = await run({ from: '2026-11-19', to: '2026-11-19' });
    expect(r.gte.toISOString()).toBe('2026-11-18T17:00:00.000Z');
    expect(r.lt.toISOString()).toBe('2026-11-19T17:00:00.000Z');
  });
  it('the call at 00:14 Bangkok on 19 Nov is inside 19 Nov - it used to count under the 18th', async () => {
    const r = await run({ from: '2026-11-19', to: '2026-11-19' });
    const call = new Date('2026-11-18T17:14:00.000Z'); // 00:14 Bangkok, 19 Nov
    expect(call >= r.gte && call < r.lt).toBe(true);
  });
  it('an open end stays open', async () => {
    const r = await run({ from: '2026-11-01' });
    expect(r.gte.toISOString()).toBe('2026-10-31T17:00:00.000Z');
    expect(r.lt).toBeUndefined();
  });
  it('control: no dates, no bound', async () => {
    expect(await run({})).toBeUndefined();
  });
});

describe('the page and the panel', () => {
  const page = read('web', 'src', 'pages', 'CallsPage.tsx');
  const panel = read('web', 'src', 'components', 'CallStatsPanel.tsx');
  it('the panel offers Day / Week / Month / Year / All, with previous and next', () => {
    expect(panel).toContain('PERIOD_KINDS.map');
    expect(panel).toContain('aria-label="Previous period"');
    expect(panel).toContain('aria-label="Next period"');
  });
  it('a period sets the page\'s From / To - figures, ranking and list stay together', () => {
    expect(page).toMatch(/setPeriodKind\(kind\); setAnchor\(at\); setFrom\(r\.from\); setTo\(r\.to\);/);
  });
  it('typing a date by hand makes the period "custom" instead of leaving a stale label', () => {
    expect(page.match(/setPeriodKind\('custom'\)/g)?.length).toBe(2);
  });
});
