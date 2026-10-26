import { ambiguityMessage, dealToSync, syncAuditNote } from './deal-sync.rules';

/**
 * "Sync /plans?tab=office into the deals pipeline" (owner, 2026-10-26).
 *
 * The sync already existed and already moved a card. What it moved was EVERY non-deleted deal the
 * customer had, with one `updateMany` keyed on the lead — so a visit about one unit dragged the
 * other unit's deal to the same stage, and nothing on either card said why. A customer buying two
 * units is ordinary here, and so was the bug.
 */

describe('which deal a visit moves', () => {
  it('the one the visit names, when it names one', () => {
    expect(dealToSync('d1', ['d1', 'd2'])).toEqual({ kind: 'named', dealId: 'd1' });
  });

  it('honours a named deal even when it is not among the customer\'s', () => {
    // the visit is the record of what happened; a deal moved to another customer is somebody's
    // data to fix, not a reason to move a different card instead
    expect(dealToSync('d9', ['d1'])).toEqual({ kind: 'named', dealId: 'd9' });
  });

  it('the only deal, when the customer has exactly one', () => {
    expect(dealToSync(null, ['d1'])).toEqual({ kind: 'only', dealId: 'd1' });
  });

  it('NOTHING when the customer has two and the visit names neither', () => {
    // this is the bug: it used to move both
    expect(dealToSync(null, ['d1', 'd2'])).toEqual({ kind: 'ambiguous', dealIds: ['d1', 'd2'] });
  });

  it('nothing to move when the customer has no deals', () => {
    expect(dealToSync(null, [])).toEqual({ kind: 'none' });
    expect(dealToSync('', [])).toEqual({ kind: 'none' });
  });

  it('a duplicated id is one deal, not an ambiguity', () => {
    expect(dealToSync(null, ['d1', 'd1'])).toEqual({ kind: 'only', dealId: 'd1' });
  });

  it('ignores blanks in the list rather than counting them as deals', () => {
    expect(dealToSync(null, ['d1', '', ''])).toEqual({ kind: 'only', dealId: 'd1' });
  });
});

describe('what it says afterwards', () => {
  it('the timeline note names the visit and the status that moved the card', () => {
    expect(syncAuditNote('OV-20261026-001', 'Negotiating'))
      .toBe('Moved by office visit OV-20261026-001 — report status "Negotiating"');
  });

  it('an unnumbered visit still produces a readable note', () => {
    expect(syncAuditNote(null, 'Negotiating')).toContain('(unnumbered)');
  });

  it('the ambiguity message says what to do about it', () => {
    const m = ambiguityMessage(3);
    expect(m).toContain('3 open deals');
    expect(m).toMatch(/Link the visit to a deal/);
  });
});
