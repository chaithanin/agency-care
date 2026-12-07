import { readFileSync } from 'fs';
import { join } from 'path';
import { DealsService } from '../../src/deals/deals.service';
import { pickClientOrigins } from '../../src/task/task-origin.rules';

/**
 * Raising a task from the deal dialog (owner, 2026-11-17: "add task — task can go to pipeline and
 * also to staff calendar and plan").
 *
 * ── What existed, and why it was not enough ──
 *
 * A deal could already have a task, but only one, and only as a SIDE EFFECT: typing a date into
 * Next Follow-up makes `syncFollowUpTask` create a single `type: 'auto'` task, move it when the
 * date moves, and cancel it when the date is cleared. There was no way to add a second one, to
 * give it to a colleague, or to say what it is for.
 *
 * ── Why this does not go through POST /tasks ──
 *
 * `task-origin.rules.ts` is deliberate: a request body may name a lead, a deposit or an onboarding
 * and nothing else, because "a client that could name a workflow instance could attach a task to
 * somebody else's workflow". `dealId` is therefore not a body field, and a task raised from the
 * deal dialog would carry no deal link at all — it would never appear under "Related tasks", which
 * reads `where: { dealId }`. So the deal owns the route, checks access to the deal first, and hands
 * the link to the task service as a server-set origin.
 */

const DEAL = {
  id: 'bk1',
  deletedAt: null,
  saleId: 'u-anna',
  closerId: null,
  createdById: 'u-anna',
  leadId: 'lead1',
  agencyId: 'ag1',
  customerName: 'Miss Nina',
};

function make(deal: Record<string, unknown> | null = DEAL) {
  const created: { user: unknown; dto: Record<string, unknown>; owned: unknown }[] = [];
  const audits: unknown[][] = [];
  const prisma = {
    booking: { findUnique: async () => deal },
    customerLead: { findFirst: async () => null },
  };
  const tasks = {
    create: async (user: unknown, dto: Record<string, unknown>, owned: unknown) => {
      created.push({ user, dto, owned });
      return { id: 'task1', title: dto.title };
    },
  };
  const service = new DealsService(
    prisma as never,
    { log: async (...a: unknown[]) => { audits.push(a); } } as never,
    { emitChange: () => {} } as never,
    {} as never, {} as never, undefined, undefined, tasks as never,
  );
  return { service, created, audits };
}

const MANAGER = { id: 'u-boss', role: 'manager', activeRole: 'manager' } as never;
const SALE = { id: 'u-anna', role: 'sales', activeRole: 'sales' } as never;
const STRANGER = { id: 'u-nobody', role: 'sales', activeRole: 'sales' } as never;

describe('the deal link a request body is not allowed to set', () => {
  it('arrives as a server-set origin, not as a field of the task body', async () => {
    const { service, created } = make();
    await service.createTask(MANAGER, 'bk1', { title: 'Call the buyer' } as never);

    expect(created).toHaveLength(1);
    expect(created[0].owned).toEqual({ dealId: 'bk1' });
    // and NOT smuggled through the body, where the task service would drop it anyway
    expect(created[0].dto).not.toHaveProperty('dealId');
  });

  it('a body that names a deal is still ignored by the client-origin rule', () => {
    // The guarantee this whole route exists for. If `pickClientOrigins` ever started accepting
    // `dealId`, the separate route would be pointless AND any client could attach a task to any
    // deal — so it is pinned here as well as in the task module's own tests.
    const picked = pickClientOrigins({ customerLeadId: 'lead1', dealId: 'someone-elses' } as never);
    expect(picked).toEqual({ customerLeadId: 'lead1' });
    expect(picked).not.toHaveProperty('dealId');
  });
});

describe('what the deal fills in', () => {
  it('the customer, the agency and the name come from the deal, not from the caller', async () => {
    const { service, created } = make();
    await service.createTask(MANAGER, 'bk1', { title: 'Call the buyer' } as never);
    expect(created[0].dto).toMatchObject({
      customerLeadId: 'lead1',
      agencyId: 'ag1',
      customerName: 'Miss Nina',
    });
  });

  it('a caller may still name the customer, for a task that is about somebody else on the deal', async () => {
    const { service, created } = make();
    await service.createTask(MANAGER, 'bk1', { title: 'Call the co-buyer', customerName: 'Mr Nina' } as never);
    expect(created[0].dto.customerName).toBe('Mr Nina');
  });

  it('forces type `manual`, so the follow-up sync cannot rewrite or cancel it', async () => {
    // `syncFollowUpTask` looks for `{ dealId, type: 'auto' }` and moves or cancels whatever it
    // finds. A hand-made task calling itself `auto` would be silently rewritten the next time
    // somebody touched the Next Follow-up date — and the person who wrote it would never know.
    const { service, created } = make();
    await service.createTask(MANAGER, 'bk1', { title: 'Mine', type: 'auto' } as never);
    expect(created[0].dto.type).toBe('manual');
  });

  it('leaves the title, the due date, the assignee and the priority exactly as asked', async () => {
    const { service, created } = make();
    await service.createTask(MANAGER, 'bk1', {
      title: 'Send the quotation', dueDate: '2026-11-25', assignedToId: 'emp9', priority: 'high',
    } as never);
    expect(created[0].dto).toMatchObject({
      title: 'Send the quotation', dueDate: '2026-11-25', assignedToId: 'emp9', priority: 'high',
    });
  });
});

