import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AttachmentsService, COPYABLE, MAX_COPY_TARGETS } from '../../src/attachments/attachments.service';
import { ATTACH_MAX_PER_RECORD } from '../../src/attachments/attachments.rules';

/**
 * One file on many plans (owner, 2026-12-12: "add option to attached files" on Create Visit Plans,
 * where one request makes a plan per agency). The page uploads each file once, to the first plan,
 * and asks for the same stored file on the others - not sixty uploads of one brochure.
 */

const MGR = { userId: 'u-mgr', role: 'manager', employeeId: 'e-mgr' };
const ANNA = { userId: 'u-anna', role: 'sales', employeeId: 'e-anna' };

const SOURCE = {
  id: 'f1', entity: 'visit_plan', entityId: 'vp1', path: 'private/attachments/visit_plan/brochure.pdf',
  name: 'brochure.pdf', contentType: 'application/pdf', size: 2048, uploadedById: 'u-anna', createdAt: new Date(),
};

function db(opts: { source?: Record<string, unknown> | null; owners?: Record<string, string>; counts?: Record<string, number> } = {}) {
  const owners = opts.owners ?? { vp1: 'e-anna', vp2: 'e-anna', vp3: 'e-anna' };
  return {
    visitPlan: {
      findUnique: jest.fn(async ({ where }: any) => (owners[where.id] ? { employeeId: owners[where.id], attendees: [] } : null)),
    },
    attachment: {
      findUnique: jest.fn().mockResolvedValue(opts.source === undefined ? SOURCE : opts.source),
      groupBy: jest.fn(async () => Object.entries(opts.counts ?? {}).map(([entityId, n]) => ({ entityId, _count: { _all: n } }))),
      createMany: jest.fn(async ({ data }: any) => ({ count: data.length })),
    },
  } as any;
}
const svc = (d: unknown) => new AttachmentsService(d as never, {} as never);

describe('copying a file to the other plans of one request', () => {
  it('makes one row per plan, pointing at the SAME stored file - no second upload', async () => {
    const d = db();
    const res = await svc(d).copyTo(ANNA, 'f1', ['vp2', 'vp3']);
    expect(res).toEqual({ copied: 2, failed: [] });
    const rows = d.attachment.createMany.mock.calls[0][0].data;
    expect(rows.map((r: any) => r.entityId)).toEqual(['vp2', 'vp3']);
    for (const r of rows) {
      expect(r).toMatchObject({ entity: 'visit_plan', path: SOURCE.path, name: 'brochure.pdf', contentType: 'application/pdf', size: 2048, uploadedById: 'u-anna' });
    }
  });

  it('the plan it came from, repeats and blanks are left out', async () => {
    const d = db();
    const res = await svc(d).copyTo(ANNA, 'f1', ['vp1', 'vp2', 'vp2', '', 7]);
    expect(res.copied).toBe(1);
    expect(d.attachment.createMany.mock.calls[0][0].data.map((r: any) => r.entityId)).toEqual(['vp2']);
  });

  it('a plan the person may not write to is NAMED back, and the others still get the file', async () => {
    const d = db({ owners: { vp1: 'e-anna', vp2: 'e-anna', vp3: 'e-bob' } });
    const res = await svc(d).copyTo(ANNA, 'f1', ['vp2', 'vp3']);
    expect(res.copied).toBe(1);
    expect(res.failed).toEqual([{ entityId: 'vp3', reason: expect.any(String) }]);
    expect(d.attachment.createMany.mock.calls[0][0].data.map((r: any) => r.entityId)).toEqual(['vp2']);
  });

  it('a plan already holding the most files it may is named back too', async () => {
    const d = db({ counts: { vp2: ATTACH_MAX_PER_RECORD } });
    const res = await svc(d).copyTo(ANNA, 'f1', ['vp2', 'vp3']);
    expect(res).toEqual({ copied: 1, failed: [{ entityId: 'vp2', reason: expect.stringMatching(/files per record/) }] });
  });

  it('management may copy to anybody\'s plan', async () => {
    const d = db({ owners: { vp1: 'e-anna', vp2: 'e-bob' } });
    await expect(svc(d).copyTo(MGR, 'f1', ['vp2'])).resolves.toEqual({ copied: 1, failed: [] });
  });

  it('somebody who cannot read the file cannot copy it anywhere', async () => {
    const d = db({ owners: { vp1: 'e-bob', vp2: 'e-anna' } });
    await expect(svc(d).copyTo(ANNA, 'f1', ['vp2'])).rejects.toBeInstanceOf(ForbiddenException);
    expect(d.attachment.createMany).not.toHaveBeenCalled();
  });

  it('only the kinds that are meant to be copied', async () => {
    expect(COPYABLE).toEqual(['visit_plan', 'agency_promotion']);
    const d = db({ source: { ...SOURCE, entity: 'company_document' } });
    await expect(svc(d).copyTo(MGR, 'f1', ['x'])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a missing file, a target list that is not a list, and too many targets are refused', async () => {
    await expect(svc(db({ source: null })).copyTo(ANNA, 'nope', ['vp2'])).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc(db()).copyTo(ANNA, 'f1', 'vp2')).rejects.toBeInstanceOf(BadRequestException);
    const many = Array.from({ length: MAX_COPY_TARGETS + 1 }, (_, i) => `p${i}`);
    await expect(svc(db()).copyTo(MGR, 'f1', many)).rejects.toThrow(/No more than/);
  });

  it('nothing to copy to writes nothing', async () => {
    const d = db();
    await expect(svc(d).copyTo(ANNA, 'f1', ['vp1'])).resolves.toEqual({ copied: 0, failed: [] });
    expect(d.attachment.createMany).not.toHaveBeenCalled();
  });

  it('removing a file never deletes the stored object, which is what makes sharing it safe', () => {
    const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'attachments', 'attachments.service.ts'), 'utf8');
    const i = SRC.indexOf('async remove(');
    const body = SRC.slice(i, SRC.indexOf('\n  }\n', i));
    expect(body).toContain('this.db.attachment.delete(');
    expect(body).not.toMatch(/storage\.\w*(delete|remove)/i);
  });

  it('the copy route cannot be taken by the upload route', () => {
    const CTRL = readFileSync(join(__dirname, '..', '..', 'src', 'attachments', 'attachments.controller.ts'), 'utf8');
    expect(CTRL).toContain("@Post('file/:id/copy')");
  });
});
