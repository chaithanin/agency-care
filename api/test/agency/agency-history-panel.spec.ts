import { readFileSync } from 'fs';
import { join } from 'path';
import { taskBuckets, type AgencyTask } from '../../../web/src/utils/agencyProfile';
import {
  NOT_RECORDED, countText, keywordText, scoreText, taskFigures, textOrMissing, verificationText, yesNo,
} from '../../../web/src/utils/agencyHistory';

/**
 * The agency page's Overview tab (owner, 2026-11-18): "here we need to show task done, and task
 * pending", and the Status / Profile panel, where values never entered were shown as 0 (the
 * agency score defaults to 0 in the database) or as raw database words ("not_verified").
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const task = (id: string, status: string, dueDate: string | null = null): AgencyTask => ({ id, title: id, status, dueDate });
const TODAY = '2026-11-18';

describe('task figures', () => {
  const rows = [
    task('d1', 'done'), task('d2', 'done'),
    task('o1', 'pending', '2026-11-20'),
    task('o2', 'in_progress', TODAY),        // due today: still open until the day ends
    task('late', 'pending', '2026-11-10'),   // past its date: pending AND overdue
    task('flag', 'overdue'),                 // flagged overdue by status
    task('c1', 'cancelled'),                 // neither done nor pending
  ];

  it('counts done, pending (overdue included) and overdue', () => {
    expect(taskFigures(rows, TODAY)).toEqual({ done: 2, pending: 4, overdue: 2, cancelled: 1 });
  });

  it('agrees with the groups the Tasks tab draws, row for row', () => {
    const b = taskBuckets(rows, TODAY);
    const f = taskFigures(rows, TODAY);
    expect(f.done).toBe(b.done.length);
    expect(f.pending).toBe(b.open.length + b.overdue.length);
    expect(f.overdue).toBe(b.overdue.length);
  });

  it('no tasks is 0 and 0, not a blank', () => {
    expect(taskFigures([], TODAY)).toEqual({ done: 0, pending: 0, overdue: 0, cancelled: 0 });
  });
});

describe('a value never entered says so', () => {
  it('the database default score of 0 is "Not scored", not 0', () => {
    expect(scoreText(0, null)).toBe('Not scored');
    expect(scoreText(null, null)).toBe('Not scored');
    expect(scoreText(undefined, '')).toBe('Not scored');
  });

  it('a real score is shown with its grade; a grade alone is shown as a grade', () => {
    expect(scoreText(72, 'A')).toBe('72 / 100 (A)');
    expect(scoreText(40, null)).toBe('40 / 100');
    expect(scoreText(0, 'C')).toBe('Grade C');
  });

  it('an unanswered yes/no is "Not recorded" - and "No" is still No', () => {
    expect(yesNo(null)).toBe(NOT_RECORDED);
    expect(yesNo(undefined)).toBe(NOT_RECORDED);
    expect(yesNo(false)).toBe('No');
    expect(yesNo(true)).toBe('Yes');
  });

  it('a count never entered is "Not recorded" - and a real 0 is still 0', () => {
    expect(countText(null)).toBe(NOT_RECORDED);
    expect(countText(undefined)).toBe(NOT_RECORDED);
    expect(countText(0)).toBe('0');
    expect(countText(12)).toBe('12');
  });

  it('blank text is "Not recorded"', () => {
    expect(textOrMissing('  ')).toBe(NOT_RECORDED);
    expect(textOrMissing(null)).toBe(NOT_RECORDED);
    expect(textOrMissing('Phuket')).toBe('Phuket');
  });
});

describe('stored keywords read as words', () => {
  it('verification', () => {
    expect(verificationText('not_verified')).toBe('Not verified');
    expect(verificationText('need_review')).toBe('Needs review');
    expect(verificationText(null)).toBe(NOT_RECORDED);
  });

  it('pipeline stage, approval and tier', () => {
    expect(keywordText('grade_a')).toBe('Grade A');
    expect(keywordText('pending_approval')).toBe('Pending Approval');
    expect(keywordText('gold')).toBe('Gold');
    expect(keywordText(null)).toBe(NOT_RECORDED);
  });
});

describe('the page uses them', () => {
  const page = WEB('pages', 'AgencyDetailPage.tsx');

  it('the score is no longer printed straight from the column', () => {
    expect(page).not.toContain('a.agencyScoreNum ?? a.agencyScore');
    expect(page).toContain('scoreText(a.agencyScoreNum, a.agencyScore)');
  });

  it('no raw keyword or bare null reaches the Status / Profile panel', () => {
    expect(page).not.toContain('value={a.verificationStatus}');
    expect(page).not.toContain('value={a.numSalesAgents}');
    expect(page).toContain('verificationText(a.verificationStatus)');
    expect(page).toContain('countText(a.numSalesAgents)');
  });

  it('the task figures come from the Tasks tab’s own request', () => {
    const tab = WEB('components', 'agency', 'AgencyTasksTab.tsx');
    expect(tab).toContain("api.get<AgencyTask[]>('/tasks', { params: { agencyId } })");
    expect(page).toContain("api.get<AgencyTask[]>('/tasks', { params: { agencyId } })");
    expect(page).toContain('taskFigures(');
  });

  it('every figure that has rows on this page opens them through DrillDown', () => {
    expect(page).toContain("import DrillDown from '../components/DrillDown';");
    expect(page).toContain('<DrillDown onClick={f.open} label={f.openLabel}>');
    expect(page).toContain("onOpen('Activity', ['office_visit', 'appointment'])");
    expect(page).toContain("onOpen('Tasks')");
    // the Activity tab is remounted with the kinds pre-selected
    expect(page).toContain('initialTypes={timelineTypes ?? undefined}');
  });
});
