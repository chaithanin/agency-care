import { readFileSync } from 'fs';
import { join } from 'path';
import { transferredOnboardingSeller } from '../../src/agency-onboarding/onboarding-auto.rules';
import { AgencyOnboardingService } from '../../src/agency-onboarding/agency-onboarding.service';
import { AgencyTransferService } from '../../src/agency-transfer/agency-transfer.service';

/**
 * A transferred agency takes its open onboarding with it - when the onboarding was the outgoing
 * seller's (2026-11-18).
 *
 * Left open on 2026-11-17: "should a transfer move the onboarding's seller too? The system cannot
 * tell a seller put there by hand from one filled in automatically." It does not need to. It can
 * tell whether the onboarding's seller is one of the people the agency was just taken FROM.
 */

type Row = Record<string, any>;

describe('who the onboarding belongs to after a transfer', () => {
  const open = (employeeId: string | null) => ({ employeeId, completedAt: null });

  it('the outgoing seller\'s onboarding moves to the new seller', () => {
    expect(transferredOnboardingSeller(open('emp-old'), ['emp-old'], 'emp-new')).toBe('emp-new');
  });

  it('any of several outgoing sellers', () => {
    expect(transferredOnboardingSeller(open('emp-b'), ['emp-a', 'emp-b'], 'emp-new')).toBe('emp-new');
  });

  it('somebody a manager put on it who is NOT the agency\'s seller stays', () => {
    expect(transferredOnboardingSeller(open('emp-account-manager'), ['emp-old'], 'emp-new')).toBeNull();
  });

  it('nothing to do when it is already the new seller, empty, finished, or not there', () => {
    expect(transferredOnboardingSeller(open('emp-new'), ['emp-old', 'emp-new'], 'emp-new')).toBeNull();
    expect(transferredOnboardingSeller(open(null), ['emp-old'], 'emp-new')).toBeNull();
    // an empty seat is the ordinary rule's to fill, even if an outgoing id is somehow missing too
    expect(transferredOnboardingSeller(open(null), [null, 'emp-old'], 'emp-new')).toBeNull();
    expect(transferredOnboardingSeller({ employeeId: 'emp-old', completedAt: new Date() }, ['emp-old'], 'emp-new')).toBeNull();
    expect(transferredOnboardingSeller(null, ['emp-old'], 'emp-new')).toBeNull();
  });

  it('an empty outgoing list moves nothing', () => {
    expect(transferredOnboardingSeller(open('emp-old'), [], 'emp-new')).toBeNull();
  });
});

// ─── the onboarding service ───────────────────────────────────────────────────

function onboarding(opts: { row?: Row | null; tasks?: Row[]; broken?: boolean } = {}) {
  const state = {
    row: opts.row === undefined ? { agencyId: 'ag1', employeeId: 'emp-old', completedAt: null } : opts.row,
    tasks: (opts.tasks ?? [
      { id: 't1', type: 'auto', status: 'pending', assignedToId: 'emp-old', onboardingId: 'ag1', agencyId: 'ag1', title: '[Onboarding] Call' },
      { id: 't2', type: 'auto', status: 'done', assignedToId: 'emp-old', onboardingId: 'ag1', agencyId: 'ag1', title: '[Onboarding] Docs' },
    ]).map((t) => ({ ...t })),
    audit: [] as Row[],
  };
  const prisma = {
    agencyOnboardingPhase: {
      findUnique: async () => { if (opts.broken) throw new Error('database is away'); return state.row ? { ...state.row } : null; },
      update: async ({ data }: { data: Row }) => { state.row = { ...state.row, ...data }; return state.row; },
    },
    employee: { findMany: async () => [{ id: 'emp-old', name: 'Old Seller' }, { id: 'emp-new', name: 'New Seller' }] },
    task: {
      findMany: async () => state.tasks.map((t) => ({ ...t })),
      createMany: async () => ({ count: 0 }),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        let count = 0;
        for (const t of state.tasks) if (where.id?.in?.includes(t.id)) { Object.assign(t, data); count++; }
        return { count };
      },
    },
  };
  const svc = new AgencyOnboardingService(prisma as never, { log: async (...a: unknown[]) => { state.audit.push(a as never); } } as never);
  return { svc, state };
}

