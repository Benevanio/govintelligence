import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, Loader2, MinusCircle, XCircle } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation, useOutletContext, useParams } from 'react-router-dom';
import { getLatestMapping, startMapping, type MappingRun, type MappingStep } from '../services/api';
import { citizenApi, type Overview, type Theme } from '../services/citizen';
import { number } from './format';
import { LoadError, Loading, Notice } from './parts';

export interface MunicipalityContext {
  ibge: string;
  overview: Overview;
  updating: boolean;
  run: MappingRun | null;
  update: () => void;
  updateMessage: string | null;
  theme: (key: string) => Theme | undefined;
}
export const useMunicipality = () => useOutletContext<MunicipalityContext>();

const TABS = [
  ['', 'Resumo'], ['gastos', 'Gastos'], ['contratos', 'Contratos'], ['fornecedores', 'Fornecedores'],
  ['politicos', 'Políticos'], ['veiculos-e-maquinas', 'Veículos e máquinas'], ['fontes', 'Fontes'],
];

const isActive = (run?: MappingRun | null) => run?.status === 'pending' || run?.status === 'running';

export function MunicipalityPage() {
  const { ibge = '' } = useParams();
  const section = useLocation().pathname.split('/')[3] ?? '';
  const qc = useQueryClient();
  const overview = useQuery({ queryKey: ['citizen', ibge, 'overview'], queryFn: () => citizenApi.overview(ibge), retry: false });
  const id = overview.data?.municipality.id ?? '';

  const latest = useQuery({
    queryKey: ['mapping-latest', id],
    queryFn: () => getLatestMapping(id),
    enabled: !!id,
    refetchInterval: (q) => (isActive(q.state.data?.run) ? 4000 : false),
  });
  const run = latest.data?.run ?? null;
  const updating = isActive(run);

  const start = useMutation({
    mutationFn: () => startMapping(id),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mapping-latest', id] }),
  });

  // Primeira visita a um município nunca consultado: busca sozinho.
  const requested = useRef('');
  const neverCollected = latest.isSuccess && latest.data.run === null;
  const { mutate } = start;
  useEffect(() => {
    if (!id || !neverCollected || requested.current === id) return;
    requested.current = id;
    mutate();
  }, [id, neverCollected, mutate]);

  // Cada etapa concluída pode ter trazido dados novos.
  const finished = run?.steps.filter((s) => s.status !== 'pending' && s.status !== 'running').length ?? 0;
  const seen = useRef('');
  useEffect(() => {
    const mark = `${run?.id}:${finished}`;
    if (!run || seen.current === mark) return;
    const isFirst = seen.current === '';
    seen.current = mark;
    if (!isFirst) void qc.invalidateQueries({ queryKey: ['citizen', ibge] });
  }, [run, finished, ibge, qc]);

  const place = overview.data?.municipality;
  useEffect(() => {
    const tab = section && TABS.find(([path]) => path === section)?.[1];
    if (place) document.title = `${tab ? `${tab} - ` : ''}${place.city} (${place.state}): gastos públicos`;
  }, [place, section]);

  if (overview.isLoading) return <Loading label="Abrindo o município…" />;
  if (overview.isError || !overview.data) {
    const notFound = (overview.error as Error | null)?.message === 'Recurso não encontrado';
    return notFound ? (
      <div>
        <h1 className="text-2xl font-bold">Município não encontrado</h1>
        <p className="mt-2">Confira o endereço ou <Link className="citizen-link" to="/">escolha o município na página inicial</Link>.</p>
      </div>
    ) : <LoadError onRetry={() => void overview.refetch()} />;
  }

  const m = overview.data.municipality;
  const limited = (start.error as { response?: { status?: number } } | null)?.response?.status === 429;
  const updateMessage = start.isError
    ? limited
      ? 'Muitas atualizações pedidas deste aparelho. Tente de novo daqui a uma hora.'
      : 'Não foi possível iniciar a busca. Tente de novo em instantes.'
    : start.data?.cooldown?.message ?? null;

  return (
    <div>
      <Link to="/" className="citizen-link">Trocar de município</Link>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-brand-800 dark:text-brand-100 sm:text-4xl">{m.city}</h1>
      <p className="mt-1 text-gray-700 dark:text-gray-200">
        {m.stateName}{m.population && `, ${number(m.population)} habitantes`}
      </p>

      <nav aria-label="Assuntos do município" className="mt-6 border-b border-gray-300 dark:border-gray-600">
        <ul className="-mb-px flex flex-wrap gap-x-1">
          {TABS.map(([path, label]) => (
            <li key={path}>
              <NavLink
                to={path} end={path === ''}
                className={({ isActive: on }) =>
                  `block border-b-4 px-3 py-3 ${on
                    ? 'border-brand-700 font-semibold text-brand-800 dark:border-brand-300 dark:text-brand-100'
                    : 'border-transparent text-gray-700 hover:border-gray-300 dark:text-gray-200 dark:hover:border-gray-500'}`}
              >
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      {updating && run && <Progress run={run} />}
      {!run && start.isError && <div className="mt-6" role="alert"><Notice>{updateMessage}</Notice></div>}

      <div className="mt-8">
        <Outlet context={{
          ibge, overview: overview.data, updating: updating || start.isPending, run, updateMessage,
          update: () => start.mutate(),
          theme: (key: string) => overview.data.themes.find((t) => t.key === key),
        } satisfies MunicipalityContext} />
      </div>
    </div>
  );
}

const ICON: Record<MappingStep['status'], React.ReactNode> = {
  pending: <Circle size={18} aria-hidden className="text-gray-400" />,
  running: <Loader2 size={18} aria-hidden className="animate-spin text-brand-600 motion-reduce:animate-none dark:text-brand-300" />,
  done: <CheckCircle2 size={18} aria-hidden className="text-green-700 dark:text-green-400" />,
  failed: <XCircle size={18} aria-hidden className="text-red-700 dark:text-red-400" />,
  unavailable: <MinusCircle size={18} aria-hidden className="text-gray-500 dark:text-gray-400" />,
};
const STATUS: Record<MappingStep['status'], string> = {
  pending: 'aguardando', running: 'buscando agora', done: 'pronto', failed: 'a fonte falhou', unavailable: 'sem dados na fonte',
};

export function Steps({ run }: { run: MappingRun }) {
  return (
    <ol className="space-y-2">
      {run.steps.map((s) => (
        <li key={s.key} className="flex gap-2">
          <span className="mt-1 shrink-0">{ICON[s.status]}</span>
          <span className="min-w-0 break-words">
            {s.label} <span className="text-gray-600 dark:text-gray-300">({STATUS[s.status]})</span>
            {s.detail && <span className="block text-sm text-gray-600 dark:text-gray-300">{s.detail}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Progress({ run }: { run: MappingRun }) {
  const current = run.steps.find((s) => s.status === 'running');
  const started = run.steps.some((s) => s.status !== 'pending');
  return (
    <div className="mt-6 rounded-lg border border-brand-300 bg-brand-50 p-4 dark:border-brand-700 dark:bg-gray-800">
      <p role="status" className="font-semibold">
        {run.status === 'pending' && started
          ? 'Contratos na fila: estamos terminando a busca de outros municípios'
          : run.status === 'pending'
          ? 'Este município está na fila. A busca começa em instantes.'
          : 'Estamos buscando os dados oficiais deste município'}
      </p>
      <p className="text-sm text-gray-700 dark:text-gray-200">
        {current && `Agora: ${current.label.charAt(0).toLowerCase()}${current.label.slice(1)}. `}
        Os gastos aparecem primeiro, em cerca de um minuto. Contratos podem levar vários minutos. Você já pode navegar.
      </p>
      <div role="progressbar" aria-label="Andamento da busca" aria-valuemin={0} aria-valuemax={100} aria-valuenow={run.progressPercent}
        className="mt-3 h-2 overflow-hidden rounded bg-brand-200 dark:bg-gray-600">
        <div className="h-full bg-brand-700 dark:bg-brand-400" style={{ width: `${run.progressPercent}%` }} />
      </div>
      <details className="mt-2">
        <summary className="citizen-link inline-block cursor-pointer py-1">Ver cada etapa</summary>
        <div className="mt-2"><Steps run={run} /></div>
      </details>
    </div>
  );
}
