import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { geminiModel } from '../common/gemini-model';
import { bangkokToday } from '../common/day-range';
import { seesEveryDeal } from '../common/deal-visibility';
import { generate } from '../assistant/gemini-call';
import { SearchService, type SearchHit } from '../search/search.service';
import { AgencyService } from '../agency/agency.service';
import { CustomerLeadService } from '../customer-lead/customer-lead.service';
import { ManagementService } from '../management/management.service';
import { PerformanceWeekService } from '../home/performance-week.service';
import {
  HELP_TEXT, INFO_TYPES, buildPrompt, chatAllowed, estimateTokens, findPages, parsePlan, systemPrompt, toolAllowed,
  type AgentCard, type AgentPlan, type AgentReply, type ChatTurn, type InfoType, type RecordCard, type SummaryRow,
  type TaskCard, type ToolName,
} from './search-agent.rules';

/** Bangkok's midnight as UTC, the assistant's own reading of "today" for the shared ceiling. */
const SINCE_BANGKOK_MIDNIGHT =
  `(date_trunc('day', NOW() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok' AT TIME ZONE 'UTC')`;

/** The agent's rows in the assistant's usage table carry this before the model's id. */
const MODEL_TAG = 'search-agent:';

/** One task row as ManagementService.myTasks shapes it: the fields read here. */
interface MyTask {
  id: string; title: string; status: string; dueDate: Date | string | null; overdueDays?: number;
  agencyName?: string | null; customerName?: string | null;
}

const lower = (s: unknown) => String(s ?? '').toLowerCase().trim();
const dayOf = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/**
 * The search agent (owner, 2026-12-30): the search box, asked in plain words, finds what the person can
 * already see and prepares an action for them to confirm.
 *
 * Three fences, in order:
 *   1. the switch and the role: SEARCH_AGENT_ENABLED, and staff only, never an agency (CHAT_ROLES);
 *   2. the tool: one of a short list (TOOLS), refused if the role lacks it, before anything is read;
 *   3. the data: every tool calls the service its page calls, AS THE PERSON - the search box's own
 *      search, an agency's page, a customer's page, My Task Plan, Home's week - so it finds what those
 *      pages show them and nothing else. Nothing here queries a business table of its own.
 *
 * It writes nothing. An action is a card; the person's Confirm calls the system's endpoint from the
 * browser, as them. The one row it writes is its usage, to the assistant's table, without the question.
 */
@Injectable()
export class SearchAgentService {
  private readonly logger = new Logger(SearchAgentService.name);

  constructor(
    private config: ConfigService,
    private prisma: PrismaService,
    private search: SearchService,
    private agencies: AgencyService,
    private customers: CustomerLeadService,
    private management: ManagementService,
    private week: PerformanceWeekService,
  ) {}

  /** Off unless switched on, and only with a way to reach the model. */
  enabled(): boolean {
    return this.config.get('SEARCH_AGENT_ENABLED') === 'true'
      && !!(this.config.get('GEMINI_API_KEY') || this.config.get('GEMINI_RELAY_URL'));
  }

  /** Whether this person's search box offers the chat. Never an error: the box works without it. */
  status(user: RequestUser): { chat: boolean } {
    return { chat: this.enabled() && chatAllowed(user) };
  }

  private num(key: string, fallback: number): number {
    const n = Number(this.config.get(key));
    return Number.isFinite(n) && n > 0 ? n : fallback;
  }

  /** Tokens spent today by the assistant and the agent together: one ceiling for both. */
  private async spentToday(): Promise<number> {
    const r = await this.prisma.$queryRawUnsafe<{ sum: bigint | null }[]>(
      `SELECT COALESCE(SUM("tokens_in" + "tokens_out"),0)::bigint AS sum FROM "assistant_questions" WHERE "asked_at" >= ${SINCE_BANGKOK_MIDNIGHT}`,
    ).catch(() => [{ sum: BigInt(0) }]);
    return Number(r?.[0]?.sum ?? 0);
  }

