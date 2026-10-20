import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BENEFIT_GROUP, applyStacking, benefitGroupOf, displacedReason } from '../../src/commission/promotion-stacking';
import { buildPromotionBreakdown, netPrice } from '../../src/commission/commission.rules';

/**
 * A6 — what "merging" promotions means (owner, 2026-10-08): **the customer gets the best one,
 * promotions do not stack.**
 *
 * Before this, every matching promotion line was simply ADDED to the promotion value, which is
 * stacking by default — and stacking is how a margin leaks without anybody deciding to give it
 * away. Best-of is one rule. Stacking cannot even be stated as one rule: it immediately needs a
 * cap, an order, and whether each later promotion applies to the list price or to what is left
 * after the previous one — three more places for money to go missing.
 *
 * It is also the reversible direction. Opening stacking later is a switch per promotion; closing it
 * later would mean taking back a discount a customer already had.
 */

const line = (over: Partial<Parameters<typeof applyStacking>[0][number]> = {}) => ({
  source: 'agency_promotion:a',
  label: 'A',
  amount: 100_000,
  promotionType: 'cash_back',
  ...over,
});

describe('what competes with what', () => {
  it('a price cut and a commission bump are different pockets', () => {
    // Making these displace each other would force a nonsense choice between the customer's
    // discount and the agency's own rate.
    expect(benefitGroupOf({ source: 'agency_promotion:1', promotionType: 'cash_back' })).toBe('price_cut');
    expect(benefitGroupOf({ source: 'agency_promotion:2', promotionType: 'additional_commission' })).toBe('agency_rate');
    expect(benefitGroupOf({ source: 'agency_promotion:3', promotionType: 'cash_bonus' })).toBe('agency_cash');
    expect(benefitGroupOf({ source: 'agency_promotion:4', promotionType: 'marketing_support' })).toBe('in_kind');
  });

  it("the deal's own cashback is never in the contest", () => {
    // It is a term the customer negotiated on this deal, not a campaign. If it competed, publishing
    // a promotion could quietly cancel a cashback someone had already agreed to.
    expect(benefitGroupOf({ source: 'deal.cashback', promotionType: 'cash_back' })).toBeNull();
  });

  it('a type nobody mapped competes with nothing', () => {
    expect(benefitGroupOf({ source: 'agency_promotion:9', promotionType: 'something_new' })).toBeNull();
    expect(benefitGroupOf({ source: 'agency_promotion:9', promotionType: null })).toBeNull();
  });

  it('custom is deliberately unmapped — it varies per promotion', () => {
    expect(BENEFIT_GROUP.custom).toBeUndefined();
    expect(benefitGroupOf({ source: 'agency_promotion:9', promotionType: 'custom' })).toBeNull();
  });
});

describe('best-of inside one group', () => {
  it('two cash-backs leave only the larger', () => {
    const d = applyStacking([
      line({ source: 'agency_promotion:small', label: 'Small', amount: 50_000 }),
      line({ source: 'agency_promotion:big', label: 'Big', amount: 120_000 }),
    ]);
    expect(d.has('agency_promotion:big')).toBe(false);
    expect(d.get('agency_promotion:small')).toEqual({ label: 'Big', amount: 120_000 });
  });

  it('a lone promotion is never displaced', () => {
    expect(applyStacking([line()]).size).toBe(0);
  });

  it('a cash-back does not displace a commission bump', () => {
    const d = applyStacking([
      line({ source: 'agency_promotion:cb', amount: 120_000, promotionType: 'cash_back' }),
      line({ source: 'agency_promotion:ac', amount: 30_000, promotionType: 'additional_commission' }),
    ]);
    expect(d.size).toBe(0);
  });

  it('a stackable promotion is always counted and never displaces', () => {
    const d = applyStacking([
      line({ source: 'agency_promotion:plus', label: 'Stackable', amount: 500_000, stackable: true }),
      line({ source: 'agency_promotion:a', amount: 10_000 }),
    ]);
    // the stackable one is out of the contest entirely, so the other is alone and survives
    expect(d.size).toBe(0);
  });

  it('a zero line neither wins nor loses', () => {
    const d = applyStacking([
      line({ source: 'agency_promotion:zero', amount: 0 }),
      line({ source: 'agency_promotion:a', amount: 10_000 }),
    ]);
    expect(d.size).toBe(0);
  });

  it('a tie resolves the same way every time', () => {
    // A figure that flips between two page loads is a bug even when both answers are defensible.
    const pair = [
      line({ source: 'agency_promotion:zz', label: 'Z', amount: 100_000 }),
      line({ source: 'agency_promotion:aa', label: 'A', amount: 100_000 }),
    ];
    const first = applyStacking(pair);
    const reversed = applyStacking([...pair].reverse());
    expect([...first.keys()]).toEqual(['agency_promotion:zz']);
    expect([...reversed.keys()]).toEqual(['agency_promotion:zz']);
  });

  it('three of a kind leave exactly one', () => {
    const d = applyStacking([
      line({ source: 'agency_promotion:a', amount: 10_000 }),
      line({ source: 'agency_promotion:b', amount: 90_000 }),
      line({ source: 'agency_promotion:c', amount: 50_000 }),
    ]);
    expect(d.size).toBe(2);
    expect(d.has('agency_promotion:b')).toBe(false);
  });
});

