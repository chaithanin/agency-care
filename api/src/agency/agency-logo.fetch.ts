import * as dns from 'dns';
import * as http from 'http';
import * as https from 'https';
import { isIP } from 'net';

/**
 * An agency's logo, read from its own website (owner, 15 Dec #6).
 *
 * The server fetches a URL somebody typed, so everything here is about not being made to fetch
 * anything else (server-side request forgery):
 *  - http and https only; no user name or password in the URL; no cookies or credentials sent;
 *  - the host is resolved first and refused if ANY address it has is private, loopback, link-local,
 *    carrier-grade NAT, multicast, reserved or a cloud metadata address - and the connection is then
 *    made to the address that was checked (pinned), so a second, different answer cannot slip in;
 *  - every redirect is checked the same way, and at most 3 are followed;
 *  - 5 seconds per request, 2 MB at most, and for the logo itself image types only, checked against
 *    the bytes as well as the header.
 * Where it looks, in order: the page's apple-touch-icon / icon links, its og:image when that looks
 * like a logo, then /favicon.ico.
 */

export const LOGO_TIMEOUT_MS = 5000;
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const LOGO_MAX_REDIRECTS = 3;
/** The most image URLs tried for one agency, after its page. */
export const LOGO_MAX_CANDIDATES = 4;
/** All the requests for one agency together, so a slow site cannot hold a batch up. */
export const LOGO_BUDGET_MS = 15000;

/** What a fetched logo may be. Not SVG: it can carry script, and an uploaded logo cannot be one either. */
export const LOGO_TYPES: Record<string, string> = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif',
  'image/x-icon': '.ico', 'image/vnd.microsoft.icon': '.ico', 'image/ico': '.ico',
};

/**
 * Sites that are not the agency's own: their icon is the site's (Facebook's, LINE's), not the agency's.
 * A website field holding a page there is left alone.
 */
const NOT_OWN_SITE = [
  'facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'line.me', 'lin.ee', 'tiktok.com', 'youtube.com', 'youtu.be',
  'linkedin.com', 'twitter.com', 'x.com', 'wa.me', 'whatsapp.com', 'google.com', 'goo.gl', 'maps.app.goo.gl', 'linktr.ee',
];

export class LogoRefused extends Error {
  constructor(public readonly reason: string) { super(reason); }
}

// ── addresses ─────────────────────────────────────────────────────────────────

const v4 = (ip: string) => ip.split('.').map(Number);
const inV4 = (ip: string, base: string, bits: number) => {
  const a = v4(ip), b = v4(base);
  const n = (x: number[]) => ((x[0] << 24) >>> 0) + (x[1] << 16) + (x[2] << 8) + x[3];
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((n(a) & mask) >>> 0) === ((n(b) & mask) >>> 0);
};
const PRIVATE_V4: [string, number][] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

/** Expands an IPv6 address to its eight 16-bit groups. */
function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase().split('%')[0];
  // a trailing dotted IPv4 (::ffff:1.2.3.4) becomes two groups
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const p = v4(dotted[1]);
    s = s.slice(0, -dotted[1].length) + `${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  if (tail === undefined && h.length !== 8) return null;
  const groups = [...h, ...Array(8 - h.length - t.length).fill('0'), ...t].map((g) => parseInt(g || '0', 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}

/** May the server connect to this address? Every private, local, reserved or metadata range is refused. */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return !PRIVATE_V4.some(([base, bits]) => inV4(ip, base, bits)) && ip !== '255.255.255.255';
  if (kind !== 6) return false;
  const g = v6Groups(ip);
  if (!g) return false;
  const embeddedV4 = () => `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
  if (g.every((x) => x === 0)) return false;                                   // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return false;         // ::1
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return isPublicAddress(embeddedV4()); // v4-mapped / -compatible
  if (g[0] === 0x64 && g[1] === 0xff9b) return isPublicAddress(embeddedV4()); // NAT64
  if ((g[0] & 0xfe00) === 0xfc00) return false;                                // fc00::/7 unique local (fd00:ec2::254 metadata)
  if ((g[0] & 0xffc0) === 0xfe80) return false;                                // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return false;                                // fec0::/10 site-local
  if ((g[0] & 0xff00) === 0xff00) return false;                                // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false;                        // documentation
  if (g[0] === 0x2002) return isPublicAddress(`${g[1] >> 8}.${g[1] & 0xff}.${g[2] >> 8}.${g[2] & 0xff}`); // 6to4
  return true;
}

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|localdomain|home|lan|intranet)$/i;

// ── URLs ──────────────────────────────────────────────────────────────────────

