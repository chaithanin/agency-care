import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationService } from '../notification/notification.service';
import { CatchCron } from '../common/catch-cron';
import { can } from '../common/role-access';
import type { RequestUser } from '../common/current-user.decorator';
import { MetaLeadsService } from '../integrations/meta/meta-leads.service';
import { bangkokDay } from './marketing-center.service';
import {
  Decision, PLANNER_ROLES, SCOPES, STEP_ROLES, Scope, Step, afterDecision, afterEdit, alertLevel, cleanSpec, currentDecisions,
  draftProblems, monthlyCeilingSatang, nextStep, periodOf, toBaht, toSatang, whyNotDecider, type PlanState,
} from './marketing-plan.rules';

export const APPROVAL_NEEDED_KEY = 'marketing_approval_needed';
export const APPROVAL_DECIDED_KEY = 'marketing_approval_decided';
export const BUDGET_ALERT_KEY = 'marketing_budget_alert';

type Kind = 'budget' | 'ad_draft';
const LINK: Record<Kind, string> = { budget: '/marketing/budgets', ad_draft: '/marketing/drafts' };

/**
 * Marketing Center phase 3 (2026-11-27): budgets, ad drafts and the two-step approval of both.
 *
 * Nothing here calls Meta except to LIST the instant forms on an enabled Page for the editor. A
 * draft that both steps approved waits for phase 4 to publish it.
 */
@Injectable()
export class MarketingPlanService {
  private readonly logger = new Logger(MarketingPlanService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notif: NotificationService,
    private readonly leads: MetaLeadsService,
  ) {}

  private assertPlanner(user: RequestUser) {
    if (!can(user, PLANNER_ROLES)) throw new ForbiddenException('Only marketing staff and managers plan campaigns');
  }

  // ── people ───────────────────────────────────────────────────────────────────────────────────