describe('the basis a deal is paid on', () => {
  const deal = { sellingPrice: 5_000_000, discount: 200_000 };

  const twoCashBacks = [
    { source: 'agency_promotion:small', label: 'Songkran cash back', amount: 50_000, reducesBasis: true, promotionType: 'cash_back' },
    { source: 'agency_promotion:big', label: 'Year-end cash back', amount: 120_000, reducesBasis: true, promotionType: 'cash_back' },
  ];

  it('deducts the better promotion, not the sum — the change this PR makes', () => {
    const b = buildPromotionBreakdown(twoCashBacks);
    expect(b.total).toBe(120_000);     // was 170_000 when every line was added
    expect(netPrice({ ...deal, promotionValue: b.total })).toBe(4_680_000);
  });

  it('the loser is reported, never silently dropped', () => {
    const b = buildPromotionBreakdown(twoCashBacks);
    expect(b.displaced).toHaveLength(1);
    expect(b.displaced[0].source).toBe('agency_promotion:small');
    expect(b.displaced[0].included).toBe(false);
    expect(b.displaced[0].reason).toBe('Promotions do not stack — a better offer applies (Year-end cash back)');
  });

  it('a negotiated cashback survives alongside the best promotion', () => {
    const b = buildPromotionBreakdown([
      { source: 'deal.cashback', label: 'Cashback', amount: 30_000, reducesBasis: true, promotionType: 'cash_back' },
      ...twoCashBacks,
    ]);
    expect(b.total).toBe(150_000); // 30,000 deal term + the better of the two promotions
    expect(b.displaced.map((d) => d.source)).toEqual(['agency_promotion:small']);
  });

  it('marking one stackable adds it on top again', () => {
    const b = buildPromotionBreakdown([
      twoCashBacks[0],
      { ...twoCashBacks[1], stackable: true },
    ]);
    expect(b.total).toBe(170_000);
    expect(b.displaced).toHaveLength(0);
  });

  it('a displaced line is NOT also asked about', () => {
    // Undecided means somebody must answer. A displaced line is out of the total either way, so
    // asking would be a question with no consequence.
    const b = buildPromotionBreakdown([
      { source: 'agency_promotion:undecided', label: 'Unanswered', amount: 20_000, reducesBasis: null, promotionType: 'cash_back' },
      { source: 'agency_promotion:big', label: 'Big', amount: 120_000, reducesBasis: true, promotionType: 'cash_back' },
    ]);
    expect(b.undecided).toHaveLength(0);
    expect(b.displaced).toHaveLength(1);
    expect(b.total).toBe(120_000);
  });

  it('an undecided line that was NOT displaced still has to be answered', () => {
    const b = buildPromotionBreakdown([
      { source: 'agency_promotion:undecided', label: 'Unanswered', amount: 20_000, reducesBasis: null, promotionType: 'custom' },
    ]);
    expect(b.undecided).toHaveLength(1);
    expect(b.total).toBe(0);
  });

  it('nothing changes for a deal with one promotion', () => {
    const b = buildPromotionBreakdown([twoCashBacks[1]]);
    expect(b.total).toBe(120_000);
    expect(b.displaced).toHaveLength(0);
  });
});

