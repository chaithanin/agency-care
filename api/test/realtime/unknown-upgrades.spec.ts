import { readFileSync } from 'fs';
import { createServer, Server as HttpServer } from 'http';
import { AddressInfo, connect } from 'net';
import { join } from 'path';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { answerUnknownUpgrades, SOCKET_PATH } from '../../src/realtime/unknown-upgrades';

/**
 * 2026-12-16: an outside scanner opened a WebSocket on `/ocpp/`, the server closed it without a word,
 * and Cloud Run stopped sending requests to the only instance for three minutes.
 */
type Answer = { first: string; ms: number };

const ask = (port: number, path: string, headers: string[] = []): Promise<Answer> =>
  new Promise((done) => {
    const began = Date.now();
    let got = '';
    const s = connect(port, '127.0.0.1', () =>
      s.write([`GET ${path} HTTP/1.1`, 'Host: x', 'Connection: Upgrade', 'Upgrade: websocket', 'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', ...headers, '', ''].join('\r\n')));
    s.on('data', (d) => { got += d; if (got.includes(' 101 ')) s.destroy(); });
    s.on('error', () => undefined);
    s.on('close', () => done({ first: got.split('\r\n')[0], ms: Date.now() - began }));
  });

/** The same adapter and options as the app's gateway, on a plain server. */
const start = async (withFix: boolean) => {
  const http: HttpServer = createServer((_q, r) => { r.writeHead(200); r.end('ok'); });
  if (withFix) answerUnknownUpgrades(http);
  const adapter = new IoAdapter(http);
  const io = adapter.createIOServer(0, { cors: { origin: true }, transports: ['websocket'] });
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', () => ok()));
  return { port: (http.address() as AddressInfo).port, stop: () => new Promise<void>((ok) => { io.close(() => ok()); }) };
};

describe('a WebSocket request on a path nobody serves', () => {
  let app: Awaited<ReturnType<typeof start>>;
  beforeAll(async () => { app = await start(true); });
  afterAll(() => app.stop());

  it.each(['/ocpp/', '/', '/ws', '/raw', '/api/health', '/socket.iox', '/ocpp/?x=/socket.io/'])('%s is answered 404, at once', async (path) => {
    const a = await ask(app.port, path);
    expect(a.first).toBe('HTTP/1.1 404 Not Found');
    expect(a.ms).toBeLessThan(800); // the silent close came after a second
  });
  it('live updates still connect', async () => {
    expect((await ask(app.port, `${SOCKET_PATH}?EIO=4&transport=websocket`)).first).toBe('HTTP/1.1 101 Switching Protocols');
  });
  it('a bad request on the live-update path is answered too', async () => {
    expect((await ask(app.port, `${SOCKET_PATH}?EIO=4&transport=polling`)).first).toBe('HTTP/1.1 400 Bad Request');
  });
  it('a caller who hangs up first does no harm', async () => {
    for (let i = 0; i < 20; i++) {
      const s = connect(app.port, '127.0.0.1', () => { s.write('GET /ocpp/ HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'); s.resetAndDestroy(); });
      s.on('error', () => undefined);
    }
    await new Promise((ok) => setTimeout(ok, 100));
    expect((await ask(app.port, '/ocpp/')).first).toBe('HTTP/1.1 404 Not Found');
  });
});

describe('why it is needed', () => {
  it('the socket library alone closes it after a second, with no answer', async () => {
    const app = await start(false);
    const a = await ask(app.port, '/ocpp/');
    await app.stop();
    expect(a.first).toBe('');
    expect(a.ms).toBeGreaterThanOrEqual(900);
  });
  it('main.ts sets it before the server starts to listen', () => {
    const main = readFileSync(join(__dirname, '..', '..', 'src', 'main.ts'), 'utf8');
    const set = main.indexOf('answerUnknownUpgrades(app.getHttpServer());');
    expect(set).toBeGreaterThan(0);
    expect(main.indexOf('await app.listen(')).toBeGreaterThan(set);
  });
});
