import 'reflect-metadata';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  LOGO_MAX_BYTES, type LogoNet, type RawResponse, checkUrl, findLogo, imageKind, isOwnSite, isPublicAddress,
  logoCandidates, realNet, websiteUrl,
} from '../../src/agency/agency-logo.fetch';
import { AgencyLogoService, FILL_BATCH, inTurns } from '../../src/agency/agency-logo.service';
import { AgencyController } from '../../src/agency/agency.controller';
import { ROLES_KEY } from '../../src/auth/guards';

/**
 * Agency logos from their own websites (owner, 15 Dec #6). The server fetches an address somebody
 * typed, so most of this is about what it refuses to fetch. The network is a fake here: a map of
 * DNS answers and of responses by URL, recording every request that was actually made.
 */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const ICO = Buffer.concat([Buffer.from([0, 0, 1, 0]), Buffer.alloc(32)]);

type Reply = Partial<RawResponse> | Error;
function fakeNet(dnsAnswers: Record<string, string[]>, replies: Record<string, Reply>) {
  const requests: { url: string; address: string; accept: string }[] = [];
  const net: LogoNet = {
    resolve: jest.fn(async (host: string) => {
      if (!(host in dnsAnswers)) throw new Error('ENOTFOUND');
      return dnsAnswers[host];
    }),
    get: jest.fn(async (url: URL, address: string, opts) => {
      requests.push({ url: url.href, address, accept: opts.accept });
      const r = replies[url.href];
      if (r instanceof Error) throw r;
      if (!r) return { status: 404, headers: {}, body: Buffer.alloc(0), tooBig: false };
      return { status: 200, headers: {}, body: Buffer.alloc(0), tooBig: false, ...r };
    }),
  };
  return { net, requests };
}
const html = (body: string): Reply => ({ headers: { 'content-type': 'text/html; charset=utf-8' }, body: Buffer.from(body) });
const png: Reply = { headers: { 'content-type': 'image/png' }, body: PNG };
const redirect = (to: string): Reply => ({ status: 302, headers: { location: to } });
const PUBLIC = '93.184.216.34';

