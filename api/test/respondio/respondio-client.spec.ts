import { RespondIoAuthError, RespondIoClient, RespondIoRefusedError } from '../../src/respondio/respondio.client';

/** respond.io allows 5 requests a second, answers 429 with a wait, and refuses for good with 401. */
class Client extends RespondIoClient {
  waits: number[] = [];
  protected async sleep(ms: number) { this.waits.push(ms); }
}
const config = (o: Record<string, string> = {}) => ({ get: (k: string) => ({ RESPONDIO_API_TOKEN: 'made-up', ...o } as Record<string, string>)[k] }) as never;
const answer = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => ({ status, ok: status < 400, headers: { get: (k: string) => headers[k] ?? null }, json: async () => body, text: async () => JSON.stringify(body) });

describe('the respond.io client', () => {
  const real = global.fetch;
  afterEach(() => { global.fetch = real; });
  const replies = (...list: any[]) => {
    const f = jest.fn(async (..._a: any[]) => { const r = list.length > 1 ? list.shift() : list[0]; if (r instanceof Error) throw r; return r; });
    global.fetch = f as never;
    return f;
  };

  it('waits as long as a 429 says, backs off after a 5xx or a lost connection, and goes on', async () => {
    const f = replies(answer(429, {}, { 'Retry-After': '7' }), answer(503), new Error('reset'), answer(200, { items: [{ messageId: 1 }], pagination: { next: 'https://x/?cursorId=55' } }));
    const c = new Client(config());
    expect(await c.messagePage('id:1', null)).toEqual({ items: [{ messageId: 1 }], next: '55' });
    expect(f).toHaveBeenCalledTimes(4);
    expect(c.waits).toEqual(expect.arrayContaining([7000, 1000, 2000]));
  });

  it('a wait longer than a minute ends the run; the next one is 15 minutes away', async () => {
    const f = replies(answer(429, {}, { 'Retry-After': '600' }));
    await expect(new Client(config()).messagePage('id:1', null)).rejects.toThrow(/429/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('a refused token is not tried again, and no token asks nothing', async () => {
    const f = replies(answer(401));
    await expect(new Client(config()).listChannels()).rejects.toBeInstanceOf(RespondIoAuthError);
    expect(f).toHaveBeenCalledTimes(1);
    const none = new Client(config({ RESPONDIO_API_TOKEN: '' }));
    expect(none.configured()).toBe(false);
    await expect(none.listChannels()).rejects.toBeInstanceOf(RespondIoAuthError);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('a contact that is gone is refused at once, not retried', async () => {
    const f = replies(answer(404, { message: 'not found' }));
    await expect(new Client(config()).messagePage('id:1', null)).rejects.toBeInstanceOf(RespondIoRefusedError);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('keeps at least a quarter of a second between requests, however many ask at once', async () => {
    replies(answer(200, { items: [] }));
    const c = new Client(config());
    await Promise.all([c.messagePage('id:1', null), c.messagePage('id:2', null), c.messagePage('id:3', null)]);
    expect(c.waits).toHaveLength(2);
    expect(c.waits[0]).toBeGreaterThan(200);
    expect(c.waits[1]).toBeGreaterThan(450);
  });

  it('every contact, page by page; the older filter only when "all" is refused', async () => {
    const f = replies(answer(400), answer(200, { items: [{ id: 1 }], pagination: { next: 'https://x/?cursorId=1' } }), answer(200, { items: [{ id: 2 }], pagination: {} }));
    const pages = [];
    for await (const p of new Client(config()).contactPages()) pages.push(p);
    expect(pages).toEqual([[{ id: 1 }], [{ id: 2 }]]);
    const filters = f.mock.calls.map((c) => JSON.parse(c[1].body).filter.$and.length);
    expect(filters).toEqual([0, 1, 1]);
    expect(f.mock.calls[2][0]).toContain('cursorId=1');
  });

  it('only ever reads: nothing is sent to a customer or changed in respond.io', async () => {
    const f = replies(answer(200, { items: [] }));
    const c = new Client(config());
    await c.listChannels(); await c.listUsers(); await c.listCustomFields(); await c.listContactChannels('id:1'); await c.messagePage('id:1', '5');
    for await (const _ of c.contactPages()) { /* none */ }
    for (const [url, o] of f.mock.calls) expect(o.method === 'GET' || /\/contact\/list\?/.test(url)).toBe(true);
  });
});
