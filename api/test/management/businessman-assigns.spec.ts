import { ManagementService } from '../../src/management/management.service';

/**
 * A Businessman may assign a task (2026-11-30). Businessman is Agency Support Manager in every way
 * (common/positions.ts), and Meetings' "Make it a task" goes through this same endpoint - without
 * this, a Businessman holding role `sales` could record a meeting's action items but never turn one
 * into a task.
 */
function make(position: string | null) {
  const created: Record<string, unknown>[] = [];
  const prisma = {
    employee: {
      findFirst: async () => ({ id: 'e-me', name: 'Me', position }),
      findMany: async () => [{ id: 'e-lead', name: 'Anna', userId: null }],
    },
    task: { create: async (a: { data: Record<string, unknown> }) => { created.push(a.data); return { id: 't1', createdAt: new Date(), dueDate: null, ...a.data }; } },
  };
  const svc = new ManagementService(prisma as never, { createInAppFor: async () => undefined } as never, {} as never);
  return { svc, created };
}
const SALES = { id: 'u-me', name: 'Me', role: 'sales', activeRole: 'sales' } as never;

describe('who may assign by position', () => {
  it.each(['businessman', 'agency_support_manager', 'agency_support'])('%s may', async (pos) => {
    const { svc, created } = make(pos);
    await svc.assign(SALES, { title: 'Book the hall', assignedToId: 'e-lead' });
    expect(created).toHaveLength(1);
  });

  it('a plain seller still may not', async () => {
    const { svc, created } = make('sales');
    await expect(svc.assign(SALES, { title: 'x', assignedToId: 'e-lead' })).rejects.toThrow(/only management/i);
    expect(created).toHaveLength(0);
  });
});