/** The website as typed, as a URL to fetch: "www.x.co.th" is https://www.x.co.th/. Null when it is not one. */
export function websiteUrl(raw: string | null | undefined): URL | null {
  const s = String(raw ?? '').trim();
  if (!s || /\s/.test(s)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

export function isOwnSite(u: URL): boolean {
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  return !NOT_OWN_SITE.some((d) => h === d || h.endsWith(`.${d}`));
}

/** The URL itself, before any address is looked up: scheme, credentials, names that are local by definition. */
export function checkUrl(u: URL): void {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new LogoRefused(`not http or https (${u.protocol})`);
  if (u.username || u.password) throw new LogoRefused('a user name or password in the address');
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) throw new LogoRefused('no host');
  if (isIP(host)) { if (!isPublicAddress(host)) throw new LogoRefused(`a private address (${host})`); return; }
  if (LOCAL_NAMES.test(host) || !host.includes('.')) throw new LogoRefused(`a local name (${host})`);
  if (/^metadata(\.|$)/i.test(host)) throw new LogoRefused(`a metadata name (${host})`);
}

// ── the page ──────────────────────────────────────────────────────────────────

const ATTR = /([a-zA-Z_:][-\w:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const body = tag.replace(/^<\w+/, '').replace(/\/?>$/, '');
  for (const m of body.matchAll(ATTR)) out[m[1].toLowerCase()] = (m[2] ?? m[3] ?? m[4] ?? '').replace(/&amp;/g, '&').trim();
  return out;
}
const sizeOf = (sizes: string | undefined) =>
  Math.max(0, ...String(sizes ?? '').split(/\s+/).map((s) => Number(s.toLowerCase().split('x')[0]) || 0));

/**
 * Where the logo may be, best first: apple-touch-icon, then icon links (largest first), then og:image
 * when its address says logo, then /favicon.ico. Relative links are read against the page's own
 * address (after its redirects).
 */
export function logoCandidates(html: string, pageUrl: URL): string[] {
  const touch: { href: string; size: number }[] = [];
  const icons: { href: string; size: number }[] = [];
  let og: string | null = null;
  const head = html.slice(0, 512 * 1024);
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const rel = (a.rel ?? '').toLowerCase().split(/\s+/);
    if (!a.href) continue;
    if (rel.some((r) => r.startsWith('apple-touch-icon'))) touch.push({ href: a.href, size: sizeOf(a.sizes) || 180 });
    else if (rel.includes('icon')) icons.push({ href: a.href, size: sizeOf(a.sizes) });
  }
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property ?? a.name ?? '').toLowerCase();
    if ((key === 'og:image' || key === 'og:logo') && a.content && !og && (key === 'og:logo' || /logo/i.test(a.content))) og = a.content;
  }
  const bySize = (x: { size: number }, y: { size: number }) => y.size - x.size;
  const out: string[] = [];
  for (const href of [...touch.sort(bySize), ...icons.sort(bySize)].map((x) => x.href).concat(og ? [og] : []).concat('/favicon.ico')) {
    if (/^data:/i.test(href)) continue;
    try {
      const u = new URL(href, pageUrl);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !out.includes(u.href)) out.push(u.href);
    } catch { /* not an address */ }
  }
  return out;
}

/** Is this what its header says - an image of an allowed type - judging by its first bytes? */
export function imageKind(body: Buffer, contentType: string | undefined): string | null {
  const type = String(contentType ?? '').split(';')[0].trim().toLowerCase();
  const ext = LOGO_TYPES[type];
  if (!ext || body.length < 4) return null;
  const b = body;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const gif = b.subarray(0, 4).toString('latin1') === 'GIF8';
  const webp = b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
  const ico = b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0;
  // an .ico that is really a PNG is common, and fine; a type that matches no picture is not
  return png || jpg || gif || webp || ico ? ext : null;
}

// ── fetching ──────────────────────────────────────────────────────────────────

export interface RawResponse { status: number; headers: Record<string, string | undefined>; body: Buffer; tooBig: boolean }

/** The network, kept apart so it can be replaced in tests. */
export interface LogoNet {
  /** Every address the name has. */
  resolve(host: string): Promise<string[]>;
  /** One GET of `url`, connected to `address` (already checked), following no redirect. */
  get(url: URL, address: string, opts: { timeoutMs: number; maxBytes: number; accept: string }): Promise<RawResponse>;
}

