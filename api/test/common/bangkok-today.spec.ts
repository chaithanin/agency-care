import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BUSINESS_TIME_ZONE, bangkokToday } from '../../src/common/day-range';
import { bangkokToday as fromRateRules } from '../../src/commission/agency-rate.rules';
import { commissionDue } from '../../src/commission/commission-due';

/**
 * One "today", because the business is in one place (2026-10-06).
 *
 * There were three notions of today in api/src, and for the seven hours between 00:00 and 07:00
 * Bangkok time two of them returned YESTERDAY:
 *
 *   new Date().toISOString().slice(0, 10)                       UTC today
 *   new Date(now.getTime() + 7 * 3600 * 1000).toISOString()     a hand-rolled +7
 *   new Date().toLocaleDateString('sv-SE', { timeZone })        Bangkok today
 *
 * Two files in the SAME feature disagreed: `agency-rate.rules` judged an agreement expired against
 * Bangkok's date, and `commission-due` judged a commission overdue against UTC's. Same screen, same
 * figures, different days, every night.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('what day it is where the business is', () => {
  it('uses the IANA zone, not an offset', () => {
    // An offset is how the next copy of this ends up with an offset too — and it is wrong anywhere
    // that observes daylight saving.
    expect(BUSINESS_TIME_ZONE).toBe('Asia/Bangkok');
    // The FUNCTION BODY, not the file: the doc comment above it quotes the old +7 approach on
    // purpose, and an assertion over the whole file was catching that prose.
    const src = SRC('common', 'day-range.ts');
    const at = src.indexOf('export function bangkokToday');
    const body = src.slice(at, src.indexOf('}', at) + 1);
    expect(body).toContain('toLocaleDateString');
    expect(body).toContain('BUSINESS_TIME_ZONE');
    expect(body).not.toContain('3600');
  });

  it('is yyyy-mm-dd', () => {
    expect(bangkokToday(new Date('2026-10-06T02:00:00.000Z'))).toBe('2026-10-06');
  });

  it('is already tomorrow when UTC still says today — the seven-hour gap', () => {
    // 19:00 UTC is 02:00 the next morning in Bangkok. UTC's answer is a day behind for anyone
    // looking at the screen in Thailand.
    const at = new Date('2026-10-06T19:00:00.000Z');
    expect(at.toISOString().slice(0, 10)).toBe('2026-10-06');
    expect(bangkokToday(at)).toBe('2026-10-07');
  });

  it('agrees with UTC for the rest of the day', () => {
    const at = new Date('2026-10-06T10:00:00.000Z'); // 17:00 Bangkok
    expect(bangkokToday(at)).toBe(at.toISOString().slice(0, 10));
  });

  it('crosses a month end at Bangkok midnight, not UTC midnight', () => {
    expect(bangkokToday(new Date('2026-10-31T17:00:00.000Z'))).toBe('2026-11-01');
    expect(bangkokToday(new Date('2026-10-31T16:59:59.000Z'))).toBe('2026-10-31');
  });

  it('crosses a year end the same way', () => {
    expect(bangkokToday(new Date('2026-12-31T17:00:00.000Z'))).toBe('2027-01-01');
  });

  it('matches what the old hand-rolled +7 produced, so nothing shifts by accident', () => {
    // The replacement must not change the answer for Thailand, only where it comes from.
    for (const iso of ['2026-10-06T19:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-06-30T16:59:00.000Z']) {
      const now = new Date(iso);
      const oldWay = new Date(now.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
      expect(bangkokToday(now)).toBe(oldWay);
    }
  });
});

describe('the commission feature now agrees with itself', () => {
  it('both files use the same function', () => {
    expect(fromRateRules).toBe(bangkokToday);
  });

  it('commission-due defaults to Bangkok today, not UTC', () => {
    expect(SRC('commission', 'commission-due.ts')).toContain('today: string = bangkokToday(),');
    expect(SRC('commission', 'commission-due.ts')).not.toContain("new Date().toISOString().slice(0, 10)");
  });

  it('an explicit today still wins, so the rule stays testable', () => {
    // Contract 1 Oct, due 8 Oct. On the 9th it is one day overdue, whoever is asking.
    const due = commissionDue(
      { recipientType: 'agency', status: 'pending' },
      '2026-10-01',
      '2026-10-09',
    );
    expect(due.dueDate).toBe('2026-10-08');
    expect(due.state).toBe('overdue');
    expect(due.daysOverdue).toBe(1);
  });

  it('is not overdue on its due date', () => {
    const due = commissionDue(
      { recipientType: 'agency', status: 'pending' },
      '2026-10-01',
      '2026-10-08',
    );
    expect(due.state).toBe('due');
  });
});

describe('nobody keeps their own copy any more', () => {
  const noLocalCopy = [
    ['agency-matrix', 'agency-matrix.service.ts'],
    ['appointment', 'appointment.controller.ts'],
    ['commission', 'agency-rate.rules.ts'],
  ] as const;

  for (const parts of noLocalCopy) {
    it(`${parts[0]} imports it instead of rolling its own`, () => {
      const src = SRC(...parts);
      expect(src).toContain("from '../common/day-range'");
      // No local re-implementation left. Checked as whole expressions so a mention in a comment
      // does not fail the test.
      expect(src).not.toContain("new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' })");
      expect(src).not.toContain('now.getTime() + 7 * 3600 * 1000');
    });
  }
});