  private async names(ids: string[]): Promise<Map<string, string>> {
    const u = [...new Set(ids.filter(Boolean))];
    if (!u.length) return new Map();
    const rows = await this.prisma.user.findMany({ where: { id: { in: u } }, select: { id: true, name: true } });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** Everyone who may decide `step`, minus the people the rules say may not. */
  private async decidersFor(step: Step, createdById: string, decisions: Decision[]): Promise<string[]> {
    const roles = [...STEP_ROLES[step]] as never[];
    const rows = await this.prisma.user.findMany({
      where: { isActive: true, OR: [{ role: { in: roles } }, { activeRole: { in: roles } }] },
      select: { id: true, role: true, activeRole: true },
    });
    return rows.filter((u) => !whyNotDecider(u as never, step, createdById, decisions)).map((u) => u.id);
  }

  private async tell(key: string, userIds: string[], title: string, body: string, kind: Kind) {
    for (const id of [...new Set(userIds)]) {
      await this.notif.createInAppFor(key, id, title, body, 'marketing', LINK[kind]).catch((e) => this.logger.warn(`notify ${key}: ${(e as Error).message}`));
    }
  }

  private async decisionsOf(kind: Kind, ids: string[]) {
    if (!ids.length) return new Map<string, (Decision & { note: string | null; createdAt: Date })[]>();
    const rows = await this.prisma.marketingApproval.findMany({ where: { subjectKind: kind, subjectId: { in: ids } }, orderBy: { createdAt: 'asc' } });
    const by = new Map<string, (Decision & { note: string | null; createdAt: Date })[]>();
    for (const r of rows) by.set(r.subjectId, [...(by.get(r.subjectId) ?? []), r]);
    return by;
  }

  /** The approval part every row carries: where it is, who decided what, and whether I can decide now. */
  private chain(
    me: RequestUser, state: string, version: number, createdById: string,
    all: (Decision & { note: string | null; createdAt: Date })[], names: Map<string, string>,
  ) {
    const cur = currentDecisions(all, version);
    const step = state === 'pending' ? nextStep(cur) : null;
    const why = step ? whyNotDecider(me, step, createdById, cur) : 'Nothing is waiting for a decision';
    return {
      waitingStep: step,
      canDecide: !!step && !why,
      cannotDecideBecause: step ? why : null,
      history: all.map((d) => ({
        version: d.version, step: d.step, decision: d.decision, note: d.note, at: d.createdAt,
        by: names.get(d.deciderId) ?? 'Unknown', current: d.version === version,
      })),
    };
  }

  // ── spend ────────────────────────────────────────────────────────────────────────────────────

  /** What Meta reports was spent in a scope between two days, in satang. Meta's figure, not ours. */
  private async spentSatang(scopeKind: string, scopeId: string, from: string, to: string): Promise<number> {
    const where: Record<string, unknown> = { level: 'campaign', date: { gte: from, lte: to } };
    if (scopeKind === 'account') where.accountId = scopeId;
    if (scopeKind === 'campaign') where.campaignId = scopeId;
    const s = await this.prisma.metaAdInsight.aggregate({ where, _sum: { spend: true } });
    return Math.round(Number(s._sum.spend ?? 0) * 100);
  }

  // ── budgets ──────────────────────────────────────────────────────────────────────────────────

  async budgets(me: RequestUser, periodRaw?: string) {
    const month = bangkokDay(0).slice(0, 7);
    const p = periodOf(periodRaw ?? month);
    if (!p) throw new BadRequestException('A period is YYYY-MM or YYYY');
    // a month also shows its year's budgets; a year shows its months too
    const periods = p.period.length === 7 ? [p.period, p.period.slice(0, 4)] : [p.period, ...Array.from({ length: 12 }, (_, i) => `${p.period}-${String(i + 1).padStart(2, '0')}`)];
    const rows = await this.prisma.marketingBudget.findMany({ where: { period: { in: periods }, state: { not: 'archived' } }, orderBy: [{ period: 'asc' }, { scopeKind: 'asc' }, { scopeName: 'asc' }] });
    const decisions = await this.decisionsOf('budget', rows.map((r) => r.id));
    const names = await this.names([...rows.map((r) => r.createdById), ...[...decisions.values()].flat().map((d) => d.deciderId)]);
    const today = bangkokDay(0);
    const out = [];
    for (const r of rows) {
      const rp = periodOf(r.period)!;
      const spent = await this.spentSatang(r.scopeKind, r.scopeId, rp.from, rp.to < today ? rp.to : today);
      const approved = r.approvedSatang == null ? null : Number(r.approvedSatang);
      out.push({
        id: r.id, period: r.period, scopeKind: r.scopeKind, scopeId: r.scopeId, scopeName: r.scopeName,
        amount: toBaht(r.amountSatang), approvedAmount: toBaht(approved), note: r.note, state: r.state, version: r.version,
        spent: toBaht(spent), usedPct: approved ? Math.round((spent / approved) * 1000) / 10 : null, alert: alertLevel(spent, approved),
        createdBy: names.get(r.createdById) ?? 'Unknown', mine: r.createdById === me.id, submittedAt: r.submittedAt, approvedAt: r.approvedAt,
        ...this.chain(me, r.state, r.version, r.createdById, decisions.get(r.id) ?? [], names),
      });
    }
    const accounts = await this.prisma.metaAsset.findMany({ where: { kind: 'ad_account', enabled: true }, select: { metaId: true, name: true, label: true } }).catch(() => []);
    return { period: p.period, budgets: out, accounts: accounts.map((a) => ({ id: a.metaId, name: a.label || a.name })) };
  }

  private async scopeOf(kindRaw: unknown, idRaw: unknown): Promise<{ scopeKind: Scope; scopeId: string; scopeName: string }> {
    const scopeKind = (SCOPES as readonly string[]).includes(String(kindRaw)) ? (String(kindRaw) as Scope) : null;
    if (!scopeKind) throw new BadRequestException('A budget is for all of Meta, one ad account, or one campaign');
    if (scopeKind === 'all') return { scopeKind, scopeId: '', scopeName: 'All ad accounts' };
    const id = typeof idRaw === 'string' ? idRaw.trim().replace(/^act_/, '') : '';
    if (!/^\d+$/.test(id)) throw new BadRequestException('Choose the ad account or campaign');
    if (scopeKind === 'account') {
      const a = await this.prisma.metaAsset.findUnique({ where: { kind_metaId: { kind: 'ad_account', metaId: id } } });
      if (!a) throw new BadRequestException('That ad account is not on Settings → Meta');
      return { scopeKind, scopeId: id, scopeName: a.label || a.name };
    }
    const c = await this.prisma.metaAdObject.findUnique({ where: { level_metaId: { level: 'campaign', metaId: id } } });
    if (!c) throw new BadRequestException('That campaign is not in the mirror');
    return { scopeKind, scopeId: id, scopeName: c.name };
  }

  async createBudget(me: RequestUser, body: { period?: unknown; scopeKind?: unknown; scopeId?: unknown; amount?: unknown; note?: unknown }) {
    this.assertPlanner(me);
    const p = periodOf(body.period);
    if (!p) throw new BadRequestException('A period is YYYY-MM or YYYY');
    const amount = toSatang(body.amount);
    if (!amount) throw new BadRequestException('The amount must be more than 0 baht');
    const scope = await this.scopeOf(body.scopeKind, body.scopeId);
    const exists = await this.prisma.marketingBudget.findUnique({ where: { period_scopeKind_scopeId: { period: p.period, scopeKind: scope.scopeKind, scopeId: scope.scopeId } } });
    if (exists && exists.state !== 'archived') throw new ConflictException(`There is already a budget for ${scope.scopeName} in ${p.period} — change that one`);
    const data = { period: p.period, ...scope, amountSatang: BigInt(amount), note: typeof body.note === 'string' ? body.note.trim().slice(0, 1000) || null : null, createdById: me.id };
    const row = exists
      // an archived one is brought back as a new version, so its old decisions do not count
      ? await this.prisma.marketingBudget.update({ where: { id: exists.id }, data: { ...data, state: 'draft', version: exists.version + 1, approvedSatang: null, approvedAt: null, submittedAt: null, alertedPct: 0 } })
      : await this.prisma.marketingBudget.create({ data });
    this.audit.log(me.id, 'create', 'marketing_budget', row.id, { period: p.period, scope: scope.scopeName, amount: amount / 100 });
    return { id: row.id };
  }

  async updateBudget(me: RequestUser, id: string, body: { amount?: unknown; note?: unknown }) {
    this.assertPlanner(me);
    const r = await this.prisma.marketingBudget.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Budget not found');
    const next = afterEdit(r.state as PlanState, r.version);
    if (!next) throw new BadRequestException('An archived budget cannot be changed');
    const data: Record<string, unknown> = { ...next, submittedAt: next.state === 'draft' ? null : r.submittedAt };
    if (body.amount !== undefined) {
      const amount = toSatang(body.amount);
      if (!amount) throw new BadRequestException('The amount must be more than 0 baht');
      data.amountSatang = BigInt(amount);
    }
    if (body.note !== undefined) data.note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) || null : null;
    // approvedSatang stays: until the new amount is approved, spend is still checked against the old one
    const done = await this.prisma.marketingBudget.updateMany({ where: { id, version: r.version, state: r.state }, data });
    if (!done.count) throw new ConflictException('Someone changed this budget just now — reload');
    this.audit.log(me.id, 'update', 'marketing_budget', id, { from: { state: r.state, version: r.version }, to: next });
    return { ok: true, ...next };
  }

