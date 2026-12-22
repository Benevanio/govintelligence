import { parseDashboardFilters, perCapita, prioritizeAlerts } from '../modules/dashboard/dashboard';
import { requiredAccess } from '../modules/auth/rbac';

describe('Fase 5 — dashboard agregador', () => {
  it('parseia filtros válidos e normaliza UF', () => {
    const f = parseDashboardFilters({
      state: 'se', from: '2026-01-01', to: '2026-12-31', source: 'pncp', severity: 'attention',
    });
    expect(f.state).toBe('SE');
    expect(f.source).toBe('pncp');
    expect(f.from?.getUTCFullYear()).toBe(2026);
  });

  it('rejeita período invertido, data inválida e UF inválida', () => {
    expect(() => parseDashboardFilters({ from: '2026-12-31', to: '2026-01-01' })).toThrow();
    expect(() => parseDashboardFilters({ from: 'não-é-data' })).toThrow();
    expect(() => parseDashboardFilters({ state: 'Sergipe' })).toThrow();
  });

  it('prioriza alertas por severidade e recência sem mutar a entrada', () => {
    const alerts = [
      { severity: 'info', createdAt: '2026-12-12T10:00:00Z', title: 'info recente' },
      { severity: 'critical', createdAt: '2026-12-01T10:00:00Z', title: 'crítico antigo' },
      { severity: 'warning', createdAt: '2026-12-11T10:00:00Z', title: 'aviso' },
      { severity: 'critical', createdAt: '2026-12-12T09:00:00Z', title: 'crítico recente' },
    ];
    const ranked = prioritizeAlerts(alerts, 3);
    expect(ranked.map((a) => a.title)).toEqual(['crítico recente', 'crítico antigo', 'aviso']);
    expect(alerts[0].title).toBe('info recente');
  });

  it('per capita só com população real; ausência nunca vira zero', () => {
    expect(perCapita(1000, 100)).toBe(10);
    expect(perCapita(1000, null)).toBeNull();
    expect(perCapita(1000, 0)).toBeNull();
    expect(perCapita(null, 100)).toBeNull();
  });

  it('RBAC: dashboard e folha agregada são leitura pública', () => {
    expect(requiredAccess('GET', '/api/dashboard/overview')).toBe('public');
    expect(requiredAccess('GET', '/api/integrations/payroll')).toBe('public');
    // Disparo de coleta continua analyst+.
    expect(requiredAccess('POST', '/api/integrations/siconfi/collect')).toEqual(['admin', 'analyst']);
  });
});

import { buildPixPayload, crc16, toPublicSettings } from '../modules/settings/settings';

describe('Seção 19 — acesso público e financiamento', () => {
  it('consulta pública sem token; escrita continua protegida', () => {
    for (const path of [
      '/api/dashboard/overview', '/api/catalog', '/api/catalog/alerts/list',
      '/api/search', '/api/intelligence/documents', '/api/intelligence/osint/queries',
      '/api/analysis/reports', '/api/analysis/alerts/digest', '/api/settings/public',
      '/api/integrations/change-events', '/api/contracts', '/api/procurements',
    ]) {
      expect(requiredAccess('GET', path)).toBe('public');
    }
    expect(requiredAccess('PUT', '/api/settings')).toEqual(['admin']);
    expect(requiredAccess('POST', '/api/analysis/ai')).toEqual(['admin', 'analyst']);
    expect(requiredAccess('PATCH', '/api/catalog/alerts/x/acknowledge')).toEqual(['admin', 'analyst']);
    expect(requiredAccess('POST', '/api/collections')).toEqual(['admin', 'analyst']);
    expect(requiredAccess('GET', '/api/exports/contracts/xlsx')).toEqual(['admin', 'analyst', 'viewer']);
  });

  it('payload Pix copia-e-cola válido com CRC16', () => {
    const payload = buildPixPayload('projeto@exemplo.org');
    expect(payload).toContain('br.gov.bcb.pix');
    expect(payload).toContain('projeto@exemplo.org');
    expect(payload.slice(-4)).toBe(crc16(payload.slice(0, -4)));
  });

  it('sem configuração: nada inventado, arrecadado ausente', () => {
    const s = toPublicSettings(null);
    expect(s.configured).toBe(false);
    expect(s.pixKey).toBeNull();
    expect(s.pixPayload).toBeNull();
    expect(s.raisedAmount).toBeNull();
    expect(s.monthlyGoal).toBeNull();
  });

  it('com chave: payload derivado; arrecadado só o registrado', () => {
    const s = toPublicSettings({ pixKey: 'chave@exemplo.org', monthlyGoal: '300', raisedAmount: null });
    expect(s.configured).toBe(true);
    expect(s.pixPayload).toContain('chave@exemplo.org');
    expect(s.monthlyGoal).toBe(300);
    expect(s.raisedAmount).toBeNull();
  });
});
