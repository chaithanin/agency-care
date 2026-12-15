import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Owner, 2026-12-15:
 *   48  the Activity panel: change a task to not done or a follow-up, move its day, edit it, send it
 *       to the seller again - with the calls the task already takes, and the reminder it already has
 *   26  the Meeting Log: open the activity and the agency, edit / report / change status there, a
 *       reminder, the agency's last activities and history, a filter by next action
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8').replace(/\r\n/g, '\n');

describe('the Activity panel acts on a task (48)', () => {
  const actions = web('components', 'task', 'TaskActivityActions.tsx');
  const panel = web('components', 'ActivityDetailDialog.tsx');

  it('reads the task as its page does, so somebody the page refuses gets no buttons', () => {
    expect(actions).toContain('api.get<HubTask>(`/management/tasks/${taskId}`)');
    expect(actions).toContain('.catch(() => setT(null))');
    expect(actions).toContain('if (!t) return null;');
  });

  it('not done, follow-up and a new day are the PATCH of the Tasks page, offered where the server allows', () => {
    expect(actions).toContain("const notDone = !!t.canEdit && (t.nextStatuses ?? []).includes('pending');");
    expect(actions).toContain("patch({ status: 'pending' }, 'Marked as not done.')");
    expect(actions).toContain("patch({ priority: 'follow_up' }, 'Marked as a follow-up.')");
    expect(actions).toContain("patch({ dueDate: day, dueTime: time || null }, 'Rescheduled.')");
    expect(actions).toContain('await api.patch(`/tasks/${t.id}`, body);');
  });

  it("edit and the other moves are the task page's own block", () => {
    expect(actions).toContain('<TaskQuickControls t={rest} onChanged={changed} />');
  });

  it("sending it again is the task's reminder, once per opening, never on a closed task", () => {
    expect(actions).toContain('api.post<{ notified?: number }>(`/management/tasks/${t.id}/remind`');
    expect(actions).toContain('disabled={busy || sent}');
    expect(actions).toContain("const CLOSED = ['done', 'cancelled'];");
    expect(actions).toContain('{open && (');
  });

  it('the panel shows them on a task, and opens a plan or an appointment where it is changed', () => {
    expect(panel).toContain("{kind === 'task' && recordId && (");
    expect(panel).toContain('<TaskActivityActions taskId={recordId}');
    expect(panel).toContain("kind === 'visit' ? { to: `/visits/${recordId}`");
    expect(panel).toContain('`/appointments?appointment=${encodeURIComponent(recordId)}`');
    // the Sale Plan behind it is read again after a change
    expect(web('pages', 'SalePlanView.tsx')).toContain('onChanged={() => setReloadKey((k) => k + 1)}');
  });
});

describe('the Meeting Log leads on (26)', () => {
  const log = web('pages', 'MeetingLogView.tsx');

  it('the agency opens its page', () => {
    expect(log).toContain('to={`/agencies/${r.agencyId}`}');
    expect(log).toContain('agencyId: string | null;');
  });

  it("the activity opens on its own screen, where it is edited, reported and its status changed", () => {
    expect(log).toContain("if (r.source === 'visit_plan') return () => navigate(`/visits/${r.sourceId}`);");
    expect(log).toContain("if (r.source === 'office_visit') return () => navigate(`/office-visits?open=${encodeURIComponent(r.sourceId)}`);");
    expect(log).toContain("p.set('appointment', r.sourceId)");
    // AppointmentPage reads that link and opens the right dialog
    expect(web('pages', 'AppointmentPage.tsx')).toContain("const linkedAppointment = searchParams.get('appointment');");
  });

  it("a reminder is a task for the seller (the shared Add task dialog), and history is the agency's timeline", () => {
    expect(log).toContain('<AddTaskDialog');
    expect(log).toContain('defaultAssignedToId={reminding.sale.employeeId ?? undefined}');
    expect(log).toContain('<AgencyTimeline agencyId={history.agencyId} />');
  });

  it('a filter by next action, which the export follows', () => {
    expect(log).toContain('label="Next action"');
    expect(log).toContain('const shown = useMemo(() => byNextAction(rows, action), [rows, action]);');
    expect(log).toContain('const lines = shown.map((r) => [');
  });

  it('the filters stay in the address, so Back from a record returns to the same list', () => {
    for (const key of ['mlFrom', 'mlTo', 'mlType', 'mlQ', 'mlAction']) expect([key, log.includes(`sp.get('${key}')`) || log.includes(`${key}:`)]).toEqual([key, true]);
    expect(log).toContain('setSp(next, { replace: true })');
  });
});
