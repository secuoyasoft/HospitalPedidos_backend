const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function main() {
  const users = await prisma.user.findMany({
    select: { id: true, role: true },
  });

  if (users.length === 0) return;

  await prisma.userRole.createMany({
    data: users.map((user) => ({ user_id: user.id, role: user.role })),
    skipDuplicates: true,
  });

  console.log(`Roles base sincronizados para ${users.length} usuarios.`);
}

main()
  .catch((error) => {
    console.error('No se pudieron sincronizar los roles de usuario:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
