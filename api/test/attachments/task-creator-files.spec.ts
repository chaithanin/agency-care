import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { AttachmentsService } from '../../src/attachments/attachments.service';

/**
 * Files on a task: its CREATOR may attach and read them too (2026-11-30).
 *
 * Before, only management (the shortcut) and the task's assignees could. A non-manager assigner -
 * Agency Support creating a task with files through the Assign wizard - got 403 on the upload of
 * the very task they had just made. `Task.createdById` is a USER id, so it is compared with the
 * actor's user id; the assignee columns are EMPLOYEE ids and are compared with the employee id.
 */

const TASK = { assignedToId: 'e-nick', assigneeIds: ['e-nick'], createdById: 'u-support' };
const FILE = { id: 'f1', entity: 'task', entityId: 't1', path: 'p', name: 'a.pdf', contentType: null, size: 1, uploadedById: 'u-support', createdAt: new Date() };

const db = () => ({
  task: { findUnique: jest.fn().mockResolvedValue(TASK) },
  attachment: {
    findMany: jest.fn().mockResolvedValue([FILE]), findUnique: jest.fn().mockResolvedValue(FILE),
    count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue(FILE),
  },
  user: { findMany: jest.fn().mockResolvedValue([]) },
});
const storage = { savePrivate: jest.fn().mockResolvedValue({ path: 'x' }), getPrivate: jest.fn().mockResolvedValue({ buffer: Buffer.from('x'), contentType: 'x' }) };
const file = { buffer: Buffer.from('x'), originalname: 'brief.pdf', mimetype: 'application/pdf', size: 1 };
const svc = () => new AttachmentsService(db() as never, storage as never);

const CREATOR = { userId: 'u-support', role: 'support', employeeId: 'e-support' };
const ASSIGNEE = { userId: 'u-nick', role: 'sales', employeeId: 'e-nick' };
const STRANGER = { userId: 'u-zoe', role: 'sales', employeeId: 'e-zoe' };

describe('files on a task', () => {
  it('the creator attaches, lists and downloads', async () => {
    await expect(svc().add(CREATOR, 'task', 't1', file)).resolves.toBeTruthy();
    await expect(svc().list(CREATOR, 'task', 't1')).resolves.toHaveLength(1);
    await expect(svc().download(CREATOR, 'f1')).resolves.toMatchObject({ name: 'a.pdf' });
  });

  it('the assignee still does (control)', async () => {
    await expect(svc().add(ASSIGNEE, 'task', 't1', file)).resolves.toBeTruthy();
  });

  it('somebody who neither made it nor holds it is still refused', async () => {
    await expect(svc().add(STRANGER, 'task', 't1', file)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().list(STRANGER, 'task', 't1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('the creator is matched by USER id - an employee id equal to the creator column does not count', async () => {
    // A wrong-kind id must not open the record: createdById holds a user id.
    await expect(svc().add({ userId: 'u-other', role: 'sales', employeeId: 'u-support' }, 'task', 't1', file))
      .rejects.toBeInstanceOf(ForbiddenException);
  });
});