export const realNet: LogoNet = {
  async resolve(host) {
    const found = await dns.promises.lookup(host, { all: true, verbatim: true });
    return found.map((f) => f.address);
  },
  get(url, address, { timeoutMs, maxBytes, accept }) {
    return new Promise<RawResponse>((resolve, reject) => {
      const lib = url.protocol === 'https:' ? https : http;
      const family = isIP(address);
      const req = lib.request(url, {
        method: 'GET',
        agent: false,                                  // a fresh connection: nothing kept or shared
        // the connection goes to the address that was checked, whatever the name resolves to now
        lookup: ((_h: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) =>
          (opts?.all ? cb(null, [{ address, family }]) : cb(null, address, family))) as never,
        headers: { 'User-Agent': 'AgencyCare-LogoFetcher/1.0', Accept: accept, 'Accept-Encoding': 'identity' },
        timeout: timeoutMs,
      }, (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let tooBig = Number(res.headers['content-length'] ?? 0) > maxBytes;
        if (tooBig) { res.destroy(); }
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) { tooBig = true; res.destroy(); return; }
          chunks.push(c);
        });
        const done = () => {
          clearTimeout(timer);
          resolve({ status: res.statusCode ?? 0, headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])), body: Buffer.concat(chunks), tooBig });
        };
        res.on('end', done);
        res.on('close', done);
        res.on('error', (e) => { if (tooBig) done(); else reject(e); });
      });
      const timer = setTimeout(() => req.destroy(new Error('timed out')), timeoutMs);
      req.on('timeout', () => req.destroy(new Error('timed out')));
      req.on('error', (e) => { clearTimeout(timer); reject(e); });
      req.end();
    });
  },
};

/** Checks the address, then fetches; on a redirect, checks the next address the same way. */
export async function safeGet(
  net: LogoNet, start: URL, accept: string, deadline = Date.now() + LOGO_BUDGET_MS, maxBytes = LOGO_MAX_BYTES,
): Promise<{ url: URL; res: RawResponse }> {
  let url = start;
  for (let hop = 0; ; hop++) {
    checkUrl(url);
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('out of time');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(host) ? [host] : await net.resolve(host).catch(() => [] as string[]);
    if (!addresses.length) throw new LogoRefused(`${host} does not resolve`);
    const bad = addresses.find((a) => !isPublicAddress(a));
    if (bad) throw new LogoRefused(`${host} resolves to a private address (${bad})`);
    const res = await net.get(url, addresses[0], { timeoutMs: Math.min(LOGO_TIMEOUT_MS, left), maxBytes, accept });
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      if (hop >= LOGO_MAX_REDIRECTS) throw new LogoRefused(`more than ${LOGO_MAX_REDIRECTS} redirects`);
      url = new URL(res.headers.location, url);
      continue;
    }
    return { url, res };
  }
}

export type LogoFound = { buffer: Buffer; mimetype: string; ext: string; from: string };
export type LogoOutcome = { found: LogoFound } | { found: null; reason: string };

/** The agency's logo from its website, or why there is none. Never throws. */
export async function findLogo(website: string | null | undefined, net: LogoNet = realNet, budgetMs = LOGO_BUDGET_MS): Promise<LogoOutcome> {
  const deadline = Date.now() + budgetMs;
  const site = websiteUrl(website);
  if (!site) return { found: null, reason: 'no usable website address' };
  if (!isOwnSite(site)) return { found: null, reason: `${site.hostname} is not the agency's own site` };
  let candidates: string[];
  try {
    const { url, res } = await safeGet(net, site, 'text/html,application/xhtml+xml', deadline);
    const type = String(res.headers['content-type'] ?? '');
    candidates = res.status >= 200 && res.status < 300 && /html/i.test(type)
      ? logoCandidates(res.body.toString('utf8'), url)
      : [new URL('/favicon.ico', url).href];
  } catch (e) {
    if (e instanceof LogoRefused) return { found: null, reason: `refused: ${e.reason}` };
    // the page did not answer; its favicon may still
    candidates = [new URL('/favicon.ico', site).href];
  }
  let last = 'no logo on the site';
  for (const href of candidates.slice(0, LOGO_MAX_CANDIDATES)) {
    try {
      if (Date.now() >= deadline) { last = 'the site took too long'; break; }
      const { url, res } = await safeGet(net, new URL(href), 'image/*', deadline);
      if (res.tooBig) { last = `${url.href} is over 2 MB`; continue; }
      if (res.status < 200 || res.status >= 300) { last = `${url.href} answered ${res.status}`; continue; }
      const ext = imageKind(res.body, res.headers['content-type']);
      if (!ext) { last = `${url.href} is not an allowed image`; continue; }
      const mimetype = String(res.headers['content-type']).split(';')[0].trim().toLowerCase();
      return { found: { buffer: res.body, mimetype, ext, from: url.href } };
    } catch (e) {
      last = e instanceof LogoRefused ? `refused: ${e.reason}` : `${href}: ${(e as Error).message}`;
    }
  }
  return { found: null, reason: last };
}
