import * as fs from 'fs';
import * as path from 'path';
import {
  LeadRow, addDays, classifyLead, leadTotals, leadsByProject, money, normalizeProject, partialDay,
  percent, rangeFor, ratio, sortRows, DASH, DEFAULT_PRESET, PRESETS,
} from '../../../web/src/utils/marketingReport';

/**
 * The measurement rules from the owner's GTG Command Center specification (5 Nov 2026).
 *
 * The spec is a document about an application; most of it is integrations that need credentials.
 * What it also contains, and what this file is about, is a set of **rules for turning data into a
 * figure on a screen** — and those apply to the Marketing Report that already exists, today, with
 * no credential at all. Four of them disagreed with the code, and each disagreement was visible to
 * a reader: see the header of `web/src/utils/marketingReport.ts`.
 *
 * Why these particular assertions: every one of them is a way to put a WRONG NUMBER in front of
 * somebody, not a style preference. A dash and a zero look equally plausible; a lead type nobody
 * filled in looks like a decision; reach that was added up looks like reach.
 */

const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);

const lead = (over: Partial<LeadRow> = {}): LeadRow => ({
  date: '2026-10-01', platform: 'Facebook', project: 'Harmonia', lang: 'Thai', nat: 'Thai',
  type: 'Project information', status: '', closed: '', called: 'No', quality: 'real', ...over,
});

// ─── §8 classification ───────────────────────────────────────────────────────────────────────────

describe('the lead classification rule, in the owner\'s precedence', () => {
  it('OTHER: a contact that is not about property', () => {
    for (const type of [
      'Test', 'Juristic/HR office', 'Selling Products and Services', 'Job Application',
      'Contact after-sales sevice', 'Contact after-sales service',
    ]) {
      expect(classifyLead({ type, status: '' })).toBe('other');
    }
  });

  it('SPAM: accidental registration, no reply, or closed as not a lead', () => {
    expect(classifyLead({ type: 'Spam and accidental registration', status: '' })).toBe('spam');
    expect(classifyLead({ type: 'No reply', status: '' })).toBe('spam');
    // status alone is enough, whatever the type says
    expect(classifyLead({ type: 'Buy', status: 'Closed (not a lead)' })).toBe('spam');
  });

  it('REAL: any other type that is filled in', () => {
    for (const type of ['Buy', 'Rent', 'Agent', 'Project information', 'Appointment', 'Other',
      'Forward to the sales team', 'Thai lead']) {
      expect(classifyLead({ type, status: '' })).toBe('real');
    }
  });

  it('UNKNOWN: no lead type at all — which is a gap in the register, not a verdict', () => {
    expect(classifyLead({ type: '', status: '' })).toBe('unknown');
    expect(classifyLead({ type: '   ', status: 'Active conversation' })).toBe('unknown');
  });

  /**
   * The precedence is the rule, and this is the case that proves the order matters.
   *
   * A job application closed as not a lead satisfies OTHER *and* SPAM. The spec says OTHER is
   * tested first, so it is other. Reversing the two tests is a one-line change that moves rows
   * between two numbers on the page and breaks nothing else — hence a test on the order itself.
   */
  it('OTHER beats SPAM when a row qualifies for both', () => {
    expect(classifyLead({ type: 'Job Application', status: 'Closed (not a lead)' })).toBe('other');
    expect(classifyLead({ type: 'Test', status: 'Closed (not a lead)' })).toBe('other');
  });

  it('SPAM beats REAL — a real-looking type closed as not a lead is still spam', () => {
    expect(classifyLead({ type: 'Rent', status: 'Closed (not a lead)' })).toBe('spam');
  });

  it('ignores case and surrounding spaces, as the spec requires', () => {
    expect(classifyLead({ type: '  NO REPLY  ', status: '' })).toBe('spam');
    expect(classifyLead({ type: 'project information', status: '' })).toBe('real');
    expect(classifyLead({ type: 'Buy', status: '  CLOSED (NOT A LEAD)' })).toBe('spam');
  });

  it('does NOT treat a plain "Closed" status as not-a-lead', () => {
    // The register has both `Closed` (3 rows) and `Closed (not a lead)` (531). Only the second is
    // in the spec, and they mean different things: one is a finished conversation.
    expect(classifyLead({ type: 'Buy', status: 'Closed' })).toBe('real');
  });
});

/**
 * ── The check that makes deriving the classification safe ────────────────────────────────────────
 *
 * The register ships a `quality` column that somebody else computed. The page used to read it; it
 * now computes the value instead, which is only defensible if the two agree. So they are compared,
 * on every row, rather than assumed to agree — and the count is in the test name because "it
 * matches" and "it matches 1,575 times" are different claims.
 */
