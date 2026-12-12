import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as argon2 from 'argon2';
import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from '../../src/auth/auth.service';
import { AuthController } from '../../src/auth/auth.controller';
import { RolesGuard } from '../../src/auth/guards';
import * as apiRules from '../../src/auth/password.rules';
import * as webRules from '../../../web/src/utils/passwordRules';

/**
 * Changing one's own password from the Profile page (owner, 2026-12-11: "let a user change the
 * password on the profile").
 */

const read = (rel: string) => readFileSync(join(__dirname, '../../..', rel), 'utf8');

describe('the rules for a new password', () => {
  const { newPasswordProblem } = apiRules;

  it('needs 8 to 128 characters', () => {
    expect(newPasswordProblem('old-secret', 'short7!')).toMatch(/at least 8/);
    expect(newPasswordProblem('old-secret', 'x'.repeat(129))).toMatch(/at most 128/);
    expect(newPasswordProblem('old-secret', 'eight888')).toBeNull();
    expect(newPasswordProblem('old-secret', 'x'.repeat(128))).toBeNull();
  });

  it('refuses nothing, spaces only, and the current password', () => {
    expect(newPasswordProblem('old-secret', '')).toMatch(/Type a new password/);
    expect(newPasswordProblem('old-secret', '          ')).toMatch(/Type a new password/);
    expect(newPasswordProblem('old-secret', undefined)).toMatch(/Type a new password/);
    expect(newPasswordProblem('old-secret', 'old-secret')).toMatch(/same as the current/);
  });

  it('every password allowed here can be used to log in (LoginDto asks for 6 or more)', () => {
    expect(apiRules.PASSWORD_MIN).toBeGreaterThanOrEqual(6);
    expect(read('api/src/auth/dto/login.dto.ts')).toMatch(/@MinLength\(6\)/);
  });

  it('the page and the API say the same thing', () => {
    expect(webRules.PASSWORD_MIN).toBe(apiRules.PASSWORD_MIN);
    expect(webRules.PASSWORD_MAX).toBe(apiRules.PASSWORD_MAX);
    const cases: Array<[string, unknown]> = [
      ['a', ''], ['a', '   '], ['a', 'short'], ['a', 'long enough'], ['same-password', 'same-password'],
      ['a', 'x'.repeat(129)], ['a', 42], ['a', undefined],
    ];
    for (const [current, next] of cases) {
      expect(webRules.newPasswordProblem(current, next)).toBe(apiRules.newPasswordProblem(current, next));
    }
  });

  it('the form also wants the current password and the new one typed twice the same', () => {
    const { changePasswordFormProblem } = webRules;
    expect(changePasswordFormProblem('', 'new-password', 'new-password')).toMatch(/current password/);
    expect(changePasswordFormProblem('old', 'new-password', 'new-passw0rd')).toMatch(/not the same/);
    expect(changePasswordFormProblem('old', 'short', 'short')).toMatch(/at least 8/);
    expect(changePasswordFormProblem('old', 'new-password', 'new-password')).toBeNull();
  });
});

