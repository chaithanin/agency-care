import * as fs from 'fs';
import * as path from 'path';
import {
  NEXT_PLAN_STATUSES, isNextPlanStatus, nextPlanStatusLabel, normaliseNextPlanStatus,
} from '../../src/office-visit/next-plan.rules';

/**
 * Four columns asked for on the Office Visits Report (owner, 20 October):
 * Next Plan Date and Next Plan Status after Next Plan, Agency Staff after Agency, Closer
 * after Sales.
 *
 * Two of them already existed in the database and were simply never shown: `next_visit_date`
 * held the date under the label "Next Appointment", and `agency_staff_id` had been accepted by
 * the API since it was written with no picker to set it.
 */
describe('next plan status', () => {
  it('is one of four words', () => {
    expect([...NEXT_PLAN_STATUSES]).toEqual(['planned', 'in_progress', 'done', 'cancelled']);
  });

  it('accepts the four and refuses everything else', () => {
    for (const s of NEXT_PLAN_STATUSES) expect(isNextPlanStatus(s)).toBe(true);
    for (const s of ['waiting for K.Nick', 'DONE?', '', null, 7]) {
      expect(isNextPlanStatus(s)).toBe(false);
    }
  });

  it('tidies what a person or an old client might send', () => {
    expect(normaliseNextPlanStatus('Planned')).toBe('planned');
    expect(normaliseNextPlanStatus('In Progress')).toBe('in_progress');
    expect(normaliseNextPlanStatus('in-progress')).toBe('in_progress');
    expect(normaliseNextPlanStatus('  DONE  ')).toBe('done');
  });

  it('drops anything outside the four rather than failing the whole save', () => {
    // the column has a CHECK constraint; letting a stray value through would reject the write
    expect(normaliseNextPlanStatus('waiting for the agency')).toBeNull();
    expect(normaliseNextPlanStatus('')).toBeNull();
    expect(normaliseNextPlanStatus(undefined)).toBeNull();
    expect(normaliseNextPlanStatus(null)).toBeNull();
  });

  it('shows words, never the stored key, and a dash when unset', () => {
    expect(nextPlanStatusLabel('in_progress')).toBe('In progress');
    expect(nextPlanStatusLabel(null)).toBe('—');
    expect(nextPlanStatusLabel(undefined)).toBe('—');
  });
});

