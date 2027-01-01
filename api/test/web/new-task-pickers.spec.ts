import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * New Task on My Day & Tasks (owner, 2027-01-01, two phone screenshots):
 *   - "Add search botums here so we can search the name of the seller and we need to see the seller
 *     photo profile picture" - Assign To and Share with were plain lists of names.
 *   - "add option to choose agency so the task will also reflect in the agency data" - the form
 *     already sent `agencyId`, but had no box to choose it.
 *   - "ringing sounds when we assign them here and everywhere ... so he knows he need to do it and
 *     follow this task" - assigning rings the person's app (task_assigned rings in
 *     NotificationToaster); the form now says so, and takes a time, which rings them again then.
 * The page is .tsx, which this suite cannot run, so its source is read.
 */
const WEB = join(__dirname, '..', '..', '..', 'web', 'src');
const page = readFileSync(join(WEB, 'pages', 'TasksPage.tsx'), 'utf8');
const picker = readFileSync(join(WEB, 'components', 'StaffPicker.tsx'), 'utf8');
const toaster = readFileSync(join(WEB, 'components', 'NotificationToaster.tsx'), 'utf8');

describe('New Task: search the people, with their faces', () => {
  it('Assign To (new and edit) and Share with are the search pickers, not plain lists', () => {
    expect(page).toContain("import { StaffMultiPicker, StaffPicker } from '../components/StaffPicker';");
    expect(page).toContain('<StaffPicker label="Assign To" people={employees} emptyLabel="— Unassigned (Self) —"');
    expect(page).toContain('<StaffPicker label="Assign To" people={employees} emptyLabel="— Keep Unchanged —"');
    expect(page).toContain('<StaffMultiPicker label="Share with (optional)"');
    // the old lists are gone
    expect(page).not.toContain('{employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}');
  });

  it('the one responsible is not also offered in Share with, and picking them takes them out of it', () => {
    expect(page).toContain('people={employees.filter((e) => e.id !== form.assignedToId)}');
    expect(page).toContain('assigneeIds: form.assigneeIds.filter((x) => x !== id)');
  });

  it('the search matches every word against the name and the code, and each line shows the face', () => {
    expect(picker).toContain('options.filter((o) => !o.id || textMatches([o.name, o.code], inputValue))');
    expect(picker).toContain('<StaffName name={o.name} employeeId={o.id} size={32} sub={o.code || undefined} />');
    // the picked person's face sits in the box, and each chip of Share with has one
    expect(picker).toContain('staffPhotoFor(photos, { employeeId: picked.id })');
    expect(picker).toContain('avatar={<Avatar src={staffPhotoFor(photos, { employeeId: o.id })}>{initialsOf(o.name)}</Avatar>}');
  });

  it('nobody picked is still a line of its own, so "Unassigned (Self)" can be chosen back', () => {
    expect(picker).toContain("const none: StaffOption = { id: '', name: emptyLabel };");
    expect(picker).toContain('onChange={(_, v) => onChange(v?.id ?? \'\')}');
  });
});

describe('New Task: the agency it is about', () => {
  it('offers the agencies this person may see, and saves the one chosen on the task', () => {
    expect(page).toContain("api.get<{ items: AgencyOpt[] }>('/agencies/picker')");
    expect(page).toContain("onChange={(_, a) => setForm({ ...form, agencyId: a?.id ?? '' })}");
    expect(page).toContain('agencyId: form.agencyId || undefined,');
    expect(page).toContain('The task shows on this agency and on the Agency Matrix');
  });
});

describe('New Task: the person knows, and is rung', () => {
  it('assigning a task rings the person\'s app like a phone', () => {
    expect(toaster).toMatch(/RING_TYPES[^\n]*'task_assigned'/);
  });

  it('the form says so, and where the task will show', () => {
    expect(page).toContain('const now = `${name} gets a ringing alert now.`;');
    expect(page).toContain('It goes on their My Day, Activity Plan and calendar on that day');
  });

  it('a time is sent only with its day, so it rings at that time', () => {
    expect(page).toContain("dueDate: '', dueTime: '', priority: 'medium',");
    expect(page).toContain('...(form.dueDate && form.dueTime ? { dueTime: form.dueTime } : {}),');
    expect(page).toContain('<TextField label="Time" type="time" value={form.dueTime} disabled={!form.dueDate}');
  });
});
