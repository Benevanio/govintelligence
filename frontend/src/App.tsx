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
import { RequireAuth } from './auth/RequireAuth';

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="municipalities" element={<Municipalities />} />
        <Route path="collections" element={<RequireAuth roles={['admin', 'analyst']}><Collections /></RequireAuth>} />
        <Route path="procurements" element={<Procurements />} />
        <Route path="contracts" element={<Contracts />} />
        <Route path="suppliers" element={<Suppliers />} />
        <Route path="payments" element={<Payments />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="findings" element={<Findings />} />
        <Route path="comparison" element={<Comparison />} />
        <Route path="imports" element={<RequireAuth roles={['admin', 'analyst']}><Imports /></RequireAuth>} />
        <Route path="reports" element={<RequireAuth><Reports /></RequireAuth>} />
        <Route path="logs" element={<RequireAuth roles={['admin']}><Logs /></RequireAuth>} />
      </Route>
    </Routes>
  );
}
