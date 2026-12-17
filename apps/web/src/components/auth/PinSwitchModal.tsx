import {KeyRound, X} from 'lucide-react';
import {useState} from 'react';
import {useAuth, type AuthUser} from '../../context/AuthContext.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import {FormField, useToast} from '../ui/index.js';

export function PinSwitchModal({open, onClose}: {open: boolean; onClose: () => void}) {
  const {applySession} = useAuth();
  const {showToast} = useToast();
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{user: AuthUser; sessionToken: string}>(
        '/api/v1/auth/pin-switch',
        {
          method: 'POST',
          body: {email: email.trim(), pin: pin.trim()},
        },
      );
      applySession(res.user, res.sessionToken);
      showToast({
        title: `Operador trocado para ${res.user.name}`,
        description: `Perfil ativo: ${res.user.roleName}`,
        tone: 'success',
      });
      setEmail('');
      setPin('');
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : 'Não foi possível validar o PIN informado.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Troca rápida de operador por PIN"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Troca rápida por PIN (PDV)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Alterne o operador no balcão sem fechar o navegador.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <FormField label="E-mail do operador" required>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="operador@zincdecoracoes.local"
              className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </FormField>

          <FormField label="PIN rápido (operadores de balcão)" required>
            <input
              type="password"
              inputMode="numeric"
              pattern="\d{4,8}"
              maxLength={8}
              required
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
              placeholder="••••••"
              className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-base tracking-widest dark:border-slate-700 dark:bg-slate-950"
            />
          </FormField>

          {errorMsg && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              {errorMsg}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[42px] rounded-xl bg-violet-600 px-5 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Validando...' : 'Trocar operador'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