describe('who may raise one', () => {
  it('the deal read rule decides — the seller on the deal may', async () => {
    const { service, created } = make();
    await expect(service.createTask(SALE, 'bk1', { title: 'x' } as never)).resolves.toBeTruthy();
    expect(created).toHaveLength(1);
  });

  it('and somebody with nothing to do with the deal may not', async () => {
    const { service, created } = make();
    await expect(service.createTask(STRANGER, 'bk1', { title: 'x' } as never)).rejects.toThrow();
    // The point of checking the deal BEFORE calling the task service: no task is created.
    expect(created).toHaveLength(0);
  });

  it('a deleted deal is not found, rather than quietly accepting work against it', async () => {
    const { service, created } = make({ ...DEAL, deletedAt: new Date() });
    await expect(service.createTask(MANAGER, 'bk1', { title: 'x' } as never)).rejects.toThrow(/not found/i);
    expect(created).toHaveLength(0);
  });

  it('a deal that does not exist is not found', async () => {
    const { service } = make(null);
    await expect(service.createTask(MANAGER, 'nope', { title: 'x' } as never)).rejects.toThrow(/not found/i);
  });
});

describe('it is written down', () => {
  it('the deal gets an audit entry naming the task', async () => {
    const { service, audits } = make();
    await service.createTask(MANAGER, 'bk1', { title: 'Call the buyer' } as never);
    expect(audits).toHaveLength(1);
    expect(audits[0].slice(0, 4)).toEqual(['u-boss', 'update', 'deal', 'bk1']);
    expect(audits[0][4]).toMatchObject({ action: 'add_task', taskId: 'task1' });
  });
});

describe('the dialog sends it to the right address', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const DIALOG = WEB('components', 'AddTaskDialog.tsx');
  const DEALS = WEB('pages', 'DealsPage.tsx');

  it('a deal goes to the deal route and everything else to /tasks', () => {
    // 2026-12-07: a message's own route first (chat, WhatsApp); it links the task to the message.
    expect(DIALOG).toContain("api.post(postTo ?? (dealId ? `/deals/${dealId}/tasks` : '/tasks'), {");
    // Paired with the positive: the old unconditional call must be gone, or a deal task would
    // still be posted to /tasks and arrive with no deal link.
    expect(DIALOG).not.toContain("await api.post('/tasks', {");
  });

  it('and does not send the origins the deal route fills in itself', () => {
    // Sending them as well would let a body disagree with the deal it was raised from.
    // 2026-11-26: the non-deal branch also carries agencyId / customerName (CRM 360 tasks on an
    // agency or a customer with no lead); the deal branch still sends nothing of its own.
    // 2026-12-05: the non-deal branch also carries details, people, repeats and a time.
    const nonDeal = DIALOG.slice(DIALOG.indexOf('...(dealId ? {} : {'), DIALOG.indexOf('onCreated?.();'));
    // nor the ones a message's route takes from the message
    expect(nonDeal).toContain('...(postTo ? {} : { customerLeadId, depositId, onboardingId, customerName }),');
    expect(nonDeal).toContain('agencyId: agencyId ?? agency?.id ?? undefined,');
    expect(DIALOG.slice(DIALOG.indexOf("await api.post(postTo ?? (dealId ?"), DIALOG.indexOf('...(dealId ? {} : {')))
      .not.toMatch(/customerLeadId|agencyId|customerName/);
  });

  it('the deal dialog passes the deal and refreshes the panel the task lands in', () => {
    expect(DEALS).toContain('<AddTaskDialog');
    expect(DEALS).toContain('dealId={d?.id}');
    expect(DEALS).toContain("onCreated={() => { toast.success('Task added'); load(); }}");
  });
});
