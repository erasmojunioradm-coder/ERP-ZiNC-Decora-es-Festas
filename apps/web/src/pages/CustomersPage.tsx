import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  CUSTOMER_ADDRESS_TYPE_LABELS,
  CUSTOMER_ORIGIN_OPTIONS,
  CUSTOMER_STATUS_META,
  CUSTOM_ORDER_STAGE_META,
  CUSTOM_ORDER_TYPE_LABELS,
  formatBRL,
  formatDateTimeBR,
  isValidCNPJ,
  isValidCPF,
  parseBRLToCents,
  stripDocument,
  type CustomerAddressType,
  type CustomerStatus,
  type CustomOrderStage,
  type CustomOrderType,
  type PersonType,
} from '@zinc/shared';
import {
  AlertTriangle,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  History,
  MapPin,
  Paperclip,
  Phone,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {AttachmentsPanel} from '../components/people/AttachmentsPanel.js';
import {ImportWizardModal} from '../components/people/ImportWizardModal.js';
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
import {apiFetch, ApiClientError, fetchAuthenticatedBlob} from '../lib/api.js';

interface CustomerEmailRow {
  id?: string;
  email: string;
  label: string;
  isPrimary: boolean;
}

interface CustomerPhoneRow {
  id?: string;
  phone: string;
  label: string;
  isWhatsapp: boolean;
  isPrimary: boolean;
}

interface CustomerAddressRow {
  id?: string;
  addressType: CustomerAddressType;
  zipCode: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  referencePoint: string;
  isPrimary: boolean;
}

interface CustomerRow {
  id: string;
  personType: PersonType;
  name: string;
  tradeName: string | null;
  document: string | null;
  rgIe: string | null;
  birthDate: string | null;
  origin: string | null;
  tags: string[];
  creditLimitCents: number;
  creditBalanceCents?: number;
  status: CustomerStatus;
  notes: string | null;
  active: boolean;
  emails: CustomerEmailRow[];
  phones: CustomerPhoneRow[];
  addresses: CustomerAddressRow[];
  attachmentCount: number;
  createdAt: string;
  updatedAt: string;
}

interface CustomerHistoryResponse {
  customerId: string;
  creditBalanceCents?: number;
  summary: {
    totalSpentCents: number;
    pendingCents: number;
    quotesCount: number;
    contractsCount: number;
    posSalesCount: number;
    rentalsActiveCount: number;
    rentalsCompletedCount: number;
    customOrdersCount: number;
    paymentsCount: number;
    attachmentsCount: number;
  };
  posSales?: Array<{
    id: string;
    code: string;
    kind: string;
    status: string;
    totalCents: number;
    itemsCount: number;
    createdAt: string;
  }>;
  quotes?: Array<{
    id: string;
    code: string;
    status: string;
    pickupDate: string;
    returnDate: string;
    totalCents: number;
  }>;
  contracts?: Array<{
    id: string;
    code: string;
    contractType: string;
    status: string;
    pickupDate: string | null;
    returnDate: string | null;
    totalCents: number;
    signedAt: string | null;
  }>;
  rentals?: Array<{
    id: string;
    code: string;
    status: string;
    pickupDate: string;
    returnDate: string;
    totalCents: number;
    unitsCount: number;
  }>;
  customOrders?: Array<{
    id: string;
    code: string;
    orderType: string;
    stage: string;
    title: string;
    dueDate: string;
    dueTime: string;
    totalCents: number;
    signalPaidCents: number;
    remainingCents: number;
  }>;
  auditEvents: Array<{
    id: string;
    action: string;
    summary: string;
    actorName: string | null;
    createdAt: string;
  }>;
}

interface DuplicateMatch {
  id: string;
  name: string;
  document: string | null;
  status: CustomerStatus;
  phones: string[];
  matchedByDocument: boolean;
  matchedByPhone: boolean;
}

interface CustomerFormState {
  id: string;
  personType: PersonType;
  name: string;
  tradeName: string;
  document: string;
  rgIe: string;
  birthDate: string;
  origin: string;
  tagsInput: string;
  creditLimitText: string;
  status: CustomerStatus;
  notes: string;
  emails: CustomerEmailRow[];
  phones: CustomerPhoneRow[];
  addresses: CustomerAddressRow[];
}

const inputCls =
  'min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

function createEmptyCustomerForm(): CustomerFormState {
  return {
    id: '',
    personType: 'PF',
    name: '',
    tradeName: '',
    document: '',
    rgIe: '',
    birthDate: '',
    origin: 'Instagram',
    tagsInput: '',
    creditLimitText: '0,00',
    status: 'ACTIVE',
    notes: '',
    emails: [{email: '', label: 'Principal', isPrimary: true}],
    phones: [{phone: '', label: 'Celular', isWhatsapp: true, isPrimary: true}],
    addresses: [
      {
        addressType: 'ENTREGA_MONTAGEM',
        zipCode: '',
        street: '',
        number: '',
        complement: '',
        neighborhood: '',
        city: '',
        state: '',
        referencePoint: '',
        isPrimary: true,
      },
    ],
  };
}

export function CustomersPage() {
  const {hasPermission} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const canCreate = hasPermission('customers:create');
  const canEdit = hasPermission('customers:edit');
  const canDelete = hasPermission('customers:delete');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [originFilter, setOriginFilter] = useState('ALL');
  const [includeInactive, setIncludeInactive] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<CustomerFormState>(createEmptyCustomerForm);
  const [saving, setSaving] = useState(false);
  const [duplicateAlert, setDuplicateAlert] = useState<DuplicateMatch[]>([]);
  const [cepNoticeByIndex, setCepNoticeByIndex] = useState<Record<number, string>>({});

  const [detailCustomer, setDetailCustomer] = useState<CustomerRow | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'history' | 'attachments'>('overview');
  const [importOpen, setImportOpen] = useState(false);
  const [confirmDeactivateId, setConfirmDeactivateId] = useState<string | null>(null);

  const customersQuery = useQuery({
    queryKey: ['customers', search, statusFilter, typeFilter, originFilter, includeInactive],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (typeFilter !== 'ALL') qs.set('personType', typeFilter);
      if (originFilter !== 'ALL') qs.set('origin', originFilter);
      if (includeInactive) qs.set('includeInactive', 'true');
      return apiFetch<{customers: CustomerRow[]}>(`/api/v1/customers?${qs.toString()}`);
    },
  });

  const historyQuery = useQuery({
    queryKey: ['customer-history', detailCustomer?.id],
    enabled: Boolean(detailCustomer?.id && detailTab === 'history'),
    queryFn: () =>
      apiFetch<CustomerHistoryResponse>(`/api/v1/customers/${detailCustomer!.id}/history`),
  });

  const customers = customersQuery.data?.customers ?? [];

  // Checagem preventiva de duplicidade nesta empresa ao digitar CPF/CNPJ ou telefone
  useEffect(() => {
    if (!formOpen) return;
    const docDigits = stripDocument(form.document);
    const phoneDigits = form.phones
      .map((p) => stripDocument(p.phone))
      .filter((d) => d.length >= 8);

    if (docDigits.length < 11 && phoneDigits.length === 0) {
      setDuplicateAlert([]);
      return;
    }

    const timer = setTimeout(() => {
      const qs = new URLSearchParams();
      if (docDigits.length >= 11) qs.set('document', docDigits);
      if (phoneDigits.length > 0) qs.set('phones', phoneDigits.join(','));
      if (form.id) qs.set('excludeId', form.id);
      void apiFetch<{hasDuplicate: boolean; duplicates: DuplicateMatch[]}>(
        `/api/v1/customers/check-duplicate?${qs.toString()}`,
      )
        .then((res) => setDuplicateAlert(res.duplicates ?? []))
        .catch(() => setDuplicateAlert([]));
    }, 300);

    return () => clearTimeout(timer);
  }, [formOpen, form.document, form.phones, form.id]);

  const stats = useMemo(() => {
    const activeCount = customers.filter((c) => c.status === 'ACTIVE').length;
    const restrictedCount = customers.filter(
      (c) => c.status === 'BLOCKED_DEFAULT' || c.status === 'RESTRICTED_DAMAGE',
    ).length;
    const whatsappCount = customers.filter((c) => (c.phones ?? []).some((p) => p.isWhatsapp)).length;
    const totalCredit = customers.reduce((sum, c) => sum + (c.creditLimitCents ?? 0), 0);
    return {activeCount, restrictedCount, whatsappCount, totalCredit};
  }, [customers]);

  const openCreateModal = () => {
    setForm(createEmptyCustomerForm());
    setDuplicateAlert([]);
    setCepNoticeByIndex({});
    setFormOpen(true);
  };

  const openEditModal = (c: CustomerRow) => {
    const cEmails = c.emails ?? [];
    const cPhones = c.phones ?? [];
    const cAddresses = c.addresses ?? [];
    setForm({
      id: c.id,
      personType: c.personType,
      name: c.name,
      tradeName: c.tradeName ?? '',
      document: c.document ?? '',
      rgIe: c.rgIe ?? '',
      birthDate: c.birthDate ?? '',
      origin: c.origin ?? 'Indicação',
      tagsInput: (c.tags ?? []).join(', '),
      creditLimitText: ((c.creditLimitCents ?? 0) / 100).toFixed(2).replace('.', ','),
      status: c.status,
      notes: c.notes ?? '',
      emails:
        cEmails.length > 0
          ? cEmails.map((e) => ({
              email: e.email,
              label: e.label ?? 'Principal',
              isPrimary: e.isPrimary,
            }))
          : [{email: '', label: 'Principal', isPrimary: true}],
      phones:
        cPhones.length > 0
          ? cPhones.map((p) => ({
              phone: p.phone,
              label: p.label ?? 'Celular',
              isWhatsapp: p.isWhatsapp,
              isPrimary: p.isPrimary,
            }))
          : [{phone: '', label: 'Celular', isWhatsapp: true, isPrimary: true}],
      addresses:
        cAddresses.length > 0
          ? cAddresses.map((a) => ({
              addressType: a.addressType,
              zipCode: a.zipCode ?? '',
              street: a.street,
              number: a.number,
              complement: a.complement ?? '',
              neighborhood: a.neighborhood,
              city: a.city,
              state: a.state,
              referencePoint: a.referencePoint ?? '',
              isPrimary: a.isPrimary,
            }))
          : createEmptyCustomerForm().addresses,
    });
    setDuplicateAlert([]);
    setCepNoticeByIndex({});
    setFormOpen(true);
  };

  const lookupCepAtIndex = async (idx: number) => {
    const addr = form.addresses[idx];
    if (!addr) return;
    const digits = addr.zipCode.replace(/\D/g, '');
    if (digits.length !== 8) {
      setCepNoticeByIndex({...cepNoticeByIndex, [idx]: 'Informe os 8 dígitos do CEP ou preencha manualmente.'});
      return;
    }
    setCepNoticeByIndex({...cepNoticeByIndex, [idx]: 'Consultando ViaCEP...'});
    try {
      const resp = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      if (!resp.ok) throw new Error('offline');
      const data = (await resp.json()) as {
        erro?: boolean;
        logradouro?: string;
        bairro?: string;
        localidade?: string;
        uf?: string;
      };
      if (data.erro) {
        setCepNoticeByIndex({...cepNoticeByIndex, [idx]: 'CEP não encontrado. Preencha manualmente.'});
        return;
      }
      const nextAddresses = [...form.addresses];
      nextAddresses[idx] = {
        ...addr,
        street: data.logradouro || addr.street,
        neighborhood: data.bairro || addr.neighborhood,
        city: data.localidade || addr.city,
        state: (data.uf || addr.state).toUpperCase(),
      };
      setForm({...form, addresses: nextAddresses});
      setCepNoticeByIndex({...cepNoticeByIndex, [idx]: 'Endereço preenchido pelo ViaCEP!'});
    } catch {
      setCepNoticeByIndex({
        ...cepNoticeByIndex,
        [idx]: 'Sem internet ou ViaCEP indisponível — preencha os campos manualmente.',
      });
    }
  };

  const handleSave = async (confirmDuplicate = false) => {
    const cleanDoc = stripDocument(form.document);
    if (cleanDoc) {
      const docValid = form.personType === 'PF' ? isValidCPF(cleanDoc) : isValidCNPJ(cleanDoc);
      if (!docValid) {
        showToast({
          title: `${form.personType === 'PF' ? 'CPF' : 'CNPJ'} inválido`,
          description: 'Confira os dígitos verificadores do documento informado.',
          tone: 'error',
        });
        return;
      }
    }

    let creditLimitCents = 0;
    if (form.creditLimitText.trim()) {
      try {
        creditLimitCents = Math.max(0, parseBRLToCents(form.creditLimitText));
      } catch {
        showToast({
          title: 'Limite de crédito inválido',
          description: 'Informe um valor em reais válido (ex.: 1.500,00).',
          tone: 'error',
        });
        return;
      }
    }

    const nonEmptyEmails = form.emails.filter((e) => e.email.trim());
    const hasPrimaryEmail = nonEmptyEmails.some((x) => x.isPrimary);
    const validEmails = nonEmptyEmails.map((e, i) => ({
      email: e.email.trim(),
      label: e.label.trim() || null,
      isPrimary: hasPrimaryEmail ? e.isPrimary : i === 0,
    }));

    const nonEmptyPhones = form.phones.filter((p) => p.phone.trim());
    const hasPrimaryPhone = nonEmptyPhones.some((x) => x.isPrimary);
    const validPhones = nonEmptyPhones.map((p, i) => ({
      phone: p.phone.trim(),
      label: p.label.trim() || null,
      isWhatsapp: p.isWhatsapp,
      isPrimary: hasPrimaryPhone ? p.isPrimary : i === 0,
    }));

    const nonEmptyAddresses = form.addresses.filter(
      (a) => a.street.trim() && a.city.trim() && a.state.trim(),
    );
    const hasPrimaryAddress = nonEmptyAddresses.some((x) => x.isPrimary);
    const validAddresses = nonEmptyAddresses.map((a, i) => ({
      addressType: a.addressType,
      zipCode: a.zipCode.trim() || null,
      street: a.street.trim(),
      number: a.number.trim() || 'S/N',
      complement: a.complement.trim() || null,
      neighborhood: a.neighborhood.trim() || 'Centro',
      city: a.city.trim(),
      state: a.state.trim().slice(0, 2).toUpperCase(),
      referencePoint: a.referencePoint.trim() || null,
      isPrimary: hasPrimaryAddress ? a.isPrimary : i === 0,
    }));

    const tags = form.tagsInput
      .split(/[,;]/)
      .map((t) => t.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      const payload = {
        personType: form.personType,
        name: form.name.trim(),
        tradeName: form.tradeName.trim() || null,
        document: form.document.trim() || null,
        rgIe: form.rgIe.trim() || null,
        birthDate: form.personType === 'PF' ? form.birthDate.trim() || null : null,
        origin: form.origin.trim() || null,
        tags,
        creditLimitCents,
        status: form.status,
        notes: form.notes.trim() || null,
        emails: validEmails,
        phones: validPhones,
        addresses: validAddresses,
        confirmDuplicate,
      };

      if (form.id) {
        await apiFetch(`/api/v1/customers/${form.id}`, {method: 'PUT', body: payload});
      } else {
        await apiFetch('/api/v1/customers', {method: 'POST', body: payload});
      }

      await queryClient.invalidateQueries({queryKey: ['customers']});
      setFormOpen(false);
      showToast({
        title: form.id ? 'Cliente atualizado!' : 'Cliente cadastrado!',
        description: form.name.trim(),
        tone: 'success',
      });
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 409) {
        const matches = (err.details as {duplicateMatches?: DuplicateMatch[]} | undefined)
          ?.duplicateMatches;
        if (matches) setDuplicateAlert(matches);
        showToast({
          title: 'Possível cliente duplicado',
          description: err.message,
          tone: 'error',
        });
      } else {
        showToast({
          title: 'Não foi possível salvar o cliente',
          description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
          tone: 'error',
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async (c: CustomerRow) => {
    try {
      await apiFetch(`/api/v1/customers/${c.id}`, {method: 'DELETE'});
      setConfirmDeactivateId(null);
      await queryClient.invalidateQueries({queryKey: ['customers']});
      if (detailCustomer?.id === c.id) setDetailCustomer(null);
      showToast({
        title: 'Cliente inativado',
        description: `${c.name} foi marcado como inativo.`,
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Não foi possível inativar',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    }
  };

  const handleExportCsv = async () => {
    try {
      const blob = await fetchAuthenticatedBlob('/api/v1/customers/export.csv');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'clientes-zinc-decoracoes.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      showToast({
        title: 'Falha ao exportar CSV',
        description: err instanceof Error ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    }
  };

  const columns: DataTableColumn<CustomerRow>[] = [
    {
      key: 'name',
      header: 'Cliente',
      accessor: (row) => `${row.name} ${row.tradeName ?? ''} ${(row.tags ?? []).join(' ')}`,
      render: (row) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-bold text-slate-900 dark:text-white">{row.name}</span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {row.personType}
            </span>
          </div>
          {row.tradeName && (
            <p className="text-xs text-slate-500 dark:text-slate-400">{row.tradeName}</p>
          )}
          {(row.tags ?? []).length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {(row.tags ?? []).slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className="rounded-md bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:bg-violet-950/50 dark:text-violet-300"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'document',
      header: 'CPF / CNPJ',
      accessor: (row) => row.document ?? '',
      render: (row) => (
        <span className="font-mono text-xs text-slate-700 dark:text-slate-300">
          {row.document || 'Não informado'}
        </span>
      ),
    },
    {
      key: 'contact',
      header: 'Contato / WhatsApp',
      accessor: (row) =>
        `${(row.phones ?? []).map((p) => p.phone).join(' ')} ${(row.emails ?? []).map((e) => e.email).join(' ')}`,
      render: (row) => {
        const phones = row.phones ?? [];
        const emails = row.emails ?? [];
        const phone = phones.find((p) => p.isPrimary) ?? phones[0];
        const email = emails.find((e) => e.isPrimary) ?? emails[0];
        return (
          <div className="text-xs">
            {phone ? (
              <p className="font-medium text-slate-800 dark:text-slate-200">
                {phone.phone}{' '}
                {phone.isWhatsapp && (
                  <span className="ml-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    WhatsApp
                  </span>
                )}
              </p>
            ) : (
              <p className="text-slate-400">Sem telefone</p>
            )}
            {email && <p className="text-slate-500 dark:text-slate-400">{email.email}</p>}
          </div>
        );
      },
    },
    {
      key: 'credit',
      header: 'Limite / Origem',
      accessor: (row) => row.creditLimitCents,
      render: (row) => (
        <div className="text-xs">
          <p className="font-semibold text-slate-800 dark:text-slate-200">
            {formatBRL(row.creditLimitCents)}
          </p>
          {(row.creditBalanceCents ?? 0) > 0 && (
            <p className="font-semibold text-emerald-700 dark:text-emerald-300">
              Vale-Troca: {formatBRL(row.creditBalanceCents ?? 0)}
            </p>
          )}
          <p className="text-slate-500">{row.origin || 'Origem não informada'}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      accessor: (row) => (CUSTOMER_STATUS_META[row.status] ?? CUSTOMER_STATUS_META.ACTIVE).label,
      render: (row) => {
        const meta = CUSTOMER_STATUS_META[row.status] ?? CUSTOMER_STATUS_META.ACTIVE;
        return (
          <div className="flex flex-col items-start gap-1">
            <StatusBadge label={meta.label} tone={meta.tone} />
            {row.attachmentCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                <Paperclip className="h-3 w-3" />
                {row.attachmentCount} anexo(s)
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Ações',
      sortable: false,
      render: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setDetailCustomer(row);
              setDetailTab('overview');
            }}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5" />
            Ficha
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => openEditModal(row)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Editar
            </button>
          )}
          {canDelete && row.active && (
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
                title="Inativar cliente"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="w-full min-w-0 space-y-4">
      <PageHeader
        kicker="Clientes e Comercial"
        title="Clientes (Pessoa Física e Jurídica)"
        subtitle="Cadastro completo de clientes da ZiNC Decorações & Festas com múltiplos contatos WhatsApp, endereços de entrega/montagem, detecção de duplicidade, anexos e histórico."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              Exportar CSV
            </button>
            {canCreate && (
              <>
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-3.5 text-xs font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-300 cursor-pointer"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  Importar (CSV / Excel)
                </button>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Novo cliente
                </button>
              </>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Clientes ativos"
          value={String(stats.activeCount)}
          hint="Liberados para compras e locações"
          icon={Users}
          tone="violet"
        />
        <StatCard
          label="Com WhatsApp"
          value={String(stats.whatsappCount)}
          hint="Contatos prontos para envio de orçamento"
          icon={Phone}
          tone="emerald"
        />
        <StatCard
          label="Bloqueados / Restritos"
          value={String(stats.restrictedCount)}
          hint="Inadimplência ou avarias registradas"
          icon={AlertTriangle}
          tone="amber"
        />
        <StatCard
          label="Crédito total cadastrado"
          value={formatBRL(stats.totalCredit)}
          hint="Soma dos limites individuais"
          icon={History}
          tone="rose"
        />
      </div>

      <SectionCard
        title="Carteira de Clientes"
        description="Busque por nome, CPF/CNPJ, telefone, e-mail ou observação."
      >
        <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-[1.5fr_1fr_1fr_1fr_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar cliente por nome, documento, telefone..."
              className={`${inputCls} pl-9`}
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className={inputCls}
          >
            <option value="ALL">Todos os tipos (PF e PJ)</option>
            <option value="PF">Pessoa Física (PF)</option>
            <option value="PJ">Pessoa Jurídica (PJ)</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={inputCls}
          >
            <option value="ALL">Todos os status</option>
            <option value="ACTIVE">Ativo</option>
            <option value="BLOCKED_DEFAULT">Bloqueado por inadimplência</option>
            <option value="RESTRICTED_DAMAGE">Restrito por avarias</option>
            <option value="INACTIVE">Inativo</option>
          </select>
          <select
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value)}
            className={inputCls}
          >
            <option value="ALL">Todas as origens</option>
            {CUSTOMER_ORIGIN_OPTIONS.map((orig) => (
              <option key={orig} value={orig}>
                {orig}
              </option>
            ))}
          </select>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-violet-600"
            />
            Mostrar inativos
          </label>
        </div>

        <DataTable
          columns={columns}
          data={customers}
          rowKey={(r) => r.id}
          emptyTitle="Nenhum cliente encontrado"
          emptyDescription="Nenhum cliente encontrado com os filtros atuais. Cadastre um cliente ou importe sua planilha!"
          exportFileName="zinc-clientes.csv"
        />
      </SectionCard>

      {/* Modal de Cadastro / Edição de Cliente */}
      {formOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {form.id ? 'Editar Cliente' : 'Novo Cliente — ZiNC Decorações & Festas'}
                </h2>
                <p className="text-xs text-slate-500">
                  Validação automática de CPF/CNPJ e alerta de duplicidade dentro da loja
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-6 overflow-y-auto p-6">
              {duplicateAlert.length > 0 && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                  <div className="flex items-center gap-2 font-bold">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    Atenção: já existe cliente cadastrado nesta empresa com o mesmo documento ou telefone!
                  </div>
                  <ul className="mt-2 space-y-1">
                    {duplicateAlert.map((dup) => (
                      <li key={dup.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <strong>{dup.name}</strong> ({dup.document || 'sem doc.'} ·{' '}
                          {dup.phones.join(', ') || 'sem telefone'})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const found = customers.find((c) => c.id === dup.id);
                            if (found) {
                              setFormOpen(false);
                              setDetailCustomer(found);
                              setDetailTab('overview');
                              return;
                            }
                            void apiFetch<{customer: CustomerRow}>(`/api/v1/customers/${dup.id}`)
                              .then((res) => {
                                setFormOpen(false);
                                setDetailCustomer(res.customer);
                                setDetailTab('overview');
                              })
                              .catch(() => {
                                showToast({
                                  title: 'Não foi possível abrir o cadastro',
                                  tone: 'error',
                                });
                              });
                          }}
                          className="font-bold text-violet-700 underline cursor-pointer"
                        >
                          Ver cadastro existente
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Dados Principais */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <FormField label="Tipo de Pessoa" required>
                  <select
                    value={form.personType}
                    onChange={(e) => setForm({...form, personType: e.target.value as PersonType})}
                    className={inputCls}
                  >
                    <option value="PF">Pessoa Física (PF)</option>
                    <option value="PJ">Pessoa Jurídica (PJ)</option>
                  </select>
                </FormField>

                <FormField
                  label={form.personType === 'PF' ? 'Nome completo' : 'Razão Social'}
                  required
                  className="md:col-span-2"
                >
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({...form, name: e.target.value})}
                    placeholder={
                      form.personType === 'PF' ? 'Ex.: Ana Paula Oliveira' : 'Razão social da empresa'
                    }
                    className={inputCls}
                  />
                </FormField>

                <FormField label={form.personType === 'PF' ? 'Apelido / Como prefere' : 'Nome Fantasia'}>
                  <input
                    type="text"
                    value={form.tradeName}
                    onChange={(e) => setForm({...form, tradeName: e.target.value})}
                    className={inputCls}
                  />
                </FormField>

                <FormField
                  label={form.personType === 'PF' ? 'CPF' : 'CNPJ'}
                  error={
                    stripDocument(form.document).length > 0 &&
                    !(form.personType === 'PF'
                      ? isValidCPF(form.document)
                      : isValidCNPJ(form.document))
                      ? `${form.personType === 'PF' ? 'CPF' : 'CNPJ'} inválido.`
                      : undefined
                  }
                >
                  <input
                    type="text"
                    value={form.document}
                    onChange={(e) => setForm({...form, document: e.target.value})}
                    placeholder={
                      form.personType === 'PF' ? '000.000.000-00' : '00.000.000/0000-00'
                    }
                    className={`${inputCls} font-mono`}
                  />
                </FormField>

                <FormField label={form.personType === 'PF' ? 'RG' : 'Inscrição Estadual'}>
                  <input
                    type="text"
                    value={form.rgIe}
                    onChange={(e) => setForm({...form, rgIe: e.target.value})}
                    className={inputCls}
                  />
                </FormField>

                {form.personType === 'PF' && (
                  <FormField label="Data de nascimento">
                    <input
                      type="date"
                      value={form.birthDate}
                      onChange={(e) => setForm({...form, birthDate: e.target.value})}
                      className={inputCls}
                    />
                  </FormField>
                )}

                <FormField label="Origem do cliente">
                  <select
                    value={form.origin}
                    onChange={(e) => setForm({...form, origin: e.target.value})}
                    className={inputCls}
                  >
                    {CUSTOMER_ORIGIN_OPTIONS.map((orig) => (
                      <option key={orig} value={orig}>
                        {orig}
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField label="Status do cliente">
                  <select
                    value={form.status}
                    onChange={(e) => setForm({...form, status: e.target.value as CustomerStatus})}
                    className={inputCls}
                  >
                    <option value="ACTIVE">Ativo</option>
                    <option value="BLOCKED_DEFAULT">Bloqueado por inadimplência</option>
                    <option value="RESTRICTED_DAMAGE">Restrito por avarias em peças</option>
                  </select>
                </FormField>

                <FormField label="Limite de crédito (R$)">
                  <input
                    type="text"
                    value={form.creditLimitText}
                    onChange={(e) => setForm({...form, creditLimitText: e.target.value})}
                    placeholder="0,00"
                    className={`${inputCls} font-mono`}
                  />
                </FormField>

                <FormField
                  label="Tags (separadas por vírgula)"
                  className="md:col-span-2"
                >
                  <input
                    type="text"
                    value={form.tagsInput}
                    onChange={(e) => setForm({...form, tagsInput: e.target.value})}
                    placeholder="Ex.: VIP, Infantil, Pegue e Monte, Casamento"
                    className={inputCls}
                  />
                </FormField>
              </div>

              {/* Telefones (múltiplos + WhatsApp) */}
              <div className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                    Telefones e WhatsApp
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        phones: [
                          ...form.phones,
                          {phone: '', label: 'Recado', isWhatsapp: false, isPrimary: false},
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 text-xs font-bold text-violet-700 hover:underline cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar telefone
                  </button>
                </div>
                {form.phones.map((ph, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 items-center gap-2 md:grid-cols-[1.3fr_1fr_auto_auto_auto]"
                  >
                    <input
                      type="text"
                      value={ph.phone}
                      onChange={(e) => {
                        const next = [...form.phones];
                        next[idx] = {...ph, phone: e.target.value};
                        setForm({...form, phones: next});
                      }}
                      placeholder="(11) 99999-9999"
                      className={inputCls}
                    />
                    <input
                      type="text"
                      value={ph.label}
                      onChange={(e) => {
                        const next = [...form.phones];
                        next[idx] = {...ph, label: e.target.value};
                        setForm({...form, phones: next});
                      }}
                      placeholder="Celular / Comercial"
                      className={inputCls}
                    />
                    <label className="flex cursor-pointer items-center gap-1.5 px-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      <input
                        type="checkbox"
                        checked={ph.isWhatsapp}
                        onChange={(e) => {
                          const next = [...form.phones];
                          next[idx] = {...ph, isWhatsapp: e.target.checked};
                          setForm({...form, phones: next});
                        }}
                      />
                      WhatsApp
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 px-2 text-xs text-slate-600 dark:text-slate-300">
                      <input
                        type="radio"
                        name="primaryPhone"
                        checked={ph.isPrimary}
                        onChange={() =>
                          setForm({
                            ...form,
                            phones: form.phones.map((p, i) => ({...p, isPrimary: i === idx})),
                          })
                        }
                      />
                      Principal
                    </label>
                    {form.phones.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            phones: form.phones.filter((_, i) => i !== idx),
                          })
                        }
                        className="text-rose-600 hover:text-rose-800 cursor-pointer"
                        aria-label="Remover telefone"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* E-mails */}
              <div className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                    E-mails
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        emails: [...form.emails, {email: '', label: 'Financeiro', isPrimary: false}],
                      })
                    }
                    className="inline-flex items-center gap-1 text-xs font-bold text-violet-700 hover:underline cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar e-mail
                  </button>
                </div>
                {form.emails.map((em, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 items-center gap-2 md:grid-cols-[1.5fr_1fr_auto_auto]"
                  >
                    <input
                      type="email"
                      value={em.email}
                      onChange={(e) => {
                        const next = [...form.emails];
                        next[idx] = {...em, email: e.target.value};
                        setForm({...form, emails: next});
                      }}
                      placeholder="cliente@exemplo.com"
                      className={inputCls}
                    />
                    <input
                      type="text"
                      value={em.label}
                      onChange={(e) => {
                        const next = [...form.emails];
                        next[idx] = {...em, label: e.target.value};
                        setForm({...form, emails: next});
                      }}
                      placeholder="Principal / Nota Fiscal"
                      className={inputCls}
                    />
                    <label className="flex cursor-pointer items-center gap-1.5 px-2 text-xs text-slate-600 dark:text-slate-300">
                      <input
                        type="radio"
                        name="primaryEmail"
                        checked={em.isPrimary}
                        onChange={() =>
                          setForm({
                            ...form,
                            emails: form.emails.map((item, i) => ({
                              ...item,
                              isPrimary: i === idx,
                            })),
                          })
                        }
                      />
                      Principal
                    </label>
                    {form.emails.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            emails: form.emails.filter((_, i) => i !== idx),
                          })
                        }
                        className="text-rose-600 hover:text-rose-800 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* Endereços múltiplos (Cobrança, Entrega / Montagem) */}
              <div className="space-y-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                    Endereços (Entrega / Montagem de decoração, Cobrança)
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        addresses: [
                          ...form.addresses,
                          {
                            addressType: 'COBRANCA',
                            zipCode: '',
                            street: '',
                            number: '',
                            complement: '',
                            neighborhood: '',
                            city: '',
                            state: '',
                            referencePoint: '',
                            isPrimary: false,
                          },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 text-xs font-bold text-violet-700 hover:underline cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar endereço
                  </button>
                </div>

                {form.addresses.map((addr, idx) => (
                  <div
                    key={idx}
                    className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 dark:border-slate-800 dark:bg-slate-950/50"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-violet-600" />
                        <select
                          value={addr.addressType}
                          onChange={(e) => {
                            const next = [...form.addresses];
                            next[idx] = {
                              ...addr,
                              addressType: e.target.value as CustomerAddressType,
                            };
                            setForm({...form, addresses: next});
                          }}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold dark:border-slate-700 dark:bg-slate-900"
                        >
                          {(Object.keys(CUSTOMER_ADDRESS_TYPE_LABELS) as CustomerAddressType[]).map(
                            (k) => (
                              <option key={k} value={k}>
                                {CUSTOMER_ADDRESS_TYPE_LABELS[k]}
                              </option>
                            ),
                          )}
                        </select>
                        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                          <input
                            type="radio"
                            name="primaryAddress"
                            checked={addr.isPrimary}
                            onChange={() =>
                              setForm({
                                ...form,
                                addresses: form.addresses.map((item, i) => ({
                                  ...item,
                                  isPrimary: i === idx,
                                })),
                              })
                            }
                          />
                          Principal
                        </label>
                      </div>
                      {form.addresses.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setForm({
                              ...form,
                              addresses: form.addresses.filter((_, i) => i !== idx),
                            })
                          }
                          className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                        >
                          Remover endereço
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
                      <div className="md:col-span-2">
                        <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                          CEP (ViaCEP + manual offline)
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={addr.zipCode}
                            onChange={(e) => {
                              const next = [...form.addresses];
                              next[idx] = {...addr, zipCode: e.target.value};
                              setForm({...form, addresses: next});
                            }}
                            placeholder="00000-000"
                            className={`${inputCls} font-mono`}
                          />
                          <button
                            type="button"
                            onClick={() => void lookupCepAtIndex(idx)}
                            className="shrink-0 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                          >
                            Buscar
                          </button>
                        </div>
                        {cepNoticeByIndex[idx] && (
                          <p className="mt-1 text-[11px] text-violet-700 dark:text-violet-300">
                            {cepNoticeByIndex[idx]}
                          </p>
                        )}
                      </div>

                      <div className="md:col-span-3">
                        <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Logradouro / Rua
                        </label>
                        <input
                          type="text"
                          value={addr.street}
                          onChange={(e) => {
                            const next = [...form.addresses];
                            next[idx] = {...addr, street: e.target.value};
                            setForm({...form, addresses: next});
                          }}
                          className={inputCls}
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Número
                        </label>
                        <input
                          type="text"
                          value={addr.number}
                          onChange={(e) => {
                            const next = [...form.addresses];
                            next[idx] = {...addr, number: e.target.value};
                            setForm({...form, addresses: next});
                          }}
                          className={inputCls}
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Bairro
                        </label>
                        <input
                          type="text"
                          value={addr.neighborhood}
                          onChange={(e) => {
                            const next = [...form.addresses];
                            next[idx] = {...addr, neighborhood: e.target.value};
                            setForm({...form, addresses: next});
                          }}
                          className={inputCls}
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Cidade
                        </label>
                        <input
                          type="text"
                          value={addr.city}
                          onChange={(e) => {
                            const next = [...form.addresses];
                            next[idx] = {...addr, city: e.target.value};
                            setForm({...form, addresses: next});
                          }}
                          className={inputCls}
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                          UF
                        </label>
                        <input
                          type="text"
                          maxLength={2}
                          value={addr.state}
                          onChange={(e) => {
                            const next = [...form.addresses];
                            next[idx] = {...addr, state: e.target.value.toUpperCase()};
                            setForm({...form, addresses: next});
                          }}
                          className={`${inputCls} uppercase`}
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Complemento
                        </label>
                        <input
                          type="text"
                          value={addr.complement}
                          onChange={(e) => {
                            const next = [...form.addresses];
                            next[idx] = {...addr, complement: e.target.value};
                            setForm({...form, addresses: next});
                          }}
                          className={inputCls}
                        />
                      </div>

                      <div className="md:col-span-6">
                        <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Ponto de referência / Instruções de acesso para montagem
                        </label>
                        <input
                          type="text"
                          value={addr.referencePoint}
                          onChange={(e) => {
                            const next = [...form.addresses];
                            next[idx] = {...addr, referencePoint: e.target.value};
                            setForm({...form, addresses: next});
                          }}
                          placeholder="Ex.: Salão de festas no térreo, portão lateral..."
                          className={inputCls}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <FormField label="Observações gerais do cliente">
                <textarea
                  rows={3}
                  value={form.notes}
                  onChange={(e) => setForm({...form, notes: e.target.value})}
                  placeholder="Preferências de cores, horários, restrições..."
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancelar
              </button>
              {duplicateAlert.length > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(true)}
                  className="min-h-[42px] rounded-xl border border-amber-400 bg-amber-100 px-4 text-xs font-bold text-amber-900 hover:bg-amber-200 cursor-pointer"
                >
                  Confirmar e salvar mesmo assim
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(false)}
                className="min-h-[42px] rounded-xl bg-violet-600 px-6 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Salvando...' : form.id ? 'Salvar alterações' : 'Cadastrar cliente'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Detalhe, Histórico e Anexos do Cliente */}
      {detailCustomer && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    {detailCustomer.name}
                  </h2>
                  <StatusBadge
                    label={(CUSTOMER_STATUS_META[detailCustomer.status] ?? CUSTOMER_STATUS_META.ACTIVE).label}
                    tone={
                      (CUSTOMER_STATUS_META[detailCustomer.status] ?? CUSTOMER_STATUS_META.ACTIVE)
                        .tone
                    }
                  />
                </div>
                <p className="text-xs text-slate-500">
                  {detailCustomer.personType} · {detailCustomer.document || 'Sem CPF/CNPJ'} ·
                  Limite de crédito: {formatBRL(detailCustomer.creditLimitCents)}
                  {(historyQuery.data?.creditBalanceCents ?? detailCustomer.creditBalanceCents ?? 0) > 0 && (
                    <span className="ml-2 font-bold text-emerald-700 dark:text-emerald-300">
                      · Vale-Troca disponível:{' '}
                      {formatBRL(
                        historyQuery.data?.creditBalanceCents ??
                          detailCustomer.creditBalanceCents ??
                          0,
                      )}
                    </span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      const c = detailCustomer;
                      setDetailCustomer(null);
                      openEditModal(c);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Editar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailCustomer(null)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="border-b border-slate-100 px-6 py-3 dark:border-slate-800">
              <div
                role="tablist"
                className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950"
              >
                {[
                  {id: 'overview' as const, label: 'Dados Gerais e Endereços'},
                  {id: 'history' as const, label: 'Histórico do Cliente'},
                  {
                    id: 'attachments' as const,
                    label: `Documentos e Anexos (${detailCustomer.attachmentCount})`,
                  },
                ].map((t) => {
                  const selected = detailTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setDetailTab(t.id)}
                      className={`min-h-[38px] rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selected
                          ? 'bg-white text-violet-700 shadow-sm dark:bg-slate-900 dark:text-violet-300'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {detailTab === 'overview' && (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  <div className="space-y-3 rounded-2xl border border-slate-200 p-4 text-sm dark:border-slate-800">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-violet-600">
                      Contatos & Identificação
                    </h3>
                    <p>
                      <strong>Documento:</strong>{' '}
                      <span className="font-mono">{detailCustomer.document || 'Não informado'}</span>
                    </p>
                    <p>
                      <strong>RG / IE:</strong> {detailCustomer.rgIe || 'Não informado'}
                    </p>
                    <p>
                      <strong>Origem:</strong> {detailCustomer.origin || 'Não informada'}
                    </p>
                    <div>
                      <strong>Telefones:</strong>
                      <ul className="mt-1 space-y-1 text-xs">
                        {(detailCustomer.phones ?? []).length === 0 ? (
                          <li className="text-slate-400">Nenhum telefone</li>
                        ) : (
                          (detailCustomer.phones ?? []).map((p, i) => (
                            <li key={i}>
                              {p.phone} {p.label ? `(${p.label})` : ''}{' '}
                              {p.isWhatsapp && (
                                <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-bold text-emerald-800">
                                  WhatsApp
                                </span>
                              )}
                            </li>
                          ))
                        )}
                      </ul>
                    </div>
                    <div>
                      <strong>E-mails:</strong>
                      <ul className="mt-1 space-y-1 text-xs">
                        {(detailCustomer.emails ?? []).length === 0 ? (
                          <li className="text-slate-400">Nenhum e-mail</li>
                        ) : (
                          (detailCustomer.emails ?? []).map((e, i) => (
                            <li key={i}>
                              {e.email} {e.label ? `(${e.label})` : ''}
                            </li>
                          ))
                        )}
                      </ul>
                    </div>
                    {detailCustomer.notes && (
                      <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                        {detailCustomer.notes}
                      </p>
                    )}
                  </div>

                  <div className="space-y-3 rounded-2xl border border-slate-200 p-4 text-sm dark:border-slate-800">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-pink-600">
                      Endereços Cadastrados
                    </h3>
                    {(detailCustomer.addresses ?? []).length === 0 ? (
                      <p className="text-xs text-slate-400">Nenhum endereço cadastrado.</p>
                    ) : (
                      (detailCustomer.addresses ?? []).map((a, i) => (
                        <div
                          key={i}
                          className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800"
                        >
                          <p className="font-bold text-violet-700 dark:text-violet-300">
                            {CUSTOMER_ADDRESS_TYPE_LABELS[a.addressType] ?? a.addressType}
                          </p>
                          <p className="mt-1">
                            {a.street}, {a.number} {a.complement ? `- ${a.complement}` : ''}
                          </p>
                          <p>
                            {a.neighborhood} · {a.city}/{a.state} · CEP {a.zipCode || '-'}
                          </p>
                          {a.referencePoint && (
                            <p className="mt-1 text-slate-500">Ref.: {a.referencePoint}</p>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {detailTab === 'history' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <StatCard
                      label="Valor total gasto"
                      value={formatBRL(historyQuery.data?.summary.totalSpentCents ?? 0)}
                    />
                    <StatCard
                      label="Pendências em aberto"
                      value={formatBRL(historyQuery.data?.summary.pendingCents ?? 0)}
                    />
                    <StatCard
                      label="Locações (Ativas / Concluídas)"
                      value={`${historyQuery.data?.summary.rentalsActiveCount ?? 0} / ${historyQuery.data?.summary.rentalsCompletedCount ?? 0}`}
                    />
                    <StatCard
                      label="Orçamentos / Encomendas / PDV"
                      value={`${historyQuery.data?.summary.quotesCount ?? 0} · ${historyQuery.data?.summary.customOrdersCount ?? 0} · ${historyQuery.data?.summary.posSalesCount ?? 0}`}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                        Orçamentos e Contratos
                      </h4>
                      {(historyQuery.data?.contracts?.length ?? 0) === 0 &&
                      (historyQuery.data?.quotes?.length ?? 0) === 0 ? (
                        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                          Nenhum orçamento ou contrato registrado ainda.
                        </p>
                      ) : (
                        <div className="mt-2 space-y-1.5 text-xs">
                          {(historyQuery.data?.contracts ?? []).map((c) => (
                            <div
                              key={c.id}
                              className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-950"
                            >
                              <span className="font-semibold text-violet-700 dark:text-violet-300">
                                {c.code} · {c.status}
                                {c.signedAt ? ' (Assinado)' : ' (Sem assinatura)'}
                              </span>
                              <span className="font-mono tabular-nums">{formatBRL(c.totalCents)}</span>
                            </div>
                          ))}
                          {(historyQuery.data?.quotes ?? []).map((q) => (
                            <div
                              key={q.id}
                              className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-950"
                            >
                              <span className="text-slate-700 dark:text-slate-200">
                                Orçamento {q.code} · {q.status}
                              </span>
                              <span className="font-mono tabular-nums">{formatBRL(q.totalCents)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                        Locações em andamento e concluídas
                      </h4>
                      {(historyQuery.data?.rentals?.length ?? 0) === 0 ? (
                        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                          Nenhuma locação vinculada ainda.
                        </p>
                      ) : (
                        <div className="mt-2 space-y-1.5 text-xs">
                          {(historyQuery.data?.rentals ?? []).map((r) => (
                            <div
                              key={r.id}
                              className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-950"
                            >
                              <span className="text-slate-700 dark:text-slate-200">
                                {r.code} ({r.pickupDate} a {r.returnDate}) · {r.status}
                              </span>
                              <span className="font-mono tabular-nums">{formatBRL(r.totalCents)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                        Compras no Caixa PDV
                      </h4>
                      {(historyQuery.data?.posSales?.length ?? 0) === 0 ? (
                        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                          Nenhuma compra no balcão registrada ainda.
                        </p>
                      ) : (
                        <div className="mt-2 space-y-1.5 text-xs">
                          {(historyQuery.data?.posSales ?? []).map((sale) => (
                            <div
                              key={sale.id}
                              className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-950"
                            >
                              <span className="text-slate-700 dark:text-slate-200">
                                <strong>{sale.code}</strong> · {sale.itemsCount} item(ns) ·{' '}
                                {sale.status === 'CANCELLED' ? 'Cancelada' : 'Concluída'} ·{' '}
                                {formatDateTimeBR(sale.createdAt)}
                              </span>
                              <span className="font-mono font-semibold tabular-nums">
                                {formatBRL(sale.totalCents)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                        Encomendas e Pagamentos
                      </h4>
                      {(historyQuery.data?.customOrders?.length ?? 0) === 0 ? (
                        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                          Nenhuma encomenda registrada ainda.
                        </p>
                      ) : (
                        <div className="mt-2 space-y-1.5 text-xs">
                          {(historyQuery.data?.customOrders ?? []).map((co) => {
                            const stageLabel =
                              CUSTOM_ORDER_STAGE_META[co.stage as CustomOrderStage]?.label ?? co.stage;
                            const typeLabel =
                              CUSTOM_ORDER_TYPE_LABELS[co.orderType as CustomOrderType] ?? co.orderType;
                            return (
                              <div
                                key={co.id}
                                className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-950"
                              >
                                <span className="text-slate-700 dark:text-slate-200">
                                  <strong>{co.code}</strong> · {co.title} ({typeLabel}) · {stageLabel} ·{' '}
                                  {co.dueDate}
                                </span>
                                <span className="font-mono font-semibold tabular-nums">
                                  {formatBRL(co.totalCents)}
                                  {co.remainingCents > 0
                                    ? ` (Resta ${formatBRL(co.remainingCents)})`
                                    : ' (Quitado)'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                      Linha do Tempo Cadastral e Auditoria
                    </h4>
                    <div className="mt-3 space-y-2">
                      {(historyQuery.data?.auditEvents ?? []).length === 0 ? (
                        <p className="text-xs text-slate-500">Sem eventos registrados.</p>
                      ) : (
                        historyQuery.data!.auditEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs dark:bg-slate-950"
                          >
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {ev.summary}
                            </span>
                            <span className="text-slate-500">
                              {ev.actorName || 'Sistema'} · {formatDateTimeBR(ev.createdAt)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {detailTab === 'attachments' && (
                <AttachmentsPanel
                  entityType="CUSTOMER"
                  entityId={detailCustomer.id}
                  canEdit={canEdit || canCreate}
                  defaultCategory="DOCUMENT"
                  title="Documentos e Anexos do Cliente"
                />
              )}
            </div>
          </div>
        </div>
      )}

      <ImportWizardModal
        kind="customers"
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => void queryClient.invalidateQueries({queryKey: ['customers']})}
      />
    </div>
  );
}
