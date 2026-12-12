import { prisma } from '../../database/prisma';
import type { AuditEntry, AuthStore, AuthUser, Role } from './auth.types';

function toAuthUser(row: {
  id: string;
  email: string;
  name: string;
  role: string;
  isActive: boolean;
  passwordHash: string;
}): AuthUser {
  return { ...row, role: row.role as Role };
}

export const prismaAuthStore: AuthStore = {
  async findUserByEmail(email) {
    const row = await prisma.user.findUnique({ where: { email } });
    return row ? toAuthUser(row) : null;
  },
  async findUserById(id) {
    const row = await prisma.user.findUnique({ where: { id } });
    return row ? toAuthUser(row) : null;
  },
  async createSession(session) {
    await prisma.authSession.create({ data: session });
  },
  async findSession(id) {
    return prisma.authSession.findUnique({ where: { id } });
  },
  async revokeSession(id) {
    await prisma.authSession.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },
  async recordAudit(entry: AuditEntry) {
    await prisma.auditLog.create({
      data: {
        userId: entry.userId ?? null,
        action: entry.action,
        resource: entry.resource,
        method: entry.method,
        path: entry.path,
        statusCode: entry.statusCode,
        ip: entry.ip,
        userAgent: entry.userAgent?.slice(0, 512),
        metadata: entry.metadata as never,
      },
    });
  },
};
