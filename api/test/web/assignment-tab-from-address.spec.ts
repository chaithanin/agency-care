import { readFileSync } from 'fs';
import { join } from 'path';
import { ASSIGNMENT_TABS, assignmentTabFrom } from '../../../web/src/utils/assignmentTabs';

/**
 * /auto-assign and /quick-assign open Quick Auto-Assign (owner, 2026-11-28).
 *
 * Both redirected to `/assignments?tab=1`, and Assignments kept its main tab in `useState(0)`, so the
 * query was read by nothing and the page always opened on Assignment Plans. Found while documenting
 * the address-only screens (#437), whose manual entry had to say so.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const APP = readFileSync(repo('web', 'src', 'App.tsx'), 'utf8');
const PAGE = readFileSync(repo('web', 'src', 'pages', 'AssignmentManagementPage.tsx'), 'utf8');

describe('which tab an address opens', () => {
  it('the names follow the tabs on screen, in order', () => {
    const labels = [...PAGE.matchAll(/<Tab label="([^"]+)" \/>/g)].map((m) => m[1]);
    expect(labels).toEqual(['Assignment Plans', 'Quick Auto-Assign', 'Assignment History', 'Yearly Plans', 'Capacity Matrix']);
    expect(ASSIGNMENT_TABS).toHaveLength(labels.length);
  });

  it('a name opens its tab', () => {
    expect(ASSIGNMENT_TABS.map(assignmentTabFrom)).toEqual([0, 1, 2, 3, 4]);
  });

  it('the old number still works, so a bookmark made from the old redirect opens the same tab', () => {
    expect(assignmentTabFrom('1')).toBe(1);
    expect(assignmentTabFrom('4')).toBe(4);
  });

  it('nothing, or anything else, opens Assignment Plans', () => {
    for (const v of [null, '', 'nonsense', '9', '-1', '1.5', 'QUICK']) expect(assignmentTabFrom(v)).toBe(0);
  });

  it('both old addresses redirect to Quick Auto-Assign by name', () => {
    expect(APP).toContain('<Route path="/auto-assign" element={<Navigate to="/assignments?tab=quick" replace />} />');
    expect(APP).toContain('<Route path="/quick-assign" element={<Navigate to="/assignments?tab=quick" replace />} />');
    expect(APP).not.toContain('/assignments?tab=1');
  });

  it('the page reads its tab from the address — the state that ignored it is gone', () => {
    expect(PAGE).toContain("const mainTab = assignmentTabFrom(params.get('tab'));");
    expect(PAGE).not.toMatch(/useState\(0\);\s*\/\/ 0=plans/);
  });
});
