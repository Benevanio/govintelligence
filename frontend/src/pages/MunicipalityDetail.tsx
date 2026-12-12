import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  getContracts, getFiscal, getMunicipality, getMunicipalityStats,
  getPayroll, getProcurements, getSupplierRanking, getTerritorialMunicipality,
} from '../services/api';
import { MappingPanel } from '../components/MappingPanel';
import {
  Disclaimer, EmptyState, ErrorState, LoadingPage, SourceLink, StatCard,
} from '../components/ui';
import { formatCurrency, formatDate, formatDateTime } from '../utils';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const SOURCE_STATUS_LABELS: Record<string, string> = {
  pending_validation: 'identificada, aguardando validação',
  identified: 'identificada',
  integration_pending: 'identificada, integração pendente',
  integrated: 'coletada pelo mapeamento',
  monitoring_operational: 'monitorada',
  unavailable: 'indisponível ou bloqueada (ver detalhe no mapeamento)',
  nonexistent: 'fonte inexistente',
  unverified: 'status não verificado',
};

/** Dashboard por município (pedido original): cada número com fonte/data. */
export function MunicipalityDetail() {
  const { id = '' } = useParams();
  const municipality = useQuery({ queryKey: ['municipality', id], queryFn: () => getMunicipality(id) });
  const stats = useQuery({ queryKey: ['municipality-stats', id], queryFn: () => getMunicipalityStats(id) });
  const contracts = useQuery({
    queryKey: ['contracts', id],
    queryFn: () => getContracts({ municipalityId: id, limit: '20' }),
  });
  const procurements = useQuery({
    queryKey: ['procurements', id],
    queryFn: () => getProcurements({ municipalityId: id, limit: '20' }),
  });
  const ranking = useQuery({ queryKey: ['supplier-ranking', id], queryFn: () => getSupplierRanking(id) });
  const fiscal = useQuery({ queryKey: ['fiscal', id], queryFn: () => getFiscal({ municipalityId: id }) });
  const payroll = useQuery({ queryKey: ['payroll', id], queryFn: () => getPayroll({ municipalityId: id }) });
  const territorial = useQuery({
    queryKey: ['territorial-municipality', id],
    queryFn: () => getTerritorialMunicipality(id),
  });

  if (municipality.isLoading) return <LoadingPage />;
  if (municipality.isError || !municipality.data) {
    return <ErrorState message="Município não encontrado." onRetry={() => municipality.refetch()} />;
  }
  const m = municipality.data;
  const contractItems: Any[] = contracts.data?.items ?? contracts.data ?? [];
  const procurementItems: Any[] = procurements.data?.items ?? procurements.data ?? [];
  const rankingItems: Any[] = Array.isArray(ranking.data) ? ranking.data : ranking.data?.items ?? [];
  const totalContracted = contractItems.reduce(
    (acc, c) => acc + (c.currentValue != null ? Number(c.currentValue) : 0), 0
  );
  const perCapita = m.population && totalContracted > 0 ? totalContracted / m.population : null;

  const coverage = territorial.data?.coverage;
  const sourcesFound = (territorial.data?.sources ?? []).reduce(
    (acc: number, group: Any) => acc + (group.sources?.length ?? 0), 0
  );
  const lastUpdate = territorial.data?.events?.[0]?.detectedAt;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/municipalities" className="text-sm text-brand-800 dark:text-brand-300 hover:underline">
          ← Voltar para municípios
        </Link>
        <h1 className="text-2xl md:text-3xl font-bold text-gray-900 dark:text-white mt-1">
          {m.city}/{m.state}
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {m.population
            ? `${m.population.toLocaleString('pt-BR')} habitantes (${m.populationYear ?? 'IBGE'}) · `
            : 'População ainda não coletada · '}
          {coverage
            ? `cobertura comprovada de ${Math.round(coverage.coveragePercent)}% (${String(coverage.label).toLowerCase()})`
            : 'ainda não mapeado'}
          {lastUpdate ? ` · última atualização em ${formatDateTime(lastUpdate)}` : ''}
        </p>
      </div>

      <section className="card p-5" aria-label="Mapeamento completo do município">
        <h2 className="font-semibold text-lg mb-1">Mapeamento completo</h2>
        <p className="text-sm text-gray-500 mb-4">
          Um botão busca tudo: fontes oficiais, licitações e contratos, dados
          fiscais e população — com progresso passo a passo e fonte em cada dado.
        </p>
        <MappingPanel municipalityId={id} municipalityLabel={`${m.city}/${m.state}`} />
      </section>

      <Disclaimer />
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <StatCard title="Licitações" value={stats.data?.procurements?.count ?? m._count?.procurements ?? 0}
          sub={formatCurrency(stats.data?.procurements?.totalAwarded != null ? Number(stats.data.procurements.totalAwarded) : null)} />
        <StatCard title="Contratos" value={stats.data?.contracts?.count ?? m._count?.contracts ?? 0}
          sub={formatCurrency(totalContracted || null)} color="green" />
        <StatCard title="Pagamentos" value={stats.data?.payments?.count ?? 0}
          sub={formatCurrency(stats.data?.payments?.total != null ? Number(stats.data.payments.total) : null)} color="gray" />
        <StatCard title="Fornecedores" value={stats.data?.suppliers?.count ?? 0} color="orange" />
        <StatCard title="Achados" value={stats.data?.findings?.count ?? 0} color="red" />
        <StatCard title="População" value={m.population?.toLocaleString('pt-BR') ?? 'N/D'}
          sub={m.population ? `${m.populationYear ?? ''} · ${m.populationSource ?? 'IBGE'}` : 'colete via IBGE (analista)'} color="purple" />
      </div>
      {perCapita != null && (
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Contratado per capita (contratos listados): <strong>{formatCurrency(perCapita)}</strong>
        </p>
      )}
      <section className="card p-5" aria-label="Fontes oficiais e pendências">
        <h2 className="font-semibold mb-2">Fontes oficiais</h2>
        <p className="text-sm text-gray-500 mb-2">
          Fontes nacionais coletadas no mapeamento: <strong>PNCP</strong> (licitações e
          contratos), <strong>SICONFI/Tesouro</strong> (dados fiscais),{' '}
          <strong>IBGE</strong> (municípios e população) e o{' '}
          <strong>Portal da Transparência</strong> do município (scraper público,
          respeitando o robots.txt).{' '}
          <Link to="/catalog" className="text-blue-600 hover:underline">Ver catálogo e monitoramento das fontes</Link>
        </p>
        {sourcesFound === 0 ? (
          <p className="text-sm text-gray-500">
            Nenhuma fonte oficial identificada ainda — fonte não identificada.
            O mapeamento completo procura prefeitura, câmara, portal da
            transparência e diário oficial.
          </p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {(territorial.data?.sources ?? []).flatMap((group: Any) =>
              (group.sources ?? []).map((source: Any) => (
                <li key={source.id}>
                  <strong>{group.label}:</strong>{' '}
                  <a href={source.url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline break-all">
                    {source.url}
                  </a>{' '}
                  <span className="text-xs text-gray-400">
                    — {SOURCE_STATUS_LABELS[source.status] ?? source.status}
                    {source.lastCollectedAt ? ` · coletada em ${formatDateTime(source.lastCollectedAt)}` : ''}
                    {source.lastError ? ` · ${source.lastError}` : ''}
                  </span>
                </li>
              ))
            )}
          </ul>
        )}
        {coverage?.pending?.length > 0 && (
          <p className="text-sm text-gray-500 mt-3">
            Ainda falta comprovar: {coverage.pending.join(', ').toLowerCase()}.
          </p>
        )}
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-gray-500">Detalhes técnicos</summary>
          <p className="text-sm text-gray-500 mt-2">
            Código IBGE {m.ibgeCode ?? 'não informado'} · CNPJ {m.cnpj ?? 'não informado'}
            {m.transparencyPortalUrl ? <> · portal cadastrado: <SourceLink url={m.transparencyPortalUrl} label={m.transparencyPortalUrl} /></> : ''}
          </p>
        </details>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="card p-5" aria-label="Contratos do município">
          <h2 className="font-semibold mb-3">Contratos</h2>
          {contracts.isLoading ? <LoadingPage /> : contractItems.length === 0 ? (
            <EmptyState title="Nenhum contrato coletado ainda" />
          ) : (
            <ul className="space-y-2">
              {contractItems.map((c: Any) => (
                <li key={c.id} className="text-sm border-b border-gray-100 dark:border-gray-700 pb-2">
                  <strong>{c.object || c.contractNumber || 'Contrato'}</strong>
                  <div className="text-xs text-gray-500">
                    {formatCurrency(c.currentValue != null ? Number(c.currentValue) : null)} ·{' '}
                    {c.supplier?.name ?? 'fornecedor não informado'} · {formatDate(c.startDate)} a {formatDate(c.endDate)} ·{' '}
                    coletado {formatDateTime(c.collectedAt)} · <SourceLink url={c.sourceUrl} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card p-5" aria-label="Licitações do município">
          <h2 className="font-semibold mb-3">Licitações</h2>
          {procurements.isLoading ? <LoadingPage /> : procurementItems.length === 0 ? (
            <EmptyState title="Nenhuma licitação coletada ainda" />
          ) : (
            <ul className="space-y-2">
              {procurementItems.map((p: Any) => (
                <li key={p.id} className="text-sm border-b border-gray-100 dark:border-gray-700 pb-2">
                  <strong>{p.object || p.processNumber || 'Licitação'}</strong>
                  <div className="text-xs text-gray-500">
                    {p.modality ?? ''} · {p.status ?? ''} · publicado {formatDate(p.publicationDate)} ·{' '}
                    estimado {formatCurrency(p.estimatedValue != null ? Number(p.estimatedValue) : null)} ·{' '}
                    <SourceLink url={p.sourceUrl} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="card p-5" aria-label="Fornecedores">
          <h2 className="font-semibold mb-3">Maiores fornecedores</h2>
          {rankingItems.length === 0 ? <p className="text-sm text-gray-500">Sem contratos para ranquear.</p> : (
            <ol className="space-y-2 text-sm list-decimal list-inside">
              {rankingItems.slice(0, 10).map((r: Any) => (
                <li key={r.supplierId}>
                  {r.name} — {formatCurrency(r.totalValue)} ({r.contractCount} contrato(s))
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="card p-5" aria-label="Fiscal">
          <h2 className="font-semibold mb-3">Fiscal (SICONFI)</h2>
          {!fiscal.data?.items?.length ? <p className="text-sm text-gray-500">Nenhum relatório fiscal coletado.</p> : (
            <ul className="space-y-2 text-sm">
              {fiscal.data.items.map((r: Any) => (
                <li key={r.id}>
                  <Link to="/fiscal" className="hover:underline font-medium">
                    {r.type} {r.year}{r.period ? ` p.${r.period}` : ''}
                  </Link>{' '}
                  <span className="text-xs text-gray-500">coletado {formatDateTime(r.collectedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card p-5" aria-label="Folha agregada">
          <h2 className="font-semibold mb-3">Folha agregada</h2>
          {!payroll.data?.summary?.entries ? (
            <p className="text-sm text-gray-500">Nenhuma folha importada para este município.</p>
          ) : (
            <div className="text-sm space-y-1">
              <p>{payroll.data.summary.entries} registro(s)</p>
              <p>Bruto: {formatCurrency(payroll.data.summary.gross)}</p>
              <p>Líquido: {formatCurrency(payroll.data.summary.net)}</p>
              <Link to="/fiscal" className="text-brand-800 dark:text-brand-300 underline">Detalhes da folha</Link>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
