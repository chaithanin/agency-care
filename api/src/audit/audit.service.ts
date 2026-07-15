import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export type AuditActionType = 'create' | 'update' | 'delete' | 'assign' | 'unassign' | 'approve' | 'restore';

/**
 * บันทึก audit log (สร้าง/แก้ไข/เปลี่ยนแปลง/ลบ) — fire-and-forget, ห้าม throw ให้ธุรกิจหลักพัง
 * เรียก: this.audit.log(userId, 'create', 'task', task.id, { after: {...} })
 */
@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  async log(
    userId: string | undefined,
    action: AuditActionType,
    entity: string,
    entityId?: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.auditLog
      .create({
        data: {
          userId: userId || undefined,
          action: action as never,
          entity,
          entityId: entityId || undefined,
          metadata: (metadata ?? undefined) as never,
        },
      })
      .catch(() => {});
  }
}
