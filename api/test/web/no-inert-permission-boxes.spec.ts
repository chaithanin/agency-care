import * as fs from 'fs';
import * as path from 'path';
import { PERMISSION_KEYS } from '../../src/prisma/people-seed';

/**
 * Twelve permission checkboxes on the Add Employee form — Can Approve, Can Export, Can Manage
 * Users and the rest — that NOTHING in the system ever read.
 *
 * `Employee.permissions` is written by that form and by the seed, and no query, guard or page has
 * ever consulted it. Ticking them restricted nobody; clearing them stopped nothing. Somebody
 * setting up a new member of staff was being shown a control over access that did not exist.
 *
 * They were removed rather than made real (owner, 2026-10-22). The values on production were not
 * a policy anybody chose: of 28 staff, 18 had no permissions recorded at all and 7 carried the
 * form's own defaults — including an administrator whose Can Approve, Can Manage Users and Can
 * Export were all false. Enforcing them would have taken access away from real people on the
 * strength of a default nobody had looked at.
 *
 * The column and its data are untouched. This test exists so the boxes cannot come back without
 * somebody first making them mean something.
 */
const WEB = path.join(__dirname, '..', '..', '..', 'web', 'src');
const DIALOG = fs.readFileSync(path.join(WEB, 'components', 'AddEmployeeDialog.tsx'), 'utf8');

describe('the form does not offer a control that governs nothing', () => {
  it('no permission checkbox is rendered', () => {
    expect(DIALOG).not.toMatch(/checked=\{!!perms\[k\]\}/);
    expect(DIALOG).not.toMatch(/opts\?\.permissionKeys/);
  });

  it('and no permission name is shown as a label', () => {
    // the whole label map went with them
    expect(DIALOG).not.toMatch(/const PERM_LABEL/);
    for (const key of PERMISSION_KEYS) {
      const label = key.replace(/^can/, '').replace(/([A-Z])/g, ' $1').trim();
      // e.g. "Manage Users" — the label text, not the key, is what a reader would see
      expect(DIALOG).not.toMatch(new RegExp(`label=\\{<Typography variant="body2">${label}`));
    }
  });

  it('the form no longer sends permissions it does not collect', () => {
    expect(DIALOG).not.toMatch(/permissions: perms/);
    expect(DIALOG).toMatch(/await api\.post\('\/people\/employees', f\)/);
  });

  it('what somebody can do is described as coming from the role', () => {
    // the closing note used to promise that saving creates "permissions"
    expect(DIALOG).not.toMatch(/<b>permissions<\/b>/);
    expect(DIALOG).toMatch(/comes from their <b>role<\/b>/);
  });

  it('the reason is written where the boxes used to be', () => {
    // so the next person does not read the empty space as an oversight and put them back
    expect(DIALOG).toMatch(/NOTHING IN THE SYSTEM EVER READ THEM/);
  });
});

describe('the data is left alone', () => {
  const API = path.join(__dirname, '..', '..', 'src');
  const people = fs.readFileSync(path.join(API, 'people', 'people.service.ts'), 'utf8');

  it('the server still fills the column, exactly as before', () => {
    // nothing is migrated away and nothing is deleted: if a per-person rule is ever wanted, the
    // history of what was ticked is still there to start from
    expect(people).toMatch(/const permissions = \{ \.\.\.DEFAULT_PERMISSIONS, \.\.\.\(dto\.permissions \?\? \{\}\) \}/);
  });

  it('the keys and defaults are still defined', () => {
    expect(PERMISSION_KEYS.length).toBeGreaterThan(0);
  });
});

describe('the boxes cannot come back without meaning something', () => {
  const API = path.join(__dirname, '..', '..', 'src');

  /** Every file under api/src, so this reads the whole server rather than a list to maintain. */
  const files: string[] = [];
  (function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) files.push(full);
    }
  })(API);

  it('no server code reads one of these permissions to decide anything', () => {
    // the day somebody writes `permissions.canExport` in a guard, this fails — and the form can
    // honestly offer that one box again
    const readers: string[] = [];
    for (const f of files) {
      if (f.endsWith(path.join('prisma', 'people-seed.ts'))) continue;   // defines them
      if (f.endsWith(path.join('people', 'people.service.ts'))) continue; // writes them
      const src = fs.readFileSync(f, 'utf8');
      for (const key of PERMISSION_KEYS) {
        if (new RegExp(`permissions[?.\\[]['"]?${key}`).test(src)) readers.push(`${path.basename(f)}:${key}`);
      }
    }
    expect(readers).toEqual([]);
  });
});
