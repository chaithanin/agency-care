import { TASK_CATEGORIES } from '../../src/management/task-categories';
import { TASK_KINDS, taskKind } from '../../src/management/task-category.rules';

/**
 * The word on each task of the calendar (owner, 2026-12-10, 72.jpg: "customer, task, call, visit, old
 * customer, sold, others"), read from what the task records - never guessed from its title.
 */
describe('what kind of work a task is', () => {
  it('the seven words, and nothing else', () => {
    expect(Object.values(TASK_KINDS)).toEqual(['Customer', 'Task', 'Call', 'Visit', 'Old customer', 'Sold', 'Others']);
  });

  it('a sold deal wins over everything; then an old customer', () => {
    expect(taskKind({ tag: 'call', dealId: 'd', dealWon: true, plan: { workflowTemplate: 'old_customer' } })).toBe('sold');
    expect(taskKind({ tag: 'call', plan: { workflowTemplate: 'old_customer' } })).toBe('old_customer');
    expect(taskKind({ tag: 'visit', plan: { workflowTemplate: 'routine_visit', customerType: 'Old' } })).toBe('old_customer');
  });

  it('the type of the task, when it says call, visit or customer', () => {
    expect(['call', 'visit', 'visit_us', 'schedule_visit', 'customer', 'followup_hold', 'follow_up_customer'].map((tag) => taskKind({ tag })))
      .toEqual(['call', 'visit', 'visit', 'visit', 'customer', 'customer', 'customer']);
  });

  it('else the activity it belongs to, by the kind the reports give it', () => {
    const of = (workflowTemplate: string | null, actionType: string | null = null) => taskKind({ tag: 'followup', plan: { workflowTemplate, actionType } });
    expect([of('call_appointment'), of('line_followup'), of('agency_called_us'), of('routine_visit'), of('visit_us'), of('new_agency'), of('bring_customer'), of('new_customer_by_agency')])
      .toEqual(['call', 'call', 'call', 'visit', 'visit', 'visit', 'customer', 'customer']);
    // a plan from before templates, with an action
    expect(of(null, 'call')).toBe('call');
    // an event says nothing of its own: the task's type decides
    expect([of('event'), taskKind({ tag: 'event', plan: { workflowTemplate: 'event' } })]).toEqual(['task', 'others']);
  });

  it('else a deal or a lead not sold is a customer', () => {
    expect([taskKind({ tag: 'followup', dealId: 'd' }), taskKind({ tag: 'general', customerLeadId: 'l' }), taskKind({ dealId: 'd', dealWon: false })])
      .toEqual(['customer', 'customer', 'customer']);
  });

  it('work handed out inside the company is a task: every Management category but customer and visit, and the requests', () => {
    const inside = TASK_CATEGORIES.map((c) => c.key).filter((k) => !['follow_up_customer', 'schedule_visit'].includes(k));
    expect(inside.map((tag) => taskKind({ tag }))).toEqual(inside.map(() => 'task'));
    expect(['followup', 'internal', 'help_request', 'approval_request', 'purchase_request', 'expense_claim', 'leave_request', 'agency_request'].map((tag) => taskKind({ tag })))
      .toEqual(Array(8).fill('task'));
  });

  it('anything else is Others, never a guess', () => {
    expect(['event', 'meeting', 'training', 'other', 'a_new_type', null, ''].map((tag) => taskKind({ tag }))).toEqual(Array(7).fill('others'));
    expect(taskKind({})).toBe('others');
  });
});
