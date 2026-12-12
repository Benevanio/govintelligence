import { prisma } from '../database/prisma';
import { hashPassword } from '../modules/auth/password';

/**
 * Bootstrap do primeiro admin (ou reset de senha de um admin existente).
 * Sem senha padrão: tudo vem de variáveis de ambiente.
 *
 *   ADMIN_EMAIL=voce@exemplo.com ADMIN_PASSWORD='...' ADMIN_NAME='Seu Nome' \
 *     npm run auth:create-admin
 *
 * No Docker: docker compose exec -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... \
 *   backend node dist/scripts/create-admin.js
 */
async function main() {
  const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? '';
  const name = (process.env.ADMIN_NAME ?? '').trim() || 'Administrador';

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('ADMIN_EMAIL inválido ou ausente.');
  }
  if (password.length < 12) {
    throw new Error('ADMIN_PASSWORD precisa ter pelo menos 12 caracteres.');
  }

  const passwordHash = await hashPassword(password);
  const user = await prisma.user.upsert({
    where: { email },
    update: { name, passwordHash, role: 'admin', isActive: true },
    create: { email, name, passwordHash, role: 'admin', isActive: true },
  });

  await prisma.auditLog.create({
    data: { userId: user.id, action: 'auth.admin_bootstrap', resource: '/api/auth' },
  });

  console.log(`✅ Admin pronto: ${user.email} (id ${user.id})`);
}

main()
  .catch((err) => {
    console.error('❌ create-admin falhou:', err instanceof Error ? err.message : err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
