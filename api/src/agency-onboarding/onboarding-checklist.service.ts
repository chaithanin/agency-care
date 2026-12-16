import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ONBOARDING_PHASES } from './onboarding-catalogue';
import { OnboardingActor, assertCan, can } from './onboarding-permissions';
import {
  ChecklistTopicRow, cleanTopicInput, editorRows, endOf, newTopicKey, orderPlan, topicChanges,
} from './onboarding-checklist.rules';

/** The audit entity of a topic change: the Onboarding page's History lists it beside the onboardings'. */
export const CHECKLIST_ENTITY = 'onboarding_checklist';

const ROW = { id: true, key: true, label: true, phase: true, section: true, mandatory: true, sortOrder: true, retiredAt: true } as const;

/**
 * The Onboarding checklist topics (owner, 2026-12-15, #44): every signed-in person reads them, managers
 * (and admins) add, rename, reorder and retire them. The rules - and why no tick is ever rewritten - are
 * in onboarding-checklist.rules.ts. Each change is one History line per field that moved.
 */
@Injectable()
export class OnboardingChecklistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** A missing table (the migration has not run) as a sentence, not a stack trace. */
  private async rows(): Promise<ChecklistTopicRow[]> {
    try {
      return await this.prisma.onboardingChecklistTopic.findMany({ select: ROW });
    } catch {
      throw new ServiceUnavailableException('The checklist topics are not set up yet. Try again in a few minutes');
    }
  }

  async list(actor: OnboardingActor) {
    return {
      topics: editorRows(await this.rows()),
      phases: ONBOARDING_PHASES,
      can: { edit: can(actor, 'editChecklist') },
    };
  }

  async create(actor: OnboardingActor, body: unknown) {
    assertCan(actor, 'editChecklist', 'change the checklist topics');
    const clean = cleanTopicInput(body, true);
    if ('error' in clean) throw new BadRequestException(clean.error);
    const p = clean.patch;
    const rows = await this.rows();
    const made = await this.prisma.onboardingChecklistTopic.create({
      data: {
        key: newTopicKey(), label: p.label!, phase: p.phase!, section: p.section ?? null, mandatory: !!p.mandatory,
        sortOrder: endOf(rows, p.phase!), createdById: actor.userId || null, updatedById: actor.userId || null,
      },
      select: ROW,
    });
    await this.log(actor, 'create', made.id, 'Topic added', null, `${made.label} (Phase ${made.phase}${made.mandatory ? ', required' : ''})`);
    return this.list(actor);
  }

  async update(actor: OnboardingActor, id: string, body: unknown) {
    assertCan(actor, 'editChecklist', 'change the checklist topics');
    const clean = cleanTopicInput(body, false);
    if ('error' in clean) throw new BadRequestException(clean.error);
    const p = clean.patch;
    const rows = await this.rows();
    const before = rows.find((r) => r.id === id);
    if (!before) throw new NotFoundException('That topic no longer exists');
    const changes = topicChanges(before, p);
    if (!changes.length) return this.list(actor);

    const movedPhase = p.phase !== undefined && p.phase !== before.phase;
    await this.prisma.onboardingChecklistTopic.update({
      where: { id },
      data: {
        ...(p.label !== undefined ? { label: p.label } : {}),
        ...(p.section !== undefined ? { section: p.section } : {}),
        ...(p.mandatory !== undefined ? { mandatory: p.mandatory } : {}),
        // to the end of its new phase, so it does not land on another topic's place
        ...(movedPhase ? { phase: p.phase, sortOrder: endOf(rows, p.phase!) } : {}),
        ...(p.retired !== undefined ? (p.retired
          ? { retiredAt: before.retiredAt ?? new Date(), retiredById: actor.userId || null }
          : { retiredAt: null, retiredById: null }) : {}),
        updatedById: actor.userId || null,
      },
    });
    for (const c of changes) await this.log(actor, 'update', id, `${before.label} · ${c.field}`, c.before, c.after);
    return this.list(actor);
  }

  /** One phase's topics in a new order: `ids` is every topic of that phase, retired ones too. */
  async reorder(actor: OnboardingActor, phase: unknown, ids: unknown) {
    assertCan(actor, 'editChecklist', 'change the checklist topics');
    const rows = await this.rows();
    const plan = orderPlan(rows, Number(phase), ids);
    if ('error' in plan) throw new BadRequestException(plan.error);
    const moved = plan.order.filter((o) => rows.find((r) => r.id === o.id)?.sortOrder !== o.sortOrder);
    if (moved.length) {
      await this.prisma.$transaction(moved.map((o) => this.prisma.onboardingChecklistTopic.update({
        where: { id: o.id }, data: { sortOrder: o.sortOrder, updatedById: actor.userId || null },
      })));
      await this.log(actor, 'update', `phase-${Number(phase)}`, `Phase ${Number(phase)} · Order`, null,
        plan.order.map((o) => rows.find((r) => r.id === o.id)?.label ?? o.id).join(' → '));
    }
    return this.list(actor);
  }

  private async log(actor: OnboardingActor, action: 'create' | 'update', entityId: string, field: string, before: unknown, after: unknown) {
    await this.audit.log(actor.userId || undefined, action, CHECKLIST_ENTITY, entityId, {
      kind: 'changed', field, before: before ?? null, after: after ?? null, role: actor.role,
    });
  }
}
