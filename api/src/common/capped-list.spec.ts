import { LIST_CAP, applyCap, cappedTake } from './capped-list';

/**
 * Every list people read is capped — the deal board at 2,000 rows, Closed Deals and the leads list
 * at 3,000, the deal report at 5,000 — and none of them said so. The board and the report do not
 * only draw those rows, they SUM them, so the headline "N deals · M units · ฿X" was computed from
 * whatever survived the cap and shown as the whole pipeline.
 */

describe('asking for one row more than the cap', () => {
  it('is how you learn there is more without a second count query', () => {
    expect(cappedTake(2000)).toBe(2001);
  });
});

describe('trimming the extra row', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => i);

  it('reports nothing when the list came back under the cap', () => {
    expect(applyCap(rows(5), 10)).toEqual({ rows: rows(5), truncated: false });
  });

  it('reports nothing when the list came back exactly at the cap', () => {
    // the cap was asked for as cap+1, so exactly `cap` rows means there is no more
    expect(applyCap(rows(10), 10)).toEqual({ rows: rows(10), truncated: false });
  });

  it('drops the extra row and says there is more', () => {
    const r = applyCap(rows(11), 10);
    expect(r.truncated).toBe(true);
    expect(r.rows).toHaveLength(10);
  });

  it('keeps the rows the query ordered, so the extra one comes off the end', () => {
    const r = applyCap(['a', 'b', 'c'], 2);
    expect(r.rows).toEqual(['a', 'b']);
  });

  it('handles an empty list', () => {
    expect(applyCap([], 10)).toEqual({ rows: [], truncated: false });
  });

  it('never claims a count of how many more there are', () => {
    // a figure presented as a total when it is not is the whole problem; `truncated` is a yes or no
    const r = applyCap(rows(11), 10) as Record<string, unknown>;
    expect(Object.keys(r).sort()).toEqual(['rows', 'truncated']);
  });
});

describe('the caps themselves', () => {
  it('are the values the endpoints were already reading with', () => {
    // unchanged on purpose: this work is about the silence, not about reading more rows
    expect(LIST_CAP).toEqual({ board: 2000, closedDeals: 3000, leads: 50_000, dealReport: 5000, bookings: 500 });
  });
});
