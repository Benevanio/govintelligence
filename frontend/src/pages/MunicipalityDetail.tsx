import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  getContracts, getFiscal, getMunicipality, getMunicipalityStats,
  getPayroll, getProcurements, getSupplierRanking,
} from '../services/api';
import {
  Disclaimer, EmptyState, ErrorState, LoadingPage, PageHeader, SourceLink, StatCard,
} from '../components/ui';
import { formatCurrency, formatDate, formatDateTime } from '../utils';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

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

  return (
    <div className="space-y-6">
      <PageHeader title={`${m.city}/${m.state}`}
        description={`IBGE ${m.ibgeCode ?? 'não informado'} · CNPJ ${m.cnpj ?? 'não informado'} · consulta pública, sem login`} />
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
      {m.transparencyPortalUrl && (
        <p className="text-sm">Portal da transparência: <SourceLink url={m.transparencyPortalUrl} label={m.transparencyPortalUrl} /></p>
      )}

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
