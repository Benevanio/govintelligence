import { Moon, Sun } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useTheme } from '../utils/theme';

/** Moldura das páginas do cidadão: sem menu técnico, só o caminho principal. */
export function CitizenLayout() {
  const [dark, toggle] = useTheme();
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const shown = useRef(pathname);

  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <div className="citizen min-h-screen flex flex-col bg-white dark:bg-gray-900">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded focus:bg-brand-800 focus:px-4 focus:py-2 focus:text-white">
        Ir para o conteúdo
      </a>
      <header className="border-b border-gray-200 dark:border-gray-700">
        <div className="mx-auto flex max-w-5xl items-center gap-4 px-4 py-3">
          <Link to="/" className="text-lg font-bold text-brand-800 dark:text-brand-200">GovIntelligence</Link>
          <nav aria-label="Principal" className="ml-auto flex items-center gap-1 text-base">
            <Link to="/sobre" className="hidden rounded px-3 py-2 hover:bg-gray-100 dark:hover:bg-gray-800 sm:block">Sobre</Link>
            <Link to="/mais-dados" className="rounded px-3 py-2 hover:bg-gray-100 dark:hover:bg-gray-800">Mais dados</Link>
            <button onClick={toggle} aria-label={dark ? 'Usar tema claro' : 'Usar tema escuro'} className="rounded p-3 hover:bg-gray-100 dark:hover:bg-gray-800">
              {dark ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />}
            </button>
          </nav>
        </div>
      </header>
      <main id="conteudo" ref={main} tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 outline-none sm:py-10">
        <Outlet />
      </main>
      <footer className="border-t border-gray-200 dark:border-gray-700">
        <div className="mx-auto flex max-w-5xl flex-wrap gap-x-6 gap-y-2 px-4 py-6 text-sm text-gray-600 dark:text-gray-300">
          <p className="basis-full">
            Os dados vêm de fontes oficiais e podem ter atraso ou erro na origem. Nada aqui indica, por si só, irregularidade.
          </p>
          <Link to="/sobre" className="py-1 underline">Sobre o projeto</Link>
          <Link to="/catalog" className="py-1 underline">Situação das fontes</Link>
          <Link to="/apoie" className="py-1 underline">Apoie o projeto</Link>
          <Link to="/login" className="py-1 underline">Área de operação</Link>
        </div>
      </footer>
    </div>
  );
}