describe('addresses the server will not connect to', () => {
  it.each([
    '127.0.0.1', '127.8.8.8', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '169.254.1.1',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::', '::1', 'fe80::1', 'fd00:ec2::254', 'fc00::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe',
    '64:ff9b::a9fe:a9fe', 'ff02::1', '2002:7f00:1::1', 'not-an-ip',
  ])('%s is refused', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('%s is allowed', (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
});

describe('addresses refused before any lookup', () => {
  it.each([
    ['ftp://example.com/logo.png', /not http or https/],
    ['file:///etc/passwd', /not http or https/],
    ['https://user:secret@example.com/', /user name or password/],
    ['http://localhost/', /local name/],
    ['http://intranet/', /local name/],
    ['http://printer.local/', /local name/],
    ['http://metadata.google.internal/computeMetadata/v1/', /local name|metadata/],
    ['http://169.254.169.254/latest/meta-data/', /private address/],
    ['http://[::1]:8080/', /private address/],
    ['http://10.0.0.5/', /private address/],
  ])('%s', (url, why) => {
    expect(() => checkUrl(new URL(url))).toThrow(why);
  });

  it('the website as typed', () => {
    expect(websiteUrl('www.example.co.th')?.href).toBe('https://www.example.co.th/');
    expect(websiteUrl('http://example.com/th')?.href).toBe('http://example.com/th');
    expect(websiteUrl('javascript:alert(1)')).toBeNull();
    expect(websiteUrl('not a site')).toBeNull();
    expect(websiteUrl('')).toBeNull();
  });

  it('a Facebook or LINE page is not the agency\'s own site', () => {
    expect(isOwnSite(new URL('https://www.facebook.com/someagency'))).toBe(false);
    expect(isOwnSite(new URL('https://line.me/R/ti/p/@agency'))).toBe(false);
    expect(isOwnSite(new URL('https://www.agency.co.th'))).toBe(true);
  });
});

describe('where the logo is looked for', () => {
  it('apple-touch-icon, then icons largest first, then a logo-like og:image, then /favicon.ico', () => {
    const page = `<html><head>
      <link rel="icon" href="/small.png" sizes="16x16">
      <link rel='shortcut icon' href='/fav.png' sizes='32x32'>
      <link rel="apple-touch-icon" href="https://cdn.example.com/touch.png">
      <meta property="og:image" content="/img/company-logo.png">
      <link rel="stylesheet" href="/x.css">
      <link rel="icon" href="data:image/png;base64,AAAA">
    </head></html>`;
    expect(logoCandidates(page, new URL('https://www.example.com/th/home'))).toEqual([
      'https://cdn.example.com/touch.png',
      'https://www.example.com/fav.png',
      'https://www.example.com/small.png',
      'https://www.example.com/img/company-logo.png',
      'https://www.example.com/favicon.ico',
    ]);
  });

  it('an og:image that is a photo is not taken for the logo', () => {
    const page = '<meta property="og:image" content="/uploads/condo-pool.jpg">';
    expect(logoCandidates(page, new URL('https://x.example.com/'))).toEqual(['https://x.example.com/favicon.ico']);
  });

  it('a logo must be an allowed image, by its bytes as well as its header', () => {
    expect(imageKind(PNG, 'image/png')).toBe('.png');
    expect(imageKind(ICO, 'image/x-icon')).toBe('.ico');
    expect(imageKind(Buffer.from('<html>not an image</html>'), 'image/png')).toBeNull();
    expect(imageKind(Buffer.from('<svg onload="x()"></svg>'), 'image/svg+xml')).toBeNull();
    expect(imageKind(PNG, 'text/html')).toBeNull();
  });
});

describe('finding the logo, over a fake network', () => {
  it('reads the page, then fetches the icon - each connection to the address that was checked', async () => {
    const { net, requests } = fakeNet(
      { 'www.agency.co.th': [PUBLIC], 'cdn.agency.co.th': ['93.184.216.35'] },
      {
        'https://www.agency.co.th/': html('<link rel="apple-touch-icon" href="https://cdn.agency.co.th/touch.png">'),
        'https://cdn.agency.co.th/touch.png': png,
      },
    );
    const out = await findLogo('www.agency.co.th', net);
    expect(out.found).toMatchObject({ mimetype: 'image/png', ext: '.png', from: 'https://cdn.agency.co.th/touch.png' });
    expect(requests).toEqual([
      { url: 'https://www.agency.co.th/', address: PUBLIC, accept: 'text/html,application/xhtml+xml' },
      { url: 'https://cdn.agency.co.th/touch.png', address: '93.184.216.35', accept: 'image/*' },
    ]);
  });

  it('a site whose name resolves to a private address is refused, and nothing is fetched', async () => {
    const { net, requests } = fakeNet({ 'evil.example.com': ['169.254.169.254'] }, {});
    const out = await findLogo('https://evil.example.com', net);
    expect(out).toEqual({ found: null, reason: expect.stringMatching(/refused: .*private address \(169\.254\.169\.254\)/) });
    expect(requests).toEqual([]);
  });

  it('one private address among several is enough to refuse', async () => {
    const { net, requests } = fakeNet({ 'mixed.example.com': [PUBLIC, '10.0.0.7'] }, {});
    expect((await findLogo('mixed.example.com', net)).found).toBeNull();
    expect(requests).toEqual([]);
  });

  it('an IP-literal website on a private network is refused without a lookup', async () => {
    const { net, requests } = fakeNet({}, {});
    expect(await findLogo('http://192.168.1.10/', net)).toMatchObject({ found: null, reason: expect.stringContaining('private address') });
    expect(net.resolve).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });

  it('a redirect to a metadata address is refused, and not followed', async () => {
    const { net, requests } = fakeNet(
      { 'www.agency.co.th': [PUBLIC] },
      {
        'https://www.agency.co.th/': html('<link rel="icon" href="/logo.png">'),
        'https://www.agency.co.th/logo.png': redirect('http://169.254.169.254/latest/meta-data/'),
        'https://www.agency.co.th/favicon.ico': redirect('http://[::1]/'),
      },
    );
    const out = await findLogo('www.agency.co.th', net);
    expect(out.found).toBeNull();
    expect(requests.map((r) => r.url)).not.toContain('http://169.254.169.254/latest/meta-data/');
    expect(requests.every((r) => r.address === PUBLIC)).toBe(true);
  });

  it('a redirect to a name that resolves privately is refused too (checked on every hop)', async () => {
    const { net, requests } = fakeNet(
      { 'www.agency.co.th': [PUBLIC], 'internal-cdn.example.com': ['10.20.30.40'] },
      { 'https://www.agency.co.th/': redirect('https://internal-cdn.example.com/') },
    );
    const out = await findLogo('www.agency.co.th', net);
    expect(out).toMatchObject({ found: null, reason: expect.stringContaining('10.20.30.40') });
    expect(requests.map((r) => r.address)).toEqual([PUBLIC]);
  });

  it('at most 3 redirects are followed', async () => {
    const { net, requests } = fakeNet(
      { 'a.example.com': [PUBLIC] },
      {
        'https://a.example.com/': redirect('/1'), 'https://a.example.com/1': redirect('/2'),
        'https://a.example.com/2': redirect('/3'), 'https://a.example.com/3': redirect('/4'),
        'https://a.example.com/4': html('<link rel="icon" href="/i.png">'), 'https://a.example.com/i.png': png,
      },
    );
    const out = await findLogo('a.example.com', net);
    expect(out).toMatchObject({ found: null, reason: expect.stringContaining('more than 3 redirects') });
    expect(requests.map((r) => r.url)).not.toContain('https://a.example.com/4');
  });

  it('three redirects are fine', async () => {
    const { net } = fakeNet(
      { 'a.example.com': [PUBLIC] },
      {
        'https://a.example.com/': redirect('/1'), 'https://a.example.com/1': redirect('/2'),
        'https://a.example.com/2': redirect('/3'), 'https://a.example.com/3': html('<link rel="icon" href="/i.png">'),
        'https://a.example.com/i.png': png,
      },
    );
    expect((await findLogo('a.example.com', net)).found).toMatchObject({ from: 'https://a.example.com/i.png' });
  });

  it('a file over 2 MB, a page that is not an image and a failing icon are passed over for the next', async () => {
    const { net } = fakeNet(
      { 'b.example.com': [PUBLIC] },
      {
        'https://b.example.com/': html(`<link rel="apple-touch-icon" href="/huge.png"><link rel="icon" href="/fake.png" sizes="64x64"><link rel="icon" href="/gone.png" sizes="32x32">`),
        'https://b.example.com/huge.png': { headers: { 'content-type': 'image/png' }, body: PNG, tooBig: true },
        'https://b.example.com/fake.png': { headers: { 'content-type': 'text/html' }, body: Buffer.from('<html>') },
        'https://b.example.com/gone.png': new Error('ECONNRESET'),
        'https://b.example.com/favicon.ico': { headers: { 'content-type': 'image/x-icon' }, body: ICO },
      },
    );
    expect((await findLogo('b.example.com', net)).found).toMatchObject({ from: 'https://b.example.com/favicon.ico', ext: '.ico' });
  });

  it('a page that does not answer: its favicon is still tried', async () => {
    const { net } = fakeNet(
      { 'c.example.com': [PUBLIC] },
      { 'https://c.example.com/': new Error('timed out'), 'https://c.example.com/favicon.ico': png },
    );
    expect((await findLogo('c.example.com', net)).found).toMatchObject({ from: 'https://c.example.com/favicon.ico' });
  });

  it('a Facebook page in the website field is not fetched at all', async () => {
    const { net, requests } = fakeNet({}, {});
    expect(await findLogo('https://facebook.com/agency', net)).toMatchObject({ found: null });
    expect(requests).toEqual([]);
  });
});

describe('the real connection', () => {
  let server: http.Server;
  let port: number;
  const served: string[] = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      served.push(`${req.headers.host} ${req.url} cookie=${req.headers.cookie ?? '-'} auth=${req.headers.authorization ?? '-'}`);
      if (req.url === '/big') { res.writeHead(200, { 'content-type': 'image/png' }); res.end(Buffer.alloc(LOGO_MAX_BYTES + 10)); return; }
      if (req.url === '/slow') { setTimeout(() => res.end('late'), 800).unref(); return; }
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(PNG);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }));

  it('connects to the address given, not to whatever the name resolves to, and sends no cookie or credentials', async () => {
    // "logo.invalid" resolves nowhere: reaching the server proves the connection was pinned
    const res = await realNet.get(new URL(`http://logo.invalid:${port}/logo.png`), '127.0.0.1', { timeoutMs: 2000, maxBytes: LOGO_MAX_BYTES, accept: 'image/*' });
    expect(res.status).toBe(200);
    expect(res.body.equals(PNG)).toBe(true);
    expect(served.at(-1)).toBe(`logo.invalid:${port} /logo.png cookie=- auth=-`);
  });

  it('stops reading past 2 MB', async () => {
    const res = await realNet.get(new URL(`http://logo.invalid:${port}/big`), '127.0.0.1', { timeoutMs: 2000, maxBytes: LOGO_MAX_BYTES, accept: 'image/*' });
    expect(res.tooBig).toBe(true);
    expect(res.body.length).toBeLessThanOrEqual(LOGO_MAX_BYTES);
  });

  it('gives up after its timeout', async () => {
    await expect(realNet.get(new URL(`http://logo.invalid:${port}/slow`), '127.0.0.1', { timeoutMs: 300, maxBytes: LOGO_MAX_BYTES, accept: 'image/*' }))
      .rejects.toThrow(/timed out/);
  });
});

