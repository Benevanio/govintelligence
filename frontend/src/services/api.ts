import axios from 'axios';

/**
 * Sessão por cookie httpOnly (Fase 6): nenhum token em localStorage.
 * Escrita envia X-CSRF-Token lido do cookie gov_csrf (double-submit).
 */
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 30_000,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

function csrfToken(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)gov_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

api.interceptors.request.use((config) => {
  const method = (config.method ?? 'get').toLowerCase();
  if (!['get', 'head', 'options'].includes(method)) {
    const token = csrfToken();
    if (token) config.headers['X-CSRF-Token'] = token;
  }
  return config;
});

api.interceptors.response.use(
  (r) => r,
  (err) => {
    if (err.response?.status === 404) return Promise.reject(new Error('Recurso não encontrado'));
    if (err.response?.status >= 500) return Promise.reject(new Error('Erro no servidor. Tente novamente.'));
    return Promise.reject(err);
  }
);

export const getMunicipalities = (params?: Record<string, string>) =>
  api.get('/municipalities', { params }).then((r) => r.data);

export const getMunicipality = (id: string) =>
  api.get(`/municipalities/${id}`).then((r) => r.data);

export const getMunicipalityStats = (id: string, year?: string) =>
  api.get(`/municipalities/${id}/stats`, { params: year ? { year } : {} }).then((r) => r.data);

export const createMunicipality = (data: Record<string, unknown>) =>
  api.post('/municipalities', data).then((r) => r.data);

export const detectPortal = (id: string) =>
  api.post(`/municipalities/${id}/detect`).then((r) => r.data);

export const getProcurements = (params?: Record<string, string>) =>
  api.get('/procurements', { params }).then((r) => r.data);

export const getProcurement = (id: string) =>
  api.get(`/procurements/${id}`).then((r) => r.data);

export const getProcurementModalities = (params?: Record<string, string>) =>
  api.get('/procurements/stats/modalities', { params }).then((r) => r.data);

export const getProcurementMonthly = (params?: Record<string, string>) =>
  api.get('/procurements/stats/monthly', { params }).then((r) => r.data);

export const getContracts = (params?: Record<string, string>) =>
  api.get('/contracts', { params }).then((r) => r.data);

export const getContract = (id: string) =>
  api.get(`/contracts/${id}`).then((r) => r.data);

export const getContractAmendments = (params?: Record<string, string>) =>
  api.get('/contracts/stats/amendments', { params }).then((r) => r.data);

export const getSuppliers = (params?: Record<string, string>) =>
  api.get('/suppliers', { params }).then((r) => r.data);

export const getSupplier = (id: string) =>
  api.get(`/suppliers/${id}`).then((r) => r.data);

export const getSupplierRanking = (municipalityId: string) =>
  api.get(`/suppliers/ranking/${municipalityId}`).then((r) => r.data);

export const getPayments = (params?: Record<string, string>) =>
  api.get('/payments', { params }).then((r) => r.data);

export const getFindings = (params?: Record<string, string>) =>
  api.get('/findings', { params }).then((r) => r.data);

export const getFindingsSummary = (params?: Record<string, string>) =>
  api.get('/findings/summary', { params }).then((r) => r.data);

export const dismissFinding = (id: string) =>
  api.patch(`/findings/${id}/dismiss`).then((r) => r.data);

export const getAnalyticsOverview = (params?: Record<string, string>) =>
  api.get('/analytics/overview', { params }).then((r) => r.data);

export const getAnalyticsSuppliers = (params?: Record<string, string>) =>
  api.get('/analytics/suppliers', { params }).then((r) => r.data);

export const getAnalyticsContracts = (params?: Record<string, string>) =>
  api.get('/analytics/contracts', { params }).then((r) => r.data);

export const runAnalysis = (municipalityId: string) =>
  api.post('/analytics/run', { municipalityId }).then((r) => r.data);

export const getComparison = (ids: string[]) =>
  api.get('/analytics/compare', { params: { ids: ids.join(',') } }).then((r) => r.data);

export const getCollections = (params?: Record<string, string>) =>
  api.get('/collections', { params }).then((r) => r.data);

export const getCollection = (id: string) =>
  api.get(`/collections/${id}`).then((r) => r.data);

export const createCollection = (data: { municipalityId: string; year: number; months: number[] }) =>
  api.post('/collections', data).then((r) => r.data);

