import { BadRequestException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { LineService } from '../notification/line.service';
import { decryptWithKey, encryptWithKey, isKeyConfigured } from '../social/token-crypto';
import {
  LineAccountInput, LineSection, MAIN_LINE_SECTION, SECTION_LABEL, cleanLineAccount, isMainLine, lineAccountIdOf, lineAccountKey, lineRefusal,
  mainWebhookAddress, profileIsFresh, profilePath, webhookAddressOf,
} from './line-account.rules';

const API = 'https://api.line.me';
type Row = NonNullable<Awaited<ReturnType<PrismaService['lineAccount']['findUnique']>>>;
export interface LineName { displayName: string | null; pictureUrl: string | null }
/** A connected account as the Inbox needs it. `ready`: its secret and token are both saved. */
export interface InboxLineAccount { id: string; accountId: string; name: string; section: LineSection; building: string | null; enabled: boolean; ready: boolean }

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * LINE official accounts other than the main one (owner, 2026-12-10). An administrator types each
 * account's channel secret and access token on Settings, LINE accounts; they are encrypted with
 * INTEGRATION_TOKEN_KEY, the key the Meta and Zoho tokens use, and never sent back to a browser, written
 * to a log or put in the audit log. Nothing is seeded: an account exists only when somebody adds it.
 *
 * The only things these accounts do at LINE are what the Inbox asks for: read who wrote, read a
 * group's name, fetch a file, and push a colleague's answer. No bot, no rich menu, no broadcast.
 */
@Injectable()
export class LineAccountService {
  /** The main account's name and bot id, read from LINE at most once an hour. */
  private main: { name: string | null; userId: string | null; at: number } | null = null;
  /** One question to LINE at a time for the same name, however many messages arrive together. */
  private readonly asking = new Map<string, Promise<LineName | null>>();

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, @Optional() private readonly line?: LineService) {}

  private get key() { return process.env.INTEGRATION_TOKEN_KEY; }

  configuration() {
    const missing = isKeyConfigured(this.key) ? [] : ['INTEGRATION_TOKEN_KEY (secret agency-integration-token-key)'];
    return { configured: !missing.length, missing };
  }

  private open(cipher: string | null): string | null {
    if (!cipher || !isKeyConfigured(this.key)) return null;
    try { return decryptWithKey(this.key, cipher); } catch { return null; }
  }

  /** One question to LINE; it only reads. The token travels in the header only. Messages go out through LineService. */
  private async call(token: string, path: string): Promise<{ ok: boolean; status: number; json: Record<string, unknown> | null; text: string }> {
    const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
    const raw = await res.text().catch(() => '');
    let json: Record<string, unknown> | null = null;
    try { json = raw ? (JSON.parse(raw) as Record<string, unknown>) : null; } catch { json = null; }
    return { ok: res.ok, status: res.status, json, text: raw };
  }

  // ─── what the Inbox and the webhook use ───────────────────────────────────────────────────

  async forInbox(): Promise<InboxLineAccount[]> {
    const rows = await this.prisma.lineAccount.findMany({ orderBy: [{ name: 'asc' }] }).catch(() => [] as Row[]);
    return rows.map((r) => ({
      id: r.id, accountId: lineAccountKey(r.id), name: r.name, section: r.section as LineSection, building: r.building, enabled: r.enabled,
      ready: !!r.secretCipher && !!r.tokenCipher,
    }));
  }

  /** What the webhook needs to trust a request. The secret is opened here and nowhere else. */
  async forWebhook(id: string): Promise<{ id: string; accountId: string; secret: string | null; botUserId: string | null; enabled: boolean } | null> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
    const row = await this.prisma.lineAccount.findUnique({ where: { id } }).catch(() => null);
    return row && { id: row.id, accountId: lineAccountKey(row.id), secret: this.open(row.secretCipher), botUserId: row.botUserId, enabled: row.enabled };
  }

  /**
   * A signed webhook arrived: the page shows when, so the administrator knows the URL and secret are
   * right. Written at most once a minute, and it is not a change to the settings, so `updatedAt` stays.
   */
  async heard(id: string, destination: unknown, now = new Date()): Promise<void> {
    const row = await this.prisma.lineAccount.findUnique({ where: { id }, select: { lastEventAt: true, botUserId: true, updatedAt: true } });
    if (!row) return;
    const bot = !row.botUserId && typeof destination === 'string' && /^U[0-9a-f]{32}$/.test(destination) ? destination : null;
    if (!bot && row.lastEventAt && now.getTime() - row.lastEventAt.getTime() < 60_000) return;
    await this.prisma.lineAccount.update({ where: { id }, data: { lastEventAt: now, updatedAt: row.updatedAt, ...(bot ? { botUserId: bot } : {}) } });
  }

  /** The token to call LINE with for a chat's account. Null when it is switched off or not saved. */
  async tokenFor(accountId: string): Promise<string | null> {
    if (isMainLine(accountId)) return this.line?.enabled ? this.line.token : null;
    const id = lineAccountIdOf(accountId);
    const row = id ? await this.prisma.lineAccount.findUnique({ where: { id }, select: { enabled: true, tokenCipher: true } }).catch(() => null) : null;
    return row?.enabled ? this.open(row.tokenCipher) : null;
  }

  /**
   * A colleague's answer, from a connected account. Null when LINE took it; otherwise why not. Sent by
   * LineService, where every LINE message goes out, so the LINE master switch stops these too.
   */
  async pushText(accountId: string, to: string, message: string): Promise<string | null> {
    const id = lineAccountIdOf(accountId);
    const row = id ? await this.prisma.lineAccount.findUnique({ where: { id }, select: { enabled: true, tokenCipher: true } }) : null;
    if (!row) return 'This LINE account is no longer connected';
    if (!row.enabled) return 'This LINE account is switched off in Settings, LINE accounts';
    const token = this.open(row.tokenCipher);
    if (!token) return 'The channel access token of this LINE account is not saved, or cannot be read';
    if (!this.line) return 'LINE is not available on the server';
    if (await this.line.pushTextWithToken(token, to, message)) return null;
    return this.line.takeLastError(to) ?? 'no reason given';
  }

  /**
   * What LINE calls somebody (or, for `kind: 'group'` without a member, the group itself), kept a week
   * per account. A refusal (they left, or were never a friend) is kept a day, so the next message does
   * not ask again; a slow or failing LINE is not written down at all.
   */
  async name(accountId: string, chat: { kind: 'user' | 'group' | 'room'; id: string }, userId: string | null): Promise<LineName | null> {
    const subject = userId ?? chat.id;
    const key = `${accountId}\n${subject}`;
    const busy = this.asking.get(key);
    if (busy) return busy;
    const p = this.ask(accountId, chat, userId, subject).finally(() => this.asking.delete(key));
    this.asking.set(key, p);
    return p;
  }

  private async ask(accountId: string, chat: { kind: 'user' | 'group' | 'room'; id: string }, userId: string | null, subject: string): Promise<LineName | null> {
    const now = new Date();
    const where = { accountId_userId: { accountId, userId: subject } };
    const kept = await this.prisma.lineProfile.findUnique({ where }).catch(() => null);
    if (kept && profileIsFresh(kept, now)) return { displayName: kept.displayName, pictureUrl: kept.pictureUrl };
    if (!userId && chat.kind !== 'group') return null; // a chat room has no name at LINE
    const token = await this.tokenFor(accountId);
    if (!token) return kept && { displayName: kept.displayName, pictureUrl: kept.pictureUrl };
    const r = await this.call(token, userId ? profilePath(chat, userId) : `/v2/bot/group/${encodeURIComponent(chat.id)}/summary`).catch(() => null);
    if (!r || r.status === 429 || r.status >= 500) return kept && { displayName: kept.displayName, pictureUrl: kept.pictureUrl };
    const got: LineName = r.ok
      ? { displayName: text(r.json?.[userId ? 'displayName' : 'groupName']), pictureUrl: text(r.json?.pictureUrl) }
      : { displayName: kept?.displayName ?? null, pictureUrl: kept?.pictureUrl ?? null };
    const row = { ...got, fetchedAt: now };
    await this.prisma.lineProfile.upsert({ where, create: { accountId, userId: subject, ...row }, update: row }).catch(() => undefined);
    return got;
  }

  /** The main account's name and bot id, for its tab and the settings page. */
  async mainBot(): Promise<{ name: string | null; userId: string | null }> {
    const fresh = this.main && Date.now() - this.main.at < (this.main.name ? 3_600_000 : 600_000);
    if (!fresh) {
      const info = this.line?.enabled
        ? await Promise.race([this.line.getBotInfo().catch(() => null), new Promise<null>((done) => { setTimeout(() => done(null), 3000).unref(); })])
        : null;
      this.main = { name: text(info?.displayName), userId: text(info?.userId), at: Date.now() };
    }
    return { name: this.main!.name, userId: this.main!.userId };
  }

  /** The main account's name as last read, without waiting for LINE: a list of chats is not held up for it. */
  mainName(): string | null {
    if (!this.main || Date.now() - this.main.at >= 3_600_000) void this.mainBot().catch(() => undefined);
    return this.main?.name ?? null;
  }

  // ─── the settings page ────────────────────────────────────────────────────────────────────

  async overview() {
    const [rows, chats, main] = await Promise.all([
      this.prisma.lineAccount.findMany({ orderBy: [{ section: 'asc' }, { name: 'asc' }] }),
      this.prisma.inboxConversation.groupBy({ by: ['accountId'], where: { channel: 'line', accountId: { startsWith: 'line' } }, _count: { _all: true } }),
      this.mainBot(),
    ]);
    const userIds = [...new Set(rows.flatMap((r) => [r.createdById, r.updatedById]).filter((x): x is string => !!x))];
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, employee: { select: { name: true } } } }) : [];
    const who = new Map(users.map((u) => [u.id, u.employee?.name ?? u.name]));
    const count = new Map(chats.map((c) => [c.accountId, c._count._all]));
    return {
      ...this.configuration(),
      main: {
        name: main.name, botUserId: main.userId, section: MAIN_LINE_SECTION, tokenSet: !!this.line?.enabled, secretSet: !!(process.env.LINE_CHANNEL_SECRET ?? '').trim(),
        webhookUrl: mainWebhookAddress(), chats: count.get('line') ?? 0,
      },
      accounts: rows.map((r) => this.shown(r, count.get(lineAccountKey(r.id)) ?? 0, who)),
    };
  }

  /** An account as the page sees it: whether a secret and a token are saved, never what they are. */
  private shown(r: Row, chats: number, who: Map<string, string>) {
    return {
      id: r.id, name: r.name, section: r.section, building: r.building, channelId: r.channelId,
      botUserId: r.botUserId, botName: r.botName, basicId: r.basicId, pictureUrl: r.pictureUrl, enabled: r.enabled,
      secretSet: !!r.secretCipher, tokenSet: !!r.tokenCipher,
      lastCheckedAt: r.lastCheckedAt, lastCheckOk: r.lastCheckOk, lastCheckMessage: r.lastCheckMessage, lastEventAt: r.lastEventAt,
      webhookUrl: webhookAddressOf(r.id), chats,
      createdAt: r.createdAt, createdBy: r.createdById ? who.get(r.createdById) ?? null : null,
      updatedAt: r.updatedAt, updatedBy: r.updatedById ? who.get(r.updatedById) ?? null : null,
    };
  }

  private input(body: Record<string, unknown> | null | undefined, isNew: boolean): LineAccountInput {
    const got = cleanLineAccount(body, isNew);
    if ('error' in got) throw new BadRequestException(got.error);
    if ((got.secret || got.token) && !isKeyConfigured(this.key)) {
      throw new ServiceUnavailableException(`LINE accounts cannot be saved: ${this.configuration().missing.join(', ')}`);
    }
    return got;
  }

  private async sameChannel(channelId: string | null | undefined, except?: string) {
    if (!channelId) return;
    const other = await this.prisma.lineAccount.findFirst({ where: { channelId, ...(except ? { NOT: { id: except } } : {}) }, select: { name: true } });
    if (other) throw new BadRequestException(`This channel is already connected as ${other.name}`);
  }

  /** What changed, for the history: the fields by name, and only that a secret or token was replaced. */
  private changes(before: Partial<Row>, got: LineAccountInput) {
    const fields = (['name', 'section', 'building', 'channelId', 'enabled'] as const).filter((k) => got[k] !== undefined && got[k] !== before[k]);
    return {
      changes: [...fields, ...(got.secret ? ['channel secret'] : []), ...(got.token ? ['access token'] : [])],
      before: Object.fromEntries(fields.map((k) => [k, k === 'section' ? SECTION_LABEL[before[k] as LineSection] ?? before[k] : before[k] ?? null])),
      after: Object.fromEntries([
        ...fields.map((k) => [k, k === 'section' ? SECTION_LABEL[got[k] as LineSection] : got[k] ?? null]),
        ...(got.secret ? [['channel secret', 'replaced']] : []), ...(got.token ? [['access token', 'replaced']] : []),
      ]),
    };
  }

  async create(userId: string, body: Record<string, unknown>) {
    const got = this.input(body, true);
    await this.sameChannel(got.channelId);
    const row = await this.prisma.lineAccount.create({
      data: {
        name: got.name!, section: got.section!, building: got.building ?? null, channelId: got.channelId ?? null, enabled: got.enabled ?? true,
        secretCipher: encryptWithKey(this.key, got.secret!), tokenCipher: encryptWithKey(this.key, got.token!), createdById: userId, updatedById: userId,
      },
    });
    void this.audit.log(userId, 'create', 'line_account', row.id, { name: row.name, ...this.changes({}, got) });
    return this.shown(row, 0, new Map());
  }

  async update(userId: string, id: string, body: Record<string, unknown>) {
    const row = await this.prisma.lineAccount.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('No such LINE account');
    const got = this.input(body, false);
    if (got.channelId !== undefined) await this.sameChannel(got.channelId, id);
    const diff = this.changes(row, got);
    if (!diff.changes.length) throw new BadRequestException('Nothing to change');
    const out = await this.prisma.lineAccount.update({
      where: { id },
      data: {
        ...(got.name !== undefined ? { name: got.name } : {}), ...(got.section !== undefined ? { section: got.section } : {}),
        ...(got.building !== undefined ? { building: got.building } : {}), ...(got.channelId !== undefined ? { channelId: got.channelId } : {}),
        ...(got.enabled !== undefined ? { enabled: got.enabled } : {}),
        ...(got.secret ? { secretCipher: encryptWithKey(this.key, got.secret) } : {}),
        // another token can be another channel: what LINE said about the old one no longer holds
        ...(got.token ? { tokenCipher: encryptWithKey(this.key, got.token), botUserId: null, botName: null, basicId: null, pictureUrl: null, lastCheckedAt: null, lastCheckOk: null, lastCheckMessage: null } : {}),
        updatedById: userId,
      },
    });
    void this.audit.log(userId, 'update', 'line_account', id, { name: out.name, ...diff });
    return this.shown(out, 0, new Map());
  }

  /** Only an account that never brought a chat: the chats would lose the account they came from. */
  async remove(userId: string, id: string) {
    const row = await this.prisma.lineAccount.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('No such LINE account');
    const chats = await this.prisma.inboxConversation.count({ where: { channel: 'line', accountId: lineAccountKey(id) } });
    if (chats) throw new BadRequestException(`${row.name} has ${chats} chat${chats === 1 ? '' : 's'} in the Inbox. Switch it off instead`);
    await this.prisma.lineAccount.delete({ where: { id } });
    void this.audit.log(userId, 'delete', 'line_account', id, { name: row.name, changes: [], after: {} });
    return { ok: true };
  }

  /**
   * Check: ask LINE who the saved token belongs to (GET /v2/bot/info), and where LINE sends this
   * channel's webhooks (GET /v2/bot/channel/webhook/endpoint). Both only read; nothing is changed at LINE.
   */
  async check(userId: string, id: string) {
    const row = await this.prisma.lineAccount.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('No such LINE account');
    const token = this.open(row.tokenCipher);
    if (!token) throw new BadRequestException(row.tokenCipher ? 'The saved token cannot be read: INTEGRATION_TOKEN_KEY has changed. Save the token again' : 'Save the channel access token first');
    const now = new Date();
    const save = async (ok: boolean, message: string | null, bot: Partial<Row> = {}) => {
      await this.prisma.lineAccount.update({ where: { id }, data: { ...bot, lastCheckedAt: now, lastCheckOk: ok, lastCheckMessage: message, updatedAt: row.updatedAt } });
      void this.audit.log(userId, 'update', 'line_account', id, { name: row.name, note: ok ? 'checked with LINE: accepted' : 'checked with LINE: refused' });
    };
    const info = await this.call(token, '/v2/bot/info').catch((e) => ({ ok: false, status: 0, json: null, text: (e as Error).message }));
    if (!info.ok) {
      const why = info.status ? lineRefusal(info.status, info.text) : `LINE could not be reached: ${info.text}`;
      await save(false, why);
      return { ok: false, message: why };
    }
    const bot = { botUserId: text(info.json?.userId), botName: text(info.json?.displayName), basicId: text(info.json?.basicId), pictureUrl: text(info.json?.pictureUrl) };
    const twin = bot.botUserId ? await this.prisma.lineAccount.findFirst({ where: { botUserId: bot.botUserId, NOT: { id } }, select: { name: true } }) : null;
    const main = await this.mainBot();
    const clash = twin ? `This token belongs to the account already connected as ${twin.name}`
      : bot.botUserId && bot.botUserId === main.userId ? 'This token belongs to the main LINE account, which the server already connects' : null;
    if (clash) {
      await save(false, clash);
      return { ok: false, message: clash };
    }
    const hook = await this.call(token, '/v2/bot/channel/webhook/endpoint').catch(() => null);
    const want = webhookAddressOf(id);
    const endpoint = hook?.ok ? text(hook.json?.endpoint) : null;
    const active = hook?.ok ? hook.json?.active === true : null;
    const warning = !hook?.ok ? 'LINE did not say where it sends this channel’s webhooks'
      : endpoint !== want ? `LINE sends this channel’s webhooks to ${endpoint ?? 'nowhere'}. Paste ${want} as the Webhook URL`
      : !active ? 'The Webhook URL is right, but "Use webhook" is off in LINE Developers'
      : null;
    await save(true, warning, bot);
    return { ok: true, message: warning, botName: bot.botName, botUserId: bot.botUserId, webhook: hook?.ok ? { endpoint, active, matches: endpoint === want } : null };
  }
}
