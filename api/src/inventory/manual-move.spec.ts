import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { MAX_MANUAL_NOTE, manualMoveInput } from './inventory.rules';

/**
 * S6 — `POST /inventory/transactions` used to hand the raw request body to the ledger, so a caller
 * chose its own `refType`/`refId` and could post a `distribution` with no proof behind it.
 */
describe('manualMoveInput', () => {
  const ok = { itemId: 'i1', locationId: 'l1', type: 'receive', qty: 5 };

  it('keeps exactly what the Inventory page sends', () => {
    expect(manualMoveInput({ ...ok, note: ' counted ' })).toEqual({ ok: true, move: { ...ok, note: 'counted' } });
    expect(manualMoveInput(ok)).toEqual({ ok: true, move: ok });
  });

  it('drops refType, refId and anything else the caller adds', () => {
    const r = manualMoveInput({ ...ok, refType: 'pr', refId: 'PR-1', createdById: 'someone', balanceAfter: 999 });
    expect(r).toEqual({ ok: true, move: ok });
  });

  it.each(['receive', 'issue', 'return', 'adjustment'])('allows %s', (type) => {
    expect(manualMoveInput({ ...ok, type }).ok).toBe(true);
  });

  it('refuses a distribution (it needs proof) and points to the log', () => {
    const r = manualMoveInput({ ...ok, type: 'distribution' });
    expect(r).toEqual({ ok: false, error: expect.stringContaining('distribution log') });
  });

  it('refuses a transfer (two legs, its own endpoint)', () => {
    expect(manualMoveInput({ ...ok, type: 'transfer' })).toEqual({ ok: false, error: expect.stringContaining('transfer endpoint') });
  });

  it.each([undefined, null, 'issue ', 'RECEIVE', 5, {}])('refuses an unknown type %p', (type) => {
    expect(manualMoveInput({ ...ok, type }).ok).toBe(false);
  });

  it.each([undefined, '', '   ', 7, null])('requires itemId and locationId (%p)', (v) => {
    expect(manualMoveInput({ ...ok, itemId: v }).ok).toBe(false);
    expect(manualMoveInput({ ...ok, locationId: v }).ok).toBe(false);
  });

  it.each(['5', 1.5, NaN, Infinity, null, undefined])('requires a whole number quantity (%p)', (qty) => {
    expect(manualMoveInput({ ...ok, qty }).ok).toBe(false);
  });

  it('keeps a negative quantity for the rule that decides what it means (an adjustment is signed)', () => {
    expect(manualMoveInput({ ...ok, type: 'adjustment', qty: -3 }).ok).toBe(true);
  });

  it('caps the note and refuses a non-text one', () => {
    const r = manualMoveInput({ ...ok, note: 'x'.repeat(MAX_MANUAL_NOTE + 50) });
    expect(r.ok && r.move.note?.length).toBe(MAX_MANUAL_NOTE);
    expect(manualMoveInput({ ...ok, note: { a: 1 } }).ok).toBe(false);
  });

  it('copes with a missing or non-object body', () => {
    for (const body of [undefined, null, 'x', 5]) expect(manualMoveInput(body).ok).toBe(false);
  });
});

describe('InventoryController.post', () => {
  const svc = { actorOf: jest.fn(async () => ({ userId: 'u1' })), post: jest.fn(async () => ({ id: 't1', balanceAfter: 5 })) };
  const ctrl = new InventoryController(svc as never);
  beforeEach(() => jest.clearAllMocks());

  it('passes only the cleaned move to the ledger, with no refType/refId from the caller', async () => {
    await ctrl.post({ id: 'u1' } as never, { itemId: 'i1', locationId: 'l1', type: 'issue', qty: 2, refType: 'pr', refId: 'x' });
    expect(svc.post).toHaveBeenCalledTimes(1);
    expect(svc.post).toHaveBeenCalledWith({ userId: 'u1' }, { itemId: 'i1', locationId: 'l1', type: 'issue', qty: 2 });
  });

  it('answers 400 and never reaches the ledger for a distribution', async () => {
    await expect(ctrl.post({ id: 'u1' } as never, { itemId: 'i1', locationId: 'l1', type: 'distribution', qty: 2 })).rejects.toBeInstanceOf(BadRequestException);
    expect(svc.post).not.toHaveBeenCalled();
  });
});
