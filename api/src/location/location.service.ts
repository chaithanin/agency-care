import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { stripSystemFields } from '../common/sanitize';

@Injectable()
export class LocationService {
  constructor(private prisma: PrismaService) {}

  list() {
    return this.prisma.location.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  create(body: { name: string; type?: string; address?: string; sortOrder?: number }) {
    return this.prisma.location.create({
      data: {
        name: (body.name || '').trim(),
        type: body.type || 'showroom',
        address: body.address || null,
        sortOrder: body.sortOrder ?? 0,
      },
    });
  }

  update(id: string, body: Record<string, unknown>) {
    // `isActive` is stripped too: it is the soft-delete flag that remove() below owns, and an
    // update that could set it back to true would un-delete a location through a side door.
    const data: Record<string, unknown> = stripSystemFields(body, ['isActive']);
    return this.prisma.location.update({ where: { id }, data: data as never });
  }

  remove(id: string) {
    return this.prisma.location.update({ where: { id }, data: { isActive: false } });
  }
}