describe('the four columns are on every surface', () => {
  const api = (...p: string[]) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', ...p), 'utf8');
  const web = (...p: string[]) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

  const page = web('pages', 'OfficeVisitsPage.tsx');
  const pdf = web('utils', 'exportOfficeVisitsPdf.ts');
  const dialog = web('components', 'OfficeVisitDialog.tsx');
  const service = api('office-visit', 'office-visit.service.ts');

  it('the report lists them in the order they were asked for', () => {
    const head = page.slice(page.indexOf('<TableHead>'), page.indexOf('</TableHead>'));
    const at = (label: string) => head.indexOf(`>${label}<`);
    expect(at('Next Plan')).toBeLessThan(at('Next Plan Date'));
    expect(at('Next Plan Date')).toBeLessThan(at('Next Plan Status'));
    expect(at('Next Plan Status')).toBeLessThan(at('Agency'));
    expect(at('Agency')).toBeLessThan(at('Agency Staff'));
    expect(at('Agency Staff')).toBeLessThan(at('Closer'));
  });

  it('Sales sits straight after Customer (owner, 2026-10-27)', () => {
    // It used to sit between Agency Staff and Closer, eleven columns from the visitor's name.
    const head = page.slice(page.indexOf('<TableHead>'), page.indexOf('</TableHead>'));
    const at = (label: string) => head.indexOf(`>${label}<`);
    expect(at('Customer')).toBeLessThan(at('Sales'));
    expect(at('Sales')).toBeLessThan(at('Type'));
  });

  it('sixteen named columns now, plus the actions cell', () => {
    // 15 until Deal was added (owner, 2026-10-29: "closer report link to this deal"). The count is
    // a ratchet on purpose: a column added to one surface and not the others is how the printout
    // and the screen start disagreeing, so adding one is a deliberate edit here.
    const head = page.slice(page.indexOf('<TableHead>'), page.indexOf('</TableHead>'));
    expect([...head.matchAll(/<TableCell[^>]*>[A-Za-z]/g)]).toHaveLength(16);
  });

  it('the PDF head and body stay in step', () => {
    const head = pdf.slice(pdf.indexOf('head: ['), pdf.indexOf('body:'));
    const body = pdf.slice(pdf.indexOf('body:'), pdf.indexOf('margin:'));
    const order = ['Next Plan Date', 'Next Plan Status', 'Agency', 'Agency Staff', 'Closer', 'Deal'];
    const bodyOrder = ['r.nextPlanDate', 'r.nextPlanStatus', 'r.agency', 'r.agencyStaff', 'r.closer', 'r.deal'];
    for (let i = 1; i < order.length; i++) {
      expect(head.indexOf(order[i - 1])).toBeLessThan(head.indexOf(order[i]));
      expect(body.indexOf(bodyOrder[i - 1])).toBeLessThan(body.indexOf(bodyOrder[i]));
    }
  });

  it('the PDF puts Sales after Customer too, so the printout matches the screen', () => {
    // one order for one report: a printout column-shifted against the page is read as a different
    // report, and the widths have to move with the column or Sales inherits Type's width
    const head = pdf.slice(pdf.indexOf('head: ['), pdf.indexOf('body:'));
    const body = pdf.slice(pdf.indexOf('body:'), pdf.indexOf('margin:'));
    expect(head.indexOf("'Customer'")).toBeLessThan(head.indexOf("'Sales'"));
    expect(head.indexOf("'Sales'")).toBeLessThan(head.indexOf("'Type'"));
    expect(body.indexOf('r.customer')).toBeLessThan(body.indexOf('r.sales'));
    expect(body.indexOf('r.sales')).toBeLessThan(body.indexOf('r.type'));
  });

  it('the PDF still fits the page and still colours the right column', () => {
    const styles = pdf.slice(pdf.indexOf('columnStyles: {'), pdf.indexOf('styles: {'));
    const widths = [...styles.matchAll(/cellWidth:\s*([\d.]+)/g)].map((m) => Number(m[1]));
    expect(widths).toHaveLength(16);
    expect(widths.reduce((a, b) => a + b, 0)).toBe(277);
    // five columns have gone in to the left of Status now; leaving the index behind would colour
    // whichever column happens to sit there instead
    expect(pdf).toMatch(/const STATUS_IDX = 15;/);
  });

  it('the form can set all of them, and counts them as unsaved changes', () => {
    expect(dialog).toContain('Next Plan Date');
    expect(dialog).toContain('Next Plan Status');
    expect(dialog).toContain('label="Closer"');
    expect(dialog).toContain('Agency staff met');
    const snap = dialog.slice(dialog.indexOf('const formValue = {'), dialog.indexOf('const formSnap'));
    for (const f of ['closer', 'agencyStaff', 'nextPlanStatus']) expect(snap).toContain(f);
  });

  it('no box is still labelled "Next Appointment" — same column, named for what it is', () => {
    // the words may remain in a comment explaining the rename; what must not remain is a label
    expect(dialog).not.toMatch(/label="Next Appointment"/);
    expect(dialog).toMatch(/label="Next Plan Date"/);
  });

  it('the agency staff list is cleared when the agency changes', () => {
    // a name from the previous agency would attribute the visit to the wrong person
    expect(dialog).toMatch(/if \(!agency\?\.id\) \{ setStaffOpts\(\[\]\); setAgencyStaff\(null\); return; \}/);
  });

  it('the server resolves both new names and validates the status on save and on edit', () => {
    expect(service).toContain('closerName:');
    expect(service).toContain('agencyStaffName:');
    expect([...service.matchAll(/normaliseNextPlanStatus\(/g)].length).toBeGreaterThanOrEqual(2);
  });
});
