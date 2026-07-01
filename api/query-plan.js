const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const plan = await prisma.assignmentPlan.findFirst({
    where: { period: '2026-07' },
  });
  if (plan) {
    console.log(JSON.stringify({ id: plan.id, period: plan.period, status: plan.status }));
  } else {
    console.log('Plan not found');
  }
  await prisma.$disconnect();
}

main().catch(console.error);
