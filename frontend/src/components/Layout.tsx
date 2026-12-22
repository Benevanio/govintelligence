import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Building2, Database, FileText, FileCheck,
  Users, CreditCard, BarChart3, AlertTriangle, GitCompare,
  Upload, FileBarChart, ScrollText, Menu, X, Moon, Sun, Search, LogIn, LogOut,
  Activity, Landmark, FileSearch, Network, BrainCircuit, CalendarClock, Heart, Info, Settings, Map, MapPin,
} from 'lucide-react';
import { cn } from '../utils';
import { useTheme } from '../utils/theme';
import { ROLE_LABEL, useAuth, type Role } from '../auth/AuthContext';

type NavItem = { to: string; icon: typeof LayoutDashboard; label: string; end?: boolean; roles?: Role[] };

/** Menu enxuto: o caminho principal primeiro; o resto agrupado. */
const navGroups: { title?: string; items: NavItem[] }[] = [
  {
    items: [
      { to: '/', icon: MapPin, label: 'Minha cidade', end: true },
      { to: '/mais-dados', icon: LayoutDashboard, label: 'Painel geral' },
      { to: '/municipalities', icon: Building2, label: 'Municípios' },
      { to: '/search', icon: Search, label: 'Busca' },
      { to: '/catalog', icon: Activity, label: 'Monitoramento' },
      { to: '/sobre', icon: Info, label: 'Sobre' },
      { to: '/apoie', icon: Heart, label: 'Apoie o projeto' },
    ],
  },
  {
    title: 'Mais dados',
    items: [
      { to: '/territorial', icon: Map, label: 'Painel nacional' },
      { to: '/procurements', icon: FileText, label: 'Licitações' },
      { to: '/contracts', icon: FileCheck, label: 'Contratos' },
      { to: '/suppliers', icon: Users, label: 'Fornecedores' },
      { to: '/payments', icon: CreditCard, label: 'Pagamentos' },
      { to: '/fiscal', icon: Landmark, label: 'Fiscal e folha' },
      { to: '/findings', icon: AlertTriangle, label: 'Achados' },
      { to: '/analytics', icon: BarChart3, label: 'Análises' },
      { to: '/comparison', icon: GitCompare, label: 'Comparação' },
      { to: '/reports', icon: FileBarChart, label: 'Relatórios' },
      { to: '/osint', icon: FileSearch, label: 'Documentos públicos' },
      { to: '/correlation', icon: Network, label: 'Correlação' },
      { to: '/analysis', icon: BrainCircuit, label: 'Análise e alertas' },
    ],
  },
  {
    title: 'Operação',
    items: [
      { to: '/collections', icon: Database, label: 'Coletas', roles: ['admin', 'analyst'] },
      { to: '/imports', icon: Upload, label: 'Importações', roles: ['admin', 'analyst'] },
      { to: '/schedules', icon: CalendarClock, label: 'Agendamentos', roles: ['admin'] },
      { to: '/admin/settings', icon: Settings, label: 'Configurações', roles: ['admin'] },
      { to: '/logs', icon: ScrollText, label: 'Logs', roles: ['admin'] },
    ],
  },
];

export function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dark, toggleDark] = useTheme();
  const [search, setSearch] = useState('');
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const visibleGroups = navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.roles || (user && item.roles.includes(user.role))),
    }))
    .filter((group) => group.items.length > 0);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className={cn('min-h-screen flex', dark && 'dark')}>
      {}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-20 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 w-64 bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 flex flex-col transition-transform duration-200 lg:translate-x-0 lg:static lg:z-auto',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        {}
        <div className="flex items-center gap-2 px-4 py-4 border-b border-gray-200 dark:border-gray-800">
          <div className="w-8 h-8 bg-brand-800 rounded-lg flex items-center justify-center">
            <BarChart3 size={16} className="text-white" />
          </div>
          <div>
            <div className="text-sm font-bold text-brand-800 dark:text-brand-300 leading-tight">GovIntelligence</div>
            <div className="text-xs text-gray-500 dark:text-gray-400 leading-tight">transparência com fonte</div>
          </div>
          <button onClick={() => setSidebarOpen(false)} aria-label="Fechar menu" className="ml-auto lg:hidden">
            <X size={18} className="text-gray-400" />
          </button>
        </div>

        {}
        <nav className="flex-1 overflow-y-auto p-3" aria-label="Navegação principal">
          {visibleGroups.map((group, groupIndex) => (
            <div key={group.title ?? groupIndex} className={groupIndex > 0 ? 'mt-5' : ''}>
              {group.title && (
                <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                  {group.title}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map(({ to, icon: Icon, label, end }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    className={({ isActive }) => cn('sidebar-link', isActive && 'active')}
                    onClick={() => setSidebarOpen(false)}
                  >
                    <Icon size={16} />
                    {label}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        {}
        <div className="p-3 border-t border-gray-200 dark:border-gray-800">
          <div className="text-xs text-gray-400 dark:text-gray-500 text-center">
            v1.0.0 · Dados públicos
          </div>
        </div>
      </aside>

      {}
      <div className="flex-1 flex flex-col min-w-0">
        {}
        <header className="sticky top-0 z-10 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 px-4 h-14 flex items-center gap-3">
          <button
            onClick={() => setSidebarOpen(true)}
            aria-label="Abrir menu"
            className="lg:hidden p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800"
          >
            <Menu size={20} className="text-gray-600 dark:text-gray-400" />
          </button>

          {}
          <div className="flex-1 max-w-md">
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && search.trim()) {
                    navigate(`/search?q=${encodeURIComponent(search.trim())}`);
                  }
                }}
                placeholder="Buscar contrato, fornecedor, documento…" aria-label="Busca global"
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
          </div>

          <div className="ml-auto flex items-center gap-2">
            <Link to="/apoie" className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-brand-800 text-brand-800 dark:text-brand-300 dark:border-brand-300 hover:bg-brand-50 dark:hover:bg-gray-800">
              <Heart size={15} /> Apoie o projeto
            </Link>
            {user ? (
              <>
                <div className="hidden sm:block text-right leading-tight">
                  <div className="text-sm font-medium text-gray-900 dark:text-gray-100">{user.name}</div>
                  <div className="text-xs text-gray-500 dark:text-gray-400">{ROLE_LABEL[user.role]}</div>
                </div>
                <button
                  onClick={handleLogout}
                  title="Sair"
                  aria-label="Sair"
                  className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400"
                >
                  <LogOut size={18} />
                </button>
              </>
            ) : (
              <Link
                to="/login"
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg bg-brand-800 text-white hover:bg-brand-700"
              >
                <LogIn size={15} /> Área de operação
              </Link>
            )}
            <button
              onClick={toggleDark}
              aria-label={dark ? 'Usar tema claro' : 'Usar tema escuro'}
              className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400"
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>

        {}
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <Outlet />
        </main>
        <footer className="border-t border-gray-200 dark:border-gray-800 px-4 py-3 text-xs text-gray-500 dark:text-gray-400 flex flex-wrap gap-x-4 gap-y-1">
          <span>GovIntelligence — dados públicos, acesso livre, sem paywall.</span>
          <Link to="/apoie" className="hover:underline">Ajude a manter este projeto</Link>
          <Link to="/sobre" className="hover:underline">Sobre</Link>
          <Link to="/catalog" className="hover:underline">Fontes monitoradas</Link>
        </footer>
      </div>
    </div>
  );
}
