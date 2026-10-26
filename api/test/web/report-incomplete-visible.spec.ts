import * as fs from 'fs';
import * as path from 'path';

/**
 * The same silence as CRM 360, in the reports beside it.
 *
 * `report.service.ts` wrapped six of its own source reads in `.catch(() => [])` — office visits
 * (twice), the conversation logs, the follow-up flags, deals and deposits. A failed query became an
 * empty list, and an empty list became a zero in a report people read and, worse, in the PDF they
 * export from it and send on.
 *
 * Swallowing stays — one bad read must not blank a report somebody is halfway through. What was
 * missing was saying so, on the page AND in the file that leaves the building.
 */
const api = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);

const SERVICE = fs.readFileSync(api('report', 'report.service.ts'), 'utf8');
const CRM = fs.readFileSync(web('pages', 'Crm360FlowPage.tsx'), 'utf8');
const REPORTS = fs.readFileSync(web('pages', 'ReportsPage.tsx'), 'utf8');
const EXPORT = fs.readFileSync(web('components', 'ActivityExportDialog.tsx'), 'utf8');
const NOTICE = fs.readFileSync(web('components', 'IncompleteNotice.tsx'), 'utf8');

describe('no read in the report service fails silently', () => {
  it('not one bare swallow is left', () => {
    expect(SERVICE).not.toMatch(/\.catch\(\(\) => \[\]/);
  });

  it('each one is named the way a reader would name it', () => {
    for (const label of ['office visits', 'the conversation logs', 'the follow-up flags', 'deals', 'deposits']) {
      expect(SERVICE).toContain(label);
    }
  });

  it('and they are still swallowed, so one bad query cannot blank a report', () => {
    expect(SERVICE).toMatch(/reads\.emptyOn\(/);
  });

  it('with a tally per request, not one shared by the service', () => {
    // a singleton holding the tally would report one person's failure to the next
    for (const method of ['async weeklyActivity(', 'async activityDetail(']) {
      const at = SERVICE.indexOf(method);
      expect(at).toBeGreaterThan(-1);
      expect(SERVICE.slice(at, at + 400)).toMatch(/const reads = new ReadTally\(/);
    }
  });

  it('both reports answer with it', () => {
    expect(SERVICE).toMatch(/actLabels: ACT_LABEL, breakdown, kpi, \.\.\.reads\.status/);
    expect(SERVICE).toMatch(/return \{ from, to, rows, \.\.\.reads\.status \};/);
  });
});

describe('and the screens say it, in one wording', () => {
  it('there is a single component, not a copy per page', () => {
    expect(NOTICE).toMatch(/export default function IncompleteNotice/);
    expect(CRM).toMatch(/<IncompleteNotice missing=\{data\.missing\}/);
    expect(REPORTS).toMatch(/<IncompleteNotice missing=\{data\.missing\}/);
  });

  it('CRM 360 no longer carries its own copy of the words', () => {
    expect(CRM).not.toMatch(/Some figures could not be loaded/);
  });

  it('and it offers a way to try again rather than only bad news', () => {
    expect(NOTICE).toMatch(/onReload/);
    expect(REPORTS).toMatch(/onReload=\{load\}/);
  });
});

describe('the exported file carries the warning too', () => {
  it('because a PDF outlives the dialog and gets passed around', () => {
    expect(EXPORT).toMatch(/if \(data\.incomplete\)/);
    expect(EXPORT).toMatch(/INCOMPLETE - could not load/);
  });

  it('inside the document, not only as a toast', () => {
    expect(EXPORT).toMatch(/subtitle: detailSubtitle/);
  });

  it('and the person is told before the file opens', () => {
    expect(EXPORT).toMatch(/toast\.warning\(`Some activity could not be loaded/);
  });

  it('a complete export is unchanged', () => {
    // detailSubtitle starts as the ordinary subtitle; nothing is added unless a read failed
    expect(EXPORT).toMatch(/let detailSubtitle = subtitle;/);
  });
});
