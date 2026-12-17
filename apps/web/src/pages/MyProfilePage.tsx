import {isValidCPF} from '@zinc/shared';
import {KeyRound, Save, UserCheck} from 'lucide-react';
import {useState} from 'react';
import {LogoUploaderCropper} from '../components/auth/LogoUploaderCropper.js';
import {FormField, PageHeader, SectionCard, StatusBadge, useToast} from '../components/ui/index.js';
import {useAuth, type AuthUser} from '../context/AuthContext.js';
import {apiFetch, ApiClientError} from '../lib/api.js';

const inputCls =
  'min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

export function MyProfilePage() {
  const {user, updateCurrentUser} = useAuth();
  const {showToast} = useToast();

  const [name, setName] = useState(user?.name ?? '');
  const [cpf, setCpf] = useState(user?.cpf ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | null>(user?.avatarDataUrl ?? null);
  const [pin, setPin] = useState('');
  const [pinCurrentPassword, setPinCurrentPassword] = useState('');
  const [clearPin, setClearPin] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPass, setSavingPass] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);

  if (!user) return null;

  const cpfError = cpf.replace(/\D/g, '').length > 0 && !isValidCPF(cpf) ? 'CPF inválido.' : undefined;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    const wantsPinChange = clearPin || pin.trim().length > 0;
    if (wantsPinChange && !pinCurrentPassword) {
      setProfileError('Informe sua senha atual para definir, alterar ou remover o PIN do PDV.');
      return;
    }
    setSavingProfile(true);
    try {
      const res = await apiFetch<{user: AuthUser}>('/api/v1/auth/profile', {
        method: 'PATCH',
        body: {
          name: name.trim(),
          cpf: cpf.trim() || null,
          phone: phone.trim() || null,
          avatarDataUrl,
          pin: pin.trim(),
          clearPin,
          ...(wantsPinChange ? {currentPassword: pinCurrentPassword} : {}),
        },
      });
      updateCurrentUser(res.user);
      setPin('');
      setPinCurrentPassword('');
      setClearPin(false);
      showToast({
        title: 'Meu perfil atualizado',
        description: 'Seus dados pessoais e PIN do PDV foram salvos.',
        tone: 'success',
      });
    } catch (err) {
      setProfileError(
        err instanceof ApiClientError ? err.message : 'Não foi possível salvar seu perfil.',
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassError(null);
    if (newPassword.length < 8) {
      setPassError('A nova senha deve ter no mínimo 8 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPassError('A confirmação da nova senha não confere.');
      return;
    }
    setSavingPass(true);
    try {
      await apiFetch('/api/v1/auth/change-password', {
        method: 'POST',
        body: {currentPassword, newPassword},
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      showToast({
        title: 'Senha alterada com sucesso',
        tone: 'success',
      });
    } catch (err) {
      setPassError(
        err instanceof ApiClientError ? err.message : 'Não foi possível alterar a senha.',
      );
    } finally {
      setSavingPass(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        kicker={`Conta pessoal · Perfil ${user.roleName}`}
        title="Meu Perfil"
        subtitle="Atualize seus dados de contato, foto, senha e PIN rápido para troca de operador no Caixa PDV."
        actions={
          <StatusBadge
            tone={user.hasPin ? 'success' : 'warning'}
            label={user.hasPin ? 'PIN PDV configurado' : 'PIN PDV não definido'}
          />
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <SectionCard
          title="Dados Pessoais e PIN do PDV"
          description="Você pode editar apenas seus próprios dados. Alterações de perfil e permissões são exclusivas do Dono."
        >
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField label="Nome completo" required>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={inputCls}
                />
              </FormField>

              <FormField label="E-mail (somente leitura)">
                <input
                  type="email"
                  disabled
                  value={user.email}
                  className={`${inputCls} bg-slate-100 opacity-75 dark:bg-slate-900`}
                />
              </FormField>

              <FormField label="CPF" error={cpfError}>
                <input
                  type="text"
                  value={cpf}
                  onChange={(e) => setCpf(e.target.value)}
                  placeholder="000.000.000-00"
                  className={`${inputCls} font-mono`}
                />
              </FormField>

              <FormField label="Telefone / WhatsApp">
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className={inputCls}
                />
              </FormField>
            </div>

            <LogoUploaderCropper
              label="Foto do operador"
              aspect="square"
              value={avatarDataUrl}
              onChange={setAvatarDataUrl}
            />

            <div className="space-y-2 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <KeyRound className="h-4 w-4 text-violet-600" />
                  PIN rápido de 6 a 8 dígitos (Caixa PDV)
                </p>
                {user.hasPin && (
                  <label className="flex items-center gap-1.5 text-xs text-rose-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={clearPin}
                      onChange={(e) => setClearPin(e.target.checked)}
                    />
                    Remover PIN atual
                  </label>
                )}
              </div>
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                disabled={clearPin}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder={
                  user.hasPin
                    ? 'Digite um novo PIN de 6 a 8 números (ou deixe em branco)'
                    : 'Digite 6 a 8 números para ativar'
                }
                className={`${inputCls} font-mono`}
              />
              {(clearPin || pin.trim().length > 0) && (
                <FormField label="Senha atual para confirmar alteração do PIN" required>
                  <input
                    type="password"
                    required
                    value={pinCurrentPassword}
                    onChange={(e) => setPinCurrentPassword(e.target.value)}
                    placeholder="Digite sua senha de login"
                    className={inputCls}
                  />
                </FormField>
              )}
            </div>

            {profileError && (
              <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {profileError}
              </p>
            )}

            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              {savingProfile ? 'Salvando...' : 'Salvar meu perfil'}
            </button>
          </form>
        </SectionCard>

        <SectionCard
          title="Alterar Minha Senha"
          description="Recomendamos senhas com letras, números e no mínimo 8 caracteres."
        >
          <form onSubmit={handleChangePassword} className="space-y-4">
            <FormField label="Senha atual" required>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className={inputCls}
              />
            </FormField>

            <FormField label="Nova senha (mín. 8 caracteres)" required>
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

            {passError && (
              <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {passError}
              </p>
            )}

            <button
              type="submit"
              disabled={savingPass}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-5 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-300 cursor-pointer"
            >
              <UserCheck className="h-4 w-4" />
              {savingPass ? 'Atualizando...' : 'Atualizar senha'}
            </button>
          </form>
        </SectionCard>
      </div>
    </div>
  );
}
