import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  EMPLOYMENT_TYPE_LABELS,
  formatBpsPercent,
  formatBRL,
  isValidCPF,
  parseBRLToCents,
  parsePercentToBps,
  STAFF_ROLE_LABELS,
  stripDocument,
  type EmploymentType,
  type StaffRoleType,
} from '@zinc/shared';
import {
  Award,
  Briefcase,
  Edit3,
  Eye,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {AttachmentsPanel} from '../components/people/AttachmentsPanel.js';
import {
  DataTable,
  FormField,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  useToast,
  type DataTableColumn,
} from '../components/ui/index.js';
import {useAuth} from '../context/AuthContext.js';
import {apiFetch, ApiClientError} from '../lib/api.js';

interface StaffRow {
  id: string;
  name: string;
  cpf: string | null;
  phone: string | null;
  email: string | null;
  jobTitle: string | null;
  staffRole: StaffRoleType | null;
  employmentType: EmploymentType | null;
  dailyRateCents: number;
  availabilitySummary: string | null;
  isSeller: boolean;
  commissionSaleBps: number;
  commissionRentalBps: number;
  commissionOrderBps: number;
  notes: string | null;
  active: boolean;
  userAccount?: {id: string; email: string; active: boolean; roleId: string} | null;
}

const inputCls =
  'min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

function createEmptyStaffForm() {
  return {
    id: '',
    name: '',
    cpf: '',
    phone: '',
    email: '',
    jobTitle: '',
    staffRole: 'MONTADOR_PAINEL_ARCO' as StaffRoleType,
    employmentType: 'DIARISTA' as EmploymentType,
    dailyRateText: '180,00',
    availabilitySummary: 'Sex, Sáb e Dom · Disponível para montagem externa',
    isSeller: false,
    commissionSalePct: '3,00',
    commissionRentalPct: '5,00',
    commissionOrderPct: '4,00',
    notes: '',
  };
}

export function StaffAndSellersPage() {
  const {hasPermission} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const canEdit = hasPermission('staff:edit') || hasPermission('admin:employees');

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [onlySellers, setOnlySellers] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(createEmptyStaffForm);
  const [saving, setSaving] = useState(false);
  const [detailStaff, setDetailStaff] = useState<StaffRow | null>(null);
  const [confirmDeactivateId, setConfirmDeactivateId] = useState<string | null>(null);

  const staffQuery = useQuery({
    queryKey: ['staff-employees'],
    queryFn: () => apiFetch<{employees: StaffRow[]}>('/api/v1/employees'),
  });

  const allStaff = staffQuery.data?.employees ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allStaff.filter((s) => {
      if (roleFilter !== 'ALL' && s.staffRole !== roleFilter) return false;
      if (onlySellers && !s.isSeller) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.cpf ?? '').toLowerCase().includes(q) ||
        (s.jobTitle ?? '').toLowerCase().includes(q) ||
        (s.availabilitySummary ?? '').toLowerCase().includes(q)
      );
    });
  }, [allStaff, search, roleFilter, onlySellers]);

  const stats = useMemo(() => {
    const active = allStaff.filter((s) => s.active);
    const montadores = active.filter(
      (s) =>
        s.staffRole === 'DECORADOR' ||
        s.staffRole === 'MONTADOR_PAINEL_ARCO' ||
        s.staffRole === 'MOTORISTA_ENTREGADOR',
    );
    const sellers = active.filter((s) => s.isSeller);
    const withLogin = active.filter((s) => Boolean(s.userAccount));
    return {
      total: active.length,
      montadores: montadores.length,
      sellers: sellers.length,
      withLogin: withLogin.length,
    };
  }, [allStaff]);

  const handleSave = async () => {
    if (form.name.trim().length < 2) {
      showToast({
        title: 'Nome obrigatório',
        description: 'Informe o nome completo do colaborador (mínimo 2 caracteres).',
        tone: 'error',
      });
      return;
    }

    if (form.cpf.trim() && !isValidCPF(stripDocument(form.cpf))) {
      showToast({
        title: 'CPF inválido',
        description: 'Verifique os dígitos do CPF informado.',
        tone: 'error',
      });
      return;
    }

    let dailyRateCents = 0;
    if (form.dailyRateText.trim()) {
      try {
        dailyRateCents = Math.max(0, parseBRLToCents(form.dailyRateText));
      } catch {
        showToast({
          title: 'Valor da diária inválido',
          description: 'Informe um valor em reais válido (ex.: 180,00).',
          tone: 'error',
        });
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        cpf: form.cpf.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        jobTitle: form.jobTitle.trim() || STAFF_ROLE_LABELS[form.staffRole],
        staffRole: form.staffRole,
        employmentType: form.employmentType,
        dailyRateCents,
        availabilitySummary: form.availabilitySummary.trim() || null,
        isSeller: form.isSeller,
        commissionSaleBps: form.isSeller ? parsePercentToBps(form.commissionSalePct) : 0,
        commissionRentalBps: form.isSeller ? parsePercentToBps(form.commissionRentalPct) : 0,
        commissionOrderBps: form.isSeller ? parsePercentToBps(form.commissionOrderPct) : 0,
        notes: form.notes.trim() || null,
      };

      if (form.id) {
        await apiFetch(`/api/v1/employees/${form.id}`, {method: 'PUT', body: payload});
      } else {
        await apiFetch('/api/v1/employees', {method: 'POST', body: payload});
      }

      await queryClient.invalidateQueries({queryKey: ['staff-employees']});
      await queryClient.invalidateQueries({queryKey: ['admin-employees']});
      setFormOpen(false);
      showToast({
        title: form.id ? 'Membro da equipe atualizado!' : 'Membro da equipe cadastrado!',
        description: form.name.trim(),
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Erro ao salvar cadastro',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async (s: StaffRow) => {
    try {
      await apiFetch(`/api/v1/employees/${s.id}`, {method: 'DELETE'});
      setConfirmDeactivateId(null);
      if (detailStaff?.id === s.id) setDetailStaff(null);
      await queryClient.invalidateQueries({queryKey: ['staff-employees']});
      await queryClient.invalidateQueries({queryKey: ['admin-employees']});
      showToast({title: 'Cadastro inativado', description: s.name, tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Erro ao inativar',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    }
  };

  const columns: DataTableColumn<StaffRow>[] = [
    {
      key: 'name',
      header: 'Profissional',
      accessor: (row) => row.name,
      render: (row) => (
        <div>
          <p className="font-bold text-slate-900 dark:text-white">{row.name}</p>
          <p className="text-xs text-slate-500">
            {row.staffRole
              ? STAFF_ROLE_LABELS[row.staffRole] ?? row.staffRole
              : row.jobTitle || 'Equipe ZiNC'}
          </p>
        </div>
      ),
    },
    {
      key: 'employment',
      header: 'Vínculo e Diária',
      accessor: (row) => row.dailyRateCents ?? 0,
      render: (row) => (
        <div className="text-xs">
          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            {row.employmentType
              ? EMPLOYMENT_TYPE_LABELS[row.employmentType] ?? row.employmentType
              : 'CLT'}
          </span>
          <p className="mt-1 font-semibold text-slate-800 dark:text-slate-200">
            Diária: {formatBRL(row.dailyRateCents ?? 0)}
          </p>
        </div>
      ),
    },
    {
      key: 'commissions',
      header: 'Vendedor e Comissões',
      accessor: (row) => (row.isSeller ? 1 : 0),
      render: (row) =>
        row.isSeller ? (
          <div className="space-y-0.5 text-[11px]">
            <StatusBadge label="Vendedor ativo" tone="success" />
            <p className="text-slate-600 dark:text-slate-300">
              Venda: <strong>{formatBpsPercent(row.commissionSaleBps ?? 0)}</strong> · Locação:{' '}
              <strong>{formatBpsPercent(row.commissionRentalBps ?? 0)}</strong> · Encomenda:{' '}
              <strong>{formatBpsPercent(row.commissionOrderBps ?? 0)}</strong>
            </p>
          </div>
        ) : (
          <span className="text-xs text-slate-400">Não comissionado</span>
        ),
    },
    {
      key: 'access',
      header: 'Acesso ao ERP',
      accessor: (row) => (row.userAccount ? row.userAccount.email : 'Sem login'),
      render: (row) =>
        row.userAccount ? (
          <div className="text-xs">
            <StatusBadge
              label="Login vinculado"
              tone={row.userAccount.active ? 'info' : 'neutral'}
            />
            <p className="mt-0.5 text-[11px] text-slate-500">{row.userAccount.email}</p>
          </div>
        ) : (
          <span className="text-xs text-slate-500">Sem login (apenas equipe)</span>
        ),
    },
    {
      key: 'actions',
      header: 'Ações',
      sortable: false,
      render: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDetailStaff(row)}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5" />
            Documentos
          </button>
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => {
                  setForm({
                    id: row.id,
                    name: row.name,
                    cpf: row.cpf ?? '',
                    phone: row.phone ?? '',
                    email: row.email ?? '',
                    jobTitle: row.jobTitle ?? '',
                    staffRole: (row.staffRole ?? 'ATENDENTE') as StaffRoleType,
                    employmentType: (row.employmentType ?? 'CLT') as EmploymentType,
                    dailyRateText: ((row.dailyRateCents ?? 0) / 100).toFixed(2).replace('.', ','),
                    availabilitySummary: row.availabilitySummary ?? '',
                    isSeller: Boolean(row.isSeller),
                    commissionSalePct: ((row.commissionSaleBps ?? 0) / 100).toFixed(2).replace('.', ','),
                    commissionRentalPct: ((row.commissionRentalBps ?? 0) / 100).toFixed(2).replace('.', ','),
                    commissionOrderPct: ((row.commissionOrderBps ?? 0) / 100).toFixed(2).replace('.', ','),
                    notes: row.notes ?? '',
                  });
                  setFormOpen(true);
                }}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Editar
              </button>
              {row.active && (
                confirmDeactivateId === row.id ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleDeactivate(row)}
                      className="inline-flex min-h-[34px] items-center rounded-lg bg-rose-600 px-2.5 text-xs font-bold text-white hover:bg-rose-700 cursor-pointer"
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeactivateId(null)}
                      className="inline-flex min-h-[34px] items-center rounded-lg border border-slate-200 px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      Não
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeactivateId(row.id)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 cursor-pointer"
                    title="Inativar colaborador"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )
              )}
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="w-full min-w-0 space-y-4">
      <PageHeader
        kicker="Clientes e Comercial"
        title="Equipe, Montadores e Comissões de Vendedores"
        subtitle="Decoradores, montadores de painel/arco, motoristas, conferentes, diárias (CLT/MEI/Diarista), comissões diferenciadas por operação e vínculo opcional com login."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/admin/usuarios')}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4 text-violet-600" />
              Gerenciar logins e perfis
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setForm(createEmptyStaffForm());
                  setFormOpen(true);
                }}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Novo membro / vendedor
              </button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Equipe ativa"
          value={String(stats.total)}
          icon={Users}
          tone="violet"
        />
        <StatCard
          label="Decoradores / Montadores / Motoristas"
          value={String(stats.montadores)}
          icon={Briefcase}
          tone="rose"
        />
        <StatCard
          label="Vendedores comissionados"
          value={String(stats.sellers)}
          icon={Award}
          tone="emerald"
        />
        <StatCard
          label="Com acesso ao ERP"
          value={String(stats.withLogin)}
          hint="Demais seguem apenas na escala e folha"
          icon={ShieldCheck}
          tone="neutral"
        />
      </div>

      <SectionCard
        title="Membros da Equipe e Regras de Comissão"
        description="Percentuais distintos por venda de produto, locação de acervo e encomenda sob medida."
      >
        <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-[1.5fr_1fr_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nome, CPF, disponibilidade..."
              className={`${inputCls} pl-9`}
            />
          </div>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className={inputCls}
          >
            <option value="ALL">Todas as funções</option>
            {(Object.keys(STAFF_ROLE_LABELS) as StaffRoleType[]).map((key) => (
              <option key={key} value={key}>
                {STAFF_ROLE_LABELS[key]}
              </option>
            ))}
          </select>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={onlySellers}
              onChange={(e) => setOnlySellers(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-violet-600"
            />
            Somente vendedores comissionados
          </label>
        </div>

        <DataTable
          columns={columns}
          data={filtered}
          rowKey={(r) => r.id}
          emptyTitle="Nenhum membro encontrado"
          emptyDescription="Nenhum profissional cadastrado com os filtros atuais."
          exportFileName="zinc-equipe-comissoes.csv"
        />
      </SectionCard>

      {formOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {form.id ? 'Editar Membro / Vendedor' : 'Novo Membro da Equipe / Vendedor'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <FormField label="Nome completo" required className="md:col-span-2">
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({...form, name: e.target.value})}
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Função principal">
                  <select
                    value={form.staffRole}
                    onChange={(e) => setForm({...form, staffRole: e.target.value as StaffRoleType})}
                    className={inputCls}
                  >
                    {(Object.keys(STAFF_ROLE_LABELS) as StaffRoleType[]).map((k) => (
                      <option key={k} value={k}>
                        {STAFF_ROLE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField label="Vínculo de trabalho">
                  <select
                    value={form.employmentType}
                    onChange={(e) =>
                      setForm({...form, employmentType: e.target.value as EmploymentType})
                    }
                    className={inputCls}
                  >
                    {(Object.keys(EMPLOYMENT_TYPE_LABELS) as EmploymentType[]).map((k) => (
                      <option key={k} value={k}>
                        {EMPLOYMENT_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField label="CPF">
                  <input
                    type="text"
                    value={form.cpf}
                    onChange={(e) => setForm({...form, cpf: e.target.value})}
                    className={`${inputCls} font-mono`}
                  />
                </FormField>

                <FormField label="Valor da diária (R$)">
                  <input
                    type="text"
                    value={form.dailyRateText}
                    onChange={(e) => setForm({...form, dailyRateText: e.target.value})}
                    className={`${inputCls} font-mono`}
                  />
                </FormField>

                <FormField label="Telefone / WhatsApp">
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm({...form, phone: e.target.value})}
                    className={inputCls}
                  />
                </FormField>

                <FormField label="E-mail">
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({...form, email: e.target.value})}
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Disponibilidade e horários" className="md:col-span-2">
                  <input
                    type="text"
                    value={form.availabilitySummary}
                    onChange={(e) => setForm({...form, availabilitySummary: e.target.value})}
                    placeholder="Ex.: Sextas, Sábados e Domingos · Manhã e Tarde"
                    className={inputCls}
                  />
                </FormField>
              </div>

              {/* Comissões diferenciadas */}
              <div className="space-y-4 rounded-2xl border border-violet-200 bg-violet-50/40 p-4 dark:border-violet-900 dark:bg-violet-950/20">
                <label className="flex cursor-pointer items-center gap-2.5 text-sm font-bold text-slate-900 dark:text-white">
                  <input
                    type="checkbox"
                    checked={form.isSeller}
                    onChange={(e) => setForm({...form, isSeller: e.target.checked})}
                    className="h-4 w-4 rounded border-slate-300 text-violet-600"
                  />
                  Habilitar este colaborador como Vendedor(a) com comissão diferenciada
                </label>

                {form.isSeller && (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <FormField label="Comissão — Venda de Produto (%)">
                      <input
                        type="text"
                        value={form.commissionSalePct}
                        onChange={(e) => setForm({...form, commissionSalePct: e.target.value})}
                        placeholder="Ex.: 3,00"
                        className={`${inputCls} font-mono`}
                      />
                    </FormField>
                    <FormField label="Comissão — Locação de Acervo (%)">
                      <input
                        type="text"
                        value={form.commissionRentalPct}
                        onChange={(e) => setForm({...form, commissionRentalPct: e.target.value})}
                        placeholder="Ex.: 5,00"
                        className={`${inputCls} font-mono`}
                      />
                    </FormField>
                    <FormField label="Comissão — Encomenda sob Medida (%)">
                      <input
                        type="text"
                        value={form.commissionOrderPct}
                        onChange={(e) => setForm({...form, commissionOrderPct: e.target.value})}
                        placeholder="Ex.: 4,00"
                        className={`${inputCls} font-mono`}
                      />
                    </FormField>
                  </div>
                )}
              </div>

              <FormField label="Observações">
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({...form, notes: e.target.value})}
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="min-h-[42px] rounded-xl bg-violet-600 px-6 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Salvando...' : 'Salvar cadastro'}
              </button>
            </div>
          </div>
        </div>
      )}

      {detailStaff && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {detailStaff.name}
                </h2>
                <p className="text-xs text-slate-500">
                  {detailStaff.staffRole ? STAFF_ROLE_LABELS[detailStaff.staffRole] : '-'} ·{' '}
                  {detailStaff.availabilitySummary || 'Disponibilidade não informada'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailStaff(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              <AttachmentsPanel
                entityType="EMPLOYEE"
                entityId={detailStaff.id}
                canEdit={canEdit}
                defaultCategory="DOCUMENT"
                title="Documentos, CNH, Contratos MEI e Comprovantes do Colaborador"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
