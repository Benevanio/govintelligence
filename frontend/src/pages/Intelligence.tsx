import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  acknowledgeAlert, collectIbge, collectSiconfi, compareDocument,
  createOsintQuery, createSchedule, deleteOsintQuery, deleteSchedule,
  dispatchDigest, executeImport, fetchDocument, generateReport,
  getAiAnalyses, getAlertDigest, getCatalog, getCatalogAlerts, getCatalogEntry,
  getCatalogSummary, getDocuments, getEntityGraph, getFiscal, getFiscalReport,
  getMunicipalities, getOsintQueries, getPayroll, getPublicSettings, getReport,
  getReports, getSchedules, globalSearch, importOsintResults,
  recalculateCorrelations, runAi, runAnomalies, runDueSchedules,
  runHealthCheck, runOsintQuery, updateOsintQuery, updateSchedule,
} from '../services/api';
import {
  EmptyState, ErrorState, LoadingPage, PageHeader, SourceLink, StatCard,
} from '../components/ui';
import { formatCurrency, formatDate, formatDateTime } from '../utils';
import { useAuth } from '../auth/AuthContext';
import type { Municipality } from '../types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

function errMsg(e: Any): string {
  return e?.response?.data?.message || e?.message || 'Erro inesperado';
}

function MunicipalitySelect({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const { data } = useQuery({ queryKey: ['municipalities'], queryFn: () => getMunicipalities({ enabled: 'true' }) });
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="input w-56">
      <option value="">Selecione o município</option>
      {(data as Municipality[] | undefined)?.map((m) => (
        <option key={m.id} value={m.id}>{m.city}/{m.state}</option>
      ))}
    </select>
  );
}

