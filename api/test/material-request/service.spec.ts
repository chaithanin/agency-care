import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MATERIAL_NOTIFY_KEY, MaterialRequestService } from '../../src/material-request/material-request.service';
import { InventoryService } from '../../src/inventory/inventory.service';
import { AttachmentsService } from '../../src/attachments/attachments.service';
import { ATTACHABLE } from '../../src/attachments/attachments.rules';
import { MATERIAL_REQUEST_ENTITY } from '../../src/material-request/material-request.rules';
import { bangkokToday } from '../../src/common/day-range';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Marketing Material Requests - what is read and written (2026-11-18).
 *
 * The rules are in rules.spec.ts. Here the database is a small in-memory one with a transaction
 * that really rolls back, and the INVENTORY SERVICE IS THE REAL ONE: the claim worth testing is
 * that a delivery deducts stock through the ledger and leaves nothing behind when it fails, and a
 * stubbed ledger would only prove the stub was called.
 */

type Row = Record<string, any>;

function match(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === 'itemId_locationId') return row.itemId === v.itemId && row.locationId === v.locationId;
    const cur = row[k] ?? null;
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v) return v.in.includes(cur);
      if ('startsWith' in v) return String(cur ?? '').startsWith(v.startsWith);
      if ('not' in v) return cur !== v.not;
      return true;
    }
    return cur === v;
  });
}

function world(opts: {
  requests?: Row[]; balances?: Row[]; files?: number; earlyFiles?: number; duplicateNoOnce?: boolean;
  beforeTransaction?: (w: { requests: Row[]; balances: Row[] }) => void; notifyFails?: boolean;
} = {}) {
  const t = {
    requests: (opts.requests ?? []).map((r) => ({ ...r })),
    agencies: [{ id: 'ag1', name: 'World Class', code: 'C001645', phone: null }],
    users: [
      { id: 'u-anna', name: 'Anna', role: 'sales', isActive: true },
      { id: 'u-bob', name: 'Bob', role: 'sales', isActive: true },
      { id: 'u-mgr', name: 'Manager', role: 'manager', isActive: true },
      { id: 'u-mgr2', name: 'Second Manager', role: 'admin', isActive: true },
      { id: 'u-sup', name: 'Sup', role: 'sales', isActive: true },
    ],
    employees: [
      { id: 'e-anna', userId: 'u-anna', position: 'sales' },
      { id: 'e-sup', userId: 'u-sup', position: 'agency_support' },
    ],
    items: [
      { id: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', category: 'printed', stockQty: 300, isActive: true, reorderPoint: 0 },
      { id: 'i2', code: 'BAG', name: 'Tote bag', unit: 'pcs', category: 'gift', stockQty: 50, isActive: true, reorderPoint: 0 },
      { id: 'old', code: 'OLD', name: 'Old flyer', unit: 'pcs', category: 'printed', stockQty: 0, isActive: false, reorderPoint: 0 },
    ],
    locations: [
      { id: 'loc-main', name: 'Main Warehouse', type: 'warehouse', isActive: true, isDefault: true },
      { id: 'loc-show', name: 'Showroom', type: 'showroom', isActive: true, isDefault: false },
      { id: 'loc-closed', name: 'Closed', type: 'warehouse', isActive: false, isDefault: false },
    ],
    balances: (opts.balances ?? [
      { id: 'b1', itemId: 'i1', locationId: 'loc-main', qty: 300 },
      { id: 'b2', itemId: 'i2', locationId: 'loc-main', qty: 50 },
      { id: 'b3', itemId: 'i1', locationId: 'loc-show', qty: 10 },
    ]).map((b) => ({ ...b })),
    ledger: [] as Row[],
    distributions: [] as Row[],
  };
  const notes: Row[] = [];
  const raw: string[] = [];
  const outsideTx: string[] = [];
  let files = opts.files ?? 1;
  let inTx = false;
  let seq = 0;
  let dupLeft = opts.duplicateNoOnce ? 1 : 0;

  const model = (name: keyof typeof t, viaTx: boolean) => {
    const rows = () => t[name] as Row[];
    const guard = (op: string) => { if (inTx && !viaTx) outsideTx.push(`${String(name)}.${op}`); };
    return {
      findMany: async ({ where }: { where?: Row } = {}) => { guard('findMany'); return rows().filter((r) => match(r, where)).map((r) => ({ ...r })); },
      findUnique: async ({ where }: { where: Row }) => { guard('findUnique'); const r = rows().find((x) => match(x, where)); return r ? { ...r } : null; },
      count: async ({ where }: { where?: Row } = {}) => rows().filter((r) => match(r, where)).length,
      create: async ({ data }: { data: Row }) => {
        guard('create');
        if (name === 'requests') {
          if (dupLeft > 0) { dupLeft--; throw Object.assign(new Error('Unique constraint'), { code: 'P2002' }); }
          if (rows().some((r) => r.requestNo === data.requestNo)) throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
        }
        const row = { id: data.id ?? `${String(name)}-${++seq}`, createdAt: new Date(`2026-11-18T03:00:0${seq % 10}.000Z`), ...data };
        rows().push(row);
        return { ...row };
      },
      update: async ({ where, data }: { where: Row; data: Row }) => { guard('update'); const r = rows().find((x) => match(x, where))!; Object.assign(r, data); return { ...r }; },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        guard('updateMany');
        let count = 0;
        for (const r of rows()) if (match(r, where)) { Object.assign(r, data); count++; }
        return { count };
      },
      aggregate: async ({ where }: { where: Row }) => ({ _sum: { qty: rows().filter((r) => match(r, where)).reduce((n, r) => n + r.qty, 0) } }),
    };
  };
  const client = (viaTx: boolean): Row => ({
    materialRequest: model('requests', viaTx),
    agency: model('agencies', viaTx),
    user: model('users', viaTx),
    employee: model('employees', viaTx),
    posmItem: model('items', viaTx),
    stockLocation: model('locations', viaTx),
    stockBalance: model('balances', viaTx),
    stockTransaction: model('ledger', viaTx),
    stockDistribution: model('distributions', viaTx),
    attachment: {
      // `files` were attached now; `earlyFiles` on 2026-01-01, before any approval in these tests.
      count: async ({ where }: { where?: Row } = {}) => {
        const gt = where?.createdAt?.gt as Date | undefined;
        const early = opts.earlyFiles ?? 0;
        if (!gt) return files + early;
        return (Date.now() > gt.getTime() ? files : 0) + (new Date('2026-01-01T00:00:00Z') > gt ? early : 0);
      },
      groupBy: async ({ where }: { where: Row }) => where.entityId.in.filter(() => files > 0).map((id: string) => ({ entityId: id, _count: { _all: files } })),
    },
    $executeRawUnsafe: async (sql: string) => { raw.push(`${viaTx ? 'tx' : 'outer'}: ${sql}`); return 1; },
  });
  const prisma = client(false);
  prisma.$transaction = async (fn: (tx: Row) => Promise<unknown>) => {
    opts.beforeTransaction?.({ requests: t.requests, balances: t.balances });
    const snap = JSON.stringify([t.requests, t.balances, t.ledger, t.distributions, t.items]);
    inTx = true;
    try {
      return await fn(client(true));
    } catch (e) {
      const [requests, balances, ledger, distributions, items] = JSON.parse(snap);
      t.requests = requests; t.balances = balances; t.ledger = ledger; t.distributions = distributions; t.items = items;
      throw e;
    } finally {
      inTx = false;
    }
  };
  const notify = {
    createInAppFor: async (key: string, userId: string, title: string, body: string, type: string, link: string) => {
      if (opts.notifyFails) throw new Error('notifications are away');
      notes.push({ key, userId, title, body, type, link });
    },
  };
  const outbox = { emit: async () => 0, managerUserIds: async () => ['u-mgr'] };
  const inventory = new InventoryService(prisma as never, outbox as never);
  const svc = new MaterialRequestService(prisma as never, notify as never, inventory);
  return {
    svc, inventory, t, notes, outsideTx, prisma, raw,
    setFiles: (n: number) => { files = n; },
    request: (id: string) => t.requests.find((r) => r.id === id)!,
    balance: (itemId: string, locationId = 'loc-main') => t.balances.find((b) => b.itemId === itemId && b.locationId === locationId)?.qty,
  };
}

