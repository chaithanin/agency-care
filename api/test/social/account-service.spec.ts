import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SocialAccountService } from '../../src/social/social-account.service';
import { encryptToken } from '../../src/social/token-crypto';

const providers = () => ({ modeOf: jest.fn().mockReturnValue('mock'), get: jest.fn() } as any);
const audit = () => ({ log: jest.fn().mockResolvedValue(undefined) } as any);
const realtime = () => ({ emitChange: jest.fn() } as any);

describe('SocialAccountService — token safety', () => {
  it('buildAuth decrypts the stored token just-in-time', async () => {
    const prisma = { socialAccount: { findUnique: jest.fn().mockResolvedValue({ platform: 'facebook', accountRef: 'a1', tokenCipher: encryptToken('the-secret'), refreshCipher: null, meta: {} }) } } as any;
    const svc = new SocialAccountService(prisma, providers(), audit(), realtime());
    const built = await svc.buildAuth('acc1');
    expect(built?.platform).toBe('facebook');
    expect(built?.auth.accessToken).toBe('the-secret');
  });

  it('buildAuth returns null when the account has no token (disconnected)', async () => {
    const prisma = { socialAccount: { findUnique: jest.fn().mockResolvedValue({ platform: 'x', accountRef: 'a', tokenCipher: null }) } } as any;
    const svc = new SocialAccountService(prisma, providers(), audit(), realtime());
    expect(await svc.buildAuth('x')).toBeNull();
  });

  it('list never selects token columns', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { socialAccount: { findMany } } as any;
    const svc = new SocialAccountService(prisma, providers(), audit(), realtime());
    await svc.list();
    const select = findMany.mock.calls[0][0].select;
    expect(select.tokenCipher).toBeUndefined();
    expect(select.refreshCipher).toBeUndefined();
    expect(select.accountName).toBe(true);
  });

  it('disconnect clears the stored tokens', async () => {
    const update = jest.fn().mockResolvedValue({});
    const prisma = { socialAccount: { findUnique: jest.fn().mockResolvedValue({ id: 'a1', platform: 'facebook', connectionType: 'oauth' }), update } } as any;
    const svc = new SocialAccountService(prisma, providers(), audit(), realtime());
    await svc.disconnect('a1', 'u1');
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'disconnected', tokenCipher: null, refreshCipher: null }) }));
  });

  it('never disconnects or tests a Social Center account (security review, 2026-11-27)', async () => {
    for (const connectionType of ['manual', 'meta']) {
      const update = jest.fn();
      const prisma = { socialAccount: { findUnique: jest.fn().mockResolvedValue({ id: 'a1', platform: 'facebook', connectionType }), update } } as any;
      const svc = new SocialAccountService(prisma, providers(), audit(), realtime());
      await expect(svc.disconnect('a1', 'u1')).rejects.toThrow(/not found/);
      await expect(svc.testConnection('a1')).rejects.toThrow(/not found/);
      expect(update).not.toHaveBeenCalled();
    }
  });
});

describe('SocialAccountService — OAuth state (CSRF) validation', () => {
  it('rejects an unknown state', async () => {
    const prisma = { socialOauthState: { findUnique: jest.fn().mockResolvedValue(null) } } as any;
    const svc = new SocialAccountService(prisma, providers(), audit(), realtime());
    await expect(svc.completeCallback('facebook', 'code', 'bad-state', 'https://cb')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an expired state', async () => {
    const prisma = { socialOauthState: { findUnique: jest.fn().mockResolvedValue({ state: 's', platform: 'facebook', expiresAt: new Date(Date.now() - 1000) }), delete: jest.fn() } } as any;
    const svc = new SocialAccountService(prisma, providers(), audit(), realtime());
    await expect(svc.completeCallback('facebook', 'code', 's', 'https://cb')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a platform mismatch on the state', async () => {
    const prisma = { socialOauthState: { findUnique: jest.fn().mockResolvedValue({ state: 's', platform: 'x', expiresAt: new Date(Date.now() + 60000) }), delete: jest.fn() } } as any;
    const svc = new SocialAccountService(prisma, providers(), audit(), realtime());
    await expect(svc.completeCallback('facebook', 'code', 's', 'https://cb')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an unknown platform outright', async () => {
    const svc = new SocialAccountService({} as any, providers(), audit(), realtime());
    await expect(svc.startConnect('myspace', 'u1', 'https://cb')).rejects.toBeInstanceOf(BadRequestException);
  });
});
