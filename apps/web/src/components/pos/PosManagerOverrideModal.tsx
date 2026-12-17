import {Lock, ShieldCheck, UserCheck, X} from 'lucide-react';
import {useState} from 'react';
import {useToast} from '../ui/index.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import type {SupervisorAuthPayload} from './pos-types.js';

export function PosManagerOverrideModal({
  open,
  title,
  description,
  actionType,
  onClose,
  onAuthorized,
}: {
  open: boolean;
  title: string;
  description: string;
  actionType: 'DISCOUNT' | 'CANCEL' | 'CUSTOM_VALUE';
  onClose: () => void;
  onAuthorized: (auth: SupervisorAuthPayload, supervisorName: string) => void;
}) {
  const {showToast} = useToast();
  const [email, setEmail] = useState('');
  const [credential, setCredential] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !credential.trim()) {
      showToast({
        tone: 'warning',
        title: 'Informe o e-mail e o PIN ou senha do gerente/dono.',
      });
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        email: email.trim().toLowerCase(),
        credential: credential.trim(),
        action: actionType,
      };
      const res = await apiFetch<{
        verified: boolean;
        supervisor: {id: string; name: string; roleName: string};
      }>('/api/v1/pos/verify-supervisor', {
        method: 'POST',
        body: payload,
      });
      showToast({
        tone: 'success',
        title: `Autorizado por ${res.supervisor.name}`,
      });
      onAuthorized({email: payload.email, credential: payload.credential}, res.supervisor.name);
      setCredential('');
      onClose();
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Autorização negada',
        description: err instanceof ApiClientError ? err.message : 'Credencial inválida.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
    >
      <form
        onSubmit={handleConfirm}
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">{title}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              E-mail do supervisor
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="gerente@zincdecoracoes.local"
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              PIN do PDV ou senha gerencial
            </label>
            <div className="relative mt-1">
              <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="password"
                autoFocus
                value={credential}
                onChange={(e) => setCredential(e.target.value)}
                placeholder="Digite o PIN (6-8 dígitos) ou senha"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-600 px-5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
          >
            <ShieldCheck className="h-4 w-4" />
            {submitting ? 'Validando...' : 'Autorizar operação'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function PosOperatorSwitchModal({
  open,
  onClose,
  onSwitchSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSwitchSuccess: (data: {sessionToken: string; user: unknown}) => void;
}) {
  const {showToast} = useToast();
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiFetch<{sessionToken: string; user: {name: string; roleName: string}}>(
        '/api/v1/auth/pin-switch',
        {
          method: 'POST',
          body: {email: email.trim(), pin: pin.trim()},
        },
      );
      showToast({
        tone: 'success',
        title: `Operador trocado para ${res.user.name} (${res.user.roleName})`,
      });
      setPin('');
      onSwitchSuccess(res);
      onClose();
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Falha ao trocar operador',
        description: err instanceof ApiClientError ? err.message : 'Verifique e-mail e PIN.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Troca rápida de operador por PIN"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Troca rápida de operador
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Informe o e-mail e PIN de operador não-administrativo do próximo atendente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              E-mail do operador
            </label>
            <input
              type="email"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="caixa@zincdecoracoes.local"
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              PIN do PDV (6–8 dígitos ou legado)
            </label>
            <input
              type="password"
              required
              inputMode="numeric"
              maxLength={8}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D+/g, '').slice(0, 8))}
              placeholder="••••••"
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-base tracking-widest text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] rounded-xl bg-violet-600 px-5 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Trocando...' : 'Entrar no caixa'}
          </button>
        </div>
      </form>
    </div>
  );
}