const ANNA = { userId: 'u-anna', role: 'sales', position: 'sales', name: 'Anna' };
const BOB = { userId: 'u-bob', role: 'sales', position: 'sales', name: 'Bob' };
const MGR = { userId: 'u-mgr', role: 'manager', position: null, name: 'Manager' };
const SUP = { userId: 'u-sup', role: 'sales', position: 'agency_support', name: 'Sup' };

const TWO = [
  { itemId: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', qty: 100 },
  { itemId: 'i2', code: 'BAG', name: 'Tote bag', unit: 'pcs', qty: 20 },
];
const stored = (over: Row = {}) => ({
  id: 'r1', requestNo: 'MR-20261118-01', agencyId: 'ag1', purpose: 'Open house', neededBy: null, deliverTo: null, note: null,
  items: TWO, stage: 'approved', approvals: [], rejectReason: null, createdById: 'u-anna', createdAt: new Date('2026-11-18T02:00:00Z'),
  deliveredAt: null, deliveredById: null, locationId: null, receivedBy: null, ...over,
});
const body = (over: Row = {}) => ({ agencyId: 'ag1', purpose: 'Open house', items: [{ itemId: 'i1', qty: 100 }, { itemId: 'i2', qty: 20 }], ...over });

// ─── who is asking ────────────────────────────────────────────────────────────

describe('the actor', () => {
  it('takes the role from the user and the position from the employee record', async () => {
    const w = world();
    expect(await w.svc.actorOf({ id: 'u-sup', role: 'sales', name: 'Sup', employeeId: 'e-sup' })).toEqual(SUP);
    expect(await w.svc.actorOf({ id: 'u-mgr', role: 'manager', name: 'Manager' })).toEqual(MGR);
  });
});

// ─── creating ─────────────────────────────────────────────────────────────────

describe('creating a request', () => {
  it('makes a draft numbered for the business day, with the items copied from the media list', async () => {
    const w = world();
    const made = await w.svc.create(ANNA, body());
    expect(made).toMatchObject({
      requestNo: `MR-${bangkokToday().replace(/-/g, '')}-01`, stage: 'draft', agencyId: 'ag1', purpose: 'Open house',
      createdById: 'u-anna', items: TWO, approvals: [],
    });
  });

  it('the second one that day is 02', async () => {
    const w = world();
    await w.svc.create(ANNA, body());
    expect((await w.svc.create(BOB, body())).requestNo).toMatch(/-02$/);
  });

  it('two saved in the same moment: the loser of the number simply asks again', async () => {
    const w = world({ duplicateNoOnce: true });
    const made = await w.svc.create(ANNA, body());
    expect(made.requestNo).toMatch(/-01$/);
    expect(w.t.requests).toHaveLength(1);
  });

  it('a body cannot set the stage, the owner or the trail', async () => {
    const w = world();
    const made = await w.svc.create(ANNA, body({ stage: 'approved', createdById: 'u-mgr', approvals: [{ action: 'approve' }], requestNo: 'MR-FAKE' }));
    expect(made).toMatchObject({ stage: 'draft', createdById: 'u-anna', approvals: [] });
    expect(made.requestNo).not.toBe('MR-FAKE');
  });

  it('needs an agency that exists and at least one item from the list', async () => {
    const w = world();
    await expect(w.svc.create(ANNA, body({ agencyId: '' }))).rejects.toThrow('Please choose an agency');
    await expect(w.svc.create(ANNA, body({ agencyId: 'nope' }))).rejects.toThrow('That agency could not be found');
    await expect(w.svc.create(ANNA, body({ items: [] }))).rejects.toThrow('Add at least one item');
    await expect(w.svc.create(ANNA, body({ items: [{ itemId: 'old', qty: 1 }] }))).rejects.toThrow('Old flyer is no longer on the media list');
    expect(w.t.requests).toHaveLength(0);
  });
});

// ─── reading ──────────────────────────────────────────────────────────────────

describe('the list', () => {
  const three = [
    stored({ id: 'r1', requestNo: 'MR-1', createdById: 'u-anna', stage: 'pending' }),
    stored({ id: 'r2', requestNo: 'MR-2', createdById: 'u-bob', stage: 'approved' }),
    stored({ id: 'r3', requestNo: 'MR-3', createdById: 'u-mgr', stage: 'draft' }),
  ];

  it('a salesperson sees their own', async () => {
    expect((await world({ requests: three }).svc.list(ANNA)).map((r) => r.requestNo)).toEqual(['MR-1']);
  });

  it('management and whoever hands stock out see all of them', async () => {
    expect(await world({ requests: three }).svc.list(MGR)).toHaveLength(3);
    expect(await world({ requests: three }).svc.list(SUP)).toHaveLength(3);
  });

  it('"mine" narrows it for somebody who could see everything', async () => {
    expect((await world({ requests: three }).svc.list(MGR, { scope: 'mine' })).map((r) => r.requestNo)).toEqual(['MR-3']);
  });

  it('filters by stage, and refuses a stage that does not exist', async () => {
    expect((await world({ requests: three }).svc.list(MGR, { stage: 'approved' })).map((r) => r.requestNo)).toEqual(['MR-2']);
    await expect(world({ requests: three }).svc.list(MGR, { stage: 'running' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('each row says what is asked for, who asked, and how many documents it has', async () => {
    const [row] = await world({ requests: three.slice(0, 1), files: 2 }).svc.list(ANNA);
    expect(row).toMatchObject({
      requestNo: 'MR-1', stageLabel: 'Waiting Approval', summary: 'Brochure A x100, Tote bag x20', itemCount: 2, totalQty: 120,
      fileCount: 2, createdByName: 'Anna', agency: { name: 'World Class', code: 'C001645' },
    });
  });

  it('nothing to list is an empty list', async () => {
    expect(await world().svc.list(MGR)).toEqual([]);
  });
});

describe('one request', () => {
  it('somebody who may not see it is told it does not exist', async () => {
    const w = world({ requests: [stored({ stage: 'draft' })] });
    await expect(w.svc.get(BOB, 'r1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.svc.get(ANNA, 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('carries the buttons this person may press, decided on the server', async () => {
    const w = world({ requests: [stored({ stage: 'pending' })] });
    expect((await w.svc.get(MGR, 'r1')).can).toEqual({ edit: false, submit: false, approve: true, reject: true, deliver: false, cancel: true });
    expect((await w.svc.get(ANNA, 'r1')).can).toEqual({ edit: false, submit: false, approve: false, reject: false, deliver: false, cancel: true });
  });

  it('the form\'s options are the active items and locations, and what this person may do', async () => {
    const o = await world().svc.options(SUP);
    expect(o.items.map((i) => i.id).sort()).toEqual(['i1', 'i2']);
    expect(o.items.some((i) => i.id === 'old')).toBe(false);
    expect(o.locations.some((l) => l.id === 'loc-closed')).toBe(false);
    expect(o.can).toEqual({ seeAll: true, approve: false, deliver: true });
    expect((await world().svc.options(ANNA)).can).toEqual({ seeAll: false, approve: false, deliver: false });
    expect((await world().svc.options(MGR)).can).toEqual({ seeAll: true, approve: true, deliver: true });
  });
});

// ─── the steps before delivery ────────────────────────────────────────────────

describe('editing, submitting, approving, rejecting, cancelling', () => {
  it('the writer changes a draft; the items are checked again', async () => {
    const w = world({ requests: [stored({ stage: 'draft' })] });
    const after = await w.svc.update(ANNA, 'r1', { purpose: 'Roadshow', items: [{ itemId: 'i2', qty: 5 }] });
    expect(after).toMatchObject({ purpose: 'Roadshow', items: [{ itemId: 'i2', name: 'Tote bag', qty: 5 }] });
    await expect(w.svc.update(ANNA, 'r1', { items: [] })).rejects.toThrow('Add at least one item');
  });

  it('an edit that does not mention the items leaves them alone', async () => {
    const w = world({ requests: [stored({ stage: 'draft' })] });
    expect((await w.svc.update(ANNA, 'r1', { note: 'call first' })).items).toEqual(TWO);
  });

  it('a request that is waiting or approved is not edited', async () => {
    const w = world({ requests: [stored({ stage: 'pending' })] });
    await expect(w.svc.update(ANNA, 'r1', { purpose: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.request('r1').purpose).toBe('Open house');
  });

  it('submitting sends it for approval and tells the managers - not the person who submitted', async () => {
    const w = world({ requests: [stored({ stage: 'draft', createdById: 'u-mgr' })] });
    const after = await w.svc.submit(MGR, 'r1');
    expect(after.stage).toBe('pending');
    expect(after.approvals).toHaveLength(1);
    expect(after.approvals[0]).toMatchObject({ action: 'submit', byId: 'u-mgr', byName: 'Manager' });
    expect(w.notes.map((n) => n.userId)).toEqual(['u-mgr2']);
    expect(w.notes[0]).toMatchObject({ key: MATERIAL_NOTIFY_KEY, type: 'material_request', link: '/material-requests/r1' });
  });

  it('ONE approval moves it to approved, and tells the requester and the people who will hand it over', async () => {
    const w = world({ requests: [stored({ stage: 'pending' })] });
    const after = await w.svc.approve(MGR, 'r1', 'ok');
    expect(after.stage).toBe('approved');
    expect(after.approvals.at(-1)).toMatchObject({ action: 'approve', byId: 'u-mgr', note: 'ok' });
    expect(w.notes.map((n) => n.userId).sort()).toEqual(['u-anna', 'u-sup']);
  });

  it('a salesperson cannot approve, and an approved request cannot be approved again', async () => {
    const w = world({ requests: [stored({ stage: 'pending' })] });
    await expect(w.svc.approve(ANNA, 'r1')).rejects.toThrow('Only a manager can approve a request');
    await w.svc.approve(MGR, 'r1');
    await expect(w.svc.approve(MGR, 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.request('r1').approvals).toHaveLength(1);
  });

  it('rejecting needs a reason, keeps it, and the writer can fix the request and send it again', async () => {
    const w = world({ requests: [stored({ stage: 'pending' })] });
    await expect(w.svc.reject(MGR, 'r1', '  ')).rejects.toThrow('Please give a reason');
    const rejected = await w.svc.reject(MGR, 'r1', 'Too many for one branch');
    expect(rejected).toMatchObject({ stage: 'rejected', rejectReason: 'Too many for one branch' });
    await w.svc.update(ANNA, 'r1', { items: [{ itemId: 'i1', qty: 50 }] });
    const again = await w.svc.submit(ANNA, 'r1');
    expect(again).toMatchObject({ stage: 'pending', rejectReason: null });
    expect(again.approvals.map((a: Row) => a.action)).toEqual(['reject', 'submit']);
  });

  it('two people acting on one request: the second is told it changed', async () => {
    // The stage is read, then written only if it is still that stage.
    const w = world({ requests: [stored({ stage: 'pending' })] });
    const original = w.prisma.materialRequest.findUnique;
    w.prisma.materialRequest.findUnique = async (a: Row) => { const r = await original(a); w.request('r1').stage = 'rejected'; return r; };
    await expect(w.svc.approve(MGR, 'r1')).rejects.toBeInstanceOf(ConflictException);
    expect(w.request('r1').stage).toBe('rejected');
  });

  it('cancelling closes it; the writer may until it is approved', async () => {
    const w = world({ requests: [stored({ stage: 'pending' })] });
    expect((await w.svc.cancel(ANNA, 'r1', 'agency changed its mind')).stage).toBe('cancelled');
    const approved = world({ requests: [stored({ stage: 'approved' })] });
    await expect(approved.svc.cancel(ANNA, 'r1')).rejects.toThrow('Only a manager can cancel an approved request');
    expect((await approved.svc.cancel(MGR, 'r1')).stage).toBe('cancelled');
    expect(approved.balance('i1')).toBe(300);
  });

  it('a notification that fails does not fail the step - the request has been written by then', async () => {
    const w = world({ requests: [stored({ stage: 'pending' })], notifyFails: true });
    await expect(w.svc.approve(MGR, 'r1')).resolves.toMatchObject({ stage: 'approved' });
  });
});

// ─── delivery ─────────────────────────────────────────────────────────────────

describe('checking stock before delivering', () => {
  it('shows what the location holds against what is asked for', async () => {
    const w = world({ requests: [stored()] });
    expect(await w.svc.stockCheck(SUP, 'r1', 'loc-main')).toMatchObject({ ok: true, short: [], lines: [
      { itemId: 'i1', needed: 100, onHand: 300 }, { itemId: 'i2', needed: 20, onHand: 50 },
    ] });
    const show = await w.svc.stockCheck(SUP, 'r1', 'loc-show');
    expect(show.ok).toBe(false);
    expect(show.short.map((s) => [s.name, s.needed, s.onHand])).toEqual([['Brochure A', 100, 10], ['Tote bag', 20, 0]]);
  });
});

describe('delivering', () => {
  it('stock goes down at the chosen location, through the ledger', async () => {
    const w = world({ requests: [stored()] });
    await w.svc.deliver(SUP, 'r1', { locationId: 'loc-main', receivedBy: 'Khun Nok' });
    expect(w.balance('i1')).toBe(200);
    expect(w.balance('i2')).toBe(30);
    expect(w.balance('i1', 'loc-show')).toBe(10);
    expect(w.t.ledger.map((l) => [l.itemId, l.type, l.qtyDelta, l.balanceAfter, l.refType])).toEqual([
      ['i1', 'distribution', -100, 200, 'distribution'],
      ['i2', 'distribution', -20, 30, 'distribution'],
    ]);
  });

  it('each item is a line in the Distribution log, tied to its ledger row both ways', async () => {
    const w = world({ requests: [stored()] });
    await w.svc.deliver(SUP, 'r1', { locationId: 'loc-main', receivedBy: 'Khun Nok' });
    expect(w.t.distributions).toHaveLength(2);
    for (const d of w.t.distributions) {
      expect(d).toMatchObject({ agencyId: 'ag1', locationId: 'loc-main', receivedBy: 'Khun Nok', deliveredBy: 'Sup', note: 'Material request MR-20261118-01', createdById: 'u-sup' });
      const txn = w.t.ledger.find((l) => l.id === d.transactionId)!;
      expect(txn).toMatchObject({ itemId: d.itemId, refId: d.id, qtyDelta: -d.qty });
    }
    expect(w.t.distributions.map((d) => [d.itemId, d.qty])).toEqual([['i1', 100], ['i2', 20]]);
  });

  it('the request is closed, and says where from, who received it and who delivered it', async () => {
    const w = world({ requests: [stored()] });
    const after = await w.svc.deliver(SUP, 'r1', { locationId: 'loc-main', receivedBy: 'Khun Nok' });
    expect(after).toMatchObject({ stage: 'delivered', deliveredById: 'u-sup', deliveredByName: 'Sup', receivedBy: 'Khun Nok', location: { id: 'loc-main', name: 'Main Warehouse' } });
    expect(after.deliveredAt).toBeTruthy();
    expect(after.approvals.at(-1)).toMatchObject({ action: 'deliver', byId: 'u-sup' });
    expect(w.notes.map((n) => [n.userId, n.title])).toEqual([['u-anna', 'Material request MR-20261118-01 delivered']]);
  });

  it('everything it writes is written through the one transaction', async () => {
    const w = world({ requests: [stored()] });
    await w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' });
    expect(w.outsideTx).toEqual([]);
  });

  it('without proof on the request it is refused, and nothing moves', async () => {
    const w = world({ requests: [stored()], files: 0 });
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' })).rejects.toThrow(/Attach the delivery proof/);
    expect(w.balance('i1')).toBe(300);
    expect(w.request('r1').stage).toBe('approved');
    // control: the same request with one document attached goes through
    w.setFiles(1);
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' })).resolves.toMatchObject({ stage: 'delivered' });
  });

  it('a location that cannot cover it is refused with EVERY short item named, and nothing moves', async () => {
    const w = world({ requests: [stored()] });
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-show' }))
      .rejects.toThrow('Not enough stock at Showroom: Brochure A needs 100, 10 on hand; Tote bag needs 20, 0 on hand');
    expect(w.t.ledger).toHaveLength(0);
    expect(w.t.distributions).toHaveLength(0);
    expect(w.request('r1').stage).toBe('approved');
  });

  it('stock that runs out between the check and the write: ALL of it is undone, not just the item that failed', async () => {
    // The first item would have been deducted. A delivery of half a request is the failure this
    // transaction exists to prevent.
    const w = world({ requests: [stored()], beforeTransaction: ({ balances }) => { balances.find((b) => b.itemId === 'i2')!.qty = 5; } });
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' })).rejects.toThrow(/Not enough stock/);
    expect(w.balance('i1')).toBe(300);
    expect(w.t.ledger).toHaveLength(0);
    expect(w.t.distributions).toHaveLength(0);
    expect(w.request('r1').stage).toBe('approved');
    expect(w.notes).toHaveLength(0);
  });

  it('delivered by somebody else a moment ago: 409, and stock is not deducted twice', async () => {
    const w = world({ requests: [stored()], beforeTransaction: ({ requests }) => { requests[0].stage = 'delivered'; } });
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' })).rejects.toBeInstanceOf(ConflictException);
    expect(w.balance('i1')).toBe(300);
    expect(w.t.ledger).toHaveLength(0);
  });

  it('a second press after it worked is refused', async () => {
    const w = world({ requests: [stored()] });
    await w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' });
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' })).rejects.toThrow('Only an approved request can be delivered');
    expect(w.balance('i1')).toBe(200);
  });

  it('only whoever may move stock: the Agency Support position and management, not a salesperson', async () => {
    const w = world({ requests: [stored()] });
    await expect(w.svc.deliver(ANNA, 'r1', { locationId: 'loc-main' })).rejects.toThrow('Your role cannot hand out stock');
    expect(w.balance('i1')).toBe(300);
    await expect(w.svc.deliver(MGR, 'r1', { locationId: 'loc-main' })).resolves.toMatchObject({ stage: 'delivered' });
  });

  it('only an approved request', async () => {
    for (const stage of ['draft', 'pending', 'rejected', 'cancelled']) {
      const w = world({ requests: [stored({ stage })] });
      await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(w.balance('i1')).toBe(300);
    }
  });

  it('needs a location that exists and is in use', async () => {
    const w = world({ requests: [stored()] });
    await expect(w.svc.deliver(SUP, 'r1', {})).rejects.toThrow('Choose the location the stock is leaving from');
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'nope' })).rejects.toThrow('That location could not be found');
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-closed' })).rejects.toThrow('That location could not be found');
  });

  it('the media list\'s own stock figure follows, as it does for every other move', async () => {
    const w = world({ requests: [stored()] });
    await w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' });
    expect(w.t.items.find((i) => i.id === 'i1')!.stockQty).toBe(210); // 200 main + 10 showroom
  });
});

// ─── the ledger's new entry point ─────────────────────────────────────────────

describe('InventoryService.postTogether', () => {
  it('several moves and the caller\'s own rows stand or fall together', async () => {
    const w = world();
    await expect(w.inventory.postTogether(SUP, async (tx, post) => {
      await post({ itemId: 'i1', locationId: 'loc-main', type: 'distribution', qty: 10 });
      await tx.stockDistribution.create({ data: { agencyId: 'ag1', itemId: 'i1', locationId: 'loc-main', qty: 10 } });
      await post({ itemId: 'i2', locationId: 'loc-main', type: 'distribution', qty: 9999 });
    })).rejects.toThrow(/Not enough stock/);
    expect(w.balance('i1')).toBe(300);
    expect(w.t.distributions).toHaveLength(0);
  });

  it('returns what the caller returns, once everything is written', async () => {
    const w = world();
    const out = await w.inventory.postTogether(SUP, async (_tx, post) => (await post({ itemId: 'i1', locationId: 'loc-main', type: 'distribution', qty: 10 })).balanceAfter);
    expect(out).toBe(290);
    expect(w.balance('i1')).toBe(290);
  });

  it('asks the same permission as a single move, and refuses a transfer the same way', async () => {
    const w = world();
    await expect(w.inventory.postTogether(ANNA, async () => 1)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.inventory.postTogether(SUP, async (_tx, post) => post({ itemId: 'i1', locationId: 'loc-main', type: 'transfer', qty: 1 })))
      .rejects.toThrow('Use the transfer endpoint for transfers');
  });

  it('a single move still works as it did', async () => {
    const w = world();
    expect(await w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'issue', qty: 5 })).toMatchObject({ balanceAfter: 295 });
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'transfer', qty: 5 })).rejects.toThrow('Use the transfer endpoint for transfers');
    await expect(w.inventory.post(ANNA, { itemId: 'i1', locationId: 'loc-main', type: 'issue', qty: 5 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.balance('i1')).toBe(295);
  });
});

// ─── files on a request ───────────────────────────────────────────────────────

describe('files on a material request', () => {
  const E = 'material_request' as const;
  const att = (w: ReturnType<typeof world>) => new AttachmentsService({
    ...w.prisma,
    attachment: { findMany: async () => [], count: async () => 0, create: async ({ data }: { data: Row }) => ({ id: 'f1', createdAt: new Date(), ...data }) },
  } as never, { savePrivate: async () => ({ path: 'p' }) } as never);
  const pdf = { buffer: Buffer.from('x'), originalname: 'signed-note.pdf', mimetype: 'application/pdf', size: 1 };

  it('the store accepts them under the name the request uses', () => {
    expect(ATTACHABLE).toContain(MATERIAL_REQUEST_ENTITY);
  });

  it('the writer, management, and the Agency Support POSITION may read and attach', async () => {
    const w = world({ requests: [stored()] });
    await expect(att(w).list({ userId: 'u-anna', role: 'sales', employeeId: 'e-anna' }, E, 'r1')).resolves.toEqual([]);
    await expect(att(w).list({ userId: 'u-mgr', role: 'manager' }, E, 'r1')).resolves.toEqual([]);
    // a salesperson by role, Agency Support by position: the person holding the signed delivery note
    await expect(att(w).add({ userId: 'u-sup', role: 'sales', employeeId: 'e-sup' }, E, 'r1', pdf)).resolves.toMatchObject({ name: 'signed-note.pdf' });
  });

  it('anybody else is refused, and a request that does not exist is a 404', async () => {
    const w = world({ requests: [stored()] });
    await expect(att(w).list({ userId: 'u-bob', role: 'sales' }, E, 'r1')).rejects.toThrow('This request is not yours');
    await expect(att(w).add({ userId: 'u-bob', role: 'sales' }, E, 'r1', pdf)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(att(w).list({ userId: 'u-anna', role: 'sales', employeeId: 'e-anna' }, E, 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

// ─── wiring ───────────────────────────────────────────────────────────────────

describe('wiring', () => {
  const src = (...p: string[]) => readFileSync(join(__dirname, '../../src', ...p), 'utf8');

  it('the notification has a switch somebody can turn off', () => {
    expect(src('notification-gate', 'registry.ts')).toContain(`key: '${MATERIAL_NOTIFY_KEY}'`);
  });

  it('the module is part of the application, and can reach the ledger', () => {
    expect(src('app.module.ts')).toContain('MaterialRequestModule,');
    expect(src('material-request', 'material-request.module.ts')).toContain('imports: [NotificationModule, InventoryModule'); // + AgencyRequestTaskModule (2026-11-30)
  });

  it('the whole controller is closed to agency-side accounts', () => {
    const c = src('material-request', 'material-request.controller.ts');
    expect(c).toContain('@UseGuards(InternalOnlyGuard)');
    expect(c).toContain("@Controller('material-requests')");
  });

  it('the service never writes a stock balance or a ledger row itself', () => {
    const s = src('material-request', 'material-request.service.ts');
    expect(s).toContain('this.inventory.postTogether(');
    expect(s).not.toMatch(/stockBalance\s*\.\s*(update|updateMany|create|upsert)/);
    expect(s).not.toMatch(/stockTransaction\s*\./);
  });

  it('the table is created at startup, and only created', () => {
    const p = src('prisma', 'prisma.service.ts');
    expect(p).toContain('await this.ensureMaterialRequests();');
    expect(p).toContain('CREATE TABLE IF NOT EXISTS "material_requests"');
    const body = p.slice(p.indexOf('private async ensureMaterialRequests()'));
    expect(body.slice(0, body.indexOf('Material request tables ready'))).not.toMatch(/DROP |ALTER |DELETE |UPDATE /);
  });
});

// ─── an approval reserves stock (2026-11-18) ──────────────────────────────────

describe('approving reserves the stock', () => {
  // 300 Brochure A in the main warehouse and 10 in the showroom: 310 in all. 50 Tote bags.
  const other = (id: string, stage: string, qty: number) => stored({ id, requestNo: `MR-${id}`, stage, items: [{ itemId: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', qty }] });
  const asking = (qty: number) => stored({ id: 'r1', stage: 'pending', items: [{ itemId: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', qty }] });

  it('a request is approved when what it asks for is free', async () => {
    const w = world({ requests: [asking(100), other('r2', 'approved', 200)] });
    await expect(w.svc.approve(MGR, 'r1')).resolves.toMatchObject({ stage: 'approved' });
  });

  it('the last box cannot be promised twice', async () => {
    // 310 in stock, 250 already promised: 60 free. A request for 100 is refused, with the numbers.
    const w = world({ requests: [asking(100), other('r2', 'approved', 250)] });
    await expect(w.svc.approve(MGR, 'r1')).rejects.toThrow(
      'Not enough free stock to approve: Brochure A - 100 asked, 60 free (310 in stock, 250 promised to other approved requests)',
    );
    expect(w.request('r1').stage).toBe('pending');
    expect(w.request('r1').approvals).toEqual([]);
    expect(w.notes).toHaveLength(0);
  });

  it('exactly what is free can be approved, and one more cannot', async () => {
    await expect(world({ requests: [asking(60), other('r2', 'approved', 250)] }).svc.approve(MGR, 'r1')).resolves.toMatchObject({ stage: 'approved' });
    await expect(world({ requests: [asking(61), other('r2', 'approved', 250)] }).svc.approve(MGR, 'r1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('it is counted across every location - the location is only chosen at delivery', async () => {
    // 301 is more than the main warehouse holds and less than the two together.
    await expect(world({ requests: [asking(301)] }).svc.approve(MGR, 'r1')).resolves.toMatchObject({ stage: 'approved' });
    await expect(world({ requests: [asking(311)] }).svc.approve(MGR, 'r1')).rejects.toThrow(/311 asked, 310 free \(310 in stock\)/);
  });

  it('only APPROVED requests hold stock - not drafts, waiting ones, rejected, cancelled or delivered', async () => {
    for (const stage of ['draft', 'pending', 'rejected', 'cancelled', 'delivered']) {
      const w = world({ requests: [asking(100), other('r2', stage, 300)] });
      await expect(w.svc.approve(MGR, 'r1')).resolves.toMatchObject({ stage: 'approved' });
    }
  });

  it('cancelling an approved request gives back what it held', async () => {
    const w = world({ requests: [asking(100), other('r2', 'approved', 250)] });
    await expect(w.svc.approve(MGR, 'r1')).rejects.toBeInstanceOf(BadRequestException);
    await w.svc.cancel(MGR, 'r2');
    await expect(w.svc.approve(MGR, 'r1')).resolves.toMatchObject({ stage: 'approved' });
  });

  it('delivering turns the promise into the deduction - the stock is not counted out twice', async () => {
    // r2 holds 250 of 310. Delivered: 60 on hand, nothing promised. A request for 60 fits; 61 does not.
    const w = world({ requests: [asking(60), other('r2', 'approved', 250)] });
    await w.svc.deliver(MGR, 'r2', { locationId: 'loc-main' });
    expect(w.balance('i1')).toBe(50);
    await expect(w.svc.approve(MGR, 'r1')).resolves.toMatchObject({ stage: 'approved' });
    const tight = world({ requests: [asking(61), other('r2', 'approved', 250)] });
    await tight.svc.deliver(MGR, 'r2', { locationId: 'loc-main' });
    await expect(tight.svc.approve(MGR, 'r1')).rejects.toThrow(/61 asked, 60 free \(60 in stock\)/);
  });

  it('two approvals take turns: the check and the write share one transaction, behind a lock', async () => {
    const w = world({ requests: [asking(100)] });
    await w.svc.approve(MGR, 'r1');
    expect(w.raw).toEqual(["tx: SELECT pg_advisory_xact_lock(hashtext('material_request_approval'))"]);
    expect(w.outsideTx).toEqual([]);
  });

  it('the second of two managers approving the SAME request is told it changed, as before', async () => {
    // 200 of 310. By the time the second manager holds the lock the request is already approved,
    // and if it counted its own promise it would see 110 free and say "not enough stock" - a wrong
    // reason, sending somebody to the storeroom. It is left out of its own sum, so the answer is
    // the true one: it changed.
    const w = world({ requests: [asking(200)], beforeTransaction: ({ requests }) => { requests[0].stage = 'approved'; } });
    const second = w.svc.approve(MGR, 'r1');
    await expect(second).rejects.toBeInstanceOf(ConflictException);
    await expect(second).rejects.toThrow('This request was changed a moment ago - reload it');
  });

  it('a request that is still asking is shown what each line could be given', async () => {
    const w = world({ requests: [asking(100), other('r2', 'approved', 250)] });
    expect((await w.svc.get(MGR, 'r1')).availability).toEqual([
      { itemId: 'i1', name: 'Brochure A', unit: 'pcs', asked: 100, inStock: 310, promised: 250, free: 60, short: true },
    ]);
  });

  it('an approved request is not shown it - its own promise would read as a shortage', async () => {
    const w = world({ requests: [other('r2', 'approved', 250)] });
    expect((await w.svc.get(MGR, 'r2')).availability).toBeNull();
  });

  it('its own promise is never counted against itself', async () => {
    // Were it counted, a request for 200 of 310 would see 110 free the moment it was approved.
    const w = world({ requests: [asking(200)] });
    expect((await w.svc.get(MGR, 'r1')).availability![0]).toMatchObject({ promised: 0, free: 310, short: false });
  });

  it('the form shows what can still be asked for, not what is on the shelf', async () => {
    const w = world({ requests: [other('r2', 'approved', 250), other('r3', 'pending', 40)] });
    const brochure = (await w.svc.options(ANNA)).items.find((i) => i.id === 'i1')!;
    expect(brochure).toMatchObject({ stockQty: 300, promisedQty: 250, freeQty: 50 });
    const bag = (await w.svc.options(ANNA)).items.find((i) => i.id === 'i2')!;
    expect(bag).toMatchObject({ stockQty: 50, promisedQty: 0, freeQty: 50 });
  });
});

// ─── every move that spends stock keeps what is promised (2026-11-18) ─────────

describe('spending stock that an approved request was promised', () => {
  const held = (id: string, qty: number, itemId = 'i1') => stored({ id, requestNo: `MR-${id}`, stage: 'approved', items: [{ itemId, code: null, name: itemId === 'i1' ? 'Brochure A' : 'Tote bag', unit: 'pcs', qty }] });

  it('a manual issue that would dig into a promise is refused, and names the request', async () => {
    // 310 Brochure A in all, 250 promised to r2: 60 free.
    const w = world({ requests: [held('r2', 250)] });
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'issue', qty: 61 }))
      .rejects.toThrow('Only 60 Brochure A free - 250 promised to approved material requests (MR-r2).');
    expect(w.balance('i1')).toBe(300);
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'issue', qty: 60 })).resolves.toMatchObject({ balanceAfter: 240 });
  });

  it('only spending is asked: receipts, returns, adjustments are not refused for a promise', async () => {
    const w = world({ requests: [held('r2', 310)] });
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'receive', qty: 5 })).resolves.toMatchObject({ balanceAfter: 305 });
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'return', qty: 5 })).resolves.toMatchObject({ balanceAfter: 310 });
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'adjustment', qty: -10 })).resolves.toMatchObject({ balanceAfter: 300 });
  });

  it('a promise on a different item does not hold this one', async () => {
    const w = world({ requests: [held('r2', 50, 'i2')] });
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'issue', qty: 300 })).resolves.toMatchObject({ balanceAfter: 0 });
  });

  it('the delivery closes its request BEFORE moving stock - which is why its own promise does not block it', () => {
    const s = readFileSync(join(__dirname, '../../src/material-request/material-request.service.ts'), 'utf8');
    const body = s.slice(s.indexOf('await this.inventory.postTogether('));
    expect(body.indexOf("data: {\n            stage: 'delivered'")).toBeGreaterThan(0);
    expect(body.indexOf("data: {\n            stage: 'delivered'")).toBeLessThan(body.indexOf('const txn = await post({'));
  });

  it('delivering a request spends ITS OWN promise - it is not refused for it', async () => {
    // r1 holds all 310. Were its own share counted, it could never be delivered.
    const w = world({ requests: [stored({ id: 'r1', stage: 'approved', items: [{ itemId: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', qty: 300 }] })] });
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' })).resolves.toMatchObject({ stage: 'delivered' });
    expect(w.balance('i1')).toBe(0);
  });

  it('but not anybody else\'s: a delivery that would take another request\'s promise is refused, and nothing moves', async () => {
    // r1 (approved before this rule, or approved when stock was higher) asks 100; r2 holds 250 of 310.
    const w = world({ requests: [stored({ id: 'r1', stage: 'approved', items: [{ itemId: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', qty: 100 }] }), held('r2', 250)] });
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' })).rejects.toThrow(/Only 60 Brochure A free - 250 promised to approved material requests \(MR-r2\)/);
    expect(w.balance('i1')).toBe(300);
    expect(w.request('r1').stage).toBe('approved');
    expect(w.t.distributions).toHaveLength(0);
  });

  it('the spend and the promise share one lock, taken inside the move\'s transaction', async () => {
    const w = world({ requests: [held('r2', 10)] });
    await w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'issue', qty: 1 });
    expect(w.raw.filter((r) => /advisory/.test(r))).toEqual(["tx: SELECT pg_advisory_xact_lock(hashtext('material_request_approval'))"]);
  });

  it('nothing promised costs one read and no refusal', async () => {
    const w = world();
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'issue', qty: 300 })).resolves.toMatchObject({ balanceAfter: 0 });
  });
});

describe('a closer and the files on a material request', () => {
  const att = (w: ReturnType<typeof world>) => new AttachmentsService({
    ...w.prisma,
    attachment: { findMany: async () => [], count: async () => 0, create: async ({ data }: { data: Row }) => ({ id: 'f1', createdAt: new Date(), ...data }) },
  } as never, { savePrivate: async () => ({ path: 'p' }) } as never);

  it('a closer who neither wrote it nor hands stock out is refused', async () => {
    const w = world({ requests: [stored()] });
    await expect(att(w).list({ userId: 'u-clo', role: 'closer' }, 'material_request', 'r1')).rejects.toThrow('This request is not yours');
  });

  it('management still reads them', async () => {
    const w = world({ requests: [stored()] });
    await expect(att(w).list({ userId: 'u-mgr', role: 'manager' }, 'material_request', 'r1')).resolves.toEqual([]);
  });
});

// ─── delivery proof is what was attached for the handover (review of 2026-11-18, finding 2) ─

describe('what counts as delivery proof', () => {
  const approvedAt = '2026-06-01T00:00:00.000Z';
  const approved = (over: Row = {}) => stored({ approvals: [{ action: 'submit', at: '2026-05-01T00:00:00.000Z' }, { action: 'approve', at: approvedAt }], ...over });

  it('a file attached when the request was CREATED does not - it was there before anybody approved anything', async () => {
    const w = world({ requests: [approved()], files: 0, earlyFiles: 2 });
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' })).rejects.toThrow(/attached after the request was approved/);
    expect(w.balance('i1')).toBe(300);
    expect(w.request('r1').stage).toBe('approved');
  });

  it('one attached after the approval does', async () => {
    const w = world({ requests: [approved()], files: 1, earlyFiles: 2 });
    await expect(w.svc.deliver(SUP, 'r1', { locationId: 'loc-main' })).resolves.toMatchObject({ stage: 'delivered' });
  });

  it('the request says how many count, for the delivery dialog', async () => {
    const w = world({ requests: [approved()], files: 1, earlyFiles: 2 });
    expect(await w.svc.get(SUP, 'r1')).toMatchObject({ fileCount: 3, proofCount: 1 });
  });

  it('only an approved request has proof to count', async () => {
    const w = world({ requests: [approved({ stage: 'pending' })], files: 1 });
    expect((await w.svc.get(MGR, 'r1')).proofCount).toBe(0);
  });
});

// ─── only stock at a location in use can be promised (review of 2026-11-18, finding 6) ─

describe('stock at an archived location', () => {
  const archived = () => ({ id: 'b9', itemId: 'i1', locationId: 'loc-closed', qty: 100 });
  const ask = (qty: number) => stored({ id: 'r1', stage: 'pending', items: [{ itemId: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', qty }] });

  it('is not counted as free when approving - it cannot be delivered from', async () => {
    // 310 at active locations + 100 archived. 311 is more than can actually be handed over.
    const w = world({ requests: [ask(311)], balances: [{ id: 'b1', itemId: 'i1', locationId: 'loc-main', qty: 300 }, { id: 'b3', itemId: 'i1', locationId: 'loc-show', qty: 10 }, archived()] });
    await expect(w.svc.approve(MGR, 'r1')).rejects.toThrow(/311 asked, 310 free \(310 in stock\)/);
    // control: what the active locations hold can be approved
    const ok = world({ requests: [ask(310)], balances: [{ id: 'b1', itemId: 'i1', locationId: 'loc-main', qty: 300 }, { id: 'b3', itemId: 'i1', locationId: 'loc-show', qty: 10 }, archived()] });
    await expect(ok.svc.approve(MGR, 'r1')).resolves.toMatchObject({ stage: 'approved' });
  });

  it('nor when spending - an issue at an active location is checked against active stock only', async () => {
    // 310 active, 300 promised: 10 free. The 100 archived does not make 11 possible.
    const w = world({ requests: [stored({ id: 'r2', requestNo: 'MR-r2', stage: 'approved', items: [{ itemId: 'i1', code: null, name: 'Brochure A', unit: 'pcs', qty: 300 }] })],
      balances: [{ id: 'b1', itemId: 'i1', locationId: 'loc-main', qty: 300 }, { id: 'b3', itemId: 'i1', locationId: 'loc-show', qty: 10 }, archived()] });
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'issue', qty: 11 })).rejects.toThrow(/Only 10 Brochure A free/);
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-main', type: 'issue', qty: 10 })).resolves.toMatchObject({ balanceAfter: 290 });
  });

  it('taking stock OUT of an archived location takes nothing promised, and is not refused for it', async () => {
    const w = world({ requests: [stored({ id: 'r2', requestNo: 'MR-r2', stage: 'approved', items: [{ itemId: 'i1', code: null, name: 'Brochure A', unit: 'pcs', qty: 310 }] })],
      balances: [{ id: 'b1', itemId: 'i1', locationId: 'loc-main', qty: 300 }, { id: 'b3', itemId: 'i1', locationId: 'loc-show', qty: 10 }, archived()] });
    await expect(w.inventory.post(SUP, { itemId: 'i1', locationId: 'loc-closed', type: 'issue', qty: 50 })).resolves.toMatchObject({ balanceAfter: 50 });
  });

  it('the request page shows active stock only', async () => {
    const w = world({ requests: [ask(1)], balances: [{ id: 'b1', itemId: 'i1', locationId: 'loc-main', qty: 300 }, archived()] });
    expect((await w.svc.get(MGR, 'r1')).availability![0]).toMatchObject({ inStock: 300 });
  });
});

describe('the actor is the more privileged of the two roles (review of 2026-11-18, finding 4)', () => {
  it('a salesperson who holds manager and has switched to it may approve', async () => {
    const w = world({ requests: [stored({ stage: 'pending' })] });
    const actor = await w.svc.actorOf({ id: 'u-x', role: 'sales', activeRole: 'manager', name: 'X' });
    expect(actor.role).toBe('manager');
    await expect(w.svc.approve(actor, 'r1')).resolves.toMatchObject({ stage: 'approved' });
  });

  it('an admin viewing as sales is still an admin', async () => {
    const w = world();
    expect((await w.svc.actorOf({ id: 'u-a', role: 'admin', activeRole: 'sales' })).role).toBe('admin');
  });

  it('by both roles a salesperson is a salesperson', async () => {
    const w = world();
    expect((await w.svc.actorOf({ id: 'u-s', role: 'sales', activeRole: 'sales' })).role).toBe('sales');
  });
});
