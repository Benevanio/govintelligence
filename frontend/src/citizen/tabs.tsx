import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { getContracts, getProcurements } from '../services/api';
import { citizenApi, type AssetRecord, type Sanction } from '../services/citizen';
import { day, dayLocal, money, moneyShort, number, perHundred, period, properName, readable } from './format';
import { Steps, useMunicipality } from './MunicipalityPage';
import {
  ExternalSource, InfoRequest, LoadError, Loading, Notice, Pager, Section, SourceNote, SpendingBars, ThemeGap, YearBars,
} from './parts';

const STAGE = { paid: 'pagos', settled: 'com entrega confirmada (liquidados)' } as const;
const THIS_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 6 }, (_, i) => THIS_YEAR - i);

export function SummaryTab() {
  const { overview: o, theme, updating } = useMunicipality();
  const s = o.spending;
  const top = s?.topAreas[0];
  return (
    <div className="space-y-10">
      {s ? (
        <>
          <section aria-labelledby="total">
            <h2 id="total" className="text-lg">Total gasto em {period(s)}</h2>
            <p className="text-4xl font-bold tracking-tight sm:text-5xl" title={money(s.total)}>{moneyShort(s.total)}</p>
            <p className="mt-2 max-w-prose text-gray-700 dark:text-gray-200">
              Valores {STAGE[s.stage]}.{s.perCapita !== null && ` Dá ${money(s.perCapita)} por habitante.`}
              {!s.complete && ' O ano ainda não fechou: compare com cuidado.'}
            </p>
          </section>
          {top && (
            <Section title="Onde o dinheiro foi usado" id="onde">
              <p className="max-w-prose text-2xl font-semibold leading-snug text-brand-800 dark:text-brand-100">
                De cada R$ 100 gastos, {perHundred(top.percent)} foram para {top.label.toLowerCase()}.
              </p>
              <SpendingBars items={s.topAreas} />
              <Link to="gastos" className="citizen-button">Ver todos os gastos</Link>
            </Section>
          )}
        </>
      ) : <ThemeGap theme={theme('spending')} updating={updating} />}

      <Section title="Veja também" id="tambem">
        <ul className="divide-y divide-gray-200 border-y border-gray-200 dark:divide-gray-700 dark:border-gray-700">
          <Row to="contratos" label="Contratos" value={o.contracts.count} detail={o.contracts.count ? `${number(o.contracts.count)} contratos, ${moneyShort(o.contracts.total)} no total` : null} themeKey="contracts" />
          <Row to="fornecedores" label="Fornecedores" value={o.contracts.suppliers} detail={`${number(o.contracts.suppliers)} empresas e pessoas contratadas`} themeKey="contracts" />
          <Row to="politicos" label="Políticos eleitos" value={o.officials.count} detail={`${number(o.officials.count)} eleitos na última eleição municipal`} themeKey="officials" />
          <Row to="veiculos-e-maquinas" label="Veículos e máquinas" value={o.assets.count} detail={`${number(o.assets.count)} registros de compra, aluguel e manutenção`} themeKey="assets" />
        </ul>
      </Section>
    </div>
  );
}

function Row({ to, label, value, detail, themeKey }: { to: string; label: string; value: number; detail: string | null; themeKey: string }) {
  const { theme, updating } = useMunicipality();
  return (
    <li>
      <Link to={to} className="flex flex-wrap items-baseline justify-between gap-x-4 px-2 py-4 hover:bg-gray-50 dark:hover:bg-gray-800">
        <span className="citizen-link font-semibold">{label}</span>
        <span className="text-gray-700 dark:text-gray-200">
          {value > 0 ? detail : updating ? 'buscando…' : theme(themeKey)?.status === 'source_error' ? 'a fonte não respondeu' : 'sem registros'}
        </span>
      </Link>
    </li>
  );
}

