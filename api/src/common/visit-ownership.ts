import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from './current-user.decorator';
import { isSalesOnly } from './role-access';

// ตรวจว่า user มีสิทธิ์บันทึกข้อมูลในแผนเยี่ยมนี้:
// admin/closer = ทุกแผน, sales = เฉพาะแผนของตัวเอง
export async function assertVisitAccess(
  prisma: PrismaService,
  user: RequestUser,
  visitPlanId: string,
) {
  const plan = await prisma.visitPlan.findUnique({ where: { id: visitPlanId } });
  if (!plan) throw new NotFoundException('Visit plan not found');
  // A manager or admin viewing as sales used to land here and, having no employee record,
  // be told "This is not your task" on their own system.
  if (isSalesOnly(user)) {
    const emp = await prisma.employee.findUnique({ where: { userId: user.id } });
    if (!emp || plan.employeeId !== emp.id) throw new ForbiddenException('This is not your task');
  }
  return plan;
}
