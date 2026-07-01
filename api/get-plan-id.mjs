import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: 'postgresql://postgres:postgres@localhost:5432/agency-care'
    }
  }
});

try {
  const plan = await prisma.assignmentPlan.findFirst({
    where: { period: '2026-07' },
    select: { id: true, period: true, status: true }
  });
  
  if (plan) {
    console.log(JSON.stringify(plan, null, 2));
  } else {
    console.log('Plan not found');
  }
} catch (err) {
  console.error('Error:', err.message);
} finally {
  await prisma.$disconnect();
}
