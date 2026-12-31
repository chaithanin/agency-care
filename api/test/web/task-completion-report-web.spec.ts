import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { COMPLETION_MAX, COMPLETION_MIN, DECIDES_REQUEST } from '../../src/task/task-completion.rules';

/**
 * Every web control that marks a task done opens the one completion-report dialog (owner, 2026-12-24:
 * "Every manual Done: every screen that marks a task done asks for the report").
 *
 * What these tests hold, from the source:
 *  - the dialog asks one required text, the Report (two, What happened and Result, until 2026-12-29),
 *    keeps Save closed until it is long enough by the server's own numbers, shows the server's refusal,
 *    and sends the files to the task's Files only after the Done was saved;
 *  - no screen sends `status: 'done'` for a task by itself any more - only the dialog's `completeTask`
 *    does, with the report in the body - and every screen that moves a task's status (PATCH /tasks/:id
 *    with a status, POST /tasks/bulk-status) is one this test knows and checks, so a new one cannot
 *    slip past it;
 *  - each of those screens routes its Done (button, menu, edit form, bulk bar) through the dialog;
 *  - the report is shown where a task is shown, and a done task in the Tasks list carries a small mark.
 */

const WEB = join(__dirname, '..', '..', '..', 'web', 'src');
const web = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf8');

const DIALOG = web('components', 'task', 'CompleteTaskDialog.tsx');

/** The screens that move a task's status, and so must ask for the report on Done. */
const DONE_CONTROLS: Record<string, string> = {
  'components/task/TaskHubPanels.tsx': 'the task page\'s Move to: Complete / Done (also in the Activity panel)',
  'pages/management/TaskQuick.tsx': 'the Done button on the task cards of every Management page',
  'pages/TasksPage.tsx': 'the row\'s Done, its Status menu, the edit form and the bulk bar',
  'components/home/OverdueTasksWidget.tsx': 'Home\'s overdue list: select and Done',
  'pages/AppointmentPage.tsx': 'the calendar\'s task quick edit: Mark done and the Status field',
};

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}
const rel = (p: string) => relative(WEB, p).replace(/\\/g, '/');
const ALL = sources(WEB).map((p) => ({ file: rel(p), src: readFileSync(p, 'utf8') }));

describe('the dialog', () => {
  it('asks one Report, required, in one box (owner, 2026-12-29 "combine the 2 boxes") - the box the task page\'s Approve uses too', () => {
    const fields = DIALOG.slice(DIALOG.indexOf('export function CompletionFields('), DIALOG.indexOf('export function CompletionReportView'));
    expect(fields).toContain('label="Report" required fullWidth multiline');
    expect(fields.match(/<TextField/g)).toHaveLength(1);
    expect(fields).not.toMatch(/What happened|'Result'/);
    expect(DIALOG).toContain('<CompletionFields value={{ text }} disabled={busy} autoFocus onChange={(v) => setText(v.text)} />');
    expect(DIALOG).toContain('const ok = completionReady({ text });');
    expect(DIALOG).toContain('export interface CompletionDraft { text: string }');
  });

  it('it sends the one text; the server still reads a report of the two parts of before', () => {
    expect(DIALOG).toContain('closed = (await save({ text: text.trim() })) ?? taskIds;');
  });

  it(`its limits are the server's: at least ${COMPLETION_MIN} characters that are not spaces, at most ${COMPLETION_MAX}`, () => {
    expect(DIALOG).toContain(`export const COMPLETION_MIN = ${COMPLETION_MIN};`);
    expect(DIALOG).toContain(`export const COMPLETION_MAX = ${COMPLETION_MAX};`);
    expect(DIALOG).toMatch(/const solid = \(s: string\) => s\.replace\(\/\\s\/g, ''\)\.length;/);
  });

  it('Save stays closed until the report is long enough, and while it saves', () => {
    expect(DIALOG).toContain('export const completionReady = (d: CompletionDraft) => ready(d.text);');
    expect(DIALOG).toMatch(/const ok = completionReady\(\{ text \}\);/);
    expect(DIALOG).toMatch(/disabled=\{busy \|\| !ok\}/);
  });

  it('any text opens Mark as done (owner, 2026-12-27 "Accept any text"); a box of spaces only says so', () => {
    expect(COMPLETION_MIN).toBe(1);
    expect(DIALOG).toContain("short ? 'Write something here'");
    expect(DIALOG).not.toMatch(/At least \$\{COMPLETION_MIN\} characters/);
  });

  it('a refusal from the server is shown in the dialog, and nothing closes', () => {
    expect(DIALOG).toMatch(/catch \(e\) \{\s*setErr\(errMsg\(e\)\); setBusy\(false\);\s*return;/);
    expect(DIALOG).toMatch(/\{err && <Alert severity="error">\{err\}<\/Alert>\}/);
  });

  it('files are optional and go to the task\'s Files only after the Done was saved', () => {
    const saved = DIALOG.indexOf('await save(');
    const upload = DIALOG.indexOf('api.post(`/attachments/task/${id}`');
    expect(saved).toBeGreaterThan(-1);
    expect(upload).toBeGreaterThan(saved);
    expect(DIALOG).toContain('Attach files (optional)');
  });

  it('several tasks at once: one report, and the dialog says it is written on each', () => {
    expect(DIALOG).toMatch(/The same report is written on each of the \$\{count\} tasks/);
  });

  it('the tasks whose Done is a request\'s decision are the server\'s list - theirs asks for the report too, starting blank', () => {
    const listed = /export const DECIDES_REQUEST: readonly string\[\] = \[([^\]]+)\]/.exec(DIALOG)?.[1].match(/'[a-z_]+'/g)?.map((x) => x.slice(1, -1));
    expect(listed).toEqual([...DECIDES_REQUEST]);
  });

  it('the one Done it sends carries the report', () => {
    expect(DIALOG).toMatch(/api\.patch\(`\/tasks\/\$\{taskId\}`, \{ \.\.\.extra, status: 'done', completion \}\)/);
  });
});