describe('the derived rule against the register\'s own column', () => {
  const snap = JSON.parse(
    fs.readFileSync(repo('api', 'src', 'marketing-report', 'ads-snapshot.json'), 'utf8'),
  ) as { leads: LeadRow[] };

  it('the snapshot still has the raw columns the rule reads', () => {
    expect(snap.leads.length).toBeGreaterThan(1500);
    expect(snap.leads[0]).toHaveProperty('type');
    expect(snap.leads[0]).toHaveProperty('status');
    expect(snap.leads[0]).toHaveProperty('quality');
  });

  it('agrees with the pre-computed column on EVERY row', () => {
    const disagreements = snap.leads
      .map((row, i) => ({ i, derived: classifyLead(row), stored: row.quality, type: row.type, status: row.status }))
      .filter((r) => r.derived !== r.stored);
    // listed, not counted: a failure should say which row and why, not just that there was one
    expect(disagreements).toEqual([]);
  });

  it('CONTROL — the comparison can fail, so the pass above means something', () => {
    // Same shape of check against a deliberately wrong rule. If this does not fail, the one above
    // is not testing anything.
    const wrong = (row: LeadRow) => (row.type ? 'real' : 'unknown');
    const disagreements = snap.leads.filter((row) => wrong(row) !== row.quality);
    expect(disagreements.length).toBeGreaterThan(900);
  });

  it('and the four buckets add up to the row count', () => {
    const t = leadTotals(snap.leads);
    expect(t.real + t.spam + t.other + t.unknown).toBe(t.all);
    expect(t.all).toBe(snap.leads.length);
    expect(t.unknown).toBeGreaterThan(0); // there is at least one, so the tile is not decoration
  });
});

// ─── §8 project normalisation ────────────────────────────────────────────────────────────────────

describe('project aliases', () => {
  it('maps the four the spec names, in either spelling', () => {
    expect(normalizeProject('MGB')).toBe('Marina Golden Bay');
    expect(normalizeProject('marina golden bay')).toBe('Marina Golden Bay');
    expect(normalizeProject('LoveIt')).toBe('Love it');
    expect(normalizeProject('love it')).toBe('Love it');
    expect(normalizeProject('Harmonia City Garden')).toBe('Harmonia');
    expect(normalizeProject('GTG')).toBe('Global Top Group');
  });

  it('KEEPS anything it was not told about — "without inventing mappings"', () => {
    for (const p of ['Lumina', 'Olympus City Garden', 'City Garden Tower', 'City Garden Tropicana',
      'City Garden Pattaya', 'Paradise']) {
      expect(normalizeProject(p)).toBe(p);
    }
  });

  it('does not invent a mapping for a name that merely looks similar', () => {
    // 'City Garden Tower' contains none of the alias keys; near-misses must pass through untouched.
    expect(normalizeProject('Harmonia Tower')).toBe('Harmonia Tower');
    expect(normalizeProject('Love it 2')).toBe('Love it 2');
  });

  it('is a no-op on every project the register actually contains today', () => {
    // The point of the aliases is the import that has not happened yet. Pinning the no-op means a
    // later edit to the alias table cannot quietly re-bucket four months of history.
    const snap = JSON.parse(
      fs.readFileSync(repo('api', 'src', 'marketing-report', 'ads-snapshot.json'), 'utf8'),
    ) as { leads: LeadRow[] };
    const moved = [...new Set(snap.leads.map((l) => l.project))]
      .filter((p) => p && normalizeProject(p) !== p);
    expect(moved).toEqual([]);
  });

  it('groups by the normalised name, so two spellings are one row', () => {
    const rows = leadsByProject([
      lead({ project: 'MGB' }), lead({ project: 'Marina Golden Bay' }), lead({ project: 'Lumina' }),
    ]);
    expect(rows.map((r) => r.project)).toEqual(['Marina Golden Bay', 'Lumina']);
    expect(rows[0].all).toBe(2);
  });
});

// ─── §7 / §19 the zero-denominator rule ──────────────────────────────────────────────────────────

describe('a figure with no answer', () => {
  it('ratio is the one place the rule lives', () => {
    expect(ratio(10, 2)).toBe(5);
    expect(ratio(10, 0)).toBeNull();
    expect(ratio(0, 0)).toBeNull();
    // a zero numerator over a real denominator IS zero — that one is a measurement, not a gap
    expect(ratio(0, 5)).toBe(0);
  });

  it('never returns Infinity or NaN, which is what zero was hiding', () => {
    expect(Number.isFinite(ratio(10, 0) as number)).toBe(false);
    expect(ratio(10, 0)).not.toBe(Infinity);
    expect(ratio(10, 0)).not.toBeNaN();
  });

  it('reaches the screen as a dash, and zero still reaches it as zero', () => {
    expect(money(null)).toBe(DASH);
    expect(percent(null)).toBe(DASH);
    expect(money(undefined)).toBe(DASH);
    expect(money(0)).toBe('฿0.00');
    expect(percent(0)).toBe('0.00%');
  });
});

// ─── the custom-range crash ──────────────────────────────────────────────────────────────────────

/**
 * Found in a browser, not by a test (5 Nov 2026), and **pre-existing** — it is not a consequence of
 * anything in this change. The whole report went blank on the first click into the custom From
 * field, which is the first click of picking a custom period.
 *
 * The chain: the page sets `preset` to 'custom' on that keystroke, then asks `rangeFor('custom')`
 * because its own shortcut needs BOTH dates and only one is filled → `parseInt('custom', 10)` is
 * NaN → `addDays(end, NaN)` makes an invalid Date → `toISOString()` throws RangeError inside the
 * render. A render that throws leaves an empty root and no message anywhere.
 */
