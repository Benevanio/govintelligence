import { Suspense, lazy } from 'react';
import { Routes, Route } from 'react-router-dom';
import { Layout } from './components/Layout';
import { RequireAuth } from './auth/RequireAuth';

/** Rotas lazy (Fase 6): cada página é um chunk; a home não baixa tudo. */
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Municipalities = lazy(() => import('./pages/Municipalities').then((m) => ({ default: m.Municipalities })));
const MunicipalityDetail = lazy(() => import('./pages/MunicipalityDetail').then((m) => ({ default: m.MunicipalityDetail })));
const Collections = lazy(() => import('./pages/Collections').then((m) => ({ default: m.Collections })));
const Procurements = lazy(() => import('./pages/Procurements').then((m) => ({ default: m.Procurements })));
const Contracts = lazy(() => import('./pages/ContractsSuppliersPayments').then((m) => ({ default: m.Contracts })));
const Suppliers = lazy(() => import('./pages/ContractsSuppliersPayments').then((m) => ({ default: m.Suppliers })));
const Payments = lazy(() => import('./pages/ContractsSuppliersPayments').then((m) => ({ default: m.Payments })));
const Findings = lazy(() => import('./pages/Findings').then((m) => ({ default: m.Findings })));
const Analytics = lazy(() => import('./pages/OtherPages').then((m) => ({ default: m.Analytics })));
const Comparison = lazy(() => import('./pages/OtherPages').then((m) => ({ default: m.Comparison })));
const Imports = lazy(() => import('./pages/OtherPages').then((m) => ({ default: m.Imports })));
const Reports = lazy(() => import('./pages/OtherPages').then((m) => ({ default: m.Reports })));
const Logs = lazy(() => import('./pages/OtherPages').then((m) => ({ default: m.Logs })));
const Login = lazy(() => import('./pages/Login').then((m) => ({ default: m.Login })));
const Analysis = lazy(() => import('./pages/Intelligence').then((m) => ({ default: m.Analysis })));
const ApiCatalog = lazy(() => import('./pages/Intelligence').then((m) => ({ default: m.ApiCatalog })));
const Correlation = lazy(() => import('./pages/Intelligence').then((m) => ({ default: m.Correlation })));
const FiscalPayroll = lazy(() => import('./pages/Intelligence').then((m) => ({ default: m.FiscalPayroll })));
const GlobalSearch = lazy(() => import('./pages/Intelligence').then((m) => ({ default: m.GlobalSearch })));
const Osint = lazy(() => import('./pages/Intelligence').then((m) => ({ default: m.Osint })));
const Schedules = lazy(() => import('./pages/Intelligence').then((m) => ({ default: m.Schedules })));
const AboutPage = lazy(() => import('./pages/Support').then((m) => ({ default: m.AboutPage })));
const AdminSettings = lazy(() => import('./pages/Support').then((m) => ({ default: m.AdminSettings })));
const SupportPage = lazy(() => import('./pages/Support').then((m) => ({ default: m.SupportPage })));
const Territorial = lazy(() => import('./pages/Territorial').then((m) => ({ default: m.Territorial })));

export default function App() {
  return (
    <Suspense fallback={<div className="p-8 text-center" role="status">Carregando…</div>}>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="municipalities" element={<Municipalities />} />
        <Route path="territorial" element={<Territorial />} />
        <Route path="municipalities/:id" element={<MunicipalityDetail />} />
        <Route path="collections" element={<RequireAuth roles={['admin', 'analyst']}><Collections /></RequireAuth>} />
        <Route path="procurements" element={<Procurements />} />
        <Route path="contracts" element={<Contracts />} />
        <Route path="suppliers" element={<Suppliers />} />
        <Route path="payments" element={<Payments />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="findings" element={<Findings />} />
        <Route path="comparison" element={<Comparison />} />
        <Route path="imports" element={<RequireAuth roles={['admin', 'analyst']}><Imports /></RequireAuth>} />
        <Route path="reports" element={<Reports />} />
        <Route path="search" element={<GlobalSearch />} />
        <Route path="catalog" element={<ApiCatalog />} />
        <Route path="fiscal" element={<FiscalPayroll />} />
        <Route path="osint" element={<Osint />} />
        <Route path="correlation" element={<Correlation />} />
        <Route path="analysis" element={<Analysis />} />
        <Route path="schedules" element={<RequireAuth roles={['admin']}><Schedules /></RequireAuth>} />
        <Route path="apoie" element={<SupportPage />} />
        <Route path="sobre" element={<AboutPage />} />
        <Route path="admin/settings" element={<RequireAuth roles={['admin']}><AdminSettings /></RequireAuth>} />
        <Route path="logs" element={<RequireAuth roles={['admin']}><Logs /></RequireAuth>} />
      </Route>
    </Routes>
    </Suspense>
  );
}
