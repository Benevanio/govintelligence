import { ExternalLink, Info } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { OfficialSource, SpendingItem, Theme } from '../services/citizen';
import { dayLocal, money, moneyShort, perHundred } from './format';

export function Loading({ label = 'Carregando…' }: { label?: string }) {
  return (
    <div role="status" className="space-y-3 py-4">
      <span className="text-gray-600 dark:text-gray-300">{label}</span>
      {[80, 60, 70].map((w) => (
        <div key={w} aria-hidden className="h-5 animate-pulse rounded bg-gray-200 motion-reduce:animate-none dark:bg-gray-700" style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}

export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-lg border border-red-300 p-4 dark:border-red-700">
      <p>Não foi possível carregar estas informações. Verifique sua conexão e tente de novo.</p>
      <button onClick={onRetry} className="citizen-button-secondary mt-3">Tentar de novo</button>
    </div>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3 rounded-lg bg-gray-100 p-4 dark:bg-gray-800">
      <Info size={20} aria-hidden className="mt-0.5 shrink-0 text-brand-700 dark:text-brand-300" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Tema sem dado: explica o motivo em vez de mostrar zero. */
export function ThemeGap({ theme, updating }: { theme?: Theme; updating: boolean }) {
  if (!theme) return null;
  if (updating && theme.status !== 'no_national_source') {
    return <Notice>Estamos buscando esta informação nas fontes oficiais. Ela aparece aqui assim que chegar.</Notice>;
  }
  return <Notice><strong>{theme.label}: sem dados para mostrar.</strong> {theme.reason}</Notice>;
}

export function ExternalSource({ href, children }: { href?: string | null; children: ReactNode }) {
  if (!href || !/^https?:\/\//i.test(href)) return <span className="text-gray-600 dark:text-gray-300">Link oficial não informado pela fonte</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="citizen-link inline-flex items-center gap-1.5">
      {children} <ExternalLink size={16} aria-hidden className="shrink-0" /><span className="sr-only">(abre em outra aba)</span>
    </a>
  );
}

/** Texto pronto para pedir à prefeitura o que nenhuma base nacional publica. */
export function InfoRequest({ city, subject }: { city: string; subject: string }) {
  const [copied, setCopied] = useState<boolean>();
  const text = `Com base na Lei de Acesso à Informação (Lei nº 12.527/2011), solicito à Prefeitura de ${city}: ${subject}. ` +
    'Peço os dados em formato aberto (planilha), se possível. Se já estiverem publicados, peço o endereço exato da página.';
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false));
  return (
    <details className="mt-2">
      <summary className="citizen-link inline-block cursor-pointer py-1">Como pedir à prefeitura</summary>
      <div className="mt-2 space-y-3">
        <p>Qualquer pessoa pode pedir, de graça e sem dizer o motivo. Envie este texto pelo e-SIC ou pela ouvidoria do município. O prazo de resposta é de 20 dias, prorrogável por mais 10.</p>
        <blockquote className="border-l-4 border-brand-300 pl-3 dark:border-brand-600">{text}</blockquote>
        <button type="button" onClick={() => void copy()} className="citizen-button-secondary">Copiar texto</button>
        <p role="status">{copied === true && 'Texto copiado.'}{copied === false && 'Não foi possível copiar. Selecione o texto acima.'}</p>
      </div>
    </details>
  );
}

export function SourceNote({ source }: { source: OfficialSource }) {
  return (
    <p className="text-sm text-gray-600 dark:text-gray-300">
      Fonte: {source.report}, enviado pelo município ao Tesouro Nacional.
      {source.collectedAt && ` Consultado em ${dayLocal(source.collectedAt)}.`}{' '}
      <ExternalSource href={source.url}>Ver os dados originais</ExternalSource>
    </p>
  );
}

function Bar({ percent, max, muted = false }: { percent: number; max: number; muted?: boolean }) {
  return (
    <div aria-hidden className="h-3 overflow-hidden rounded-r bg-gray-100 dark:bg-gray-800">
      <div
        className={`h-full rounded-r ${muted ? 'bg-brand-300 dark:bg-brand-700' : 'bg-brand-600 dark:bg-brand-400'}`}
        style={{ width: `${Math.max(0.5, (percent / max) * 100)}%` }}
      />
    </div>
  );
}

/** Lista de áreas ou tipos de gasto: "de cada R$ 100". */
export function SpendingBars({ items, detailed = false }: { items: SpendingItem[]; detailed?: boolean }) {
  const max = Math.max(...items.map((i) => i.percent), 1);
  return (
    <ul className="divide-y divide-gray-200 dark:divide-gray-700">
      {items.map((item) => {
        const row = (
          <>
            <span className="flex items-baseline justify-between gap-4">
              <span className="font-semibold">{item.label}</span>
              <span className="shrink-0 tabular-nums" title={money(item.value)}>{moneyShort(item.value)}</span>
            </span>
            <span className="mt-1.5 block"><Bar percent={item.percent} max={max} /></span>
            <span className="mt-1 block text-sm text-gray-600 dark:text-gray-300">
              {perHundred(item.percent)} de cada R$ 100. {item.description}
            </span>
          </>
        );
        if (!detailed) return <li key={item.key} className="py-3">{row}</li>;
        return (
          <li key={item.key}>
            <details className="group">
              <summary className="block cursor-pointer rounded py-3 hover:bg-gray-50 dark:hover:bg-gray-800">
                {row}
                <span className="citizen-link mt-1 inline-block text-sm group-open:hidden">Ver detalhes</span>
                <span className="citizen-link mt-1 hidden text-sm group-open:inline-block">Fechar detalhes</span>
              </summary>
              <div className="mb-4 rounded-lg bg-gray-50 p-4 dark:bg-gray-800">
                <p>Valor exato: <strong className="tabular-nums">{money(item.value)}</strong></p>
                {item.officialName && <p className="text-sm text-gray-600 dark:text-gray-300">Nome oficial no orçamento: {item.officialName}</p>}
                {item.children && item.children.length > 0 ? (
                  <table className="mt-3 w-full">
                    <caption className="pb-1 text-left font-semibold">Para onde foi dentro desta área</caption>
                    <tbody>
                      {item.children.map((c) => (
                        <tr key={c.label} className="border-t border-gray-200 dark:border-gray-700">
                          <th scope="row" className="py-2 pr-3 text-left font-normal">{c.label}</th>
                          <td className="py-2 text-right tabular-nums">{money(c.value)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">A fonte não detalha mais esta linha.</p>
                )}
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

/** Comparação entre anos; ano em andamento em tom claro e com o mês escrito. */
export function YearBars({ rows }: { rows: Array<{ key: number; label: string; value: number | null; partial?: boolean }> }) {
  const max = Math.max(...rows.map((r) => r.value ?? 0), 1);
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex justify-between gap-4">
            <span>{r.label}</span>
            <span className="tabular-nums" title={money(r.value)}>{moneyShort(r.value)}</span>
          </div>
          <Bar percent={r.value ?? 0} max={max} muted={r.partial} />
        </li>
      ))}
    </ul>
  );
}

export function Section({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-xl font-bold">{title}</h2>
      {children}
    </section>
  );
}

export function Pager({ page, pages, onChange }: { page: number; pages: number; onChange: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav aria-label="Páginas" className="flex items-center justify-between gap-3 pt-2">
      <button className="citizen-button-secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>Anterior</button>
      <span aria-live="polite">Página {page} de {pages}</span>
      <button className="citizen-button-secondary" disabled={page >= pages} onClick={() => onChange(page + 1)}>Próxima</button>
    </nav>
  );
}
