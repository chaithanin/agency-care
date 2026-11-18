import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { PrService } from '../../src/pr/pr.service';
import { PR_EDITABLE_FIELDS, itemsChanged, prUpdateData } from '../../src/pr/pr-update.rules';

/**
 * Editing a purchase request writes the listed fields and nothing else (2026-11-18).
 *
 * `update()` spread the whole body into the write. The edit form sends `items: [...]`, which is
 * not a valid write for a relation, so the first edit of any PR would have been a 500 (production:
 * 2 PRs created and 0 edits in 60 days, so nobody had hit it). And the spread wrote anything else
 * that was sent: whoever may edit their own draft could send `status: 'approved'` and skip the
 * approval.
 */
type Row = Record<string, any>;

function service(pr: Row) {
  const writes: Row[] = [];
  const db = {
    purchaseRequest: {
      findUniqueOrThrow: jest.fn(async () => pr),
      update: jest.fn(async ({ data }: Row) => { writes.push(data); return { id: pr.id, ...data }; }),
    },
    agency: { findUnique: jest.fn(async ({ where }: Row) => (where.id === 'ag1' ? { id: 'ag1' } : null)) },
  };
  return { svc: new PrService(db as never, {} as never, {} as never), writes };
}
const draft = (over: Row = {}) => ({
  id: 'pr1', status: 'draft', createdById: 'u-anna', agencyId: null,
  items: [{ name: 'Flyer', detail: null, qty: '100', unit: 'Piece', budget: null, neededBy: null, stockLocationId: null }],
  ...over,
});
const formItems = [{ name: 'Flyer', qty: 100, unit: 'Piece' }];

describe('an edit writes only what an edit may change', () => {
  it('the edit form\'s own payload saves - title, items and all - instead of failing', async () => {
    const { svc, writes } = service(draft());
    await svc.update('pr1', 'u-anna', 'sales', { title: 'Flyers for the fair', items: [{ name: 'Flyer', qty: 200, unit: 'Piece' }, { name: 'Banner', qty: 2, unit: 'Piece' }] } as never);
    expect(writes[0].title).toBe('Flyers for the fair');
    expect(writes[0].items.deleteMany).toEqual({});
    expect(writes[0].items.create.map((i: Row) => [i.name, i.qty])).toEqual([['Flyer', 200], ['Banner', 2]]);
    // the relation is written as a relation write, never as a plain list
    expect(Array.isArray(writes[0].items)).toBe(false);
  });

  it('status, number and approval sent in the body are NOT written', async () => {
    const { svc, writes } = service(draft());
    await svc.update('pr1', 'u-anna', 'sales', { title: 'x', status: 'approved', prNumber: 'PR-HACK', approvedAt: new Date(), createdById: 'u-other' } as never);
    for (const k of ['status', 'prNumber', 'approvedAt', 'createdById']) expect(writes[0]).not.toHaveProperty(k);
    expect(writes[0].title).toBe('x');
  });

  it('every listed field passes, and only those', () => {
    const body: Row = { junk: 1 };
    for (const k of PR_EDITABLE_FIELDS) body[k] = k === 'dueDate' ? '2026-12-01' : `v-${k}`;
    const out = prUpdateData(body);
    expect(Object.keys(out).sort()).toEqual([...PR_EDITABLE_FIELDS].sort());
    expect(out.dueDate).toEqual(new Date('2026-12-01'));
  });

  it('a field not sent is left as it is', () => {
    expect(prUpdateData({ title: 'x' })).toEqual({ title: 'x' });
  });
});

describe('item lines', () => {
  it('a line with no quantity is refused while editing a draft', async () => {
    const { svc } = service(draft());
    await expect(svc.update('pr1', 'u-anna', 'sales', { items: [{ name: 'Flyer', qty: 0 }] } as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('after approval the same lines are fine (the form always sends them)', async () => {
    const { svc, writes } = service(draft({ status: 'approved' }));
    await svc.update('pr1', 'u-boss', 'manager', { note: 'ordered from X', items: formItems } as never);
    expect(writes[0].note).toBe('ordered from X');
    expect(writes[0]).not.toHaveProperty('items');
  });

  it('after approval different lines are refused - stock is received against them', async () => {
    const { svc, writes } = service(draft({ status: 'approved' }));
    await expect(svc.update('pr1', 'u-boss', 'manager', { items: [{ name: 'Flyer', qty: 500, unit: 'Piece' }] } as never))
      .rejects.toThrow('Item lines cannot change once the PR is approved');
    expect(writes).toEqual([]);
  });

  it('a stored decimal and the form\'s number are the same line', () => {
    expect(itemsChanged([{ name: 'Flyer', qty: '100.00', unit: 'Piece' }], [{ name: ' Flyer ', qty: 100, unit: 'Piece' }])).toBe(false);
    expect(itemsChanged([{ name: 'Flyer', qty: '100', unit: 'Piece' }], [{ name: 'Flyer', qty: 101, unit: 'Piece' }])).toBe(true);
    expect(itemsChanged([{ name: 'A', qty: 1 }, { name: 'B', qty: 1 }], [{ name: 'B', qty: 1 }, { name: 'A', qty: 1 }])).toBe(true);
  });

  it('an edit that sends no items leaves them alone', async () => {
    const { svc, writes } = service(draft());
    await svc.update('pr1', 'u-anna', 'sales', { title: 'y' } as never);
    expect(writes[0]).not.toHaveProperty('items');
  });
});
