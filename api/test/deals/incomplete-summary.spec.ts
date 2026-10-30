import { readFileSync } from 'fs';
import { join } from 'path';
import {
  SummaryDeal, openDealWhere, openStageKeys, summariseIncomplete, waveDate,
} from '../../src/deals/incomplete-deals';

/**
 * The Incomplete Deals summary (owner, 2026-10-29: "ทำหน้าสรุปเลย").
 *
 * On 26 October the hourly job stamped 541 of 541 open deals incomplete, and three days of logs
 * then said `0 completed` on every run. The board could list those deals one at a time; what
 * nobody could see was the shape of the work.
 *
 * The risk this page carries is not arithmetic, it is DISAGREEMENT: a summary that counts deals
 * differently from the reminder gives two numbers for one question, and then neither is usable.
 * So most of what is pinned here is that the two share their definitions.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);

const deal = (over: Partial<SummaryDeal> = {}): SummaryDeal => ({
  id: 'd1',
  dealType: 'sale',
  leadId: 'l1',
  customerPhone: '0812345678',
  saleId: 'u1',
  interestedProjects: ['Harmonia'],
  quotaCategory: 'Foreign Quota',
  unitCount: 1,
  sellingPrice: 3_000_000,
  nextFollowUpAt: new Date('2026-11-01'),
  ...over,
});
// '2–5 MB' is one of the seven real bands (common/budget-bands.ts). Free text that was never
// turned into a band counts as missing, which is the point of that check.
const goodLead = new Map([['l1', { nationality: 'Thai', qualBudget: '2–5 MB' }]]);

describe('which deals are counted', () => {
  it('open means neither won nor lost', () => {
    expect(openStageKeys([
      { key: 'open', isWon: false, isLost: false },
      { key: 'won', isWon: true, isLost: false },
      { key: 'lost', isWon: false, isLost: true },
    ])).toEqual(['open']);
  });

  it('never chases a deleted deal', () => {
    expect(openDealWhere(['open'])).toMatchObject({ deletedAt: null, status: { in: ['open'] } });
  });

  it('the seller filter is the REMINDER\'s restriction, not the summary\'s', () => {
    // the nudge has nobody to remind when a deal names no seller; the summary counts them apart
    expect(openDealWhere(['open'], { withSeller: true })).toMatchObject({ saleId: { not: null } });
    expect(openDealWhere(['open'])).not.toHaveProperty('saleId');
  });
});

describe('counting the work', () => {
  it('a complete deal is not counted, and does not vanish from the total', () => {
    const s = summariseIncomplete([deal()], goodLead);
    expect(s).toMatchObject({ openDeals: 1, incomplete: 0, complete: 1, totalBlanks: 0 });
    expect(s.bySeller).toEqual([]);
  });

  it('counts a deal once and its blanks individually', () => {
    const s = summariseIncomplete([deal({ unitCount: 0, quotaCategory: null })], goodLead);
    expect(s.incomplete).toBe(1);
    expect(s.totalBlanks).toBe(2);
    expect(s.byField.map((f) => f.key).sort()).toEqual(['quotaCategory', 'unitCount']);
    expect(s.byField.every((f) => f.deals === 1)).toBe(true);
  });

  it('a rental is judged on rent, not on a selling price it will never have', () => {
    const rental = deal({ dealType: 'rental', sellingPrice: null, rentMonthly: 30_000, rentMonths: 12 });
    expect(summariseIncomplete([rental], goodLead).incomplete).toBe(0);
  });

  it('orders the blanks by how many deals carry them — the top one is the decision', () => {
    const s = summariseIncomplete([
      deal({ id: 'a', unitCount: 0 }),
      deal({ id: 'b', unitCount: 0 }),
      deal({ id: 'c', quotaCategory: null }),
    ], goodLead);
    expect(s.byField[0]).toMatchObject({ key: 'unitCount', deals: 2 });
    expect(s.byField[1]).toMatchObject({ key: 'quotaCategory', deals: 1 });
  });

  it('a deal with no linked customer is missing the customer fields too', () => {
    // the loophole a `lead ? check : skip` leaves open: complete by having nowhere to put them
    const s = summariseIncomplete([deal({ leadId: null })], goodLead);
    expect(s.byField.map((f) => f.key)).toEqual(expect.arrayContaining(['customer', 'nationality', 'budget']));
  });
});

describe('the deals the reminder can never chase', () => {
  it('a deal with no salesperson is counted apart, not folded into somebody', () => {
    const s = summariseIncomplete([deal({ saleId: null })], goodLead);
    expect(s.incomplete).toBe(1);
    expect(s.unassigned).toBe(1);
    expect(s.bySeller).toEqual([]);
  });

  it('and still contributes its blanks to the totals, so the sums add up', () => {
    const s = summariseIncomplete([deal({ saleId: null, unitCount: 0 })], goodLead);
    // 'Salesperson' is itself one of the required fields
    expect(s.byField.map((f) => f.key)).toEqual(expect.arrayContaining(['saleId', 'unitCount']));
    expect(s.totalBlanks).toBe(2);
  });

  it('every incomplete deal is either in a seller row or in unassigned — none is lost', () => {
    const deals = [
      deal({ id: 'a', saleId: 'u1', unitCount: 0 }),
      deal({ id: 'b', saleId: 'u2', unitCount: 0 }),
      deal({ id: 'c', saleId: null, unitCount: 0 }),
      deal({ id: 'd' }),
    ];
    const s = summariseIncomplete(deals, goodLead);
    const inRows = s.bySeller.reduce((n, r) => n + r.deals, 0);
    expect(inRows + s.unassigned).toBe(s.incomplete);
    expect(s.incomplete + s.complete).toBe(s.openDeals);
  });
});

describe('per seller', () => {
  it('groups by seller, busiest first, and keeps the worst single deal', () => {
    const s = summariseIncomplete([
      deal({ id: 'a', saleId: 'u1', unitCount: 0 }),
      deal({ id: 'b', saleId: 'u1', unitCount: 0, quotaCategory: null, sellingPrice: 0 }),
      deal({ id: 'c', saleId: 'u2', unitCount: 0 }),
    ], goodLead);
    expect(s.bySeller.map((r) => r.saleId)).toEqual(['u1', 'u2']);
    expect(s.bySeller[0].deals).toBe(2);
    expect(s.bySeller[0].worstDeal).toBe(3);
    expect(s.bySeller[0].byField.unitCount).toBe(2);
  });

  it('keeps the OLDEST stamp, because that seller\'s clock runs out first', () => {
    const s = summariseIncomplete([
      deal({ id: 'a', saleId: 'u1', unitCount: 0, incompleteSince: new Date('2026-10-28') }),
      deal({ id: 'b', saleId: 'u1', unitCount: 0, incompleteSince: new Date('2026-10-26') }),
    ], goodLead);
    expect(s.bySeller[0].oldestIncompleteSince).toBe(new Date('2026-10-26').toISOString());
  });
});

describe('when the reminders start', () => {
  it('is the oldest stamp plus the grace actually in force', () => {
    expect(waveDate('2026-10-26T09:00:00.000Z', 14)).toBe('2026-11-09');
    // the owner extended 3 -> 14 on 27 Oct; under the old value the same backlog fired on 29 Oct
    expect(waveDate('2026-10-26T09:00:00.000Z', 3)).toBe('2026-10-29');
  });

  it('says nothing rather than inventing a date when nothing is stamped', () => {
    expect(waveDate(null, 14)).toBeNull();
  });
});

describe('the page and the reminder cannot tell different stories', () => {
  const REMINDER = readFileSync(repo('api', 'src', 'notifications', 'reminder.service.ts'), 'utf8');
  const SERVICE = readFileSync(repo('api', 'src', 'deals', 'deals.service.ts'), 'utf8');
  const SUMMARY = readFileSync(repo('api', 'src', 'deals', 'incomplete-deals.ts'), 'utf8');

  it('both ask for their deals through the same builder', () => {
    expect(REMINDER).toMatch(/openDealWhere\(openKeys, \{ withSeller: true \}\)/);
    expect(SERVICE).toMatch(/openDealWhere\(openKeys\)/);
  });

  it('and neither hand-writes the open-stage test any more', () => {
    expect(REMINDER).toMatch(/openStageKeys\(stages\)/);
    expect(REMINDER).not.toMatch(/!s\.isWon && !s\.isLost/);
  });

  it('the blanks come from the one list, not a second copy', () => {
    expect(SUMMARY).toMatch(/import \{[^}]*missingDealFields[^}]*\} from '\.\/deal-completeness'/s);
    // no field names spelled out here: that list lives in exactly one file
    expect(SUMMARY).not.toMatch(/'Next follow-up date'|'Quota \/ ownership type'/);
  });

  it('the wave date comes from the stamps, not from a date somebody typed', () => {
    expect(SERVICE).toMatch(/waveDate\(oldest, graceDays\(\)\)/);
    expect(SERVICE).not.toMatch(/2026-11-09/);
  });
});

describe('the page says what the summary means', () => {
  const PAGE = readFileSync(repo('web', 'src', 'pages', 'IncompleteDealsPage.tsx'), 'utf8');

  it('names the date and what happens on it', () => {
    expect(PAGE).toMatch(/every hour from 09:00 to 18:00/);
    expect(PAGE).toMatch(/Extending the grace\s*\n?\s*moves this date; only filling the blanks removes it/);
  });

  it('surfaces the deals the reminder cannot see', () => {
    expect(PAGE).toMatch(/have no salesperson/);
    expect(PAGE).toMatch(/never stamped,\s*\n?\s*never chased/);
  });

  it('every row drills into the board rather than being a dead number', () => {
    expect(PAGE).toMatch(/nav\(`\/deals\?missing=\$\{f\.on\}`\)/);
    expect(PAGE).toMatch(/nav\(`\/deals\?saleId=\$\{r\.saleId\}&missing=any`\)/);
  });
});

describe('what dropping a field would actually buy', () => {
  const lead = new Map([['l1', { nationality: 'Thai', qualBudget: '2–5 MB' }]]);
  const d = (over: Partial<SummaryDeal>) => deal(over);

  it('"missing most often" and "worth dropping" are different numbers', () => {
    // nextFollowUp is missing on all three, but frees none of them on its own: every one of those
    // deals is short of something else as well
    const s = summariseIncomplete([
      d({ id: 'a', nextFollowUpAt: null, unitCount: 0 }),
      d({ id: 'b', nextFollowUpAt: null, quotaCategory: null }),
      d({ id: 'c', nextFollowUpAt: null, sellingPrice: 0 }),
    ], lead);
    const f = s.byField.find((x) => x.key === 'nextFollowUp')!;
    expect(f.deals).toBe(3);
    expect(f.onlyBlank).toBe(0);
  });

  it('counts a deal as freed only when the dropped field is its ONLY blank', () => {
    const s = summariseIncomplete([
      d({ id: 'a', nextFollowUpAt: null }),
      d({ id: 'b', nextFollowUpAt: null, unitCount: 0 }),
    ], lead);
    expect(s.byField.find((x) => x.key === 'nextFollowUp')!.onlyBlank).toBe(1);
  });

  it('a scenario is counted, not added up from the per-field numbers', () => {
    // nationality and budget each free NOTHING alone — every deal here is short of both — yet
    // dropping the pair frees all of them. Summing onlyBlank would have said 0.
    const noCustomerData = new Map([['l1', { nationality: null, qualBudget: null }]]);
    const s = summariseIncomplete([d({ id: 'a' }), d({ id: 'b' })], noCustomerData);
    expect(s.byField.find((x) => x.key === 'nationality')!.onlyBlank).toBe(0);
    expect(s.byField.find((x) => x.key === 'budget')!.onlyBlank).toBe(0);
    const sc = s.scenarios.find((x) => x.key === 'customer-side')!;
    expect(sc.drops.sort()).toEqual(['budget', 'nationality']);
    expect(sc.frees).toBe(2);
    expect(sc.remaining).toBe(0);
  });

  it('a deal short of a deal-side field too is not freed by dropping the customer ones', () => {
    const noCustomerData = new Map([['l1', { nationality: null, qualBudget: null }]]);
    const s = summariseIncomplete([d({ id: 'a' }), d({ id: 'b', unitCount: 0 })], noCustomerData);
    const sc = s.scenarios.find((x) => x.key === 'customer-side')!;
    expect(sc.frees).toBe(1);
    expect(sc.remaining).toBe(1);
    expect(sc.frees + sc.remaining).toBe(s.incomplete);
  });

  it('offers no scenario when no customer-side field is blank anywhere', () => {
    expect(summariseIncomplete([d({ id: 'a', unitCount: 0 })], lead).scenarios).toEqual([]);
  });

  it('the page says a dropped field does not make the answer appear', () => {
    const PAGE = readFileSync(repo('web', 'src', 'pages', 'IncompleteDealsPage.tsx'), 'utf8');
    expect(PAGE).toMatch(/Dropping a field does not make the answer appear/);
    expect(PAGE).toMatch(/Freed if dropped/);
  });
});
