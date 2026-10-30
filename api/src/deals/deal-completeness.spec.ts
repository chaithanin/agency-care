import {
  INCOMPLETE_GRACE_DAYS, NUDGE_CRON, NUDGE_HOUR, NUDGE_MINUTE, incompleteDays,
  matchesMissingFilter, missingDealFields, nudgeBody, nudgeDue,
} from './deal-completeness';

/**
 * "Force seller to fill all information in the deals … every 1 hour a notification" (owner,
 * 2026-10-26).
 *
 * Before this, "Missing info" on the board checked TWO fields on the customer while the label said
 * missing info. One definition now, shared by the filter, the card badge and the hourly nudge.
 */

const complete = {
  dealType: 'sale', customerPhone: '0812345678', leadId: 'l1', saleId: 'u1',
  interestedProjects: ['Marina'], quotaCategory: 'Foreign Quota', unitCount: 1,
  sellingPrice: 5_000_000, nextFollowUpAt: new Date('2026-11-01'),
};
const lead = { nationality: 'Russia', qualBudget: '5–8 MB' };
const keys = (d: Parameters<typeof missingDealFields>[0], l: Parameters<typeof missingDealFields>[1]) =>
  missingDealFields(d, l).map((m) => m.key);

describe('a complete deal', () => {
  it('is missing nothing', () => {
    expect(missingDealFields(complete, lead)).toEqual([]);
  });
});

describe('what is required', () => {
  it.each([
    ['customerPhone', { customerPhone: null }],
    ['customerPhone', { customerPhone: '   ' }],
    ['saleId', { saleId: null }],
    ['interestedProjects', { interestedProjects: [] }],
    ['quotaCategory', { quotaCategory: '' }],
    ['unitCount', { unitCount: 0 }],
    ['sellingPrice', { sellingPrice: null }],
    ['nextFollowUp', { nextFollowUpAt: null }],
  ])('%s', (key, patch) => {
    expect(keys({ ...complete, ...patch }, lead)).toContain(key);
  });

  it('the customer field, which lives on the lead', () => {
    expect(keys(complete, { nationality: null, qualBudget: '5–8 MB' })).toContain('nationality');
  });

  it('budget is NOT required (owner, 2026-10-30), however it was typed', () => {
    // Measured, not argued: blank on 498 of 532 incomplete deals but the ONLY blank on 61, and
    // nothing in the app reads it. Nationality frees 4 on its own and WAS kept, because the
    // Closed Deals report filters on it. The field still exists and is still saved.
    for (const qualBudget of [null, '', '5 MB', '5–8 MB', 'whatever']) {
      expect(keys(complete, { nationality: 'Russia', qualBudget })).not.toContain('budget');
    }
  });

  it('a deal with NO customer is missing the customer fields too, not excused from them', () => {
    // the loophole a `lead ? check : skip` leaves open
    const k = keys({ ...complete, leadId: null }, null);
    expect(k).toContain('customer');
    expect(k).toContain('nationality');
  });
});

describe('what is deliberately NOT required', () => {
  it('an agency — a walk-in has none, and demanding one invents data', () => {
    expect(keys(complete, lead)).not.toContain('agencyId');
  });

  it('a closer', () => {
    expect(keys(complete, lead)).not.toContain('closerId');
  });
});

describe('the money field follows the kind of deal', () => {
  it('a sale needs a selling price and is not asked for rent', () => {
    const k = keys({ ...complete, sellingPrice: null }, lead);
    expect(k).toContain('sellingPrice');
    expect(k).not.toContain('rentMonthly');
  });

  it('a rental needs rent and a term, and is NOT asked for a selling price', () => {
    // otherwise a complete rental sits on the incomplete list forever
    const rental = { ...complete, dealType: 'rental', sellingPrice: null, rentMonthly: 40_000, rentMonths: 12 };
    expect(missingDealFields(rental, lead)).toEqual([]);
    expect(keys({ ...rental, rentMonths: 0 }, lead)).toEqual(['rentMonths']);
  });
});

