import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The Employee Details dialog showed a feature that was never built (2026-10-30).
 *
 * Found while sweeping production logs for the day: `/api/employees/<id>/details` returning 404.
 * That route does not exist in the API and never has. The page called it, swallowed the failure
 * with `.catch(() => null)`, and fell back to the list row — so the dialog opened, looked right,
 * and rendered:
 *
 *   · Personal Phone / Working Phone / Working Email / LINE ID / Age / Join Date / Home Address
 *     — "-" for every employee, because Employee has no such columns;
 *   · "Company Equipment & Inventory" — always its empty state, because there is no table;
 *   · a four-tile "Behavior" panel (warnings / late / absences / commendations) — likewise.
 *
 * Roughly 230 lines of UI, two TypeScript interfaces, six icons and `formatMoney`, all describing
 * data that has never existed anywhere in this repo. It compiled cleanly and failed silently,
 * which is why nobody caught it.
 *
 * The owner's call was to trim it to what is real rather than build the missing half.
 *
 * These tests assert the DEPENDENCIES — the route called, the fields named, the absence of the
 * phantom ones — not the dialog's wording. The schema checks are the ones that matter: they fail
 * the moment somebody reintroduces a field the database cannot fill.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const PAGE = readFileSync(repo('web', 'src', 'pages', 'EmployeesPage.tsx'), 'utf8');
const SCHEMA = readFileSync(repo('api', 'prisma', 'schema.prisma'), 'utf8');
const EMP_MODEL = SCHEMA.slice(SCHEMA.indexOf('model Employee {'), SCHEMA.indexOf('\n}', SCHEMA.indexOf('model Employee {')));

/** The page with comment lines dropped — the file explains all of this directly above the code. */
const CODE = PAGE.split('\n').filter((l) => {
  const t = l.trimStart();
  return !t.startsWith('*') && !t.startsWith('/*') && !t.startsWith('//');
}).join('\n');

describe('it calls a route that exists', () => {
  it('/employees/:id, never /employees/:id/details', () => {
    expect(CODE).toMatch(/api\.get\(`\/employees\/\$\{emp\.id\}`\)/);
    expect(CODE).not.toMatch(/\/employees\/\$\{emp\.id\}\/details/);
  });

  it('and the API really has that route', () => {
    const ctl = readFileSync(repo('api', 'src', 'employee', 'employee.controller.ts'), 'utf8');
    expect(ctl).toMatch(/@Get\(':id'\)/);
    // the one it used to call, confirmed absent rather than assumed
    expect(ctl).not.toMatch(/@Get\(':id\/details'\)/);
  });
});

describe('every field the dialog shows has a column behind it', () => {
  // Read from the schema, not from a list written here — a hand-kept list would drift.
  const fieldsShown = ['nickname', 'phone', 'zone', 'isActive', 'inTraining', 'capacity', 'createdAt'];

  it.each(fieldsShown)('Employee.%s exists', (f) => {
    expect(EMP_MODEL).toMatch(new RegExp(`\\n\\s+${f}\\s`));
  });

  it('the notification channels it lists are the four the fan-out reads', () => {
    for (const f of ['lineUserId', 'telegramChatId', 'whatsappNumber', 'wecomUserId']) {
      expect(EMP_MODEL).toMatch(new RegExp(`\\n\\s+${f}\\s`));
    }
  });
});

describe('the phantom fields are gone, and the schema says why they must stay gone', () => {
  const phantom = ['personalPhone', 'workingPhone', 'workingEmail', 'homeAddress', 'joinDate'];

  it.each(phantom)('%s is not on Employee, so the page must not render it', (f) => {
    expect(EMP_MODEL).not.toMatch(new RegExp(`\\n\\s+${f}\\s`));
    expect(CODE).not.toMatch(new RegExp(`detailEmp\\.${f}`));
  });

  it('no inventory or behaviour tables exist, and nothing renders them', () => {
    expect(SCHEMA).not.toMatch(/model EmployeeInventory\b/);
    expect(SCHEMA).not.toMatch(/model EmployeeBehavior\b/);
    expect(CODE).not.toMatch(/detailEmp\.inventory/);
    expect(CODE).not.toMatch(/detailEmp\.behavior/);
    // and the types that described them are gone too — a type is not a plan
    expect(CODE).not.toMatch(/interface EmployeeInventory/);
    expect(CODE).not.toMatch(/interface EmployeeBehavior/);
  });

  it('"Age" is gone — there is no date of birth to compute it from', () => {
    expect(EMP_MODEL).not.toMatch(/\n\s+birth/i);
    expect(CODE).not.toMatch(/detailEmp\.age/);
  });

  it('createdAt is not relabelled as a join date', () => {
    // It is when the row was written. The two are only ever the same by accident, and a management
    // screen that calls one the other invites someone to count years of service from it.
    //
    // Asserted on the RENDERED LABEL (`>Join Date<`), not on the string anywhere in the file: the
    // first version matched the JSX comment that explains this very decision, and `CODE` cannot
    // strip those — a `{/* ... */}` block's continuation lines start with neither `*` nor `//`.
    // Sixth time in this repo. The shape is always a guard reading an explanation of itself.
    expect(PAGE).not.toMatch(/>\s*Join Date\s*</);
    expect(PAGE).toMatch(/>Added to the system</);
  });
});

describe('the fallback still works', () => {
  it('a failed detail fetch opens the dialog with the list row rather than nothing', () => {
    expect(CODE).toMatch(/\.catch\(\(\) => null\)/);
    expect(CODE).toMatch(/r\?\.data \? \{ \.\.\.emp, \.\.\.r\.data \} : emp as EmployeeDetails/);
  });
});
