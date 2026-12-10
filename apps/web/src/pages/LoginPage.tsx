import {SYSTEM_CONSTANTS} from '@zinc/shared';
import {ArrowLeft, Eye, EyeOff, KeyRound, Lock, Mail, ShieldAlert} from 'lucide-react';
import {useState} from 'react';
import {FormField, useToast} from '../components/ui/index.js';
import {useAuth, type AuthUser} from '../context/AuthContext.js';
import {apiFetch, ApiClientError} from '../lib/api.js';

const inputCls =
  'min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

export function LoginPage() {
  const {applySession} = useAuth();
  const {showToast} = useToast();

  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Recuperação de senha
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotInfo, setForgotInfo] = useState<string | null>(null);
  const [resetCode, setResetCode] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const res = await apiFetch<{user: AuthUser; sessionToken: string}>('/api/v1/auth/login', {
        method: 'POST',
        body: {email: email.trim(), password},
      });
      applySession(res.user, res.sessionToken);
      showToast({
        title: `Bem-vindo(a), ${res.user.name}!`,
        description: `Perfil: ${res.user.roleName}`,
        tone: 'success',
      });
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : 'Não foi possível entrar no sistema.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleForgotLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setForgotInfo(null);
    setLoading(true);
    try {
      const res = await apiFetch<{
        mailConfigured: boolean;
        ownerRecoveryRequired: boolean;
        message: string;
      }>('/api/v1/auth/forgot-password', {
        method: 'POST',
        body: {email: forgotEmail.trim()},
      });
      setForgotInfo(res.message);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : 'Não foi possível verificar a recuperação.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResetWithToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (resetNewPassword.length < 8) {
      setErrorMsg('A nova senha deve ter no mínimo 8 caracteres.');
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setErrorMsg('A confirmação da nova senha não confere.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ok: boolean; message: string}>('/api/v1/auth/reset-password', {
        method: 'POST',
        body: {token: resetCode.trim(), newPassword: resetNewPassword},
      });
      showToast({
        title: 'Senha redefinida',
        description: res.message,
        tone: 'success',
      });
      setMode('login');
      setResetCode('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setPassword('');
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : 'Código inválido, expirado ou já utilizado.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-[var(--zinc-canvas)] p-5 text-[var(--zinc-text)]">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3.5 border-b border-slate-100 pb-5 dark:border-slate-800">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-xl font-bold text-white"
            style={{background: 'linear-gradient(135deg, #7C3AED 0%, #EC4899 100%)'}}
            aria-hidden="true"
          >
            Z
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-white">
              {SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {mode === 'login'
                ? 'Entre com seu e-mail e senha para operar a loja'
                : 'Recuperação de acesso segura'}
            </p>
          </div>
        </div>

        {mode === 'login' ? (
          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <FormField label="E-mail" required>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@zincdecoracoes.com.br"
                  className={`${inputCls} pl-10`}
                />
              </div>
            </FormField>

            <FormField label="Senha" required>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Digite sua senha"
                  className={`${inputCls} pl-10 pr-11`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((p) => !p)}
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </FormField>

            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setForgotEmail(email);
                  setMode('forgot');
                }}
                className="text-xs font-semibold text-violet-600 hover:underline dark:text-violet-400 cursor-pointer"
              >
                Esqueci minha senha
              </button>
            </div>

            {errorMsg && (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="min-h-[46px] w-full rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Entrando...' : 'Entrar no sistema'}
            </button>
          </form>
        ) : (
          <div className="mt-6 space-y-5">
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setMode('login');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-violet-700 dark:text-slate-300 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar para o login
            </button>

            <div className="rounded-xl border border-violet-200 bg-violet-50/70 p-3.5 text-xs leading-relaxed text-violet-950 dark:border-violet-900 dark:bg-violet-950/30 dark:text-violet-100">
              <p className="font-semibold">Como funciona a recuperação nesta loja:</p>
              <p className="mt-1">
                Se o sistema estiver operando offline na rede da loja, solicite ao{' '}
                <strong>Dono ou Administrador</strong> que valide sua identidade e gere um{' '}
                <strong>código temporário de uso único</strong> (ou senha provisória). Nunca
                revelamos sua senha atual.
              </p>
            </div>

            <form onSubmit={handleForgotLookup} className="space-y-3">
              <FormField label="Verificar modo de recuperação pelo seu e-mail">
                <div className="flex gap-2">
                  <input
                    type="email"
                    required
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="seu@email.com"
                    className={inputCls}
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="min-h-[44px] shrink-0 rounded-xl border border-slate-200 bg-slate-50 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    Verificar
                  </button>
                </div>
              </FormField>
            </form>

            {forgotInfo && (
              <p className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
                {forgotInfo}
              </p>
            )}

            <form
              onSubmit={handleResetWithToken}
              className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800"
            >
              <p className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <KeyRound className="h-4 w-4 text-violet-600" />
                Já recebeu um código de uso único? Redefina sua senha abaixo:
              </p>

              <FormField label="Código de recuperação (uso único)" required>
                <input
                  type="text"
                  required
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  placeholder="Ex.: ZINC-ABCD-1234"
                  className={`${inputCls} font-mono`}
                />
              </FormField>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField label="Nova senha (mín. 8)" required>
                  <input
                    type="password"
                    required
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    className={inputCls}
                  />
                </FormField>
                <FormField label="Confirmar nova senha" required>
                  <input
                    type="password"
                    required
                    value={resetConfirmPassword}
                    onChange={(e) => setResetConfirmPassword(e.target.value)}
                    className={inputCls}
                  />
                </FormField>
              </div>

              {errorMsg && (
                <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="min-h-[44px] w-full rounded-xl bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
              >
                {loading ? 'Validando...' : 'Redefinir senha com código'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

export function MandatoryPasswordChangePage() {
  const {user, refreshSession, logout} = useAuth();
  const {showToast} = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (newPassword.length < 8) {
      setErrorMsg('A nova senha deve ter no mínimo 8 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('A confirmação da nova senha não confere.');
      return;
    }
    setLoading(true);
    try {
      await apiFetch('/api/v1/auth/change-password', {
        method: 'POST',
        body: {currentPassword, newPassword},
      });
      await refreshSession();
      showToast({
        title: 'Nova senha cadastrada',
        description: 'Acesso liberado ao sistema da ZiNC Decorações & Festas.',
        tone: 'success',
      });
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : 'Não foi possível atualizar sua senha.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-[var(--zinc-canvas)] p-5 text-[var(--zinc-text)]">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <h1 className="text-lg font-bold text-slate-900 dark:text-white">
          Troca de senha obrigatória
        </h1>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
          Olá, <strong>{user?.name}</strong>. Você entrou com uma senha provisória ou inicial e
          precisa cadastrar sua senha pessoal antes de continuar.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <FormField label="Senha provisória / atual" required>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className={inputCls}
            />
          </FormField>

          <FormField label="Nova senha pessoal (mín. 8 caracteres)" required>
            <input
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputCls}
            />
          </FormField>

          <FormField label="Confirmar nova senha" required>
            <input
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className={inputCls}
            />
          </FormField>

          {errorMsg && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              {errorMsg}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={() => void logout()}
              className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
            >
              Sair
            </button>
            <button
              type="submit"
              disabled={loading}
              className="min-h-[42px] rounded-xl bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Salvando...' : 'Salvar nova senha'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
