import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { userGrants } from '../auth/guards';
import { bangkokToday } from '../common/day-range';
import { marketingAllowed } from '../common/marketing-preview';
import { staffDirectory } from '../common/staff-search';
import { MarketingContentService } from '../marketing-content/marketing-content.service';
import { STATUS_LABEL, addDays, type Status } from '../marketing-content/marketing-content.rules';
import { SeoRankingService } from '../seo-ranking/seo-ranking.service';
import { MarketingReportService } from '../marketing-report/marketing-report.service';
import { SocialAccountsService } from '../social-center/social-accounts.service';
import { SocialPostsService } from '../social-center/social-posts.service';
import type { FigureRow, FiguresCard } from '../search-agent/search-agent.rules';
import { PROVIDER_INFO, PROVIDERS, ProviderError, askProvider, connected, isProvider, providerList, type Provider, type Settings } from './marketing-chat.providers';
import { canvaAnswer, canvaConnector } from './marketing-chat.canva';
import {
  ADS_ROLES, HELP_TEXT, MARKETING_CHAT_ROLES, bangkokInstant, buildPrompt, cleanPage, estimateTokens, fillFrom, itemBody, moment,
  parsePlan, planBody, postRefusal, socialPlatforms, systemPrompt, taskBody, withinLocks,
  type ChatCard, type ChatPlan, type ChatReply, type ChatTurn, type PageContext, type PlannerChoices,
} from './marketing-chat.rules';

/** Bangkok's midnight as UTC: the same "today" as the assistant's shared ceiling. */
const SINCE_BANGKOK_MIDNIGHT =
  `(date_trunc('day', NOW() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok' AT TIME ZONE 'UTC')`;

/** The chat's rows in the assistant's usage table carry this before the AI and model (no new table). */
export const MODEL_TAG = 'marketing-chat:';

/** What the role check reads: a person's role and, at run time, their department (RolesGuard's own reading). */
type Person = RequestUser & { deptCode?: string };

/** The same test as RolesGuard for @Roles(...CONTENT_ROLES): super admin, a role, or the Marketing department. */
export function mayChat(me: Person | null | undefined): boolean {
  if (!me) return false;
  if (me.role === 'super_admin') return true;
  return userGrants(me).some((r) => (MARKETING_CHAT_ROLES as readonly string[]).includes(r));
}
const seesAds = (me: Person) => me.role === 'super_admin' || userGrants(me).some((r) => (ADS_ROLES as readonly string[]).includes(r));

export interface AskBody { message: string; history?: ChatTurn[]; provider?: string; page?: unknown }

const blank = (by: string): ChatReply => ({ text: '', cards: [], fill: null, action: null, problems: [], tool: null, refused: false, by });

