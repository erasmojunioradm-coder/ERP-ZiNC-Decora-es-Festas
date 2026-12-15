import {useQuery, useQueryClient} from '@tanstack/react-query';
import {AlertTriangle, Save} from 'lucide-react';
import {useEffect, useState} from 'react';
import {
  CompanyFormFields,
  EMPTY_COMPANY_FORM,
  type CompanyFormData,
} from '../components/auth/CompanyFormFields.js';
import {PageHeader, SectionCard, Skeleton, useToast} from '../components/ui/index.js';
import {apiFetch, ApiClientError} from '../lib/api.js';

interface CompanyApiPayload extends CompanyFormData {
  id: string;
  setupCompleted: boolean;
  updatedAt: string;
}

export function CompanyProfilePage() {
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const companyQuery = useQuery({
    queryKey: ['company-profile'],
    queryFn: () => apiFetch<{company: CompanyApiPayload}>('/api/v1/company'),
  });

  const [form, setForm] = useState<CompanyFormData>(EMPTY_COMPANY_FORM);
  const [originalSensitive, setOriginalSensitive] = useState({
    cnpj: '',
    legalName: '',
    taxRegime: '',
  });
  const [saving, setSaving] = useState(false);
  const [confirmSensitiveOpen, setConfirmSensitiveOpen] = useState(false);
  const [ownerPassword, setOwnerPassword] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    const c = companyQuery.data?.company;
    if (!c) return;
    setForm({
      legalName: c.legalName ?? '',
      tradeName: c.tradeName ?? 'ZiNC Decorações & Festas',
      cnpj: c.cnpj ?? '',
      stateRegistration: c.stateRegistration ?? '',
      municipalRegistration: c.municipalRegistration ?? '',
      taxRegime: c.taxRegime ?? 'SIMPLES_NACIONAL',
      cnae: c.cnae ?? '',
      zipCode: c.zipCode ?? '',
      street: c.street ?? '',
      number: c.number ?? '',
      complement: c.complement ?? '',
      neighborhood: c.neighborhood ?? '',
      city: c.city ?? '',
      state: c.state ?? '',
      phone: c.phone ?? '',
      whatsapp: c.whatsapp ?? '',
      email: c.email ?? '',
      website: c.website ?? '',
      instagram: c.instagram ?? '',
      logoDataUrl: c.logoDataUrl ?? null,
      legalRepName: c.legalRepName ?? '',
      legalRepCpf: c.legalRepCpf ?? '',
      legalRepRole: c.legalRepRole ?? '',
      openingHours: c.openingHours ?? '',
      pixKeyType: c.pixKeyType ?? 'CNPJ',
      pixKey: c.pixKey ?? '',
      pixReceiverName: c.pixReceiverName ?? '',
      pixCity: c.pixCity ?? '',
      bankDetails: c.bankDetails ?? '',
      receiptFooterText: c.receiptFooterText ?? '',
      rentalContractDefaultText: c.rentalContractDefaultText ?? '',
      orderContractDefaultText: c.orderContractDefaultText ?? '',
    });
    setOriginalSensitive({
      cnpj: c.cnpj ?? '',
      legalName: c.legalName ?? '',
      taxRegime: c.taxRegime ?? '',
    });
  }, [companyQuery.data]);

  const sensitiveChanged =
    Boolean(originalSensitive.cnpj) &&
    (form.cnpj.replace(/\D/g, '') !== originalSensitive.cnpj.replace(/\D/g, '') ||
      form.legalName.trim() !== originalSensitive.legalName.trim() ||
      form.taxRegime !== originalSensitive.taxRegime);

  const submitUpdate = async (confirmationPwd?: string) => {
    setSaveError(null);
    setSaving(true);
    try {
      await apiFetch('/api/v1/company', {
        method: 'PUT',
        body: {
          ...form,
          ...(confirmationPwd ? {ownerConfirmationPassword: confirmationPwd} : {}),
        },
      });
      await queryClient.invalidateQueries({queryKey: ['company-profile']});
      await queryClient.invalidateQueries({queryKey: ['server-health']});
      setConfirmSensitiveOpen(false);
      setOwnerPassword('');
      showToast({
        title: 'Dados da empresa salvos',
        description: sensitiveChanged
          ? 'Alterações fiscais registradas na auditoria com confirmação.'
          : 'Cadastro da ZiNC Decorações & Festas atualizado.',
        tone: 'success',
      });
    } catch (err) {
      setSaveError(
        err instanceof ApiClientError ? err.message : 'Não foi possível salvar os dados da empresa.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    if (sensitiveChanged) {
      setConfirmSensitiveOpen(true);
      return;
    }
    void submitUpdate();
  };

  if (companyQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (companyQuery.isError) {
    return (
      <SectionCard title="Acesso ao cadastro da empresa">
        <p className="text-sm text-rose-600">
          {companyQuery.error instanceof ApiClientError
            ? companyQuery.error.message
            : 'Você não possui permissão para visualizar ou editar os dados desta empresa.'}
        </p>
      </SectionCard>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        kicker="Administração · Empresa exclusiva desta instalação"
        title="Dados da ZiNC Decorações & Festas"
        subtitle="Cadastro oficial usado em recibos, contratos de locação, encomendas e chave Pix. Mudanças em CNPJ, Razão Social ou Regime Tributário exigem confirmação e auditoria."
      />

      <form onSubmit={handleFormSubmit} className="space-y-4">
        <SectionCard
          title="Cadastro Completo da Loja"
          description="Preencha ou atualize livremente. Funciona mesmo sem internet."
          action={
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Salvando...' : 'Salvar alterações'}
            </button>
          }
        >
          {saveError && (
            <div className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              {saveError}
            </div>
          )}

          <CompanyFormFields value={form} onChange={setForm} />
        </SectionCard>
      </form>

      {confirmSensitiveOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar alteração fiscal sensível"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setConfirmSensitiveOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Confirmar alteração sensível
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  Você alterou o CNPJ, a Razão Social ou o Regime Tributário da empresa. Digite sua
                  senha para confirmar e registrar na auditoria.
                </p>
              </div>
            </div>

            <input
              type="password"
              value={ownerPassword}
              onChange={(e) => setOwnerPassword(e.target.value)}
              placeholder="Sua senha de acesso"
              className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />

            {saveError && <p className="text-xs font-medium text-rose-600">{saveError}</p>}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmSensitiveOpen(false)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving || !ownerPassword}
                onClick={() => void submitUpdate(ownerPassword)}
                className="min-h-[40px] rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Confirmando...' : 'Confirmar e salvar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
