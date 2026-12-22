import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../auth/AuthContext';

export function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const from = (location.state as { from?: string } | null)?.from || '/mais-dados';

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const user = await login(email.trim(), password);
      toast.success(`Bem-vindo, ${user.name}`);
      navigate(from, { replace: true });
    } catch (err: any) {
      const status = err?.response?.status;
      toast.error(
        status === 429
          ? 'Muitas tentativas. Aguarde alguns minutos e tente de novo.'
          : status === 401
            ? 'E-mail ou senha inválidos.'
            : 'Não foi possível entrar. Tente novamente.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-gray-50 dark:bg-gray-950">
      <form onSubmit={onSubmit} className="card p-6 w-full max-w-sm space-y-4">
        <div>
          <h1 className="text-xl font-bold text-brand-800 dark:text-brand-300">GovIntelligence</h1>
          <p className="text-sm text-gray-500 mt-1">
            Área restrita a operadores. A leitura pública dos dados não exige login.
          </p>
        </div>

        <label className="block">
          <span className="text-sm font-medium">E-mail</span>
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </label>

        <label className="block">
          <span className="text-sm font-medium">Senha</span>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </label>

        <button type="submit" disabled={submitting} className="btn-primary w-full disabled:opacity-60">
          {submitting ? 'Entrando…' : 'Entrar'}
        </button>

        <Link to="/" className="block text-center text-sm text-brand-700 hover:underline">
          Continuar sem login (leitura pública)
        </Link>
      </form>
    </div>
  );
}
