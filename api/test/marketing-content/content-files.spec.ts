import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AttachmentsService } from '../../src/attachments/attachments.service';
import { CONTENT_ENTITY } from '../../src/marketing-content/marketing-content.service';

/**
 * The files on a Content Planner item (owner, 2026-12-30): the marketing team (by role, or by the
 * MARKETING department whatever the role), managers, and the people on the item. Not a closer, who
 * is management for most records' files but not for these (attachments.service.ts SELF_GOVERNED).
 */
type Row = Record<string, any>;
const ITEM = { id: 'c1', ownerId: 'u-writer', designerId: 'u-design', approverId: 'u-boss', createdById: 'u-writer' };
const DEPARTMENT: Record<string, string> = { 'e-mkt-staff': 'MARKETING', 'e-hr-staff': 'HR' };

function files() {
  const attachments: Row[] = [{ id: 'f1', entity: CONTENT_ENTITY, entityId: 'c1', path: 'p', name: 'draft.png', size: 1, uploadedById: 'u-writer', createdAt: new Date() }];
  const departmentAsked: string[] = [];
  const db = {
    marketingContentItem: { findUnique: async ({ where }: { where: Row }) => (where.id === ITEM.id ? { ...ITEM } : null) },
    employee: {
      count: async ({ where }: { where: Row }) => {
        departmentAsked.push(where.id);
        return DEPARTMENT[where.id] === where.department.code ? 1 : 0;
      },
    },
    attachment: {
      findMany: async ({ where }: { where: Row }) => attachments.filter((a) => a.entity === where.entity && a.entityId === where.entityId),
      findUnique: async ({ where }: { where: Row }) => attachments.find((a) => a.id === where.id) ?? null,
    },
    user: { findMany: async () => [{ id: 'u-writer', name: 'Writer' }] },
  };
  return { svc: new AttachmentsService(db as never, {} as never), departmentAsked };
}
const who = (userId: string, role: string, employeeId: string | null = null) => ({ userId, role, permanentRole: role, activeRole: role, employeeId });

describe('files on a Content Planner item', () => {
  it('the writer, the designer and the approver on the item read them, whatever their role', async () => {
    for (const id of ['u-writer', 'u-design', 'u-boss']) {
      await expect(files().svc.list(who(id, 'sales'), CONTENT_ENTITY, 'c1')).resolves.toHaveLength(1);
    }
  });

  it('marketing staff and managers read them without being on the item', async () => {
    await expect(files().svc.list(who('u-mkt', 'marketing'), CONTENT_ENTITY, 'c1')).resolves.toHaveLength(1);
    await expect(files().svc.list(who('u-mgr', 'manager'), CONTENT_ENTITY, 'c1')).resolves.toHaveLength(1);
  });

  it('a Marketing-department member whose role is staff reads them too, as the planner lets them work', async () => {
    await expect(files().svc.list(who('u-ms', 'staff', 'e-mkt-staff'), CONTENT_ENTITY, 'c1')).resolves.toHaveLength(1);
  });

  it('control: staff of another department, not on the item, are refused - the department check is not a pass for all', async () => {
    const w = files();
    await expect(w.svc.list(who('u-hs', 'staff', 'e-hr-staff'), CONTENT_ENTITY, 'c1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.departmentAsked).toEqual(['e-hr-staff']);
  });

  it('a closer not on the item is refused: not management here', async () => {
    await expect(files().svc.list(who('u-clo', 'closer', 'e-clo'), CONTENT_ENTITY, 'c1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('nobody without an employee record is let in by department', async () => {
    const w = files();
    await expect(w.svc.list(who('u-x', 'sales'), CONTENT_ENTITY, 'c1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.departmentAsked).toEqual([]);
  });

  it('an item that does not exist is not found, for everyone', async () => {
    await expect(files().svc.list(who('u-mgr', 'manager'), CONTENT_ENTITY, 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});
