import { mergeRoster, recordedAttendees, StaffRef } from '../../../web/src/utils/staffRoster';

/**
 * A resigned attendee must not be deleted from a report by the act of saving it (2026-10-11).
 *
 * The attendee picker moved from the admin-only `GET /employees` to `GET /employees/options`,
 * which excludes resigned and disabled staff. That list is the Autocomplete's `value` as well as
 * its `options`, so an attendee who has since left would fall out of the field, and `onChange`
 * would then write the remaining selection back -- silently removing them from the visit.
 */

const emp = (id: string, name: string, code: string): StaffRef => ({ id, name, code });

describe('recordedAttendees', () => {
  it('reads the employees a plan already carries', () => {
    expect(recordedAttendees([{ employee: emp('e2', 'Taisa', 'S002') }])).toEqual([emp('e2', 'Taisa', 'S002')]);
  });

  it('nothing recorded', () => {
    expect(recordedAttendees([])).toEqual([]);
    expect(recordedAttendees(null)).toEqual([]);
    expect(recordedAttendees(undefined)).toEqual([]);
  });

  it('a row with no employee is skipped rather than crashing the report', () => {
    expect(recordedAttendees([{ employee: null }, { employee: emp('e1', 'A', 'S001') }])).toEqual([emp('e1', 'A', 'S001')]);
  });
});

describe('mergeRoster', () => {
  it('a recorded attendee who is no longer on the roster is kept', () => {
    // The whole reason this function exists.
    const gone = emp('e9', 'Somchai (resigned)', 'S009');
    const out = mergeRoster([gone], [emp('e1', 'A', 'S001')]);
    expect(out.map((p) => p.id)).toEqual(['e1', 'e9']);
  });

  it('the fetched list wins on name, so a rename shows the current one', () => {
    const out = mergeRoster([emp('e1', 'Old Name', 'S001')], [emp('e1', 'New Name', 'S001')]);
    expect(out).toEqual([emp('e1', 'New Name', 'S001')]);
  });

  it('no duplicate when somebody is in both lists', () => {
    const out = mergeRoster([emp('e1', 'A', 'S001')], [emp('e1', 'A', 'S001'), emp('e2', 'B', 'S002')]);
    expect(out).toHaveLength(2);
  });

  it('ordered by code, to match GET /employees/options', () => {
    const out = mergeRoster([emp('e3', 'C', 'S003')], [emp('e2', 'B', 'S002'), emp('e1', 'A', 'S001')]);
    expect(out.map((p) => p.code)).toEqual(['S001', 'S002', 'S003']);
  });

  it('a failed fetch leaves the recorded attendees selectable', () => {
    // This is the catch branch: previously it set the list to [], which emptied the field.
    const out = mergeRoster([emp('e2', 'Taisa', 'S002')], []);
    expect(out).toEqual([emp('e2', 'Taisa', 'S002')]);
  });

  it('both empty is empty, not a crash', () => {
    expect(mergeRoster([], [])).toEqual([]);
  });

  it('survives a malformed row from either side', () => {
    const out = mergeRoster(
      [null as unknown as StaffRef, emp('e1', 'A', 'S001')],
      [undefined as unknown as StaffRef, emp('e2', 'B', 'S002')],
    );
    expect(out.map((p) => p.id)).toEqual(['e1', 'e2']);
  });

  it('a missing code sorts first rather than throwing', () => {
    const out = mergeRoster([], [{ id: 'e1', name: 'A' } as StaffRef, emp('e2', 'B', 'S002')]);
    expect(out.map((p) => p.id)).toEqual(['e1', 'e2']);
  });
});

describe('the page wires it up', () => {
  const src = require('fs').readFileSync(
    require('path').join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'VisitDetailPage.tsx'), 'utf8');

  it('the roster is SEEDED from the recorded attendees, not from an empty array', () => {
    expect(src).toContain('useState<StaffRef[]>(alreadyNamed)');
  });

  it('a failed fetch no longer empties the list', () => {
    expect(src).toContain('.catch(() => setStaff(alreadyNamed))');
    expect(src).not.toContain('.catch(() => setStaff([]))');
  });
});
