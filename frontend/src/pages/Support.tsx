import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { getCatalog, getPublicSettings, updateSettings } from '../services/api';
import { EmptyState, ErrorState, LoadingPage, PageHeader } from '../components/ui';
import { formatCurrency } from '../utils';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export function SupportSection({ settings }: { settings: Any }) {
  if (!settings?.showSupport) return null;
  if (!settings.configured) {
    return (
      <section className="card p-5" aria-label="Ajude a manter este projeto">
        <h2 className="font-semibold mb-2">Ajude a manter este projeto</h2>
        <p className="text-sm text-gray-500">
          Contribuições ainda não configuradas pelo administrador. O acesso continua
          gratuito, sem login e sem paywall.
        </p>
      </section>
    );
  }
  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copiado`);
    } catch {
      toast.error('Não foi possível copiar');
    }
  };
  return (
    <section className="card p-5 space-y-3" aria-label="Ajude a manter este projeto">
      <h2 className="font-semibold">Ajude a manter este projeto</h2>
      {settings.description && <p className="text-sm text-gray-600 dark:text-gray-300">{settings.description}</p>}
      {settings.monthlyGoal != null && (
        <p className="text-sm">
          Meta mensal: <strong>{formatCurrency(settings.monthlyGoal)}</strong>
          {settings.raisedAmount != null
            ? <> · arrecadado registrado: <strong>{formatCurrency(settings.raisedAmount)}</strong></>
            : <> · arrecadado: <strong>não informado</strong> (sem integração de pagamento, nada é simulado)</>}
        </p>
      )}
      {settings.pixQrImageUrl && (
        <img src={settings.pixQrImageUrl} alt="QR Code Pix para contribuir com o projeto"
          className="w-48 h-48 object-contain bg-white rounded-lg border border-gray-200" />
      )}
      {settings.pixKey && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Chave Pix: <code className="break-all">{settings.pixKey}</code></span>
          <button className="btn-secondary px-2 py-1 text-xs" onClick={() => copy(settings.pixKey, 'Chave Pix')}>
            Copiar chave
          </button>
        </div>
      )}
      {settings.pixPayload && (
        <div className="space-y-2">
          <label htmlFor="pix-payload" className="block text-xs font-medium text-gray-500">
            Pix copia-e-cola{settings.pixQrImageUrl ? '' : ' (cole no app do seu banco; QR em imagem pode ser configurado pelo admin)'}
          </label>
          <textarea id="pix-payload" readOnly rows={3} value={settings.pixPayload}
            className="input font-mono text-xs" />
          <button className="btn-primary" onClick={() => copy(settings.pixPayload, 'Pix copia-e-cola')}>
            Copiar Pix copia-e-cola
          </button>
        </div>
      )}
      {settings.supportUrl && (
        <p className="text-sm">
          <a href={settings.supportUrl} target="_blank" rel="noreferrer"
            className="text-brand-800 dark:text-brand-300 underline">
            Apoiar pela plataforma configurada (Apoia.se/GitHub Sponsors) ↗
          </a>
        </p>
      )}
      <p className="text-xs text-gray-500">
        Contribuição voluntária não compra acesso privilegiado, não altera permissões
        nem resultados. Nenhum dado bancário é armazenado aqui.
      </p>
    </section>
  );
}

export function SupportPage() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['public-settings'], queryFn: getPublicSettings,
  });
  if (isLoading) return <LoadingPage />;
  if (isError) return <ErrorState onRetry={() => refetch()} />;
  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader title="Apoie o projeto"
        description="Serviço público e gratuito de consulta a dados governamentais — sem login, sem paywall" />
      <SupportSection settings={data} />
      {(data.infrastructure || data.costsDescription) && (
        <section className="card p-5 space-y-2">
          <h2 className="font-semibold">Para onde vai a contribuição</h2>
          {data.infrastructure && <p className="text-sm"><strong>Infraestrutura:</strong> {data.infrastructure}</p>}
          {data.costsDescription && <p className="text-sm"><strong>Custos:</strong> {data.costsDescription}</p>}
        </section>
      )}
      <p className="text-sm text-gray-500">
        Quer saber mais? <Link to="/sobre" className="underline">Sobre o projeto</Link>.
      </p>
    </div>
  );
}

const HISTORY = [
  'Fase 1 — Fundação: auditoria, catálogo de APIs, monitoramento, auth/RBAC, PNCP e folha (modelo).',
  'Fase 2 — Integrações: PNCP validado, SICONFI, IBGE, folha por importação, agendamento e histórico de alterações.',
  'Fase 3 — Inteligência: OSINT público, busca full-text, comparação de documentos e correlação.',
  'Fase 4 — Análise: IA com citação obrigatória, anomalias, relatórios e alertas inteligentes.',
  'Fase 5 — Experiência: central de inteligência, mapa, busca global, telas completas, acesso público e financiamento comunitário.',
];

export function AboutPage() {
  const settings = useQuery({ queryKey: ['public-settings'], queryFn: getPublicSettings });
  const catalog = useQuery({ queryKey: ['catalog-all'], queryFn: () => getCatalog({ limit: '100' }) });
  const s = settings.data;
  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader title="Sobre o projeto"
        description="GovIntelligence — plataforma nacional de inteligência, transparência e monitoramento de APIs governamentais" />
      <section className="card p-5 space-y-2 text-sm">
        <h2 className="font-semibold text-base">Objetivo</h2>
        <p>
          Monitorar continuamente fontes públicas do governo brasileiro — licitações,
          contratos, fiscal, folha, documentos e APIs — com proveniência completa,
          histórico de alterações e correlação entre fontes. Anomalia nunca é
          classificada automaticamente como corrupção ou fraude: é evidência para
          análise humana.
        </p>
        <p>
          <strong>Acesso livre:</strong> dashboard, APIs monitoradas, indicadores,
          documentos, contratos/licitações, histórico, alertas, pesquisa e
          relatórios públicos sem login ou cadastro. Login é só para operação e
          administração.
        </p>
      </section>
      <section className="card p-5 space-y-2 text-sm">
        <h2 className="font-semibold text-base">Tecnologias</h2>
        <p>Backend Fastify + TypeScript + Prisma + PostgreSQL + Redis; frontend React + Vite + Tailwind + Recharts; Docker Compose.</p>
        {s?.repositoryUrl && (
          <p>Repositório: <a href={s.repositoryUrl} target="_blank" rel="noreferrer" className="underline">{s.repositoryUrl}</a></p>
        )}
      </section>
      <section className="card p-5 space-y-2 text-sm">
        <h2 className="font-semibold text-base">Fontes monitoradas</h2>
        {catalog.isLoading ? <LoadingPage /> : !catalog.data?.items?.length ? (
          <EmptyState title="Catálogo vazio" description="Nenhuma fonte cadastrada ainda." />
        ) : (
          <ul className="space-y-1">
            {catalog.data.items.map((e: Any) => (
              <li key={e.id}>
                <Link to="/catalog" className="hover:underline font-medium">{e.name}</Link>{' '}
                <span className="text-gray-500">({e.institution?.name}) · {e.status}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card p-5 space-y-2 text-sm">
        <h2 className="font-semibold text-base">Custos, infraestrutura e contribuições</h2>
        {s?.infrastructure
          ? <p><strong>Infraestrutura:</strong> {s.infrastructure}</p>
          : <p className="text-gray-500">Infraestrutura ainda não descrita pelo administrador.</p>}
        {s?.costsDescription
          ? <p><strong>Custos estimados:</strong> {s.costsDescription}</p>
          : <p className="text-gray-500">Custos ainda não descritos pelo administrador.</p>}
        {s?.monthlyGoal != null && <p>Meta mensal: <strong>{formatCurrency(s.monthlyGoal)}</strong></p>}
        <p>
          Contribuições voluntárias custeiam servidor, banco de dados, domínio,
          monitoramento e manutenção. <strong>Contribuir não compra acesso
          privilegiado</strong>, não altera permissões nem resultados.
        </p>
        <Link to="/apoie" className="btn-primary inline-block">Apoie o projeto</Link>
      </section>
      <section className="card p-5 space-y-2 text-sm">
        <h2 className="font-semibold text-base">Histórico de atualizações</h2>
        <ul className="list-disc list-inside space-y-1">
          {HISTORY.map((h) => <li key={h}>{h}</li>)}
        </ul>
      </section>
    </div>
  );
}

export function AdminSettings() {
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['public-settings'], queryFn: getPublicSettings,
  });
  const [form, setForm] = useState<Any>(null);
  useEffect(() => { if (data && !form) setForm({ ...data }); }, [data, form]);
  const saveMut = useMutation({
    mutationFn: () => updateSettings({
      showSupport: form.showSupport,
      pixKey: form.pixKey || null,
      pixPayload: form.pixPayload || null,
      pixQrImageUrl: form.pixQrImageUrl || null,
      supportUrl: form.supportUrl || null,
      monthlyGoal: form.monthlyGoal === '' || form.monthlyGoal == null ? null : Number(form.monthlyGoal),
      raisedAmount: form.raisedAmount === '' || form.raisedAmount == null ? null : Number(form.raisedAmount),
      description: form.description || null,
      infrastructure: form.infrastructure || null,
      costsDescription: form.costsDescription || null,
      repositoryUrl: form.repositoryUrl || null,
    }),
    onSuccess: (r) => {
      toast.success('Configurações salvas');
      setForm({ ...r });
      qc.invalidateQueries({ queryKey: ['public-settings'] });
    },
    onError: (e: Any) => toast.error(e?.response?.data?.message || 'Erro ao salvar'),
  });

  if (isLoading || !form) return <LoadingPage />;
  if (isError) return <ErrorState onRetry={() => refetch()} />;
  const field = (label: string, key: string, props: Any = {}) => (
    <div>
      <label htmlFor={`set-${key}`} className="block text-xs font-medium text-gray-500 mb-1">{label}</label>
      <input id={`set-${key}`} value={form[key] ?? ''} className="input"
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
    </div>
  );
  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader title="Configurações do site"
        description="Financiamento comunitário e página Sobre — sem mexer em código (admin)" />
      <form className="card p-5 space-y-4" onSubmit={(e) => { e.preventDefault(); saveMut.mutate(); }}>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!form.showSupport}
            onChange={(e) => setForm({ ...form, showSupport: e.target.checked })} />
          Exibir módulo “Ajude a manter este projeto”
        </label>
        {field('Chave Pix (pública)', 'pixKey')}
        {field('Payload Pix copia-e-cola (opcional — derivado da chave se vazio)', 'pixPayload')}
        {field('URL da imagem do QR Code Pix (opcional)', 'pixQrImageUrl', { type: 'url' })}
        {field('Link Apoia.se / GitHub Sponsors', 'supportUrl', { type: 'url' })}
        <div className="grid grid-cols-2 gap-4">
          {field('Meta mensal (R$)', 'monthlyGoal', { type: 'number', min: 0, step: '0.01' })}
          {field('Arrecadado real registrado (R$, opcional)', 'raisedAmount', { type: 'number', min: 0, step: '0.01' })}
        </div>
        <div>
          <label htmlFor="set-description" className="block text-xs font-medium text-gray-500 mb-1">Descrição do apoio</label>
          <textarea id="set-description" rows={3} value={form.description ?? ''} className="input"
            onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </div>
        <div>
          <label htmlFor="set-infrastructure" className="block text-xs font-medium text-gray-500 mb-1">Infraestrutura</label>
          <textarea id="set-infrastructure" rows={2} value={form.infrastructure ?? ''} className="input"
            onChange={(e) => setForm({ ...form, infrastructure: e.target.value })} />
        </div>
        <div>
          <label htmlFor="set-costs" className="block text-xs font-medium text-gray-500 mb-1">Custos estimados</label>
          <textarea id="set-costs" rows={2} value={form.costsDescription ?? ''} className="input"
            onChange={(e) => setForm({ ...form, costsDescription: e.target.value })} />
        </div>
        {field('URL do repositório', 'repositoryUrl', { type: 'url' })}
        <button type="submit" className="btn-primary" disabled={saveMut.isPending}>
          {saveMut.isPending ? 'Salvando…' : 'Salvar configurações'}
        </button>
        <p className="text-xs text-gray-500">
          Nenhum dado bancário ou credencial de pagamento é armazenado — só a chave
          Pix pública e links. Arrecadado só aparece se você registrar valor real.
        </p>
      </form>
      <SupportSection settings={data} />
    </div>
  );
}
