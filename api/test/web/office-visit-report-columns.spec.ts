import * as fs from 'fs';
import * as path from 'path';

/**
 * The Office Visits Report had Result and nothing else: a visit that went wrong, and the plan for
 * next time, were both being written into it. `next_action` was already a column on the table and
 * the API already wrote it — only the form had no box, so it was empty on every record.
 *
 * These are source checks because the report is a table, a set of cards, a detail panel and a PDF
 * built four separate ways. A column added to one and forgotten in another is exactly the failure
 * this guards: the PDF in particular colours its status column by INDEX, which moves when columns
 * are inserted to its left.
 */
const WEB = path.join(__dirname, '..', '..', '..', 'web', 'src');
const read = (...p: string[]) => fs.readFileSync(path.join(WEB, ...p), 'utf8');

const page = read('pages', 'OfficeVisitsPage.tsx');
const pdf = read('utils', 'exportOfficeVisitsPdf.ts');
const dialog = read('components', 'OfficeVisitDialog.tsx');
const types = read('api', 'officeVisits.ts');

describe('the form records both facts', () => {
  it('has a box for each, and sends each one', () => {
    expect(dialog).toContain('Problem / help needed');
    expect(dialog).toContain('Next plan');
    expect(dialog).toMatch(/problemHelp: problemHelp\.trim\(\)/);
    expect(dialog).toMatch(/nextAction: nextAction\.trim\(\)/);
  });

  it('counts them as unsaved changes, so neither is lost on a stray close', () => {
    // formValue is the snapshot the unsaved guard and the draft both read
    const snap = dialog.slice(dialog.indexOf('const formValue = {'), dialog.indexOf('const formSnap'));
    expect(snap).toContain('problemHelp');
    expect(snap).toContain('nextAction');
  });

  it('restores them from a saved draft and from the record being edited', () => {
    expect(dialog).toMatch(/setProblemHelp\(d\.problemHelp/);
    expect(dialog).toMatch(/setProblemHelp\(editFor\.problemHelp/);
    expect(dialog).toMatch(/setNextAction\(editFor\.nextAction/);
  });

  it('both are on the type the API client uses', () => {
    expect(types).toContain('problemHelp');
    expect(types).toContain('nextAction');
  });
});

describe('the report shows both', () => {
  it('has the two column headings next to Result', () => {
    expect(page).toContain('<TableCell>Problem / Help</TableCell>');
    expect(page).toContain('<TableCell>Next Plan</TableCell>');
  });

  it('fills the two cells from the record', () => {
    expect(page).toMatch(/\{r\.problemHelp \|\| '-'\}/);
    expect(page).toMatch(/\{r\.nextAction \|\| '-'\}/);
  });

  it('has eleven named columns, plus the actions cell that carries no heading', () => {
    const head = page.slice(page.indexOf('<TableHead>'), page.indexOf('</TableHead>'));
    // a heading with words in it, which excludes the self-closing actions cell
    const named = [...head.matchAll(/<TableCell[^>]*>[A-Za-z]/g)].length;
    expect(named).toBe(11); // the 9 that were there, plus Problem / Help and Next Plan
    const selfClosing = [...head.matchAll(/<TableCell[^>]*\/>/g)].length;
    expect(selfClosing).toBe(1);
  });

  it('calls the next-action field a plan, not an appointment', () => {
    // the detail panel labelled it "Next appointment", which is nextVisitDate - a different column
    expect(page).toContain('Next plan:');
    expect(page).not.toContain('Next appointment: {detail.nextAction}');
  });
});

describe('the PDF keeps its columns lined up', () => {
  it('has both headings and both values, in the same order', () => {
    const head = pdf.slice(pdf.indexOf('head: ['), pdf.indexOf('body:'));
    const body = pdf.slice(pdf.indexOf('body:'), pdf.indexOf('margin:'));
    expect(head.indexOf('Problem / Help')).toBeLessThan(head.indexOf('Next Plan'));
    expect(body.indexOf('r.problemHelp')).toBeLessThan(body.indexOf('r.nextPlan'));
    expect(head.indexOf('Next Plan')).toBeLessThan(head.indexOf('Agency'));
    expect(body.indexOf('r.nextPlan')).toBeLessThan(body.indexOf('r.agency'));
  });

  it('moved the index that colours the Status column', () => {
    // two columns were inserted to its left; leaving it at 8 would colour Agency instead
    expect(pdf).toMatch(/const STATUS_IDX = 10;/);
  });

  it('still fits the page — the widths sum to the usable width', () => {
    const styles = pdf.slice(pdf.indexOf('columnStyles: {'), pdf.indexOf('styles: {'));
    const widths = [...styles.matchAll(/cellWidth:\s*([\d.]+)/g)].map((m) => Number(m[1]));
    expect(widths).toHaveLength(11);
    // A4 landscape, 10mm margins each side
    expect(widths.reduce((a, b) => a + b, 0)).toBe(277);
  });
});
