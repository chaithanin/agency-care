import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AttachmentsService, COPY_INTO, COPYABLE } from '../../src/attachments/attachments.service';

/**
 * A promotion template's files, on the promotions made from it (owner, 2026-12-15: "Promotion
 * template. Attach files"). The files are stored already, so the copy points new rows at the same
 * stored file - no second upload - and only along the one line written down in COPY_INTO.
 */

const MGR = { userId: 'u-mgr', role: 'manager', employeeId: 'e-mgr' };
const SALES = { userId: 'u-s', role: 'sales', employeeId: 'e-s' };

const TPL_FILE = {
  id: 'f1', entity: 'promotion_template', entityId: 'tpl1', path: 'private/attachments/promotion_template/flyer.pdf',
  name: 'flyer.pdf', contentType: 'application/pdf', size: 4096, uploadedById: 'u-mgr', createdAt: new Date(),
};

function db(source: Record<string, unknown> = TPL_FILE) {
  return {
    attachment: {
      findUnique: jest.fn().mockResolvedValue(source),
      groupBy: jest.fn().mockResolvedValue([]),
      createMany: jest.fn(async ({ data }: any) => ({ count: data.length })),
    },
  } as any;
}
const svc = (d: unknown) => new AttachmentsService(d as never, {} as never);

describe('copying across kinds', () => {
  it('only template -> promotion is allowed, and promotion templates are still not copyable among themselves', () => {
    expect(COPY_INTO).toEqual({ promotion_template: ['agency_promotion'] });
    expect(COPYABLE).not.toContain('promotion_template');
  });

  it('a template file lands on each promotion as a promotion file, pointing at the same stored file', async () => {
    const d = db();
    const res = await svc(d).copyTo(MGR, 'f1', ['p1', 'p2'], 'agency_promotion');
    expect(res).toEqual({ copied: 2, failed: [] });
    const rows = d.attachment.createMany.mock.calls[0][0].data;
    expect(rows).toEqual([
      expect.objectContaining({ entity: 'agency_promotion', entityId: 'p1', path: TPL_FILE.path, name: 'flyer.pdf', uploadedById: 'u-mgr' }),
      expect.objectContaining({ entity: 'agency_promotion', entityId: 'p2', path: TPL_FILE.path }),
    ]);
    // the per-record limit is counted on the promotions, not on templates
    expect(d.attachment.groupBy.mock.calls[0][0].where).toEqual({ entity: 'agency_promotion', entityId: { in: ['p1', 'p2'] } });
  });

  it('an id that happens to equal the template id is still a different record, so it is not skipped', async () => {
    const d = db();
    const res = await svc(d).copyTo(MGR, 'f1', ['tpl1'], 'agency_promotion');
    expect(res.copied).toBe(1);
  });

  it('any other line is refused before anything is read or written', async () => {
    const d = db();
    await expect(svc(d).copyTo(MGR, 'f1', ['vp1'], 'visit_plan')).rejects.toThrow('Files on "promotion_template" cannot be copied to "visit_plan"');
    await expect(svc(d).copyTo(MGR, 'f1', ['t2'])).rejects.toThrow('Files on "promotion_template" cannot be copied');
    const terms = db({ ...TPL_FILE, entity: 'promotion_terms_template' });
    await expect(svc(terms).copyTo(MGR, 'f1', ['p1'], 'agency_promotion')).rejects.toBeInstanceOf(BadRequestException);
    expect(d.attachment.createMany).not.toHaveBeenCalled();
    expect(terms.attachment.createMany).not.toHaveBeenCalled();
  });

  it('it is still management only - a template file is a manager record', async () => {
    const d = db();
    await expect(svc(d).copyTo(SALES, 'f1', ['p1'], 'agency_promotion')).rejects.toBeInstanceOf(ForbiddenException);
    expect(d.attachment.createMany).not.toHaveBeenCalled();
  });

  it('a promotion file copied with no kind named still goes to promotions, as before', async () => {
    const d = db({ ...TPL_FILE, entity: 'agency_promotion', entityId: 'p1' });
    const res = await svc(d).copyTo(MGR, 'f1', ['p1', 'p2']);
    expect(res.copied).toBe(1); // its own record is skipped, as before
    expect(d.attachment.createMany.mock.calls[0][0].data[0]).toMatchObject({ entity: 'agency_promotion', entityId: 'p2' });
  });

  it('the route takes the kind from the body and checks it against the whitelist', () => {
    const ctrl = readFileSync(join(__dirname, '..', '..', 'src', 'attachments', 'attachments.controller.ts'), 'utf8');
    expect(ctrl).toContain("const into = body?.entity == null || body.entity === '' ? undefined : entityOf(String(body.entity));");
    expect(ctrl).toContain('return this.svc.copyTo(actorOf(req), id, body?.entityIds, into);');
  });
});