describe('AuthService.changePassword', () => {
  const build = async (opts: { active?: boolean; missing?: boolean } = {}) => {
    const stored = { id: 'u1', isActive: opts.active ?? true, passwordHash: await argon2.hash('old-secret') };
    const updates: Array<{ where: unknown; data: { passwordHash: string } }> = [];
    const audits: unknown[][] = [];
    const prisma = {
      user: {
        findUnique: jest.fn(async () => (opts.missing ? null : stored)),
        update: jest.fn(async (args: { where: unknown; data: { passwordHash: string } }) => { updates.push(args); return stored; }),
      },
    };
    const audit = { log: jest.fn(async (...args: unknown[]) => { audits.push(args); }) };
    const svc = new AuthService(prisma as never, {} as never, {} as never, {} as never, audit as never);
    return { svc, prisma, updates, audits };
  };
  const me = { id: 'u1', isImpersonated: false };

  it('saves a new hash that opens with the new password, and not the password itself', async () => {
    const { svc, updates } = await build();
    await expect(svc.changePassword(me, 'old-secret', 'brand-new-secret')).resolves.toEqual({ ok: true });
    expect(updates).toHaveLength(1);
    expect(updates[0].where).toEqual({ id: 'u1' });
    const hash = updates[0].data.passwordHash;
    expect(hash).not.toContain('brand-new-secret');
    expect(await argon2.verify(hash, 'brand-new-secret')).toBe(true);
    expect(await argon2.verify(hash, 'old-secret')).toBe(false);
  });

  it('writes one History line that names the field and never the password', async () => {
    const { svc, audits } = await build();
    await svc.changePassword(me, 'old-secret', 'brand-new-secret');
    await new Promise((r) => setImmediate(r));
    expect(audits).toHaveLength(1);
    const [actor, action, entity, entityId, meta] = audits[0];
    expect([actor, action, entity, entityId]).toEqual(['u1', 'update', 'user', 'u1']);
    expect(meta).toMatchObject({ changes: ['password'] });
    expect(JSON.stringify(audits[0])).not.toMatch(/old-secret|brand-new-secret|argon2/);
  });

  it('a wrong current password is a 400, not a 401, so the page does not sign the person out', async () => {
    const { svc, updates } = await build();
    const p = svc.changePassword(me, 'not-it', 'brand-new-secret');
    await expect(p).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.changePassword(me, 'not-it', 'brand-new-secret')).rejects.toThrow(/current password is not correct/);
    expect(updates).toHaveLength(0);
  });

  it('needs the current password typed', async () => {
    const { svc, prisma } = await build();
    await expect(svc.changePassword(me, '', 'brand-new-secret')).rejects.toThrow(/Type your current password/);
    await expect(svc.changePassword(me, undefined, 'brand-new-secret')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('refuses a new password that breaks the rules, after the current one is checked', async () => {
    const { svc, updates } = await build();
    await expect(svc.changePassword(me, 'old-secret', 'short')).rejects.toThrow(/at least 8/);
    await expect(svc.changePassword(me, 'old-secret', 'old-secret')).rejects.toThrow(/same as the current/);
    // the rules are not a way to learn whether a guessed current password is right
    await expect(svc.changePassword(me, 'guess', 'short')).rejects.toThrow(/current password is not correct/);
    expect(updates).toHaveLength(0);
  });

  it('an administrator viewing the app as somebody else cannot change that person\'s password', async () => {
    const { svc, prisma } = await build();
    await expect(svc.changePassword({ id: 'u1', isImpersonated: true }, 'old-secret', 'brand-new-secret'))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('a switched-off or missing account cannot', async () => {
    for (const opts of [{ active: false }, { missing: true }]) {
      const { svc, updates } = await build(opts);
      await expect(svc.changePassword(me, 'old-secret', 'brand-new-secret')).rejects.toBeInstanceOf(UnauthorizedException);
      expect(updates).toHaveLength(0);
    }
  });
});

describe('POST /auth/change-password', () => {
  const src = read('api/src/auth/auth.controller.ts');
  const route = src.slice(src.indexOf("@Post('change-password')") - 300, src.indexOf('changePassword(@CurrentUser'));

  it('is for the signed-in person (not public), throttled like login, and answers 200', () => {
    expect(route).not.toMatch(/@Public\(\)/);
    expect(route).toMatch(/@Throttle\(\{ default: \{ ttl: 60000, limit: 10 \} \}\)/);
    expect(route).toMatch(/@HttpCode\(200\)/);
    expect(src).toMatch(/changePassword\(@CurrentUser\(\) user: RequestUser, @Body\(\) dto: ChangePasswordDto\)/);
  });

  it('takes the person from the token, never an id from the request', () => {
    expect(src).not.toMatch(/change-password\/:/);
    expect(read('api/src/auth/dto/change-password.dto.ts')).not.toMatch(/userId|email/);
  });

  it('a read-only account may change its own password, and still nothing else', () => {
    const guard = new RolesGuard(new Reflector());
    const ctx = (handler: unknown, method: string) => ({
      getHandler: () => handler,
      getClass: () => AuthController,
      switchToHttp: () => ({ getRequest: () => ({ method, originalUrl: '/api/auth/x', user: { role: 'read_only' } }) }),
    }) as never;
    expect(guard.canActivate(ctx(AuthController.prototype.changePassword, 'POST'))).toBe(true);
    expect(() => guard.canActivate(ctx(AuthController.prototype.switchRole, 'PATCH'))).toThrow(ForbiddenException);
    expect(src.match(/@AllowReadOnly\(\)/g)).toHaveLength(1);
    expect(src).toMatch(/@AllowReadOnly\(\)\s+@Throttle[^\n]*\s+@Post\('change-password'\)/);
  });
});

describe('the Profile page', () => {
  const page = read('web/src/pages/ProfilePage.tsx');
  const card = read('web/src/components/profile/ChangePasswordCard.tsx');

  it('shows the Change password card', () => {
    expect(page).toMatch(/<ChangePasswordCard email=\{me\?\.email\} impersonating=\{!!user\?\.isImpersonated\}/);
  });

  it('sends the current and the new password to the route, and nothing else', () => {
    expect(card).toMatch(/api\.post\('\/auth\/change-password', \{ currentPassword: current, newPassword: next \}\)/);
  });

  it('blocks Save until the form is right, with the same rules as the API', () => {
    expect(card).toMatch(/from '\.\.\/\.\.\/utils\/passwordRules'/);
    expect(card).toMatch(/disabled=\{!!problem \|\| saving\}/);
  });

  it('tells password managers which field is which', () => {
    expect(card).toMatch(/autoComplete="current-password"/);
    expect(card.match(/autoComplete="new-password"/g)).toHaveLength(2);
    expect(card).toMatch(/autoComplete="username"/);
  });

  it('offers no button while viewing the app as somebody else', () => {
    expect(card).toMatch(/\{impersonating \? \(\s*<Alert[^>]*>\s*You are viewing the app as somebody else/);
  });
});