function YearSelect({ years, value, onChange, all }: { years: Array<{ year: number; label: string }>; value?: number; onChange: (y?: number) => void; all?: boolean }) {
  return (
    <label className="block">
      <span className="font-semibold">Ano</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)} className="citizen-input mt-1 sm:w-60">
        {all && <option value="">Todos os anos</option>}
        {years.map((y) => <option key={y.year} value={y.year}>{y.label}</option>)}
      </select>
    </label>
  );
}

export function SpendingTab() {
  const { ibge, theme, updating, overview } = useMunicipality();
  const [year, setYear] = useState<number>();
  const q = useQuery({ queryKey: ['citizen', ibge, 'spending', year], queryFn: () => citizenApi.spending(ibge, year), placeholderData: (p) => p });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <LoadError onRetry={() => void q.refetch()} />;
  const s = q.data.selected;
  if (!s) return <ThemeGap theme={theme('spending')} updating={updating} />;
  const total = s.totals.paid ?? s.totals.settled;
  return (
    <div className="space-y-10">
      <YearSelect years={q.data.years.map((y) => ({ year: y.year, label: period(y) }))} value={s.year} onChange={setYear} />
      <section aria-labelledby="tot" className="space-y-3">
        <h2 id="tot" className="text-lg">Total gasto em {period(s)}</h2>
        <p className="text-4xl font-bold tracking-tight" title={money(total)}>{moneyShort(total)}</p>
        <dl className="grid gap-4 sm:grid-cols-3">
          <Stage term="Reservado" official="empenhado" value={s.totals.committed} text="Dinheiro separado para uma despesa." />
          <Stage term="Entregue" official="liquidado" value={s.totals.settled} text="O serviço ou produto foi recebido." />
          <Stage term="Pago" value={s.totals.paid} text="O dinheiro saiu da conta." />
        </dl>
      </section>
      <Section title="Por área" id="area">
        {s.areaStage === 'settled' && <p className="text-gray-700 dark:text-gray-200">Com o ano em andamento, a fonte só informa por área o que já foi entregue, não o que foi pago.</p>}
        <SpendingBars items={s.areas} detailed={s.areas.some((a) => a.children)} />
      </Section>
      <Section title="Por tipo de gasto" id="tipo">
        {s.natures ? <SpendingBars items={s.natures} /> : <Notice>A divisão por tipo de gasto sai nas contas anuais, depois que o ano fecha. Escolha um ano anterior para ver.</Notice>}
      </Section>
      <Section title="Ano a ano" id="anos">
        <YearBars rows={q.data.history.map((h) => ({ key: h.year, label: period(h), value: h.total, partial: !h.complete }))} />
        <p className="text-sm text-gray-600 dark:text-gray-300">Valores da época, sem correção pela inflação.</p>
      </Section>
      <Notice>
        <strong>Pagamento por pagamento:</strong> {theme('payments')?.reason}
        <InfoRequest city={overview.municipality.city} subject={`a lista de pagamentos feitos em ${s.year}, com data, valor, favorecido, número do empenho e finalidade`} />
      </Notice>
      <SourceNote source={s.source} />
    </div>
  );
}

function Stage({ term, official, value, text }: { term: string; official?: string; value: number | null; text: string }) {
  return (
    <div className="border-l-4 border-brand-300 pl-3 dark:border-brand-600">
      <dt className="font-semibold">{term}{official && <span className="font-normal text-gray-600 dark:text-gray-300"> ({official})</span>}</dt>
      <dd><span className="block tabular-nums">{money(value)}</span><span className="text-sm text-gray-600 dark:text-gray-300">{text}</span></dd>
    </div>
  );
}

