import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

type ProjectInput = {
  name?: string; nameTh?: string; location?: string; developer?: string; status?: string;
  priceRange?: string; marketingLink?: string; photoLink?: string; brochureLink?: string;
  pitch?: string; sortOrder?: number; isActive?: boolean;
  videoLink?: string; virtualTourLink?: string; floorPlanLink?: string; unitPlanLink?: string;
  mapLink?: string; webpageLink?: string; draftContractLink?: string; bankAccount?: string;
  paymentPlan?: string; facilities?: string;
};

@Injectable()
export class ProjectService {
  constructor(private prisma: PrismaService) {}

  list(q?: string) {
    return this.prisma.project.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { location: { contains: q, mode: 'insensitive' } }] } : {},
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  create(data: ProjectInput) {
    return this.prisma.project.create({ data: { name: data.name ?? 'Untitled', ...clean(data) } });
  }

  update(id: string, data: ProjectInput) {
    return this.prisma.project.update({ where: { id }, data: clean(data) });
  }

  remove(id: string) {
    return this.prisma.project.delete({ where: { id } });
  }
}

// เก็บเฉพาะ field ที่ส่งมา (ไม่ทับด้วย undefined)
function clean(d: ProjectInput) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) if (v !== undefined && k !== 'name') out[k] = v;
  if (d.name !== undefined) out.name = d.name;
  return out;
}
