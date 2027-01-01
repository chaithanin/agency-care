/**
 * Where the SEO report keeps its keyword list and each week's results. The service only sees this
 * interface; the database behind it is two tables of their own (seo_keywords, seo_ranking_weeks).
 * Days are YYYY-MM-DD strings here, whatever the database stores.
 */
import type { KeywordResult } from './seo-ranking.rules';

export const SEO_STORE = Symbol('SEO_STORE');

export interface SeoKeywordRow {
  id: string;
  site: string;
  keyword: string;
  sortOrder: number;
  addedById: string | null;
  createdAt: Date;
}

export type WeekStatus = 'ready' | 'failed';

export interface SeoWeekHead {
  site: string;
  weekFrom: string;
  weekTo: string;
  prevFrom: string;
  prevTo: string;
  status: WeekStatus;
  error: string | null;
  keywordCount: number;
  ranAt: Date;
  runById: string | null;
}

export interface SeoWeekRow extends SeoWeekHead { rows: KeywordResult[] }

export interface SeoRankingStore {
  /** The site's keywords in report order. */
  keywords(site: string): Promise<SeoKeywordRow[]>;
  /** Adds one at the end of the list. Throws a ConflictException if the site already has it. */
  addKeyword(site: string, keyword: string, addedById: string | null): Promise<SeoKeywordRow>;
  /** False when there was no such keyword. */
  removeKeyword(site: string, id: string): Promise<boolean>;
  /** Every stored week of the site, newest first, without its rows. */
  weeks(site: string): Promise<SeoWeekHead[]>;
  week(site: string, weekTo: string): Promise<SeoWeekRow | null>;
  /** Stores a week; a second run of the same week replaces it. */
  saveWeek(row: SeoWeekRow): Promise<void>;
}
