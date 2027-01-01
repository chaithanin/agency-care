import { ConflictException } from '@nestjs/common';
import type { SeoKeywordRow, SeoRankingStore, SeoWeekRow } from './seo-ranking.store';

/**
 * The SEO report's store in memory, for the tests and a developer's preview: nothing reaches a database.
 * The module uses it whenever SEO_RANKING_SOURCE=sample, so made-up figures never land in the real tables.
 */
export class MemorySeoRankingStore implements SeoRankingStore {
  kws: SeoKeywordRow[] = [];
  wks: SeoWeekRow[] = [];
  private seq = 0;

  constructor(keywords: readonly string[] = [], site = 'globaltopgroup.com') {
    keywords.forEach((k, i) => this.kws.push({ id: `kw${++this.seq}`, site, keyword: k, sortOrder: i + 1, addedById: null, createdAt: new Date(0) }));
  }

  async keywords(site: string) {
    return this.kws.filter((k) => k.site === site).sort((a, b) => a.sortOrder - b.sortOrder).map((k) => ({ ...k }));
  }

  async addKeyword(site: string, keyword: string, addedById: string | null) {
    if (this.kws.some((k) => k.site === site && k.keyword === keyword)) throw new ConflictException('That keyword is already in the list');
    const sortOrder = Math.max(0, ...this.kws.filter((k) => k.site === site).map((k) => k.sortOrder)) + 1;
    const row = { id: `kw${++this.seq}`, site, keyword, sortOrder, addedById, createdAt: new Date() };
    this.kws.push(row);
    return { ...row };
  }

  async removeKeyword(site: string, id: string) {
    const before = this.kws.length;
    this.kws = this.kws.filter((k) => !(k.site === site && k.id === id));
    return this.kws.length < before;
  }

  async weeks(site: string) {
    return this.wks.filter((w) => w.site === site).sort((a, b) => b.weekTo.localeCompare(a.weekTo)).map(({ rows: _rows, ...head }) => head);
  }

  async week(site: string, weekTo: string) {
    const w = this.wks.find((x) => x.site === site && x.weekTo === weekTo);
    return w ? JSON.parse(JSON.stringify(w), (k, v) => (k === 'ranAt' ? new Date(v) : v)) : null;
  }

  async saveWeek(row: SeoWeekRow) {
    this.wks = this.wks.filter((w) => !(w.site === row.site && w.weekTo === row.weekTo));
    this.wks.push(JSON.parse(JSON.stringify(row), (k, v) => (k === 'ranAt' ? new Date(v) : v)));
  }
}