interface ContractRow {
  id: string; contractNumber: string | null; object: string | null; organ: string | null; isRevenue: boolean; revenueBasis: string | null;
  initialValue: string | null; currentValue: string | null; startDate: string | null; endDate: string | null;
  sourceUrl: string | null; collectedAt: string | null; supplier: { name: string; document: string | null } | null;
}
interface ProcurementRow {
  id: string; processNumber: string | null; object: string | null; organ: string | null; modality: string | null; status: string | null; isRevenue: boolean; revenueBasis: string | null;
  estimatedValue: string | null; awardedValue: string | null; publicationDate: string | null; sourceUrl: string | null; collectedAt: string | null;
}
const num = (v: string | null) => (v == null ? null : Number(v));

function IncomingMoney({ item }: { item: { isRevenue: boolean; revenueBasis: string | null } }) {
  if (!item.isRevenue) return null;
  return (
    <p>
      <strong>Aqui o município recebe o dinheiro.</strong> Por isso o valor não entra na soma de contratos nem de fornecedores.
      {item.revenueBasis === 'text' && ' O PNCP não marca isso como receita: a classificação é nossa, pelo texto do documento.'}
    </p>
  );
}

function SearchForm({ label, onSearch }: { label: string; onSearch: (v: string) => void }) {
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => { e.preventDefault(); onSearch(text.trim()); };
  return (
    <form role="search" onSubmit={submit} className="flex min-w-0 flex-1 items-end gap-2">
      <label className="block min-w-0 flex-1">
        <span className="font-semibold">{label}</span>
        <input type="search" value={text} maxLength={120} onChange={(e) => { setText(e.target.value); if (!e.target.value) onSearch(''); }} className="citizen-input mt-1" />
      </label>
      <button className="citizen-button">Buscar</button>
    </form>
  );
}

