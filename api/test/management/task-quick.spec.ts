import { readFileSync } from 'fs';
import { join } from 'path';
import { allowedStatuses } from '../../src/task/task-edit.rules';
import { QuickTask, quickMoves, workersOf } from '../../src/management/task-quick.rules';

/**
 * The quick buttons on a task's row (owner, 2026-12-10: "quick status change (started / done) and a
 * quick comment on each row"). Each one is a call the server already takes from that person.
 */
const MANAGER = { manager: true, employeeId: null };
const ANN = { manager: false, employeeId: 'e-ann' };
const BEN = { manager: false, employeeId: 'e-ben' };
const t = (over: Partial<QuickTask> = {}): QuickTask => ({ status: 'pending', tag: 'followup', assignedToId: 'e-ann', assigneeIds: ['e-ann'], ...over });

describe('who may press them', () => {
  it('the people on the task and management; anybody else reads it only', () => {
    expect([quickMoves(t(), ANN), quickMoves(t(), MANAGER), quickMoves(t(), BEN)]).toEqual([['start', 'done'], ['start', 'done'], []]);
    // the people on it are its list, or its lead when the list is empty - the 403 of ManagementService asks the same
    expect([workersOf({ assignedToId: 'e-ann', assigneeIds: [] }), workersOf({ assignedToId: 'e-ann', assigneeIds: ['e-ben'] })]).toEqual([['e-ann'], ['e-ben']]);
    expect(quickMoves(t({ assigneeIds: ['e-ann', 'e-ben'] }), BEN)).toEqual(['start', 'done']);
  });

  it('ManagementService decides "act" with the same rule', () => {
    const src = readFileSync(join(__dirname, '../../src/management/management.service.ts'), 'utf8');
    expect(src).toContain('workersOf(task).includes(empId)');
  });
});

describe('what each kind of task offers', () => {
  it('a task of the board: start it, finish it - only to a status the Tasks page would take', () => {
    for (const status of ['pending', 'overdue', 'in_progress', 'waiting', 'done', 'cancelled']) {
      const done = quickMoves(t({ status }), ANN).includes('done');
      expect([status, done]).toEqual([status, allowedStatuses(t({ status })).includes('done')]);
    }
    expect([quickMoves(t({ status: 'in_progress' }), ANN), quickMoves(t({ status: 'done' }), ANN)]).toEqual([['done'], []]);
  });

  it('a Management-assigned task is finished by its report: Done opens the report, and only once started', () => {
    const general = (status: string) => t({ tag: 'verify_payment', status });
    expect(['pending', 'in_progress', 'waiting', 'done'].map((s) => quickMoves(general(s), ANN))).toEqual([['start'], ['report'], ['start', 'report'], []]);
  });

  it('waiting for approval: Approve, for a manager, and nothing to the person who handed it in', () => {
    expect([quickMoves(t({ tag: 'verify_payment', status: 'submitted' }), MANAGER), quickMoves(t({ tag: 'verify_payment', status: 'submitted' }), ANN)]).toEqual([['approve'], []]);
  });

  it("a request's task is decided on the request: started from the list, never closed from it", () => {
    for (const [tag, sourceType] of [['approval_request', 'approval_request'], ['purchase_request', 'purchase_request'], ['expense_claim', 'expense_claim'], ['leave_request', 'leave_request'], ['agency_request', 'advertising_request']]) {
      expect([tag, quickMoves(t({ tag, sourceType }), MANAGER)]).toEqual([tag, ['start']]);
      expect([tag, quickMoves(t({ tag, sourceType, status: 'submitted' }), MANAGER)]).toEqual([tag, []]);
    }
  });

  it("a task opened for another record is closed where that record's rule is asked, not from the list", () => {
    // any record the list does not know: its rule, or a refusal, is LinkedTaskService.beforeTaskStatus's
    expect(quickMoves(t({ sourceType: 'another_record', sourceId: 'r-1' }), ANN)).toEqual(['start']);
    // a task made from a chat line or by a follow-up only says where it came from: it closes like any other
    expect(quickMoves(t({ sourceType: 'seller_follow_up', sourceId: 'f-1' }), ANN)).toEqual(['start', 'done']);
  });

  it('a help request moves forward only, as on the Tasks page', () => {
    expect([quickMoves(t({ tag: 'help_request' }), ANN), quickMoves(t({ tag: 'help_request', status: 'done' }), ANN)]).toEqual([['start', 'done'], []]);
  });
});
