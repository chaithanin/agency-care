import {
  BadRequestException,
  Logger,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { auditQuietly } from '../audit/audit-changes';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { LineRichMenuService } from '../line-rich-menu/line-rich-menu.service';
import { decideIdentity, verifyLineIdToken } from './line-identity';
import { ttlSecondsOr } from '../common/token-ttl';
import { featureFlags } from '../common/feature-flags';
import * as argon2 from 'argon2';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { newPasswordProblem } from './password.rules';
import { JwtPayload } from './jwt.strategy';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private config: ConfigService,
    private richMenu: LineRichMenuService,
    // Optional so the specs that build this service by hand keep working (History, 2026-12-01).
    @Optional() private audit?: AuditService,
  ) {}

  /**
   * Linking or unlinking a messaging account, for the History (owner, 2026-12-01). The channel and
   * the person only: never the LINE user id, chat id or phone number itself.
   */
  private messagingAudited(userId: string, employeeId: string, linked: boolean, channel: string) {
    auditQuietly(() => this.audit?.log(userId, linked ? 'create' : 'delete', 'messaging_link', employeeId, {
      name: channel, channel, note: linked ? `linked ${channel}` : `unlinked ${channel}`,
    }));
  }

  async login(email: string, password: string, ip?: string) {
    // อีเมลต้องไม่แคร์ตัวพิมพ์เล็ก/ใหญ่ — เก็บไว้แบบมีตัวใหญ่ (เช่น Joy@) แต่ผู้ใช้พิมพ์ตัวเล็กได้
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: (email ?? '').trim(), mode: 'insensitive' } },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const ok = await argon2.verify(user.passwordHash, password);
    if (!ok) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const tokens = await this.issueTokens({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      activeRole: user.activeRole,
      additionalRoles: user.additionalRoles,
      deptCode: await this.deptCodeOf(user.id),
    });

    await this.prisma.auditLog.create({
      data: { userId: user.id, action: 'login', entity: 'user', entityId: user.id, ip },
    });

    return {
      ...tokens,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        activeRole: user.activeRole,
        additionalRoles: user.additionalRoles,
      },
    };
  }

  /**
   * A session for an account that proved who it is somewhere else (Booking single sign-on).
   * The caller has already checked everything that matters — the ticket, that it was not used before,
   * that the account is on and belongs to the agency in the ticket. This only issues the same tokens
   * `login` does, and writes the same History row, so the account refreshes and expires like any other.
   */
  async startExternalSession(user: { id: string; email: string; name: string; role: UserRole; activeRole: UserRole; additionalRoles: string[] }, ip?: string) {
    const tokens = await this.issueTokens({
      sub: user.id, email: user.email, name: user.name, role: user.role, activeRole: user.activeRole,
      additionalRoles: user.additionalRoles, deptCode: undefined,
    });
    await this.prisma.auditLog.create({ data: { userId: user.id, action: 'login', entity: 'user', entityId: user.id, ip } });
    return {
      ...tokens,
      user: { id: user.id, email: user.email, name: user.name, role: user.role, activeRole: user.activeRole, additionalRoles: user.additionalRoles },
    };
  }

  /**
   * Change one's own password (owner, 2026-12-11), from the Profile page.
   *
   * The current password must be typed and right; the new one must pass password.rules.ts. An
   * administrator viewing the app as somebody else cannot do it: that would change another
   * person's password. Answers 400, never 401, for a wrong current password, so the web does not
   * take it for an expired session and sign the person out.
   *
   * The History gets one line ("password" changed), as when an administrator resets it; never the
   * password or its hash. Sessions already signed in elsewhere stay signed in until their tokens
   * expire: tokens are not stored, so there is nothing to revoke without a new column.
   */
  async changePassword(user: Pick<RequestUser, 'id' | 'isImpersonated'>, currentPassword: unknown, newPassword: unknown) {
    if (user.isImpersonated) {
      throw new ForbiddenException('You are viewing the app as somebody else. Sign in as yourself to change your password.');
    }
    const current = typeof currentPassword === 'string' ? currentPassword : '';
    if (!current) throw new BadRequestException('Type your current password.');
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { id: true, isActive: true, passwordHash: true } });
    if (!row || !row.isActive) throw new UnauthorizedException();
    const ok = await argon2.verify(row.passwordHash, current).catch(() => false);
    if (!ok) throw new BadRequestException('Your current password is not correct.');
    const problem = newPasswordProblem(current, newPassword);
    if (problem) throw new BadRequestException(problem);

    const passwordHash = await argon2.hash(newPassword as string);
    await this.prisma.user.update({ where: { id: row.id }, data: { passwordHash } });
    auditQuietly(() => this.audit?.log(row.id, 'update', 'user', row.id, { changes: ['password'], note: 'changed own password' }));
    return { ok: true };
  }

  async refresh(refreshToken: string) {
    try {
      const payload = await this.jwt.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.get<string>('JWT_REFRESH_SECRET'),
      });
      const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
      if (!user || !user.isActive) throw new UnauthorizedException();
      return this.issueTokens({
        sub: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        activeRole: user.activeRole, // re-fetched from DB
        additionalRoles: user.additionalRoles,
        deptCode: await this.deptCodeOf(user.id),
      });
    } catch {
      throw new UnauthorizedException('Refresh token is invalid or expired');
    }
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        activeRole: true,
        additionalRoles: true,
        photoUrl: true,
        // the department's code: the pages let Marketing staff copy a caption to post by hand (owner, 2027-01-01)
        employee: { select: { id: true, code: true, zone: true, position: true, lineUserId: true, telegramChatId: true, whatsappNumber: true, wecomUserId: true, department: { select: { code: true } } } },
      },
    });
    if (!user) throw new UnauthorizedException();
    // What is switched off, so the web hides it instead of guessing or discovering it by 404
    // (owner, 2026-10-26). `/auth/me` is where this belongs: AuthContext already reads it on boot
    // and after every login, so a flag flipped in a deploy reaches the next page load with no new
    // request and nothing to poll.
    return { ...user, features: featureFlags() };
  }

  async switchRole(userId: string, newRole: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();

    const allowed = [user.role as string, ...user.additionalRoles];
    if (!allowed.includes(newRole)) {
      throw new ForbiddenException('You do not have this role');
    }

    const activeRole = newRole as UserRole;
    await this.prisma.user.update({ where: { id: userId }, data: { activeRole } });

    return this.issueTokens({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      activeRole,
      additionalRoles: user.additionalRoles,
      deptCode: await this.deptCodeOf(user.id),
    });
  }

  async impersonate(adminId: string, targetId: string) {
    const admin = await this.prisma.user.findUnique({ where: { id: adminId } });
    if (!admin || !['admin', 'super_admin'].includes(admin.role)) {
      throw new ForbiddenException('Admin only');
    }
    if (adminId === targetId) {
      throw new ForbiddenException('Cannot impersonate yourself');
    }

    const target = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: {
        id: true, email: true, name: true, role: true,
        activeRole: true, additionalRoles: true, isActive: true,
      },
    });
    if (!target || !target.isActive) throw new NotFoundException('User not found');

    const impersonateToken = await this.jwt.signAsync(
      {
        sub: target.id,
        email: target.email,
        name: target.name,
        role: target.role,
        activeRole: target.activeRole,
        additionalRoles: [],
        isImpersonated: true,
        impersonatorId: admin.id,
        impersonatorName: admin.name,
      } as JwtPayload,
      {
        secret: this.config.get<string>('JWT_ACCESS_SECRET'),
        expiresIn: '2h',
      },
    );

    await this.prisma.auditLog.create({
      data: {
        userId: admin.id,
        action: 'impersonate',
        entity: 'user',
        entityId: target.id,
      },
    });

    return {
      impersonateToken,
      targetName: target.name,
      targetRole: target.role,
    };
  }

  async generateLineLinkToken(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { employee: { select: { id: true, lineUserId: true } } },
    });
    if (!user) throw new UnauthorizedException();
    if (!user.employee) throw new BadRequestException('This user has no employee record; please contact Admin');

    const token = await this.jwt.signAsync(
      { sub: userId, employeeId: user.employee.id, purpose: 'line-link' },
      { secret: this.config.get<string>('JWT_ACCESS_SECRET'), expiresIn: '15m' },
    );

    const liffId = this.config.get<string>('LINE_LIFF_ID', '2010519960-8863VFIr');
    // liff.state ต้องเป็น query string ที่ LIFF จะ append ต่อท้าย Endpoint URL
    // Endpoint: /line-link → LIFF redirects to /line-link?token=JWT
    const state = `?token=${token}`;
    const liffUrl = `https://liff.line.me/${liffId}?liff.state=${encodeURIComponent(state)}`;
    return { token, liffUrl, alreadyLinked: !!user.employee.lineUserId };
  }

  // ── Telegram linking ────────────────────────────────────────────────────────
  async generateTelegramLinkToken(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { employee: { select: { id: true, telegramChatId: true } } },
    });
    if (!user) throw new UnauthorizedException();
    if (!user.employee) throw new BadRequestException('This user has no employee record — contact an admin');

    const token = await this.jwt.signAsync(
      { sub: userId, employeeId: user.employee.id, purpose: 'telegram-link' },
      { secret: this.config.get<string>('JWT_ACCESS_SECRET'), expiresIn: '15m' },
    );
    const botUsername = this.config.get<string>('TELEGRAM_BOT_USERNAME', '');
    // deep link: เปิด Telegram bot แล้วส่ง /start <token> ให้อัตโนมัติ
    const deepLink = botUsername ? `https://t.me/${botUsername}?start=${token}` : '';
    return {
      token,
      deepLink,
      botUsername,
      configured: !!botUsername,
      alreadyLinked: !!user.employee.telegramChatId,
    };
  }

  async unlinkTelegram(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { employee: { select: { id: true } } } });
    if (!user?.employee) throw new BadRequestException('Employee record not found');
    await this.prisma.employee.update({ where: { id: user.employee.id }, data: { telegramChatId: null } });
    this.messagingAudited(userId, user.employee.id, false, 'Telegram');
    return { ok: true };
  }

  // ── WhatsApp linking ────────────────────────────────────────────────────────
  async generateWhatsAppLinkToken(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { employee: { select: { id: true, whatsappNumber: true } } },
    });
    if (!user) throw new UnauthorizedException();
    if (!user.employee) throw new BadRequestException('This user has no employee record — contact an admin');

    const token = await this.jwt.signAsync(
      { sub: userId, employeeId: user.employee.id, purpose: 'whatsapp-link' },
      { secret: this.config.get<string>('JWT_ACCESS_SECRET'), expiresIn: '15m' },
    );
    const businessNumber = (this.config.get<string>('WHATSAPP_BUSINESS_NUMBER', '') || '').replace(/[^0-9]/g, '');
    // click-to-chat: เปิด WhatsApp พร้อมข้อความ "LINK-<token>" ให้กดส่ง
    const deepLink = businessNumber ? `https://wa.me/${businessNumber}?text=${encodeURIComponent(`LINK-${token}`)}` : '';
    return {
      token,
      deepLink,
      businessNumber,
      configured: !!businessNumber && !!this.config.get<string>('WHATSAPP_PHONE_NUMBER_ID'),
      alreadyLinked: !!user.employee.whatsappNumber,
    };
  }

  async unlinkWhatsApp(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { employee: { select: { id: true } } } });
    if (!user?.employee) throw new BadRequestException('Employee record not found');
    await this.prisma.employee.update({ where: { id: user.employee.id }, data: { whatsappNumber: null } });
    this.messagingAudited(userId, user.employee.id, false, 'WhatsApp');
    return { ok: true };
  }

  // ── WeChat Work (WeCom) linking ─────────────────────────────────────────────
  async generateWeComLinkUrl(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { employee: { select: { id: true, wecomUserId: true } } },
    });
    if (!user) throw new UnauthorizedException();
    if (!user.employee) throw new BadRequestException('This user has no employee record — contact an admin');

    const corpId = this.config.get<string>('WECOM_CORP_ID', '');
    const agentId = this.config.get<string>('WECOM_AGENT_ID', '');
    const configured = !!corpId && !!agentId && !!this.config.get<string>('WECOM_CORP_SECRET');

    const state = await this.jwt.signAsync(
      { sub: userId, employeeId: user.employee.id, purpose: 'wecom-link' },
      { secret: this.config.get<string>('JWT_ACCESS_SECRET'), expiresIn: '15m' },
    );
    const appUrl = this.config.get<string>('APP_URL', 'https://agency-care-1027220843311.asia-east2.run.app');
    const redirectUri = `${appUrl.replace(/\/$/, '')}/api/wecom/oauth-callback`;
    const params = new URLSearchParams({
      appid: corpId, redirect_uri: redirectUri, response_type: 'code', scope: 'snsapi_base', state, agentid: agentId,
    });
    const authUrl = configured
      ? `https://open.weixin.qq.com/connect/oauth2/authorize?${params.toString()}#wechat_redirect`
      : '';
    return { authUrl, configured, alreadyLinked: !!user.employee.wecomUserId };
  }

  async unlinkWeCom(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { employee: { select: { id: true } } } });
    if (!user?.employee) throw new BadRequestException('Employee record not found');
    await this.prisma.employee.update({ where: { id: user.employee.id }, data: { wecomUserId: null } });
    this.messagingAudited(userId, user.employee.id, false, 'WeCom');
    return { ok: true };
  }

  /**
   * Link a LINE account to the employee named in the short-lived link token.
   *
   * The LINE user id comes from an ID token LINE itself signed, so a caller cannot bind
   * someone else's LINE account. While older phones may still post only a user id, that path
   * is kept (and logged) unless LINE_LINK_REQUIRE_ID_TOKEN=true.
   */
  async linkLine(token: string, claimedLineUserId?: string, pictureUrl?: string, idToken?: string) {
    let payload: { sub: string; employeeId: string; purpose: string };
    try {
      payload = await this.jwt.verifyAsync(token, {
        secret: this.config.get<string>('JWT_ACCESS_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Token expired or invalid; please try again from the app');
    }
    if (payload.purpose !== 'line-link') throw new UnauthorizedException('Invalid token');

    // who LINE says this is — never simply who the page claimed
    let claims = null;
    if (idToken) {
      const channelId = this.config.get<string>('LINE_LOGIN_CHANNEL_ID') ?? '2010519960';
      const verified = await verifyLineIdToken(idToken, channelId);
      if (verified.error) throw new UnauthorizedException(`LINE could not verify this account: ${verified.error}`);
      claims = verified.claims ?? null;
    }
    const identity = decideIdentity({
      idTokenClaims: claims,
      claimedLineUserId,
      strict: this.config.get<string>('LINE_LINK_REQUIRE_ID_TOKEN') === 'true',
    });
    if (!identity.lineUserId) throw new UnauthorizedException(identity.error ?? 'Could not confirm the LINE account');
    if (identity.source === 'claimed') {
      this.logger.warn('LINE link accepted an unverified user id (old LIFF page) — set LINE_LINK_REQUIRE_ID_TOKEN=true once everyone has re-opened it');
    }
    const lineUserId = identity.lineUserId;
    pictureUrl = pictureUrl ?? claims?.picture;

    // ถ้า lineUserId นี้ถูก link กับ employee คนอื่นอยู่ → unlink ก่อน
    const existing = await this.prisma.employee.findFirst({ where: { lineUserId } });
    if (existing && existing.id !== payload.employeeId) {
      await this.prisma.employee.update({ where: { id: existing.id }, data: { lineUserId: null } });
    }

    await this.prisma.employee.update({
      where: { id: payload.employeeId },
      data: { lineUserId },
    });
    this.messagingAudited(payload.sub, payload.employeeId, true, 'LINE');
    // switch this LINE chat to the staff rich menu straight away (never fails the link)
    await this.richMenu.refreshFor(lineUserId);

    // ดึงรูปโปรไฟล์ LINE มาเป็นรูปโปรไฟล์ในระบบ (ถ้ายังไม่มี หรือเป็นรูปจาก LINE เดิม)
    if (pictureUrl && /^https?:\/\//.test(pictureUrl)) {
      const user = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { photoUrl: true } });
      const cur = user?.photoUrl ?? '';
      // อัปเดตเมื่อยังไม่มีรูป หรือรูปเดิมมาจาก LINE (line-scdn) — ไม่ทับรูปที่ผู้ใช้อัปโหลดเอง
      if (!cur || cur.includes('line-scdn') || cur.includes('line.me')) {
        await this.prisma.user.update({ where: { id: payload.sub }, data: { photoUrl: pictureUrl } });
      }
    }

    return { ok: true, message: 'LINE account linked successfully', photoUrl: pictureUrl ?? null };
  }

  async unlinkLine(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { employee: { select: { id: true } } },
    });
    if (!user?.employee) throw new BadRequestException('Employee record not found');
    const before = await this.prisma.employee.findUnique({ where: { id: user.employee.id }, select: { lineUserId: true } });
    await this.prisma.employee.update({ where: { id: user.employee.id }, data: { lineUserId: null } });
    this.messagingAudited(userId, user.employee.id, false, 'LINE');
    await this.richMenu.refreshFor(before?.lineUserId); // back to the default menu
    return { ok: true };
  }

  /** รหัสแผนกของผู้ใช้ — ใส่ใน token เพื่อให้สิทธิ์ที่เคยผูกกับ role hr/marketing */
  private async deptCodeOf(userId: string): Promise<string | undefined> {
    const emp = await this.prisma.employee.findFirst({
      where: { userId },
      select: { department: { select: { code: true } } },
    }).catch(() => null);
    return emp?.department?.code ?? undefined;
  }

  private async issueTokens(payload: JwtPayload) {
    // Seconds, not the configured string. `expiresIn: number` needs no cast in any version of the
    // jsonwebtoken typings, and a TTL that cannot be parsed falls back to the documented default
    // with a warning instead of throwing inside jsonwebtoken — where it would mean nobody can log
    // in, found by users rather than by a check. See src/common/token-ttl.ts.
    const ttl = (key: string, def: string) => ttlSecondsOr(
      this.config.get<string>(key),
      def,
      (raw, used) => this.logger.warn(
        `${key}="${String(raw)}" is not a duration I can read — using ${used}s (${def}). ` +
        'Use a number of seconds or a value like 15m, 2h, 7d.',
      ),
    );
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.get<string>('JWT_ACCESS_SECRET'),
      expiresIn: ttl('JWT_ACCESS_TTL', '15m'),
    });
    const refreshToken = await this.jwt.signAsync(payload, {
      secret: this.config.get<string>('JWT_REFRESH_SECRET'),
      expiresIn: ttl('JWT_REFRESH_TTL', '7d'),
    });
    return { accessToken, refreshToken };
  }
}