function Facts({ rows }: { rows: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[11rem_1fr]">
      {rows.map(([k, v]) => <div key={k} className="sm:contents"><dt className="text-gray-600 dark:text-gray-300">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}
    </dl>
  );
}

function Entry({ title, value, meta, children }: { title: string; value: string; meta: string; children: React.ReactNode }) {
  return (
    <li>
      <details className="group">
        <summary className="block cursor-pointer rounded py-4 hover:bg-gray-50 dark:hover:bg-gray-800">
          <span className="flex flex-col justify-between gap-x-6 sm:flex-row">
            <span className="line-clamp-3 min-w-0 break-words font-semibold group-open:line-clamp-none">{title}</span>
            <span className="shrink-0 font-semibold tabular-nums">{value}</span>
          </span>
          <span className="mt-1 block text-gray-600 dark:text-gray-300">{meta}</span>
          <span className="citizen-link text-sm group-open:hidden">Ver detalhes</span>
          <span className="citizen-link hidden text-sm group-open:inline">Fechar detalhes</span>
        </summary>
        <div className="mb-4 space-y-4 rounded-lg bg-gray-50 p-4 dark:bg-gray-800">{children}</div>
      </details>
    </li>
  );
}

const LIST = 'divide-y divide-gray-200 border-y border-gray-200 dark:divide-gray-700 dark:border-gray-700';

export function ContractsTab() {
  const { overview, ibge, theme, updating } = useMunicipality();
  const [kind, setKind] = useState<'contracts' | 'procurements'>('contracts');
  const [year, setYear] = useState<number>();
  const [sort, setSort] = useState('date');
  const [search, setSearch] = useState('');
  const [organ, setOrgan] = useState('');
  const [page, setPage] = useState(1);
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  const isContracts = kind === 'contracts';

  const organs = useQuery({ queryKey: ['citizen', ibge, 'organs'], queryFn: () => citizenApi.organs(ibge) });
  const params = {
    municipalityId: overview.municipality.id, page: String(page), limit: '20',
    ...(year && { year: String(year) }), ...(search && { search }),
    ...(isContracts && { sort, ...(organ && { organ }) }),
  };
  const q = useQuery({
    queryKey: ['citizen', ibge, kind, params],
    queryFn: () => (isContracts ? getContracts(params) : getProcurements(params)) as Promise<{ items: unknown[]; total: number; pages: number }>,
    placeholderData: (p) => p,
  });

  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="font-semibold">O que você quer ver</legend>
        <div className="mt-1 flex flex-wrap gap-x-6 gap-y-1">
          {([['contracts', 'Contratos assinados'], ['procurements', 'Licitações e compras diretas']] as const).map(([k, label]) => (
            <label key={k} className="flex cursor-pointer items-center gap-2 py-2">
              <input type="radio" name="kind" checked={kind === k} onChange={() => reset(setKind)(k)} className="h-5 w-5" /> {label}
            </label>
          ))}
        </div>
        <p className="text-gray-700 dark:text-gray-200">
          {isContracts
            ? 'Contrato é o acordo assinado com quem vai fornecer ou prestar o serviço. O valor é o combinado, não o que já foi pago.'
            : 'Licitação é a disputa para escolher de quem comprar. Em alguns casos a lei permite comprar direto.'}
        </p>
      </fieldset>
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
        <SearchForm label="Procurar por assunto" onSearch={reset(setSearch)} />
        <YearSelect all years={YEARS.map((y) => ({ year: y, label: String(y) }))} value={year} onChange={reset(setYear)} />
        {isContracts && (
          <>
            <label className="block"><span className="font-semibold">Ordem</span>
              <select value={sort} onChange={(e) => reset(setSort)(e.target.value)} className="citizen-input mt-1 sm:w-52">
                <option value="date">Mais recentes</option><option value="value">Maior valor</option>
              </select></label>
            <label className="block min-w-0"><span className="font-semibold">Órgão</span>
              <select value={organ} onChange={(e) => reset(setOrgan)(e.target.value)} className="citizen-input mt-1 sm:w-80">
                <option value="">Todos os órgãos</option>
                {organs.data?.items.filter((o) => o.organ).map((o) => <option key={o.organ} value={o.organ!}>{properName(o.organ)} ({o.contracts})</option>)}
              </select></label>
          </>
        )}
      </div>

      {q.isLoading ? <Loading /> : q.isError || !q.data ? <LoadError onRetry={() => void q.refetch()} /> : q.data.total === 0 ? (
        search || year || organ ? <Notice>Nenhum resultado com esses filtros.</Notice> : <ThemeGap theme={theme(kind)} updating={updating} />
      ) : (
        <>
          <p aria-live="polite">{number(q.data.total)} {isContracts ? 'contratos' : 'licitações e compras diretas'}</p>
          <ul className={LIST}>
            {isContracts
              ? (q.data.items as ContractRow[]).map((c) => (
                <Entry key={c.id} title={readable(c.object) || 'Objeto não informado'} value={money(num(c.currentValue) ?? num(c.initialValue))}
                  meta={`${properName(c.supplier?.name) || 'Fornecedor não informado'}, ${day(c.startDate)}${c.isRevenue ? '. O município recebe' : ''}`}>
                  <IncomingMoney item={c} />
                  <Facts rows={[
                    ['Número', c.contractNumber ?? 'não informado'], ['Contratado', properName(c.supplier?.name) || 'não informado'],
                    ['CNPJ ou CPF', c.supplier?.document ?? 'não informado'], ['Órgão', properName(c.organ) || 'não informado'],
                    ['Valor inicial', money(num(c.initialValue))], ['Valor atual', money(num(c.currentValue))],
                    ['Vigência', `${day(c.startDate)} a ${day(c.endDate)}`], ['Consultado em', dayLocal(c.collectedAt)],
                  ]} />
                  <ExternalSource href={c.sourceUrl}>Ver na fonte oficial</ExternalSource>
                </Entry>
              ))
              : (q.data.items as ProcurementRow[]).map((p) => (
                <Entry key={p.id} title={readable(p.object) || 'Objeto não informado'} value={money(num(p.awardedValue) ?? num(p.estimatedValue))}
                  meta={`${p.modality ?? 'Modalidade não informada'}, ${day(p.publicationDate)}${p.isRevenue ? '. O município recebe' : ''}`}>
                  <IncomingMoney item={p} />
                  <Facts rows={[
                    ['Número', p.processNumber ?? 'não informado'], ['Órgão', properName(p.organ) || 'não informado'], ['Situação', p.status ?? 'não informada'],
                    ['Valor previsto', money(num(p.estimatedValue))], ['Valor do resultado', money(num(p.awardedValue))], ['Consultado em', dayLocal(p.collectedAt)],
                  ]} />
                  <ExternalSource href={p.sourceUrl}>Ver na fonte oficial</ExternalSource>
                </Entry>
              ))}
          </ul>
          <Pager page={page} pages={q.data.pages} onChange={setPage} />
        </>
      )}
    </div>
  );
}