describe('filling an agency\'s logo', () => {
  function db(agencies: { id: string; name?: string; website: string | null; logo: string | null }[]) {
    const rows = agencies.map((a) => ({ name: a.id, ...a }));
    const isEmpty = (v: string | null) => v === null || v === '';
    return {
      rows,
      agency: {
        findUnique: jest.fn(async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const r = rows.find((x) => x.id === where.id);
          // the write is conditional: it says the logo must still be empty
          expect(where.OR).toEqual([{ logo: null }, { logo: '' }]);
          if (!r || !isEmpty(r.logo)) return { count: 0 };
          r.logo = data.logo;
          return { count: 1 };
        }),
        findMany: jest.fn(async ({ where, take }: any) => {
          const after = where.AND.find((w: any) => w.id)?.id.gt;
          return rows.filter((r) => r.website && isEmpty(r.logo) && (!after || r.id > after)).sort((x, y) => x.id.localeCompare(y.id)).slice(0, take);
        }),
        count: jest.fn(async ({ where }: any) => {
          const after = where.AND.find((w: any) => w.id)?.id.gt;
          return rows.filter((r) => r.website && isEmpty(r.logo) && (!after || r.id > after)).length;
        }),
      },
    };
  }
  const storage = () => ({ save: jest.fn(async (_f: unknown, prefix: string) => `https://storage.example/${prefix}/x.png`) });
  const siteNet = (hosts: string[]) => fakeNet(
    Object.fromEntries(hosts.map((h) => [h, [PUBLIC]])),
    Object.fromEntries(hosts.flatMap((h) => [[`https://${h}/`, html('<link rel="icon" href="/i.png">')], [`https://${h}/i.png`, png]])),
  );

  it('stores it as an uploaded logo is stored, into the empty logo, and says so in the history', async () => {
    const d = db([{ id: 'a1', website: 'a1.example.com', logo: null }]);
    const st = storage();
    const audit = { log: jest.fn(async () => undefined) };
    const svc = new AgencyLogoService(d as never, st as never, audit as never);
    svc.net = siteNet(['a1.example.com']).net;
    expect(await svc.fillOne('a1', 'u1')).toEqual({ status: 'found', url: 'https://storage.example/agency-photos/x.png' });
    expect(st.save).toHaveBeenCalledWith({ buffer: PNG, originalname: 'logo.png', mimetype: 'image/png' }, 'agency-photos');
    expect(d.rows[0].logo).toBe('https://storage.example/agency-photos/x.png');
    expect(audit.log).toHaveBeenCalledWith('u1', 'update', 'agency', 'a1', expect.objectContaining({ changes: ['logo'] }));
  });

  it('NEVER replaces a logo someone uploaded - not even one uploaded while the site was being read', async () => {
    const d = db([{ id: 'a1', website: 'a1.example.com', logo: '/uploads/mine.png' }, { id: 'a2', website: 'a2.example.com', logo: null }]);
    const svc = new AgencyLogoService(d as never, storage() as never);
    const { net, requests } = siteNet(['a1.example.com', 'a2.example.com']);
    svc.net = net;
    expect(await svc.fillOne('a1')).toEqual({ status: 'has_logo' });
    expect(requests).toEqual([]);
    // a2: somebody uploads a logo while its site is being read
    (net.get as jest.Mock).mockImplementationOnce(async (url: URL) => { d.rows[1].logo = '/uploads/uploaded-meanwhile.png'; return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<link rel="icon" href="/i.png">'), tooBig: false, url }; });
    expect(await svc.fillOne('a2')).toEqual({ status: 'has_logo' });
    expect(d.rows[1].logo).toBe('/uploads/uploaded-meanwhile.png');
  });

  it('"Fill missing logos": agencies with a website and no logo, two at a time, a batch per request', async () => {
    const ids = Array.from({ length: FILL_BATCH + 3 }, (_, i) => `a${String(i).padStart(2, '0')}`);
    const d = db([
      ...ids.map((id) => ({ id, website: `${id}.example.com`, logo: null })),
      { id: 'b-no-site', website: null, logo: null },
      { id: 'b-has-logo', website: 'b.example.com', logo: '/uploads/b.png' },
    ]);
    const svc = new AgencyLogoService(d as never, storage() as never);
    const { net } = siteNet(ids.map((id) => `${id}.example.com`));
    let open = 0, most = 0;
    const get = net.get;
    net.get = jest.fn(async (...a: Parameters<LogoNet['get']>) => {
      open++; most = Math.max(most, open);
      await new Promise((r) => setTimeout(r, 5));
      try { return await get(...a); } finally { open--; }
    });
    svc.net = net;
    const first = await svc.fillMissing('u1');
    expect(first).toEqual({ checked: FILL_BATCH, found: FILL_BATCH, notFound: 0, left: 3, next: ids[FILL_BATCH - 1] });
    expect(most).toBe(2);
    const second = await svc.fillMissing('u1', first.next!);
    expect(second).toEqual({ checked: 3, found: 3, notFound: 0, left: 0, next: null });
    expect(d.rows.find((r) => r.id === 'b-has-logo')?.logo).toBe('/uploads/b.png');
  });

  it('keeps the order of its answers while running two at a time', async () => {
    expect(await inTurns([3, 1, 2], 2, async (n) => { await new Promise((r) => setTimeout(r, n)); return n * 10; })).toEqual([30, 10, 20]);
  });

  it('never runs at startup or on a schedule', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency-logo.service.ts'), 'utf8');
    expect(src).not.toMatch(/onModuleInit|onApplicationBootstrap|@Cron|@Interval|setInterval/);
  });
});

