import { readFileSync } from 'fs';
import { join } from 'path';
import {
  PROJECTS_PRESENTED, presentedMatches, presentedProjects, presentedSummary, presentedText,
} from '../../../web/src/utils/projectsPresented';
import { PROJECTS } from '../../../web/src/api/projects';
import { VISIT_FIELD_LABEL, officeVisitContext } from '../../src/home/feed-detail.rules';

/**
 * The owner, 2027-01-02: "Freelances Amita Garg bring new customer name Refer, assisted by Thomas for
 * information tour. They wants to see presentation of MGB and the Cloud. Need to add all multiple
 * projects we have and we can choose 3 or 2 projects to show. So in the reporting it show how many
 * projects we show to this agency or customer when they come to visit us".
 *
 * The owner chose the Office Visit's Interested Project box for it, renamed "Projects presented" -
 * no new column, and the visits already logged count.
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('what a visit presented', () => {
  it('each project once, as picked; none when the box was left empty', () => {
    expect(presentedProjects({ interestedProjects: ['Marina Golden Bay', 'The Cloud', 'Marina Golden Bay', ' '] }))
      .toEqual(['Marina Golden Bay', 'The Cloud']);
    expect(presentedProjects({ interestedProjects: null })).toEqual([]);
    expect(presentedProjects({})).toEqual([]);
  });

  it('reads as how many and which', () => {
    expect(presentedText({ interestedProjects: ['Marina Golden Bay', 'The Cloud'] }))
      .toBe('2 projects presented: Marina Golden Bay, The Cloud');
    expect(presentedText({ interestedProjects: ['Love It'] })).toBe('1 project presented: Love It');
    expect(presentedText({ interestedProjects: [] })).toBeNull();
  });

  it('the report counts visits, presentations and each project, the deleted visits left out', () => {
    const s = presentedSummary([
      { interestedProjects: ['Marina Golden Bay', 'The Cloud'] },
      { interestedProjects: ['The Cloud'] },
      { interestedProjects: ['The Cloud', 'Love It', 'Harmonia'], deletedAt: '2027-01-02T10:00:00Z' },
      { interestedProjects: [] },
    ]);
    expect(s).toEqual({
      visits: 2,
      presentations: 3,
      projects: [{ name: 'The Cloud', n: 2 }, { name: 'Marina Golden Bay', n: 1 }],
    });
  });

  it('a picked project lists only the visits that presented it', () => {
    expect(presentedMatches({ interestedProjects: ['The Cloud'] }, 'The Cloud')).toBe(true);
    expect(presentedMatches({ interestedProjects: ['Love It'] }, 'The Cloud')).toBe(false);
    expect(presentedMatches({ interestedProjects: [] }, '')).toBe(true);
  });

  it('every project of the company can be chosen, MGB and The Cloud among them, up to 3', () => {
    expect(PROJECTS).toEqual(expect.arrayContaining(['Marina Golden Bay', 'The Cloud']));
    expect(PROJECTS.length).toBeGreaterThanOrEqual(13);
    expect(web('api', 'projects.ts')).toContain('export const MAX_INTERESTED_PROJECTS = 3;');
  });
});

describe('where it shows', () => {
  it('the Office Visit form names the box "Projects presented"', () => {
    expect(PROJECTS_PRESENTED).toBe('Projects presented');
    expect(web('components', 'OfficeVisitDialog.tsx'))
      .toContain('<ProjectMultiSelect value={interestedProjects} onChange={setInterestedProjects} label={PROJECTS_PRESENTED} />');
  });

  it('the Office Visits report: a line under each visit\'s type, the detail, the count per project, the PDF', () => {
    const page = web('pages', 'OfficeVisitsPage.tsx');
    expect(page.match(/🏙 \{presentedText\(r\)\}/g)?.length).toBe(2); // phone card + table row
    expect(page).toContain('const presented = presentedSummary(inScope);');
    expect(page).toContain('const visible = shown ? inScope.filter((r) => presentedMatches(r, shown)) : inScope;');
    expect(page).toContain('onClick={() => setShown(shown === p.name ? \'\' : p.name)}');
    expect(page).toContain('🏙 {PROJECTS_PRESENTED} ({presentedProjects(detail).length})');
    expect(page).toContain("(presentedText(r) ? `\\n${presentedText(r)}` : '')");
  });

  it('the customer\'s visit reports and the History / Home feed details use the same name', () => {
    expect(web('components', 'OfficeVisitReportsTab.tsx')).toContain('label={`${PROJECTS_PRESENTED}');
    expect(VISIT_FIELD_LABEL.interestedProjects).toBe('Projects presented');
    const out = officeVisitContext({ customerName: 'Refer', interestedProjects: ['Marina Golden Bay', 'The Cloud'] }, { name: 'Amita Garg' }, 'Thomas', 0);
    expect(out['Projects presented']).toBe('Marina Golden Bay, The Cloud');
    expect(out['Interested projects']).toBeUndefined();
  });
});
