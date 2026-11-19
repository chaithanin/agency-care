import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { PrService } from '../../src/pr/pr.service';
import { canApprovePr } from '../../src/pr/pr-workflow';

/**
 * Approving a PR without switching role (owner, 2026-11-19).
 *
 * The Approver picker lists everyone holding an approver role as their role OR as one they can
 * switch to. The approve / reject / cancel check looked only at the role in use, so a person picked
 * through an additional role was refused until they switched. Both now read every role held.
 */
const PAST = 'PAST_THE_ROLE_CHECK';

function service() {
  const pr = { id: 'pr1', status: 'waiting_approval', createdById: 'u-anna', items: [] };
  // findUniqueOrThrow answers; anything after the role check throws PAST, so a test can tell
  // "refused by the role check" from "got through it".
  const deny = () => { throw new Error(PAST); };
  const anyModel = new Proxy({}, { get: () => deny });
  const db = new Proxy({ purchaseRequest: { findUniqueOrThrow: async () => pr, update: deny } } as any, {
    get: (target, k) => (k in target ? target[k] : (k === 'then' ? undefined : (typeof k === 'string' && k.startsWith('$') ? deny : anyModel))),
  });
  return new PrService(db as never, { emit: deny } as never, {} as never);
}

describe('who may approve', () => {
  it('a manager, admin, super admin or closer by their role', () => {
    for (const role of ['manager', 'admin', 'super_admin', 'closer']) expect(canApprovePr({ role })).toBe(true);
  });
  it('someone using "sales" who also holds manager - no switch needed', () => {
    expect(canApprovePr({ role: 'sales', activeRole: 'sales', additionalRoles: ['manager'] })).toBe(true);
  });
  it('a manager who switched to "sales" for the day', () => {
    expect(canApprovePr({ role: 'manager', activeRole: 'sales', additionalRoles: [] })).toBe(true);
  });
  it('control: a salesperson with no approver role anywhere is refused', () => {
    expect(canApprovePr({ role: 'sales', activeRole: 'sales', additionalRoles: ['hr', 'marketing'] })).toBe(false);
    expect(canApprovePr(null)).toBe(false);
  });
});

describe('the approval itself', () => {
  it('lets the additional-role manager through the role check', async () => {
    await expect(service().changeStatus('pr1', 'u-mali', 'sales', 'approved', undefined,
      { role: 'sales', activeRole: 'sales', additionalRoles: ['manager'] })).rejects.toThrow(PAST);
  });
  it('refuses a plain salesperson - 403, before anything is written', async () => {
    await expect(service().changeStatus('pr1', 'u-anna', 'sales', 'approved', undefined,
      { role: 'sales', activeRole: 'sales', additionalRoles: [] })).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('a caller that passes no role list is judged on the role in use, as before', async () => {
    await expect(service().changeStatus('pr1', 'u-anna', 'sales', 'approved')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service().changeStatus('pr1', 'u-mgr', 'manager', 'approved')).rejects.toThrow(PAST);
  });
});