@Injectable()
export class MarketingChatService {
  private readonly logger = new Logger(MarketingChatService.name);

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private content: MarketingContentService,
    private seo: SeoRankingService,
    private ads: MarketingReportService,
    private socialAccounts: SocialAccountsService,
    private socialPosts: SocialPostsService,
  ) {}

  private readonly get: Settings = (k) => this.config.get<string>(k);

  /** On, unless switched off with MARKETING_CHAT_ENABLED=false; it still needs one AI connected. */
  enabled(): boolean {
    return this.config.get('MARKETING_CHAT_ENABLED') !== 'false';
  }

  /** The chips, and whether the chat is offered. Never an error for someone who may chat. */
  status(me: Person) {
    const providers = providerList(this.get);
    const first = providers.find((p) => p.connected)?.id ?? null;
    return {
      chat: this.enabled() && mayChat(me) && !!first,
      providers,
      defaultProvider: first,
      // posting goes through the Social Center, open to the system administrator alone for now
      canPost: marketingAllowed(me),
      canva: { connected: canvaConnector.connected, note: canvaConnector.note },
    };
  }

  private num(key: string, fallback: number): number {
    const n = Number(this.config.get(key));
    return Number.isFinite(n) && n > 0 ? n : fallback;
  }

  /** Tokens spent today by the assistant, the search agent and this chat together: one ceiling. */
  private async spentToday(): Promise<number> {
    const r = await this.prisma.$queryRawUnsafe<{ sum: bigint | null }[]>(
      `SELECT COALESCE(SUM("tokens_in" + "tokens_out"),0)::bigint AS sum FROM "assistant_questions" WHERE "asked_at" >= ${SINCE_BANGKOK_MIDNIGHT}`,
    ).catch(() => [{ sum: BigInt(0) }]);
    return Number(r?.[0]?.sum ?? 0);
  }

  private async askedToday(userId: string): Promise<number> {
    const r = await this.prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT COUNT(*)::bigint AS n FROM "assistant_questions" WHERE "user_id" = $1 AND "model" LIKE $2 AND "asked_at" >= ${SINCE_BANGKOK_MIDNIGHT}`,
      userId, `${MODEL_TAG}%`,
    ).catch(() => [{ n: BigInt(0) }]);
    return Number(r?.[0]?.n ?? 0);
  }

  /** The usage row, in the search agent's table and shape. The question itself is NOT kept. */
  private async record(row: { userId: string; tool: string | null; refused: boolean; tokensIn: number; tokensOut: number; latencyMs: number; model: string }) {
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO "assistant_questions"
        ("id","user_id","asked_at","question_redacted","refused","refusal_reason","tokens_in","tokens_out","latency_ms","model")
       VALUES (gen_random_uuid()::text,$1,NOW(),NULL,$2,$3,$4,$5,$6,$7)`,
      row.userId, row.refused, row.tool, row.tokensIn, row.tokensOut, row.latencyMs, `${MODEL_TAG}${row.model}`,
    ).catch((e) => this.logger.warn(`marketing chat usage not recorded: ${(e as Error).message}`));
  }

  /** The planner's categories and team, as the person's own planner shows them. */
  private async choices(me: RequestUser): Promise<PlannerChoices> {
    const meta = await this.content.meta(me) as { categories?: { code: string; name: string }[]; people?: { id: string; name: string }[] };
    return {
      categories: (meta.categories ?? []).map((c) => ({ code: c.code, name: c.name })),
      people: (meta.people ?? []).map((p) => ({ id: p.id, name: p.name })),
    };
  }

  /** One request to the chat. Refuses before any AI is called when the person may not ask, or today's budget is spent. */
  async ask(me: Person, body: AskBody): Promise<ChatReply> {
    if (!this.enabled()) throw new NotFoundException();
    if (!mayChat(me)) throw new ForbiddenException('The Marketing chat is for the marketing team and managers.');
    const provider: Provider = isProvider(body.provider) ? body.provider : (PROVIDERS.find((p) => connected(p, this.get)) ?? 'gemini');
    const by = PROVIDER_INFO[provider].name;
    if (!connected(provider, this.get)) return { ...blank(by), refused: true, text: `${by} is not connected yet - add the key. Pick another AI.` };
    const page = cleanPage(body.page);
    const message = String(body.message ?? '').trim();

    if (await this.spentToday() >= this.num('ASSISTANT_DAILY_TOKEN_CEILING', 2_000_000)
      || await this.askedToday(me.id) >= this.num('MARKETING_CHAT_DAILY_PER_PERSON', 100)) {
      return { ...blank(by), refused: true, text: 'The AI has reached its limit for today. Try again tomorrow.' };
    }

    const started = Date.now();
    const choices = await this.choices(me);
    const system = systemPrompt(bangkokToday(), choices);
    const prompt = buildPrompt(message, body.history ?? [], page);
    const tokensIn = estimateTokens(system + prompt);
    let out = '';
    let model = '';
    try {
      const r = await askProvider(provider, { system, prompt }, this.get);
      out = r.text; model = r.model;
    } catch (e) {
      const words = e instanceof ProviderError ? e.message : `${by} did not answer.`;
      if (!(e instanceof ProviderError)) this.logger.warn(`marketing chat ${provider}: ${(e as Error)?.message}`);
      await this.record({ userId: me.id, tool: 'error', refused: true, tokensIn, tokensOut: 0, latencyMs: Date.now() - started, model: `${provider}:${model || 'unknown'}` });
      return { ...blank(by), refused: true, text: words };
    }

    const plan = parsePlan(out);
    let reply: ChatReply;
    if (!plan) reply = { ...blank(by), text: `${by} did not give an answer I can use. Try saying it another way.` };
    else {
      try { reply = await this.run(plan, me, page, choices, by); }
      catch (e) {
        // a page service's own refusal (not allowed, not found) is said in its words
        const msg = (e as { message?: string })?.message;
        reply = { ...blank(by), tool: plan.tool, refused: true, text: msg && msg.length < 200 ? msg : 'That could not be done.' };
      }
    }
    await this.record({
      userId: me.id, tool: reply.tool, refused: reply.refused, tokensIn, tokensOut: estimateTokens(out),
      latencyMs: Date.now() - started, model: `${provider}:${model}`,
    });
    return reply;
  }

  /** The tool the AI picked, run as the person through the page's own services. */
  async run(plan: ChatPlan, me: Person, page: PageContext, choices: PlannerChoices, by: string): Promise<ChatReply> {
    const base: ChatReply = { ...blank(by), tool: plan.tool };
    const lead = plan.reply;
    const today = bangkokToday();
    switch (plan.tool) {
      case 'fill_page': {
        if (!page.item) return this.run({ ...plan, tool: 'make_item' }, me, page, choices, by);
        const filled = withinLocks(fillFrom(plan.args, choices), page.item.status);
        if (!Object.keys(filled.fields).length) {
          return { ...base, refused: !!filled.problems.length, problems: filled.problems, text: filled.problems.length ? 'Nothing was filled in.' : 'Tell me what to put in the item.' };
        }
        return { ...base, fill: { fields: filled.fields, shown: filled.shown }, problems: filled.problems, text: `${lead ?? 'I filled in the item.'} Check it, then press Save to keep it.` };
      }
      case 'make_item': {
        const filled = fillFrom(plan.args, choices);
        const made = itemBody(filled, me.id, choices.categories.map((c) => c.code));
        if (!made.body) return { ...base, refused: true, problems: made.problems, text: 'I could not prepare the item.' };
        const summary = filled.shown.some((r) => r.label === 'Writer') ? filled.shown : [...filled.shown, { label: 'Writer', value: 'You' }];
        return { ...base, problems: made.problems, action: { kind: 'create_item', summary, body: made.body }, text: `${lead ?? 'Here is the new item.'} Press Confirm to add it to the planner.` };
      }
      case 'make_plan': {
        const made = planBody(plan.args, choices, me.id, today);
        if (!made.body) return { ...base, refused: true, problems: made.problems, text: 'I could not prepare the plan.' };
        return { ...base, action: { kind: 'create_plan', summary: made.summary, body: made.body }, text: `${lead ?? 'Here is the repeat plan.'} Press Confirm to start it.` };
      }
      case 'make_task': {
        const made = taskBody(plan.args, await staffDirectory(this.prisma), today);
        if (!made.body) return { ...base, refused: true, problems: made.problems, text: 'I could not prepare the task.' };
        return { ...base, action: { kind: 'create_task', summary: made.summary, body: made.body, repeats: made.repeats }, text: `${lead ?? 'Here is the task.'} Press Confirm to add it.` };
      }
      case 'post_item': return { ...base, ...(await this.post(me, plan.args, page)) };
      case 'figures': return { ...base, ...(await this.figures(me, plan.args, today)) };
      case 'ideas': {
        const items = Array.isArray(plan.args.items) ? plan.args.items : [];
        if (!items.length) return { ...base, text: 'Tell me what the ideas are for and I will write some.' };
        const kind = String(plan.args.kind ?? '').toLowerCase();
        const use = kind.startsWith('hashtag') ? 'hashtags' : kind.startsWith('idea') ? 'title' : 'copyText';
        const title = kind.startsWith('hashtag') ? 'Hashtags' : kind.startsWith('hook') ? 'Hooks' : kind.startsWith('idea') ? 'Ideas' : 'Captions';
        const card: ChatCard = { kind: 'ideas', title, use, items, by };
        return { ...base, cards: [card], text: `${lead ?? 'Here are some.'} Written by ${by}: check them before they go out.` };
      }
      case 'canva': {
        const a = canvaAnswer(plan.args, page);
        const filled = a.fill && page.item ? withinLocks({ fields: a.fill, shown: [{ label: 'Canva link', value: String(a.fill.canvaUrl) }], problems: [] }, page.item.status) : null;
        const fill = filled && Object.keys(filled.fields).length ? { fields: filled.fields, shown: filled.shown } : null;
        return { ...base, text: a.fill && !fill ? 'The Canva link could not go in this item.' : a.text, cards: a.cards, fill, problems: [...a.problems, ...(filled?.problems ?? [])] };
      }
      case 'help':
      default:
        return { ...base, text: HELP_TEXT };
    }
  }

  /** The item the chat is about: the one open, or the only one whose title holds the words. */
  private async findItem(me: RequestUser, page: PageContext, words: string): Promise<{ id: string | null; problem: string | null }> {
    if (page.item?.id) return { id: page.item.id, problem: null };
    if (!words) return { id: null, problem: page.item ? 'Save the item first: only a saved, approved item can be posted.' : 'Which item? Open it, or tell me its title.' };
    const rows = await this.prisma.marketingContentItem.findMany({
      where: { title: { contains: words, mode: 'insensitive' }, status: { not: 'cancelled' } }, select: { id: true, title: true }, take: 6,
    });
    if (rows.length === 1) return { id: rows[0].id, problem: null };
    if (rows.length > 1) return { id: null, problem: `More than one item fits "${words}": ${rows.slice(0, 5).map((r: { title: string }) => r.title).join(', ')}. Open the one you mean.` };
    return { id: null, problem: `No item is called "${words}".` };
  }

  /** The Social Center post made from an item by this chat (its context names the item). */
  private linkedPost(itemId: string) {
    return this.prisma.socialPost.findFirst({
      where: { mode: 'guided', approvalState: { not: 'archived' }, context: { path: ['contentItemId'], equals: itemId } },
      orderBy: { createdAt: 'desc' }, select: { id: true, approvalState: true, platforms: true },
    });
  }

  /**
   * Posting, in two steps, both through the Social Center and both only for an APPROVED item:
   *   1. the item goes to the Social Center as a post and is sent for the Social Center's own approval;
   *   2. once that post is approved there, it is scheduled on the accounts at the item's time.
   * Nothing is published from here: the Social Center's worker publishes an approved, scheduled post.
   */
  private async post(me: Person, args: ChatPlan['args'], page: PageContext): Promise<Partial<ChatReply>> {
    const found = await this.findItem(me, page, String(args.item ?? ''));
    if (!found.id) return { refused: true, text: found.problem ?? 'Which item?' };
    const item = await this.content.one(me, found.id) as { id: string; title: string; status: string; channels: string[]; copyText: string; publishAt: string | Date | null };
    const no = postRefusal(item, me);
    if (no) return { refused: true, text: no };
    const link = await this.linkedPost(item.id);
    if (!link) {
      const platforms = socialPlatforms(item.channels ?? []);
      if (!platforms.length) return { refused: true, text: `"${item.title}" is not meant for Facebook or Instagram, the two the Social Center posts to. Add one of them to its channels first.` };
      return {
        text: `"${item.title}" is approved. Confirm to send it to the Social Center for its approval; nothing goes out before that.`,
        action: {
          kind: 'send_to_social', itemId: item.id,
          summary: [
            { label: 'Item', value: item.title },
            { label: 'Goes to', value: platforms.map((p) => (p === 'facebook' ? 'Facebook' : 'Instagram')).join(', ') },
            { label: 'Copy', value: item.copyText ? (item.copyText.length > 90 ? `${item.copyText.slice(0, 88)}...` : item.copyText) : '(none yet)' },
            { label: 'Next', value: 'The Social Center\'s approvers approve the post, then I can schedule it' },
          ],
        },
      };
    }
    const postLink: ChatCard = { kind: 'link', title: 'Open the post in the Social Center', url: `/social-center/posts/${link.id}`, external: false, hint: null };
    if (link.approvalState !== 'approved') {
      const where = link.approvalState === 'pending' ? 'waits for the Social Center\'s approval' : link.approvalState === 'rejected' ? 'was sent back in the Social Center' : 'is a draft in the Social Center';
      return { refused: true, cards: [postLink], text: `The post made from "${item.title}" ${where}. It can be scheduled once it is approved there.` };
    }
    const platforms = (link.platforms ?? []) as string[];
    const { accounts } = await this.socialAccounts.list(me, { status: 'active' }) as { accounts: { id: string; platform: string; name: string; connectionType: string }[] };
    const chosen = accounts.filter((a) => platforms.includes(a.platform)).slice(0, 20);
    if (!chosen.length) return { refused: true, cards: [postLink], text: 'No active Social Center account of yours posts to these platforms. Choose the accounts in the Social Center.' };
    let intendedAt: string | null = null;
    const when = String(args.when ?? '');
    if (when) {
      const m = moment(when);
      if (!m.value) return { refused: true, text: m.problem ?? 'That is not a time.' };
      intendedAt = bangkokInstant(m.value);
    } else if (item.publishAt && new Date(item.publishAt).getTime() > Date.now()) intendedAt = new Date(item.publishAt).toISOString();
    return {
      text: `The post of "${item.title}" is approved. Confirm to schedule it.`,
      cards: [postLink],
      action: {
        kind: 'schedule_post', body: { postId: link.id, accountIds: chosen.map((a) => a.id), intendedAt },
        summary: [
          { label: 'Post', value: item.title },
          { label: 'Accounts', value: chosen.map((a) => `${a.name} (${a.connectionType === 'meta' ? 'published by the app' : 'posted by hand'})`).join(', ') },
          { label: 'Goes out', value: intendedAt ? new Date(intendedAt).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' }) : 'As soon as it is prepared' },
        ],
      },
    };
  }

  /**
   * Confirm of step 1: the approved item becomes a Social Center post and is sent for its approval. The
   * server checks everything again here: the person may open the item, it is STILL approved, and they may
   * use the Social Center. A post already made from the item is not made twice.
   */
  async sendToSocial(me: Person, itemId: string): Promise<{ postId: string; state: string; problem: string | null }> {
    if (!mayChat(me)) throw new ForbiddenException('The Marketing chat is for the marketing team and managers.');
    const item = await this.content.one(me, String(itemId ?? '').slice(0, 40)) as { id: string; title: string; status: string; channels: string[]; copyText: string; hashtags: string | null; project: string | null };
    const no = postRefusal(item, me);
    if (no) throw new BadRequestException(no);
    const had = await this.linkedPost(item.id);
    if (had) return { postId: had.id, state: had.approvalState, problem: 'A post was already made from this item.' };
    const platforms = socialPlatforms(item.channels ?? []);
    if (!platforms.length) throw new BadRequestException('This item is not meant for Facebook or Instagram');
    const { id } = await this.socialPosts.create(me, { title: item.title, body: item.copyText ?? '', hashtags: item.hashtags ?? null, platforms, project: item.project ?? null });
    // the link from the post back to its item, in the post's existing context column
    await this.prisma.socialPost.update({ where: { id }, data: { context: { contentItemId: item.id } } });
    try {
      await this.socialPosts.submit(me, id);
      return { postId: id, state: 'pending', problem: null };
    } catch (e) {
      // e.g. Instagram needs a picture: the draft stays in the Social Center to finish there
      return { postId: id, state: 'draft', problem: (e as Error)?.message ?? 'It could not be sent for approval' };
    }
  }

  // ── figures: read from the page's own service, never written by the AI ─────────────────────────

  private async figures(me: Person, args: ChatPlan['args'], today: string): Promise<Partial<ChatReply>> {
    const topic = String(args.topic ?? '').toLowerCase();
    const from = typeof args.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.from) ? args.from : null;
    const to = typeof args.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.to) ? args.to : null;
    if (topic.startsWith('ad')) return this.adsFigures(me, from, to, today);
    if (topic.startsWith('seo')) return this.seoFigures(me);
    return this.plannerFigures(me, topic.startsWith('post') ? 'posting' : 'planner', from, to, today);
  }

  private async adsFigures(me: Person, from: string | null, to: string | null, today: string): Promise<Partial<ChatReply>> {
    if (!seesAds(me)) return { refused: true, text: 'The ads figures are for managers and the marketing team.' };
    const snap = await this.ads.snapshot();
    const through = to ?? snap.dataThrough ?? today;
    const start = from ?? addDays(through, -29);
    const rows = snap.campaignDays.filter((d) => d.date >= start && d.date <= through);
    const sum = (k: 'spend' | 'impressions' | 'clicks' | 'linkClicks' | 'leads' | 'results') => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
    const spend = sum('spend');
    const leads = sum('leads');
    const figures: FigureRow[] = [
      { label: 'Spend', value: Math.round(spend * 100) / 100, format: 'money', hint: snap.currency },
      { label: 'Impressions', value: sum('impressions'), format: 'count' },
      { label: 'Clicks', value: sum('clicks'), format: 'count' },
      { label: 'Link clicks', value: sum('linkClicks'), format: 'count' },
      { label: 'Leads', value: leads, format: 'count' },
      { label: 'Cost per lead', value: leads ? Math.round((spend / leads) * 100) / 100 : null, format: 'money', hint: snap.currency },
      { label: 'Campaigns', value: new Set(rows.map((r) => r.campaignId || r.campaign)).size, format: 'count' },
    ];
    const card: FiguresCard = { kind: 'figures', title: `Ads, ${start} to ${through}`, link: '/reports?section=marketing', rows: figures };
    return { cards: [card], text: snap.live ? 'The ads figures, live from Meta.' : `The ads figures, from the copy of ${String(snap.capturedAt).slice(0, 10)}.` };
  }

  private async seoFigures(me: Person): Promise<Partial<ChatReply>> {
    const meta = await this.seo.meta(me);
    const done = meta.weeks.filter((w) => w.status !== 'failed').sort((a, b) => String(b.weekTo).localeCompare(String(a.weekTo)));
    if (!done.length) return { text: 'No week of the SEO report is ready yet.', cards: [{ kind: 'link', title: 'Open SEO Ranking', url: '/marketing/seo-ranking', external: false, hint: null }] };
    const w = await this.seo.week(String(done[0].weekTo));
    const s = w.summary;
    const rows: FigureRow[] = [
      { label: 'Keywords', value: s.keywords ?? null, format: 'count' },
      { label: 'On page 1', value: s.onPage1 ?? null, format: 'count' },
      { label: 'Moved up', value: s.up ?? null, format: 'count' },
      { label: 'Moved down', value: s.down ?? null, format: 'count' },
      { label: 'New in Google', value: s.new ?? null, format: 'count' },
      { label: 'Gone from Google', value: s.gone ?? null, format: 'count' },
      { label: 'Not in Google', value: s.notInGoogle ?? null, format: 'count' },
      { label: 'Impressions', value: s.impressions ?? null, format: 'count' },
      { label: 'Clicks', value: s.clicks ?? null, format: 'count' },
    ];
    return { cards: [{ kind: 'figures', title: `SEO, week ${done[0].weekFrom} to ${done[0].weekTo}`, link: '/marketing/seo-ranking', rows }], text: 'The latest SEO week.' };
  }

  private async plannerFigures(me: Person, what: 'posting' | 'planner', from: string | null, to: string | null, today: string): Promise<Partial<ChatReply>> {
    const start = from ?? `${today.slice(0, 7)}-01`;
    const end = to ?? addDays(addDays(`${start.slice(0, 7)}-28`, 4).slice(0, 7) + '-01', -1);
    const list = await this.content.list(me, { from: start, to: end }) as { items: { status: Status; publishDay: string | null; late?: { copy?: boolean; design?: boolean; publish?: boolean } }[] };
    const inRange = list.items.filter((i) => i.status !== 'cancelled' && !!i.publishDay && i.publishDay >= start && i.publishDay <= end);
    const count = (...st: Status[]) => inRange.filter((i) => st.includes(i.status)).length;
    const late = inRange.filter((i) => i.status !== 'published' && (i.late?.copy || i.late?.design || i.late?.publish)).length;
    const rows: FigureRow[] = what === 'posting'
      ? [
          { label: 'Published', value: count('published'), format: 'count' },
          { label: 'Approved, to go out', value: count('approved'), format: 'count' },
          { label: 'Waiting for approval', value: count('waiting_approval'), format: 'count' },
          { label: 'Late to go out', value: inRange.filter((i) => i.status !== 'published' && i.late?.publish).length, format: 'count' },
          { label: 'Going out in the next 7 days', value: inRange.filter((i) => i.status !== 'published' && i.publishDay! >= today && i.publishDay! <= addDays(today, 7)).length, format: 'count' },
        ]
      : [
          { label: 'Planned', value: inRange.length, format: 'count' },
          { label: STATUS_LABEL.draft, value: count('draft'), format: 'count' },
          { label: 'Copy or design ready', value: count('copy_ready', 'design_ready'), format: 'count' },
          { label: STATUS_LABEL.waiting_approval, value: count('waiting_approval'), format: 'count' },
          { label: STATUS_LABEL.changes_asked, value: count('changes_asked'), format: 'count' },
          { label: STATUS_LABEL.approved, value: count('approved'), format: 'count' },
          { label: STATUS_LABEL.published, value: count('published'), format: 'count' },
          { label: 'Late', value: late, format: 'count' },
        ];
    const card: FiguresCard = { kind: 'figures', title: `${what === 'posting' ? 'Posting' : 'Content Planner'}, ${start} to ${end}`, link: '/marketing/content', rows };
    return { cards: [card], text: what === 'posting' ? 'The posting figures from the Content Planner.' : 'The Content Planner figures.' };
  }
}
