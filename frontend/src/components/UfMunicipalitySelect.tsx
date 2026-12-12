import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getTerritorialMunicipalities } from '../services/api';
import { BRAZIL_STATES } from '../utils';

export interface MunicipalityOption {
  id: string;
  city: string;
  state: string;
  ibgeCode?: string | null;
}

interface Props {
  uf: string;
  municipalityId: string;
  onChange: (next: { uf: string; municipalityId: string; municipality?: MunicipalityOption }) => void;
  /** Mostra "Todas" na UF e "Todos os municípios" (filtros). */
  allowAll?: boolean;
  ufLabel?: string;
  municipalityLabel?: string;
}

/**
 * Seletor simples UF → município: escolheu a UF, os municípios dela
 * carregam sozinhos (a API busca no IBGE e persiste se a UF ainda não
 * estiver na base). Ninguém cadastra município para usar o sistema.
 */
export function UfMunicipalitySelect({
  uf,
  municipalityId,
  onChange,
  allowAll = false,
  ufLabel = 'UF',
  municipalityLabel = 'Município',
}: Props) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<MunicipalityOption | undefined>(undefined);

  const query = useQuery({
    queryKey: ['uf-municipalities', uf, search],
    queryFn: () =>
      getTerritorialMunicipalities({
        uf,
        limit: '50',
        ...(search ? { search } : {}),
      }),
    enabled: !!uf,
  });

  const items: MunicipalityOption[] = query.data?.items ?? [];
  const autoSync = query.data?.autoSync as
    | { status: string; reason?: string; municipalities?: number }
    | undefined;
  const selectedInList = items.some((m) => m.id === municipalityId);

  return (
    <div className="flex flex-wrap gap-3 items-end">
      <div>
        <label className="block text-xs font-medium text-gray-500 mb-1">{ufLabel}</label>
        <select
          value={uf}
          onChange={(e) => {
            setSearch('');
            setSelected(undefined);
            onChange({ uf: e.target.value, municipalityId: '' });
          }}
          className="input w-24"
          aria-label={ufLabel}
        >
          <option value="">{allowAll ? 'Todas' : 'Selecione'}</option>
          {BRAZIL_STATES.map((state) => (
            <option key={state} value={state}>{state}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-xs font-medium text-gray-500 mb-1">{municipalityLabel}</label>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={uf ? `Buscar em ${uf}…` : 'Escolha a UF primeiro'}
          disabled={!uf}
          className="input w-44"
          aria-label={`Buscar ${municipalityLabel.toLowerCase()}`}
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-gray-500 mb-1">&nbsp;</label>
        <select
          value={municipalityId}
          disabled={!uf || query.isLoading}
          onChange={(e) => {
            const municipality = items.find((m) => m.id === e.target.value);
            setSelected(municipality);
            onChange({ uf, municipalityId: e.target.value, municipality });
          }}
          className="input w-56"
          aria-label={municipalityLabel}
        >
          <option value="">
            {!uf
              ? 'Escolha a UF'
              : query.isLoading
                ? `Carregando municípios de ${uf} do IBGE…`
                : allowAll
                  ? 'Todos os municípios'
                  : 'Selecione o município'}
          </option>
          {municipalityId && !selectedInList && selected && (
            <option value={selected.id}>{selected.city}/{selected.state}</option>
          )}
          {items.map((m) => (
            <option key={m.id} value={m.id}>{m.city}/{m.state}</option>
          ))}
        </select>
        {uf && query.isLoading && (
          <p className="text-xs text-gray-500 mt-1">Carregando municípios de {uf} do IBGE…</p>
        )}
        {uf && !query.isLoading && autoSync?.status === 'unavailable' && (
          <p className="text-xs text-amber-600 mt-1 max-w-xs">
            {autoSync.reason ?? 'Fonte identificada, mas atualmente indisponível (IBGE).'}
          </p>
        )}
        {uf && !query.isLoading && autoSync?.status !== 'unavailable' && items.length === 0 && (
          <p className="text-xs text-gray-500 mt-1">
            Nenhum município encontrado{search ? ` para “${search}”` : ''} em {uf}.
          </p>
        )}
        {uf && !query.isLoading && (query.data?.total ?? 0) > items.length && (
          <p className="text-xs text-gray-500 mt-1">
            {query.data.total} municípios em {uf} — busque pelo nome para filtrar.
          </p>
        )}
      </div>
    </div>
  );
}
