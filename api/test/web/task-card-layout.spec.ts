import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Owner, 2026-12-29, a phone screenshot of a task card ("Follow up deal", Delayed 87 days, Not started,
 * a big face under "Responsible", "Assigned by", the due date, then Start, Done, Comment, Attach and
 * Open each a full-width line): "make the visual of this place in the system more smart design
 * arrangement of space and information, it does not look good".
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');

describe('a task card in three tidy parts', () => {
  const card = web('pages', 'management', 'TaskCard.tsx');
  const quick = web('pages', 'management', 'TaskQuick.tsx');
  const row = web('pages', 'management', 'quickRow.ts');

  it('who and when are one block of label and value rows, beside the words on a wide screen', () => {
    const facts = card.slice(card.indexOf('function TaskFacts'), card.indexOf('export default function TaskCard'));
    for (const label of ["label('Responsible')", "label(finished ? 'Finished' : 'Due')", "label('Created')", "label('Assigned by')"]) expect(facts).toContain(label);
    expect(facts).toContain("gridTemplateColumns: 'auto minmax(0, 1fr)'");
    expect(card).toContain("<Stack direction={{ xs: 'column', md: 'row' }}");
    expect(card).toContain('<TaskFacts t={t} people={people} focus={focus} late={late} showAssigner={showAssigner} />');
  });

  it('the due date is said once: "Due  3 October 2026", not "Due  Was due 3 October 2026"', () => {
    expect(card).toContain('function dueValue(t: TaskRow)');
    expect(card).toContain("if (isLate(t) || t.status === 'cancelled') return dayText(t.firstDue ?? t.dueDate);");
    expect(card).not.toContain('dueLine(t)');
  });

  it('the buttons are one row along the bottom: the quick ones laid out in it, then Open', () => {
    const bottom = card.slice(card.indexOf('<QuickRow.Provider value>'));
    expect(bottom).toContain('<QuickRow.Provider value>{extra}</QuickRow.Provider>');
    expect(bottom.indexOf('{extra}')).toBeLessThan(bottom.indexOf('{action}'));
    expect(card).toContain("display: 'flex', flexWrap: 'wrap', gap: 1");
  });

  it('in that row Start and Done are a pair on a phone; Comment and Attach share the next line', () => {
    expect(quick).toContain('const inRow = useContext(QuickRow);');
    expect(quick).toContain("flex: { xs: '1 1 calc(50% - 8px)', md: '0 0 auto' }");
    expect(quick).toContain("flex: { xs: '1 1 0', md: '0 0 auto' }");
    expect(quick).toContain("inRow ? { sx: { display: 'contents' } }");
    // a button too wide for what is left of a line goes to the next one, never past its edge
    expect(row).toContain("minWidth: 'auto'");
  });

  it('on the board\'s small cards (no row) the quick buttons stay stacked, full width, as before', () => {
    expect(row).toContain('export const QuickRow = createContext(false);');
    expect(quick).toContain("{ spacing: 1, sx: { mt: 1.5 } }");
    expect(quick).toContain('fullWidth={!inRow}');
    expect(web('pages', 'management', 'TaskPipeline.tsx')).toContain('{onChanged && <TaskQuick t={t} onChanged={onChanged} />}');
  });

  it('a button of the row does not open the task behind it', () => {
    expect(card).toContain('<Box onClick={(e) => e.stopPropagation()}');
    expect(quick).toContain('onClick={stop}');
  });

  it('My task plan: with its own Start on the card, the card\'s button only says Open', () => {
    const my = web('pages', 'management', 'MyTasksPage.tsx');
    expect(my).toContain("if (status === 'pending') return quick?.includes('start') ? 'Open' : 'Start working';");
    expect(my).toContain('action={mainAction(t.status, t.quick)}');
  });

  it('every part the card showed is still on it', () => {
    for (const piece of ['<DelayMark task={t}', '<ProgressMark status={t.status}', '<PrivateTaskChip', '<ChannelChip', '<LastWords t={t} query={query} />',
      'Nothing written on it yet.', 'The person you looked for', 'and {people.length - 4} more', 't.assigneePosition', 't.assignedByPosition']) {
      expect(card).toContain(piece);
    }
  });
});