  // ── drafts ───────────────────────────────────────────────────────────────────────────────────

  async drafts(me: RequestUser, stateRaw?: string) {
    const where = stateRaw && stateRaw !== 'all' ? { state: stateRaw } : { state: { not: 'archived' } };
    const rows = await this.prisma.adDraft.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 300 });
    const decisions = await this.decisionsOf('ad_draft', rows.map((r) => r.id));
    const names = await this.names([...rows.map((r) => r.createdById), ...[...decisions.values()].flat().map((d) => d.deciderId)]);
    return {
      drafts: rows.map((r) => {
        const spec = cleanSpec(r.spec);
        return {
          id: r.id, name: r.name, accountId: r.accountId, objective: spec.campaign.objective, ads: spec.ads.length,
          dailyBudget: toBaht(spec.adset.dailyBudgetSatang), lifetimeBudget: toBaht(spec.adset.lifetimeBudgetSatang),
          state: r.state, version: r.version, createdBy: names.get(r.createdById) ?? 'Unknown', mine: r.createdById === me.id,
          updatedAt: r.updatedAt, submittedAt: r.submittedAt, approvedAt: r.approvedAt, metaCampaignId: r.metaCampaignId,
          ...this.chain(me, r.state, r.version, r.createdById, decisions.get(r.id) ?? [], names),
        };
      }),
    };
  }

  /** The budget check shown on a draft: what it could spend in a month against what is approved. */
  private async budgetCheck(accountId: string, spec: ReturnType<typeof cleanSpec>) {
    const start = spec.adset.startTime ? bangkokDay(0, Date.parse(spec.adset.startTime)) : bangkokDay(0);
    const month = start.slice(0, 7);
    const mp = periodOf(month)!;
    const ceiling = monthlyCeilingSatang(spec, Number(mp.to.slice(8)));
    const budgets = await this.prisma.marketingBudget.findMany({
      where: { period: month, state: { not: 'archived' }, OR: [{ scopeKind: 'all' }, { scopeKind: 'account', scopeId: accountId }] },
    });
    const lines = [];
    for (const b of budgets) {
      const approved = b.approvedSatang == null ? null : Number(b.approvedSatang);
      const spent = await this.spentSatang(b.scopeKind, b.scopeId, mp.from, mp.to);
      lines.push({
        budget: b.scopeName, period: b.period, approved: toBaht(approved), spent: toBaht(spent),
        left: approved == null ? null : toBaht(Math.max(0, approved - spent)),
        fits: approved == null ? null : spent + ceiling <= approved,
      });
    }
    return { month, ceiling: toBaht(ceiling), budgets: lines };
  }

  async draft(me: RequestUser, id: string) {
    const r = await this.prisma.adDraft.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Draft not found');
    const spec = cleanSpec(r.spec);
    const decisions = await this.decisionsOf('ad_draft', [id]);
    const names = await this.names([r.createdById, ...(decisions.get(id) ?? []).map((d) => d.deciderId)]);
    return {
      id: r.id, name: r.name, accountId: r.accountId, spec, state: r.state, version: r.version,
      createdBy: names.get(r.createdById) ?? 'Unknown', mine: r.createdById === me.id,
      createdAt: r.createdAt, updatedAt: r.updatedAt, submittedAt: r.submittedAt, approvedAt: r.approvedAt,
      metaCampaignId: r.metaCampaignId, publishedAt: r.publishedAt,
      problems: draftProblems(spec),
      budgetCheck: await this.budgetCheck(r.accountId, spec),
      ...this.chain(me, r.state, r.version, r.createdById, decisions.get(id) ?? [], names),
    };
  }

  private async assertAccount(accountId: unknown): Promise<string> {
    const id = typeof accountId === 'string' ? accountId.trim().replace(/^act_/, '') : '';
    const a = /^\d+$/.test(id) ? await this.prisma.metaAsset.findUnique({ where: { kind_metaId: { kind: 'ad_account', metaId: id } } }) : null;
    if (!a || !a.enabled) throw new BadRequestException('Choose an ad account that is enabled on Settings → Meta');
    return id;
  }

  async createDraft(me: RequestUser, body: { accountId?: unknown; spec?: unknown }) {
    this.assertPlanner(me);
    const accountId = await this.assertAccount(body.accountId);
    const spec = cleanSpec(body.spec);
    const row = await this.prisma.adDraft.create({
      data: { name: spec.campaign.name || 'Untitled campaign', accountId, spec: spec as never, createdById: me.id },
    });
    this.audit.log(me.id, 'create', 'ad_draft', row.id, { name: row.name, accountId });
    return { id: row.id };
  }

  async updateDraft(me: RequestUser, id: string, body: { accountId?: unknown; spec?: unknown }) {
    this.assertPlanner(me);
    const r = await this.prisma.adDraft.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Draft not found');
    const next = afterEdit(r.state as PlanState, r.version);
    if (!next) throw new BadRequestException(r.state === 'published' ? 'A published campaign is changed from the campaign itself' : 'An archived draft cannot be changed');
    const spec = body.spec === undefined ? cleanSpec(r.spec) : cleanSpec(body.spec);
    const accountId = body.accountId === undefined ? r.accountId : await this.assertAccount(body.accountId);
    const done = await this.prisma.adDraft.updateMany({
      where: { id, version: r.version, state: r.state },
      data: { ...next, accountId, spec: spec as never, name: spec.campaign.name || r.name, submittedAt: next.state === 'draft' ? null : r.submittedAt, approvedAt: null },
    });
    if (!done.count) throw new ConflictException('Someone changed this draft just now — reload');
    this.audit.log(me.id, 'update', 'ad_draft', id, { from: { state: r.state, version: r.version }, to: next });
    return { ok: true, ...next };
  }

  // ── the chain, for both kinds ────────────────────────────────────────────────────────────────

  private async subject(kind: Kind, id: string) {
    const r = kind === 'budget'
      ? await this.prisma.marketingBudget.findUnique({ where: { id } })
      : await this.prisma.adDraft.findUnique({ where: { id } });
    if (!r) throw new NotFoundException(kind === 'budget' ? 'Budget not found' : 'Draft not found');
    const title = 'scopeName' in r ? `Budget ${r.scopeName} ${r.period}` : `Ad draft “${r.name}”`;
    return { r, title };
  }

  private async setState(kind: Kind, id: string, where: { version: number; state: string }, data: Record<string, unknown>, tx = this.prisma) {
    const done = kind === 'budget'
      ? await tx.marketingBudget.updateMany({ where: { id, ...where }, data })
      : await tx.adDraft.updateMany({ where: { id, ...where }, data });
    if (!done.count) throw new ConflictException('Someone changed this just now — reload');
  }

  /** Send for approval. A rejected item goes again as a new version, so the old "no" does not count. */
  async submit(me: RequestUser, kind: Kind, id: string) {
    this.assertPlanner(me);
    const { r, title } = await this.subject(kind, id);
    if (r.state !== 'draft' && r.state !== 'rejected') throw new BadRequestException(r.state === 'pending' ? 'It is already waiting for approval' : `A ${r.state} item is not sent for approval`);
    if (kind === 'ad_draft') {
      const problems = draftProblems(cleanSpec((r as { spec: unknown }).spec));
      if (problems.length) throw new BadRequestException(`Not ready: ${problems.join('; ')}`);
    }
    const version = r.state === 'rejected' ? r.version + 1 : r.version;
    await this.setState(kind, id, { version: r.version, state: r.state }, { state: 'pending', version, submittedAt: new Date() });
    this.audit.log(me.id, 'update', kind === 'budget' ? 'marketing_budget' : 'ad_draft', id, { action: 'submit', version });
    await this.tell(APPROVAL_NEEDED_KEY, await this.decidersFor(1, r.createdById, []), 'Waiting for your approval (step 1)', `${title} — sent by ${me.name}`, kind);
    return { ok: true, state: 'pending', version };
  }

  async decide(me: RequestUser, kind: Kind, id: string, body: { decision?: unknown; note?: unknown }) {
    const decision = body.decision === 'approved' || body.decision === 'rejected' ? body.decision : null;
    if (!decision) throw new BadRequestException('Approve or reject');
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) || null : null;
    if (decision === 'rejected' && !note) throw new BadRequestException('Say why it is rejected, so it can be fixed');
    const { r, title } = await this.subject(kind, id);
    if (r.state !== 'pending') throw new BadRequestException('Nothing is waiting for a decision');
    const all = await this.prisma.marketingApproval.findMany({ where: { subjectKind: kind, subjectId: id } });
    const cur = currentDecisions(all, r.version);
    const step = nextStep(cur);
    if (!step) throw new BadRequestException('Nothing is waiting for a decision');
    const why = whyNotDecider(me, step, r.createdById, cur);
    if (why) throw new ForbiddenException(why);
    const state = afterDecision(step, decision);
    const extra: Record<string, unknown> = { state };
    if (state === 'approved') {
      extra.approvedAt = new Date();
      if (kind === 'budget') { extra.approvedSatang = (r as { amountSatang: bigint }).amountSatang; extra.alertedPct = 0; }
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.marketingApproval.create({ data: { subjectKind: kind, subjectId: id, version: r.version, step, decision, note, deciderId: me.id } });
        await this.setState(kind, id, { version: r.version, state: 'pending' }, extra, tx as never);
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('Someone decided this step just now — reload');
      throw e;
    }
    this.audit.log(me.id, 'approve', kind === 'budget' ? 'marketing_budget' : 'ad_draft', id, { decision, step, version: r.version, note });

    const word = decision === 'approved' ? 'approved' : 'rejected';
    await this.tell(APPROVAL_DECIDED_KEY, [r.createdById], `Step ${step} ${word}`, `${title} — ${word} by ${me.name}${note ? `: ${note}` : ''}`, kind);
    if (state === 'pending') {
      const now = [...cur, { step, decision, deciderId: me.id, version: r.version }];
      await this.tell(APPROVAL_NEEDED_KEY, await this.decidersFor(2, r.createdById, now), 'Waiting for your approval (step 2)', `${title} — step 1 approved by ${me.name}`, kind);
    }
    return { ok: true, state, step };
  }

  /** Put away. Approved budgets stop counting; a published draft is not archived here. */
  async archive(me: RequestUser, kind: Kind, id: string) {
    this.assertPlanner(me);
    const { r } = await this.subject(kind, id);
    if (r.state === 'archived') return { ok: true };
    if (r.state === 'published') throw new BadRequestException('A published campaign is paused or ended at the campaign, not archived here');
    await this.setState(kind, id, { version: r.version, state: r.state }, { state: 'archived' });
    this.audit.log(me.id, 'update', kind === 'budget' ? 'marketing_budget' : 'ad_draft', id, { action: 'archive', from: r.state });
    return { ok: true };
  }

  /** What is waiting for ME, for the badge and the "Waiting for me" list. */
  async waiting(me: RequestUser) {
    const [b, d] = await Promise.all([
      this.prisma.marketingBudget.findMany({ where: { state: 'pending' } }),
      this.prisma.adDraft.findMany({ where: { state: 'pending' } }),
    ]);
    const [db, dd] = await Promise.all([this.decisionsOf('budget', b.map((x) => x.id)), this.decisionsOf('ad_draft', d.map((x) => x.id))]);
    const mine = (createdById: string, version: number, all: Decision[]) => {
      const cur = currentDecisions(all, version);
      const step = nextStep(cur);
      return step && !whyNotDecider(me, step, createdById, cur) ? step : null;
    };
    return {
      budgets: b.flatMap((x) => { const s = mine(x.createdById, x.version, db.get(x.id) ?? []); return s ? [{ id: x.id, title: `${x.scopeName} ${x.period}`, step: s }] : []; }),
      drafts: d.flatMap((x) => { const s = mine(x.createdById, x.version, dd.get(x.id) ?? []); return s ? [{ id: x.id, title: x.name, step: s }] : []; }),
    };
  }

  /** What the editor offers: enabled ad accounts, Pages and Instagram accounts. */
  async options() {
    const rows = await this.prisma.metaAsset.findMany({ where: { kind: { in: ['ad_account', 'page', 'instagram'] }, enabled: true, visible: true }, orderBy: { name: 'asc' } }).catch(() => []);
    const pick = (k: string) => rows.filter((r) => r.kind === k).map((r) => ({ id: r.metaId, name: r.label || r.name, parentId: r.parentId, currency: r.currency }));
    return { adAccounts: pick('ad_account'), pages: pick('page'), instagram: pick('instagram') };
  }

  forms(pageId: string) {
    return this.leads.forms(pageId);
  }

  // ── alerts ───────────────────────────────────────────────────────────────────────────────────

  /**
   * Every hour: an approved budget whose spend has crossed 50, 80 or 100 % since the last alert tells
   * its creator and the step-1 approvers once per line. Meta's spend lags by hours; this is a warning,
   * not a stop — phase 4's publishing is what refuses to go over.
   */
  @Cron('17 * * * *')
  @CatchCron()
  async alerts() {
    const today = bangkokDay(0);
    const rows = await this.prisma.marketingBudget.findMany({ where: { state: 'approved', period: { in: [today.slice(0, 7), today.slice(0, 4)] } } });
    let sent = 0;
    for (const r of rows) {
      const p = periodOf(r.period)!;
      const spent = await this.spentSatang(r.scopeKind, r.scopeId, p.from, today);
      const level = alertLevel(spent, r.approvedSatang == null ? null : Number(r.approvedSatang));
      if (level <= r.alertedPct) continue;
      const claimed = await this.prisma.marketingBudget.updateMany({ where: { id: r.id, alertedPct: r.alertedPct }, data: { alertedPct: level } });
      if (!claimed.count) continue;
      const managers = await this.decidersFor(1, '', []);
      await this.tell(
        BUDGET_ALERT_KEY, [r.createdById, ...managers],
        level >= 100 ? 'Budget used up' : `Budget ${level}% used`,
        `${r.scopeName} ${r.period}: THB ${(spent / 100).toLocaleString('en-US')} of THB ${(Number(r.approvedSatang) / 100).toLocaleString('en-US')} (Meta's figure)`,
        'budget',
      );
      sent += 1;
    }
    return { budgets: rows.length, sent };
  }
}