describe('the filter', () => {
  const missing = missingDealFields({ ...complete, customerPhone: null }, { nationality: null, qualBudget: null });

  it('any matches anything blank', () => {
    expect(matchesMissingFilter(missing, 'any')).toBe(true);
  });

  it('deal and customer separate the two sides', () => {
    expect(matchesMissingFilter(missing, 'deal')).toBe(true);
    expect(matchesMissingFilter(missing, 'customer')).toBe(true);
    const onlyCustomer = missingDealFields(complete, { nationality: null, qualBudget: '5–8 MB' });
    expect(matchesMissingFilter(onlyCustomer, 'deal')).toBe(false);
    expect(matchesMissingFilter(onlyCustomer, 'customer')).toBe(true);
  });

  it('the two original values still work on their own', () => {
    expect(matchesMissingFilter(missing, 'nationality')).toBe(true);
    expect(matchesMissingFilter(missingDealFields(complete, { nationality: 'Russia', qualBudget: null }), 'nationality')).toBe(false);
  });

  it('a complete deal matches no filter at all', () => {
    for (const f of ['any', 'deal', 'customer', 'nationality']) {
      expect(matchesMissingFilter([], f)).toBe(false);
    }
  });
});

describe('the nudge runs once a day, in working hours', () => {
  it('one message a day, not ten (owner, 2026-10-30)', () => {
    // Relaxing the field list frees 196 of 532 deals and still leaves every seller holding at
    // least one, so each would have been buzzed ten times a day regardless. The cadence was the
    // problem. A cron with a fixed hour cannot fire hourly, whatever anybody later believes.
    expect(NUDGE_CRON).toBe(`${NUDGE_MINUTE} ${NUDGE_HOUR} * * *`);
    expect(NUDGE_CRON).not.toMatch(/^\S+ \*/);
  });

  it('never at night — a notification at 03:00 is an alarm clock', () => {
    expect(NUDGE_HOUR).toBeGreaterThanOrEqual(9);
    expect(NUDGE_HOUR).toBeLessThanOrEqual(18);
  });

  it('the message names what is blank and caps the list', () => {
    const m = missingDealFields({ dealType: 'sale' }, null);
    const body = nudgeBody('Sukhumvit 2BR', m);
    expect(body).toMatch(/^Sukhumvit 2BR — still missing: /);
    expect(body.split(',').length).toBeLessThanOrEqual(4); // three names, then "and N more"
    expect(body).toMatch(/and \d+ more/);
  });

  it('a short list is named in full, with no "more"', () => {
    expect(nudgeBody('D', [{ key: 'saleId', label: 'Salesperson', on: 'deal' }]))
      .toBe('D — still missing: Salesperson');
  });
});

describe('the three-day grace, measured from when it started being incomplete', () => {
  const now = new Date('2026-10-26T08:00:00.000Z');
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

  it('a deal the job has not stamped yet is never chased on that same run', () => {
    // it is incomplete because nobody has finished typing; reminding them now is how this gets muted
    expect(nudgeDue(null, now)).toBe(false);
    expect(nudgeDue(undefined, now)).toBe(false);
  });

  it('not due before the grace period is up', () => {
    expect(nudgeDue(daysAgo(0), now)).toBe(false);
    expect(nudgeDue(daysAgo(1), now)).toBe(false);
    expect(nudgeDue(daysAgo(13.9), now)).toBe(false);
  });

  it('due at exactly the grace length, and after', () => {
    expect(nudgeDue(daysAgo(14), now)).toBe(true);
    expect(nudgeDue(daysAgo(30), now)).toBe(true);
  });

  it('and an explicit shorter grace still works, for when the backlog is cleared', () => {
    expect(nudgeDue(daysAgo(3), now, 3)).toBe(true);
  });

  it('a stamp in the future is not due — a clock skew must not chase anybody', () => {
    expect(nudgeDue(new Date(now.getTime() + 86_400_000), now)).toBe(false);
  });

  it('an unparseable stamp is not due, rather than NaN turning into "chase everyone"', () => {
    expect(nudgeDue('not a date', now)).toBe(false);
  });

  it('reads an ISO string as well as a Date, because Prisma hands back either', () => {
    expect(nudgeDue(daysAgo(15).toISOString(), now)).toBe(true);
  });

  it('counts whole days for the message', () => {
    expect(incompleteDays(daysAgo(3), now)).toBe(3);
    expect(incompleteDays(daysAgo(3.9), now)).toBe(3);
    expect(incompleteDays(daysAgo(0.5), now)).toBe(0);
  });

  it('the grace is fourteen days, as asked', () => {
    // Three days until 2026-10-27, when the owner said to extend it. The number is now tunable
    // with DEAL_GRACE_DAYS; this is the default, and test/deals/grace-days.spec.ts covers the rest.
    expect(INCOMPLETE_GRACE_DAYS).toBe(14);
  });
});
