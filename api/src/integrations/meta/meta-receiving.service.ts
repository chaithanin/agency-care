import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { writesDisabled } from '../../marketing-center/meta-publish.rules';
import { NOT_FROM_RESPONDIO } from '../../inbox/inbox.rules';
import { MetaConnectionService } from './meta-connection.service';
import { appSecretProof, graphError } from './meta.rules';
import {
  AccountLink, RECEIVE_CHANNELS, ReceiveChannel, Webhook, fieldsWithMessages, fieldsWithoutMessages, linkFrom, webhookAddress, webhooksFrom,
} from './meta-receiving.rules';

type LinkKind = 'whatsapp_business' | 'page';
interface Asset { id: string; kind: string; metaId: string; name: string; enabled: boolean; visible: boolean }
export interface AccountState {
  id: string; state: 'linked' | 'not_linked' | 'unknown'; noEchoes: boolean; sendsTo: string | null; others: string[]; error: string | null;
  /** right after a change Meta accepted, when Meta would not say what the account has now */
  accepted?: 'linked' | 'not_linked';
}
/** `now` is null for a WhatsApp account Meta gives no answer about. */
interface Opened { asset: Asset; kind: LinkKind; appId: string; token: string; now: AccountLink | null }
type Read<T> = { ok: true; value: T } | { ok: false; error: string };

/** Accounts asked about at the same time. */
const AT_ONCE = 5;
/**
 * Others answer within a second or two. The WhatsApp account of the test number gave no answer in 30
 * seconds, every time (8 Dec 2026), and the whole page waited for it.
 */
const ANSWER_MS = 12_000;

/**
 * Which WhatsApp accounts and Pages send their messages here (2026-12-08): what Meta says now, and
 * the link itself. Before this an administrator had to make the call by hand with the token.
 *
 * Nothing is stored. Meta is asked each time, and again after every change, so what the page shows is
 * what Meta has. Linking takes nothing from another app: each linked app gets its own copy. It does
 * end an address a WhatsApp account was given of its own, so the page asks first in that case.
 */
@Injectable()
export class MetaReceivingService {
  private readonly logger = new Logger(MetaReceivingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly conn: MetaConnectionService,
  ) {}

