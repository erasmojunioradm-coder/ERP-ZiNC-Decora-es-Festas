import {isValidCNPJ, isValidCPF, SYSTEM_CONSTANTS} from '@zinc/shared';
import {CheckCircle2, ShieldCheck, Sparkles, Wand2} from 'lucide-react';
import {useState} from 'react';
import {
  CompanyFormFields,
  EMPTY_COMPANY_FORM,
  type CompanyFormData,
} from '../components/auth/CompanyFormFields.js';
import {FormField, Stepper, useToast} from '../components/ui/index.js';
import {useAuth, type AuthUser} from '../context/AuthContext.js';
import {apiFetch, ApiClientError} from '../lib/api.js';

const inputCls =
  'min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

export function FirstSetupWizardPage() {
  const {applySession} = useAuth();
  const {showToast} = useToast();

  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showSetupTokenField, setShowSetupTokenField] = useState(false);
  const [setupToken, setSetupToken] = useState('');

  const showDevQuickFill = Boolean(import.meta.env.DEV);

  const [owner, setOwner] = useState({
    name: '',
    email: '',
    cpf: '',
    phone: '',
    password: '',
    confirmPassword: '',
    pin: '',
  });

  const [company, setCompany] = useState<CompanyFormData>({
    ...EMPTY_COMPANY_FORM,
  });

  const validateStep1 = (): string | null => {
    if (owner.name.trim().length < 2) return 'Informe o nome completo do Dono.';
    if (!owner.email.includes('@')) return 'Informe um e-mail válido para a conta do Dono.';
    if (!isValidCPF(owner.cpf)) return 'Informe um CPF válido para a conta do Dono.';
    if (owner.password.length < 8) return 'A senha do Dono deve ter no mínimo 8 caracteres.';
    if (owner.password !== owner.confirmPassword) return 'As senhas digitadas não coincidem.';
    if (owner.pin && !/^\d{6,8}$/.test(owner.pin)) {
      return 'O PIN do PDV deve conter de 6 a 8 números (ou fique em branco).';
    }
    return null;
  };

  const validateStep2 = (): string | null => {
    if (company.legalName.trim().length < 2) return 'Informe a razão social da empresa.';
    if (company.tradeName.trim().length < 2) return 'Informe o nome fantasia da empresa.';
    if (!isValidCNPJ(company.cnpj)) return 'Informe um CNPJ válido.';
    if (company.street.trim().length < 2) return 'Informe o logradouro da loja.';
    if (company.number.trim().length < 1) return 'Informe o número do endereço.';
    if (company.neighborhood.trim().length < 2) return 'Informe o bairro.';
    if (company.city.trim().length < 2) return 'Informe a cidade.';
    if (company.state.trim().length !== 2) return 'Informe a UF com 2 letras.';
    if (company.phone.trim().length < 8) return 'Informe o telefone da loja.';
    if (!company.email.includes('@')) return 'Informe o e-mail da empresa.';
    if (company.legalRepName.trim().length < 2) return 'Informe o responsável legal.';
    if (!isValidCPF(company.legalRepCpf)) return 'Informe um CPF válido para o responsável legal.';
    return null;
  };

  const handleNext = () => {
    setErrorMsg(null);
    if (step === 0) {
      const err = validateStep1();
      if (err) {
        setErrorMsg(err);
        return;
      }
      // Pré-preencher dados do responsável legal a partir da conta do Dono se vazios
      setCompany((prev) => ({
        ...prev,
        legalRepName: prev.legalRepName || owner.name,
        legalRepCpf: prev.legalRepCpf || owner.cpf,
        email: prev.email || owner.email,
      }));
      setStep(1);
    } else if (step === 1) {
      const err = validateStep2();
      if (err) {
        setErrorMsg(err);
        return;
      }
      setStep(2);
    }
  };

  const handleFillDevTestData = () => {
    setErrorMsg(null);
    setOwner({
      name: 'Erasmo Júnior (Teste)',
      email: 'dono@zincdecoracoes.com.br',
      cpf: '529.982.247-25',
      phone: '(11) 99999-1111',
      password: 'Zinc@2026!',
      confirmPassword: 'Zinc@2026!',
      pin: '123456',
    });
    setCompany({
      ...EMPTY_COMPANY_FORM,
      legalName: 'ZiNC Decorações & Festas LTDA',
      tradeName: 'ZiNC Decorações & Festas',
      cnpj: '11.222.333/0001-81',
      stateRegistration: '123.456.789.012',
      taxRegime: 'SIMPLES_NACIONAL',
      cnae: '7739-0/03',
      zipCode: '01310-100',
      street: 'Av. Paulista',
      number: '1000',
      complement: 'Loja 02',
      neighborhood: 'Bela Vista',
      city: 'São Paulo',
      state: 'SP',
      phone: '(11) 3333-4444',
      whatsapp: '(11) 99999-4444',
      email: 'contato@zincdecoracoes.com.br',
      instagram: '@zincdecoracoes',
      legalRepName: 'Erasmo Júnior (Teste)',
      legalRepCpf: '529.982.247-25',
      legalRepRole: 'Proprietário',
      pixKeyType: 'CNPJ',
      pixKey: '11.222.333/0001-81',
      pixReceiverName: 'ZiNC Decorações & Festas LTDA',
      pixCity: 'São Paulo',
    });
    setStep(2);
    showToast({
      title: 'Dados de teste preenchidos!',
      description:
        'Login: dono@zincdecoracoes.com.br | Senha: Zinc@2026! | PIN PDV: 1234. Revise ou clique em Concluir.',
      tone: 'success',
    });
  };

  const handleFinish = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const headers: Record<string, string> = {};
      if (setupToken.trim()) {
        headers['X-Zinc-Setup-Token'] = setupToken.trim();
      }
      const res = await apiFetch<{user: AuthUser; sessionToken: string}>(
        '/api/v1/setup/complete',
        {
          method: 'POST',
          headers,
          body: {
            owner: {
              name: owner.name.trim(),
              email: owner.email.trim(),
              cpf: owner.cpf.trim(),
              phone: owner.phone.trim() || null,
              password: owner.password,
              pin: owner.pin.trim() || '',
            },
            company,
          },
        },
      );
      applySession(res.user, res.sessionToken);
      showToast({
        title: 'Configuração inicial concluída!',
        description: `Bem-vindo(a) à ${company.tradeName}.`,
        tone: 'success',
      });
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 403) {
        setShowSetupTokenField(true);
        setErrorMsg(
          'Por segurança, o primeiro acesso deve ser concluído no próprio computador do Servidor (localhost/127.0.0.1) ou informando o token de instalação exibido no log do servidor.',
        );
      } else {
        setErrorMsg(
          err instanceof ApiClientError
            ? err.message
            : 'Não foi possível concluir a configuração inicial.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-full w-full overflow-x-hidden bg-[var(--zinc-canvas)] px-5 py-6 text-[var(--zinc-text)]">
      <div className="w-full space-y-6">
        {/* Cabeçalho de boas-vindas */}
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-4">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-xl font-bold text-white shadow-sm"
              style={{background: 'linear-gradient(135deg, #7C3AED 0%, #EC4899 100%)'}}
              aria-hidden="true"
            >
              Z
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-violet-600 dark:text-violet-400">
                Assistente de Primeira Configuração
              </p>
              <h1 className="text-xl font-bold text-slate-900 sm:text-2xl dark:text-white">
                {SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Instalação exclusiva desta loja · Banco SQLite local em modo WAL
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {showDevQuickFill && (
              <button
                type="button"
                onClick={handleFillDevTestData}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-pink-300 bg-pink-50 px-3.5 py-2 text-xs font-bold text-pink-700 transition-colors hover:bg-pink-100 dark:border-pink-800 dark:bg-pink-950/50 dark:text-pink-300 cursor-pointer"
              >
                <Wand2 className="h-4 w-4" />
                Preencher dados de teste (1 clique)
              </button>
            )}
            <div className="flex items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-800 dark:border-violet-900 dark:bg-violet-950/50 dark:text-violet-200">
              <ShieldCheck className="h-4 w-4 text-violet-600" />
              <span>Cadastro único e protegido</span>
            </div>
          </div>
        </header>

        {/* Passos do Assistente */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <Stepper
            currentStep={step}
            steps={[
              {id: 'owner', label: '1. Conta do Dono', description: 'Login principal e PIN'},
              {
                id: 'company',
                label: '2. Dados da ZiNC Decorações & Festas',
                description: 'CNPJ, endereço, logo e Pix',
              },
              {id: 'review', label: '3. Revisão e Confirmação', description: 'Iniciar o sistema'},
            ]}
          />

          <div className="mt-6 border-t border-slate-100 pt-6 dark:border-slate-800">
            {step === 0 && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Passo 1 — Crie a conta do Dono
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Esta conta terá acesso completo à loja, cadastro de funcionários, permissões,
                    redefinições de senha e backups.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  <FormField label="Nome completo do Dono" required>
                    <input
                      type="text"
                      required
                      value={owner.name}
                      onChange={(e) => setOwner({...owner, name: e.target.value})}
                      placeholder="Nome do proprietário(a)"
                      className={inputCls}
                    />
                  </FormField>

                  <FormField label="E-mail de acesso" required>
                    <input
                      type="email"
                      required
                      value={owner.email}
                      onChange={(e) => setOwner({...owner, email: e.target.value})}
                      placeholder="dono@zincdecoracoes.com.br"
                      className={inputCls}
                    />
                  </FormField>

                  <FormField
                    label="CPF do Dono"
                    required
                    error={
                      owner.cpf.replace(/\D/g, '').length > 0 && !isValidCPF(owner.cpf)
                        ? 'CPF inválido.'
                        : undefined
                    }
                  >
                    <input
                      type="text"
                      required
                      value={owner.cpf}
                      onChange={(e) => setOwner({...owner, cpf: e.target.value})}
                      placeholder="000.000.000-00"
                      className={`${inputCls} font-mono`}
                    />
                  </FormField>

                  <FormField label="Telefone / WhatsApp">
                    <input
                      type="text"
                      value={owner.phone}
                      onChange={(e) => setOwner({...owner, phone: e.target.value})}
                      placeholder="(11) 99999-9999"
                      className={inputCls}
                    />
                  </FormField>

                  <FormField label="Senha (mínimo 8 caracteres)" required>
                    <input
                      type="password"
                      required
                      value={owner.password}
                      onChange={(e) => setOwner({...owner, password: e.target.value})}
                      className={inputCls}
                    />
                  </FormField>

                  <FormField label="Confirmar senha" required>
                    <input
                      type="password"
                      required
                      value={owner.confirmPassword}
                      onChange={(e) => setOwner({...owner, confirmPassword: e.target.value})}
                      className={inputCls}
                    />
                  </FormField>

                  <FormField
                    label="PIN rápido do Caixa PDV (6 a 8 números, opcional)"
                    hint="Permite autorizar operações rápidas no balcão."
                  >
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      value={owner.pin}
                      onChange={(e) =>
                        setOwner({...owner, pin: e.target.value.replace(/\D/g, '').slice(0, 8)})
                      }
                      placeholder="Ex.: 123456"
                      className={`${inputCls} font-mono`}
                    />
                  </FormField>
                </div>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Passo 2 — Cadastro completo da ZiNC Decorações & Festas
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Esses dados são exclusivos desta instalação e poderão ser editados a qualquer
                    momento em Administração → Empresa.
                  </p>
                </div>

                <CompanyFormFields value={company} onChange={setCompany} />
              </div>
            )}

            {step === 2 && (
              <div className="space-y-6">
                <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
                  <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                  <div>
                    <h2 className="text-base font-bold text-emerald-950 dark:text-emerald-100">
                      Passo 3 — Revise os dados antes de ativar a loja
                    </h2>
                    <p className="text-xs text-emerald-800 dark:text-emerald-300">
                      Ao confirmar, a conta do Dono e o cadastro oficial da ZiNC Decorações & Festas
                      serão salvos no banco SQLite local.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  <div className="space-y-2 rounded-2xl border border-slate-200 p-4 text-sm dark:border-slate-800">
                    <p className="text-xs font-bold uppercase tracking-wide text-violet-600">
                      Conta do Dono
                    </p>
                    <p>
                      <strong>Nome:</strong> {owner.name}
                    </p>
                    <p>
                      <strong>E-mail:</strong> {owner.email}
                    </p>
                    <p>
                      <strong>CPF:</strong> <span className="font-mono">{owner.cpf}</span>
                    </p>
                    <p>
                      <strong>PIN rápido PDV:</strong>{' '}
                      {owner.pin ? 'Configurado' : 'Não definido (pode definir depois)'}
                    </p>
                  </div>

                  <div className="space-y-2 rounded-2xl border border-slate-200 p-4 text-sm dark:border-slate-800">
                    <p className="text-xs font-bold uppercase tracking-wide text-pink-600">
                      Dados da Loja
                    </p>
                    <p>
                      <strong>Nome Fantasia:</strong> {company.tradeName}
                    </p>
                    <p>
                      <strong>Razão Social:</strong> {company.legalName}
                    </p>
                    <p>
                      <strong>CNPJ:</strong> <span className="font-mono">{company.cnpj}</span>
                    </p>
                    <p>
                      <strong>Endereço:</strong> {company.street}, {company.number} ·{' '}
                      {company.neighborhood} — {company.city}/{company.state}
                    </p>
                    <p>
                      <strong>Pix padrão:</strong> {company.pixKey || 'Não informado'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {showSetupTokenField && (
              <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900 dark:bg-amber-950/30">
                <FormField
                  label="Token de instalação (para configurar remotamente)"
                  hint="Consulte o log inicial do servidor ou o arquivo .zinc-setup.token na pasta de dados do computador Servidor."
                >
                  <input
                    type="text"
                    value={setupToken}
                    onChange={(e) => setSetupToken(e.target.value)}
                    placeholder="Cole aqui o token de instalação"
                    className={`${inputCls} font-mono`}
                  />
                </FormField>
              </div>
            )}

            {errorMsg && (
              <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {errorMsg}
              </div>
            )}

            <div className="mt-6 flex items-center justify-between gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
              <button
                type="button"
                disabled={step === 0 || submitting}
                onClick={() => {
                  setErrorMsg(null);
                  setStep((s) => Math.max(0, s - 1));
                }}
                className="min-h-[44px] rounded-xl border border-slate-200 px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                Voltar
              </button>

              {step < 2 ? (
                <button
                  type="button"
                  onClick={handleNext}
                  className="min-h-[44px] rounded-xl bg-violet-600 px-6 py-2 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  Avançar
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleFinish}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-violet-600 px-6 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {submitting ? 'Salvando configuração...' : 'Concluir e entrar na loja'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
