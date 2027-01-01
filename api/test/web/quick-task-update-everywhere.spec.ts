import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * "Add button to easily change task status from here ... build skills and apply it everywhere in the
 * system to help the user quickly update task info: if they click it, open a small box to insert a
 * report or tag someone and change status, easily and fast, from all reports view interface"
 * (owner, 2026-12-30, on the Management Dashboard's Overdue tasks box).
 *
 * One box does it: web/src/components/task/TaskQuickUpdate.tsx. Skill: .claude/skills/quick-task-update.
 * This keeps it everywhere:
 *   1. every list that shows tasks with their status carries it (PLACES);
 *   2. any new screen that links to a task is either given it or named here with the reason (NOT_A_LIST),
 *      so a new task list cannot quietly go without it;
 *   3. the box decides nothing itself: it reuses the cards' buttons (TaskQuick) and the task's chat
 *      (RecordChat), and the server says which buttons this person gets.
 */
const ROOT = join(__dirname, '..', '..', '..');
const WEB = join(ROOT, 'web', 'src');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');
const web = (p: string) => readFileSync(join(WEB, p), 'utf8');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? tsxFiles(p) : p.endsWith('.tsx') ? [p] : [];
  });
}
const rel = (f: string) => relative(WEB, f).replace(/\\/g, '/');

/** Each list of tasks, and the call that puts the box beside the status there. */
const PLACES: [file: string, what: string, call: string][] = [
  ['components/intelligence/IntelRecords.tsx', 'every records box of the dashboards (Overdue tasks, Tasks...)', '<TaskUpdateBeside r={r}'],
  ['pages/management/TaskCard.tsx', 'Management cards: Home, My task plan, Sellers\' tasks, All tasks, search', '<TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />'],
  ['pages/management/TaskPipeline.tsx', 'the task pipeline', '<TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />'],
  ['pages/management/TaskCalendar.tsx', 'the calendar\'s day lists', '<TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />'],
  ['pages/management/DailyReportPage.tsx', 'Daily report, Tasks of the day', '<TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />'],
  ['pages/management/MeetingDetailPage.tsx', 'a meeting\'s action items', '<TaskQuickUpdate taskId={a.taskId} title={a.text} onChanged={onReload} />'],
  ['components/MyDayManagement.tsx', 'My Day, Tasks', '<TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />'],
  ['pages/TasksPage.tsx', 'My Day & Tasks, Tasks', '<TaskQuickUpdate taskId={tk.id} title={tk.title} onChanged={() => void load()} />'],
  ['components/task/AssignedByMe.tsx', 'My Day & Tasks, Assigned by me (owner, 2027-01-01)', '<TaskQuickUpdate taskId={tk.id} title={tk.title} onChanged={changed} />'],
  ['components/CustomerTasksTab.tsx', 'a customer\'s Task tab', '{t.canOpen && <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={load} />}'],
  ['components/agency/AgencyTasksTab.tsx', 'an agency\'s Tasks tab', '<TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />'],
  ['components/home/OverdueTasksWidget.tsx', 'Home, Overdue Tasks', '{!selecting && <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={onChanged} />}'],
  ['components/agency/TeamRequestsList.tsx', 'Agency Requests, each person\'s task', '<TaskQuickUpdate taskId={p.taskId}'],
  ['pages/PlansPage.tsx', 'Plans, Tasks due in this period', '<TaskQuickUpdate taskId={tk.id} title={tk.title} onChanged={loadTasks} />'],
  ['components/SellerCard.tsx', 'a seller\'s card, Tasks', '<TaskQuickUpdate taskId={t.id} title={t.title} onChanged={load} />'],
  ['pages/EmployeeFilePage.tsx', 'an employee\'s file, Tasks', '<TaskQuickUpdate taskId={t.id} title={t.title} onChanged={load} />'],
  ['pages/DealsPage.tsx', 'a deal\'s Related tasks', '<TaskQuickUpdate taskId={t.id} title={t.title} onChanged={() => void load()} />'],
  ['components/MessageTask.tsx', 'the task of a chat message (employee chat, WhatsApp, inbox, record chats)', '<TaskQuickUpdate taskId={task.id}'],
  ['pages/online-sale/inbox/MessageRow.tsx', 'Unified Inbox, a task in a chat', '{t.canOpen && <TaskQuickUpdate taskId={t.id} title={t.title} />}'],
  ['pages/online-sale/inbox/ChatList.tsx', 'Unified Inbox, a chat\'s task in the list', '<TaskQuickUpdate taskId={t.id} title={t.title} variant="icon" />'],
  ['components/AgencyRequestTaskLine.tsx', 'advertising and material requests, their task', '<TaskQuickUpdate taskId={task.id} title={task.title} onChanged={onCreated} />'],
  ['pages/ApprovalCenterPage.tsx', 'Approval Center, a request\'s task', '<TaskQuickUpdate taskId={task.id} title={task.title} onChanged={onCreated} />'],
  ['pages/LeavePage.tsx', 'a leave\'s task', '<TaskQuickUpdate taskId={task.id} title={task.title} />'],
  ['components/FollowUpCard.tsx', 'a visit\'s follow-up task', '<TaskQuickUpdate taskId={next.taskId}'],
  ['pages/WorkflowsPage.tsx', 'a workflow\'s step tasks', '<TaskQuickUpdate taskId={tk.id} title={tk.title} variant="icon" onChanged={onChanged} />'],
  ['components/agency/RelationshipRecordsDialog.tsx', 'an agency\'s History with us, task rows', "{r.source === 'task' && <Box sx={{ mt: 0.5 }}><TaskQuickUpdate taskId={r.id}"],
  ['components/MatrixRowStanding.tsx', 'Agency Matrix, the tasks to follow up at an agency not on the seller\'s list', "<TaskQuickUpdate taskId={t.taskId} title={t.title} variant={compact ? 'icon' : 'button'} onChanged={onChanged} />"],
  ['components/search/AgentAnswer.tsx', 'the search agent\'s task cards (owner, 2026-12-30)', '<TaskQuickUpdate taskId={c.id} title={c.title} />'],
];

