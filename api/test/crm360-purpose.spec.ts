import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { purposeTokens } from '../src/crm360/crm360.service';

/**
 * "Top purpose" was counting how people arrived, not why they came (2026-10-06).
 *
 * `office_visits.purpose` is a comma string whose FIRST token is the ENTRY TYPE and whose remaining
 * tokens are the Purpose-of-Visit chips:
 *
 *   "agency_appointment,sign_contract,collect_cheque"
 *    ^^^^^^^^^^^^^^^^^^ how they arrived     ^^^^^^^ why they came
 *
 * The service read the whole string for the "Top purpose" KPI and the Purpose × PIC matrix, so an
 * entry type competed for the top slot against real purposes — and since the entry types are few
 * and every visit has exactly one, they won easily. A dashboard heading reading "why they came"
 * could answer "agency_appointment".
 *
 * The share was wrong too, in a quieter way: `topPurposePct` divides by the total token count, which
 * included one entry token per visit. Every real purpose's share of the talk was understated, and
 * the shares could not add up to 100%.
 *
 * Four other sites in the same file already filtered through PURPOSE_LABELS and were correct. They
 * now use the same helper, so the broken idiom is not the one a reader copies.
 */

const SERVICE = readFileSync(join(__dirname, '..', 'src', 'crm360', 'crm360.service.ts'), 'utf8');

describe('what counts as a purpose', () => {
  it('keeps the purposes', () => {
    expect(purposeTokens('sign_contract,collect_cheque')).toEqual(['sign_contract', 'collect_cheque']);
  });

  it('drops the entry type that leads the string', () => {
    for (const entry of ['agency_appointment', 'walk_in', 'online', 'new_agency', 'call']) {
      expect(purposeTokens(`${entry},sign_contract`)).toEqual(['sign_contract']);
    }
  });

  it('a visit with an entry type and nothing else has no purpose at all', () => {
    // Not "one purpose called walk_in". None.
    expect(purposeTokens('walk_in')).toEqual([]);
  });

  it('tolerates spacing, empties and a missing value', () => {
    expect(purposeTokens(' walk_in , sign_contract , ')).toEqual(['sign_contract']);
    expect(purposeTokens('')).toEqual([]);
    expect(purposeTokens(null)).toEqual([]);
    expect(purposeTokens(undefined)).toEqual([]);
  });

  it('drops a token the label list has never been taught, rather than showing a raw key', () => {
    expect(purposeTokens('sign_contract,some_new_chip')).toEqual(['sign_contract']);
  });
});

describe('what the old reading produced', () => {
  // The previous code, reinstated, on three visits that arrived by appointment and talked about
  // two things each.
  const visits = [
    'agency_appointment,sign_contract',
    'agency_appointment,sign_contract',
    'agency_appointment,collect_cheque',
  ];
  const countOf = (tokens: (p: string) => string[]) => {
    const m = new Map<string, number>();
    for (const v of visits) for (const t of tokens(v)) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  };
  const rawTokens = (p: string) => p.split(',').map((s) => s.trim()).filter(Boolean);

  it('the top "purpose" was the entry type', () => {
    const old = [...countOf(rawTokens).entries()].sort((a, b) => b[1] - a[1]);
    expect(old[0][0]).toBe('agency_appointment');
    const now = [...countOf(purposeTokens).entries()].sort((a, b) => b[1] - a[1]);
    expect(now[0][0]).toBe('sign_contract');
  });

  it('and the share of talk was understated', () => {
    const share = (m: Map<string, number>, k: string) => {
      const total = [...m.values()].reduce((a, b) => a + b, 0);
      return Math.round(((m.get(k) ?? 0) / total) * 100);
    };
    // sign_contract is 2 of the 3 real purpose hits = 67%, not 2 of the 6 raw tokens = 33%.
    expect(share(countOf(rawTokens), 'sign_contract')).toBe(33);
    expect(share(countOf(purposeTokens), 'sign_contract')).toBe(67);
  });
});

describe('the KPI the dashboard actually prints', () => {
  /**
   * Driving the service, not the helper. The tests above would stay green if the KPI stopped
   * calling `purposeTokens`, which is the whole defect — only a string match caught that, so this
   * block asserts the figure itself.
   *
   * Every model answers with nothing except officeVisit, which answers with the visits under test.
   */
  const serviceWith = (visits: Record<string, unknown>[]) => {
    const empty = {
      findMany: async () => [],
      findFirst: async () => null,
      findUnique: async () => null,
      count: async () => 0,
    };
    const prisma = new Proxy({} as Record<string, unknown>, {
      get: (_t, model) => (model === 'officeVisit' ? { ...empty, findMany: async () => visits } : empty),
    });
    // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-unsafe-assignment
    const { Crm360Service } = require('../src/crm360/crm360.service');
    return new Crm360Service(prisma);
  };
  const user = { id: 'u1', role: 'admin' };

  const visit = (purpose: string) => ({
    id: Math.random().toString(36).slice(2), purpose, saleId: 'u1', saleIds: ['u1'],
    agencyId: null, interestedProjects: [], interestedQuota: null, visitAt: new Date(),
  });

  it('reports a purpose, not how the visitor arrived', async () => {
    const res = await serviceWith([
      visit('agency_appointment,sign_contract'),
      visit('agency_appointment,sign_contract'),
      visit('agency_appointment,collect_cheque'),
    ]).daily(user, { all: '1' });
    expect(res.kpis.topPurpose).toBe('Sign Contract');
    // 2 of the 3 purpose hits. Over the raw tokens it was 2 of 6.
    expect(res.kpis.topPurposePct).toBe(67);
  });

  it('visits that recorded no purpose leave the KPI empty rather than naming an entry type', async () => {
    const res = await serviceWith([visit('walk_in'), visit('online')]).daily(user, { all: '1' });
    expect(res.kpis.topPurpose).toBeNull();
    expect(res.kpis.topPurposePct).toBe(0);
  });
});

describe('one idiom in the file', () => {
  it('the KPI site goes through the helper', () => {
    expect(SERVICE).toContain('for (const raw of purposeTokens(v.purpose))');
  });

  it('nothing splits the purpose string for its labels any more', () => {
    // The entry type is still read BY POSITION on purpose (isNewAgencyEntry, meetingModeOf) - that
    // is what the first token is for. What must not come back is label-counting over raw tokens.
    expect(SERVICE).not.toContain(".map((t) => PURPOSE_LABELS[t]).filter(Boolean)");
    expect(SERVICE).toContain("String(v.purpose ?? '').split(',')[0]?.trim() === 'new_agency'");
  });

  it('every label list in the file is the one map', () => {
    const literals = SERVICE.match(/'(buy_condo|sign_contract|collect_cheque)'/g) ?? [];
    // Only the PURPOSE_LABELS definition itself, plus this file's own doc comments, mention them.
    expect(literals.length).toBeLessThanOrEqual(3);
  });
});
