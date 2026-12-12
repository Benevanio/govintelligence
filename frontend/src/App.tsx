import { Routes, Route } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Dashboard } from './pages/Dashboard';
import { Municipalities } from './pages/Municipalities';
import { Collections } from './pages/Collections';
import { Procurements } from './pages/Procurements';
import { Contracts, Suppliers, Payments } from './pages/ContractsSuppliersPayments';
import { Findings } from './pages/Findings';
import { Analytics, Comparison, Imports, Reports, Logs } from './pages/OtherPages';
import { Login } from './pages/Login';
import { MunicipalityDetail } from './pages/MunicipalityDetail';
import { Analysis, ApiCatalog, Correlation, FiscalPayroll, GlobalSearch, Osint, Schedules } from './pages/Intelligence';
import { AboutPage, AdminSettings, SupportPage } from './pages/Support';
import { RequireAuth } from './auth/RequireAuth';

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="municipalities" element={<Municipalities />} />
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
  );
}
