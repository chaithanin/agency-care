import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { InboxPipeline, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { OnlineSaleService } from '../online-sale/online-sale.service';
import type { RequestUser } from '../common/current-user.decorator';
import { InboxIntakeService } from './inbox-intake.service';
import { CUSTOMER, InboxService, dayOf, nameOf } from './inbox.service';
import { DEFAULT_PIPELINE, DEFAULT_PIPELINE_ID, VISIBLE, cleanPipeline, followUpOf, phonePart, stagesOf, subjectKeyOf } from './inbox.rules';

/** A board shows this many people; it says so when there are more. */
const CARDS = 1000;

/**
 * The Inbox's boards ("Pipeline"). People are put on one by hand and moved from stage to stage. It is
 * the team's own view of its conversations: moving somebody here changes neither the customer's stage
 * nor any deal.
 */
@Injectable()
export class InboxBoardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly online: OnlineSaleService,
    private readonly inbox: InboxService,
    private readonly intake: InboxIntakeService,
  ) {}

  private shape(p: InboxPipeline) { return { id: p.id, name: p.name, stages: stagesOf(p.stages) }; }

  /** Every template. The first person to look finds "Sales" ready. */
  async pipelines(user: RequestUser) {
    await this.online.viewer(user);
    const list = () => this.prisma.inboxPipeline.findMany({ orderBy: { createdAt: 'asc' } });
    let rows = await list();
    if (!rows.length) {
      // a fixed id: two people looking at once make one board, not two
      await this.prisma.inboxPipeline.createMany({ data: [{ id: DEFAULT_PIPELINE_ID, name: DEFAULT_PIPELINE.name, stages: DEFAULT_PIPELINE.stages as unknown as Prisma.InputJsonValue }], skipDuplicates: true });
      rows = await list();
    }
    return rows.map((p) => this.shape(p));
  }

  private async pipeline(user: RequestUser, id: string) {
    await this.online.viewer(user);
    const p = await this.prisma.inboxPipeline.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('This template is not here any more');
    return this.shape(p);
  }

  private async clean(body: { name?: unknown; stages?: unknown }, exceptId?: string) {
    const p = cleanPipeline(body ?? {}, () => randomUUID());
    if ('error' in p) throw new BadRequestException(p.error);
    const same = await this.prisma.inboxPipeline.findFirst({ where: { name: { equals: p.name, mode: 'insensitive' }, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true } });
    if (same) throw new ConflictException(`There is already a template called "${p.name}"`);
    return p;
  }

  async create(user: RequestUser, body: { name?: unknown; stages?: unknown }) {
    await this.online.viewer(user);
    const p = await this.clean(body);
    const row = await this.prisma.inboxPipeline.create({ data: { name: p.name, stages: p.stages as unknown as Prisma.InputJsonValue, createdById: user.id } });
    this.inbox.log(user, 'create', 'inbox_pipeline', row.id, p.name, { stages: [null, p.stages.map((s) => s.name)] });
    this.intake.changed();
    return this.shape(row);
  }

  /** A stage that still has people in it cannot be removed: they would be on no stage at all. */
  async save(user: RequestUser, id: string, body: { name?: unknown; stages?: unknown }) {
    const before = await this.pipeline(user, id);
    const p = await this.clean(body, id);
    const gone = before.stages.filter((s) => !p.stages.some((x) => x.id === s.id));
    if (gone.length) {
      const held = await this.prisma.inboxCard.groupBy({ by: ['stageId'], where: { pipelineId: id, stageId: { in: gone.map((s) => s.id) } }, _count: { _all: true } });
      const stage = gone.find((s) => held.some((h) => h.stageId === s.id));
      if (stage) throw new BadRequestException(`Move the people out of "${stage.name}" before you remove it`);
    }
    const row = await this.prisma.inboxPipeline.update({ where: { id }, data: { name: p.name, stages: p.stages as unknown as Prisma.InputJsonValue } });
    const diff: Record<string, [unknown, unknown]> = {};
    if (before.name !== p.name) diff.name = [before.name, p.name];
    const names = (s: { name: string }[]) => s.map((x) => x.name);
    if (names(before.stages).join('\n') !== names(p.stages).join('\n')) diff.stages = [names(before.stages), names(p.stages)];
    if (Object.keys(diff).length) this.inbox.log(user, 'update', 'inbox_pipeline', id, p.name, diff);
    this.intake.changed();
    return this.shape(row);
  }

  /** The template and where people stood on it. The people and their chats are untouched. */
  async remove(user: RequestUser, id: string) {
    const p = await this.pipeline(user, id);
    if ((await this.prisma.inboxPipeline.count()) < 2) throw new BadRequestException('This is the only template. Make another one first');
    const people = await this.prisma.inboxCard.count({ where: { pipelineId: id } });
    await this.prisma.$transaction([this.prisma.inboxCard.deleteMany({ where: { pipelineId: id } }), this.prisma.inboxPipeline.delete({ where: { id } })]);
    this.inbox.log(user, 'delete', 'inbox_pipeline', id, p.name, { 'people on it': [null, people] });
    this.intake.changed();
    return { ok: true };
  }

  async cards(user: RequestUser, pipelineId: string) {
    const p = await this.pipeline(user, pipelineId);
    const cards = await this.prisma.inboxCard.findMany({ where: { pipelineId }, orderBy: { stageAt: 'desc' }, take: CARDS + 1 });
    const shown = cards.slice(0, CARDS);
    const customerIds = shown.map((c) => c.customerLeadId).filter((x): x is string => !!x);
    const chatIds = shown.map((c) => c.conversationId).filter((x): x is string => !!x);
    const [customers, chats] = await Promise.all([
      customerIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: customerIds } }, ...CUSTOMER }) : [],
      shown.length ? this.prisma.inboxConversation.findMany({ where: { deletedAt: null, OR: [{ id: { in: chatIds } }, { customerLeadId: { in: customerIds } }] }, include: { customer: CUSTOMER }, orderBy: { lastAt: 'desc' } }) : [],
    ]);
    const owners = [...new Set([...customers.flatMap((c) => c.ownerIds), ...chats.map((c) => c.assigneeId)].filter((x): x is string => !!x))];
    const staff = new Map((owners.length ? await this.prisma.employee.findMany({ where: { id: { in: owners } }, select: { id: true, name: true } }) : []).map((e) => [e.id, e.name]));
    const customerOf = new Map(customers.map((c) => [c.id, c]));
    return {
      pipeline: p, more: cards.length > CARDS,
      cards: shown.flatMap((card) => {
        const customer = card.customerLeadId ? customerOf.get(card.customerLeadId) : undefined;
        const chat = chats.find((c) => (card.customerLeadId ? c.customerLeadId === card.customerLeadId : c.id === card.conversationId));
        if (!customer && !chat) return []; // the customer or the chat was deleted
        const seller = chat?.assigneeId ?? customer?.ownerIds[0];
        return [{
          id: card.id, stageId: card.stageId, stageAt: card.stageAt, name: customer?.name ?? nameOf(chat!), phone: customer?.phone ?? customer?.mobile ?? null, email: customer?.email ?? null,
          customerId: customer?.id ?? null, chatId: chat?.id ?? null, channel: chat?.channel ?? null, lastText: chat?.lastText ?? null, lastAt: chat?.lastAt ?? null,
          seller: (seller && staff.get(seller)) || customer?.ownerName || null,
          followUpOn: dayOf(followUpOf({ followUpAt: chat?.followUpAt ?? null, customer })),
        }];
      }),
    };
  }

  /** Who can be put on a board: customers, and chats that have no customer. */
  async people(user: RequestUser, search: unknown) {
    await this.online.viewer(user);
    const s = typeof search === 'string' ? search.trim().slice(0, 100) : '';
    if (s.length < 2) return [];
    const has = { contains: s, mode: 'insensitive' as const };
    const digits = phonePart(s);
    const phone = [{ phone: { contains: s } }, { mobile: { contains: s } }, ...(digits ? [{ phone: { contains: digits } }, { mobile: { contains: digits } }] : [])];
    const [customers, chats] = await Promise.all([
      this.prisma.customerLead.findMany({ where: { dataScope: { not: 'legacy' }, OR: [{ name: has }, { email: has }, ...phone] }, select: { id: true, name: true, phone: true, mobile: true, email: true }, orderBy: { updatedAt: 'desc' }, take: 20 }),
      this.prisma.inboxConversation.findMany({ where: { ...VISIBLE, customer: { is: null }, OR: [{ name: has }, ...(digits ? [{ channel: 'whatsapp', contactId: { contains: digits } }] : [])] }, orderBy: { lastAt: 'desc' }, take: 20 }),
    ]);
    return [
      ...customers.map((c) => ({ customerId: c.id, chatId: null, name: c.name, detail: c.phone || c.mobile || c.email || null, channel: null })),
      ...chats.map((c) => ({ customerId: null, chatId: c.id, name: nameOf(c), detail: c.channel === 'whatsapp' ? `+${c.contactId}` : null, channel: c.channel })),
    ];
  }

  async add(user: RequestUser, pipelineId: string, body: { customerId?: unknown; chatId?: unknown; stageId?: unknown; followUpOn?: unknown }) {
    const p = await this.pipeline(user, pipelineId);
    const stage = body?.stageId ? p.stages.find((s) => s.id === body.stageId) : p.stages[0];
    if (!stage) throw new BadRequestException('Choose a stage of this template');
    const at = body?.followUpOn ? this.inbox.followUpDate(body.followUpOn, new Date()) : null;
    const chat = typeof body?.chatId === 'string' ? await this.inbox.chat(user, body.chatId) : null;
    const customerId = typeof body?.customerId === 'string' ? body.customerId : chat?.customerLeadId ?? null;
    const customer = customerId ? await this.prisma.customerLead.findUnique({ where: { id: customerId }, ...CUSTOMER }) : null;
    if (!customer && !chat) throw new BadRequestException('Choose a person');
    const who = customer ? { customerLeadId: customer.id } : { conversationId: chat!.id };
    const name = customer?.name ?? nameOf(chat!);
    const subjectKey = subjectKeyOf(who)!;
    const taken = new ConflictException(`${name} is already on this board`);
    if (await this.prisma.inboxCard.findUnique({ where: { pipelineId_subjectKey: { pipelineId, subjectKey } }, select: { id: true } })) throw taken;
    if (at) await this.inbox.setFollowUp(user, { id: chat?.id, followUpAt: chat?.followUpAt, customer }, at);
    const card = await this.prisma.inboxCard.create({ data: { pipelineId, subjectKey, ...who, stageId: stage.id, createdById: user.id } })
      .catch((e) => { throw (e as { code?: string })?.code === 'P2002' ? taken : e; });
    this.inbox.log(user, 'create', 'inbox_card', card.id, name, { template: [null, p.name], stage: [null, stage.name], ...(at ? { 'follow up on': [null, dayOf(at)] } : {}) });
    this.intake.changed();
    return { id: card.id };
  }

  private async card(user: RequestUser, id: string) {
    await this.online.viewer(user);
    const card = await this.prisma.inboxCard.findUnique({ where: { id } });
    if (!card) throw new NotFoundException('This person is not on the board any more');
    const [p, customer, chat] = await Promise.all([
      this.pipeline(user, card.pipelineId),
      card.customerLeadId ? this.prisma.customerLead.findUnique({ where: { id: card.customerLeadId }, select: { name: true } }) : null,
      card.conversationId ? this.prisma.inboxConversation.findUnique({ where: { id: card.conversationId } }) : null,
    ]);
    return { card, p, name: customer?.name ?? (chat ? nameOf(chat) : 'Somebody') };
  }

  async move(user: RequestUser, id: string, stageId: unknown) {
    const { card, p, name } = await this.card(user, id);
    const to = p.stages.find((s) => s.id === stageId);
    if (!to) throw new BadRequestException('This stage was removed. Open the board again');
    if (to.id === card.stageId) return { ok: true };
    await this.prisma.inboxCard.update({ where: { id }, data: { stageId: to.id, stageAt: new Date() } });
    this.inbox.log(user, 'update', 'inbox_card', id, name, { [`stage on ${p.name}`]: [p.stages.find((s) => s.id === card.stageId)?.name ?? null, to.name] });
    this.intake.changed();
    return { ok: true };
  }

  async takeOff(user: RequestUser, id: string) {
    const { p, name } = await this.card(user, id);
    await this.prisma.inboxCard.delete({ where: { id } });
    this.inbox.log(user, 'delete', 'inbox_card', id, name, { template: [null, p.name] });
    this.intake.changed();
    return { ok: true };
  }
}
