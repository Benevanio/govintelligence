import type { Role } from './auth.types';

export type Access = 'public' | Role[];

const ANALYST: Role[] = ['admin', 'analyst'];
const ANY_ROLE: Role[] = ['admin', 'analyst', 'viewer'];
const ADMIN: Role[] = ['admin'];

/**
 * Política RBAC por módulo/rota.
 *
 * Leitura pública (dados públicos coletados): municípios, licitações,
 * contratos, fornecedores, pagamentos, achados, analytics (GET), catálogo
 * (GET) e health. Todo o resto exige login; escrita operacional exige
 * analyst+; administração (municípios, exclusões, logs, diagnóstico) é admin.
 */
export function requiredAccess(method: string, rawPath: string): Access {
  const path = rawPath.split('?')[0].replace(/\/+$/, '') || '/';
  const m = method.toUpperCase();

  if (path === '/health' || path.startsWith('/health/')) return 'public';
  if (path === '/metrics') return ADMIN; // Prometheus: só admin (Fase 6)
  if (path === '/api/auth/login') return 'public';
  if (path === '/api/auth/me' || path === '/api/auth/logout' || path === '/api/auth/csrf') return ANY_ROLE;

  const read = m === 'GET' || m === 'HEAD';
  const publicReadPrefixes = [
    '/api/municipalities',
    '/api/procurements',
    '/api/contracts',
    '/api/suppliers',
    '/api/payments',
    '/api/findings',
    '/api/analytics',
    '/api/catalog',
    '/api/integrations/fiscal',
    '/api/integrations/change-events',
    '/api/integrations/payroll',
    '/api/dashboard',
    '/api/search',
    '/api/intelligence/documents',
    '/api/intelligence/entities',
    '/api/intelligence/osint/queries',
    '/api/catalog/alerts/list',
    '/api/analysis/reports',
    '/api/analysis/alerts/digest',
    '/api/analysis/ai',
    '/api/settings/public',
    '/api/territorial', // painel nacional: leitura pública (Seção 20)
    '/api/citizen', // visão do município para o cidadão
    '/api/mapping', // progresso do mapeamento: leitura pública
  ];
  if (read && publicReadPrefixes.some((p) => path === p || path.startsWith(`${p}/`))) {
    return 'public';
  }

  if (path.startsWith('/api/intelligence/osint/queries') && m === 'DELETE') return ADMIN;
  if (path.startsWith('/api/intelligence')) return ANALYST; // OSINT, fetch, sanções, correlação
  if (path.startsWith('/api/settings')) return ADMIN; // PUT settings
  if (path.startsWith('/api/analysis')) return ANALYST; // escrita IA/anomalias/relatórios/dispatch
  if (path.startsWith('/api/schedules')) return ADMIN;
  if (path.startsWith('/api/integrations')) return ANALYST; // disparo SICONFI/IBGE
  if (path.startsWith('/api/logs')) return ADMIN;
  if (path.startsWith('/api/diagnostics')) return ADMIN;
  if (path.startsWith('/api/exports')) return ANY_ROLE;

  if (path.startsWith('/api/municipalities')) {
    if (path.endsWith('/detect')) return ANALYST;
    return ADMIN; // criar/editar/excluir município é administração
  }
  if (path.startsWith('/api/collections')) return m === 'DELETE' ? ADMIN : ANALYST;
  // Mapeamento completo é público, sem login (Seção 19): qualquer visitante
  // dispara/retoma. Anti-abuso é cooldown por município + rate limit por IP
  // + fila limitada, não cadastro. Operação/admin seguem protegidos abaixo.
  if (
    m === 'POST' &&
    (/^\/api\/mapping\/municipalities\/[^/]+\/start$/.test(path) ||
      /^\/api\/mapping\/runs\/[^/]+\/retry$/.test(path))
  ) {
    return 'public';
  }
  if (path.startsWith('/api/mapping')) return ANALYST;
  if (path.startsWith('/api/imports')) return ANALYST;
  if (path.startsWith('/api/analytics')) return ANALYST; // POST /run
  if (path.startsWith('/api/findings')) return m === 'DELETE' ? ADMIN : ANALYST;
  if (path.startsWith('/api/catalog')) return ANALYST; // health-check, acknowledge

  // Qualquer outra rota /api: escrita exige analyst+, leitura exige login.
  if (path.startsWith('/api/')) return read ? ANY_ROLE : ANALYST;
  return 'public';
}

export function canAccess(role: Role | undefined, access: Access): boolean {
  if (access === 'public') return true;
  return !!role && access.includes(role);
}
