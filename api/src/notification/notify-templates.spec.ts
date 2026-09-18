import { fmtDate, fmtDateTime, leadLink, leadNoticeBody, nameList, taskAssignedBody, taskLink } from './notify-templates';

describe('nameList', () => {
  it('reads naturally for one, two and many', () => {
    expect(nameList(['Nok'])).toBe('Nok');
    expect(nameList(['Nok', 'Ann'])).toBe('Nok and Ann');
    expect(nameList(['Nok', 'Ann', 'Bee', 'Cat'])).toBe('Nok, Ann and 2 more');
  });
  it('drops blanks and duplicates, and never returns an empty string', () => {
    expect(nameList(['Nok', '', null, 'Nok', undefined])).toBe('Nok');
    expect(nameList([])).toBe('nobody yet');
    expect(nameList([null, '  '])).toBe('nobody yet');
  });
});

describe('dates', () => {
  it('formats in Bangkok time and copes with missing/garbage values', () => {
    expect(fmtDate('2026-09-18T02:30:00Z')).toBe('18 Sept 2026');
    expect(fmtDateTime('2026-09-18T02:30:00Z')).toBe('18 Sept 2026, 09:30'); // +07:00
    expect(fmtDate(null)).toBe('—');
    expect(fmtDateTime('not a date')).toBe('—');
  });
});

describe('lead notification', () => {
  const base = {
    leadName: 'Mr. Michael Shagoury',
    salesNames: ['Osman (Online)'],
    closerNames: [],
    createdAt: '2026-09-18T02:30:00Z',
    createdByName: 'Ann',
  };

  it('shows the lead, who it is assigned to, and when it was created', () => {
    expect(leadNoticeBody(base)).toBe(
      'Mr. Michael Shagoury\nSales: Osman (Online)\nCloser: nobody yet\nCreated: 18 Sept 2026, 09:30 by Ann',
    );
  });

  it('opens the lead page', () => {
    expect(leadLink('lead1')).toBe('/customers/lead1');
  });
});

describe('task notification', () => {
  const base = {
    title: 'Call customer',
    description: 'Ring the customer about the Tower A unit and confirm the site visit.',
    assignerName: 'Manager Bee',
    assigneeNames: ['Nok'],
    assignedAt: '2026-09-18T02:30:00Z',
    dueDate: '2026-09-20T00:00:00Z',
  };

  it('carries description, both people and both dates', () => {
    expect(taskAssignedBody(base)).toBe(
      'Call customer\nRing the customer about the Tower A unit and confirm the site visit.\n'
      + 'Assigned by: Manager Bee\nAssigned to: Nok\nAssigned: 18 Sept 2026 · Due: 20 Sept 2026',
    );
  });

  it('shortens a long description and tidies whitespace', () => {
    const body = taskAssignedBody({ ...base, description: `x${'y'.repeat(300)}` }, 40);
    expect(body.split('\n')[1]).toHaveLength(40);
    expect(body.split('\n')[1].endsWith('…')).toBe(true);
    expect(taskAssignedBody({ ...base, description: 'two   \n  lines' })).toContain('two lines');
  });

  it('omits the description line when there is none, and says so when there is no due date', () => {
    const body = taskAssignedBody({ ...base, description: null, dueDate: null });
    expect(body.split('\n')).toHaveLength(4);
    expect(body).toContain('Due: —');
  });

  it('opens the task page', () => {
    expect(taskLink('t1')).toBe('/management/tasks/t1');
  });
});