describe('the rule cannot be dodged from the request', () => {
  const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'commission', 'commission.service.ts'), 'utf8');
  const save = /async savePromotionValue\([\s\S]*?\n  }/.exec(SRC)?.[0] ?? '';

  it('captured the right method', () => {
    expect(save).toContain('buildPromotionBreakdown(');
  });

  it('re-reads the type and the stackable flag from the promotion master', () => {
    // A payload naming the wrong promotionType, or claiming stackable, would otherwise get two
    // promotions of one kind into the basis.
    expect(save).toContain('promotionType: master?.promotionType ?? l?.promotionType ?? null');
    expect(save).toContain('stackable: master?.stackable ?? false');
  });

  it('does not take stackable straight off the request line', () => {
    expect(save).not.toMatch(/stackable:\s*l\?\.stackable/);
  });
});

describe('the client preview applies the same rule', () => {
  const API = readFileSync(join(__dirname, '..', '..', 'src', 'commission', 'promotion-stacking.ts'), 'utf8');
  const WEB = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'utils', 'promotionStacking.ts'), 'utf8');

  /** The group table as written in a file, so the two copies are compared on content. */
  const table = (src: string) => {
    const body = /export const BENEFIT_GROUP: Record<string, string> = \{([\s\S]*?)\n\};/.exec(src)?.[1] ?? '';
    return body
      .split('\n')
      .map((l) => l.replace(/\/\/.*$/, '').trim())
      .filter((l) => l.includes(':'))
      .sort();
  };

  it('both tables were found', () => {
    expect(table(API).length).toBeGreaterThan(0);
  });

  it('the web mirror lists exactly the same groups', () => {
    // The dialog shows the Net Price before saving, so it must reach the server's answer. Two copies
    // of a money rule drift, which is what this assertion is for.
    expect(table(WEB)).toEqual(table(API));
  });

  it('the displaced sentence is worded identically on both sides', () => {
    expect(WEB).toContain('Promotions do not stack — a better offer applies (${by.label})');
    expect(API).toContain('Promotions do not stack — a better offer applies (${by.label})');
  });

  it('the dialog excludes displaced lines from its own total', () => {
    const dialog = readFileSync(
      join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'PromotionValueDialog.tsx'), 'utf8',
    );
    expect(dialog).toContain('const displaced = useMemo(() => applyStacking(lines)');
    expect(dialog).toContain('lines.filter((l) => !displaced.has(l.source) && l.reducesBasis === true && l.amount > 0)');
  });
});

describe('the exception is reachable', () => {
  it('the promotion form has a switch for it', () => {
    const form = readFileSync(
      join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AgencyPromotionFormPage.tsx'), 'utf8',
    );
    expect(form).toContain('Can be stacked with another promotion');
    expect(form).toContain('patch({ stackable: e.target.checked })');
  });

  it('the column defaults to false, so best-of is the rule and stacking is opted into', () => {
    const migration = readFileSync(join(__dirname, '..', '..', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS "stackable" BOOLEAN NOT NULL DEFAULT false');
  });

  it('creating a promotion without the flag means not stackable', () => {
    const svc = readFileSync(
      join(__dirname, '..', '..', 'src', 'agency-promotion', 'agency-promotion.service.ts'), 'utf8',
    );
    expect(svc).toContain('stackable: dto.stackable === true,');
  });

  it('turning it on is written to the audit log', () => {
    const svc = readFileSync(
      join(__dirname, '..', '..', 'src', 'agency-promotion', 'agency-promotion.service.ts'), 'utf8',
    );
    expect(svc).toMatch(/track\('stackable'/);
  });
});

describe('the sentence a person reads', () => {
  it('names the offer that won', () => {
    expect(displacedReason({ label: 'Year-end cash back', amount: 120_000 }))
      .toBe('Promotions do not stack — a better offer applies (Year-end cash back)');
  });
});
