import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Building2, FileText, FileCheck, AlertTriangle, Activity, Database,
  FileSearch, History, CreditCard, Users,
} from 'lucide-react';
import { getDashboardOverview } from '../services/api';
import {
  StatCard, LoadingPage, Disclaimer, PageHeader, EmptyState, ErrorState,
  SeverityBadge, SourceLink,
} from '../components/ui';
import { MunicipalityMap } from '../components/MunicipalityMap';
import { UfMunicipalitySelect, type MunicipalityOption } from '../components/UfMunicipalitySelect';
import { MappingPanel } from '../components/MappingPanel';
import { formatCurrency, formatDate, formatDateTime } from '../utils';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export function Dashboard() {
  const navigate = useNavigate();
  const [state, setState] = useState('');
  const [municipalityId, setMunicipalityId] = useState('');
  const [selectedMunicipality, setSelectedMunicipality] = useState<MunicipalityOption | undefined>(undefined);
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

  const s = data?.summary;
  const apisUp = data?.apis?.byStatus?.operational ?? 0;
  const apisDown = (data?.apis?.byStatus?.down ?? 0) + (data?.apis?.byStatus?.degraded ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader title="O que o governo do seu município está fazendo?"
        description="Escolha o estado e a cidade: a gente busca os dados públicos oficiais para você. Consulta livre, sem login." />

      <section className="card p-5 space-y-4" aria-label="Mapear um município em 3 passos">
        <ol className="flex flex-wrap gap-x-6 gap-y-1 text-sm font-medium">
          <li className={state ? 'text-green-700 dark:text-green-400' : ''}>1. Escolha a UF</li>
          <li className={municipalityId ? 'text-green-700 dark:text-green-400' : state ? '' : 'text-gray-400'}>
            2. Escolha o município
          </li>
          <li className={municipalityId ? '' : 'text-gray-400'}>3. Inicie o mapeamento completo</li>
        </ol>
        <UfMunicipalitySelect
          uf={state}
          municipalityId={municipalityId}
          onChange={({ uf, municipalityId: id, municipality }) => {
            setState(uf); setMunicipalityId(id); setSelectedMunicipality(municipality);
          }}
        />
        {municipalityId && selectedMunicipality ? (
          <div className="border-t border-gray-100 dark:border-gray-700 pt-4 space-y-3">
            <MappingPanel
              municipalityId={municipalityId}
              municipalityLabel={`${selectedMunicipality.city}/${selectedMunicipality.state}`}
            />
            <Link to={`/municipalities/${municipalityId}`} className="btn-secondary inline-flex">
              Ver dados de {selectedMunicipality.city}
            </Link>
          </div>
        ) : (
          <p className="text-sm text-gray-500">
            {state
              ? 'Agora escolha o município — a lista já carregou do IBGE.'
              : 'Comece pela UF: os municípios dela carregam sozinhos, sem cadastro.'}
          </p>
        )}
      </section>

      <details className="card p-4">
        <summary className="cursor-pointer text-sm font-medium">Filtros avançados do painel</summary>
      <div className="flex flex-wrap gap-3 items-end mt-4" role="search" aria-label="Filtros do dashboard">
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
      </details>

      <Disclaimer />

      {isLoading ? <LoadingPage /> : isError ? (
        <ErrorState message="Erro ao carregar o dashboard." onRetry={() => refetch()} />
      ) : !data?.hasData ? (
        <div className="card">
          <EmptyState icon={Database} title="Nenhum dado coletado ainda"
            description="Ainda não há contratos, licitações ou pagamentos coletados para os filtros selecionados. Nada é exibido sem fonte real."
            action={municipalityId ? (
              <span className="text-sm text-gray-500">
                Use o botão “Iniciar mapeamento completo” no topo desta página para buscar os dados deste município.
              </span>
            ) : (
              <span className="text-sm text-gray-500">
                Escolha uma UF e um município no topo desta página para começar.
              </span>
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
                        {formatCurrency(c.currentValue != null ? Number(c.currentValue) : null)}{c.isRevenue && ' (o município recebe)'} ·{' '}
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
