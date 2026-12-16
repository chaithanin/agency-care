import { NotFoundException } from '@nestjs/common';
import { Storage } from '@google-cloud/storage';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { FILE_GONE, isMissingFile, StorageService } from '../../src/storage/storage.service';
import { CustomerLeadController } from '../../src/customer-lead/customer-lead.controller';
import { photoFailure } from '../../../web/src/utils/photoFailure';

/**
 * A lead's photo whose file is gone answered 500 (production, 2026-12-16; the same since 25 Nov).
 * It was saved on the server's own disk while the private bucket was missing from the settings, and
 * lost at the next restart. It is a 404 with a reason now; a real storage fault is still an error.
 */
const config = (values: Record<string, string>) => ({ get: (k: string, d?: string) => values[k] ?? d }) as never;
const quiet = (s: StorageService) => { (s as any).logger = { log: jest.fn(), warn: jest.fn() }; return s; };
const failure = async (p: Promise<unknown>) => p.then(() => { throw new Error('it did not fail'); }, (e) => e);

describe('a file saved on the server disk', () => {
  let dir: string;
  let storage: StorageService;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'missing-file-')); storage = quiet(new StorageService(config({ UPLOAD_DIR: dir }))); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('is read back while it is there', async () => {
    const { path } = await storage.savePrivate({ buffer: Buffer.from('photo'), originalname: 'a.jpg', mimetype: 'image/jpeg' }, 'lead-evidence');
    expect(path).toMatch(/^local:lead-evidence\//);
    expect((await storage.getPrivate(path)).buffer.toString()).toBe('photo');
  });
  it('is a 404 that says what to do once it is gone, and is written to the log', async () => {
    const e = await failure(storage.getPrivate('local:lead-evidence/1-2.jpg'));
    expect(e).toBeInstanceOf(NotFoundException);
    expect(e.message).toBe(FILE_GONE);
    expect((storage as any).logger.warn).toHaveBeenCalledWith(expect.stringContaining('lead-evidence/1-2.jpg'));
  });
  it('a disk fault is not called a missing file', async () => {
    const e = await failure(storage.getPrivate('local:lead-evidence')); // a folder, not a file
    expect(e).not.toBeInstanceOf(NotFoundException);
  });
});

describe('a file in the private bucket (the real Google library, against a server on this machine)', () => {
  let server: Server;
  let storage: StorageService;
  let reply: { status: number; body: string };
  beforeAll(async () => {
    server = createServer((_req, res) => { res.writeHead(reply.status, { 'Content-Type': 'text/html; charset=UTF-8' }); res.end(reply.body); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    storage = quiet(new StorageService(config({})));
    (storage as any).privateBucket = 'private';
    (storage as any).storage = new Storage({ projectId: 'test', apiEndpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, retryOptions: { autoRetry: false } });
  });
  afterAll(() => new Promise((r) => server.close(r)));

  it('gone: 404 with the reason', async () => {
    reply = { status: 404, body: 'No such object: private/lead-evidence/1-2.jpg' };
    const e = await failure(storage.getPrivate('lead-evidence/1-2.jpg'));
    expect(e).toBeInstanceOf(NotFoundException);
    expect(e.message).toBe(FILE_GONE);
  });
  it.each([
    ['the bucket itself does not exist', 404, 'The specified bucket does not exist.'],
    ['no access to the bucket', 403, 'storage.objects.get access denied'],
    ['Google answers with an error', 500, 'Internal error'],
  ])('%s: still an error', async (_why, status, body) => {
    reply = { status, body };
    expect(await failure(storage.getPrivate('lead-evidence/1-2.jpg'))).not.toBeInstanceOf(NotFoundException);
  });
  it('no bucket in the settings: still an error', async () => {
    expect(await failure(quiet(new StorageService(config({}))).getPrivate('lead-evidence/1-2.jpg'))).not.toBeInstanceOf(NotFoundException);
  });
});

it('isMissingFile reads odd errors without failing', () => {
  for (const e of [undefined, null, 'ENOENT', {}, new Error('x'), { code: 'EACCES' }, { code: '404' }]) expect([e, isMissingFile(e)]).toEqual([e, false]);
});

it('the lead photo route passes the 404 on and sends nothing first', async () => {
  const storage = quiet(new StorageService(config({ UPLOAD_DIR: join(tmpdir(), 'no-such-folder') })));
  const c = Object.create(CustomerLeadController.prototype);
  Object.assign(c, { storage, svc: { getPhotoRecord: async () => ({ path: 'local:lead-evidence/1-2.jpg', type: 'image/jpeg' }) } });
  const res = { setHeader: jest.fn(), send: jest.fn() };
  expect(await failure(c.photoDownload({ user: {} }, 'r1', res))).toBeInstanceOf(NotFoundException);
  expect(res.setHeader).not.toHaveBeenCalled();
  expect(res.send).not.toHaveBeenCalled();
});

describe('what the page says in place of the photo', () => {
  const read = (f: string) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', f), 'utf8');
  it('only a 404 is called gone, and no access is not told to try again', () => {
    expect(photoFailure({ response: { status: 404 } })).toMatchObject({ gone: true, short: 'File not found' });
    expect(photoFailure({ response: { status: 403 } })).toMatchObject({ gone: false, short: 'No access', full: expect.not.stringContaining('try again') });
    for (const e of [{ response: { status: 500 } }, new Error('Network Error'), undefined, null]) {
      expect(photoFailure(e)).toMatchObject({ gone: false, short: 'Not loaded' });
    }
  });
  it('every place that shows a lead photo uses it, and the viewers have room for the sentence', () => {
    expect(read('components/LeadPhotosTab.tsx')).toContain('setFailed(photoFailure(e))');
    expect(read('components/AuthImg.tsx')).toContain('setFailed(photoFailure(e))');
    for (const f of ['components/LeadPhotosTab.tsx', 'components/deal/DealHistory.tsx', 'components/dashboard/NewCustomersDialog.tsx']) expect([f, /<AuthPhoto large /.test(read(f))]).toEqual([f, true]);
  });
});
