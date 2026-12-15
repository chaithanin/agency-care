import * as fs from 'fs';
import * as path from 'path';
import { ACTIVITY_META, ACTIVITY_TYPES } from '../../src/agency-matrix/matrix-letters.rules';
import {
  MATRIX_META, MATRIX_TYPES, PLAN_MATRIX_TYPES, matrixCode, matrixLabel, textOn,
} from '../../../web/src/utils/matrixActivity';

/**
 * #24 (owner, 2026-12-15): "the calendar colours should match the Agency Matrix, and show the seller's
 * photo on each activity". The server decides each plan's letter and colour; the web holds the same
 * table for the Matrix grid and the calendar's legend. The api cannot import from web at run time, so
 * this spec is what holds the two tables together.
 */
const WEB = path.join(__dirname, '..', '..', '..', 'web', 'src');
const read = (...p: string[]) => fs.readFileSync(path.join(WEB, ...p), 'utf8');

describe('one Matrix palette on both sides', () => {
  it('the same types, letters and colours as the server\'s table', () => {
    expect(MATRIX_TYPES).toEqual([...ACTIVITY_TYPES]);
    for (const t of ACTIVITY_TYPES) {
      expect([t, MATRIX_META[t].code, MATRIX_META[t].color]).toEqual([t, ACTIVITY_META[t].code, ACTIVITY_META[t].color]);
    }
  });

  it('the Agency Matrix page reads it rather than keeping its own copy', () => {
    const page = read('pages', 'AgencyMatrixPage.tsx');
    expect(page).toContain("import { MATRIX_META, MATRIX_TYPES, type MatrixActType } from '../utils/matrixActivity';");
    expect(page).not.toContain("color: '#4472C4'");
  });

  it('a plan is never painted L or E: those are Matrix ticks only', () => {
    expect(PLAN_MATRIX_TYPES).not.toContain('line');
    expect(PLAN_MATRIX_TYPES).not.toContain('event');
    expect(PLAN_MATRIX_TYPES).toEqual(expect.arrayContaining(['plan', 'call', 'visit', 'visit_us', 'bring_customer', 'other']));
  });

  it('a letter and its words, and nothing for what is not a type', () => {
    expect([matrixCode('visit_us'), matrixLabel('visit_us')]).toEqual(['U', 'Visit Us']);
    expect([matrixCode('nonsense'), matrixLabel(undefined)]).toEqual(['', '']);
  });

  it('text stays readable: dark on the Matrix yellow, white on the dark colours', () => {
    expect(textOn(MATRIX_META.visit_us.color)).toBe('#1F2937');
    for (const t of ['plan', 'call', 'visit', 'bring_customer'] as const) expect(textOn(MATRIX_META[t].color)).toBe('#fff');
    expect(textOn('not a colour')).toBe('#fff');
  });
});

describe('the Activity Calendar paints by it', () => {
  const page = read('pages', 'AppointmentPage.tsx');

  it('the old one-green for site visits is gone; V / C / B come from the Matrix table', () => {
    const getColor = page.slice(page.indexOf('function getColor('), page.indexOf('function rowColor('));
    expect(getColor).not.toContain('#16A34A');
    expect(getColor).toContain("if (apptType === 'site_visit') return MATRIX_META.visit.color;");
  });

  it('a plan row uses the colour the server sent, on every tab', () => {
    expect(page).toContain("return (a.sourceType === 'site_visit' && a.color) || getColor(a.apptType, a.meetingType);");
    expect(page).toContain('<Box sx={{ bgcolor: rowColor(a), color: textOn(rowColor(a)), borderRadius: 1,');
    expect(page.match(/bgcolor: rowColor\(a\), color: textOn\(rowColor\(a\)\), fontWeight: 600/g)).toHaveLength(2);
  });

  it('every chip shows the seller\'s face and the plan\'s letter, in readable text', () => {
    const chip = page.slice(page.indexOf('const EventChip = '), page.indexOf('const FormDialog = '));
    expect(chip).toContain('bgcolor: ev.color, color: textOn(ev.color)');
    expect(chip).toContain('<SellerFace ev={ev} />');
    expect(chip).toContain('{matrixCode(ev.matrixLetter)}');
    expect(page).toContain('staffPhotoFor(photos, { employeeId: ev.employeeId, userId: ev.saleId, name: ev.saleName })');
  });

  it('the timed blocks of the week and day views show the face too', () => {
    expect(page).toContain('<SellerFace ev={ev} size={16} />');
    expect(page).toContain('<SellerFace ev={ev} size={20} />');
    expect(page.match(/bgcolor: ev\.color, color: '#fff'/g)).toBeNull();
  });

  it('the legend says what the colours are', () => {
    expect(page).toContain('Visit plans, as on the Agency Matrix:');
    expect(page).toContain('{PLAN_MATRIX_TYPES.map((t) => (');
  });
});
