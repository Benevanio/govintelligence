import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Map, Search, RefreshCw, Scale } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  getTerritorialOverview,
  getTerritorialRegions,
  getTerritorialMunicipalities,
  getTerritorialMunicipality,
  getTerritorialCourts,
  getTerritorialDistricts,
  syncTerritorialIbge,
  enqueueTerritorialDiscovery,
} from '../services/api';
import { PageHeader, LoadingPage, EmptyState, Pagination } from '../components/ui';
import { MunicipalityMap } from '../components/MunicipalityMap';
import { useAuth } from '../auth/AuthContext';
import { BRAZIL_STATES } from '../utils';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Painel nacional territorial (Seção 20): Brasil → Região → Estado →
 * Município → Instituição → Fonte, e Tribunal → Comarca.
 * Cobertura territorial (cadastro IBGE) nunca é exibida como cobertura de
 * dados; lacunas usam os textos honestos da API ("Fonte não identificada"
 * etc.). Mapa só plota coordenada real com proveniência.
 */
export function Territorial() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const canOperate = user && ['admin', 'analyst'].includes(user.role);
  const [uf, setUf] = useState('');
  const [search, setSearch] = useState('');
  const [unmappedOnly, setUnmappedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const overview = useQuery({ queryKey: ['territorial-overview'], queryFn: getTerritorialOverview });
  const regions = useQuery({ queryKey: ['territorial-regions'], queryFn: getTerritorialRegions });
  const municipalities = useQuery({
    queryKey: ['territorial-municipalities', uf, search, unmappedOnly, page],
    queryFn: () =>
      getTerritorialMunicipalities({
        page: String(page),
        limit: '50',
        ...(uf ? { uf } : {}),
        ...(search ? { search } : {}),
        ...(unmappedOnly ? { unmapped: 'true' } : {}),
      }),
  });
  const detail = useQuery({
    queryKey: ['territorial-municipality', selectedId],
    queryFn: () => getTerritorialMunicipality(selectedId as string),
    enabled: !!selectedId,
  });
  const courts = useQuery({ queryKey: ['territorial-courts'], queryFn: getTerritorialCourts });
  const districts = useQuery({
    queryKey: ['territorial-districts', uf],
    queryFn: () => getTerritorialDistricts({ limit: '50', ...(uf ? { uf } : {}) }),
  });

  const syncMut = useMutation({
    mutationFn: syncTerritorialIbge,
    onSuccess: (data: any) => {
      toast.success(
        `Base IBGE sincronizada: ${data.municipalitiesFromSource} municípios, ${data.created} novos, ${data.changes} alterações`
      );
      qc.invalidateQueries({ queryKey: ['territorial-overview'] });
      qc.invalidateQueries({ queryKey: ['territorial-municipalities'] });
      qc.invalidateQueries({ queryKey: ['territorial-regions'] });
    },
    onError: () => toast.error('Falha na sincronização IBGE'),
  });
  const discoveryMut = useMutation({
    mutationFn: (municipalityId: string) =>
      enqueueTerritorialDiscovery({ municipalityId, runNow: true }),
    onSuccess: () => {
      toast.success('Descoberta territorial executada');
      qc.invalidateQueries({ queryKey: ['territorial-municipality'] });
      qc.invalidateQueries({ queryKey: ['territorial-overview'] });
    },
    onError: () => toast.error('Falha na descoberta territorial'),
  });

  if (overview.isLoading) return <LoadingPage />;
  const ov: any = overview.data ?? {};
  const items: any[] = municipalities.data?.items ?? [];
  const regionList: any[] = regions.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Painel nacional territorial"
        description="Brasil → região → estado → município → instituição → fonte. Cobertura territorial não é cobertura de dados: sem fonte evidenciada, o município aparece como mapeado/não mapeado — nunca como monitorado."
        action={
          canOperate ? (
            <button
              onClick={() => syncMut.mutate()}
              disabled={syncMut.isPending}
              className="btn-primary flex items-center gap-2"
            >
              <RefreshCw size={16} /> Atualizar base IBGE
            </button>
          ) : undefined
        }
      />

      <section className="grid grid-cols-2 md:grid-cols-4 gap-4" aria-label="Indicadores nacionais">
        {[
          ['Regiões', ov.territorial?.regions ?? 0],
          ['Estados (UFs)', ov.territorial?.states ?? 0],
          ['Municípios cadastrados', ov.territorial?.municipalities ?? 0],
          ['Instituições catalogadas', ov.institutions ?? 0],
          ['Fontes identificadas', ov.sources ?? 0],
          ['Tribunais', ov.judiciary?.courts ?? 0],
          ['Comarcas', ov.judiciary?.districts ?? 0],
          ['Eventos territoriais', ov.territorialEvents ?? 0],
        ].map(([label, value]) => (
          <div key={label as string} className="card p-4">
            <div className="text-2xl font-bold">{Number(value).toLocaleString('pt-BR')}</div>
            <div className="text-sm text-gray-500">{label}</div>
          </div>
        ))}
      </section>

      {ov.coverage?.byStatus?.length > 0 && (
        <section className="card p-5" aria-label="Matriz de cobertura">
          <h2 className="font-semibold mb-2">Matriz de cobertura (registros reais)</h2>
          <ul className="text-sm space-y-1">
            {ov.coverage.byStatus.map((row: any) => (
              <li key={row.status}>
                {row.label}: <strong>{row.count}</strong>
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500 mt-2">{ov.coverage.note}</p>
        </section>
      )}

      <section className="card p-5" aria-label="Navegação territorial">
        <h2 className="font-semibold mb-3 flex items-center gap-2">
          <Map size={18} /> Regiões e estados
        </h2>
        {regionList.length === 0 ? (
          <p className="text-sm text-gray-500">
            Carregando regiões e estados do IBGE… Se a fonte estiver
            indisponível, escolha a UF abaixo: os municípios dela são
            buscados automaticamente.
          </p>
        ) : (
          <div className="space-y-3">
            {regionList.map((region: any) => (
              <div key={region.id}>
                <div className="text-sm font-medium">
                  {region.name} ({region.sigla}) — {region._count?.municipalities ?? 0} municípios
                </div>
                <div className="flex flex-wrap gap-2 mt-1">
                  {(region.states ?? []).map((state: any) => (
                    <button
                      key={state.id}
                      onClick={() => { setUf(state.uf); setPage(1); }}
                      className={`px-2 py-1 rounded text-xs border ${
                        uf === state.uf ? 'bg-brand-800 text-white' : 'border-gray-300'
                      }`}
                    >
                      {state.uf} · {state.name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {uf && (
              <button onClick={() => setUf('')} className="text-sm underline">
                Limpar filtro de estado ({uf})
              </button>
            )}
          </div>
        )}
      </section>

      <section className="card p-5" aria-label="Mapa">
        <h2 className="font-semibold mb-3">Mapa (só coordenadas reais com proveniência)</h2>
        <MunicipalityMap
          municipalities={items}
          selectedId={selectedId ?? undefined}
          onSelect={(id: string) => setSelectedId(id)}
        />
        <p className="text-xs text-gray-500 mt-2">
          A API de Localidades do IBGE não fornece coordenadas; município sem
          coordenada de fonte real não é plotado nem estimado.
        </p>
      </section>

      <section className="card p-5" aria-label="Municípios">
        <div className="flex flex-wrap gap-3 items-center mb-4">
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">UF</label>
            <select
              value={uf}
              onChange={(e) => { setUf(e.target.value); setPage(1); }}
              className="input w-24"
              aria-label="UF"
            >
              <option value="">Todas</option>
              {BRAZIL_STATES.map((state) => (
                <option key={state} value={state}>{state}</option>
              ))}
            </select>
          </div>
          <div className="relative">
            <Search size={16} className="absolute left-2 top-2.5 text-gray-400" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Buscar município"
              className="input pl-8"
            />
          </div>
          <label className="text-sm flex items-center gap-2">
            <input
              type="checkbox"
              checked={unmappedOnly}
              onChange={(e) => { setUnmappedOnly(e.target.checked); setPage(1); }}
            />
            Só não mapeados
          </label>
          <span className="text-sm text-gray-500">
            {municipalities.isFetching
              ? `Carregando municípios${uf ? ` de ${uf}` : ''} do IBGE…`
              : `${municipalities.data?.total ?? 0} municípios`}
          </span>
          {municipalities.data?.autoSync?.status === 'unavailable' && (
            <span className="text-sm text-amber-600">
              {municipalities.data.autoSync.reason}
            </span>
          )}
        </div>
        {items.length === 0 ? (
          <EmptyState
            icon={Search}
            title="Nenhum município encontrado"
            description="Sem registro para o filtro. Município nunca é inventado: sem resposta do IBGE, a lista fica vazia e declarada."
          />
        ) : (
          <ul className="divide-y">
            {items.map((m: any) => (
              <li key={m.id}>
                <button
                  onClick={() => setSelectedId(m.id)}
                  className="w-full text-left py-2 flex justify-between gap-3 hover:bg-gray-50 dark:hover:bg-gray-800 px-2 rounded"
                >
                  <span>
                    {m.city}/{m.state}{' '}
                    <span className="text-xs text-gray-500">IBGE {m.ibgeCode ?? 'não informado'}</span>
                  </span>
                  <span className="text-sm">
                    {m.coverage.label} · {m.coverage.coveragePercent}%
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {municipalities.data && (
          <Pagination
            page={page}
            pages={municipalities.data.pages}
            onChange={setPage}
          />
        )}
      </section>

      {selectedId && detail.data && (
        <section className="card p-5 space-y-4" aria-label="Detalhe do município">
          <div className="flex justify-between items-start gap-3">
            <h2 className="font-semibold">
              {detail.data.municipality.city}/{detail.data.municipality.state} —{' '}
              {detail.data.coverage.label} ({detail.data.coverage.coveragePercent}% comprovado)
            </h2>
            {canOperate && (
              <button
                onClick={() => discoveryMut.mutate(selectedId)}
                disabled={discoveryMut.isPending}
                className="btn-primary flex items-center gap-2"
              >
                <Search size={16} /> Rodar descoberta
              </button>
            )}
          </div>
          {detail.data.coverage.pending?.length > 0 && (
            <p className="text-sm">
              Pendências: {detail.data.coverage.pending.join('; ')}.
            </p>
          )}
          <div>
            <h3 className="font-medium mb-1">Instituições</h3>
            <ul className="text-sm space-y-1">
              {detail.data.institutions.map((item: any) => (
                <li key={item.kind}>
                  {item.label}:{' '}
                  {item.institutions.length > 0
                    ? item.institutions
                        .map((i: any) => `${i.name} (${i.verificationStatus})`)
                        .join(', ')
                    : item.note}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-medium mb-1">Fontes</h3>
            <ul className="text-sm space-y-1">
              {detail.data.sources.map((item: any) => (
                <li key={item.kind}>
                  {item.label}:{' '}
                  {item.sources.length > 0
                    ? item.sources.map((s: any) => `${s.url} [${s.status}]`).join(', ')
                    : item.note}
                  {item.sources.length > 0 && item.note ? ` — ${item.note}` : ''}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-medium mb-1 flex items-center gap-2">
              <Scale size={16} /> Justiça / comarca
            </h3>
            {detail.data.judiciary.districts.length === 0 ? (
              <p className="text-sm">{detail.data.judiciary.note}</p>
            ) : (
              <ul className="text-sm space-y-1">
                {detail.data.judiciary.districts.map((link: any) => (
                  <li key={link.id}>
                    Comarca de {link.district.name} — {link.district.court.name} (
                    {link.district.verificationStatus}); fonte: {link.sourceUrl}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {detail.data.events?.length > 0 && (
            <div>
              <h3 className="font-medium mb-1">Histórico de eventos</h3>
              <ul className="text-sm space-y-1">
                {detail.data.events.map((e: any) => (
                  <li key={e.id}>
                    {new Date(e.detectedAt).toLocaleString('pt-BR')} — {e.title}
                    {e.evidenceUrl ? ` (${e.evidenceUrl})` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="card p-5" aria-label="Tribunais e comarcas">
        <h2 className="font-semibold mb-3 flex items-center gap-2">
          <Scale size={18} /> Tribunal → comarca → municípios abrangidos
        </h2>
        {courts.data?.note && <p className="text-sm mb-2">{courts.data.note}</p>}
        {(districts.data?.items ?? []).length === 0 ? (
          <p className="text-sm">
            Comarca não mapeada — nenhuma fonte oficial importada
            {uf ? ` para ${uf}` : ''}. Importação é feita por CSV/JSON de
            tribunal/CNJ com URL da fonte; comarca nunca é inventada.
          </p>
        ) : (
          <ul className="text-sm space-y-2">
            {districts.data.items.map((d: any) => (
              <li key={d.id}>
                <strong>Comarca de {d.name}/{d.uf}</strong> — {d.court.name} (
                {d.verificationStatus}); municípios:{' '}
                {d.municipalities
                  .map((l: any) => `${l.municipality.city}/${l.municipality.state}`)
                  .join(', ') || 'nenhum vinculado'}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
