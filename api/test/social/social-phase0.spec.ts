import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Reflector } from '@nestjs/core';
import { ForbiddenException } from '@nestjs/common';
import { ROLES_KEY, RolesGuard } from '../../src/auth/guards';
import { META_CONNECT_REFUSAL, SOCIAL_ROLES, SOCIAL_SETTINGS_PAGE, SocialController } from '../../src/social/social.controller';
import { SocialMediaService } from '../../src/social/social-media.service';
import { mediaProblem, sniffMedia } from '../../src/social/social-media.rules';

/**
 * Social Media Management Center phase 0 (owner, 2026-11-27: "Marketing and managers only", one
 * Meta connection, private media). These pin the four fixes the audit found.
 */
const guard = new RolesGuard(new Reflector());
const ctx = (handler: string, user: Record<string, unknown> | undefined, method = 'GET') => ({
  getHandler: () => (SocialController.prototype as any)[handler],
  getClass: () => SocialController,
  switchToHttp: () => ({ getRequest: () => ({ user, method }) }),
}) as any;
const as = (role: string) => ({ id: 'u', role, activeRole: role, additionalRoles: [] });
const handlers = Object.getOwnPropertyNames(SocialController.prototype).filter((n) => n !== 'constructor' && n !== 'base' && n !== 'callbackUri');

describe('who reaches /social', () => {
  it('the whole controller carries the four Marketing roles, and no route widens them', () => {
    expect(Reflect.getMetadata(ROLES_KEY, SocialController)).toEqual([...SOCIAL_ROLES]);
    for (const h of handlers) {
      const own = Reflect.getMetadata(ROLES_KEY, (SocialController.prototype as any)[h]);
      if (h === 'callback') expect(own).toEqual([]);
      else expect(own).toBeUndefined();
    }
  });

  it('reads AND writes: sales, closers, HR and agency users are refused; marketing and managers pass', () => {
    for (const h of ['listAccounts', 'list', 'getPost', 'overview', 'summary', 'create', 'upload', 'mediaFile']) {
      for (const role of ['sales', 'closer', 'hr', 'agency_user', 'staff']) {
        expect(() => guard.canActivate(ctx(h, as(role)))).toThrow(ForbiddenException);
      }
      for (const role of ['marketing', 'manager', 'super_admin', 'admin']) expect(guard.canActivate(ctx(h, as(role)))).toBe(true);
    }
  });

  it('the OAuth callback still lets the platform in with no user at all', () => {
    expect(guard.canActivate(ctx('callback', undefined))).toBe(true);
  });

  it('returns to the page that lists the connections (the old /social/accounts never existed)', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'social', 'social.controller.ts'), 'utf8');
    expect(src).not.toContain('/social/accounts?');
    expect(SOCIAL_SETTINGS_PAGE).toBe('/settings/integrations/social');
    const app = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'App.tsx'), 'utf8');
    expect(app).toContain(`path="${SOCIAL_SETTINGS_PAGE}"`);
  });
});

describe('one Meta connection', () => {
  it('Facebook and Instagram are not connected per account here', async () => {
    const accounts: any = { startConnect: jest.fn(async () => ({ url: 'x' })) };
    const c = new SocialController(accounts, {} as any, {} as any, {} as any, {} as any, {} as any);
    const req: any = { protocol: 'https', get: () => 'x' };
    expect(() => c.connect('facebook', req, as('marketing') as any)).toThrow(META_CONNECT_REFUSAL);
    expect(() => c.connect('instagram', req, as('marketing') as any)).toThrow(/Settings/);
    await c.connect('tiktok', req, as('marketing') as any);
    expect(accounts.startConnect).toHaveBeenCalledTimes(1);
  });
});

describe('media: the private bucket, the type from the bytes', () => {
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom')]);
  const exe = Buffer.from('MZ\x90\x00not an image', 'latin1');

  it('knows images and videos by their first bytes, whatever the name says', () => {
    expect(sniffMedia(jpg)).toMatchObject({ kind: 'image', mime: 'image/jpeg' });
    expect(sniffMedia(png)).toMatchObject({ kind: 'image', mime: 'image/png' });
    expect(sniffMedia(mp4)).toMatchObject({ kind: 'video', mime: 'video/mp4' });
    expect(sniffMedia(Buffer.concat([Buffer.from('RIFF0000'), Buffer.from('WEBP')]))).toMatchObject({ mime: 'image/webp' });
    expect(sniffMedia(exe)).toBeNull();
    expect(sniffMedia(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic')]))).toBeNull();
  });

  it('images up to 20 MB, videos up to 200 MB', () => {
    expect(mediaProblem(20 * 1024 * 1024, sniffMedia(jpg))).toBeNull();
    expect(mediaProblem(20 * 1024 * 1024 + 1, sniffMedia(jpg))).toMatch(/20 MB/);
    expect(mediaProblem(150 * 1024 * 1024, sniffMedia(mp4))).toBeNull();
    expect(mediaProblem(1, null)).toMatch(/Only JPEG/);
  });

  it('saves to the PRIVATE bucket with the sniffed type, never the type the browser claimed', async () => {
    const storage: any = { savePrivate: jest.fn(async () => ({ path: 'social/1.jpg' })), save: jest.fn() };
    const prisma: any = { socialMediaFile: { create: jest.fn(async ({ data }: any) => ({ id: 'm1', ...data })) } };
    const svc = new SocialMediaService(prisma, storage, { log: jest.fn() } as any);
    const out = await svc.upload({ buffer: jpg, size: jpg.length, originalname: 'photo.png', mimetype: 'application/x-msdownload' } as any, 'u1');
    expect(storage.save).not.toHaveBeenCalled();
    expect(storage.savePrivate.mock.calls[0][0].mimetype).toBe('image/jpeg');
    expect(out).toMatchObject({ id: 'm1', url: '/social/media/m1', mime: 'image/jpeg', kind: 'image' });
    await expect(svc.upload({ buffer: exe, size: exe.length, originalname: 'photo.jpg', mimetype: 'image/jpeg' } as any, 'u1')).rejects.toThrow(/Only JPEG/);
  });
});