describe('no screen marks a task done without it', () => {
  it('only the dialog sends status: \'done\' to PATCH /tasks/:id', () => {
    const offenders = ALL.filter(({ file, src }) => file !== 'components/task/CompleteTaskDialog.tsx'
      && /api\.patch\(`\/tasks\/\$\{[^}]+\}`,\s*\{[^}]*status:\s*'done'/.test(src)).map((x) => x.file);
    expect(offenders).toEqual([]);
  });

  it('every screen that moves a task\'s status is one this test checks', () => {
    const moving = ALL.filter(({ file, src }) => file !== 'components/task/CompleteTaskDialog.tsx' && (
      /api\.patch\(`\/tasks\/\$\{[^}]+\}`,\s*\{[^}]*\bstatus\b/.test(src)
      || /api\.patch\(`\/tasks\/\$\{[^}]+\}`,\s*body\)/.test(src)
      || src.includes("'/tasks/bulk-status'")
      || /\bcompleteTask\(/.test(src)
    )).map((x) => x.file).sort();
    // TaskActivityActions moves only to Not done (pending); its Done is TaskHubPanels' block
    expect(moving).toEqual([...Object.keys(DONE_CONTROLS), 'components/task/TaskActivityActions.tsx'].sort());
  });

  for (const [file, what] of Object.entries(DONE_CONTROLS)) {
    it(`${file} (${what}) opens the completion dialog`, () => {
      const src = web(...file.split('/'));
      expect(src).toMatch(/import CompleteTaskDialog[^;]+from '[./]+(?:(?:components\/)?task\/)?CompleteTaskDialog'/);
      expect(src).toContain('<CompleteTaskDialog');
    });
  }

  it('the task page: Complete / Done opens the dialog; the optional note is gone', () => {
    const src = web('components', 'task', 'TaskHubPanels.tsx');
    expect(src).toMatch(/s === 'done' \? setDoneOpen\(true\)/);
    expect(src).not.toContain('Completion note (optional)');
    expect(src).not.toMatch(/move\('done'/);
    expect(src).toMatch(/save=\{\(c\) => completeTask\(t\.id, c\)\}/);
  });

  it('TaskActivityActions moves a task only to Not done here; Done is the task page\'s block', () => {
    const src = web('components', 'task', 'TaskActivityActions.tsx');
    expect(src).not.toMatch(/status: 'done'/);
    expect(src).toContain('<TaskQuickControls t={rest}');
  });

  it('the Management cards: Done opens the dialog, Start is unchanged', () => {
    const src = web('pages', 'management', 'TaskQuick.tsx');
    expect(src).toMatch(/if \(move === 'done'\) \{ setCompleting\(true\); return; \}/);
    expect(src).toMatch(/save=\{\(c\) => completeTask\(t\.id, c\)\}/);
  });

  it('the Tasks page: the row\'s Done, its Status menu, the edit form and the bulk bar all ask for the report', () => {
    const src = web('pages', 'TasksPage.tsx');
    expect(src).toMatch(/onClick=\{\(\) => askDone\(tk\)\}><CheckCircleOutlineIcon/);
    expect(src).toMatch(/if \(to === 'done'\) \{ askDone\(tk\); return; \}/);
    expect(src).toMatch(/if \(body\.status === 'done'\) \{[\s\S]{0,300}askDone\(editTask, rest/);
    expect(src).toMatch(/setCompleteFor\(\{ ids, save: \(c\) => runBulk\('done', ids, undefined, c\) \}\)/);
    expect(src).toMatch(/'\/tasks\/bulk-status', \{ ids: part, status, reason, completion \}/);
    expect(src).toMatch(/count=\{completeFor\?\.ids\.length \?\? 1\}/);
    // a request's task too (owner, 2026-12-25): no Done goes out without the dialog, and a request's
    // starts blank - each decision writes its own report, never the one an earlier stage left
    expect(src.match(/setStatus\([^)]*'done'\)/g)).toBeNull();
    expect(src).not.toContain('doneOf');
    expect(src).toContain('initial: decidesRequest(tk.managedIn) ? null : completionOf(tk.report),');
  });

  it('Home\'s overdue list: Done opens the dialog and sends the one report with the ticked tasks', () => {
    const src = web('components', 'home', 'OverdueTasksWidget.tsx');
    expect(src).toMatch(/onClick=\{\(\) => setCompleting\(\[\.\.\.ticked\]\)\}>Done<\/Button>/);
    expect(src).toMatch(/\.\.\.\(completion \? \{ completion \} : \{\}\)/);
    expect(src).toMatch(/count=\{completing\?\.length \?\? 1\}/);
    expect(src).not.toMatch(/clear\('done'\)/);
  });

  it('the calendar\'s quick edit: Mark done, and Save with Done chosen, both open the dialog', () => {
    const src = web('pages', 'AppointmentPage.tsx');
    expect(src).toMatch(/const markDone = \(\) => setCompleting\(true\);/);
    expect(src).toMatch(/if \(doneChosen\) \{ setCompleting\(true\); return; \}/);
  });

  it('CONTROL - undo / reopen is unchanged: no report is asked to move a task back', () => {
    const tasks = web('pages', 'TasksPage.tsx');
    expect(tasks).toMatch(/const setStatus = async \(id: string, status: string\) => \{\s*try \{ await api\.patch\(`\/tasks\/\$\{id\}`, \{ status \}\); load\(\); \}/);
    expect(web('components', 'task', 'TaskActivityActions.tsx')).toMatch(/patch\(\{ status: 'pending' \}, 'Marked as not done\.'\)/);
  });
});

describe('the task page\'s "Approve the request" (a request\'s Done) asks for the report too', () => {
  const page = () => web('pages', 'management', 'TaskDetailPage.tsx');

  it('the Approve dialog has the same one box, blank each time it opens, and stays shut until it is written', () => {
    const src = page();
    expect(src).toContain('<CompletionFields value={decisionReport} onChange={setDecisionReport} disabled={busy} autoFocus />');
    expect(src).toMatch(/setDecisionReport\(NO_REPORT\); setDeciding\('approve'\)/);
    expect(src).toContain("(deciding === 'approve' && !completionReady(decisionReport))");
  });

  it('it sends the report with the decision, and a refusal keeps the dialog open with what was written', () => {
    const src = page();
    expect(src).toContain("await act('decide', { action, note: decisionNote, completion }");
    expect(src).toContain('if (done) setDeciding(null);');
    expect(src).toMatch(/\{err && <Alert severity="error" sx=\{\{ mb: 2 \}\}>\{err\}<\/Alert>\}\s*\{deciding === 'approve' &&/);
  });

  it('rejecting keeps its required reason and no report', () => {
    expect(page()).toContain("(deciding === 'reject' && !decisionNote.trim())");
    expect(page()).toContain("const completion = action === 'approve'");
  });
});

describe('the report is shown', () => {
  it('on the task page and in the Activity panel', () => {
    expect(web('pages', 'management', 'TaskDetailPage.tsx')).toContain('<CompletionReportView report={t.report}');
    expect(web('components', 'ActivityDetailDialog.tsx')).toMatch(/kind === 'task' && <CompletionReportView report=\{data\.report\}/);
  });

  it('as one text, who wrote it and when - a report of before as what happened over the result, as the server reads it', () => {
    const view = DIALOG.slice(DIALOG.indexOf('export function CompletionReportView'), DIALOG.indexOf('export function CompletionMark'));
    for (const s of ['{c.text}', 'c.byName', 'formatDateTime(c.at)']) expect(view).toContain(s);
    expect(view).not.toContain('What happened');
    const server = readFileSync(join(__dirname, '..', '..', 'src', 'task', 'task-completion.rules.ts'), 'utf8');
    for (const src of [DIALOG, server]) {
      expect(src).toContain("if (!what || !result || what.toLowerCase() === result.toLowerCase()) return what || result;");
      expect(src).toContain('return `${what}\\n${result}`;');
    }
    expect(web('pages', 'management', 'TaskDetailPage.tsx')).toContain("const NO_REPORT: CompletionDraft = { text: '' };");
  });

  it('a done task in the Tasks list carries a small Report mark', () => {
    expect(web('pages', 'TasksPage.tsx')).toContain("{tk.status === 'done' && <CompletionMark report={tk.report} />}");
    expect(DIALOG).toMatch(/label="Report"/);
  });

  it('the task page\'s "Submitted Report" is the Management work report, not a completion report alone', () => {
    const page = web('pages', 'management', 'TaskDetailPage.tsx');
    expect(page).toMatch(/\(t\.status === 'submitted' \|\| t\.status === 'done'\) && hasWorkReport\(t\.report\)/);
  });
});
