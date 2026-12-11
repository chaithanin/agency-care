import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { InboxCard, InboxPipeline, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { OnlineSaleService } from '../online-sale/online-sale.service';
import { ONLINE_BASE, ONLINE_SALE_ROLES } from '../online-sale/online-sale.rules';
import { can } from '../common/role-access';
import type { RequestUser } from '../common/current-user.decorator';
import { InboxIntakeService } from './inbox-intake.service';
import { InboxRespondIoService } from './inbox-respondio.service';
import { InboxSpaceService, type SpaceAccess } from './inbox-space.service';
import { CUSTOMER, InboxService, dayOf, isOwnWhatsApp, nameOf } from './inbox.service';
import {
  DEFAULT_PIPELINE, DEFAULT_PIPELINE_ID, FROM_RESPONDIO, NOT_FROM_RESPONDIO, cleanPipeline, followUpOf, inSpace, isRespondIo, phonePart, shownWhere, spaceOf, stagesOf, subjectKeyOf, visible,
} from './inbox.rules';

/** A board shows this many people; it says so when there are more. */
const CARDS = 1000;

/**
 * The Inbox's boards ("Pipeline"). People are put on one by hand and moved from stage to stage. It is
 * the team's own view of its conversations: moving somebody here changes neither the customer's stage
 * nor any deal.
 *
 * Both inboxes (2026-12-10) share the templates, which Online Sale and managers keep. Each shows only
 * the cards of its own chats that the person may see: a card follows its chat, and a customer's card
 * with no chat is Online Sale's.
 */
@Injectable()
export class InboxBoardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly online: OnlineSaleService,
    private readonly inbox: InboxService,
    private readonly intake: InboxIntakeService,
    private readonly rio: InboxRespondIoService,
    private readonly spaces: InboxSpaceService,
  ) {}

  private shape(p: InboxPipeline) { return { id: p.id, name: p.name, stages: stagesOf(p.stages) }; }

  /** Every template. The first person to look finds "Sales" ready. */
  async pipelines(user: RequestUser, space?: unknown) {
    await this.spaces.access(user, spaceOf(space));
    const list = () => this.prisma.inboxPipeline.findMany({ orderBy: { createdAt: 'asc' } });
    let rows = await list();
    if (!rows.length) {
      // a fixed id: two people looking at once make one board, not two
      await this.prisma.inboxPipeline.createMany({ data: [{ id: DEFAULT_PIPELINE_ID, name: DEFAULT_PIPELINE.name, stages: DEFAULT_PIPELINE.stages as unknown as Prisma.InputJsonValue }], skipDuplicates: true });
      rows = await list();
    }
    return rows.map((p) => this.shape(p));
  }

  /** A template, for whoever the caller has already let in. */
  private async pipeline(id: string) {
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

  /**
   * A stage that still has people in it cannot be removed: they would be on no stage at all. `was` is the
   * stages the person was shown; a stage a colleague added since is not removed by saving an old copy.
   */
  async save(user: RequestUser, id: string, body: { name?: unknown; stages?: unknown; was?: unknown }) {
    await this.online.viewer(user); // the templates are Online Sale's, shared with the Agency Inbox
    const before = await this.pipeline(id);
    const p = await this.clean(body, id);
    if (Array.isArray(body.was) && before.stages.some((s) => !(body.was as unknown[]).includes(s.id))) throw new ConflictException('Somebody changed this template while you had it open. Close it and open it again');
    const gone = before.stages.filter((s) => !p.stages.some((x) => x.id === s.id));
    const left = gone.length ? await this.prisma.inboxCard.findMany({ where: { pipelineId: id, stageId: { in: gone.map((s) => s.id) } } }) : [];
    if (left.length) {
      const { who } = await this.standing(left);
      const stage = gone.find((s) => left.some((c) => c.stageId === s.id && who(c)));
      if (stage) throw new BadRequestException(`Move the people out of "${stage.name}" before you remove it`);
      // what is left belongs to deleted customers and chats, which nobody sees and nobody could move
      await this.prisma.inboxCard.deleteMany({ where: { id: { in: left.map((c) => c.id) } } });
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
    await this.online.viewer(user);
    const p = await this.pipeline(id);
    if ((await this.prisma.inboxPipeline.count()) < 2) throw new BadRequestException('This is the only template. Make another one first');
    const people = await this.prisma.inboxCard.count({ where: { pipelineId: id } });
    await this.prisma.$transaction([this.prisma.inboxCard.deleteMany({ where: { pipelineId: id } }), this.prisma.inboxPipeline.delete({ where: { id } })]);
    this.inbox.log(user, 'delete', 'inbox_pipeline', id, p.name, { 'people on it': [null, people] });
    this.intake.changed();
    return { ok: true };
  }

  /**
   * The people behind these cards. A chat put on a board before anybody knew who it was can have a customer
   * by now, and then the card is about the customer. Nobody, when the customer or the chat was deleted.
   */
  private async standing(cards: InboxCard[]) {
    const customerIds = cards.map((c) => c.customerLeadId).filter((x): x is string => !!x);
    const chatIds = cards.map((c) => c.conversationId).filter((x): x is string => !!x);
    const [customers, chats] = await Promise.all([
      customerIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: customerIds } }, ...CUSTOMER }) : [],
      cards.length ? this.prisma.inboxConversation.findMany({ where: { deletedAt: null, ...shownWhere(), OR: [{ id: { in: chatIds } }, { customerLeadId: { in: customerIds } }] }, include: { customer: CUSTOMER }, orderBy: { lastAt: 'desc' } }) : [],
    ]);
    const customerOf = new Map(customers.map((c) => [c.id, c]));
    const who = (card: InboxCard) => {
      const chat = chats.find((c) => (card.customerLeadId ? c.customerLeadId === card.customerLeadId : c.id === card.conversationId)) ?? null;
      const customer = (card.customerLeadId ? customerOf.get(card.customerLeadId) : chat?.customer) ?? null;
      return customer || chat ? { customer, chat, name: customer?.name ?? nameOf(chat!) } : null;
    };
    return { customers, chats, who };
  }

  /** On a board of this space: a card follows its chat; a customer's card with no chat is Online Sale's. */
  private onBoard(a: SpaceAccess, w: { chat: Parameters<typeof inSpace>[1] | null } | null): boolean {
    return !!w && (w.chat ? inSpace(a.scope, w.chat) : a.scope.space === 'online');
  }

  async cards(user: RequestUser, pipelineId: string, space?: unknown) {
    const a = await this.spaces.access(user, spaceOf(space));
    const p = await this.pipeline(pipelineId);
    // an agency has no customer record: its cards are its chats
    const cards = await this.prisma.inboxCard.findMany({ where: { pipelineId, ...(a.scope.space === 'agency' ? { conversationId: { not: null } } : {}) }, orderBy: { stageAt: 'desc' }, take: CARDS + 1 });
    const { who } = await this.standing(cards.slice(0, CARDS));
    const shown = cards.slice(0, CARDS).map((card) => ({ card, w: who(card) })).filter((x) => this.onBoard(a, x.w));
    const owners = [...new Set(shown.flatMap(({ w }) => [...(w?.customer?.ownerIds ?? []), w?.chat?.assigneeId]).filter((x): x is string => !!x))];
    const staff = new Map((owners.length ? await this.prisma.employee.findMany({ where: { id: { in: owners } }, select: { id: true, name: true } }) : []).map((e) => [e.id, e.name]));
    return {
      pipeline: p, more: cards.length > CARDS,
      cards: shown.flatMap(({ card, w }) => {
        if (!w) return [];
        const { customer, chat, name } = w;
        const seller = chat?.assigneeId ?? customer?.ownerIds[0];
        return [{
          id: card.id, stageId: card.stageId, stageAt: card.stageAt, name, phone: customer?.phone ?? customer?.mobile ?? null, email: customer?.email ?? null,
          customerId: customer?.id ?? null, chatId: chat?.id ?? null, channel: chat?.channel ?? null, lastText: chat?.lastText ?? null, lastAt: chat?.lastAt ?? null,
          seller: (seller && staff.get(seller)) || customer?.ownerName || null,
          followUpOn: dayOf(followUpOf({ followUpAt: chat?.followUpAt ?? null, customer })),
        }];
      }),
    };
  }

  /**
   * The customers this person may look up here. Managers: all. Online Sale: online leads and their own, as
   * everywhere else (owner decision 6, 2026-11-26), and whoever has a chat, since they see every chat.
   */
  private async scope(user: RequestUser): Promise<Prisma.CustomerLeadWhereInput | null> {
    const me = await this.online.viewer(user);
    return can(user, ONLINE_SALE_ROLES) ? null : { OR: [ONLINE_BASE, ...(me.employeeId ? [{ ownerIds: { has: me.employeeId } }] : [])] };
  }

  /**
   * Who can be put on a board: customers, and chats that have no customer. On the Agency Inbox's board,
   * the agency chats this person may see, and nothing else.
   */
  async people(user: RequestUser, search: unknown, space?: unknown) {
    const a = await this.spaces.access(user, spaceOf(space));
    const agency = a.scope.space === 'agency';
    const scope = agency ? null : await this.scope(user);
    const s = typeof search === 'string' ? search.trim().slice(0, 100) : '';
    if (s.length < 2) return [];
    const has = { contains: s, mode: 'insensitive' as const };
    const digits = phonePart(s);
    const phone = [{ phone: { contains: s } }, { mobile: { contains: s } }, ...(digits ? [{ phone: { contains: digits } }, { mobile: { contains: digits } }] : [])];
    const wanted: Prisma.CustomerLeadWhereInput = { dataScope: { not: 'legacy' }, OR: [{ name: has }, { email: has }, ...phone] };
    const select = { id: true, name: true, phone: true, mobile: true, email: true };
    const theirs = await this.rio.contactsWith(s, digits);
    const [found, writing, chats] = await Promise.all([
      agency ? [] : this.prisma.customerLead.findMany({ where: { AND: [wanted, ...(scope ? [scope] : [])] }, select, orderBy: { updatedAt: 'desc' }, take: 20 }),
      !agency && scope ? this.prisma.inboxConversation.findMany({ where: { ...visible(), AND: [a.where], customer: { is: wanted } }, select: { customer: { select } }, orderBy: { lastAt: 'desc' }, take: 20 }) : [],
      this.prisma.inboxConversation.findMany({
        where: { ...visible(), AND: [a.where], ...(agency ? {} : { customer: { is: null } }), OR: [
          { name: has }, ...(digits ? [{ channel: 'whatsapp', contactId: { contains: digits }, ...NOT_FROM_RESPONDIO }] : []), ...(theirs.length ? [{ ...FROM_RESPONDIO, contactId: { in: theirs } }] : []),
        ] }, orderBy: { lastAt: 'desc' }, take: 20,
      }),
    ]);
    const contacts = await this.rio.contacts(chats);
    const detail = (c: (typeof chats)[number]) => { const there = isRespondIo(c) ? contacts.get(c.contactId) : null; return isOwnWhatsApp(c) ? `+${c.contactId}` : there?.phone || there?.email || null; };
    const customers = new Map([...found, ...writing.flatMap((c) => (c.customer ? [c.customer] : []))].map((c) => [c.id, c]));
    return [
      ...[...customers.values()].slice(0, 20).map((c) => ({ customerId: c.id, chatId: null, name: c.name, detail: c.phone || c.mobile || c.email || null, channel: null })),
      ...chats.map((c) => ({ customerId: null, chatId: c.id, name: nameOf(c), detail: detail(c), channel: c.channel })),
    ];
  }

  async add(user: RequestUser, pipelineId: string, body: { customerId?: unknown; chatId?: unknown; stageId?: unknown; followUpOn?: unknown }, space?: unknown) {
    const a = await this.spaces.access(user, spaceOf(space));
    const agency = a.scope.space === 'agency';
    const p = await this.pipeline(pipelineId);
    const scope = agency ? null : await this.scope(user);
    const stage = body?.stageId ? p.stages.find((s) => s.id === body.stageId) : p.stages[0];
    if (!stage) throw new BadRequestException('Choose a stage of this template');
    const at = body?.followUpOn ? this.inbox.followUpDate(body.followUpOn, new Date()) : null;
    const chat = typeof body?.chatId === 'string' ? await this.inbox.chat(user, body.chatId) : null;
    // a card is on the board of its chat's inbox; on the Agency Inbox's, it is the chat itself
    if (chat && !inSpace(a.scope, chat)) throw new BadRequestException(agency ? 'Choose a chat with an agency' : 'This chat is with an agency. Put it on the board from the Agency Inbox');
    if (agency && !chat) throw new BadRequestException('Choose a chat');
    const customerId = agency ? null : typeof body?.customerId === 'string' ? body.customerId : chat?.customerLeadId ?? null;
    const customer = customerId ? await this.prisma.customerLead.findUnique({ where: { id: customerId }, ...CUSTOMER }) : null;
    if (!customer && !chat) throw new BadRequestException('Choose a person');
    const theirChats = customer ? await this.prisma.inboxConversation.findMany({ where: { customerLeadId: customer.id, ...shownWhere() }, select: { id: true, deletedAt: true, blockedAt: true } }) : [];
    if (customer && scope && !theirChats.some((c) => !c.deletedAt && !c.blockedAt) && !(await this.prisma.customerLead.findFirst({ where: { AND: [{ id: customer.id }, scope] }, select: { id: true } }))) {
      throw new BadRequestException('Choose a person');
    }
    const who = customer ? { customerLeadId: customer.id } : { conversationId: chat!.id };
    const name = customer?.name ?? nameOf(chat!);
    const subjectKey = subjectKeyOf(who)!;
    const taken = new ConflictException(`${name} is already on this board`);
    // on it already, as themselves or as a chat from before we knew who it was
    if (await this.prisma.inboxCard.findFirst({ where: { pipelineId, OR: [{ subjectKey }, { conversationId: { in: theirChats.map((c) => c.id) } }] }, select: { id: true } })) throw taken;
    if (at) await this.inbox.setFollowUp(user, { id: chat?.id, followUpAt: chat?.followUpAt, customer }, at);
    const card = await this.prisma.inboxCard.create({ data: { pipelineId, subjectKey, ...who, stageId: stage.id, createdById: user.id } })
      .catch((e) => { throw (e as { code?: string })?.code === 'P2002' ? taken : e; });
    this.inbox.log(user, 'create', 'inbox_card', card.id, name, { template: [null, p.name], stage: [null, stage.name], ...(at ? { 'follow up on': [null, dayOf(at)] } : {}) });
    this.intake.changed();
    return { id: card.id };
  }

  /** A card somebody may move: asked about its chat, in the chat's own inbox; a customer's card is Online Sale's. */
  private async card(user: RequestUser, id: string) {
    const card = await this.prisma.inboxCard.findUnique({ where: { id } });
    if (!card) throw new NotFoundException('This person is not on the board any more');
    const w = (await this.standing([card])).who(card);
    if (w?.chat) await this.spaces.assertChat(user, w.chat);
    else await this.online.viewer(user);
    return { card, p: await this.pipeline(card.pipelineId), name: w?.name ?? 'Somebody' };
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
