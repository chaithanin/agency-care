import { LineRichMenuService } from './line-rich-menu.service';

/**
 * Regression for the live failure: LINE refused the whole batch ("userIds May not be empty")
 * because one linked record held a blank/typed-in value, so NO staff member got the staff menu.
 */
const ID = (n: number) => 'U' + String(n).padStart(32, '0');

function makeService(fetchImpl: jest.Mock) {
  const linkRows: Record<string, { audience: string; rich_menu_id: string }> = {};
  const prisma: any = {
    employee: { findMany: jest.fn().mockResolvedValue([{ lineUserId: ID(1) }, { lineUserId: '' }, { lineUserId: ID(2) }, { lineUserId: 'typed-by-hand' }]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRawUnsafe: jest.fn(async (sql: string) => (sql.includes('line_rich_menus')
      ? [{ audience: 'staff', rich_menu_id: 'rm-staff', image_sha: null, published_at: new Date(), published_by_id: null }]
      : Object.entries(linkRows).map(([line_user_id, v]) => ({ line_user_id, ...v })))),
    $executeRawUnsafe: jest.fn(async (sql: string, ...args: any[]) => {
      if (sql.startsWith('INSERT INTO "line_rich_menu_links"')) linkRows[args[0]] = { audience: args[1], rich_menu_id: args[2] };
      if (sql.startsWith('DELETE FROM "line_rich_menu_links"')) delete linkRows[args[0]];
      return 1;
    }),
  };
  const config: any = { get: (k: string) => (k === 'LINE_CHANNEL_ACCESS_TOKEN' ? 'token' : undefined) };
  global.fetch = fetchImpl as any;
  return { svc: new LineRichMenuService(prisma, config), linkRows };
}

const ok = () => ({ ok: true, status: 200, text: async () => '{}' });
const bad = (msg: string) => ({ ok: false, status: 400, text: async () => JSON.stringify({ message: msg }) });

afterEach(() => { jest.restoreAllMocks(); });

describe('reconcile link handling', () => {
  it('skips blank/typed-in ids and links only the real ones', async () => {
    const calls: { url: string; body: string }[] = [];
    const fetchMock = jest.fn(async (url: string, init: any) => { calls.push({ url, body: init?.body ?? '' }); return ok(); });
    const { svc, linkRows } = makeService(fetchMock as any);

    const res = await svc.reconcile();

    expect(res).toMatchObject({ linked: 2, skipped: 2 });
    const bulk = calls.find((c) => c.url.endsWith('/richmenu/bulk/link'))!;
    expect(JSON.parse(bulk.body).userIds).toEqual([ID(1), ID(2)]);
    expect(Object.keys(linkRows).sort()).toEqual([ID(1), ID(2)]);
  });

  it('when LINE still refuses a batch, retries each id alone so one bad record cannot block the rest', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (url.endsWith('/richmenu/bulk/link')) return bad('The request body has 1 error(s) — userIds May not be empty');
      if (url.includes(`/user/${ID(2)}/richmenu/`)) return bad('not found');
      return ok();
    });
    const { svc, linkRows } = makeService(fetchMock as any);

    const res = await svc.reconcile();

    // one of the two valid ids is refused individually; the other is still linked
    expect(res).toMatchObject({ linked: 1 });
    expect(Object.keys(linkRows)).toEqual([ID(1)]);
  });

  it('refreshFor ignores an id LINE cannot accept (no request at all)', async () => {
    const fetchMock = jest.fn(async () => ok());
    const { svc } = makeService(fetchMock as any);
    await svc.refreshFor('');
    await svc.refreshFor('typed-by-hand');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
