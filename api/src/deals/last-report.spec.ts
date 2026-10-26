import { LAST_REPORT_BASIS, hasReportContent, pickLastReport } from './last-report';

/**
 * "Add last report to the deal view" (owner, 2026-10-26).
 *
 * The trap is that an office visit row exists from the moment a customer arrives, before anybody
 * has written anything. Taking "the most recent visit" would therefore show an empty report far
 * more often than a real one, and an empty report reads as "the report said nothing".
 */

const visit = (o: Partial<Parameters<typeof pickLastReport>[0][number]> & { id: string; visitAt: string }) => ({
  bookingId: null, leadId: null, note: null, result: null, feedback: null, problemHelp: null,
  nextAction: null, discussionTopics: [], ...o,
});

describe('what counts as a report', () => {
  it('an arrival with every field blank is not one', () => {
    expect(hasReportContent(visit({ id: 'v1', visitAt: '2026-10-25T03:00:00Z' }))).toBe(false);
  });

  it('whitespace is not content either', () => {
    expect(hasReportContent(visit({ id: 'v1', visitAt: '2026-10-25T03:00:00Z', note: '   ' }))).toBe(false);
  });

  it('any one written field makes it a report', () => {
    for (const field of ['note', 'result', 'feedback', 'problemHelp', 'nextAction'] as const) {
      expect(hasReportContent(visit({ id: 'v1', visitAt: '2026-10-25T03:00:00Z', [field]: 'something' }))).toBe(true);
    }
  });

  it('discussion topics alone count — they are what somebody recorded', () => {
    expect(hasReportContent(visit({ id: 'v1', visitAt: '2026-10-25T03:00:00Z', discussionTopics: ['Price'] }))).toBe(true);
  });
});

describe('which report is "the last" one', () => {
  it('the newest visit that has something written, not simply the newest visit', () => {
    const { report } = pickLastReport([
      visit({ id: 'arrival', visitAt: '2026-10-25T03:00:00Z', bookingId: 'd1' }),
      visit({ id: 'real', visitAt: '2026-10-20T03:00:00Z', bookingId: 'd1', result: 'Wants the 12th floor' }),
    ], 'd1');
    expect(report?.id).toBe('real');
  });

  it('a report on THIS deal wins over a newer one on the customer', () => {
    // the customer may have been in about something else entirely
    const { report } = pickLastReport([
      visit({ id: 'other-deal', visitAt: '2026-10-25T03:00:00Z', leadId: 'l1', result: 'Asked about a different project' }),
      visit({ id: 'this-deal', visitAt: '2026-10-10T03:00:00Z', bookingId: 'd1', result: 'Negotiating the discount' }),
    ], 'd1');
    expect(report?.id).toBe('this-deal');
  });

  it('falls back to the customer when nothing was written against the deal', () => {
    const { report } = pickLastReport([
      visit({ id: 'cust', visitAt: '2026-10-25T03:00:00Z', leadId: 'l1', note: 'Called in' }),
    ], 'd1');
    expect(report?.id).toBe('cust');
  });

  it('is null when nobody has written anything at all', () => {
    const { report } = pickLastReport([visit({ id: 'a', visitAt: '2026-10-25T03:00:00Z', bookingId: 'd1' })], 'd1');
    expect(report).toBeNull();
  });

  it('survives an empty list', () => {
    expect(pickLastReport([], 'd1')).toEqual({ report: null, unreportedVisits: 0 });
  });
});

describe('visits nobody wrote up are counted, not hidden', () => {
  it('says how many happened with nothing written', () => {
    const { report, unreportedVisits } = pickLastReport([
      visit({ id: 'a', visitAt: '2026-10-25T03:00:00Z', bookingId: 'd1' }),
      visit({ id: 'b', visitAt: '2026-10-24T03:00:00Z', bookingId: 'd1' }),
      visit({ id: 'c', visitAt: '2026-10-23T03:00:00Z', bookingId: 'd1', result: 'Discussed payment plan' }),
    ], 'd1');
    expect(report?.id).toBe('c');
    expect(unreportedVisits).toBe(2);
  });

  it('counts them even when there is no report at all to show', () => {
    expect(pickLastReport([
      visit({ id: 'a', visitAt: '2026-10-25T03:00:00Z' }),
      visit({ id: 'b', visitAt: '2026-10-24T03:00:00Z' }),
    ], 'd1').unreportedVisits).toBe(2);
  });

  it('and the basis says a blank section is not a blank report', () => {
    expect(LAST_REPORT_BASIS).toMatch(/counted\s+separately/);
  });
});
