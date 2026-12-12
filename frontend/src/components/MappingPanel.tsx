import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, CheckCircle2, Circle, Loader2, LogIn, Play, RotateCcw, XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  getLatestMapping, retryMapping, startMapping, type MappingRun, type MappingStep,
} from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { formatDateTime } from '../utils';

const STEP_ICON: Record<MappingStep['status'], React.ReactNode> = {
  pending: <Circle size={18} className="text-gray-300 dark:text-gray-600 shrink-0" />,
  running: <Loader2 size={18} className="animate-spin text-brand-600 shrink-0" />,
  done: <CheckCircle2 size={18} className="text-green-600 shrink-0" />,
  failed: <XCircle size={18} className="text-red-600 shrink-0" />,
  unavailable: <AlertTriangle size={18} className="text-amber-500 shrink-0" />,
};

const STEP_STATUS_LABEL: Record<MappingStep['status'], string> = {
  pending: 'aguardando',
  running: 'rodando agora…',
  done: 'concluído',
  failed: 'falhou',
  unavailable: 'indisponível na fonte',
};

export function isMappingActive(run: MappingRun | null | undefined): boolean {
  return run?.status === 'pending' || run?.status === 'running';
}

/**
 * Botão "Iniciar mapeamento completo" + progresso passo a passo.
 * Visitante acompanha tudo sem login; disparar exige área de operação
 * (analista/admin) e a tela explica isso sem beco sem saída.
 */
export function MappingPanel({
  municipalityId,
  municipalityLabel,
  compact = false,
}: {
  municipalityId: string;
  municipalityLabel: string;
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const { user, hasRole } = useAuth();
  const canOperate = hasRole('admin', 'analyst');

  const latest = useQuery({
    queryKey: ['mapping-latest', municipalityId],
    queryFn: () => getLatestMapping(municipalityId),
    enabled: !!municipalityId,
    refetchInterval: (query) => (isMappingActive(query.state.data?.run) ? 2500 : false),
  });
  const run = latest.data?.run ?? null;
  const active = isMappingActive(run);
  const hasWarnings = run?.status === 'completed_with_warnings';

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['mapping-latest', municipalityId] });
    qc.invalidateQueries({ queryKey: ['municipality', municipalityId] });
    qc.invalidateQueries({ queryKey: ['municipality-stats', municipalityId] });
    qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
  };

  const startMut = useMutation({
    mutationFn: () => startMapping(municipalityId),
    onSuccess: (data) => {
      toast.success(data.alreadyRunning
        ? `O mapeamento de ${municipalityLabel} já está rodando.`
        : `Mapeamento de ${municipalityLabel} iniciado!`);
      invalidate();
    },
    onError: () => toast.error('Não foi possível iniciar o mapeamento. Tente de novo.'),
  });
  const retryMut = useMutation({
    mutationFn: () => retryMapping(run!.id),
    onSuccess: () => { toast.success('Retomando as etapas que faltaram…'); invalidate(); },
    onError: () => toast.error('Não foi possível retomar o mapeamento.'),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {canOperate ? (
          <button
            onClick={() => startMut.mutate()}
            disabled={active || startMut.isPending}
            className="btn-primary text-base px-6 py-3 flex items-center gap-2 disabled:opacity-60"
          >
            {active || startMut.isPending
              ? <Loader2 size={18} className="animate-spin" />
              : <Play size={18} />}
            {active
              ? `Mapeando ${municipalityLabel}… ${run?.progressPercent ?? 0}%`
              : run
                ? 'Atualizar mapeamento completo'
                : 'Iniciar mapeamento completo'}
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-gray-600 dark:text-gray-300 max-w-md">
              {user
                ? 'Seu perfil é de consulta. Quem dispara o mapeamento é a equipe de operação — os dados públicos ficam visíveis aqui para todo mundo.'
                : 'Você pode consultar tudo sem login. Para disparar o mapeamento, entre na área de operação.'}
            </span>
            {!user && (
              <Link to="/login" className="btn-primary flex items-center gap-2">
                <LogIn size={16} /> Entrar para mapear
              </Link>
            )}
          </div>
        )}
        {run && !active && hasWarnings && canOperate && (
          <button
            onClick={() => retryMut.mutate()}
            disabled={retryMut.isPending}
            className="btn-secondary flex items-center gap-2"
          >
            <RotateCcw size={16} /> Retomar etapas que faltaram
          </button>
        )}
      </div>

      {!run && !latest.isLoading && (
        <p className="text-sm text-gray-500">
          Este município ainda não foi mapeado: ele está na base do IBGE, mas
          nenhuma fonte foi coletada ainda. Carregado não é monitorado.
        </p>
      )}

      {run && (
        <div aria-live="polite">
          <div className="flex items-center justify-between text-sm mb-1">
            <span className="font-medium">
              {active
                ? `Mapeando ${municipalityLabel}…`
                : run.status === 'completed'
                  ? 'Mapeamento concluído'
                  : 'Mapeamento concluído com pendências'}
            </span>
            <span className="text-gray-500">
              {run.progressPercent}%
              {run.finishedAt && !active ? ` · ${formatDateTime(run.finishedAt)}` : ''}
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden" role="progressbar"
            aria-valuenow={run.progressPercent} aria-valuemin={0} aria-valuemax={100}>
            <div
              className={`h-full transition-all duration-500 ${hasWarnings && !active ? 'bg-amber-500' : 'bg-brand-600'}`}
              style={{ width: `${run.progressPercent}%` }}
            />
          </div>
          <ol className={`mt-3 space-y-2 ${compact ? 'text-sm' : ''}`}>
            {run.steps.map((step) => (
              <li key={step.key} className="flex items-start gap-2.5">
                {STEP_ICON[step.status]}
                <div className="min-w-0">
                  <span className={step.status === 'running' ? 'font-medium' : ''}>{step.label}</span>
                  <span className="text-xs text-gray-400 ml-2">{STEP_STATUS_LABEL[step.status]}</span>
                  {step.detail && (
                    <div className={`text-sm ${step.status === 'failed' ? 'text-red-600' : 'text-gray-500 dark:text-gray-400'}`}>
                      {step.detail}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