describe('onAgencyTransferred', () => {
  it('moves the seller and the OPEN tasks, leaves finished ones, and records it', async () => {
    const { svc, state } = onboarding();
    expect(await svc.onAgencyTransferred('ag1', ['emp-old'], 'emp-new', 'u-mgr')).toBe(true);
    expect(state.row).toMatchObject({ employeeId: 'emp-new' });
    expect(state.tasks.find((t) => t.id === 't1')).toMatchObject({ assignedToId: 'emp-new', assigneeIds: ['emp-new'] });
    expect(state.tasks.find((t) => t.id === 't2')).toMatchObject({ assignedToId: 'emp-old', status: 'done' });
    expect(state.audit).toHaveLength(1);
    expect(state.audit[0][4]).toMatchObject({ kind: 'assigned', field: 'Assigned Seller (agency transferred)', before: 'Old Seller', after: 'New Seller' });
  });

  it('an onboarding somebody else was put on is left exactly as it was', async () => {
    const { svc, state } = onboarding({ row: { agencyId: 'ag1', employeeId: 'emp-account-manager', completedAt: null } });
    expect(await svc.onAgencyTransferred('ag1', ['emp-old'], 'emp-new')).toBe(false);
    expect(state.row.employeeId).toBe('emp-account-manager');
    expect(state.audit).toHaveLength(0);
  });

  it('never throws - the transfer has happened by then', async () => {
    const { svc } = onboarding({ broken: true });
    await expect(svc.onAgencyTransferred('ag1', ['emp-old'], 'emp-new')).resolves.toBe(false);
  });
});

// ─── the transfer ─────────────────────────────────────────────────────────────

function transfer(kind: 'transfer' | 'share', active: string[]) {
  const calls: Row[] = [];
  // in the order they were given the agency: the first is the main seller, the next the co-seller
  const assignments = active.map((employeeId, i) => ({ agencyId: 'ag1', employeeId, isActive: true, role: 'main', assignedAt: new Date(2026, 0, 1 + i) }));
  const tx = {
    agencyAssignment: {
      findMany: async () => assignments.filter((a) => a.isActive).map((a) => ({ ...a, employee: { position: 'sales' } })),
      updateMany: async (q: { where: { employeeId?: { in: string[] } } }) => {
        const ended = assignments.filter((a) => a.isActive && (q.where.employeeId?.in ?? []).includes(a.employeeId));
        ended.forEach((a) => { a.isActive = false; });
        return { count: ended.length };
      },
      upsert: async () => ({}),
    },
    agencyTransferRequest: { update: async () => ({}) },
  };
  const prisma = {
    agencyTransferRequest: { findUnique: async () => ({ id: 'tr1', agencyId: 'ag1', kind, status: 'pending', toEmployeeId: 'emp-new', fromEmployeeId: active[0] ?? null }) },
    employee: { findUnique: async () => ({ position: 'sales' }) },
    $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
  };
  const onboardingSvc = {
    onAgencyTransferred: async (...a: unknown[]) => { calls.push({ fn: 'transferred', args: a }); return true; },
    onSellersAssigned: async (...a: unknown[]) => { calls.push({ fn: 'assigned', args: a }); return 0; },
  };
  const svc = new AgencyTransferService(prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never, {} as never, onboardingSvc as never);
  return { svc, calls };
}
const manager = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;

describe('approving a transfer', () => {
  it('tells the onboarding who the agency was taken from, then fills an empty seat as before', async () => {
    // the main seller is taken from; the co-seller stays (2026-12-22) and so is not outgoing
    const { svc, calls } = transfer('transfer', ['emp-old', 'emp-other']);
    await svc.approve(manager, 'tr1');
    expect(calls).toEqual([
      { fn: 'transferred', args: ['ag1', ['emp-old'], 'emp-new', 'u-mgr'] },
      { fn: 'assigned', args: [['ag1'], 'u-mgr'] },
    ]);
  });

  it('the new seller is never counted as outgoing, even if they already shared the agency', async () => {
    const { svc, calls } = transfer('transfer', ['emp-old', 'emp-new']);
    await svc.approve(manager, 'tr1');
    expect(calls[0].args[1]).toEqual(['emp-old']);
  });

  it('a SHARE takes the agency from nobody, so the onboarding is not moved', async () => {
    const { svc, calls } = transfer('share', ['emp-old']);
    await svc.approve(manager, 'tr1');
    expect(calls.map((c) => c.fn)).toEqual(['assigned']);
  });

  it('an agency nobody had: nothing to move from', async () => {
    const { svc, calls } = transfer('transfer', []);
    await svc.approve(manager, 'tr1');
    expect(calls.map((c) => c.fn)).toEqual(['assigned']);
  });

  it('who is outgoing is read inside the transaction that ends their assignments', () => {
    const s = readFileSync(join(__dirname, '../../src/agency-transfer/agency-transfer.service.ts'), 'utf8');
    const tx = s.indexOf('await this.prisma.$transaction(async (tx) => {');
    const read = s.indexOf('const before = await readSellerRows(tx, req.agencyId);');
    const end = s.indexOf('await applySellerChange(tx, req.agencyId, change, before);');
    expect(tx).toBeGreaterThan(0);
    expect(read).toBeGreaterThan(tx);
    expect(read).toBeGreaterThan(0);
    expect(read).toBeLessThan(end);
  });
});