  /** A list edge, with a lost connection as an answer like any other: one account must not hide the rest. */
  private async list(token: string, path: string, params: Record<string, string> = {}): Promise<Read<Record<string, unknown>[]>> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const r = await Promise.race([
        this.conn.readAll(token, path, params),
        new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`nothing in ${ANSWER_MS / 1000} seconds`)), ANSWER_MS); }),
      ]);
      return r.ok ? { ok: true, value: r.rows } : { ok: false, error: r.error.message };
    } catch (e) {
      return { ok: false, error: `No answer from Meta (${(e as Error).message})` };
    } finally {
      clearTimeout(timer);
    }
  }

  private async systemToken(): Promise<string> {
    const t = await this.conn.systemToken();
    if (!t) throw new BadRequestException('Meta is not connected — paste a token first.');
    return t;
  }

  /** The app the saved token was made for: the one whose webhook and links count. */
  private async app(sys: string): Promise<Read<{ id: string; name: string | null }>> {
    try {
      const r = await this.conn.read(sys, '/app', { fields: 'id,name' });
      if (!r.ok) return { ok: false, error: r.error.message };
      const id = String(r.body.id ?? '');
      return /^\d+$/.test(id) ? { ok: true, value: { id, name: typeof r.body.name === 'string' ? r.body.name : null } } : { ok: false, error: 'Meta did not name the app of the token' };
    } catch (e) {
      return { ok: false, error: `No answer from Meta (${(e as Error).message})` };
    }
  }

  /** The app speaking for itself: its id and secret, in the header like every other token. */
  private appToken(appId: string): string | null {
    const secret = (process.env.META_APP_SECRET ?? '').trim();
    return secret ? `${appId}|${secret}` : null;
  }

  /** Each Page's own token, in one read. Kept for this request only. */
  private async pageTokens(sys: string): Promise<Read<Map<string, string>>> {
    const r = await this.list(sys, '/me/accounts', { fields: 'id,access_token', limit: '100' });
    if (!r.ok) return r;
    return { ok: true, value: new Map(r.value.filter((p) => typeof p.access_token === 'string').map((p) => [String(p.id), p.access_token as string])) };
  }

  private async link(kind: LinkKind, metaId: string, token: string, appId: string): Promise<Read<AccountLink>> {
    const r = await this.list(token, `/${metaId}/subscribed_apps`);
    return r.ok ? { ok: true, value: linkFrom(kind, r.value, appId, webhookAddress()) } : r;
  }

  private stateOf(id: string, r: Read<AccountLink>): AccountState {
    return r.ok
      ? { id, state: r.value.linked ? 'linked' : 'not_linked', noEchoes: r.value.noEchoes, sendsTo: r.value.sendsTo, others: r.value.others, error: null }
      : { id, state: 'unknown', noEchoes: false, sendsTo: null, others: [], error: r.error };
  }

  private async webhooks(appId: string): Promise<Read<Record<ReceiveChannel, Webhook>>> {
    const own = this.appToken(appId);
    if (!own) return { ok: false, error: 'META_APP_SECRET is not set on the server, so no message is accepted' };
    const r = await this.list(own, `/${appId}/subscriptions`);
    return r.ok ? { ok: true, value: webhooksFrom(r.value, webhookAddress()) } : r;
  }

  async status() {
    const callbackUrl = webhookAddress();
    // what respond.io brought did not come through Meta's webhook, and says nothing about it
    const last = await this.prisma.inboxConversation.groupBy({ by: ['channel'], where: NOT_FROM_RESPONDIO, _max: { lastInAt: true } }).catch(() => []);
    const channels = (found: Record<ReceiveChannel, Webhook> | null) => RECEIVE_CHANNELS.map((channel) => ({
      channel, ...(found?.[channel] ?? { state: 'unknown' as const, host: null, missing: [] }), lastMessageAt: last.find((l) => l.channel === channel)?._max.lastInAt ?? null,
    }));
    // with this on, a message that arrives is answered and thrown away
    const paused = process.env.META_LEADS_DISABLED === 'true';

    const sys = await this.systemToken();
    const app = await this.app(sys);
    if (!app.ok) return { callbackUrl, paused, app: null, channels: channels(null), webhookError: app.error, accounts: [] as AccountState[] };

    const [hooks, pages, rows] = await Promise.all([
      this.webhooks(app.value.id),
      this.pageTokens(sys),
      this.prisma.metaAsset.findMany({ where: { kind: { in: ['whatsapp_business', 'page'] }, visible: true }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
    ]);

    const accounts: AccountState[] = [];
    for (let i = 0; i < rows.length; i += AT_ONCE) {
      accounts.push(...await Promise.all(rows.slice(i, i + AT_ONCE).map(async (a) => {
        const token = this.tokenFor(a, sys, pages);
        return this.stateOf(a.id, token.ok ? await this.link(a.kind as LinkKind, a.metaId, token.value, app.value.id) : token);
      })));
    }
    return { callbackUrl, paused, app: app.value, channels: channels(hooks.ok ? hooks.value : null), webhookError: hooks.ok ? null : hooks.error, accounts };
  }

  /** A WhatsApp account is read with the system user's token, a Page with its own. */
  private tokenFor(a: { kind: string; metaId: string }, sys: string, pages: Read<Map<string, string>>): Read<string> {
    if (a.kind === 'whatsapp_business') return { ok: true, value: sys };
    if (!pages.ok) return pages;
    const t = pages.value.get(a.metaId);
    return t ? { ok: true, value: t } : { ok: false, error: 'Meta gave no access to this Page' };
  }

  /** The account's row, the token to use and the link as it is now. Every change starts from what Meta has. */
  private async open(id: string): Promise<Opened> {
    if (writesDisabled()) throw new ForbiddenException('Writing to Meta is switched off on the server (META_WRITES_DISABLED)');
    const asset = (await this.prisma.metaAsset.findUnique({ where: { id } })) as Asset | null;
    if (!asset || (asset.kind !== 'whatsapp_business' && asset.kind !== 'page')) throw new NotFoundException('No such WhatsApp account or Page');
    if (!asset.visible) throw new BadRequestException('The token can no longer see this account.');
    const kind: LinkKind = asset.kind;
    const sys = await this.systemToken();
    const app = await this.app(sys);
    if (!app.ok) throw new ServiceUnavailableException(`Meta could not be asked: ${app.error}`);
    const token = this.tokenFor(asset, sys, kind === 'page' ? await this.pageTokens(sys) : { ok: true, value: new Map() });
    if (!token.ok) throw new ServiceUnavailableException(`Meta could not be asked: ${token.error}`);
    const now = await this.link(kind, asset.metaId, token.value, app.value.id);
    // without the list a Page already sends, saving a new one could drop something from it. A WhatsApp
    // account has no such list: linking adds this app and unlinking takes it off, whatever is there
    if (!now.ok && kind === 'page') throw new ServiceUnavailableException(`Meta could not be asked: ${now.error}`);
    return { asset, kind, appId: app.value.id, token: token.value, now: now.ok ? now.value : null };
  }

  /** Is anything of this account taken in here? Without that, its messages would be sent for nothing. */
  private async isOn(asset: Asset): Promise<boolean> {
    if (asset.kind === 'page') {
      return asset.enabled || !!(await this.prisma.metaAsset.findFirst({ where: { kind: 'instagram', parentId: asset.metaId, enabled: true, visible: true }, select: { id: true } }));
    }
    return !!(await this.prisma.metaAsset.findFirst({ where: { kind: 'whatsapp_number', parentId: asset.metaId, enabled: true, visible: true }, select: { id: true } }));
  }

  async start(userId: string, id: string): Promise<AccountState> {
    const o = await this.open(id);
    if (!(await this.isOn(o.asset))) {
      throw new BadRequestException(o.kind === 'page' ? 'Enable the Page or its Instagram account first.' : 'Enable one of this account’s numbers first.');
    }
    // the app's webhook decides where the messages go. Somebody else's address: nothing is sent there
    const hooks = await this.webhooks(o.appId);
    const channels: ReceiveChannel[] = o.kind === 'page' ? ['facebook', 'instagram'] : ['whatsapp'];
    const away = hooks.ok ? channels.map((c) => hooks.value[c]).find((h) => h.state === 'elsewhere') : undefined;
    if (away) throw new BadRequestException(`The app’s webhook points to ${away.host}, so the messages would go there. Change it in the Meta app first.`);
    return this.change(userId, o, true, 'POST', o.token, o.kind === 'page' ? { subscribed_fields: fieldsWithMessages(o.now!.fields).join(',') } : {});
  }

  async stop(userId: string, id: string): Promise<AccountState> {
    const o = await this.open(id);
    // its messages do not come here, so there is nothing to take away (and Lead Ads may come)
    if (o.now && !o.now.linked) return this.stateOf(o.asset.id, { ok: true, value: o.now });
    const keep = o.kind === 'page' ? fieldsWithoutMessages(o.now!.fields) : [];
    if (keep.length) return this.change(userId, o, false, 'POST', o.token, { subscribed_fields: keep.join(',') });
    // Meta wants the app itself, not the Page, to take the app off a Page
    return this.change(userId, o, false, 'DELETE', o.kind === 'page' ? this.appToken(o.appId) ?? o.token : o.token, {});
  }

  /** Make the change, ask Meta again, and keep both what was asked and what came of it. A refusal changes nothing. */
  private async change(userId: string, o: Opened, receiving: boolean, method: 'POST' | 'DELETE', token: string, params: Record<string, string>): Promise<AccountState> {
    const note = (result: string) => this.audit.log(userId, 'update', 'meta_asset', o.asset.id, { name: o.asset.name, kind: o.kind, metaId: o.asset.metaId, receiving, result });
    const answer = await this.send(method, `/${o.asset.metaId}/subscribed_apps`, token, params);
    if (answer.refused) throw new BadRequestException(`Meta refused: ${answer.refused}`);
    if (answer.lost) {
      note('unknown');
      throw new ServiceUnavailableException(`Meta’s answer did not arrive (${answer.lost}). The change may have been made: check again before trying once more.`);
    }
    const state = this.stateOf(o.asset.id, await this.link(o.kind, o.asset.metaId, o.token, o.appId));
    if (state.state === 'unknown') {
      note('accepted');
      return { ...state, accepted: receiving ? 'linked' : 'not_linked' };
    }
    note(state.state);
    return state;
  }

  private async send(method: 'POST' | 'DELETE', path: string, token: string, params: Record<string, string>): Promise<{ refused?: string; lost?: string }> {
    const q = new URLSearchParams(params);
    const proof = appSecretProof(token, process.env.META_APP_SECRET);
    if (proof) q.set('appsecret_proof', proof);
    const url = `https://graph.facebook.com/${this.conn.version}${path}`;
    let status = 0;
    let body: Record<string, unknown> | null = null;
    try {
      const res = await fetch(method === 'DELETE' && q.toString() ? `${url}?${q}` : url, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        ...(method === 'POST' ? { body: q } : {}),
        signal: AbortSignal.timeout(60_000),
      });
      status = res.status;
      body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    } catch (e) {
      return { lost: (e as Error).message };
    }
    if (status < 400 && !body) return { lost: 'it could not be read' };
    if (status >= 400 || 'error' in body! || body!.success === false) {
      const why = body?.success === false ? 'it did not accept the change' : graphError(status, body).message;
      this.logger.warn(`Meta receiving: ${method} ${path} refused: ${why}`);
      return { refused: why };
    }
    return {};
  }
}
