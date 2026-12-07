import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildStaffGroups, type GroupMember } from '../../src/employee/staff-groups.rules';
import { addGroup } from '../../../web/src/utils/staffGroups';

/**
 * Owner, 2026-12-06, with screenshots of New meeting and Add task:
 *   "when we add new meeting we need to be able to choose all sales team or all management, like per
 *    department, so it will be easy to select all sales team in one time"
 *   "when adding a task - please add place for comment ... add type of task, be able to add
 *    multiple staff on one task"
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const m = (id: string, over: Partial<GroupMember> = {}): GroupMember => ({ id, position: null, ...over });
const sales = { id: 'd-sales', name: 'Sales' };
const mkt = { id: 'd-mkt', name: 'Marketing' };

const STAFF: GroupMember[] = [
  m('anna', { position: 'sales', department: sales, team: { id: 't-a', name: 'Team A' } }),
  m('bob', { position: 'closer', department: sales, team: { id: 't-a', name: 'Team A' } }),
  m('chai', { position: 'online_sale', department: sales }),
  m('dao', { position: 'agency_support_manager', department: mkt }),
  m('eve', { position: 'agency_support', department: mkt, user: { role: 'manager' } }),
  m('fon', { position: 'agency_support', department: { id: 'd-old', name: 'Old', isActive: false } }),
];
const groups = buildStaffGroups(STAFF);
const ids = (key: string) => groups.find((g) => g.key === key)?.employeeIds;

describe('whole groups of staff', () => {
  it('everyone', () => {
    expect(ids('everyone')).toEqual(['anna', 'bob', 'chai', 'dao', 'eve', 'fon']);
  });

  it('all sales team = the selling positions: sales, closer, online sale', () => {
    expect(ids('sales')).toEqual(['anna', 'bob', 'chai']);
  });

  it('management = the same rule as who may manage the Management records', () => {
    // a manager login, and the Agency Support Manager / Businessman positions
    expect(ids('management')).toEqual(['dao', 'eve']);
  });

  it('each department and each team, by name; a closed department is not offered', () => {
    expect(ids('department:d-sales')).toEqual(['anna', 'bob', 'chai']);
    expect(ids('department:d-mkt')).toEqual(['dao', 'eve']);
    expect(ids('department:d-old')).toBeUndefined();
    expect(ids('team:t-a')).toEqual(['anna', 'bob']);
    const depts = groups.filter((g) => g.kind === 'department').map((g) => g.label);
    expect(depts).toEqual(['Marketing department', 'Sales department']);
  });

  it('each position, and a group with nobody in it is left out', () => {
    expect(ids('position:agency_support')).toEqual(['eve', 'fon']);
    expect(ids('position:businessman')).toBeUndefined();
  });

  it('the quick picks come first', () => {
    expect(groups.slice(0, 3).map((g) => g.key)).toEqual(['everyone', 'management', 'sales']);
  });
});

describe('adding a group to a form', () => {
  const known = new Set(['anna', 'bob', 'chai', 'dao']);
  it('adds its people after the ones already chosen, nobody twice', () => {
    expect(addGroup(['dao', 'bob'], { employeeIds: ['anna', 'bob', 'chai'] }, known)).toEqual(['dao', 'bob', 'anna', 'chai']);
  });
  it('only people the form can name', () => {
    expect(addGroup([], { employeeIds: ['anna', 'ghost'] }, known)).toEqual(['anna']);
  });
});

describe('who may read the groups', () => {
  const ctl = API('employee', 'employee.controller.ts');
  const groupsRoute = ctl.slice(ctl.indexOf("@Get('groups')"), ctl.indexOf('groups() {'));

  it('any staff account, never an external agency login - it says who is in which department', () => {
    expect(groupsRoute).toContain('@Roles()');
    expect(groupsRoute).toContain('@UseGuards(InternalOnlyGuard)');
  });

  it('declared before :id, so "groups" is not read as an employee id', () => {
    expect(ctl.indexOf("@Get('groups')")).toBeLessThan(ctl.indexOf("@Get(':id')"));
  });

  it('the open roster still gives names and codes only', () => {
    const svc = API('employee', 'employee.service.ts');
    const options = /options\(position\?: string\) \{[\s\S]*?\n  \}/.exec(svc)?.[0] ?? '';
    expect(options).toContain('select: { id: true, name: true, code: true }');
  });

  it('the groups read nothing personal: no email, phone or login details beyond the role', () => {
    const svc = API('employee', 'employee.service.ts');
    const body = svc.slice(svc.indexOf('async groups()'), svc.indexOf('return buildStaffGroups(members);'));
    expect(body).not.toMatch(/email|phone|lineUserId|password/);
    expect(body).toContain('user: { select: { role: true } }');
  });
});

describe('the forms', () => {
  it('New meeting offers a whole group', () => {
    const meeting = WEB('pages', 'management', 'MeetingFormDialog.tsx');
    expect(meeting).toContain('<StaffGroupPicker knownIds={employees.map((e) => e.id)} chosenIds={v.attendeeIds}');
  });

  const task = WEB('components', 'AddTaskDialog.tsx');

  it('Add task asks for the type of task, from the one task type list', () => {
    expect(task).toContain("import { TASK_TYPES } from '../utils/taskTypes';");
    expect(task).toContain('label="Type of task"');
    expect(task).toContain('tag: tag || undefined,');
  });

  it('has a comment box, on every task - a deal\'s too', () => {
    expect(task).toContain('label="Comment / details"');
    expect(task).not.toContain('disabled={!!dealId} helperText');
    // sent before the deal/non-deal split, so both routes get it
    const shared = task.slice(task.indexOf("await api.post(postTo ?? (dealId ?"), task.indexOf('...(dealId ? {} : {'));
    expect(shared).toContain('description: details.trim() || undefined,');
    expect(shared).toContain('...(others.length ? { assigneeIds: people.map((p) => p.id) } : {}),');
  });

  it('several people, and a whole group in one pick', () => {
    expect(task).toContain('<Autocomplete multiple limitTags={8} options={employees}');
    expect(task).toContain('<StaffGroupPicker knownIds={employees.map((e) => e.id)} chosenIds={people.map((p) => p.id)}');
  });

  it('the deal route hands the comment, type and people on to the same task service', () => {
    const deals = API('deals', 'deals.service.ts');
    const create = deals.slice(deals.indexOf('async createTask(user: RequestUser, dealId: string'), deals.indexOf('{ dealId },'));
    expect(create).toContain('...dto,');
  });
});