// ------------------------------------------------------------------ Busca
export function GlobalSearch() {
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') ?? '';
  const [input, setInput] = useState(q);
  const [type, setType] = useState('');
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['global-search', q, type],
    queryFn: () => globalSearch(q, type || undefined),
    enabled: q.trim().length >= 2,
  });
  const { data: settings } = useQuery({ queryKey: ['public-settings'], queryFn: getPublicSettings });

  return (
    <div className="space-y-6">
      <PageHeader title="Busca global" description="Licitações, contratos, fornecedores, achados e documentos indexados — sem login" />
      <form className="card p-4 flex flex-wrap gap-3 items-end"
        onSubmit={(e) => { e.preventDefault(); setSearchParams(input.trim() ? { q: input.trim() } : {}); }}>
        <div className="flex-1 min-w-56">
          <label htmlFor="search-q" className="block text-xs font-medium text-gray-500 mb-1">Termo</label>
          <input id="search-q" value={input} onChange={(e) => setInput(e.target.value)} className="input"
            placeholder="Ex.: merenda escolar, CNPJ, processo…" />
        </div>
        <div>
          <label htmlFor="search-type" className="block text-xs font-medium text-gray-500 mb-1">Tipo</label>
          <select id="search-type" value={type} onChange={(e) => setType(e.target.value)} className="input w-44">
            <option value="">Todos</option>
            <option value="procurement">Licitações</option>
            <option value="contract">Contratos</option>
            <option value="supplier">Fornecedores</option>
            <option value="finding">Achados</option>
            <option value="document">Documentos</option>
          </select>
        </div>
        <button type="submit" className="btn-primary">Pesquisar</button>
      </form>

      {q.trim().length < 2 ? (
        <div className="card"><EmptyState title="Digite ao menos 2 caracteres" description="A busca usa o índice full-text dos dados já coletados." /></div>
      ) : isLoading ? <LoadingPage /> : isError ? (
        <ErrorState message="Erro na busca." onRetry={() => refetch()} />
      ) : data.items.length === 0 ? (
        <div className="card"><EmptyState title="Nenhum resultado" description={`Nada indexado para “${q}” ainda.`} /></div>
      ) : (
        <div className="card divide-y divide-gray-100 dark:divide-gray-700">
          {data.items.map((hit: Any) => (
            <article key={`${hit.type}-${hit.id}`} className="p-4">
              <span className="badge-blue mr-2">{hit.type}</span>
              <strong className="text-sm">{hit.title}</strong>
              {hit.snippet && <p className="text-sm text-gray-500 mt-1 line-clamp-2">{hit.snippet}</p>}
              <p className="text-xs text-gray-400 mt-1">
                relevância {Number(hit.rank).toFixed(3)} · coletado {formatDateTime(hit.collectedAt)} ·{' '}
                <SourceLink url={hit.sourceUrl} label="Fonte original" />
              </p>
            </article>
          ))}
        </div>
      )}
      {settings?.showSupport && (
        <p className="text-sm text-gray-500">
          Este serviço é gratuito e sem login. <Link to="/apoie" className="text-brand-800 dark:text-brand-300 underline">Ajude a manter o projeto</Link> se puder.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Catálogo
export function ApiCatalog() {
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<string>('');
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['catalog', q, status],
    queryFn: () => getCatalog({ ...(q && { q }), ...(status && { status }), limit: '100' }),
  });
  const { data: summary } = useQuery({ queryKey: ['catalog-summary'], queryFn: getCatalogSummary });
  const { data: entry } = useQuery({
    queryKey: ['catalog-entry', selected],
    queryFn: () => getCatalogEntry(selected),
    enabled: !!selected,
  });
  const { data: alerts } = useQuery({ queryKey: ['catalog-alerts'], queryFn: getCatalogAlerts });
  const checkMut = useMutation({
    mutationFn: runHealthCheck,
    onSuccess: () => { toast.success('Health check executado'); qc.invalidateQueries({ queryKey: ['catalog'] }); qc.invalidateQueries({ queryKey: ['catalog-entry'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const ackMut = useMutation({
    mutationFn: acknowledgeAlert,
    onSuccess: () => { toast.success('Alerta reconhecido'); qc.invalidateQueries({ queryKey: ['catalog-alerts'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <div className="space-y-6">
      <PageHeader title="APIs monitoradas" description="Catálogo e monitoramento de APIs governamentais — status só é “operacional” com validação real" />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {(summary?.byStatus ?? []).map((s: Any) => (
          <StatCard key={s.status} title={s.status} value={s._count} color={s.status === 'operational' ? 'green' : s.status === 'down' ? 'red' : 'gray'} />
        ))}
        <StatCard title="Incidentes abertos" value={summary?.openIncidents ?? 0} color={summary?.openIncidents ? 'red' : 'gray'} />
        <StatCard title="Alertas abertos" value={summary?.openAlerts ?? 0} color={summary?.openAlerts ? 'orange' : 'gray'} />
      </div>
      <div className="card p-4 flex flex-wrap gap-3">
        <div>
          <label htmlFor="cat-q" className="block text-xs font-medium text-gray-500 mb-1">Buscar</label>
          <input id="cat-q" value={q} onChange={(e) => setQ(e.target.value)} className="input w-56" placeholder="Nome, slug…" />
        </div>
        <div>
          <label htmlFor="cat-status" className="block text-xs font-medium text-gray-500 mb-1">Status</label>
          <select id="cat-status" value={status} onChange={(e) => setStatus(e.target.value)} className="input w-44">
            <option value="">Todos</option>
            {['operational', 'degraded', 'down', 'unverified', 'candidate', 'deprecated'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
      </div>
      {isLoading ? <LoadingPage /> : isError ? <ErrorState onRetry={() => refetch()} /> :
        data.items.length === 0 ? <div className="card"><EmptyState title="Nenhuma API no catálogo" /></div> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[720px]">
            <thead className="bg-gray-50 dark:bg-gray-900/50"><tr>
              <th className="table-header">API</th><th className="table-header">Instituição</th>
              <th className="table-header">Status</th><th className="table-header">Última verificação</th>
              <th className="table-header">Latência</th><th className="table-header">Ações</th>
            </tr></thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {data.items.map((e: Any) => (
                <tr key={e.id}>
                  <td className="table-cell">
                    <button className="font-medium hover:underline text-left" onClick={() => setSelected(e.id)}>{e.name}</button>
                    <div className="text-xs text-gray-400">{e.classification ?? ''} · {e.authType}</div>
                  </td>
                  <td className="table-cell">{e.institution?.name}</td>
                  <td className="table-cell"><span className="badge-gray">{e.status}</span></td>
                  <td className="table-cell">{formatDateTime(e.lastCheckedAt)}</td>
                  <td className="table-cell">{e.lastLatencyMs != null ? `${e.lastLatencyMs} ms` : 'N/D'}</td>
                  <td className="table-cell">
                    {hasRole('admin', 'analyst') && (
                      <button className="btn-secondary px-2 py-1 text-xs" disabled={checkMut.isPending}
                        onClick={() => checkMut.mutate(e.id)}>Health check</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {entry && (
        <section className="card p-5 space-y-3" aria-label="Detalhe da API">
          <h2 className="font-semibold">{entry.name}</h2>
          <p className="text-sm text-gray-500">{entry.description}</p>
          <p className="text-sm">
            <SourceLink url={entry.officialUrl} label="URL oficial" /> ·{' '}
            <SourceLink url={entry.documentationUrl} label="Documentação" /> · licença: {entry.license ?? 'não informada'} ·
            limite: {entry.rateLimit ?? 'não informado'}
          </p>
          {entry.validationEvidence && (
            <p className="text-xs bg-gray-50 dark:bg-gray-900/50 rounded p-3">
              Evidência de validação ({formatDateTime(entry.validatedAt)}): {entry.validationEvidence}
            </p>
          )}
          <h3 className="font-medium text-sm">Histórico de health checks</h3>
          {entry.healthChecks.length === 0 ? <p className="text-sm text-gray-500">Nenhuma verificação registrada.</p> : (
            <ul className="text-sm space-y-1">
              {entry.healthChecks.map((h: Any) => (
                <li key={h.id}>{h.ok ? '✅' : '❌'} {formatDateTime(h.checkedAt)} · HTTP {h.statusCode ?? '—'} ·{' '}
                  {h.latencyMs != null ? `${h.latencyMs} ms` : ''} {h.schemaChanged ? '· schema mudou' : ''} {h.errorMessage ?? ''}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section className="card p-5" aria-label="Alertas públicos">
        <h2 className="font-semibold mb-3">Alertas públicos</h2>
        {!alerts?.items?.length ? <p className="text-sm text-gray-500">Nenhum alerta.</p> : (
          <ul className="space-y-2">
            {alerts.items.map((a: Any) => (
              <li key={a.id} className="text-sm flex flex-wrap gap-2 items-center">
                <span className="badge-gray">{a.severity}</span><strong>{a.title}</strong>
                <span className="text-gray-500">{a.message}</span>
                <span className="text-xs text-gray-400">{a.status} · {formatDateTime(a.createdAt)}</span>
                {hasRole('admin', 'analyst') && a.status === 'open' && (
                  <button className="btn-secondary px-2 py-1 text-xs" onClick={() => ackMut.mutate(a.id)}>Reconhecer</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------- Fiscal/folha
export function FiscalPayroll() {
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const [municipalityId, setMunicipalityId] = useState('');
  const [reportId, setReportId] = useState('');
  const [type, setType] = useState('RREO');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [period, setPeriod] = useState('1');
  const fiscal = useQuery({
    queryKey: ['fiscal', municipalityId],
    queryFn: () => getFiscal(municipalityId ? { municipalityId } : {}),
  });
  const report = useQuery({
    queryKey: ['fiscal-report', reportId],
    queryFn: () => getFiscalReport(reportId),
    enabled: !!reportId,
  });
  const payroll = useQuery({
    queryKey: ['payroll', municipalityId],
    queryFn: () => getPayroll(municipalityId ? { municipalityId } : {}),
  });
  const siconfiMut = useMutation({
    mutationFn: () => collectSiconfi({
      municipalityId, type, year: Number(year),
      ...(type !== 'DCA' && { period: Number(period) }),
      ...(type === 'RGF' && { power: 'E' }),
    }),
    onSuccess: () => { toast.success('SICONFI coletado'); qc.invalidateQueries({ queryKey: ['fiscal'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const ibgeMut = useMutation({
    mutationFn: () => collectIbge(municipalityId),
    onSuccess: () => toast.success('IBGE atualizado'),
    onError: (e) => toast.error(errMsg(e)),
  });
  const importMut = useMutation({
    mutationFn: (file: File) => executeImport(file, municipalityId, 'payroll'),
    onSuccess: () => { toast.success('Folha importada'); qc.invalidateQueries({ queryKey: ['payroll'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Fiscal e folha" description="SICONFI (RREO/RGF/DCA), população IBGE e folha de pagamento importada — CPF sempre mascarado" />
      <div className="card p-4 flex flex-wrap gap-3 items-end">
        <div>
          <label htmlFor="fp-mun" className="block text-xs font-medium text-gray-500 mb-1">Município</label>
          <MunicipalitySelect id="fp-mun" value={municipalityId} onChange={setMunicipalityId} />
        </div>
        {hasRole('admin', 'analyst') && (
          <>
            <div>
              <label htmlFor="fp-type" className="block text-xs font-medium text-gray-500 mb-1">Relatório</label>
              <select id="fp-type" value={type} onChange={(e) => setType(e.target.value)} className="input w-28">
                <option>RREO</option><option>RGF</option><option>DCA</option>
              </select>
            </div>
            <div>
              <label htmlFor="fp-year" className="block text-xs font-medium text-gray-500 mb-1">Ano</label>
              <input id="fp-year" type="number" value={year} onChange={(e) => setYear(e.target.value)} className="input w-28" />
            </div>
            <div>
              <label htmlFor="fp-period" className="block text-xs font-medium text-gray-500 mb-1">Período</label>
              <input id="fp-period" type="number" min={1} max={6} value={period} onChange={(e) => setPeriod(e.target.value)} className="input w-24" />
            </div>
            <button className="btn-primary" disabled={!municipalityId || siconfiMut.isPending} onClick={() => siconfiMut.mutate()}>
              Coletar SICONFI
            </button>
            <button className="btn-secondary" disabled={!municipalityId || ibgeMut.isPending} onClick={() => ibgeMut.mutate()}>
              Atualizar IBGE
            </button>
            <div>
              <label htmlFor="fp-file" className="block text-xs font-medium text-gray-500 mb-1">Importar folha (CSV/XLSX)</label>
              <input id="fp-file" type="file" accept=".csv,.xlsx" className="input w-56" disabled={!municipalityId}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) importMut.mutate(f); }} />
            </div>
          </>
        )}
      </div>

      <section className="card p-5" aria-label="Relatórios fiscais">
        <h2 className="font-semibold mb-3">Relatórios fiscais coletados</h2>
        {fiscal.isLoading ? <LoadingPage /> : fiscal.isError ? <ErrorState onRetry={() => fiscal.refetch()} /> :
          !fiscal.data.items.length ? <EmptyState title="Nenhum relatório fiscal coletado ainda" /> : (
          <ul className="space-y-2">
            {fiscal.data.items.map((r: Any) => (
              <li key={r.id} className="text-sm">
                <button className="font-medium hover:underline" onClick={() => setReportId(r.id)}>
                  {r.type} {r.year}{r.period ? ` · período ${r.period}` : ''}{r.power ? ` · poder ${r.power}` : ''}
                </button>{' '}
                {r.municipality.city}/{r.municipality.state} · {r._count.entries} linha(s) · coletado {formatDateTime(r.collectedAt)} ·{' '}
                <SourceLink url={r.sourceUrl} />
              </li>
            ))}
          </ul>
        )}
        {report.data && (
          <div className="mt-4 overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full min-w-[640px]">
              <thead><tr><th className="table-header">Anexo</th><th className="table-header">Conta</th>
                <th className="table-header">Coluna</th><th className="table-header">Valor</th></tr></thead>
              <tbody>
                {report.data.entries.slice(0, 300).map((e: Any) => (
                  <tr key={e.id} className="border-t border-gray-100 dark:border-gray-700">
                    <td className="table-cell">{e.annex ?? ''}</td>
                    <td className="table-cell">{e.account ?? e.label ?? e.accountCode ?? ''}</td>
                    <td className="table-cell">{e.column ?? ''}</td>
                    <td className="table-cell">{formatCurrency(e.value != null ? Number(e.value) : null)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card p-5" aria-label="Folha de pagamento">
        <h2 className="font-semibold mb-3">Folha de pagamento (agregado)</h2>
        {payroll.isLoading ? <LoadingPage /> : payroll.isError ? <ErrorState onRetry={() => payroll.refetch()} /> :
          payroll.data.summary.entries === 0 ? (
            <EmptyState title="Nenhuma folha importada ainda"
              description="A coleta automática da folha depende de fonte pública acessível; enquanto isso, analista pode importar CSV/XLSX oficial." />
          ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
              <StatCard title="Registros" value={payroll.data.summary.entries} />
              <StatCard title="Bruto total" value={formatCurrency(payroll.data.summary.gross)} color="blue" />
              <StatCard title="Descontos" value={formatCurrency(payroll.data.summary.deductions)} color="orange" />
              <StatCard title="Líquido total" value={formatCurrency(payroll.data.summary.net)} color="green" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px]">
                <thead><tr><th className="table-header">Competência</th><th className="table-header">Servidor</th>
                  <th className="table-header">CPF</th><th className="table-header">Cargo/órgão</th>
                  <th className="table-header">Bruto</th><th className="table-header">Líquido</th><th className="table-header">Fonte</th></tr></thead>
                <tbody>
                  {payroll.data.items.map((p: Any) => (
                    <tr key={p.id} className="border-t border-gray-100 dark:border-gray-700">
                      <td className="table-cell">{String(p.month).padStart(2, '0')}/{p.year}</td>
                      <td className="table-cell">{p.publicServant?.name ?? 'não informado'}</td>
                      <td className="table-cell font-mono text-xs">{p.publicServant?.documentMasked ?? 'mascarado'}</td>
                      <td className="table-cell">{p.role ?? ''} {p.organ ? `· ${p.organ}` : ''}</td>
                      <td className="table-cell">{formatCurrency(p.grossAmount != null ? Number(p.grossAmount) : null)}</td>
                      <td className="table-cell">{formatCurrency(p.netAmount != null ? Number(p.netAmount) : null)}</td>
                      <td className="table-cell"><SourceLink url={p.sourceUrl} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------ Agendamentos
export function Schedules() {
  const qc = useQueryClient();
  const { data: municipalities } = useQuery({ queryKey: ['municipalities'], queryFn: () => getMunicipalities() });
  const { data: catalog } = useQuery({ queryKey: ['catalog-all'], queryFn: () => getCatalog({ limit: '100' }) });
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['schedules'], queryFn: getSchedules });
  const [form, setForm] = useState({ kind: 'collection', municipalityId: '', apiCatalogEntryId: '', intervalMinutes: 1440 });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['schedules'] });
  const createMut = useMutation({
    mutationFn: () => createSchedule({
      kind: form.kind, intervalMinutes: Number(form.intervalMinutes),
      ...(form.kind === 'health_check' ? { apiCatalogEntryId: form.apiCatalogEntryId } : {}),
      ...(form.kind !== 'health_check' && form.municipalityId ? { municipalityId: form.municipalityId } : {}),
    }),
    onSuccess: () => { toast.success('Agendamento criado'); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const toggleMut = useMutation({
    mutationFn: (s: Any) => updateSchedule(s.id, { enabled: !s.enabled }),
    onSuccess: invalidate, onError: (e) => toast.error(errMsg(e)),
  });
  const deleteMut = useMutation({
    mutationFn: deleteSchedule,
    onSuccess: () => { toast.success('Agendamento excluído'); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const runMut = useMutation({
    mutationFn: runDueSchedules,
    onSuccess: (r) => { toast.success(`Executados: ${JSON.stringify(r.executed)}`); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Agendamentos" description="Coleta, health check, SICONFI, IBGE e relatórios recorrentes (admin)"
        action={<button className="btn-secondary" disabled={runMut.isPending} onClick={() => runMut.mutate()}>Executar vencidos</button>} />
      <form className="card p-4 flex flex-wrap gap-3 items-end"
        onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }}>
        <div>
          <label htmlFor="sch-kind" className="block text-xs font-medium text-gray-500 mb-1">Tipo</label>
          <select id="sch-kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className="input w-40">
            <option value="collection">Coleta municipal</option>
            <option value="health_check">Health check API</option>
            <option value="siconfi">SICONFI</option>
            <option value="ibge">IBGE</option>
            <option value="report">Relatório</option>
          </select>
        </div>
        {form.kind === 'health_check' ? (
          <div>
            <label htmlFor="sch-api" className="block text-xs font-medium text-gray-500 mb-1">API</label>
            <select id="sch-api" value={form.apiCatalogEntryId} required
              onChange={(e) => setForm({ ...form, apiCatalogEntryId: e.target.value })} className="input w-56">
              <option value="">Selecione a API</option>
              {catalog?.items?.map((a: Any) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        ) : (
          <div>
            <label htmlFor="sch-mun" className="block text-xs font-medium text-gray-500 mb-1">Município</label>
            <select id="sch-mun" value={form.municipalityId}
              onChange={(e) => setForm({ ...form, municipalityId: e.target.value })} className="input w-56">
              <option value="">Selecione o município</option>
              {(municipalities as Municipality[] | undefined)?.map((m) => (
                <option key={m.id} value={m.id}>{m.city}/{m.state}</option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="sch-interval" className="block text-xs font-medium text-gray-500 mb-1">Intervalo (min)</label>
          <input id="sch-interval" type="number" min={1} value={form.intervalMinutes}
            onChange={(e) => setForm({ ...form, intervalMinutes: Number(e.target.value) })} className="input w-32" />
        </div>
        <button type="submit" className="btn-primary" disabled={createMut.isPending}>Criar agendamento</button>
      </form>
      {isLoading ? <LoadingPage /> : isError ? <ErrorState onRetry={() => refetch()} /> :
        !data.items.length ? <div className="card"><EmptyState title="Nenhum agendamento" /></div> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead><tr><th className="table-header">Tipo</th><th className="table-header">Alvo</th>
              <th className="table-header">Intervalo</th><th className="table-header">Próxima</th>
              <th className="table-header">Última / status</th><th className="table-header">Ações</th></tr></thead>
            <tbody>
              {data.items.map((s: Any) => (
                <tr key={s.id} className="border-t border-gray-100 dark:border-gray-700">
                  <td className="table-cell">{s.kind}</td>
                  <td className="table-cell">{s.municipality ? `${s.municipality.city}/${s.municipality.state}` : s.apiCatalogEntry?.name ?? '—'}</td>
                  <td className="table-cell">{s.intervalMinutes} min</td>
                  <td className="table-cell">{formatDateTime(s.nextRunAt)}</td>
                  <td className="table-cell">{formatDateTime(s.lastRunAt)} · {s.lastStatus ?? 'nunca executou'}
                    {s.lastError && <div className="text-xs text-red-600">{s.lastError}</div>}</td>
                  <td className="table-cell space-x-2">
                    <button className="btn-secondary px-2 py-1 text-xs" onClick={() => toggleMut.mutate(s)}>
                      {s.enabled ? 'Desativar' : 'Ativar'}
                    </button>
                    <button className="btn-secondary px-2 py-1 text-xs" onClick={() => deleteMut.mutate(s.id)}>Excluir</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------- OSINT
export function Osint() {
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const analyst = hasRole('admin', 'analyst');
  const queries = useQuery({ queryKey: ['osint-queries'], queryFn: getOsintQueries });
  const documents = useQuery({ queryKey: ['documents'], queryFn: () => getDocuments() });
  const [form, setForm] = useState({ name: '', template: '', category: 'geral', institution: '' });
  const [csv, setCsv] = useState('');
  const [compare, setCompare] = useState<Any>(null);
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['osint-queries'] });
    qc.invalidateQueries({ queryKey: ['documents'] });
  };
  const createMut = useMutation({
    mutationFn: () => createOsintQuery(form),
    onSuccess: () => { toast.success('Consulta criada'); setForm({ name: '', template: '', category: 'geral', institution: '' }); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const toggleMut = useMutation({
    mutationFn: (q: Any) => updateOsintQuery(q.id, { enabled: !q.enabled }),
    onSuccess: invalidate, onError: (e) => toast.error(errMsg(e)),
  });
  const deleteMut = useMutation({
    mutationFn: deleteOsintQuery,
    onSuccess: () => { toast.success('Consulta excluída'); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const runMut = useMutation({
    mutationFn: (id: string) => runOsintQuery(id, { vars: {}, limit: 10 }),
    onSuccess: () => { toast.success('Consulta executada'); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const importMut = useMutation({
    mutationFn: () => importOsintResults({ csv }),
    onSuccess: (r) => { toast.success(`Importados: ${JSON.stringify(r)}`); setCsv(''); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const fetchMut = useMutation({
    mutationFn: fetchDocument,
    onSuccess: (r) => { toast.success(r.changed ? `Nova versão ${r.version}` : 'Sem mudança'); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const compareMut = useMutation({
    mutationFn: compareDocument,
    onSuccess: setCompare,
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <div className="space-y-6">
      <PageHeader title="OSINT — documentos públicos"
        description="Descoberta só de conteúdo público, respeitando robots.txt e termos. Sem chave de buscador oficial, use a importação de resultados." />
      {analyst && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form className="card p-4 space-y-3" onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }}>
            <h2 className="font-semibold">Nova consulta</h2>
            <div>
              <label htmlFor="osint-name" className="block text-xs font-medium text-gray-500 mb-1">Nome</label>
              <input id="osint-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
            </div>
            <div>
              <label htmlFor="osint-template" className="block text-xs font-medium text-gray-500 mb-1">
                Template (site:, filetype:, intitle:, {'{{municipio}}'}…)
              </label>
              <input id="osint-template" required value={form.template}
                onChange={(e) => setForm({ ...form, template: e.target.value })} className="input"
                placeholder="site:exemplo.gov.br filetype:pdf edital {{ano}}" />
            </div>
            <div className="flex gap-3">
              <div className="flex-1">
                <label htmlFor="osint-cat" className="block text-xs font-medium text-gray-500 mb-1">Categoria</label>
                <select id="osint-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="input">
                  <option value="geral">Geral</option><option value="diario_oficial">Diário oficial</option>
                  <option value="edital">Edital</option><option value="contrato">Contrato</option>
                  <option value="relatorio">Relatório</option>
                </select>
              </div>
              <div className="flex-1">
                <label htmlFor="osint-inst" className="block text-xs font-medium text-gray-500 mb-1">Instituição</label>
                <input id="osint-inst" value={form.institution}
                  onChange={(e) => setForm({ ...form, institution: e.target.value })} className="input" />
              </div>
            </div>
            <button type="submit" className="btn-primary" disabled={createMut.isPending}>Criar consulta</button>
          </form>
          <form className="card p-4 space-y-3" onSubmit={(e) => { e.preventDefault(); importMut.mutate(); }}>
            <h2 className="font-semibold">Importar resultados (CSV)</h2>
            <label htmlFor="osint-csv" className="block text-xs font-medium text-gray-500">
              CSV com coluna url/link (e title/snippet opcionais)
            </label>
            <textarea id="osint-csv" required rows={6} value={csv} onChange={(e) => setCsv(e.target.value)}
              className="input font-mono text-xs" placeholder={'url,title\nhttps://exemplo.gov.br/edital.pdf,Edital'} />
            <button type="submit" className="btn-primary" disabled={importMut.isPending}>Importar resultados</button>
          </form>
        </div>
      )}
      <section className="card p-5" aria-label="Consultas OSINT">
        <h2 className="font-semibold mb-3">Consultas configuradas</h2>
        {queries.isLoading ? <LoadingPage /> : queries.isError ? <ErrorState onRetry={() => queries.refetch()} /> :
          !queries.data.items.length ? <EmptyState title="Nenhuma consulta" /> : (
          <ul className="space-y-2">
            {queries.data.items.map((q: Any) => (
              <li key={q.id} className="text-sm border-b border-gray-100 dark:border-gray-700 pb-2">
                <strong>{q.name}</strong> <span className="badge-gray">{q.category}</span>{' '}
                <span className="text-gray-500">{q.enabled ? 'ativa' : 'desativada'} · {q._count.documents} documento(s)</span>
                <div className="font-mono text-xs text-gray-500 break-all">{q.template}</div>
                {analyst && (
                  <div className="flex gap-2 mt-1">
                    <button className="btn-secondary px-2 py-1 text-xs" disabled={!q.enabled || runMut.isPending}
                      onClick={() => runMut.mutate(q.id)}>Executar</button>
                    <button className="btn-secondary px-2 py-1 text-xs" onClick={() => toggleMut.mutate(q)}>
                      {q.enabled ? 'Desativar' : 'Ativar'}
                    </button>
                    {hasRole('admin') && (
                      <button className="btn-secondary px-2 py-1 text-xs" onClick={() => deleteMut.mutate(q.id)}>Excluir</button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card p-5" aria-label="Documentos descobertos">
        <h2 className="font-semibold mb-3">Documentos descobertos</h2>
        {documents.isLoading ? <LoadingPage /> : documents.isError ? <ErrorState onRetry={() => documents.refetch()} /> :
          !documents.data.items.length ? <EmptyState title="Nenhum documento descoberto ainda" /> : (
          <ul className="space-y-2">
            {documents.data.items.map((d: Any) => (
              <li key={d.id} className="text-sm border-b border-gray-100 dark:border-gray-700 pb-2">
                <a href={d.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">{d.title || d.url}</a>
                <div className="text-xs text-gray-500">
                  {d.provider} · {d.validationStatus} · {d._count.versions} versão(ões) · descoberto {formatDateTime(d.discoveredAt)}
                </div>
                {d.snippet && <p className="text-gray-500 line-clamp-2">{d.snippet}</p>}
                <div className="flex gap-2 mt-1">
                  {analyst && (
                    <button className="btn-secondary px-2 py-1 text-xs" disabled={fetchMut.isPending}
                      onClick={() => fetchMut.mutate(d.id)}>Buscar versão (fetch seguro)</button>
                  )}
                  {d._count.versions >= 2 && (
                    <button className="btn-secondary px-2 py-1 text-xs" onClick={() => compareMut.mutate(d.id)}>
                      Comparar versões
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {compare && (
          <div className="mt-4 text-sm space-y-2" aria-label="Resultado da comparação">
            <p>Similaridade {(compare.similarity * 100).toFixed(1)}% · +{compare.addedCount} / −{compare.removedCount} linhas
              (v{compare.from.version} → v{compare.to.version})</p>
            {compare.added.slice(0, 20).map((line: string, i: number) => (
              <p key={`a${i}`} className="text-green-700 dark:text-green-400 font-mono text-xs">+ {line}</p>
            ))}
            {compare.removed.slice(0, 20).map((line: string, i: number) => (
              <p key={`r${i}`} className="text-red-700 dark:text-red-400 font-mono text-xs">− {line}</p>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// -------------------------------------------------------------- Correlação
export function Correlation() {
  const { hasRole } = useAuth();
  const [type, setType] = useState('contract');
  const [id, setId] = useState('');
  const [graph, setGraph] = useState<Any>(null);
  const graphMut = useMutation({
    mutationFn: () => getEntityGraph(type, id.trim()),
    onSuccess: setGraph,
    onError: (e) => toast.error(errMsg(e)),
  });
  const recalcMut = useMutation({
    mutationFn: recalculateCorrelations,
    onSuccess: (r) => toast.success(`Correlações recalculadas: ${JSON.stringify(r)}`),
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <div className="space-y-6">
      <PageHeader title="Correlação entre fontes"
        description="Vínculos determinísticos com confiança e evidências. Divergência é evidência para análise humana, nunca acusação."
        action={hasRole('admin', 'analyst') ? (
          <button className="btn-primary" disabled={recalcMut.isPending} onClick={() => recalcMut.mutate()}>
            Recalcular correlações
          </button>
        ) : undefined} />
      <form className="card p-4 flex flex-wrap gap-3 items-end"
        onSubmit={(e) => { e.preventDefault(); graphMut.mutate(); }}>
        <div>
          <label htmlFor="corr-type" className="block text-xs font-medium text-gray-500 mb-1">Tipo de entidade</label>
          <select id="corr-type" value={type} onChange={(e) => setType(e.target.value)} className="input w-44">
            {['contract', 'procurement', 'supplier', 'payment', 'document', 'municipality', 'sanction'].map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
        <div className="flex-1 min-w-64">
          <label htmlFor="corr-id" className="block text-xs font-medium text-gray-500 mb-1">ID da entidade</label>
          <input id="corr-id" required value={id} onChange={(e) => setId(e.target.value)} className="input font-mono text-xs" />
        </div>
        <button type="submit" className="btn-primary" disabled={graphMut.isPending}>Ver grafo</button>
      </form>
      {graph && (
        <section className="card p-5" aria-label="Grafo da entidade">
          <h2 className="font-semibold mb-3">{graph.entity.type} · {graph.entity.id}</h2>
          {graph.neighbors.length === 0 ? (
            <EmptyState title="Nenhum vínculo" description="Recalcule as correlações ou confira o ID." />
          ) : (
            <ul className="space-y-2">
              {graph.neighbors.map((n: Any, i: number) => (
                <li key={i} className="text-sm border-b border-gray-100 dark:border-gray-700 pb-2">
                  <span className="badge-blue mr-2">{n.relation}</span>
                  {n.direction === 'out' ? '→' : '←'} {n.type} <code className="text-xs">{n.id}</code>
                  <div className="text-xs text-gray-500">
                    confiança {(n.confidence * 100).toFixed(0)}% · método {n.method} · {formatDateTime(n.createdAt)}
                  </div>
                  {n.evidence && (
                    <pre className="text-xs bg-gray-50 dark:bg-gray-900/50 rounded p-2 overflow-x-auto">
                      {JSON.stringify(n.evidence, null, 2)}
                    </pre>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

// ----------------------------------------------------- IA, relatórios, digest
export function Analysis() {
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const analyst = hasRole('admin', 'analyst');
  const [kind, setKind] = useState('qa');
  const [question, setQuestion] = useState('');
  const [entityType, setEntityType] = useState('contract');
  const [entityId, setEntityId] = useState('');
  const [municipalityId, setMunicipalityId] = useState('');
  const [result, setResult] = useState<Any>(null);
  const [unavailable, setUnavailable] = useState('');
  const analyses = useQuery({ queryKey: ['ai-analyses'], queryFn: getAiAnalyses });
  const reports = useQuery({ queryKey: ['reports'], queryFn: getReports });
  const digest = useQuery({ queryKey: ['alert-digest'], queryFn: getAlertDigest });
  const [report, setReport] = useState<Any>(null);

  const aiMut = useMutation({
    mutationFn: () => runAi({
      kind,
      ...(kind === 'qa' && { question }),
      ...(kind === 'summarize' && { entityType, entityId }),
      ...(municipalityId && { municipalityId }),
    }),
    onSuccess: (r) => {
      setResult(r); setUnavailable('');
      qc.invalidateQueries({ queryKey: ['ai-analyses'] });
    },
    onError: (e: Any) => {
      if (e?.response?.status === 503) setUnavailable(errMsg(e));
      else toast.error(errMsg(e));
    },
  });
  const anomaliesMut = useMutation({
    mutationFn: () => runAnomalies(municipalityId || undefined),
    onSuccess: (r) => toast.success(`Anomalias: ${JSON.stringify(r)}`),
    onError: (e) => toast.error(errMsg(e)),
  });
  const reportMut = useMutation({
    mutationFn: (reportKind: string) => generateReport({
      kind: reportKind, ...(municipalityId && { municipalityId }),
    }),
    onSuccess: (r) => { setReport(r); qc.invalidateQueries({ queryKey: ['reports'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const dispatchMut = useMutation({
    mutationFn: dispatchDigest,
    onSuccess: (r) => toast.success(`Digest: ${JSON.stringify(r)}`),
    onError: (e) => toast.error(errMsg(e)),
  });

  const renderAnalysis = (a: Any) => (
    <div className="space-y-3 text-sm">
      <p>{a.output?.summary}</p>
      <p className="text-xs text-gray-500">
        modelo {a.model} · {formatDateTime(a.createdAt)} · afirmações descartadas sem citação: {a.droppedClaims}
      </p>
      <ul className="space-y-2">
        {(a.output?.claims ?? []).map((c: Any, i: number) => (
          <li key={i} className="border-b border-gray-100 dark:border-gray-700 pb-2">
            <span className="badge-gray mr-2">{c.kind}</span>{c.statement}
            <ul className="mt-1 space-y-1">
              {(c.citations ?? []).map((cit: Any, j: number) => (
                <li key={j} className="text-xs text-gray-500">
                  “{cit.excerpt}” — {cit.source ?? cit.ref} · confiança {Math.round((cit.confidence ?? 0) * 100)}% ·{' '}
                  <SourceLink url={cit.url} />
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Análise, relatórios e alertas"
        description="IA só com citação de fonte coletada; relatórios públicos de dados reais" />
      {analyst && (
        <form className="card p-4 space-y-3" onSubmit={(e) => { e.preventDefault(); aiMut.mutate(); }}>
          <h2 className="font-semibold">Perguntar / resumir com IA</h2>
          <div className="flex flex-wrap gap-3">
            <div>
              <label htmlFor="ai-kind" className="block text-xs font-medium text-gray-500 mb-1">Tipo</label>
              <select id="ai-kind" value={kind} onChange={(e) => setKind(e.target.value)} className="input w-52">
                <option value="qa">Pergunta sobre dados indexados</option>
                <option value="summarize">Resumir entidade</option>
                <option value="explain_variation">Explicar variação</option>
                <option value="executive_report">Relatório executivo</option>
              </select>
            </div>
            <div>
              <label htmlFor="ai-mun" className="block text-xs font-medium text-gray-500 mb-1">Município (opcional)</label>
              <MunicipalitySelect id="ai-mun" value={municipalityId} onChange={setMunicipalityId} />
            </div>
          </div>
          {kind === 'qa' && (
            <div>
              <label htmlFor="ai-question" className="block text-xs font-medium text-gray-500 mb-1">Pergunta</label>
              <input id="ai-question" required value={question} onChange={(e) => setQuestion(e.target.value)} className="input" />
            </div>
          )}
          {kind === 'summarize' && (
            <div className="flex flex-wrap gap-3">
              <div>
                <label htmlFor="ai-entity-type" className="block text-xs font-medium text-gray-500 mb-1">Entidade</label>
                <select id="ai-entity-type" value={entityType} onChange={(e) => setEntityType(e.target.value)} className="input w-40">
                  <option value="contract">Contrato</option>
                  <option value="document">Documento</option>
                  <option value="fiscal">Fiscal</option>
                </select>
              </div>
              <div className="flex-1 min-w-64">
                <label htmlFor="ai-entity-id" className="block text-xs font-medium text-gray-500 mb-1">ID</label>
                <input id="ai-entity-id" required value={entityId} onChange={(e) => setEntityId(e.target.value)} className="input font-mono text-xs" />
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={aiMut.isPending}>
              {aiMut.isPending ? 'Analisando…' : 'Executar análise'}
            </button>
            <button type="button" className="btn-secondary" disabled={anomaliesMut.isPending}
              onClick={() => anomaliesMut.mutate()}>Rodar anomalias</button>
          </div>
          {unavailable && (
            <p role="alert" className="text-sm bg-amber-50 dark:bg-amber-900/20 border border-amber-200 rounded p-3">
              IA indisponível: {unavailable} Configure AI_API_KEY/AI_MODEL no servidor — nenhuma resposta é simulada.
            </p>
          )}
          {result && renderAnalysis(result)}
        </form>
      )}

      <section className="card p-5" aria-label="Análises anteriores">
        <h2 className="font-semibold mb-3">Análises com citação</h2>
        {analyses.isLoading ? <LoadingPage /> : analyses.isError ? <ErrorState onRetry={() => analyses.refetch()} /> :
          !analyses.data.items.length ? <EmptyState title="Nenhuma análise gerada ainda" /> : (
          <div className="space-y-6">
            {analyses.data.items.slice(0, 5).map((a: Any) => (
              <article key={a.id}>{renderAnalysis(a)}</article>
            ))}
          </div>
        )}
      </section>

      <section className="card p-5" aria-label="Relatórios públicos">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="font-semibold">Relatórios públicos</h2>
          {analyst && (
            <div className="flex gap-2">
              <button className="btn-secondary" disabled={reportMut.isPending} onClick={() => reportMut.mutate('daily')}>
                Gerar diário
              </button>
              <button className="btn-secondary" disabled={reportMut.isPending} onClick={() => reportMut.mutate('weekly')}>
                Gerar semanal
              </button>
            </div>
          )}
        </div>
        {reports.isLoading ? <LoadingPage /> : reports.isError ? <ErrorState onRetry={() => reports.refetch()} /> :
          !reports.data.items.length ? <EmptyState title="Nenhum relatório gerado ainda" /> : (
          <ul className="space-y-2">
            {reports.data.items.map((r: Any) => (
              <li key={r.id} className="text-sm">
                <button className="font-medium hover:underline"
                  onClick={async () => setReport(await getReport(r.id))}>{r.title}</button>{' '}
                <span className="text-xs text-gray-500">
                  {r.kind} · {formatDate(r.periodStart)} a {formatDate(r.periodEnd)} · {r.generatedBy}
                </span>
              </li>
            ))}
          </ul>
        )}
        {report && (
          <pre className="mt-4 whitespace-pre-wrap text-sm bg-gray-50 dark:bg-gray-900/50 rounded p-4 overflow-x-auto">
            {report.markdown}
          </pre>
        )}
      </section>

      <section className="card p-5" aria-label="Digest de alertas">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="font-semibold">Digest de alertas</h2>
          {analyst && (
            <button className="btn-secondary" disabled={dispatchMut.isPending} onClick={() => dispatchMut.mutate()}>
              Enviar ao webhook configurado
            </button>
          )}
        </div>
        {digest.isLoading ? <LoadingPage /> : digest.isError ? <ErrorState onRetry={() => digest.refetch()} /> : (
          <div className="text-sm space-y-2">
            <p>{digest.data.totalOpen} alerta(s) aberto(s) · gerado {formatDateTime(digest.data.generatedAt)}</p>
            <p className="text-xs text-gray-500">
              Canais: webhook {digest.data.channels.webhook} · e-mail {digest.data.channels.email} ·
              telegram {digest.data.channels.telegram}
            </p>
            {digest.data.groups.map((g: Any) => (
              <div key={`${g.entityType}:${g.entityId}`} className="border-b border-gray-100 dark:border-gray-700 pb-2">
                <strong>{g.entityType} · {g.entityId}</strong> — {g.count} alerta(s), maior severidade {g.highestSeverity}
                <ul className="text-gray-500">
                  {g.alerts.map((a: Any) => <li key={a.id}>{a.title} ({a.severity})</li>)}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