export function SuppliersTab() {
  const { ibge, theme, updating } = useMunicipality();
  const [year, setYear] = useState<number>();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['citizen', ibge, 'suppliers', year, search, page],
    queryFn: () => citizenApi.suppliers(ibge, { year, search: search || undefined, page, limit: 20 }),
    placeholderData: (p) => p,
  });
  const badSearch = (q.error as { response?: { data?: { message?: string } } } | null)?.response?.data?.message;
  return (
    <div className="space-y-6">
      <p className="max-w-prose text-gray-700 dark:text-gray-200">Quem o município contratou, do maior para o menor valor somado. É o valor dos contratos, não o que já foi pago.</p>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <SearchForm label="Procurar pelo nome" onSearch={(v) => { setSearch(v); setPage(1); }} />
        <YearSelect all years={YEARS.map((y) => ({ year: y, label: String(y) }))} value={year} onChange={(y) => { setYear(y); setPage(1); }} />
      </div>
      {q.isLoading ? <Loading /> : badSearch ? <div role="alert"><Notice>{badSearch}</Notice></div>
        : q.isError || !q.data ? <LoadError onRetry={() => void q.refetch()} />
        : q.data.total === 0 ? (search || year ? <Notice>Nenhum fornecedor com esses filtros.</Notice> : <ThemeGap theme={theme('contracts')} updating={updating} />)
        : (
          <>
            <p aria-live="polite">{number(q.data.total)} fornecedores, {moneyShort(q.data.totalValue)} em contratos</p>
            <ol className={LIST} start={(page - 1) * 20 + 1}>
              {q.data.items.map((s) => (
                <li key={s.id} className="flex flex-col justify-between gap-x-6 py-4 sm:flex-row">
                  <div className="min-w-0"><p className="break-words font-semibold">{properName(s.name)}</p>
                    <p className="text-gray-600 dark:text-gray-300">{s.document ?? 'Documento não informado'}, {s.contracts === 1 ? '1 contrato' : `${s.contracts} contratos`}</p>
                    <Sanctions items={s.sanctions} /></div>
                  <div className="shrink-0 sm:text-right"><p className="font-semibold tabular-nums">{money(s.total)}</p>
                    <p className="text-gray-600 dark:text-gray-300">{s.percent.toLocaleString('pt-BR')}% do total</p></div>
                </li>
              ))}
            </ol>
            <Pager page={page} pages={q.data.pages} onChange={setPage} />
          </>
        )}
    </div>
  );
}

