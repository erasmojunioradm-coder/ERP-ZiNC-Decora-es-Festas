import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  isValidCNPJ,
  isValidCPF,
  stripDocument,
  SUPPLIER_CATEGORY_OPTIONS,
  type PersonType,
} from '@zinc/shared';
import {
  Building,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Paperclip,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {useMemo, useState} from 'react';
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

interface SupplierRow {
  id: string;
  personType: PersonType;
  name: string;
  tradeName: string | null;
  document: string | null;
  stateRegistration: string | null;
  contactName: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  website: string | null;
  zipCode: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  paymentTerms: string | null;
  categories: string[];
  rating: number;
  leadTimeDays: number | null;
  suppliedItemsText: string | null;
  notes: string | null;
  active: boolean;
  attachmentCount: number;
}

const inputCls =
  'min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

function createEmptySupplierForm() {
  return {
    id: '',
    personType: 'PJ' as PersonType,
    name: '',
    tradeName: '',
    document: '',
    stateRegistration: '',
    contactName: '',
    phone: '',
    whatsapp: '',
    email: '',
    website: '',
    zipCode: '',
    street: '',
    number: '',
    complement: '',
    neighborhood: '',
    city: '',
    state: '',
    paymentTerms: 'À vista / Pix ou 28 dias',
    categories: ['Balões e Gás Hélio'] as string[],
    rating: 5,
    leadTimeDays: '3',
    suppliedItemsText: '',
    notes: '',
  };
}

export function SuppliersPage() {
  const {hasPermission} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const canCreate = hasPermission('suppliers:create');
  const canEdit = hasPermission('suppliers:edit');
  const canDelete = hasPermission('suppliers:delete');

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [includeInactive, setIncludeInactive] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(createEmptySupplierForm);
  const [saving, setSaving] = useState(false);
  const [cepNotice, setCepNotice] = useState<string | null>(null);
  const [detailSupplier, setDetailSupplier] = useState<SupplierRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [confirmDeactivateId, setConfirmDeactivateId] = useState<string | null>(null);

  const suppliersQuery = useQuery({
    queryKey: ['suppliers', search, categoryFilter, includeInactive],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (categoryFilter !== 'ALL') qs.set('category', categoryFilter);
      if (includeInactive) qs.set('includeInactive', 'true');
      return apiFetch<{suppliers: SupplierRow[]}>(`/api/v1/suppliers?${qs.toString()}`);
    },
  });

  const suppliers = suppliersQuery.data?.suppliers ?? [];

  const stats = useMemo(() => {
    const active = suppliers.filter((s) => s.active).length;
    const fiveStar = suppliers.filter((s) => s.active && (s.rating ?? 0) >= 4).length;
    const balloons = suppliers.filter((s) =>
      (s.categories ?? []).some((c) => c.toLowerCase().includes('bal')),
    ).length;
    return {active, fiveStar, balloons};
  }, [suppliers]);

  const toggleCategory = (cat: string) => {
    setForm((prev) => ({
      ...prev,
      categories: prev.categories.includes(cat)
        ? prev.categories.filter((c) => c !== cat)
        : [...prev.categories, cat],
    }));
  };

  const lookupCep = async () => {
    const digits = form.zipCode.replace(/\D/g, '');
    if (digits.length !== 8) {
      setCepNotice('Informe os 8 números do CEP ou preencha manualmente.');
      return;
    }
    setCepNotice('Consultando ViaCEP...');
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
        setCepNotice('CEP não encontrado. Preencha manualmente.');
        return;
      }
      setForm((prev) => ({
        ...prev,
        street: data.logradouro || prev.street,
        neighborhood: data.bairro || prev.neighborhood,
        city: data.localidade || prev.city,
        state: (data.uf || prev.state).toUpperCase(),
      }));
      setCepNotice('Endereço preenchido via ViaCEP!');
    } catch {
      setCepNotice('Sem internet no momento — preencha os campos manualmente.');
    }
  };

  const handleSave = async () => {
    const docDigits = stripDocument(form.document);
    if (docDigits) {
      const ok = form.personType === 'PJ' ? isValidCNPJ(docDigits) : isValidCPF(docDigits);
      if (!ok) {
        showToast({
          title: `${form.personType === 'PJ' ? 'CNPJ' : 'CPF'} inválido`,
          description: 'Verifique os dígitos informados.',
          tone: 'error',
        });
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        personType: form.personType,
        name: form.name.trim(),
        tradeName: form.tradeName.trim() || null,
        document: form.document.trim() || null,
        stateRegistration: form.stateRegistration.trim() || null,
        contactName: form.contactName.trim() || null,
        phone: form.phone.trim() || null,
        whatsapp: form.whatsapp.trim() || null,
        email: form.email.trim() || null,
        website: form.website.trim() || null,
        zipCode: form.zipCode.trim() || null,
        street: form.street.trim() || null,
        number: form.number.trim() || null,
        complement: form.complement.trim() || null,
        neighborhood: form.neighborhood.trim() || null,
        city: form.city.trim() || null,
        state: form.state.trim() || null,
        paymentTerms: form.paymentTerms.trim() || null,
        categories: form.categories,
        rating: form.rating,
        leadTimeDays: form.leadTimeDays.trim() ? Number(form.leadTimeDays) || 0 : null,
        suppliedItemsText: form.suppliedItemsText.trim() || null,
        notes: form.notes.trim() || null,
      };

      if (form.id) {
        await apiFetch(`/api/v1/suppliers/${form.id}`, {method: 'PUT', body: payload});
      } else {
        await apiFetch('/api/v1/suppliers', {method: 'POST', body: payload});
      }

      await queryClient.invalidateQueries({queryKey: ['suppliers']});
      setFormOpen(false);
      showToast({
        title: form.id ? 'Fornecedor atualizado!' : 'Fornecedor cadastrado!',
        description: form.name.trim(),
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Erro ao salvar fornecedor',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async (s: SupplierRow) => {
    try {
      await apiFetch(`/api/v1/suppliers/${s.id}`, {method: 'DELETE'});
      setConfirmDeactivateId(null);
      if (detailSupplier?.id === s.id) setDetailSupplier(null);
      await queryClient.invalidateQueries({queryKey: ['suppliers']});
      showToast({title: 'Fornecedor inativado', description: s.name, tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Erro ao inativar',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    }
  };

  const handleExportCsv = async () => {
    try {
      const blob = await fetchAuthenticatedBlob('/api/v1/suppliers/export.csv');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'fornecedores-zinc-decoracoes.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      showToast({
        title: 'Erro ao exportar CSV',
        description: err instanceof Error ? err.message : 'Falha desconhecida.',
        tone: 'error',
      });
    }
  };

  const columns: DataTableColumn<SupplierRow>[] = [
    {
      key: 'name',
      header: 'Fornecedor',
      accessor: (row) => `${row.name} ${row.tradeName ?? ''} ${row.document ?? ''}`,
      render: (row) => (
        <div>
          <p className="font-bold text-slate-900 dark:text-white">{row.name}</p>
          {row.tradeName && <p className="text-xs text-slate-500">{row.tradeName}</p>}
          <p className="font-mono text-[11px] text-slate-500">{row.document || 'Sem documento'}</p>
        </div>
      ),
    },
    {
      key: 'categories',
      header: 'Categorias / Itens',
      accessor: (row) => `${(row.categories ?? []).join(', ')} ${row.suppliedItemsText ?? ''}`,
      render: (row) => (
        <div className="space-y-1 text-xs">
          <div className="flex flex-wrap gap-1">
            {(row.categories ?? []).slice(0, 2).map((cat) => (
              <span
                key={cat}
                className="rounded-md bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:bg-violet-950/50 dark:text-violet-300"
              >
                {cat}
              </span>
            ))}
          </div>
          {row.suppliedItemsText && (
            <p className="max-w-xs truncate text-slate-500">{row.suppliedItemsText}</p>
          )}
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contato / Prazo',
      accessor: (row) => `${row.contactName ?? ''} ${row.whatsapp ?? row.phone ?? ''}`,
      render: (row) => (
        <div className="text-xs">
          <p className="font-semibold text-slate-800 dark:text-slate-200">
            {row.contactName || 'Atendimento geral'}
          </p>
          <p className="text-slate-500">{row.whatsapp || row.phone || 'Sem telefone'}</p>
          <p className="text-slate-500">{row.paymentTerms || 'Condição a combinar'}</p>
        </div>
      ),
    },
    {
      key: 'rating',
      header: 'Avaliação',
      accessor: (row) => row.rating,
      render: (row) => (
        <div className="space-y-1 text-xs">
          <div className="flex items-center gap-0.5 text-amber-500">
            {Array.from({length: 5}).map((_, i) => (
              <Star
                key={i}
                className={`h-3.5 w-3.5 ${i < row.rating ? 'fill-amber-400' : 'text-slate-300 dark:text-slate-700'}`}
              />
            ))}
          </div>
          <StatusBadge label={row.active ? 'Ativo' : 'Inativo'} tone={row.active ? 'success' : 'neutral'} />
        </div>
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
            onClick={() => setDetailSupplier(row)}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5" />
            Detalhes {row.attachmentCount > 0 ? `(${row.attachmentCount})` : ''}
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setForm({
                  id: row.id,
                  personType: row.personType,
                  name: row.name,
                  tradeName: row.tradeName ?? '',
                  document: row.document ?? '',
                  stateRegistration: row.stateRegistration ?? '',
                  contactName: row.contactName ?? '',
                  phone: row.phone ?? '',
                  whatsapp: row.whatsapp ?? '',
                  email: row.email ?? '',
                  website: row.website ?? '',
                  zipCode: row.zipCode ?? '',
                  street: row.street ?? '',
                  number: row.number ?? '',
                  complement: row.complement ?? '',
                  neighborhood: row.neighborhood ?? '',
                  city: row.city ?? '',
                  state: row.state ?? '',
                  paymentTerms: row.paymentTerms ?? '',
                  categories: row.categories ?? [],
                  rating: row.rating ?? 5,
                  leadTimeDays: row.leadTimeDays !== null ? String(row.leadTimeDays) : '',
                  suppliedItemsText: row.suppliedItemsText ?? '',
                  notes: row.notes ?? '',
                });
                setCepNotice(null);
                setFormOpen(true);
              }}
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
                title="Inativar fornecedor"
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
        title="Fornecedores da Loja"
        subtitle="Atacadistas de balões, descartáveis, fabricantes de painéis e móveis, condições de pagamento, categorias, avaliação e itens fornecidos."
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
                  onClick={() => {
                    setForm(createEmptySupplierForm());
                    setCepNotice(null);
                    setFormOpen(true);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Novo fornecedor
                </button>
              </>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <StatCard
          label="Fornecedores ativos"
          value={String(stats.active)}
          icon={Building}
          tone="violet"
        />
        <StatCard
          label="Bem avaliados (4–5★)"
          value={String(stats.fiveStar)}
          icon={Star}
          tone="amber"
        />
        <StatCard
          label="Balões & Hélio"
          value={String(stats.balloons)}
          icon={Paperclip}
          tone="rose"
        />
      </div>

      <SectionCard
        title="Lista de Fornecedores"
        description="Filtre por categoria ou pesquise pelo produto que o fornecedor entrega."
      >
        <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-[1.5fr_1fr_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar fornecedor, CNPJ, contato ou item fornecido..."
              className={`${inputCls} pl-9`}
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className={inputCls}
          >
            <option value="ALL">Todas as categorias</option>
            {SUPPLIER_CATEGORY_OPTIONS.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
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
          data={suppliers}
          rowKey={(r) => r.id}
          emptyTitle="Nenhum fornecedor cadastrado"
          emptyDescription="Nenhum fornecedor encontrado com os filtros atuais. Cadastre um fornecedor ou importe sua planilha!"
          exportFileName="zinc-fornecedores.csv"
        />
      </SectionCard>

      {formOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {form.id ? 'Editar Fornecedor' : 'Novo Fornecedor'}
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
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <FormField label="Tipo">
                  <select
                    value={form.personType}
                    onChange={(e) => setForm({...form, personType: e.target.value as PersonType})}
                    className={inputCls}
                  >
                    <option value="PJ">Pessoa Jurídica (CNPJ)</option>
                    <option value="PF">Pessoa Física / Artesão (CPF)</option>
                  </select>
                </FormField>

                <FormField label="Razão Social / Nome" required className="md:col-span-2">
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({...form, name: e.target.value})}
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Nome Fantasia">
                  <input
                    type="text"
                    value={form.tradeName}
                    onChange={(e) => setForm({...form, tradeName: e.target.value})}
                    className={inputCls}
                  />
                </FormField>

                <FormField label={form.personType === 'PJ' ? 'CNPJ' : 'CPF'}>
                  <input
                    type="text"
                    value={form.document}
                    onChange={(e) => setForm({...form, document: e.target.value})}
                    className={`${inputCls} font-mono`}
                  />
                </FormField>

                <FormField label="Inscrição Estadual">
                  <input
                    type="text"
                    value={form.stateRegistration}
                    onChange={(e) => setForm({...form, stateRegistration: e.target.value})}
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Contato principal (Vendedor/Representante)">
                  <input
                    type="text"
                    value={form.contactName}
                    onChange={(e) => setForm({...form, contactName: e.target.value})}
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Telefone">
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm({...form, phone: e.target.value})}
                    className={inputCls}
                  />
                </FormField>

                <FormField label="WhatsApp">
                  <input
                    type="text"
                    value={form.whatsapp}
                    onChange={(e) => setForm({...form, whatsapp: e.target.value})}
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

                <FormField label="Condições de pagamento">
                  <input
                    type="text"
                    value={form.paymentTerms}
                    onChange={(e) => setForm({...form, paymentTerms: e.target.value})}
                    placeholder="Ex.: Pix à vista, 28/56 dias, Cartão"
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Avaliação (1 a 5 estrelas)">
                  <select
                    value={form.rating}
                    onChange={(e) => setForm({...form, rating: Number(e.target.value)})}
                    className={inputCls}
                  >
                    {[5, 4, 3, 2, 1].map((n) => (
                      <option key={n} value={n}>
                        {n} estrela{n > 1 ? 's' : ''}
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField label="Prazo médio de entrega (dias)">
                  <input
                    type="number"
                    min={0}
                    value={form.leadTimeDays}
                    onChange={(e) => setForm({...form, leadTimeDays: e.target.value})}
                    className={inputCls}
                  />
                </FormField>
              </div>

              <div>
                <p className="mb-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                  Categorias atendidas por este fornecedor
                </p>
                <div className="flex flex-wrap gap-2">
                  {SUPPLIER_CATEGORY_OPTIONS.map((cat) => {
                    const active = form.categories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => toggleCategory(cat)}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'border-violet-600 bg-violet-600 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 p-4 md:grid-cols-6 dark:border-slate-800">
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-semibold">CEP</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={form.zipCode}
                      onChange={(e) => setForm({...form, zipCode: e.target.value})}
                      className={`${inputCls} font-mono`}
                    />
                    <button
                      type="button"
                      onClick={() => void lookupCep()}
                      className="rounded-xl border border-slate-300 px-3 text-xs font-bold hover:bg-slate-100 dark:border-slate-700 cursor-pointer"
                    >
                      Buscar
                    </button>
                  </div>
                  {cepNotice && <p className="mt-1 text-[11px] text-violet-600">{cepNotice}</p>}
                </div>
                <div className="md:col-span-3">
                  <label className="mb-1 block text-xs font-semibold">Logradouro</label>
                  <input
                    type="text"
                    value={form.street}
                    onChange={(e) => setForm({...form, street: e.target.value})}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Número</label>
                  <input
                    type="text"
                    value={form.number}
                    onChange={(e) => setForm({...form, number: e.target.value})}
                    className={inputCls}
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-semibold">Bairro</label>
                  <input
                    type="text"
                    value={form.neighborhood}
                    onChange={(e) => setForm({...form, neighborhood: e.target.value})}
                    className={inputCls}
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="mb-1 block text-xs font-semibold">Cidade</label>
                  <input
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm({...form, city: e.target.value})}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">UF</label>
                  <input
                    type="text"
                    maxLength={2}
                    value={form.state}
                    onChange={(e) => setForm({...form, state: e.target.value.toUpperCase()})}
                    className={inputCls}
                  />
                </div>
              </div>

              <FormField label="Produtos e materiais que fornece">
                <textarea
                  rows={3}
                  value={form.suppliedItemsText}
                  onChange={(e) => setForm({...form, suppliedItemsText: e.target.value})}
                  placeholder="Ex.: Balões látex nº 9 e 11, gás hélio cilindro, painéis romanos em MDF, pratos e copos temáticos..."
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
                {saving ? 'Salvando...' : 'Salvar fornecedor'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Detalhes e Anexos do Fornecedor */}
      {detailSupplier && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {detailSupplier.name}
                </h2>
                <p className="text-xs text-slate-500">
                  {detailSupplier.document || 'Sem documento'} ·{' '}
                  {detailSupplier.paymentTerms || 'Sem condição informada'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailSupplier(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 p-4 text-xs md:grid-cols-2 dark:border-slate-800">
                <div>
                  <p>
                    <strong>Contato:</strong> {detailSupplier.contactName || '-'}
                  </p>
                  <p className="mt-1">
                    <strong>Telefone / WhatsApp:</strong> {detailSupplier.phone || '-'} /{' '}
                    {detailSupplier.whatsapp || '-'}
                  </p>
                  <p className="mt-1">
                    <strong>E-mail:</strong> {detailSupplier.email || '-'}
                  </p>
                </div>
                <div>
                  <p>
                    <strong>Prazo médio de entrega:</strong>{' '}
                    {detailSupplier.leadTimeDays !== null
                      ? `${detailSupplier.leadTimeDays} dia(s)`
                      : 'Não informado'}
                  </p>
                  <p className="mt-1">
                    <strong>Endereço:</strong>{' '}
                    {detailSupplier.street
                      ? `${detailSupplier.street}, ${detailSupplier.number || 'S/N'} - ${detailSupplier.city || ''}/${detailSupplier.state || ''}`
                      : 'Não informado'}
                  </p>
                  <p className="mt-1">
                    <strong>Itens que fornece:</strong>{' '}
                    {detailSupplier.suppliedItemsText || 'Não especificado'}
                  </p>
                </div>
              </div>

              <AttachmentsPanel
                entityType="SUPPLIER"
                entityId={detailSupplier.id}
                canEdit={canEdit || canCreate}
                defaultCategory="DOCUMENT"
                title="Catálogos, Contratos e Documentos do Fornecedor"
              />
            </div>
          </div>
        </div>
      )}

      <ImportWizardModal
        kind="suppliers"
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => void queryClient.invalidateQueries({queryKey: ['suppliers']})}
      />
    </div>
  );
}
