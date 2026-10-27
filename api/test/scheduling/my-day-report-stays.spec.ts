import * as fs from 'fs';
import * as path from 'path';

/**
 * "ข้อมูลที่ถูกกรอกข้อมูลที่นี่ไม่ได้ไปแสดงผลที่ไหนเลย" — /my-day (owner, 2026-10-27).
 *
 * Two separate defects produced that one sentence, and both are pinned here because both are a
 * single clause that is easy to lose in a later edit.
 *
 * 1. The row you just filled in DISAPPEARED. A pending office visit shows on My Day whatever its
 *    date, so people open one from days ago and write the report. Saving made it `completed`, and
 *    completed rows were judged only on `visitAt` — not today — so the row vanished from the only
 *    page they were looking at. Nothing said it had saved.
 *
 * 2. The field LABELLED "Discussion Topics" on Customer 360 was blank for everything typed through
 *    the dialog, because the dialog stores that box in `note` while the field read the column
 *    literally called `discussionTopics`, which only the older Visit Records form ever writes.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);

describe('a report written today stays visible on My Day', () => {
  const svc = fs.readFileSync(repo('api', 'src', 'scheduling', 'scheduling.service.ts'), 'utf8');
  const block = (() => {
    const at = svc.indexOf('Office Visit Reports — visits assigned to this salesperson');
    expect(at).toBeGreaterThan(-1);
    return svc.slice(at, at + 2200);
  })();

  it('a completed visit qualifies by the day it was WRITTEN UP, not only the day it happened', () => {
    expect(block).toMatch(/status: 'completed', updatedAt: \{ gte: rangeFrom, lte: rangeToEnd \}/);
  });

  it('without dropping the original rule — the visit date still qualifies on its own', () => {
    // the two are alternatives, not a narrowing: a visit that happened in range must still show
    // even if nobody has touched it since
    expect(block).toMatch(/status: 'completed', visitAt: \{ gte: rangeFrom, lte: rangeToEnd \}/);
  });

  it('and pending visits still show whatever their date', () => {
    // these are outstanding to-dos; date-filtering them is how the work gets forgotten
    expect(block).toMatch(/status: \{ not: 'completed' \}/);
  });

  it('compares against the END of the "to" day, not midnight', () => {
    // `visitAt`/`updatedAt` are timestamps: `lte` midnight silently drops the whole last day —
    // the boundary class this codebase has already met and swept once
    expect(svc).toMatch(/const rangeToEnd = new Date\(rangeToDay\.getTime\(\) \+ DAY - 1\)/);
    expect(block).not.toMatch(/updatedAt: \{ gte: rangeFrom, lte: rangeToDay \}/);
  });
});

describe('the topics somebody typed are shown where they are labelled', () => {
  const tab = fs.readFileSync(repo('web', 'src', 'components', 'OfficeVisitReportsTab.tsx'), 'utf8');
  const dialog = fs.readFileSync(repo('web', 'src', 'components', 'OfficeVisitDialog.tsx'), 'utf8');

  it('the dialog really does store its "Discussion Topics" box in `note`', () => {
    // the premise of the fix. If this ever changes, the fallback below becomes wrong rather than
    // merely unnecessary, so it is asserted instead of assumed.
    expect(dialog).toMatch(/const \[note, setNote\] = useState\(''\); \/\/ "Discussion Topics" free-text \(stored in OfficeVisit\.note\)/);
    expect(dialog).toMatch(/label="Discussion Topics" value=\{note\}/);
    expect(dialog).not.toMatch(/discussionTopics/);
  });

  it('the detail panel falls back to `note`, like the three readers that already did', () => {
    expect(tab).toMatch(/label="Discussion Topics" value=\{sel\.discussionTopics\?\.length \? sel\.discussionTopics\.join\(', '\) : sel\.note\}/);
  });

  it('and shows `note` exactly once, so nothing is duplicated or lost', () => {
    // Notes carries `note` only when the topics column really has its own content (legacy rows
    // from the Visit Records form); otherwise Discussion Topics is already showing it
    expect(tab).toMatch(/label="Notes" value=\{sel\.discussionTopics\?\.length \? sel\.note : null\}/);
  });

  it('the collapsed row shows it too, instead of looking like an empty report', () => {
    expect(tab).toMatch(/\(r\.discussionTopics\?\.length \|\| r\.note \|\| r\.result \|\| r\.nextVisitDate\)/);
  });
});