  /** Questions this person asked the agent today. */
  private async askedToday(userId: string): Promise<number> {
    const r = await this.prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT COUNT(*)::bigint AS n FROM "assistant_questions" WHERE "user_id" = $1 AND "model" LIKE $2 AND "asked_at" >= ${SINCE_BANGKOK_MIDNIGHT}`,
      userId, `${MODEL_TAG}%`,
    ).catch(() => [{ n: BigInt(0) }]);
    return Number(r?.[0]?.n ?? 0);
  }

  /**
   * The usage row. The question is NOT kept (question_redacted is null): it names customers, which the
   * assistant's questions about screens do not.
   */
  private async record(row: { userId: string; tool: string | null; refused: boolean; tokensIn: number; tokensOut: number; latencyMs: number; model: string }) {
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO "assistant_questions"
        ("id","user_id","asked_at","question_redacted","refused","refusal_reason","tokens_in","tokens_out","latency_ms","model")
       VALUES (gen_random_uuid()::text,$1,NOW(),NULL,$2,$3,$4,$5,$6,$7)`,
      row.userId, row.refused, row.tool, row.tokensIn, row.tokensOut, row.latencyMs, `${MODEL_TAG}${row.model}`,
    ).catch((e) => this.logger.warn(`search agent usage not recorded: ${(e as Error).message}`));
  }

  /** One question. Refuses before the model is called when the person may not ask, or today's budget is spent. */
  async ask(user: RequestUser, message: string, history: ChatTurn[] = []): Promise<AgentReply> {
    if (!this.enabled()) throw new NotFoundException();
    if (!chatAllowed(user)) throw new ForbiddenException('The search agent is for company staff.');
    const text = String(message ?? '').trim();
    const model = geminiModel(this.config);

    if (await this.spentToday() >= this.num('ASSISTANT_DAILY_TOKEN_CEILING', 2_000_000)
      || await this.askedToday(user.id) >= this.num('SEARCH_AGENT_DAILY_PER_PERSON', 100)) {
      const words = await this.byWords(user, text);
      return { ...words, text: `The AI has reached its limit for today. Here is what your words match. ${words.text}`.trim() };
    }

    const started = Date.now();
    const system = systemPrompt(bangkokToday());
    const prompt = buildPrompt(text, history);
    const tokensIn = estimateTokens(system + prompt);
    let plan: AgentPlan | null = null;
    let tokensOut = 0;
    try {
      const out = await generate({
        relayUrl: this.config.get<string>('GEMINI_RELAY_URL') ?? null,
        apiKey: this.config.get<string>('GEMINI_API_KEY') ?? null,
        model, system, prompt, json: true,
      });
      tokensOut = estimateTokens(out);
      plan = parsePlan(out);
      if (!plan) this.logger.warn('search agent: the model answered something that is not a plan; searching the words instead');
    } catch (e) {
      this.logger.error(`search agent call failed with ${model} after ${Date.now() - started}ms: ${(e as Error).message}`);
    }
    const reply = plan ? await this.run(plan, user) : await this.byWords(user, text);
    const latencyMs = Date.now() - started;
    await this.record({ userId: user.id, tool: reply.tool, refused: reply.refused, tokensIn, tokensOut, latencyMs, model });
    this.logger.log(`search agent: ${reply.tool ?? 'words'} via ${reply.via} in ${latencyMs}ms (~${tokensIn} in, ~${tokensOut} out)`);
    return reply;
  }

  /** No plan (the model failed or answered nonsense): the words, searched as the search box searches them. */
  async byWords(user: RequestUser, text: string): Promise<AgentReply> {
    const [pages, records] = [findPages(text, user.role, 4), await this.records(user, text)];
    const cards: AgentCard[] = [...pages, ...records];
    return {
      text: cards.length ? 'These match your words.' : 'Nothing matches those words.',
      cards, action: null, source: null, tool: null, refused: false, via: 'words',
    };
  }

  private async records(user: RequestUser, query: string, type?: string): Promise<RecordCard[]> {
    if (query.trim().length < 2) return [];
    const hits = await this.search.search(query, user);
    return hits.filter((h) => !type || h.type === type).slice(0, 8)
      .map((h): RecordCard => ({ kind: 'record', type: h.type, id: h.id, title: h.title, subtitle: h.subtitle, link: h.link }));
  }

  /**
   * One record by the words for it, through the search box's own search - so a name the person may not
   * see is not found here either. One hit, or one whose name is exactly the words, is it; several are
   * a choice; none is none.
   */
  private async one(user: RequestUser, words: string, type: 'agency' | 'customer'): Promise<{ hit: SearchHit | null; choices: SearchHit[] }> {
    if (words.trim().length < 2) return { hit: null, choices: [] };
    const hits = (await this.search.search(words, user)).filter((h) => h.type === type);
    const w = lower(words);
    const exact = hits.filter((h) => lower(h.title) === w || lower(h.subtitle).endsWith(`· ${w}`));
    if (exact.length === 1) return { hit: exact[0], choices: [] };
    if (hits.length === 1) return { hit: hits[0], choices: [] };
    return { hit: null, choices: hits };
  }

  private reply(tool: ToolName, plan: AgentPlan, r: Partial<AgentReply> & { text?: string }): AgentReply {
    const found = (r.cards?.length ?? 0) > 0 || !!r.action;
    return {
      // the model's lead-in only over something found: over nothing, the server says so in its own words
      text: found ? (plan.reply || r.text || 'Here is what I found.') : (r.text ?? ''),
      cards: r.cards ?? [], action: r.action ?? null, source: r.source ?? null,
      tool, refused: r.refused ?? false, via: 'ai',
    };
  }

  private choose(tool: ToolName, plan: AgentPlan, what: string, choices: SearchHit[]): AgentReply {
    if (!choices.length) return this.reply(tool, plan, { text: `I could not find ${what} by that name among the ones you can open.` });
    return {
      text: `More than one ${what} matches. Which one?`,
      cards: choices.slice(0, 8).map((h): RecordCard => ({ kind: 'record', type: h.type, id: h.id, title: h.title, subtitle: h.subtitle, link: h.link })),
      action: null, source: null, tool, refused: false, via: 'ai',
    };
  }

  /**
   * Run one plan for this person. Public so the role gate can be tested on its own: a tool the role
   * lacks is refused here, before any service is called.
   */
  async run(plan: AgentPlan, user: RequestUser): Promise<AgentReply> {
    const { tool, args } = plan;
    if (!toolAllowed(tool, user?.role)) {
      return { text: 'That is not something I can do for your account.', cards: [], action: null, source: null, tool, refused: true, via: 'ai' };
    }
    try {
      switch (tool) {
        case 'find_pages': {
          const cards = findPages(args.query ?? '', user.role);
          return this.reply(tool, plan, { cards, text: cards.length ? '' : 'I could not find a page by that name.' });
        }
        case 'search_records': {
          const cards = await this.records(user, args.query ?? '', args.type);
          return this.reply(tool, plan, { cards, text: cards.length ? '' : 'Nothing you can open matches that.' });
        }
        case 'agency_figures': return await this.agencyFigures(plan, user);
        case 'customer_card': return await this.customerCard(plan, user);
        case 'my_week': return await this.myWeek(plan, user);
        case 'my_tasks': return await this.myTasks(plan, user);
        case 'prepare_add_task': return await this.prepareTask(plan, user);
        case 'prepare_add_information': return await this.prepareInformation(plan, user);
        case 'prepare_update_task': return await this.prepareUpdate(plan, user);
        case 'none':
        default:
          return { text: HELP_TEXT, cards: [], action: null, source: null, tool, refused: false, via: 'ai' };
      }
    } catch (e) {
      // A refusal from a page's own service is the same answer as "not found": nothing about the record
      // (not even that it exists) goes back to somebody who may not open it.
      if (e instanceof ForbiddenException || e instanceof NotFoundException) {
        return { text: 'I could not find that among the records you can open.', cards: [], action: null, source: null, tool, refused: false, via: 'ai' };
      }
      this.logger.error(`search agent tool ${tool} failed: ${(e as Error).message}`);
      return { text: 'I could not read that just now. Please try again.', cards: [], action: null, source: null, tool, refused: false, via: 'ai' };
    }
  }

  /** The agency's own page's figures: the same call, `GET /agencies/:id/relationship`. */
  private async agencyFigures(plan: AgentPlan, user: RequestUser): Promise<AgentReply> {
    const { hit, choices } = await this.one(user, plan.args.agency ?? '', 'agency');
    if (!hit) return this.choose('agency_figures', plan, 'an agency', choices);
    const r = await this.agencies.relationship(user, hit.id) as Record<string, any>;
    const last = r.lastSale as { date?: string | Date | null; project?: string | null; unit?: string | null } | null;
    return this.reply('agency_figures', plan, {
      cards: [{
        kind: 'figures', title: hit.title, link: hit.link,
        rows: [
          { label: 'Units sold', value: r.unitsSold ?? 0, format: 'count', hint: 'Won deals only' },
          { label: 'Sales value', value: r.salesValue ?? 0, format: 'money', hint: 'Won deals, selling price less discount' },
          last?.date
            ? { label: 'Last sale', value: dayOf(last.date), format: 'date', hint: [last.project ?? 'Project not recorded', last.unit ? `unit ${last.unit}` : null].filter(Boolean).join(' · ') }
            : { label: 'Last sale', value: (r.dealsWon ?? 0) > 0 ? 'Not recorded' : 'None yet', format: 'text' },
          { label: 'Open deals', value: r.openDeals ?? 0, format: 'count' },
          { label: 'Customers brought', value: r.customersBrought ?? 0, format: 'count', hint: 'Leads registered to this agency' },
          { label: 'They visited us', value: r.theyVisitedUs ?? 0, format: 'count' },
          { label: 'We visited them', value: r.visitsWeMade ?? 0, format: 'count', hint: 'Completed visits, not calls' },
          { label: 'Calls / texts we made', value: r.callsWeMade ?? 0, format: 'count' },
        ],
      }],
      source: `The same figures as the agency's own page (Agencies › ${hit.title}).`,
    });
  }

  /** A customer, as their page reads them: `GET /customer-leads/:id`, which refuses what the person may not open. */
  private async customerCard(plan: AgentPlan, user: RequestUser): Promise<AgentReply> {
    const { hit, choices } = await this.one(user, plan.args.customer ?? '', 'customer');
    if (!hit) return this.choose('customer_card', plan, 'a customer', choices);
    const c = await this.customers.get(hit.id, user) as Record<string, any>;
    return this.reply('customer_card', plan, {
      cards: [{
        kind: 'figures', title: String(c.name ?? hit.title), link: `/customers/${hit.id}`,
        rows: [
          { label: 'Looked after by', value: c.ownerName ?? 'Nobody yet', format: 'text' },
          ...(c.closerName ? [{ label: 'Closer', value: String(c.closerName), format: 'text' as const }] : []),
          { label: 'Agency', value: c.agencyName ?? 'Direct', format: 'text' },
          { label: 'Type', value: String(c.primaryType ?? 'lead'), format: 'text' },
          { label: 'Status', value: String(c.status ?? 'active'), format: 'text' },
          { label: 'Phone', value: c.phone || c.mobile || 'Not recorded', format: 'text' },
          { label: 'Bought before', value: c.hasWonDeal ? 'Yes' : 'No', format: 'text' },
        ],
      }],
      source: 'From the customer\'s own page.',
    });
  }

  /** Home's "Your Performance This Week": the same service, the same five counts. */
  private async myWeek(plan: AgentPlan, user: RequestUser): Promise<AgentReply> {
    const c = await this.week.counts(user);
    const everyone = seesEveryDeal(user);
    const whose = everyone ? 'Everyone\'s' : 'Yours';
    return this.reply('my_week', plan, {
      cards: [{
        kind: 'figures', title: 'Your Performance This Week', link: '/home',
        rows: [
          { label: 'General Note', value: c.conversation, format: 'count', hint: `${whose}, notes written` },
          { label: 'Activity', value: c.activity, format: 'count', hint: 'Yours, visit, call and text reports sent' },
          { label: 'New Customer', value: c.newCustomer, format: 'count', hint: `${whose}, customers added` },
          { label: 'Deal', value: c.deal, format: 'count', hint: `${whose}, deals created` },
          { label: 'Task', value: c.task, format: 'count', hint: 'Yours, tasks added or updated' },
        ],
      }],
      source: 'The same counts as Home › Your Performance This Week (the last 7 days).',
    });
  }

  private async openTasks(user: RequestUser): Promise<MyTask[]> {
    return (await this.management.myTasks(user)) as MyTask[];
  }

  private taskCard(t: MyTask): TaskCard {
    return {
      kind: 'task', id: t.id, title: t.title, status: t.status, dueDate: dayOf(t.dueDate),
      overdueDays: t.overdueDays ?? 0, agencyName: t.agencyName ?? null, customerName: t.customerName ?? null,
    };
  }

  /** My Task Plan's list (`GET /management/my-tasks`): the person's open tasks, most urgent first. */
  private async myTasks(plan: AgentPlan, user: RequestUser): Promise<AgentReply> {
    const all = await this.openTasks(user);
    const today = bangkokToday();
    const when = plan.args.when ?? 'open';
    const rows = when === 'overdue' ? all.filter((t) => (t.overdueDays ?? 0) > 0)
      : when === 'today' ? all.filter((t) => dayOf(t.dueDate) === today)
        : all;
    const what = when === 'overdue' ? 'overdue' : when === 'today' ? 'due today' : 'open';
    if (!rows.length) return this.reply('my_tasks', plan, { text: `You have no ${what} tasks.`, source: 'My Task Plan' });
    return {
      text: `Your ${what} tasks: ${rows.length}${rows.length > 8 ? ', the first 8 below' : ''}.`,
      cards: rows.slice(0, 8).map((t) => this.taskCard(t)),
      action: null, source: 'The same list as My Task Plan.', tool: 'my_tasks', refused: false, via: 'ai',
    };
  }

  /**
   * A task for the person themself, as Add task makes it. Agency and customer are found through the
   * search box's search, so only one the person can open goes on it.
   */
  private async prepareTask(plan: AgentPlan, user: RequestUser): Promise<AgentReply> {
    const a = plan.args;
    const title = (a.title ?? '').trim();
    if (title.length < 2) return this.reply('prepare_add_task', plan, { text: 'What should the task say? Tell me in a few words.' });
    const summary: SummaryRow[] = [{ label: 'Task', value: title }, { label: 'For', value: 'You' }];
    const body: { title: string; dueDate?: string; dueTime?: string; priority: 'medium'; visibility: 'managers'; agencyId?: string; customerLeadId?: string; customerName?: string } =
      { title, priority: 'medium', visibility: 'managers' };
    if (a.due) { body.dueDate = a.due; summary.push({ label: 'Due', value: a.due + (a.time ? ` ${a.time}` : '') }); }
    if (a.due && a.time) body.dueTime = a.time;
    if (a.agency) {
      const { hit, choices } = await this.one(user, a.agency, 'agency');
      if (!hit) return this.choose('prepare_add_task', plan, 'an agency', choices);
      body.agencyId = hit.id;
      summary.push({ label: 'Agency', value: hit.title });
    }
    if (a.customer) {
      const { hit, choices } = await this.one(user, a.customer, 'customer');
      if (!hit) return this.choose('prepare_add_task', plan, 'a customer', choices);
      body.customerLeadId = hit.id;
      body.customerName = hit.title;
      summary.push({ label: 'Customer', value: hit.title });
    }
    // a customer's task is a follow-up, and Add task asks its date and time first (followUpWhenWhy)
    const needs = body.customerLeadId && !(body.dueDate && body.dueTime) ? 'A customer\'s task needs a date and a time. Tap Edit to add them.' : null;
    return {
      text: plan.reply ?? 'Please check this task before you confirm.',
      cards: [], source: null, tool: 'prepare_add_task', refused: false, via: 'ai',
      action: { kind: 'add_task', summary, body, needs },
    };
  }

  /** Add information, filled in: Confirm opens the usual form with these (owner, 2027-01-01). */
  private async prepareInformation(plan: AgentPlan, user: RequestUser): Promise<AgentReply> {
    const a = plan.args;
    if (!a.type) return this.reply('prepare_add_information', plan, { text: 'What kind of report is it: a call, a text, a visit, a customer brought, an orientation?' });
    const type = a.type as InfoType;
    const summary: SummaryRow[] = [{ label: 'Type', value: INFO_TYPES[type] }];
    let agencyId: string | null = null;
    if (a.agency) {
      const { hit, choices } = await this.one(user, a.agency, 'agency');
      if (!hit) return this.choose('prepare_add_information', plan, 'an agency', choices);
      agencyId = hit.id;
      summary.push({ label: 'Agency', value: hit.title });
    }
    if (a.note) summary.push({ label: 'Note', value: a.note });
    return {
      text: plan.reply ?? 'Confirm opens Add information with this filled in. Check it there and save.',
      cards: [], source: null, tool: 'prepare_add_information', refused: false, via: 'ai',
      action: { kind: 'add_information', summary, prefill: { type, agencyId, note: a.note ?? '' } },
    };
  }

  /** One of the person's own open tasks; Confirm opens its Update box (status, report, @tag). */
  private async prepareUpdate(plan: AgentPlan, user: RequestUser): Promise<AgentReply> {
    const ws = lower(plan.args.task).split(/\s+/).filter((w) => w.length > 1);
    if (!ws.length) return this.reply('prepare_update_task', plan, { text: 'Which task? Tell me words from its title.' });
    const all = await this.openTasks(user);
    const hits = all.filter((t) => ws.every((w) => lower(t.title).includes(w)));
    if (!hits.length) return this.reply('prepare_update_task', plan, { text: 'None of your open tasks has those words in its title.' });
    if (hits.length > 1) {
      return {
        text: 'More than one of your tasks matches. Which one?',
        cards: hits.slice(0, 8).map((t) => this.taskCard(t)),
        action: null, source: null, tool: 'prepare_update_task', refused: false, via: 'ai',
      };
    }
    const t = hits[0];
    const summary: SummaryRow[] = [
      { label: 'Task', value: t.title },
      { label: 'Status now', value: t.status.replace(/_/g, ' ') },
      ...(t.dueDate ? [{ label: 'Due', value: dayOf(t.dueDate) as string }] : []),
    ];
    return {
      text: plan.reply ?? 'Confirm opens the task\'s Update box: change its status, write a report or tag somebody.',
      cards: [], source: null, tool: 'prepare_update_task', refused: false, via: 'ai',
      action: { kind: 'update_task', summary, taskId: t.id, title: t.title },
    };
  }
}
