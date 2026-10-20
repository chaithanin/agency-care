import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AttachmentsService } from '../src/attachments/attachments.service';

/**
 * The files panel alone said 403 (2026-10-07).
 *
 * Found in the production logs next to the employees 403s: `GET /api/attachments/visit_plan/<id>`
 * refused, with `referer: /visits/<id>` — a visit page that had loaded perfectly well. Many
 * different plan ids, over hours.
 *
 * `VisitService.getPlan` has admitted ATTENDEES since 2026-10-05: a visit attended by two people is
 * one visit that appears in two people's reports, so refusing to open it from the second person's
 * report would be worse than not listing it. The attachments rule was never updated to match, and
 * still compared only `plan.employeeId`.
 *
 * So an attendee could open the visit and read everything on it except its files — a wall with no
 * way round it, hit on every visit they attended rather than owned.
 *
 * Writing stays with the owner, matching `submitReport`: one visit has one person answerable for
 * what it says.
 */

const OWNER = { userId: 'u-anna', role: 'sales', employeeId: 'e-anna' };
const ATTENDEE = { userId: 'u-bob', role: 'sales', employeeId: 'e-bob' };
const STRANGER = { userId: 'u-zoe', role: 'sales', employeeId: 'e-zoe' };

const ROW = {
  id: 'f1', entity: 'visit_plan', entityId: 'vp1', path: 'private/attachments/visit_plan/a.jpg',
  name: 'a.jpg', contentType: 'image/jpeg', size: 1024, uploadedById: 'u-anna', createdAt: new Date(),
};

const db = (attendees: { employeeId: string }[] = [{ employeeId: 'e-bob' }]) => ({
  visitPlan: { findUnique: jest.fn().mockResolvedValue({ employeeId: 'e-anna', attendees }) },
  attachment: {
    findMany: jest.fn().mockResolvedValue([ROW]),
    findUnique: jest.fn().mockResolvedValue(ROW),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn().mockResolvedValue(ROW),
    delete: jest.fn().mockResolvedValue({}),
  },
  user: { findMany: jest.fn().mockResolvedValue([{ id: 'u-anna', name: 'Anna' }]) },
}) as never;

const storage = () => ({
  savePrivate: jest.fn().mockResolvedValue({ path: 'private/attachments/visit_plan/x.jpg' }),
  getPrivate: jest.fn().mockResolvedValue({ buffer: Buffer.from('x'), contentType: 'image/jpeg' }),
}) as never;

const svc = (d = db()) => new AttachmentsService(d, storage());
const file = () => ({ buffer: Buffer.from('x'), originalname: 'photo.jpg', mimetype: 'image/jpeg', size: 10 });

describe('someone who attended the visit', () => {
  it('can list its files', async () => {
    await expect(svc().list(ATTENDEE, 'visit_plan', 'vp1')).resolves.toHaveLength(1);
  });

  it('can download one', async () => {
    await expect(svc().download(ATTENDEE, 'f1')).resolves.toMatchObject({ name: 'a.jpg' });
  });

  it('cannot add one — the report is the owner’s to write', async () => {
    await expect(svc().add(ATTENDEE, 'visit_plan', 'vp1', file())).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('cannot delete one', async () => {
    await expect(svc().remove(ATTENDEE, 'f1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('is told which of the two it is, instead of "this is not your plan"', async () => {
    await expect(svc().add(ATTENDEE, 'visit_plan', 'vp1', file()))
      .rejects.toThrow(/attended this visit, so you can see its files but not change them/);
  });
});

describe('everyone else is unchanged', () => {
  it('the owner may still read and write', async () => {
    await expect(svc().list(OWNER, 'visit_plan', 'vp1')).resolves.toHaveLength(1);
    await expect(svc().add(OWNER, 'visit_plan', 'vp1', file())).resolves.toBeDefined();
  });

  it('someone who neither owns nor attended it reaches nothing', async () => {
    await expect(svc().list(STRANGER, 'visit_plan', 'vp1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().list(STRANGER, 'visit_plan', 'vp1')).rejects.toThrow(/not your plan/);
  });

  it('a manager still sees everything', async () => {
    const MGR = { userId: 'u-mgr', role: 'manager', employeeId: 'e-mgr' };
    await expect(svc().list(MGR, 'visit_plan', 'vp1')).resolves.toHaveLength(1);
  });

  it('with no attendees recorded, only the owner gets in', async () => {
    const d = svc(db([]));
    await expect(d.list(ATTENDEE, 'visit_plan', 'vp1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(d.list(OWNER, 'visit_plan', 'vp1')).resolves.toHaveLength(1);
  });

  it('a plan selected without the attendees field does not crash the panel', async () => {
    const d = svc({ ...(db() as never), visitPlan: { findUnique: jest.fn().mockResolvedValue({ employeeId: 'e-anna' }) } } as never);
    await expect(d.list(OWNER, 'visit_plan', 'vp1')).resolves.toHaveLength(1);
  });
});

describe('reading and writing are now separate questions', () => {
  const SRC = readFileSync(join(__dirname, '..', 'src', 'attachments', 'attachments.service.ts'), 'utf8');

  it('every caller says which it is', () => {
    expect(SRC).toContain("this.assertRecordAccess(actor, entity, entityId, 'read')");
    expect(SRC).toContain("this.assertRecordAccess(actor, entity, entityId, 'write')");
    expect(SRC).toContain("row.entityId, 'read')");
    expect(SRC).toContain("row.entityId, 'write')");
  });

  it('and the rule loads the attendees it now needs', () => {
    expect(SRC).toContain('attendees: { select: { employeeId: true } }');
  });
});
