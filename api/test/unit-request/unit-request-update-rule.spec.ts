import { readFileSync } from 'fs';
import { join } from 'path';
import { mayUpdateUnitRequest, UnitRequestService } from '../../src/unit-request/unit-request.service';

/**
 * Who may change a unit request (owner, 2026-12-01: "fix it").
 *
 * What was wrong: PATCH /unit-requests/:id had no role or ownership check, so anybody signed in could
 * change the status, notes, appointment or follow-up of any salesperson's hold / booking / quotation
 * request (found by the History sweep, #483).
 *
 * The rule now is the people the list already shows a request to: the salesperson who made it, the
 * closer it is assigned to, or a manager - by either role (can()), never the active role alone.
 */

type Row = Record<string, any>;

function make(row: Row | null) {
  const written: Row[] = [];
  const db = {
    unitRequest: {
      findUnique: jest.fn(async () => (row ? { ...row } : null)),
      update: jest.fn(async ({ data }: { data: Row }) => { written.push(data); return { ...row, ...data }; }),
    },
    employee: { findFirst: async () => null },
  };
  const svc = new UnitRequestService(db as never, { notifyEmployeeFor: async () => undefined } as never,
    { createInAppFor: async () => undefined } as never, { log: async () => undefined } as never);
  return { svc, written };
}

const REQ = { id: 'r1', requestedById: 'u-sales', closerId: 'u-closer', status: 'new', project: 'Harmonia', room: 'A-101' };

describe('mayUpdateUnitRequest', () => {
  it('the requester, the assigned closer and a manager may', () => {
    expect(mayUpdateUnitRequest({ id: 'u-sales', role: 'sales' }, REQ)).toBe(true);
    expect(mayUpdateUnitRequest({ id: 'u-closer', role: 'closer' }, REQ)).toBe(true);
    expect(mayUpdateUnitRequest({ id: 'u-boss', role: 'manager' }, REQ)).toBe(true);
    expect(mayUpdateUnitRequest({ id: 'u-it', role: 'super_admin' }, REQ)).toBe(true);
  });

  it('another salesperson, or a closer it is not assigned to, may not', () => {
    expect(mayUpdateUnitRequest({ id: 'u-other', role: 'sales' }, REQ)).toBe(false);
    expect(mayUpdateUnitRequest({ id: 'u-other-closer', role: 'closer' }, REQ)).toBe(false);
  });

  it('a manager by either role counts; nobody without an id does', () => {
    expect(mayUpdateUnitRequest({ id: 'u-x', role: 'sales', activeRole: 'manager' }, REQ)).toBe(true);
    expect(mayUpdateUnitRequest({ id: 'u-x', role: 'manager', activeRole: 'sales' }, REQ)).toBe(true);
    expect(mayUpdateUnitRequest(null, REQ)).toBe(false);
    expect(mayUpdateUnitRequest({ id: '' }, REQ)).toBe(false);
  });
});

describe('UnitRequestService.update', () => {
  it('a stranger is refused and nothing is written', async () => {
    const { svc, written } = make(REQ);
    await expect(svc.update('r1', { status: 'cancelled' }, { id: 'u-other', role: 'sales' }))
      .rejects.toThrow('Only the person who made this request, its closer or a manager can change it');
    expect(written).toEqual([]);
  });

  it('the assigned closer changes it', async () => {
    const { svc, written } = make(REQ);
    await svc.update('r1', { status: 'contacted', closerNote: 'called back' }, { id: 'u-closer', role: 'closer' });
    expect(written).toEqual([{ status: 'contacted', closerNote: 'called back' }]);
  });

  it('a request that does not exist is a 404, nothing written', async () => {
    const { svc, written } = make(null);
    await expect(svc.update('nope', { status: 'x' }, { id: 'u-boss', role: 'manager' })).rejects.toThrow('Request not found');
    expect(written).toEqual([]);
  });

  it('the route hands the whole signed-in user to the rule, not just an id', () => {
    const c = readFileSync(join(__dirname, '../../src/unit-request/unit-request.controller.ts'), 'utf8');
    expect(c).toContain('return this.service.update(id, body, user);');
  });
});
