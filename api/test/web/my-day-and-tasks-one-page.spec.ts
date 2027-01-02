import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * My Day and Tasks are one page (owner, 2026-12-04: "my-day เอามารวมเป็นหน้าเดียวกัน /tasks", and
 * "ตัวเลขทั้งหมด ต้องสามารถคลิกดูข้อมูลได้ด้วย"). /tasks has Today, Tasks and Follow-ups tabs; Today is
 * My Day. The old address is kept: notifications, the LINE rich menu and bookmarks link /my-day.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');
/** Code only: a guard that matches its own comment passes whatever the code does. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

const APP = code(read('web', 'src', 'App.tsx'));
const LAYOUT = code(read('web', 'src', 'components', 'Layout.tsx'));
const TASKS = code(read('web', 'src', 'pages', 'TasksPage.tsx'));
const MYDAY = code(read('web', 'src', 'pages', 'MyDayPage.tsx'));
const APPTS = code(read('web', 'src', 'components', 'MyDayAppointments.tsx'));
const MGMT = code(read('web', 'src', 'components', 'MyDayManagement.tsx'));

describe('one page', () => {
  it('/my-day hands over to the Today tab in both route trees, and ?legacy=1 still shows the old page', () => {
    const routes = APP.match(/<Route path="\/my-day" element=\{.*\} \/>/g) ?? [];
    expect(routes).toHaveLength(2);
    for (const r of routes) {
      expect(r).toContain("<FoldedRoute to=\"/tasks\" preset={{ tab: 'today' }} legacy={<MyDayPage />} />");
    }
  });

  it('the manager and sales menus have one entry for both; HR and Marketing keep Task', () => {
    expect(LAYOUT).not.toMatch(/to: '\/my-day'/);
    expect(LAYOUT.match(/to: '\/tasks', label: 'My Day & Tasks'/g)).toHaveLength(2);
    expect(LAYOUT.match(/to: '\/tasks', label: 'Task'/g)).toHaveLength(1);
  });

  it('the page has Today, Tasks and Follow-ups tabs, and the tab is in the address', () => {
    expect(TASKS).toContain('<Tab value="today" label={t(\'tk.tabToday\')} />');
    expect(TASKS).toContain('<Tab value="tasks" label={t(\'tk.tabTasks\')} />');
    expect(TASKS).toContain('<Tab value="followups" label={t(\'tk.tabFollowups\')} />');
    expect(TASKS).toMatch(/n\.set\('tab', v\)/);
    // Today is My Day itself, loaded only when opened, without a second page title
    expect(TASKS).toContain("const MyDayPage = lazy(() => import('./MyDayPage'));");
    // and it tells the page whose day and which days are on screen, for the tiles (2027-01-01)
    expect(TASKS).toContain('<MyDayPage embedded refreshKey={todayKey} onScope={setTodayScope} />');
    expect(MYDAY).toMatch(/\{!embedded && <Typography variant="h5" fontWeight=\{700\}>\{t\('page\.myDay'\)\}<\/Typography>\}/);
  });

  it('a link that filters the list opens Tasks; otherwise the day comes first, except for HR and Marketing', () => {
    expect(TASKS).toMatch(/if \(sp\.get\('status'\)\) return 'tasks';/);
    expect(TASKS).toMatch(/isStaff \? 'tasks' : 'today'/);
    expect(TASKS).toMatch(/const isStaff = can\(user, \['hr', 'marketing'\]\);/);
  });
});

describe('every figure opens what it counts', () => {
  it('a task figure, shown on every tab, opens the Tasks tab filtered to what it counts', () => {
    expect(TASKS).toMatch(/if \(tab !== 'tasks'\) \{ setFilterStatus\(c\.key\); setTab\('tasks'\); return; \}/);
    // the figures sit above the tabs, not inside the Tasks tab
    expect(TASKS.indexOf('summary.overdue')).toBeLessThan(TASKS.indexOf('<Tab value="today"'));
  });

  it('a figure on the day cannot be drawn without somewhere to go', () => {
    expect(MYDAY).toMatch(/function Stat\([^)]*onClick: \(\) => void \}\)/);
    expect(MYDAY).not.toMatch(/function Stat\([^)]*onClick\?:/);
    expect(MYDAY).toContain('{stats.map((s) => <Stat key={s.label} {...s} />)}');
  });

  it("the day's own figures scroll to the list they count, and each list is there to scroll to", () => {
    for (const id of ['my-day-table', 'my-day-appointments', 'my-day-office', 'my-day-tasks', 'my-day-meetings']) {
      expect(MYDAY).toContain(`showList('${id}')`);
    }
    expect(MYDAY).toContain('id="my-day-table"');
    expect(MYDAY).toContain('id="my-day-office"');
    expect(APPTS).toContain('id="my-day-appointments"');
    expect(MGMT).toContain('id="my-day-tasks"');
    expect(MGMT).toContain('id="my-day-meetings"');
    // the appointments figure is the list's own count
    expect(APPTS).toMatch(/if \(rows\) onCount\?\.\(rows\.length\);/);
    expect(MYDAY).toContain('onCount={setApptCount}');
  });

  it("this month's visits open Visits for the person viewed, not the sales-only office visits summary", () => {
    expect(MYDAY).toContain('nav(`/visits?from=${month.from}&to=${month.to}${viewedUserId ? `&saleId=${viewedUserId}` : \'\'}`)');
    expect(MYDAY).not.toContain('/my-visits');
  });
});

describe('links that meant the task list still reach it', () => {
  it('overdue reminders open the overdue tasks, not the day', () => {
    const svc = read('api', 'src', 'task', 'task.service.ts');
    expect(svc.match(/'task_reminder', '\/tasks\?status=overdue'\)/g)).toHaveLength(2);
    expect(svc).not.toMatch(/'task_reminder', '\/tasks'\)/);
  });

  it('Home and Activity Plan open the Tasks tab', () => {
    const home = read('web', 'src', 'pages', 'HomePage.tsx');
    // Home's overdue list lives in its own widget since the select-and-clear change (2026-12-05)
    expect(read('web', 'src', 'components', 'home', 'OverdueTasksWidget.tsx')).toContain("navigate('/tasks?status=overdue')");
    expect(home.match(/label: 'Task', to: '\/tasks\?tab=tasks'/g)).toHaveLength(2);
    expect(read('web', 'src', 'pages', 'PlansPage.tsx')).toContain('to="/tasks?tab=tasks">All tasks');
  });
});
