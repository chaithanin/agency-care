import { assertExternalOnly, messagePerms } from './message.permissions';

/** QA — module 6, the security boundary. No DB. */
const admin = { userId: 'u', role: 'admin' };
const manager = { userId: 'u', role: 'manager' };
const marketing = { userId: 'u', role: 'marketing' };
const sales = { userId: 'u', role: 'sales' };
const support = { userId: 'u', role: 'staff', position: 'agency_support' };
const outsider = { userId: 'u', role: 'read_only' };

describe('message perms — an internal message can never be sent externally', () => {
  it('assertExternalOnly throws for internal', () => {
    expect(() => assertExternalOnly('internal')).toThrow(/cannot be sent/);
  });
  it('assertExternalOnly passes for external', () => {
    expect(() => assertExternalOnly('external')).not.toThrow();
  });
  it('nobody — not even admin — can send internal (there is no such path)', () => {
    // the send service calls assertExternalOnly first; canSendExternal is irrelevant for internal
    expect(() => assertExternalOnly('internal')).toThrow();
  });
});

describe('message perms — who may view / write', () => {
  it('internal is visible to sales, agency support and management, not outsiders', () => {
    expect(messagePerms.canView(sales, 'internal')).toBe(true);
    expect(messagePerms.canView(support, 'internal')).toBe(true);
    expect(messagePerms.canView(manager, 'internal')).toBe(true);
    expect(messagePerms.canView(outsider, 'internal')).toBe(false);
  });
  it('external is visible to everyone', () => {
    expect(messagePerms.canView(outsider, 'external')).toBe(true);
  });
  it('internal writable by sales/support/manager/admin, not marketing', () => {
    expect(messagePerms.canWrite(sales, 'internal')).toBe(true);
    expect(messagePerms.canWrite(support, 'internal')).toBe(true);
    expect(messagePerms.canWrite(admin, 'internal')).toBe(true);
    expect(messagePerms.canWrite(marketing, 'internal')).toBe(false);
  });
  it('external writable by marketing/manager/admin, not plain sales', () => {
    expect(messagePerms.canWrite(marketing, 'external')).toBe(true);
    expect(messagePerms.canWrite(manager, 'external')).toBe(true);
    expect(messagePerms.canWrite(sales, 'external')).toBe(false);
  });
});

describe('message perms — only manager/admin send external', () => {
  it('manager and admin can send', () => {
    expect(messagePerms.canSendExternal(manager)).toBe(true);
    expect(messagePerms.canSendExternal(admin)).toBe(true);
  });
  it('marketing and sales cannot send', () => {
    expect(messagePerms.canSendExternal(marketing)).toBe(false);
    expect(messagePerms.canSendExternal(sales)).toBe(false);
  });
});
