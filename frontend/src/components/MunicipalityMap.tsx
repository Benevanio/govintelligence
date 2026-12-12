import type { Municipality } from '../types';

/**
 * Mapa SVG simples dos municípios monitorados (Fase 5).
 * Só plota coordenada real cadastrada/coletada com proveniência —
 * sem coordenada, o município aparece na lista por UF com declaração.
 * Sem biblioteca/tile externo: projeção linear nos limites do Brasil.
 */
const BOUNDS = { minLat: -34, maxLat: 6, minLng: -74, maxLng: -34 };

export function MunicipalityMap({
  municipalities,
  selectedId,
  onSelect,
}: {
  municipalities: Municipality[];
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const withCoords = municipalities.filter(
    (m) => typeof m.latitude === 'number' && typeof m.longitude === 'number'
  );
  const without = municipalities.filter((m) => !withCoords.includes(m));
  const x = (lng: number) => ((lng - BOUNDS.minLng) / (BOUNDS.maxLng - BOUNDS.minLng)) * 100;
  const y = (lat: number) => ((BOUNDS.maxLat - lat) / (BOUNDS.maxLat - BOUNDS.minLat)) * 100;
  const byState = without.reduce<Record<string, Municipality[]>>((acc, m) => {
    (acc[m.state] ??= []).push(m);
    return acc;
  }, {});

  return (
    <div className="space-y-3">
      {withCoords.length > 0 ? (
        <svg viewBox="0 0 100 100" role="img" aria-label="Mapa dos municípios monitorados com coordenadas"
          className="w-full h-64 bg-blue-50 dark:bg-gray-900/50 rounded-lg border border-gray-200 dark:border-gray-700">
          {withCoords.map((m) => (
            <g key={m.id}>
              <circle cx={x(m.longitude!)} cy={y(m.latitude!)} r={selectedId === m.id ? 2.2 : 1.6}
                className="fill-brand-800 dark:fill-brand-300 cursor-pointer"
                onClick={() => onSelect(m.id)}>
                <title>{`${m.city}/${m.state}${m.coordinateSource ? ` — coordenada: ${m.coordinateSource}` : ''}`}</title>
              </circle>
              <text x={x(m.longitude!) + 2} y={y(m.latitude!)} fontSize="3"
                className="fill-gray-700 dark:fill-gray-300 cursor-pointer" onClick={() => onSelect(m.id)}>
                {m.city}
              </text>
            </g>
          ))}
        </svg>
      ) : (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Nenhum município monitorado tem coordenada cadastrada ainda — o mapa só plota
          coordenada real com proveniência, nunca estimada. Abaixo, a lista por UF.
        </p>
      )}
      {Object.entries(byState).map(([state, items]) => (
        <div key={state} className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-gray-500">{state}:</span>
          {items.map((m) => (
            <button key={m.id} onClick={() => onSelect(m.id)}
              className={selectedId === m.id ? 'btn-primary px-2 py-1 text-xs' : 'btn-secondary px-2 py-1 text-xs'}>
              {m.city}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
