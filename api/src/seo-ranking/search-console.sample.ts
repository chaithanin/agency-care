/**
 * A stand-in for Search Console with MADE-UP figures, for building and previewing the report before
 * the owner grants access. Used only where SEO_RANKING_SOURCE=sample is set (a developer machine, the
 * tests); deploy.ps1 never sets it, so production always asks Google. Every week it makes is marked
 * as sample data on the page.
 *
 * The figures are fixed by the keyword and the dates, so the same week always looks the same.
 */
import type { GscRow } from './seo-ranking.rules';
import type { Connection, SearchConsoleClient } from './search-console.client';

export const SAMPLE_SOURCE_ENV = 'SEO_RANKING_SOURCE';
export const isSampleSource = (env: NodeJS.ProcessEnv = process.env) => env[SAMPLE_SOURCE_ENV] === 'sample';

const PAGES = [
  'https://globaltopgroup.com/properties/the-cloud/',
  'https://globaltopgroup.com/properties/city-garden-pattaya/',
  'https://globaltopgroup.com/properties/city-garden-tower/',
  'https://globaltopgroup.com/properties/paradise-ocean-view/',
  'https://globaltopgroup.com/blog/condos-for-rent-pattaya-guide/',
  'https://globaltopgroup.com/blog/buying-property-thailand/',
  'https://globaltopgroup.com/blog/know-before-travel-pattaya/',
  'https://globaltopgroup.com/blog/luxury-condo-rentals-pattaya/',
  'https://globaltopgroup.com/blog/foreigners-buying-land-vs-condo-thailand-legal/',
];

/** A small seeded random number generator (mulberry32) over a string hash. */
function rng(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class SampleSearchConsoleClient implements SearchConsoleClient {
  async connect(site: string): Promise<Connection> {
    return { ok: true, siteUrl: `sc-domain:${site}`, sample: true };
  }

  async query(_siteUrl: string, keyword: string, from: string): Promise<GscRow[]> {
    // which URLs a keyword has is fixed per keyword; whether each shows this week and where, per week
    const k = rng(`kw:${keyword}`);
    if (k() < 0.45) return []; // about half the keywords are not in Google at all, as in the owner's sheet
    const count = 1 + Math.floor(k() * 3);
    const base = 2 + Math.floor(k() * 40);
    const w = rng(`wk:${keyword}:${from}`);
    const rows: GscRow[] = [];
    for (let i = 0; i < count; i++) {
      if (w() < 0.15) continue; // a URL that is not shown this week
      const page = PAGES[Math.floor(k() * PAGES.length)];
      if (rows.some((r) => r.page === page)) continue;
      const position = Math.max(1, Math.round((base + i * 6 + (w() - 0.5) * 12) * 10) / 10);
      const impressions = 1 + Math.floor(w() * (position < 11 ? 90 : 18));
      const clicks = position < 11 && w() < 0.4 ? Math.floor(w() * 4) : 0;
      rows.push({ page, position, impressions, clicks: Math.min(clicks, impressions) });
    }
    return rows;
  }

  async hasDay(): Promise<boolean> {
    return true;
  }
}
