export type Role = 'admin' | 'analyst' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  passwordHash: string;
}

export interface AuthSessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface AuditEntry {
  userId?: string | null;
  action: string;
  resource?: string;
  method?: string;
  path?: string;
  statusCode?: number;
  ip?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
}

export interface AuthStore {
  findUserByEmail(email: string): Promise<AuthUser | null>;
  findUserById(id: string): Promise<AuthUser | null>;
  createSession(session: {
    id: string;
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    ip?: string;
    userAgent?: string;
  }): Promise<void>;
  findSession(id: string): Promise<AuthSessionRecord | null>;
  revokeSession(id: string): Promise<void>;
  recordAudit(entry: AuditEntry): Promise<void>;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  sessionId: string;
}

export function publicUser(user: AuthUser | AuthenticatedUser) {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}
