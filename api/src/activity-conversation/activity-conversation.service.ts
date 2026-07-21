import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RequestUser } from '../common/current-user.decorator';

interface NewVersionDto {
  activityId: string;
  agencyId?: string;
  conversation: string;
  status?: string;
}

@Injectable()
export class ActivityConversationService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  // All versions for an activity (mark), newest first, with creator names
  async list(activityId: string) {
    if (!activityId) return { current: null, versions: [] };
    const rows = await this.prisma.activityConversation.findMany({
      where: { activityId }, orderBy: { version: 'desc' },
    });
    const ids = [...new Set(rows.map((r) => r.createdById).filter(Boolean) as string[])];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const nameById = new Map(users.map((u) => [u.id, u.name]));
    const versions = rows.map((r) => ({ ...r, createdByName: r.createdById ? nameById.get(r.createdById) ?? '' : '' }));
    return { current: versions.find((v) => v.isCurrent) ?? versions[0] ?? null, versions };
  }

  // Create the next version (never overwrites; previous versions become read-only archives)
  async createVersion(user: RequestUser, dto: NewVersionDto) {
    if (!dto.activityId) throw new BadRequestException('activityId is required');
    if (!dto.conversation?.trim()) throw new BadRequestException('Conversation content is required');

    const existing = await this.prisma.activityConversation.findMany({
      where: { activityId: dto.activityId }, orderBy: { version: 'desc' }, take: 1,
    });
    const prev = existing[0];
    const version = prev ? prev.version + 1 : 1;

    // resolve salesId (employee that owns the mark) — best effort
    let salesId: string | undefined;
    let agencyId = dto.agencyId;
    const mark = await this.prisma.agencyActivityMark.findUnique({
      where: { id: dto.activityId }, select: { employeeId: true, agencyId: true },
    }).catch(() => null);
    if (mark) { salesId = mark.employeeId; agencyId = agencyId ?? mark.agencyId; }

    // archive previous versions
    if (prev) {
      await this.prisma.activityConversation.updateMany({ where: { activityId: dto.activityId, isCurrent: true }, data: { isCurrent: false } });
    }

    const created = await this.prisma.activityConversation.create({
      data: {
        activityId: dto.activityId,
        agencyId: agencyId ?? null,
        salesId: salesId ?? null,
        version,
        parentVersion: prev?.version ?? null,
        conversation: dto.conversation.trim(),
        status: dto.status ?? null,
        isCurrent: true,
        createdById: user.id,
      },
    });
    void this.audit.log(user.id, 'create', 'activity_conversation', created.id, {
      activityId: dto.activityId, version, parentVersion: prev?.version ?? null,
    });
    return created;
  }
}
