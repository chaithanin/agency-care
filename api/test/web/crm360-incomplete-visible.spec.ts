import * as fs from 'fs';
import * as path from 'path';

/**
 * A dashboard that fails into zeros has to say so.
 *
 * `crm360.service.ts` wrapped every one of its own source reads in `.catch(() => [])` — office
 * visits, deals, customers, the deal stages, the team's members. A failed query became an empty
 * list and an empty list became a zero, on a page whose header reads "EVERY FIGURE ON THIS PAGE IS
 * LIVE", and the zeros then left the building through its PDF and CSV exports.
 *
 * These check the swallowing still happens — one bad read must not blank a dashboard somebody is
 * mid-way through — while the response and both the screen and the spreadsheet say the figures are
 * short.
 */
const api = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);

const TALLY = fs.readFileSync(api('common', 'partial-read.ts'), 'utf8');
const SERVICE = fs.readFileSync(api('crm360', 'crm360.service.ts'), 'utf8');
const PAGE = fs.readFileSync(web('pages', 'Crm360FlowPage.tsx'), 'utf8');

describe('no read fails silently any more', () => {
  it('not one bare swallow is left in the service', () => {
    expect(SERVICE).not.toMatch(/\.catch\(\(\) => \[\]/);
    expect(SERVICE).not.toMatch(/\.catch\(\(\) => null\)/);
  });

  it('every read that may fail is named, the way the page names it', () => {
    for (const label of [
      'office visits', 'deals', 'customers', 'the deal stages',
      "the team's members", "the salesperson's record", 'the deals of those customers',
    ]) {
      expect(SERVICE).toContain(label);
    }
  });

  it('and the failures are still swallowed, so one bad query cannot blank the page', () => {
    expect(SERVICE).toMatch(/reads\.emptyOn\(/);
    expect(TALLY).toMatch(/return \[\];/);
  });

  it('the tally is per request, not shared between them', () => {
    // a singleton service with a shared tally would report one request's failure to the next
    expect(SERVICE).toMatch(/async daily\([\s\S]{0,400}?const reads = new ReadTally\(/);
  });
});

describe('the response says it', () => {
  it('beside the figures it affects', () => {
    expect(SERVICE).toMatch(/\.\.\.reads\.status,/);
    expect(TALLY).toMatch(/get status\(\): \{ incomplete: boolean; missing: string\[\] \}/);
  });

  it('as a flag and a list of names, never a guessed count', () => {
    expect(TALLY).not.toMatch(/approx|estimated|partialCount/);
  });
});

describe('and the screen says it', () => {
  it('with a warning the reader cannot miss, and a way to try again', () => {
    // The wording moved into components/IncompleteNotice.tsx when the weekly activity report
    // needed the same banner — one copy, shared, rather than a second that drifts.
    const NOTICE = fs.readFileSync(web('components', 'IncompleteNotice.tsx'), 'utf8');
    expect(PAGE).toMatch(/\{data\?\.incomplete && \(/);
    expect(PAGE).toMatch(/<IncompleteNotice missing=\{data\.missing\}/);
    expect(NOTICE).toMatch(/Some figures could not be loaded/);
    expect(PAGE).toMatch(/setReloadKey\(\(k\) => k \+ 1\)/);
  });

  it('naming what went missing', () => {
    const NOTICE = fs.readFileSync(web('components', 'IncompleteNotice.tsx'), 'utf8');
    expect(NOTICE).toMatch(/\(missing \?\? \[\]\)\.join\(', '\)/);
  });

  // `doExportCsv` is one function in a file of several components, so the slice runs forward from
  // its own start rather than to a `return (` that belongs to something else.
  const csvFn = () => {
    const at = PAGE.indexOf('const doExportCsv');
    expect(at).toBeGreaterThan(-1);
    return PAGE.slice(at, PAGE.indexOf('exportCsv([', at) + 200);
  };

  it('and the CSV carries the warning too, because a spreadsheet outlives the banner', () => {
    expect(csvFn()).toMatch(/rows\.unshift\(\['INCOMPLETE'/);
    expect(csvFn()).toMatch(/Figures below are short/);
  });

  it('with the warning at the top of the file, above the numbers', () => {
    expect(csvFn()).toMatch(/unshift/);
    expect(csvFn()).not.toMatch(/rows\.push\(\['INCOMPLETE'/);
  });
});
