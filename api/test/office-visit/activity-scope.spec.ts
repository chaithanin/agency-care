import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AGENCY_ENTRY_KEYS, CUSTOMER_ENTRY_KEYS,
  activityScope, closerFor, closerLabel,
} from '../../src/office-visit/activity-scope';
import { dealToSync } from '../../src/office-visit/deal-sync.rules';

/**
 * Splitting the Office Visits report in two (owner, 2026-10-29: "separate between agency report
 * visit or calls or any activities to customer report, now all reports come together"), showing
 * the closer's name, and linking each row to its deal.
 *
 * The three asks share one risk: a report that quietly loses rows, or shows a name that means
 * something other than what the reader thinks it means. These assertions are about that.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);

describe('which report a row belongs in', () => {
  it.each([
    ['agency_appointment', 'agency'],
    ['agency_no_appointment', 'agency'],
    ['new_agency', 'agency'],
    ['old_customer', 'customer'],
    ['online', 'customer'],
    ['direct_call', 'customer'],
  ])('%s → %s', (purpose, expected) => {
    expect(activityScope(purpose)).toBe(expected);
  });

  it('reads the entry token out of a full purpose string', () => {
    expect(activityScope('agency_appointment,buy_condo')).toBe('agency');
    expect(activityScope('old_customer,payment_condo,collect_receipt')).toBe('customer');
  });

  it('classifies legacy rows, because the report covers history', () => {
    expect(activityScope('agency_brings')).toBe('agency');
    expect(activityScope('agency')).toBe('agency');
    expect(activityScope('walk_in')).toBe('customer');
    expect(activityScope('repeat_customer')).toBe('customer');
  });

  it('files a row with no entry token under neither, rather than guessing', () => {
    // a purpose says what was done, not who it was with
    expect(activityScope('sign_agreement,collect_cheque')).toBe('unclassified');
    expect(activityScope('')).toBe('unclassified');
    expect(activityScope(null)).toBe('unclassified');
    expect(activityScope(undefined)).toBe('unclassified');
  });

  it('never puts one row in both groups', () => {
    const overlap = AGENCY_ENTRY_KEYS.filter((k) => (CUSTOMER_ENTRY_KEYS as readonly string[]).includes(k));
    expect(overlap).toEqual([]);
  });

  it('covers every entry type the form offers — a new one must be classified on purpose', () => {
    // read from the form's own list so adding a type there and forgetting this file fails here
    const src = readFileSync(repo('web', 'src', 'api', 'officeVisits.ts'), 'utf8');
    const block = src.slice(src.indexOf('export const ENTRY_TYPES'), src.indexOf('export const HEARD_CHANNELS'));
    const keys = [...block.matchAll(/\{ key: '([a-z_]+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThanOrEqual(6);
    for (const k of keys) {
      expect(activityScope(k)).not.toBe('unclassified');
    }
  });

  it('the two groups and the unclassified group add up to the whole report', () => {
    const rows = ['agency_appointment,buy_condo', 'old_customer', 'direct_call', 'sign_contract', 'new_agency'];
    const counts = { agency: 0, customer: 0, unclassified: 0 };
    for (const p of rows) counts[activityScope(p)] += 1;
    expect(counts.agency + counts.customer + counts.unclassified).toBe(rows.length);
    expect(counts).toEqual({ agency: 2, customer: 2, unclassified: 1 });
  });
});

describe('whose closer is on the row', () => {
  it('the one the visit named, when it named one', () => {
    expect(closerFor('u-visit', 'u-deal')).toEqual({ closerId: 'u-visit', source: 'visit' });
  });

  it("the deal's closer when the visit named nobody — which is why the column was always a dash", () => {
    expect(closerFor(null, 'u-deal')).toEqual({ closerId: 'u-deal', source: 'deal' });
  });

  it('nobody, when there is nobody', () => {
    expect(closerFor(null, null)).toEqual({ closerId: null, source: null });
    expect(closerFor(undefined, undefined)).toEqual({ closerId: null, source: null });
  });

  it('an inherited name is written as inherited, so it cannot be read as "was at this meeting"', () => {
    expect(closerLabel('Anna', 'deal')).toBe('Anna (deal closer)');
    expect(closerLabel('Anna', 'visit')).toBe('Anna');
    expect(closerLabel(null, 'deal')).toBe('-');
  });
});

describe('the deal a row links to is the deal the status sync would move', () => {
  // one definition, reused: a link that pointed somewhere the sync would not have moved would
  // make the report and the Kanban board disagree with no way to tell which was lying
  it('the deal the visit names', () => {
    expect(dealToSync('bk-1', ['bk-2', 'bk-3'])).toEqual({ kind: 'named', dealId: 'bk-1' });
  });

  it("the customer's only deal when the visit names none", () => {
    expect(dealToSync(null, ['bk-2'])).toEqual({ kind: 'only', dealId: 'bk-2' });
  });

  it('nothing at all when the customer has several and the visit names none', () => {
    expect(dealToSync(null, ['bk-2', 'bk-3'])).toEqual({ kind: 'ambiguous', dealIds: ['bk-2', 'bk-3'] });
  });

  it('nothing when there is no deal', () => {
    expect(dealToSync(null, [])).toEqual({ kind: 'none' });
  });
});

describe('the server, not the page, decides all three', () => {
  const SERVICE = readFileSync(repo('api', 'src', 'office-visit', 'office-visit.service.ts'), 'utf8');
  const PAGE = readFileSync(repo('web', 'src', 'pages', 'OfficeVisitsPage.tsx'), 'utf8');

  it('every row is labelled and linked where the data is', () => {
    expect(SERVICE).toMatch(/activityScope: activityScope\(r\.purpose\)/);
    expect(SERVICE).toMatch(/closerFor\(r\.closerId, link\?\.deal\?\.closerId\)/);
    expect(SERVICE).toMatch(/dealId: link\?\.deal\?\.id/);
  });

  it('and the deal link goes through the SAME rule as the status sync', () => {
    expect(SERVICE).toMatch(/dealToSync\(r\.bookingId/);
  });

  it('the page filters, and does not form a second opinion about what an agency activity is', () => {
    expect(PAGE).toMatch(/r\.activityScope \?\? 'unclassified'/);
    // no entry-token list on the page: that list lives in exactly one file
    expect(PAGE).not.toMatch(/agency_no_appointment/);
  });

  it('what is exported is what is on screen, filter included', () => {
    expect(PAGE).toMatch(/if \(!visible\.length\) return;/);
    expect(PAGE).toMatch(/visible\.map\(\(r\) => \(\{/);
  });
});

describe('the exported PDF still fits the page', () => {
  const PDF = readFileSync(repo('web', 'src', 'utils', 'exportOfficeVisitsPdf.ts'), 'utf8');

  it('one width per column, and they fit A4 landscape', () => {
    const head = PDF.slice(PDF.indexOf('head: [['), PDF.indexOf('body:'));
    const columns = [...head.matchAll(/'/g)].length / 2;
    const widths = [...PDF.matchAll(/cellWidth: (\d+)/g)].map((m) => Number(m[1]));
    expect(widths).toHaveLength(columns);
    // 297mm page − 2×10mm margin
    expect(widths.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(277);
  });

  it('the status colouring still points at the Status column after Deal pushed it right', () => {
    const head = PDF.slice(PDF.indexOf('head: [['), PDF.indexOf('body:'));
    const labels = [...head.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const idx = Number(PDF.match(/const STATUS_IDX = (\d+)/)![1]);
    expect(labels[idx]).toBe('Status');
    expect(labels).toContain('Deal');
  });
});

describe('the generic page export prints a status once', () => {
  const EXPORT = readFileSync(repo('web', 'src', 'utils', 'pageExport.ts'), 'utf8');

  it('drops the hidden duplicate that made it read "Completed✓ Completed"', () => {
    // 2026-11-18: the skip list became a constant, and gained avatars (a face's initials)
    expect(EXPORT).toContain("export const EXPORT_SKIP = '.pdf-only, .MuiAvatar-root';");
    expect(EXPORT).toMatch(/querySelectorAll\(EXPORT_SKIP\)/);
    expect(EXPORT).toMatch(/cloneNode\(true\)/);
  });
});
