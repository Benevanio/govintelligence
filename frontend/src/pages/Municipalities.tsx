import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Building2, Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getMunicipalities, createMunicipality } from '../services/api';
import { PageHeader, LoadingPage, EmptyState, Modal } from '../components/ui';
import { Municipality } from '../types';
import { BRAZIL_STATES } from '../utils';
import toast from 'react-hot-toast';
import { useAuth } from '../auth/AuthContext';

export function Municipalities() {
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const isAdmin = hasRole('admin');
  const [uf, setUf] = useState('');
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    state: 'SE', city: '', ibgeCode: '', cnpj: '',
    transparencyPortalUrl: '', enabled: true,
  });

  // Selecionou a UF → municípios carregam sozinhos (API busca no IBGE e
  // persiste se a UF ainda não estiver na base). Sem cadastro manual.
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['municipalities', uf],
    queryFn: () => getMunicipalities({ state: uf }),
    enabled: !!uf,
  });

  const createMut = useMutation({
    mutationFn: createMunicipality,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['municipalities', uf] });
      setShowCreate(false);
      toast.success('Município adicionado!');
    },
    onError: () => toast.error('Erro ao criar município'),
  });


  const municipalities = (data as Municipality[] | undefined) || [];
  const filtered = municipalities.filter(
    (m) => !search || `${m.city} ${m.state}`.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Municípios"
        description="1. Escolha a UF · 2. Escolha o município · 3. Inicie o mapeamento completo"
        action={isAdmin ? (
          <button onClick={() => setShowCreate(true)} className="btn-secondary flex items-center gap-2">
            <Plus size={16} /> Cadastro manual (admin)
          </button>
        ) : undefined}
      />

      <div className="flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">UF</label>
          <select value={uf} onChange={(e) => setUf(e.target.value)} className="input w-24" aria-label="UF">
            <option value="">Selecione</option>
            {BRAZIL_STATES.map((state) => <option key={state} value={state}>{state}</option>)}
          </select>
        </div>
        <div className="relative">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder={uf ? `Buscar em ${uf}...` : 'Escolha a UF primeiro'}
            disabled={!uf} className="input pl-9" />
        </div>
        {uf && (
          <span className="text-sm text-gray-500">
            {isFetching ? `Carregando municípios de ${uf} do IBGE…` : `${filtered.length} municípios`}
          </span>
        )}
      </div>

      {!uf ? (
        <div className="card">
          <EmptyState icon={Building2} title="Escolha uma UF"
            description="Selecione o estado acima e os municípios dele carregam automaticamente do IBGE." />
        </div>
      ) : isLoading ? <LoadingPage /> : (
        <div className="card overflow-hidden">
          <table className="w-full">
            <thead className="bg-gray-50 dark:bg-gray-900/50">
              <tr>
                <th className="table-header">Município</th>
                <th className="table-header">Situação</th>
                <th className="table-header">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {filtered.length === 0 ? (
                <tr><td colSpan={3} className="py-10">
                  <EmptyState icon={Building2} title="Nenhum município encontrado"
                    description={search
                      ? `Nada para “${search}” em ${uf}.`
                      : 'Fonte identificada, mas atualmente indisponível (IBGE). Tente de novo em alguns minutos.'} />
                </td></tr>
              ) : filtered.map((m) => {
                const hasData = (m._count?.procurements ?? 0) > 0;
                return (
                <tr key={m.id} className="hover:bg-gray-50 dark:hover:bg-gray-900/20">
                  <td className="table-cell">
                    <Link to={`/municipalities/${m.id}`} className="font-medium text-gray-900 dark:text-white hover:underline">
                      {m.city}/{m.state}
                    </Link>
                    <div className="text-xs text-gray-400">IBGE {m.ibgeCode || 'não informado'}</div>
                  </td>
                  <td className="table-cell text-sm text-gray-600 dark:text-gray-300">
                    {hasData
                      ? `${m._count?.procurements} licitação(ões) coletada(s)`
                      : 'Ainda não mapeado'}
                  </td>
                  <td className="table-cell">
                    <Link
                      to={`/municipalities/${m.id}`}
                      className="btn-primary inline-flex items-center gap-1.5 text-sm"
                    >
                      <Play size={14} /> {hasData ? 'Ver dados / atualizar' : 'Mapear este município'}
                    </Link>
                  </td>
                </tr>
                );
              })}

            </tbody>
          </table>
        </div>
      )}

      {}
      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Cadastro manual de município (admin)">
        <form onSubmit={(e) => { e.preventDefault(); createMut.mutate(form); }} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">Estado *</label>
              <select value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className="input">
                {BRAZIL_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">Município *</label>
              <input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className="input" required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">Código IBGE</label>
              <input value={form.ibgeCode} onChange={(e) => setForm({ ...form, ibgeCode: e.target.value })} className="input" placeholder="0000000" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">CNPJ</label>
              <input value={form.cnpj} onChange={(e) => setForm({ ...form, cnpj: e.target.value })} className="input" placeholder="00.000.000/0001-00" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">URL Portal da Transparência</label>
            <input value={form.transparencyPortalUrl} onChange={(e) => setForm({ ...form, transparencyPortalUrl: e.target.value })} className="input" placeholder="https://municipio.se.gov.br/portal/licitacoes" type="url" />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setShowCreate(false)} className="btn-secondary">Cancelar</button>
            <button type="submit" disabled={createMut.isPending} className="btn-primary">
              {createMut.isPending ? 'Salvando...' : 'Adicionar'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