function Sanctions({ items }: { items: Sanction[] }) {
  if (items.length === 0) return null;
  return (
    <details className="mt-1">
      <summary className="citizen-link inline-block cursor-pointer py-1">Consta em cadastro federal de punições ({items.length})</summary>
      <div className="mt-2 max-w-prose space-y-3">
        <p>Isso não significa que o contrato seja irregular: cada punição tem alcance e prazo próprios e pode ter começado depois do contrato.</p>
        <ul className="space-y-3">
          {items.map((x, i) => (
            <li key={i} className="border-l-4 border-gray-300 pl-3 dark:border-gray-600">
              <p>{x.type ?? 'Tipo não informado'} ({x.registry})</p>
              <p className="text-sm text-gray-600 dark:text-gray-300">
                Aplicada por {x.organ?.replace(/\.$/, '') ?? 'órgão não informado'}. Início: {x.startDate ? day(x.startDate) : 'não informado'}. Fim: {x.endDate ? day(x.endDate) : 'sem data informada'}.
                {x.scope && !/sem informa/i.test(x.scope) && ` Alcance: ${x.scope}.`}
              </p>
              <ExternalSource href={x.sourceUrl}>Ver o cadastro na CGU</ExternalSource>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

const OFFICE: Record<string, string> = { prefeito: 'Prefeito(a)', vice_prefeito: 'Vice-prefeito(a)', vereador: 'Vereador(a)' };
const OFFICE_ORDER = ['prefeito', 'vice_prefeito', 'vereador'];

export function OfficialsTab() {
  const { ibge, overview, theme, updating } = useMunicipality();
  const q = useQuery({ queryKey: ['citizen', ibge, 'officials'], queryFn: () => citizenApi.officials(ibge) });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <LoadError onRetry={() => void q.refetch()} />;
  if (!q.data.term) return <ThemeGap theme={theme('officials')} updating={updating} />;
  const any = q.data.branches.flatMap((b) => b.officials)[0];
  return (
    <div className="space-y-10">
      <Notice>{q.data.notice}{' '}{overview.municipality.officialSiteUrl && <ExternalSource href={overview.municipality.officialSiteUrl}>Confirmar no site do município</ExternalSource>}</Notice>
      {q.data.byElectionDate && <Notice><strong>Houve nova eleição para a prefeitura em {day(q.data.byElectionDate)}.</strong> Mostramos quem venceu essa eleição; a posse pode acontecer algumas semanas depois.</Notice>}
      {q.data.branches.map((b) => (
        <Section key={b.key} title={b.label} id={b.key}>
          <p className="text-gray-700 dark:text-gray-200">{b.role} Mandato de {q.data.term!.start} a {q.data.term!.end}.</p>
          <ul className="grid gap-x-8 sm:grid-cols-2">
            {[...b.officials].sort((x, y) => OFFICE_ORDER.indexOf(x.office) - OFFICE_ORDER.indexOf(y.office)).map((o) => (
              <li key={o.id} className="border-b border-gray-200 py-3 dark:border-gray-700">
                <p className="font-semibold">{properName(o.ballotName ?? o.name)}</p>
                <p className="text-gray-600 dark:text-gray-300">{OFFICE[o.office] ?? o.office}{o.party && `, ${o.party}`}</p>
                {o.ballotName && o.ballotName !== o.name && <p className="text-sm text-gray-600 dark:text-gray-300">Nome completo: {properName(o.name)}</p>}
              </li>
            ))}
          </ul>
          {b.spending.some((s) => s.total !== null) && (
            <div className="pt-3">
              <h3 className="mb-2 font-semibold">{b.spendingLabel}</h3>
              <YearBars rows={b.spending.map((s) => ({ key: s.year, label: `${period(s)} (${s.stage === 'paid' ? 'pago' : 'liquidado'})`, value: s.total, partial: s.untilMonth < 12 }))} />
            </div>
          )}
        </Section>
      ))}
      <Notice><strong>Salário de cada servidor ou político:</strong> {theme('payroll')?.reason}{' '}
        {overview.municipality.officialSiteUrl && <ExternalSource href={overview.municipality.officialSiteUrl}>Abrir o site do município</ExternalSource>}
        <InfoRequest city={overview.municipality.city} subject="a remuneração mensal de cada servidor e agente político, com cargo e lotação" />
      </Notice>
      <Notice><strong>Secretários municipais:</strong> {theme('secretaries')?.reason}
        <InfoRequest city={overview.municipality.city} subject="a lista atual de secretários municipais, com pasta, data de nomeação e ato de nomeação" />
      </Notice>
      {any && <p className="text-sm text-gray-600 dark:text-gray-300">Fonte: TSE, eleição de {any.electionYear}. Consultado em {dayLocal(any.collectedAt)}. <ExternalSource href={any.sourceUrl}>Ver os dados originais</ExternalSource></p>}
    </div>
  );
}

const NATURE: Record<string, string> = {
  acquisition: 'Compra', maintenance: 'Manutenção e peças', rental: 'Aluguel', fuel: 'Combustível', disposal: 'Venda ou leilão', other: 'Outros',
};
const TYPE: Record<string, string> = {
  ambulancia: 'Ambulância', retroescavadeira: 'Retroescavadeira', motoniveladora: 'Motoniveladora', escavadeira: 'Escavadeira',
  pa_carregadeira: 'Pá carregadeira', trator: 'Trator', maquina_agricola: 'Máquina agrícola', caminhao: 'Caminhão', onibus: 'Ônibus',
  van: 'Van ou furgão', motocicleta: 'Motocicleta', embarcacao: 'Embarcação', automovel: 'Automóvel',
  equipamento_hospitalar: 'Equipamento de saúde', maquina_pesada: 'Máquinas', veiculo: 'Veículos', combustivel: 'Combustível',
};
const VALUE_KIND: Record<string, string> = { awarded: 'valor do resultado', estimated: 'valor previsto', contracted: 'valor do contrato' };

export function AssetsTab() {
  const { ibge, theme, updating, overview } = useMunicipality();
  const [nature, setNature] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['citizen', ibge, 'assets', nature, page],
    queryFn: () => citizenApi.assets(ibge, { nature: nature || undefined, page, limit: 20 }),
    placeholderData: (p) => p,
  });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <LoadError onRetry={() => void q.refetch()} />;
  const { declared, equipmentSpending, byNature, items, total, pages } = q.data;
  const all = Object.values(byNature).reduce((a, b) => a + b, 0);
  return (
    <div className="space-y-10">
      <Section title="Quanto valem os bens do município" id="bens">
        {declared ? (
          <>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Stage term="Bens móveis" official="veículos, máquinas, móveis e equipamentos" value={declared.movable} text={`Em 31 de dezembro de ${declared.year}, antes do desgaste.`} />
              <Stage term="Imóveis" official="prédios, terrenos e obras" value={declared.realEstate} text={`Em 31 de dezembro de ${declared.year}, antes do desgaste.`} />
            </dl>
            <SourceNote source={declared.source} />
          </>
        ) : <ThemeGap theme={theme('spending')} updating={updating} />}
      </Section>
      {equipmentSpending.length > 0 && (
        <Section title="Quanto foi gasto comprando equipamentos" id="equip">
          <p className="text-gray-700 dark:text-gray-200">Inclui veículos, máquinas, computadores, móveis e aparelhos de saúde. A fonte não separa só os veículos.</p>
          <YearBars rows={equipmentSpending.map((e) => ({ key: e.year, label: String(e.year), value: e.total }))} />
        </Section>
      )}
      <Section title="Compras, aluguel e manutenção documentados" id="docs">
        <p className="max-w-prose text-gray-700 dark:text-gray-200">
          Encontrados pelo texto das licitações e contratos publicados no PNCP. Mostra o que foi contratado; não prova que o bem foi entregue nem que ainda está em uso.
        </p>
        {all === 0 ? <ThemeGap theme={theme('assets')} updating={updating} /> : (
          <>
            <label className="block"><span className="font-semibold">Mostrar</span>
              <select value={nature} onChange={(e) => { setNature(e.target.value); setPage(1); }} className="citizen-input mt-1 sm:w-72">
                <option value="">Tudo ({all})</option>
                {Object.entries(NATURE).filter(([k]) => byNature[k]).map(([k, label]) => <option key={k} value={k}>{label} ({byNature[k]})</option>)}
              </select></label>
            <ul className={LIST}>{items.map((a) => <Asset key={a.id} a={a} />)}</ul>
            <p className="sr-only" aria-live="polite">{total} registros</p>
            <Pager page={page} pages={pages} onChange={setPage} />
          </>
        )}
      </Section>
      <Notice>
        <strong>Lista completa da frota:</strong> {theme('fleet')?.reason}{' '}
        {overview.municipality.officialSiteUrl && <ExternalSource href={overview.municipality.officialSiteUrl}>Abrir o site do município</ExternalSource>}
        <InfoRequest city={overview.municipality.city} subject="a lista de veículos, máquinas e equipamentos do município, com tipo, modelo, ano, placa ou patrimônio, situação e secretaria responsável" />
      </Notice>
    </div>
  );
}

function Asset({ a }: { a: AssetRecord }) {
  const quantity = num(a.quantity);
  return (
    <Entry title={`${TYPE[a.assetType] ?? 'Outro'}: ${readable(a.description)}`} value={money(num(a.totalValue))}
      meta={`${NATURE[a.nature] ?? 'Outros'}, ${day(a.recordDate)}`}>
      {a.isPriceRegistration && <p>Registro de preços: o município combinou o preço, mas pode comprar menos do que a quantidade indicada, ou nada.</p>}
      <Facts rows={[
        ...(quantity !== null ? [['Quantidade', `${number(quantity)} ${a.unit?.toLowerCase() ?? ''}`] as [string, string]] : []),
        ...(num(a.unitValue) !== null ? [['Valor por unidade', money(num(a.unitValue))] as [string, string]] : []),
        ['Valor total', `${money(num(a.totalValue))}${a.valueKind ? ` (${VALUE_KIND[a.valueKind]})` : ''}`],
        ['Fornecedor', properName(a.supplierName) || 'não informado neste registro'], ['Órgão', properName(a.organ) || 'não informado'],
        ['Por que está aqui', `o texto oficial cita “${a.matchedTerm}”`], ['Consultado em', dayLocal(a.collectedAt)],
      ]} />
      <ExternalSource href={a.sourceUrl}>Ver na fonte oficial</ExternalSource>
    </Entry>
  );
}

const AVAILABILITY: Record<string, string> = {
  available: 'Disponível', not_collected: 'Ainda não buscado', not_published: 'Sem registro na fonte',
  source_error: 'A fonte falhou', no_national_source: 'Sem base nacional',
};

export function SourcesTab() {
  const { overview, run, updating, update, updateMessage } = useMunicipality();
  return (
    <div className="space-y-10">
      <Section title="De onde vem cada informação" id="origem">
        <ul className={LIST}>
          {overview.themes.map((t) => (
            <li key={t.key} className="py-4">
              <p className="flex flex-wrap justify-between gap-x-4"><strong>{t.label}</strong><span>{AVAILABILITY[t.status]}</span></p>
              {t.reason && <p className="max-w-prose text-gray-700 dark:text-gray-200">{t.reason}</p>}
              <p className="text-sm text-gray-600 dark:text-gray-300">
                {t.source && <ExternalSource href={t.source.url}>{t.source.name}</ExternalSource>}
                {t.lastCollectedAt && ` Última consulta em ${dayLocal(t.lastCollectedAt)}.`}
              </p>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Atualizar os dados" id="atualizar">
        <p>Os dados são renovados sozinhos toda semana. Você também pode pedir uma nova busca agora.</p>
        <button onClick={update} disabled={updating} className="citizen-button">{updating ? 'Buscando…' : 'Buscar dados novos'}</button>
        <div role="status">{updateMessage && <Notice>{updateMessage}</Notice>}</div>
        {run && !updating && (
          <details><summary className="citizen-link inline-block cursor-pointer py-1">Ver o resultado da última busca</summary><div className="mt-3"><Steps run={run} /></div></details>
        )}
      </Section>
    </div>
  );
}
