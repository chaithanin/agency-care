import { readFileSync } from 'fs';
import { join } from 'path';
import { TaskService } from '../../src/task/task.service';

/**
 * `TaskService.create` takes a third argument for the origins a request body may NOT set.
 *
 * The rule it protects is in task-origin.rules.ts: lead, deposit and onboarding come from the
 * client; deal, visit, workflow and agency belong to the flows that own them. Before this there was
 * no way for one of those flows to set its own link through the shared create path, so a task
 * raised from a deal arrived with no deal on it.
 *
 * These exercise the real service against a fake Prisma — what reaches `task.create` is the thing
 * worth pinning, because that is the row every screen afterwards reads.
 */

function make() {
  const writes: Record<string, unknown>[] = [];
  const prisma = {
    employee: {
      findUnique: async () => ({ id: 'emp-me', userId: 'u1', teamId: null }),
      // The assignment notification looks the assignees up; it is not what these tests are about,
      // so it finds nobody and sends nothing.
      findMany: async () => [],
    },
    task: {
      create: async (args: { data: Record<string, unknown> }) => {
        writes.push(args.data);
        return { id: 't1', ...args.data };
      },
    },
  };
  const service = new TaskService(
    prisma as never,
    { get: () => undefined } as never,
    { onTaskCreated: async () => {} } as never,
    { log: async () => {} } as never,
    {} as never, {} as never, {} as never,
  );
  return { service, writes };
}

const USER = { id: 'u1', role: 'manager', activeRole: 'manager' } as never;
/** A task for a deal or a customer has its follow-up day and time (task-due.rules.ts). */
const WHEN = { dueDate: '2099-01-15', dueTime: '10:00' };

describe('an origin the flow owns', () => {
  it('lands on the row when the server passes it', async () => {
    const { service, writes } = make();
    await service.create(USER, { title: 'Call the buyer', ...WHEN } as never, { dealId: 'bk1' });
    expect(writes).toHaveLength(1);
    expect(writes[0].dealId).toBe('bk1');
  });

  it('is absent when nothing passes one — the default is no link, not a stray undefined key', async () => {
    const { service, writes } = make();
    await service.create(USER, { title: 'Plain task' } as never);
    expect(writes[0].dealId).toBeUndefined();
  });

  it('beats a body that tried to name the same thing', async () => {
    // What this actually pins is the FILTER, not the spread order: `pickClientOrigins` never lets
    // a body's `dealId` through, so swapping the two spreads changes nothing today and a mutation
    // that swaps them survives this suite. Said plainly rather than left implied — the protection
    // is one layer, not two, and a reader deciding whether the order matters should not have to
    // work that out from a passing test.
    const { service, writes } = make();
    await service.create(USER, { title: 'x', dealId: 'someone-elses', ...WHEN } as never, { dealId: 'bk1' });
    expect(writes[0].dealId).toBe('bk1');
  });

  it('does not disturb the origins a client IS allowed to set', async () => {
    const { service, writes } = make();
    await service.create(USER, { title: 'x', customerLeadId: 'lead1', ...WHEN } as never, { dealId: 'bk1' });
    expect(writes[0]).toMatchObject({ customerLeadId: 'lead1', dealId: 'bk1' });
  });
});

describe('the source still says what it says', () => {
  const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'task', 'task-origin.rules.ts'), 'utf8');

  it('the client-origin filter still accepts exactly three fields', () => {
    const fn = SRC.slice(SRC.indexOf('export function pickClientOrigins'));
    for (const allowed of ['customerLeadId', 'depositId', 'onboardingId']) {
      expect(fn).toContain(allowed);
    }
    for (const owned of ['dealId', 'visitPlanId', 'workflowInstanceId']) {
      expect(fn).not.toContain(owned);
    }
    // Control: the slice really is the function and not an empty string, which would pass every
    // `not.toContain` above on its own.
    expect(fn).toContain('out.customerLeadId = lead;');
  });
});