/**
 * Screens that link to a task and do not carry the box, each with why. A new file that links to
 * /management/tasks/ must either use TaskQuickUpdate or be added here with its reason.
 */
const NOT_A_LIST: Record<string, string> = {
  'App.tsx': 'the routes',
  'components/RecordChat.tsx': 'the chat itself, which is inside the box; its message task chips carry it (MessageTask.tsx)',
  'components/intelligence/RowActions.tsx': 'a menu of links; the records box puts the button beside it',
  'components/task/TaskActivityActions.tsx': "one task's own controls, in the activity drawer",
  'components/task/TaskHubPanels.tsx': "the task page's own panels",
  'pages/management/TaskDetailPage.tsx': 'the task page itself',
  'pages/management/TaskQuick.tsx': "the cards' buttons, which the box reuses",
  'pages/management/AssignTaskWizard.tsx': 'a form that makes a task',
  'pages/AgencyMatrixPage.tsx': 'one-letter cells, too small for a button; each opens its task',
  'pages/ExpensePage.tsx': 'Open task only; no task status is shown',
  'pages/HelpRequestsPage.tsx': "one help request's page, not a list",
  'pages/PrDetailPage.tsx': "one purchase request's page, not a list",
};

/** The files that link to a task, have no box and give no reason. */
function withoutBox(files: { name: string; src: string }[]) {
  return files
    .filter((f) => !f.name.endsWith('TaskQuickUpdate.tsx'))
    .filter((f) => f.src.includes('management/tasks/') && !f.src.includes('TaskQuickUpdate'))
    .map((f) => f.name)
    .filter((n) => !(n in NOT_A_LIST));
}