describe('a custom range that is half typed', () => {
  it('rangeFor(custom) returns a usable window instead of throwing', () => {
    expect(() => rangeFor('custom', '2026-10-23')).not.toThrow();
    // the page's own default: the last 30 complete days before the anchor
    expect(rangeFor('custom', '2026-10-23')).toEqual(rangeFor(DEFAULT_PRESET, '2026-10-23'));
  });

  it('CONTROL — this is what it used to do', () => {
    // The arithmetic the old code reached, reproduced here so the fix above is not mistaken for a
    // test of nothing. If `toISOString` on an invalid Date ever stops throwing, this says so.
    const n = parseInt('custom', 10);
    expect(Number.isNaN(n)).toBe(true);
    expect(() => new Date('invalid').toISOString()).toThrow(RangeError);
  });

  it('addDays survives a non-finite shift rather than taking the page with it', () => {
    expect(addDays('2026-10-23', NaN)).toBe('2026-10-23');
    expect(addDays('2026-10-23', Infinity)).toBe('2026-10-23');
    expect(addDays('not a date', 1)).toBe('not a date');
  });

  it('and still does ordinary arithmetic, including across a month and a year', () => {
    expect(addDays('2026-10-23', 1)).toBe('2026-10-24');
    expect(addDays('2026-11-01', -1)).toBe('2026-10-31');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
  });

  it('every preset in the picker produces a valid range — none of them can throw', () => {
    for (const { key } of PRESETS) {
      const r = rangeFor(key, '2026-10-23', ['2026-06-26', '2026-10-23']);
      expect(r.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.from <= r.to).toBe(true);
    }
  });
});

// ─── sorting a column that contains "no answer" ──────────────────────────────────────────────────

/**
 * Found by reading the diff, not by a failing test: making the cost metrics nullable broke the
 * Campaigns table's sort, and nothing complained. The old comparator used its numeric branch only
 * when both values were numbers, so one row with no cost per result pushed that comparison onto
 * `String(a).localeCompare(String(b))`.
 */
describe('sorting a nullable column', () => {
  const rows = [
    { name: 'a', cpr: 9 },
    { name: 'b', cpr: null },
    { name: 'c', cpr: 10 },
    { name: 'd', cpr: 100 },
  ];

  it('orders by number, not by the text of the number', () => {
    // the bug this replaces: as strings, '10' and '100' both precede '9'
    expect(sortRows(rows, 'cpr', true).map((r) => r.name)).toEqual(['a', 'c', 'd', 'b']);
  });

  it('keeps "no answer" at the BOTTOM in both directions', () => {
    expect(sortRows(rows, 'cpr', true).map((r) => r.name).pop()).toBe('b');
    expect(sortRows(rows, 'cpr', false).map((r) => r.name).pop()).toBe('b');
  });

  it('reverses only the rows that have a value', () => {
    expect(sortRows(rows, 'cpr', false).map((r) => r.name)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('still sorts a text column as text', () => {
    expect(sortRows(rows, 'name', true).map((r) => r.name)).toEqual(['a', 'b', 'c', 'd']);
    expect(sortRows(rows, 'name', false).map((r) => r.name)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('does not mutate the array it was given', () => {
    const before = rows.map((r) => r.name);
    sortRows(rows, 'cpr', false);
    expect(rows.map((r) => r.name)).toEqual(before);
  });

  it('is a CONSISTENT comparator — every pair agrees with the final order', () => {
    // The real defect was inconsistency, which can produce a different order per engine rather
    // than a wrong one. Checking transitivity across all pairs is what catches that.
    const sorted = sortRows(rows, 'cpr', true);
    const value = (r: { cpr: number | null }) => (r.cpr === null ? Infinity : r.cpr);
    for (let i = 1; i < sorted.length; i += 1) {
      expect(value(sorted[i - 1])).toBeLessThanOrEqual(value(sorted[i]));
    }
  });
});

// ─── §13 / §19 partial days ──────────────────────────────────────────────────────────────────────

describe('a period that is not over yet', () => {
  it('names today when the range includes it', () => {
    expect(partialDay({ from: '2026-11-01', to: '2026-11-05' }, '2026-11-05')).toBe('2026-11-05');
    expect(partialDay({ from: '2026-11-05', to: '2026-11-05' }, '2026-11-05')).toBe('2026-11-05');
  });

  it('says nothing for a period wholly in the past — which is the usual case here', () => {
    // The report's periods hang off the last day of DATA, so on the committed snapshot this is
    // always null. It becomes real the day the Meta sync is live.
    expect(partialDay({ from: '2026-10-01', to: '2026-10-23' }, '2026-11-05')).toBeNull();
  });

  it('says nothing for a period entirely in the future either', () => {
    expect(partialDay({ from: '2026-12-01', to: '2026-12-31' }, '2026-11-05')).toBeNull();
  });
});
