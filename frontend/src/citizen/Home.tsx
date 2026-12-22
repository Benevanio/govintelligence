import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { citizenApi } from '../services/citizen';
import { STATES, plain } from './format';
import { LoadError, Loading } from './parts';

const QUESTIONS = [
  ['Quanto foi gasto', 'O total declarado ao Tesouro Nacional, ano a ano.'],
  ['Onde o dinheiro foi usado', 'Saúde, educação, obras e as demais áreas.'],
  ['Quem recebeu', 'Contratos e empresas, com link para o documento.'],
  ['Quem governa', 'Prefeito ou prefeita, vice e vereadores eleitos.'],
  ['Que bens foram comprados', 'Ambulâncias, tratores, máquinas e equipamentos.'],
];

export function CitizenHome() {
  const [uf, setUf] = useState('');
  const [filter, setFilter] = useState('');
  useEffect(() => {
    document.title = 'GovIntelligence: veja os gastos da sua cidade';
  }, []);

  const cities = useQuery({
    queryKey: ['citizen-cities', uf],
    queryFn: () => citizenApi.cities(uf),
    enabled: !!uf,
    staleTime: 3_600_000,
  });
  const shown = useMemo(() => {
    const term = plain(filter);
    const items = cities.data?.items ?? [];
    if (!term) return items;
    return items
      .filter((c) => plain(c.city).includes(term))
      .sort((a, b) => Number(plain(b.city).startsWith(term)) - Number(plain(a.city).startsWith(term)));
  }, [cities.data, filter]);

  return (
    <div className="space-y-12">
      <section className="grid gap-8 lg:grid-cols-[1fr_26rem] lg:gap-12">
        <div>
          <h1 className="text-4xl font-bold leading-tight tracking-tight text-brand-800 dark:text-brand-100 sm:text-5xl">
            Veja como o dinheiro público é gasto na sua cidade
          </h1>
          <p className="mt-4 max-w-prose text-lg text-gray-700 dark:text-gray-200">
            Escolha o estado e o município. É grátis, não pede cadastro e cada número leva à fonte oficial.
          </p>
        </div>

        <div className="rounded-lg border-2 border-brand-800 p-5 dark:border-brand-300">
          <label htmlFor="uf" className="block font-semibold">Estado</label>
          <select id="uf" value={uf} onChange={(e) => { setUf(e.target.value); setFilter(''); }} className="citizen-input mt-1">
            <option value="">Escolha o estado</option>
            {STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>

          <label htmlFor="cidade" className="mt-4 block font-semibold">Município</label>
          <input
            id="cidade" type="search" autoComplete="off" value={filter} disabled={!uf}
            onChange={(e) => setFilter(e.target.value)} aria-describedby="cidade-total"
            placeholder={uf ? 'Digite o nome' : 'Escolha o estado primeiro'} className="citizen-input mt-1"
          />
          <div id="cidade-total" aria-live="polite" className="mt-2 text-sm text-gray-600 dark:text-gray-300">
            {uf && cities.data && (shown.length === 0
              ? 'Nenhum município com esse nome neste estado.'
              : shown.length === 1 ? '1 município. Toque no nome para abrir.' : `${shown.length} municípios. Toque no nome para abrir.`)}
          </div>
          {uf && cities.isLoading && <Loading label="Carregando os municípios…" />}
          {uf && cities.isError && <LoadError onRetry={() => void cities.refetch()} />}
          {shown.length > 0 && (
            <ul aria-label="Municípios" className="mt-2 max-h-72 overflow-y-auto rounded border border-gray-300 dark:border-gray-600">
              {shown.map((c) => (
                <li key={c.ibgeCode} className="border-b border-gray-200 last:border-0 dark:border-gray-700">
                  <Link to={`/municipio/${c.ibgeCode}`} className="block px-4 py-3 hover:bg-brand-50 focus-visible:-outline-offset-2 dark:hover:bg-gray-800">{c.city}</Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section aria-labelledby="respostas">
        <h2 id="respostas" className="text-xl font-bold">O que você descobre aqui</h2>
        <dl className="mt-4 grid gap-x-10 gap-y-5 sm:grid-cols-2">
          {QUESTIONS.map(([title, text]) => (
            <div key={title} className="border-l-4 border-brand-300 pl-4 dark:border-brand-600">
              <dt className="font-semibold">{title}</dt>
              <dd className="text-gray-700 dark:text-gray-200">{text}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
