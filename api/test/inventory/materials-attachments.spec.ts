import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AttachmentsService, FILES_IN_RECORD_HISTORY } from '../../src/attachments/attachments.service';
import { isAttachable } from '../../src/attachments/attachments.rules';

/**
 * Photos of marketing materials (#34: "photos") through the shared attachments: an item of the media
 * list, an asset, and a damage write-off. Everybody reads them as they read stock; changing them
 * follows the record's keepers - and a closer, who counts as management for most files, does not
 * keep stock, so cannot change asset or damage photos.
 */
function db(opts: { item?: boolean; asset?: boolean; damage?: boolean; position?: string | null } = {}) {
  return {
    posmItem: { findUnique: jest.fn().mockResolvedValue(opts.item === false ? null : { id: 'i1' }) },
    invAsset: { findUnique: jest.fn().mockResolvedValue(opts.asset === false ? null : { id: 'a1' }) },
    stockTransaction: { findFirst: jest.fn(async ({ where }: any) => (opts.damage === false || where.refType !== 'inv_damage' ? null : { id: 't1' })) },
    employee: { findUnique: jest.fn().mockResolvedValue({ position: opts.position ?? null }) },
    attachment: { findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}
const svc = (d: unknown) => new AttachmentsService(d as never, {} as never);
const who = (role: string, employeeId = 'e1') => ({ userId: `u-${role}`, role, employeeId });
const access = (s: AttachmentsService, actor: object, kind: string, id: string, mode: 'read' | 'write') =>
  (s as unknown as { assertRecordAccess: (...a: unknown[]) => Promise<void> }).assertRecordAccess(actor, kind, id, mode);

describe('materials photos', () => {
  it('the three kinds are attachable', () => {
    for (const k of ['posm_item', 'inventory_asset', 'inventory_damage']) expect(isAttachable(k)).toBe(true);
  });

  it('everybody signed in reads them', async () => {
    for (const k of ['posm_item', 'inventory_asset', 'inventory_damage']) {
      await expect(access(svc(db()), who('sales'), k, 'x', 'read')).resolves.toBeUndefined();
    }
  });

  it('a record that does not exist has no files - and a ledger row that is not a damage write-off is not one', async () => {
    await expect(access(svc(db({ item: false })), who('admin'), 'posm_item', 'x', 'read')).rejects.toBeInstanceOf(NotFoundException);
    await expect(access(svc(db({ asset: false })), who('admin'), 'inventory_asset', 'x', 'write')).rejects.toBeInstanceOf(NotFoundException);
    await expect(access(svc(db({ damage: false })), who('admin'), 'inventory_damage', 'x', 'read')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('item photos: the media list keepers (closer and above), not a seller or Agency Support', async () => {
    await expect(access(svc(db()), who('closer'), 'posm_item', 'i1', 'write')).resolves.toBeUndefined();
    await expect(access(svc(db()), who('sales'), 'posm_item', 'i1', 'write')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(access(svc(db({ position: 'agency_support' })), who('staff'), 'posm_item', 'i1', 'write')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('asset and damage photos: managers and Agency Support - not a closer, whatever the manager shortcut says elsewhere', async () => {
    await expect(access(svc(db()), who('closer'), 'inventory_asset', 'a1', 'write')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(access(svc(db()), who('closer'), 'inventory_damage', 't1', 'write')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(access(svc(db({ position: 'agency_support' })), who('staff'), 'inventory_asset', 'a1', 'write')).resolves.toBeUndefined();
    await expect(access(svc(db()), who('manager'), 'inventory_damage', 't1', 'write')).resolves.toBeUndefined();
  });

  it('adding or removing an item or asset photo shows in that record\'s history', () => {
    expect(FILES_IN_RECORD_HISTORY).toEqual(expect.arrayContaining(['posm_item', 'inventory_asset']));
  });
});
