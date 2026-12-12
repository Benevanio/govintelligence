import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth, type Role } from './AuthContext';

/** Guarda de rota: sem login vai para /login; papel insuficiente mostra aviso. */
export function RequireAuth({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <div className="p-6 text-sm text-gray-500">Verificando sessão…</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (roles && !roles.includes(user.role)) {
    return (
      <div className="card p-6 max-w-lg">
        <h1 className="text-lg font-semibold mb-2">Acesso restrito</h1>
        <p className="text-sm text-gray-500">
          Seu papel ({user.role}) não permite acessar esta área. Fale com um administrador se
          precisar de acesso.
        </p>
      </div>
    );
  }
  return <>{children}</>;
}