describe('when it runs', () => {
  const agency = (over: object = {}) => ({ id: 'ag1', website: 'www.agency.co.th', logo: null, ...over });
  const ctl = (after: object) => {
    const logos = { afterWebsiteSaved: jest.fn(), fillMissing: jest.fn(async () => ({ checked: 0 })) };
    const service = { update: jest.fn(async () => after), create: jest.fn(async () => after) };
    return { c: new AgencyController(service as never, {} as never, {} as never, {} as never, logos as never), logos };
  };

  it('after a website is saved on an agency with no logo, in the background', async () => {
    const { c, logos } = ctl(agency());
    await c.update({ id: 'u1' } as never, 'ag1', { website: 'www.agency.co.th' } as never);
    expect(logos.afterWebsiteSaved).toHaveBeenCalledWith('ag1', 'u1');
    // nothing to wait for: the save answers without waiting on the website
    const SRC = (f: string) => readFileSync(join(__dirname, '..', '..', 'src', 'agency', f), 'utf8');
    expect(SRC('agency.controller.ts')).not.toMatch(/await this\.logos/);
    expect(SRC('agency-logo.service.ts')).toMatch(/afterWebsiteSaved\(agencyId: string, userId\?: string\): void \{\s+void this\.fillOne/);
  });

  it('not when the save did not touch the website, or the agency has a logo', async () => {
    const a = ctl(agency());
    await a.c.update({ id: 'u1' } as never, 'ag1', { name: 'New name' } as never);
    expect(a.logos.afterWebsiteSaved).not.toHaveBeenCalled();
    const b = ctl(agency({ logo: '/uploads/x.png' }));
    await b.c.update({ id: 'u1' } as never, 'ag1', { website: 'www.agency.co.th' } as never);
    expect(b.logos.afterWebsiteSaved).not.toHaveBeenCalled();
  });

  it('a new agency with a website', async () => {
    const { c, logos } = ctl(agency());
    await c.create({ id: 'u1' } as never, {} as never);
    expect(logos.afterWebsiteSaved).toHaveBeenCalledWith('ag1', 'u1');
  });

  it('"Fill missing logos" is for management only', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AgencyController.prototype.fillMissingLogos)).toEqual(['manager', 'super_admin', 'admin']);
    const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AgenciesPage.tsx'), 'utf8');
    expect(page).toMatch(/\{seesMaster && \(\s*<Button variant="outlined" size="small" startIcon=\{<ImageSearchIcon \/>\} onClick=\{fillMissingLogos\}/);
    expect(page).toContain("await api.post('/agencies/logos/fill-missing', after ? { after } : {});");
  });
});
