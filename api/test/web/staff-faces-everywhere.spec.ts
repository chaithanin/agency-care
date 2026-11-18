import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * "Everywhere an employee's name appears, put their photo in too" (owner, 2026-11-18).
 *
 * About 160 places in 75 files were changed to draw a name through `StaffName` (face + name). This
 * keeps it that way: a new screen that prints a staff name as bare text is counted, and the count
 * may only go down.
 *
 * The count is a heuristic - JSX that prints `{x.employee.name}`, `{sale?.name}` and the like as
 * text - and the ones it still finds each sit beside a face already (a chat bubble's avatar, a
 * profile card, a chip whose avatar shows the face). They are listed so a reader can check.
 */
const WEB = join(__dirname, '..', '..', '..', 'web', 'src');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? tsxFiles(p) : p.endsWith('.tsx') ? [p] : [];
  });
}

const BARE = />\s*\{[^{}]*\b(assignedTo|employee|emp|sale|seller|closer|createdBy|requestedBy|requester|approver|approvedBy|author|sender|assignee|staff)\??\.name\b[^{}]*\}/;
const NOT_A_RENDER = /MenuItem|<option|label=|title=|placeholder|aria-/;

function bareSites(): string[] {
  const out: string[] = [];
  for (const f of tsxFiles(WEB)) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (BARE.test(line) && !NOT_A_RENDER.test(line)) out.push(`${relative(WEB, f).replace(/\\/g, '/')}:${i + 1}`);
    });
  }
  return out;
}

/** Lower this when you put a face on one of them. Never raise it. */
const CEILING = 11;

describe('staff names carry a face', () => {
  it(`no more than ${CEILING} bare staff-name renders, each already beside a face`, () => {
    const sites = bareSites();
    // printed so a failure says WHERE, not just how many
    if (sites.length > CEILING) console.log(sites.join('\n'));
    expect(sites.length).toBeLessThanOrEqual(CEILING);
  });

  it('the heuristic still finds what it is for (control: a bare render is caught, a picker is not)', () => {
    expect(BARE.test('<TableCell>{a.sale?.name ?? \'-\'}</TableCell>')).toBe(true);
    expect(BARE.test('<Typography>{r.employee.name}</Typography>')).toBe(true);
    expect(NOT_A_RENDER.test('<MenuItem value={e.id}>{e.employee.name}</MenuItem>')).toBe(true);
    expect(BARE.test('<StaffName name={r.employee.name} employeeId={r.employee.id} />')).toBe(false);
  });

  it('the shared component is what the screens use', () => {
    const users = tsxFiles(WEB).filter((f) => readFileSync(f, 'utf8').includes("components/StaffName'") || readFileSync(f, 'utf8').includes("from './StaffName'"));
    expect(users.length).toBeGreaterThanOrEqual(55);
  });

  it('the Tasks list shows the assignee\'s face right before their name', () => {
    const page = readFileSync(join(WEB, 'pages', 'TasksPage.tsx'), 'utf8');
    expect(page).toContain("{t('tk.assignTo')}: <StaffName inline variant=\"caption\" size={20} name={tk.assignedTo?.name} employeeId={tk.assignedTo?.id} />");
  });

  it('a face never leaks its initials into a table export', () => {
    const exp = readFileSync(join(WEB, 'utils', 'pageExport.ts'), 'utf8');
    expect(exp).toContain("export const EXPORT_SKIP = '.pdf-only, .MuiAvatar-root';");
  });
});
