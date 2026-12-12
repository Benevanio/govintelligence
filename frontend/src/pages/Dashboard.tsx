import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2, FileText, FileCheck, AlertTriangle, Activity, Database,
  FileSearch, History, CreditCard, Users,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { createCollection, getDashboardOverview, getMunicipalities } from '../services/api';
import {
  StatCard, LoadingPage, Disclaimer, PageHeader, EmptyState, ErrorState,
  SeverityBadge, SourceLink,
} from '../components/ui';
import { MunicipalityMap } from '../components/MunicipalityMap';
import { formatCurrency, formatDate, formatDateTime, BRAZIL_STATES } from '../utils';
import { useAuth } from '../auth/AuthContext';
import type { Municipality } from '../types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export function Dashboard() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const [state, setState] = useState('');
  const [municipalityId, setMunicipalityId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [source, setSource] = useState('');
  const [severity, setSeverity] = useState('');

  const params: Record<string, string> = {
    ...(state && { state }),
    ...(municipalityId && { municipalityId }),
    ...(from && { from }),
    ...(to && { to }),
    ...(source && { source }),
    ...(severity && { severity }),
  };
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['dashboard-overview', params],
    queryFn: () => getDashboardOverview(params),
  });
  const { data: municipalities } = useQuery({
    queryKey: ['municipalities'],
    queryFn: () => getMunicipalities({ enabled: 'true' }),
  });

  const collectMut = useMutation({
    mutationFn: () => {
      const now = new Date();
      return createCollection({ municipalityId, year: now.getFullYear(), months: [now.getMonth() + 1] });
    },
    onSuccess: () => {
      toast.success('Coleta disparada');
      qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
    },
    onError: () => toast.error('Erro ao disparar coleta'),
  });

  const s = data?.summary;
  const apisUp = data?.apis?.byStatus?.operational ?? 0;
  const apisDown = (data?.apis?.byStatus?.down ?? 0) + (data?.apis?.byStatus?.degraded ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Central de Inteligência"
        description="Dados públicos coletados de fontes oficiais — consulta livre, sem login" />

      <div className="card p-4 flex flex-wrap gap-3 items-end" role="search" aria-label="Filtros do dashboard">
        <div>
          <label htmlFor="f-state" className="block text-xs font-medium text-gray-500 mb-1">UF</label>
          <select id="f-state" value={state} onChange={(e) => setState(e.target.value)} className="input w-24">
            <option value="">Todas</option>
            {BRAZIL_STATES.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="f-mun" className="block text-xs font-medium text-gray-500 mb-1">Município</label>
          <select id="f-mun" value={municipalityId} onChange={(e) => setMunicipalityId(e.target.value)} className="input w-52">
            <option value="">Todos os municípios</option>
            {(municipalities as Municipality[] | undefined)?.map((m) => (
              <option key={m.id} value={m.id}>{m.city}/{m.state}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="f-from" className="block text-xs font-medium text-gray-500 mb-1">De</label>
          <input id="f-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="input w-40" />
        </div>
        <div>
          <label htmlFor="f-to" className="block text-xs font-medium text-gray-500 mb-1">Até</label>
          <input id="f-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="input w-40" />
        </div>
        <div>
          <label htmlFor="f-source" className="block text-xs font-medium text-gray-500 mb-1">Fonte (coleta)</label>
          <input id="f-source" value={source} onChange={(e) => setSource(e.target.value)} placeholder="ex.: pncp" className="input w-32" />
        </div>
        <div>
          <label htmlFor="f-sev" className="block text-xs font-medium text-gray-500 mb-1">Relevância</label>
          <select id="f-sev" value={severity} onChange={(e) => setSeverity(e.target.value)} className="input w-44">
            <option value="">Todas</option>
            <option value="informative">Informativo</option>
            <option value="attention">Atenção</option>
            <option value="requires_analysis">Requer análise</option>
            <option value="high_relevance">Alta relevância</option>
          </select>
        </div>
      </div>

      <Disclaimer />

      {isLoading ? <LoadingPage /> : isError ? (
        <ErrorState message="Erro ao carregar o dashboard." onRetry={() => refetch()} />
      ) : !data?.hasData ? (
        <div className="card">
          <EmptyState icon={Database} title="Nenhum dado coletado ainda"
            description="Ainda não há contratos, licitações ou pagamentos coletados para os filtros selecionados. Nada é exibido sem fonte real."
            action={hasRole('admin', 'analyst') && municipalityId ? (
              <button onClick={() => collectMut.mutate()} disabled={collectMut.isPending} className="btn-primary">
                {collectMut.isPending ? 'Disparando…' : 'Coletar agora'}
              </button>
            ) : hasRole('admin', 'analyst') ? (
              <span className="text-sm text-gray-500">Selecione um município para disparar a coleta.</span>
            ) : (
              <Link to="/municipalities" className="btn-secondary">Ver municípios monitorados</Link>
            )} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <StatCard title="Municípios" value={s.municipalities} icon={Building2} color="blue" />
            <StatCard title="Contratos" value={s.contracts} sub={formatCurrency(s.totalContracted)} icon={FileCheck} color="green" />
            <StatCard title="Licitações" value={s.procurements} icon={FileText} color="purple" />
            <StatCard title="Pagamentos" value={s.payments} sub={formatCurrency(s.totalPayments)} icon={CreditCard} color="gray" />
            <StatCard title="APIs no ar / fora" value={`${apisUp} / ${apisDown}`}
              sub={`${data.apis.openIncidents.length} incidente(s) aberto(s)`} icon={Activity} color={apisDown ? 'red' : 'green'} />
            <StatCard title="Achados" value={s.findings} sub={`${data.openAlertsCount} alerta(s) aberto(s)`}
              icon={AlertTriangle} color={s.findings ? 'orange' : 'gray'} />
          </div>
          {s.contractedPerCapita != null && (
            <p className="text-sm text-gray-600 dark:text-gray-300">
              <Users size={14} className="inline mr-1" />
              Contratado per capita: <strong>{formatCurrency(s.contractedPerCapita)}</strong>{' '}
              (população IBGE somada: {s.population?.toLocaleString('pt-BR')})
            </p>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="card p-5" aria-label="Mapa de municípios">
              <h2 className="font-semibold mb-3">Municípios monitorados</h2>
              <MunicipalityMap municipalities={data.municipalities} selectedId={municipalityId}
                onSelect={(id) => navigate(`/municipalities/${id}`)} />
            </section>
            <section className="card p-5" aria-label="Alertas recentes">
              <h2 className="font-semibold mb-3">Alertas priorizados</h2>
              {data.alerts.length === 0 ? <p className="text-sm text-gray-500">Nenhum alerta aberto.</p> : (
                <ul className="space-y-2">
                  {data.alerts.map((a: Any) => (
                    <li key={a.id} className="text-sm border-b border-gray-100 dark:border-gray-700 pb-2">
                      <span className="badge-gray mr-2">{a.severity}</span><strong>{a.title}</strong>
                      <div className="text-xs text-gray-500">{a.message} · {formatDateTime(a.createdAt)}</div>
                    </li>
                  ))}
                </ul>
              )}
              {data.apis.openIncidents.length > 0 && (
                <>
                  <h3 className="font-medium mt-4 mb-2 text-sm">Incidentes de API</h3>
                  <ul className="space-y-1 text-sm">
                    {data.apis.openIncidents.map((i: Any) => (
                      <li key={i.id}>{i.title} <span className="text-xs text-gray-500">desde {formatDateTime(i.openedAt)}</span></li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="card p-5" aria-label="Contratos recentes">
              <h2 className="font-semibold mb-3">Contratos recentes</h2>
              {data.recentContracts.length === 0 ? <p className="text-sm text-gray-500">Sem contratos no período.</p> : (
                <ul className="space-y-2">
                  {data.recentContracts.map((c: Any) => (
                    <li key={c.id} className="text-sm border-b border-gray-100 dark:border-gray-700 pb-2">
                      <Link to={`/municipalities/${c.municipality.id}`} className="font-medium hover:underline">
                        {c.municipality.city}/{c.municipality.state}
                      </Link>{' '}· {c.object || c.contractNumber || 'Contrato'}
                      <div className="text-xs text-gray-500">
                        {formatCurrency(c.currentValue != null ? Number(c.currentValue) : null)} ·{' '}
                        {c.supplier?.name ?? 'fornecedor não informado'} · início {formatDate(c.startDate)} ·{' '}
                        coletado {formatDateTime(c.collectedAt)} via {c.collectionMethod ?? 'fonte não informada'} ·{' '}
                        <SourceLink url={c.sourceUrl} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="card p-5" aria-label="Licitações recentes">
              <h2 className="font-semibold mb-3">Licitações recentes</h2>
              {data.recentProcurements.length === 0 ? <p className="text-sm text-gray-500">Sem licitações no período.</p> : (
                <ul className="space-y-2">
                  {data.recentProcurements.map((p: Any) => (
                    <li key={p.id} className="text-sm border-b border-gray-100 dark:border-gray-700 pb-2">
                      <strong>{p.municipality.city}/{p.municipality.state}</strong> · {p.object || p.processNumber || 'Licitação'}
                      <div className="text-xs text-gray-500">
                        {p.modality ?? 'modalidade não informada'} · {p.status ?? ''} · publicado {formatDate(p.publicationDate)} ·{' '}
                        <SourceLink url={p.sourceUrl} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <section className="card p-5" aria-label="Achados recentes">
              <h2 className="font-semibold mb-3">Achados/anomalias</h2>
              {data.recentFindings.length === 0 ? <p className="text-sm text-gray-500">Nenhum achado.</p> : (
                <ul className="space-y-2">
                  {data.recentFindings.map((f: Any) => (
                    <li key={f.id} className="text-sm">
                      <SeverityBadge severity={f.severity} /> <strong>{f.title}</strong>
                      <div className="text-xs text-gray-500">
                        {f.municipality.city}/{f.municipality.state} · {formatDateTime(f.createdAt)} · <SourceLink url={f.sourceUrl} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="card p-5" aria-label="Documentos descobertos">
              <h2 className="font-semibold mb-3"><FileSearch size={16} className="inline mr-1" />Documentos descobertos</h2>
              {data.recentDocuments.length === 0 ? <p className="text-sm text-gray-500">Nenhum documento descoberto ainda.</p> : (
                <ul className="space-y-2">
                  {data.recentDocuments.map((d: Any) => (
                    <li key={d.id} className="text-sm">
                      <a href={d.url} target="_blank" rel="noreferrer" className="hover:underline">{d.title || d.url}</a>
                      <div className="text-xs text-gray-500">{d.provider} · {d.validationStatus} · {formatDateTime(d.discoveredAt)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="card p-5" aria-label="Mudanças recentes">
              <h2 className="font-semibold mb-3"><History size={16} className="inline mr-1" />Mudanças recentes</h2>
              {data.recentChanges.length === 0 ? <p className="text-sm text-gray-500">Nenhuma alteração detectada em re-coleta.</p> : (
                <ul className="space-y-2">
                  {data.recentChanges.map((c: Any) => (
                    <li key={c.id} className="text-sm">
                      {c.entityType} · campo <code>{c.field}</code>
                      <div className="text-xs text-gray-500">
                        {JSON.stringify(c.oldValue)} → {JSON.stringify(c.newValue)} · {c.source ?? ''} · {formatDateTime(c.detectedAt)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