describe('quick task update: on every list of tasks', () => {
  it.each(PLACES)('%s (%s)', (file, _what, call) => {
    const src = web(file);
    expect(src).toMatch(/import TaskQuickUpdate from '[^']*task\/TaskQuickUpdate';/);
    expect(src).toContain(call);
  });

  it('a new screen that links to a task carries the box, or says here why not', () => {
    expect(withoutBox(tsxFiles(WEB).map((f) => ({ name: rel(f), src: readFileSync(f, 'utf8') })))).toEqual([]);
  });

  it('NEGATIVE: the sweep finds a new task list without the box, and lets a named reason or the box through', () => {
    const list = "<Link to={`/management/tasks/${t.id}`}>{t.title}</Link> <Chip label={t.status} />";
    expect(withoutBox([
      { name: 'pages/NewTaskList.tsx', src: list },
      { name: 'pages/WithTheBox.tsx', src: `${list} <TaskQuickUpdate taskId={t.id} />` },
      { name: 'pages/management/TaskDetailPage.tsx', src: list },
      { name: 'pages/NoTasks.tsx', src: '<Chip label="Agency" />' },
    ])).toEqual(['pages/NewTaskList.tsx']);
  });

  it('every reason still names a file that exists and still links to a task', () => {
    for (const f of Object.keys(NOT_A_LIST)) {
      expect([f, web(f).includes('management/tasks/')]).toEqual([f, true]);
    }
  });
});

describe('the box decides nothing itself', () => {
  const box = web('components/task/TaskQuickUpdate.tsx');

  it('loads the task with the buttons the server gives this person', () => {
    expect(box).toContain('api.get<TaskRow>(`/management/tasks/${encodeURIComponent(taskId)}`)');
    const ctl = read('api', 'src', 'management', 'management.controller.ts');
    expect(ctl).toContain('this.board.quickFor(user, [t])');
  });

  it("changes the status through the cards' own buttons and writes through the task's chat", () => {
    expect(box).toContain('<TaskQuick t={buttons} onChanged={moved} />');
    expect(box).toContain('<RecordChat type="task" id={task.id}');
    // no call of its own that moves a task: Start, Done (with its report) and Approve are TaskQuick's
    expect(box).not.toMatch(/api\.(post|patch|put|delete)\(/);
  });

  it('the chat in the box is not offered twice (TaskQuick\'s Comment would open a second copy)', () => {
    expect(box).toContain('canComment: false');
  });

  it('a box never opens a box: inside it, the button is left out', () => {
    expect(box).toContain('const InQuickUpdate = createContext(false);');
    expect(box).toContain('if (inside || !taskId) return null;');
    expect(box).toContain('<InQuickUpdate.Provider value>');
  });

  it("a press or a key in the box never reaches the row behind it", () => {
    expect(box).toContain('const STOP = { onClick: stop, onMouseDown: stop, onTouchStart: stop, onKeyDown: stop, onKeyUp: stop } as const;');
    expect(box).toContain('{...STOP}');
  });

  it('left out of PDFs and printouts', () => {
    expect(box).toContain('className="pdf-hide no-print"');
  });
});

describe('the records boxes', () => {
  const rec = web('components/intelligence/IntelRecords.tsx');

  it("a task row has it beside its own Status; another row naming a task has it with the row's actions", () => {
    expect(rec).toContain("cols.find((c) => c.kind === 'status' && c.key === 'state') ?? null");
    expect(rec).toContain("r.entity === 'task' && !!r.taskId && !!statusCol");
    expect(rec.match(/\{r\.taskId && !besideStatus\(r, statusCol\) && <TaskQuickUpdate/g)).toHaveLength(2);
    expect(rec.match(/\{c === statusCol && besideStatus\(r, statusCol\) && <TaskUpdateBeside r=\{r\}/g)).toHaveLength(2);
  });

  it("the task row's Status column is the one keyed 'state' (intelligence.rows.ts)", () => {
    expect(read('api', 'src', 'intelligence', 'intelligence.rows.ts')).toContain("c('state', 'Status', 'status')");
  });
});