export const getImports = (params?: Record<string, string>) =>
  api.get('/imports', { params }).then((r) => r.data);

export const getImport = (id: string) =>
  api.get(`/imports/${id}`).then((r) => r.data);

export const previewImport = (file: File) => {
  const fd = new FormData();
  fd.append('file', file);
  return api.post('/imports/preview', fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data);
};

export const executeImport = (
  file: File,
  municipalityId: string,
  entityType: string,
  columnMapping?: Record<string, string>
) => {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('municipalityId', municipalityId);
  fd.append('entityType', entityType);
  if (columnMapping) fd.append('columnMapping', JSON.stringify(columnMapping));
  return api.post('/imports', fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data);
};

async function downloadExport(path: string, params: Record<string, string>, filename: string) {
  const response = await api.get(path, { params, responseType: 'blob' });
  const url = URL.createObjectURL(response.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const exportProcurementsXLSX = (params: Record<string, string>) =>
  downloadExport('/exports/procurements/xlsx', params, 'licitacoes.xlsx');

export const exportProcurementsCSV = (params: Record<string, string>) =>
  downloadExport('/exports/procurements/csv', params, 'licitacoes.csv');

export const exportReportPDF = (params: Record<string, string>) =>
  downloadExport('/exports/report/pdf', params, 'relatorio.pdf');

export const exportSuppliersXLSX = (params: Record<string, string>) =>
  downloadExport('/exports/suppliers/xlsx', params, 'fornecedores.xlsx');

export const getLogs = (params?: Record<string, string>) =>
  api.get('/logs', { params }).then((r) => r.data);

// ---- Fase 5 / Seção 19 ----
export const getDashboardOverview = (params?: Record<string, string>) =>
  api.get('/dashboard/overview', { params }).then((r) => r.data);
export const globalSearch = (q: string, type?: string) =>
  api.get('/search', { params: { q, ...(type && { type }) } }).then((r) => r.data);
export const getCatalog = (params?: Record<string, string>) =>
  api.get('/catalog', { params }).then((r) => r.data);
export const getCatalogSummary = () => api.get('/catalog/status/summary').then((r) => r.data);
export const getCatalogEntry = (id: string) => api.get(`/catalog/${id}`).then((r) => r.data);
export const runHealthCheck = (id: string) => api.post(`/catalog/${id}/health-check`).then((r) => r.data);
export const getCatalogAlerts = () => api.get('/catalog/alerts/list').then((r) => r.data);
export const acknowledgeAlert = (id: string) => api.patch(`/catalog/alerts/${id}/acknowledge`).then((r) => r.data);
export const getFiscal = (params?: Record<string, string>) =>
  api.get('/integrations/fiscal', { params }).then((r) => r.data);
export const getFiscalReport = (id: string) => api.get(`/integrations/fiscal/${id}`).then((r) => r.data);
export const collectSiconfi = (data: Record<string, unknown>) =>
  api.post('/integrations/siconfi/collect', data).then((r) => r.data);
export const collectIbge = (municipalityId: string) =>
  api.post('/integrations/ibge/collect', { municipalityId }).then((r) => r.data);
export const getPayroll = (params?: Record<string, string>) =>
  api.get('/integrations/payroll', { params }).then((r) => r.data);
export const getChangeEvents = (params?: Record<string, string>) =>
  api.get('/integrations/change-events', { params }).then((r) => r.data);
export const getSchedules = () => api.get('/schedules').then((r) => r.data);
export const createSchedule = (data: Record<string, unknown>) => api.post('/schedules', data).then((r) => r.data);
export const updateSchedule = (id: string, data: Record<string, unknown>) =>
  api.patch(`/schedules/${id}`, data).then((r) => r.data);
export const deleteSchedule = (id: string) => api.delete(`/schedules/${id}`).then((r) => r.data);
export const runDueSchedules = () => api.post('/schedules/run-due').then((r) => r.data);
export const getOsintQueries = () => api.get('/intelligence/osint/queries').then((r) => r.data);
export const createOsintQuery = (data: Record<string, unknown>) =>
  api.post('/intelligence/osint/queries', data).then((r) => r.data);
export const updateOsintQuery = (id: string, data: Record<string, unknown>) =>
  api.patch(`/intelligence/osint/queries/${id}`, data).then((r) => r.data);
export const deleteOsintQuery = (id: string) => api.delete(`/intelligence/osint/queries/${id}`).then((r) => r.data);
export const runOsintQuery = (id: string, data: Record<string, unknown>) =>
  api.post(`/intelligence/osint/queries/${id}/run`, data).then((r) => r.data);
export const importOsintResults = (data: Record<string, unknown>) =>
  api.post('/intelligence/osint/import-results', data).then((r) => r.data);
export const getDocuments = (params?: Record<string, string>) =>
  api.get('/intelligence/documents', { params }).then((r) => r.data);
export const fetchDocument = (id: string) => api.post(`/intelligence/documents/${id}/fetch`).then((r) => r.data);
export const compareDocument = (id: string) => api.get(`/intelligence/documents/${id}/compare`).then((r) => r.data);
export const recalculateCorrelations = () => api.post('/intelligence/correlations/recalculate').then((r) => r.data);
export const getEntityGraph = (type: string, id: string) =>
  api.get(`/intelligence/entities/${type}/${id}/graph`).then((r) => r.data);
export const runAi = (data: Record<string, unknown>) => api.post('/analysis/ai', data).then((r) => r.data);
export const getAiAnalyses = () => api.get('/analysis/ai').then((r) => r.data);
export const runAnomalies = (municipalityId?: string) =>
  api.post('/analysis/anomalies/run', municipalityId ? { municipalityId } : {}).then((r) => r.data);
export const getReports = () => api.get('/analysis/reports').then((r) => r.data);
export const getReport = (id: string) => api.get(`/analysis/reports/${id}`).then((r) => r.data);
export const generateReport = (data: Record<string, unknown>) => api.post('/analysis/reports', data).then((r) => r.data);
export const getAlertDigest = () => api.get('/analysis/alerts/digest').then((r) => r.data);
export const dispatchDigest = () => api.post('/analysis/alerts/digest/dispatch', {}).then((r) => r.data);
export const getPublicSettings = () => api.get('/settings/public').then((r) => r.data);
export const updateSettings = (data: Record<string, unknown>) => api.put('/settings', data).then((r) => r.data);

export const getTerritorialOverview = () =>
  api.get('/territorial/overview').then((r) => r.data);
export const getTerritorialRegions = () =>
  api.get('/territorial/regions').then((r) => r.data);
export const getTerritorialMunicipalities = (params?: Record<string, string>) =>
  api.get('/territorial/municipalities', { params }).then((r) => r.data);
export const getTerritorialMunicipality = (id: string) =>
  api.get(`/territorial/municipalities/${id}`).then((r) => r.data);
export const getTerritorialCourts = () =>
  api.get('/territorial/courts').then((r) => r.data);
export const getTerritorialDistricts = (params?: Record<string, string>) =>
  api.get('/territorial/districts', { params }).then((r) => r.data);
export const syncTerritorialIbge = () =>
  api.post('/territorial/sync-ibge').then((r) => r.data);
export const enqueueTerritorialDiscovery = (data: Record<string, unknown>) =>
  api.post('/territorial/discovery/enqueue', data).then((r) => r.data);

/** Mapeamento completo do município (botão único, progresso por etapa). */
export interface MappingStep {
  key: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'unavailable';
  detail: string | null;
  result: Record<string, unknown> | null;
  startedAt: string | null;
  finishedAt: string | null;
}
export interface MappingCooldown {
  active: true;
  mappedAt: string;
  nextAllowedAt: string;
  retryAfterSeconds: number;
  message: string;
}
export interface MappingRun {
  id: string;
  municipalityId: string;
  status: 'pending' | 'running' | 'completed' | 'completed_with_warnings' | 'failed';
  progressPercent: number;
  queuePosition?: number | null;
  maxConcurrent?: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  steps: MappingStep[];
  alreadyRunning?: boolean;
  cooldown?: MappingCooldown | null;
}
export const startMapping = (municipalityId: string): Promise<MappingRun> =>
  api.post(`/mapping/municipalities/${municipalityId}/start`).then((r) => r.data);
export const getLatestMapping = (municipalityId: string): Promise<{ run: MappingRun | null }> =>
  api.get(`/mapping/municipalities/${municipalityId}/latest`).then((r) => r.data);
export const getMappingRun = (runId: string): Promise<MappingRun> =>
  api.get(`/mapping/runs/${runId}`).then((r) => r.data);
export const retryMapping = (runId: string): Promise<MappingRun> =>
  api.post(`/mapping/runs/${runId}/retry`).then((r) => r.data);
