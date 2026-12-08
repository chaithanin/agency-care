import * as fs from 'fs';
import * as path from 'path';
import { RequestUser } from '../../src/common/current-user.decorator';
import { REG_CATEGORIES, RegulationService } from '../../src/regulation/regulation.service';
import { REG_CATEGORY_LABELS, readUploaders, uploaderId } from '../../src/regulation/regulation-uploader';
import { Row, matches, table } from '../management/where';

/**
 * Who uploaded each document of Rules & Regulations (owner, 2026-12-08, on the Documents list: "here add
 * name of the user who uploaded these rules").
 */
const at = (s: string) => new Date(`${s}T03:00:00Z`);
const USERS = [
  { id: 'u-nina', name: 'Nina', photoUrl: 'nina.jpg', employee: { photoUrl: 'old.jpg' } },
  { id: 'u-tom', name: 'Tom', photoUrl: null, employee: { photoUrl: 'tom-staff.jpg' } },
];
const version = (id: string, n: number, authorId: string | null, more: Row = {}): Row => ({
  id, version: n, status: 'published', authorId, createdAt: at(`2026-11-0${n}`), publishedAt: at(`2026-11-0${n}`), effectiveDate: at('2026-11-01'), content: '', attachments: [], ...more,
});
const reg = (id: string, authorId: string | null, versions: Row[], more: Row = {}): Row => ({
  id, title: id, docNumber: null, description: null, category: 'sales_sop', authorId, isActive: true, createdAt: at('2026-10-01'), updatedAt: at('2026-11-01'),
  audienceType: 'all', audienceRoles: [], audienceTeamIds: [], audienceUserIds: [], versions, ...more,
});
const REGS = [
  // made by Nina; Tom uploaded the version people read, and she has a draft of the next
  reg('two-hands', 'u-nina', [version('v3', 3, 'u-nina', { status: 'draft' }), version('v2', 2, 'u-tom'), version('v1', 1, 'u-nina', { status: 'archived' })]),
  // an old row: the version names nobody
  reg('old-row', 'u-nina', [version('w1', 1, null)]),
  reg('gone', 'u-nina', [version('x1', 1, 'u-left')], { category: 'commission' }),
  reg('nobody', null, [version('y1', 1, null)]),
];

function world() {
  const user = table(USERS);
  const regulation = {
    // `include.versions` as the service asks for it: the published one alone for the figures
    findMany: async (a: Row) => {
      const { where, take } = a.include.versions;
      return REGS.filter((r) => matches(r, a.where)).map((r) => ({ ...r, versions: r.versions.filter((v: Row) => matches(v, where)).slice(0, take) }));
    },
    findUnique: async (a: Row) => REGS.find((r) => r.id === a.where.id) ?? null,
  };
  const prisma = {
    user, regulation, regulationAck: table([]), employee: table([{ id: 'e1', userId: 'u-boss', teamId: null }]),
    regulationView: { create: async () => ({}) },
  };
  return { prisma, svc: new RegulationService(prisma as never, null as never, null as never, null as never, null as never, null as never, null as never, null as never) };
}
const BOSS = { id: 'u-boss', role: 'manager', activeRole: 'manager' } as unknown as RequestUser;

describe('who uploaded a version', () => {
  it('its own author; the document\'s when the version names nobody', () => {
    expect(uploaderId({ authorId: 'u-tom' }, { authorId: 'u-nina' })).toBe('u-tom');
    expect(uploaderId({ authorId: null }, { authorId: 'u-nina' })).toBe('u-nina');
    expect(uploaderId(null, { authorId: null })).toBeNull();
  });

  it('somebody whose account is gone is Unknown, never the document\'s author in their place', async () => {
    const { prisma } = world();
    const of = await readUploaders(prisma as never, [{ version: { authorId: 'u-left' }, regulation: { authorId: 'u-nina' } }]);
    expect(of({ authorId: 'u-left', createdAt: at('2026-11-01') }, { authorId: 'u-nina' }))
      .toEqual({ uploadedById: null, uploadedByName: 'Unknown', uploadedByPhoto: null, uploadedAt: at('2026-11-01') });
  });

  it('the names are read in one query, and none when there is nobody to name', async () => {
    const { prisma } = world();
    await readUploaders(prisma as never, REGS.flatMap((r) => r.versions.map((v: Row) => ({ version: v, regulation: r }))));
    expect(prisma.user.asked).toHaveLength(1);
    await readUploaders(prisma as never, [{ version: null, regulation: {} }]);
    expect(prisma.user.asked).toHaveLength(1);
  });
});

describe('where it is shown', () => {
  it('each card: of the version people read, with the photo and the day', async () => {
    const rows = new Map((await world().svc.list(BOSS, {})).map((r: Row) => [r.id, r]));
    expect(rows.get('two-hands')).toMatchObject({ uploadedById: 'u-tom', uploadedByName: 'Tom', uploadedByPhoto: 'tom-staff.jpg', uploadedAt: at('2026-11-02') });
    expect(rows.get('old-row')).toMatchObject({ uploadedByName: 'Nina', uploadedByPhoto: 'nina.jpg' });
    expect([rows.get('gone')!.uploadedByName, rows.get('nobody')!.uploadedByName]).toEqual(['Unknown', 'Unknown']);
  });

  it('the Documents list: the same, and no raw author left in the answer', async () => {
    const docs = (await world().svc.dashboardDetail(BOSS)).documents as Row[];
    expect(docs.map((x) => [x.id, x.uploadedByName])).toEqual([['two-hands', 'Tom'], ['old-row', 'Nina'], ['gone', 'Unknown'], ['nobody', 'Unknown']]);
    expect(docs.some((x) => 'author' in x)).toBe(false);
  });

  it('the page: in that list, on each card, on the open document and in its version history', () => {
    const page = fs.readFileSync(path.join(__dirname, '../../../web/src/pages/RegulationsPage.tsx'), 'utf8');
    expect(page).toContain('<TableCell>Uploaded by</TableCell>');
    for (const of of ['<UploadedBy of={r}', '<UploadedBy of={cur}', '<UploadedBy of={v}']) expect(page).toContain(of);
  });
});

describe('the search above the cards', () => {
  const found = async (search: string) => (await world().svc.list(BOSS, { search })).map((r: Row) => r.id);

  it('every word, in any order: the title, the category as it is named, who uploaded it', async () => {
    expect(await found('tom')).toEqual(['two-hands']);
    expect(await found('rules GONE')).toEqual(['gone']);
    expect(await found('hands sop tom')).toEqual(['two-hands']);
    expect(await found('tom gone')).toEqual([]);
    expect(await found('  ')).toHaveLength(4);
  });

  it('the names of the categories are the ones on the page', () => {
    expect(Object.keys(REG_CATEGORY_LABELS)).toEqual([...REG_CATEGORIES]);
    const page = fs.readFileSync(path.join(__dirname, '../../../web/src/pages/RegulationsPage.tsx'), 'utf8');
    for (const [k, v] of Object.entries(REG_CATEGORY_LABELS)) expect(page).toContain(`${k}: '${v}'`);
  });

  it('CONTROL - the fixture filter does leave rows out', () => {
    expect(REGS.filter((r) => matches(r, { title: { contains: 'old', mode: 'insensitive' } })).map((r) => r.id)).toEqual(['old-row']);
  });
});
